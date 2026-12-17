import store from '../store/index'
import i18n from '../i18n/index'
import { ERROR_TOAST_ICON, showToast } from './utils'
import { recordNotification } from './notificationHistory'
import { appFetch } from './appFetch'
import { diffAccountChannels, pendingAccountChannelChanges, updatePendingAccountChannelChanges } from './youtube-sync-merge'
import { getFollowedChannels, refreshPlatformFeed, requestCapacitorNotificationPermission } from './platformFeed'
import { isPlatformEnabled } from './platformEnabled'
import { getTwitchAccount, startTwitchAccountChecks, supportsTwitchAccount, withTwitchAccount } from './twitchAccount'
import { fetchTwitchFollowedChannels, setTwitchFollow } from '../../twitchAccount.js'
import { getTwitchChannelUrl } from '../../twitchUrls.js'
import { withLock } from './locks.js'
import {
  AccountChangedError,
  MIN_SYNC_INTERVAL_MS,
  STARTUP_SYNC_INTERVAL_MS,
  createAccountSyncState,
  errorMessage,
  runAccountSyncPart,
} from './accountSync.js'

// Keeps the followed Twitch channels in step with the signed-in Twitch
// account, like the YouTube account's subscription sync. Changes on Twitch
// come in when the app starts, when the feed refreshes, and when the sync is
// turned on. Changes made here go out as they happen.

const LOCK_NAME = 'opentubex-twitch-sync'

/**
 * @typedef {import('./twitchAccount').TwitchAccount} TwitchAccount
 *
 * @typedef {object} TwitchSyncState
 * @property {string} key the sign-in it belongs to
 * @property {string[] | null} follows the channels the account followed at the last sync
 * @property {Record<string, boolean>} [pendingFollows] follows (true) and unfollows (false) made
 *   here that did not reach Twitch, by channel ID. Each sync sends them again first.
 * @property {number} syncedAt
 */

/**
 * Runs sync work one at a time, also across windows, so a sync never reads
 * Twitch while a follow from here is on its way.
 * @template T
 * @param {() => Promise<T>} callback
 * @param {boolean} [ifAvailable] skips the work instead of waiting for other work
 * @returns {Promise<T | null>}
 */
function withSyncLock(callback, ifAvailable = false) {
  return withLock(LOCK_NAME, callback, { ifAvailable })
}

/**
 * The followed Twitch channels are hidden while the user doesn't use Twitch,
 * so the sync waits until they do again and then catches up since its last run.
 */
function isTwitchUnused() {
  return !isPlatformEnabled('twitch')
}

/** @param {TwitchAccount} account */
function throwIfAccountChanged(account) {
  if (getTwitchAccount()?.signInId !== account.signInId) throw new AccountChangedError('Signed out of Twitch during the sync')
}

const { get: getSyncState, update: updateSyncState } = createAccountSyncState({
  getter: 'getTwitchAccountSyncState',
  action: 'updateTwitchAccountSyncState',
  /** @returns {TwitchSyncState} */
  initial: key => ({ key, follows: null, pendingFollows: {}, syncedAt: 0 }),
  service: 'Twitch',
})

/**
 * Applies the follows and unfollows on Twitch since the last sync.
 * @param {TwitchAccount} account
 * @returns {Promise<{ added: boolean, pendingError: unknown }>} whether channels were added, and
 *   the error that stopped sending the pending changes, if any
 */
async function syncFollows(account) {
  const isTwitch = channel => channel.platform === 'twitch'
  const twitchIds = () => new Set(getFollowedChannels().filter(isTwitch).map(channel => channel.id))
  // Otherwise the comparison below takes a change that never reached Twitch
  // as one made there, and the two would stay apart.
  const pendingError = await sendPendingFollows(account, twitchIds)
  // Follows made here while Twitch answers only reach it afterwards.
  const localIdsAtRead = twitchIds()
  const remote = await withTwitchAccount(current => fetchTwitchFollowedChannels(appFetch, current.accessToken, current.id), account)
  throwIfAccountChanged(account)
  if (!store.getters.getTwitchAccountSyncFollows || isTwitchUnused()) return { added: false, pendingError }

  // Twitch lists every follow, so an empty list means the account follows no one.
  const { follows: previousIds, pendingFollows } = getSyncState(account.signInId)
  const { added, removedIds, nextIds } = diffAccountChannels(previousIds, remote, twitchIds(), localIdsAtRead, { emptyMeansNone: true, pending: pendingFollows })

  if (added.length > 0 || removedIds.length > 0) {
    const removed = new Set(removedIds)
    // The channels may have changed while Twitch answered.
    const saved = await store.dispatch('updateFollowedChannels', followed => {
      const kept = followed.filter(channel => !(isTwitch(channel) && removed.has(channel.id)))
      const keptIds = new Set(kept.filter(isTwitch).map(channel => channel.id))
      return [
        ...kept,
        ...added.filter(channel => !keptIds.has(channel.id))
          .map(channel => ({ platform: 'twitch', id: channel.id, name: channel.name, url: getTwitchChannelUrl(channel.login) }))
      ]
    })
    if (saved === false) throw new Error('Could not save the channels followed on Twitch')
  }
  await updateSyncState(account.signInId, { follows: nextIds, syncedAt: Date.now() })

  if (added.length > 0 || removedIds.length > 0) {
    const message = i18n.global.t('Twitch Account.Follows Synced', { added: added.length, removed: removedIds.length })
    showToast({ message, icon: ['fab', 'twitch'] })
    recordNotification({
      kind: 'twitch-follows',
      path: '/subscribedchannels',
      title: i18n.global.t('Settings.Twitch Account Settings.Twitch Account Settings'),
      body: message
    })
  }
  return { added: added.length > 0, pendingError }
}

/**
 * Sends the follows and unfollows again that did not reach Twitch. Runs
 * inside the sync lock.
 * @param {TwitchAccount} account
 * @param {() => Set<string>} getLocalIds the Twitch channels followed here now
 * @returns {Promise<unknown>} the error that stopped them, or null once all reached Twitch
 */
async function sendPendingFollows(account, getLocalIds) {
  const pending = getSyncState(account.signInId).pendingFollows ?? {}
  const due = pendingAccountChannelChanges(pending, getLocalIds())
  // Changes undone here since need nothing sent.
  if (due.length !== Object.keys(pending).length) {
    await updateSyncState(account.signInId, { pendingFollows: Object.fromEntries(due) })
  }
  for (const [channelId, follow] of due) {
    // After turning sync off or signing out, the rest is no longer wanted on Twitch.
    if (!store.getters.getTwitchAccountSyncFollows || getTwitchAccount()?.signInId !== account.signInId) return null
    // Undone here while an earlier one was on its way.
    if (getLocalIds().has(channelId) !== follow) {
      await updateSyncState(account.signInId, {
        pendingFollows: updatePendingAccountChannelChanges(getSyncState(account.signInId).pendingFollows, { sent: [channelId] })
      })
      continue
    }
    try {
      await sendFollow(channelId, follow, account)
    } catch (error) {
      // Stop at the first failure instead of repeating it. The rest stays for
      // the next sync, which starts with the change after this one, so a
      // change Twitch keeps refusing cannot hold up the others.
      await updateSyncState(account.signInId, {
        pendingFollows: updatePendingAccountChannelChanges(getSyncState(account.signInId).pendingFollows, { sent: [channelId], failed: [channelId], subscribed: follow })
      }).catch(console.error)
      return error
    }
  }
  return null
}

/**
 * Sends one follow or unfollow to Twitch, and makes it the comparison base of
 * the next sync. Runs inside the sync lock.
 * @param {string} channelId
 * @param {boolean} follow
 * @param {TwitchAccount} account
 */
async function sendFollow(channelId, follow, account) {
  await withTwitchAccount(current => setTwitchFollow(appFetch, current.accessToken, channelId, follow), account)
  const { follows: previous, pendingFollows } = getSyncState(account.signInId)
  await updateSyncState(account.signInId, {
    ...(previous !== null
      ? { follows: follow ? [...new Set([...previous, channelId])] : previous.filter(id => id !== channelId) }
      : {}),
    pendingFollows: updatePendingAccountChannelChanges(pendingFollows, { sent: [channelId] })
  })
}

/**
 * Brings the follows and unfollows on Twitch in, while follow sync is on.
 * @param {object} [options]
 * @param {number} [options.ifOlderThan] skips the sync when it ran more recently, in milliseconds
 * @param {boolean} [options.manual] started by the user, who sees failures
 * @param {boolean} [options.waitForOtherWork] false skips the sync while other sync work runs
 * @param {boolean} [options.refreshFeed] loads the items of added channels right away
 * @returns {Promise<boolean>} whether it succeeded; never rejects
 */
export async function syncWithTwitch({ ifOlderThan = 0, manual = false, waitForOtherWork = true, refreshFeed = true } = {}) {
  let succeeded = true
  let addedChannels = false
  await withSyncLock(async () => {
    const account = getTwitchAccount()
    if (!account) {
      succeeded = false
      return
    }
    succeeded = await runAccountSyncPart(async () => {
      const state = getSyncState(account.signInId)
      if (!store.getters.getTwitchAccountSyncFollows) {
        // Turning the sync on again starts over, without the changes from meanwhile.
        if (state.syncedAt !== 0 || Object.keys(state.pendingFollows ?? {}).length > 0) {
          await updateSyncState(account.signInId, { follows: null, pendingFollows: {}, syncedAt: 0 })
        }
        return
      }
      if (isTwitchUnused() || Date.now() - state.syncedAt < ifOlderThan) return
      const { added, pendingError } = await syncFollows(account)
      // The added channels are saved even when a pending change failed.
      addedChannels = added
      if (pendingError) throw pendingError
    }, manual, error => i18n.global.t('Settings.Twitch Account Settings.Sync Failed', { error }))
  }, !waitForOtherWork)
  if (addedChannels && refreshFeed) refreshPlatformFeed()
  return succeeded
}

/**
 * Before the feed refreshes, brings in the channels followed or unfollowed on
 * Twitch. Skipped while other sync work runs, so a follow on its way cannot
 * hold up the feed.
 * @returns {Promise<boolean> | null} null without follow sync, so the refresh need not wait
 */
export function syncTwitchFollowsBeforeRefresh() {
  if (!store.getters.getTwitchAccountSyncFollows || isTwitchUnused() || !getTwitchAccount()) return null
  return syncWithTwitch({ ifOlderThan: MIN_SYNC_INTERVAL_MS, waitForOtherWork: false, refreshFeed: false })
}

let followPushes = Promise.resolve()

/**
 * Repeats a follow or unfollow in OpenTubeX on the Twitch account, when the
 * user turned on follow sync.
 * @param {string} channelId
 * @param {boolean} follow
 * @param {string} name for messages
 */
export function mirrorTwitchFollow(channelId, follow, name) {
  const account = getTwitchAccount()
  if (!account || !store.getters.getTwitchAccountSyncFollows) return Promise.resolve()
  // Changes go out in the order they were made, so a quick unfollow cannot
  // finish before the follow it undoes.
  followPushes = followPushes.then(() => pushFollow(channelId, follow, name, account))
  return followPushes
}

/**
 * @param {string} channelId
 * @param {boolean} follow
 * @param {string} name
 * @param {TwitchAccount} account the sign-in in use when the change was made
 */
async function pushFollow(channelId, follow, name, account) {
  try {
    // The next sync compares with Twitch as it is after this change, so a
    // change made there in between is not missed.
    await withSyncLock(async () => {
      // After turning sync off or signing out, the change is no longer wanted on Twitch.
      if (!store.getters.getTwitchAccountSyncFollows || getTwitchAccount()?.signInId !== account.signInId) return
      try {
        await sendFollow(channelId, follow, account)
      } catch (error) {
        // The next sync sends it again.
        await updateSyncState(account.signInId, {
          pendingFollows: updatePendingAccountChannelChanges(getSyncState(account.signInId).pendingFollows, { failed: [channelId], subscribed: follow })
        }).catch(console.error)
        throw error
      }
    })
  } catch (error) {
    console.error(error)
    const details = { name, error: errorMessage(error) }
    showToast({
      message: follow
        ? i18n.global.t('Twitch Account.Follow Failed', details)
        : i18n.global.t('Twitch Account.Unfollow Failed', details),
      icon: ERROR_TOAST_ICON
    })
  }
}

/**
 * Checks the sign-in, and syncs once settings have loaded, and again whenever
 * the sign-in or the sync setting change.
 */
export function startTwitchFollowSync() {
  if (!supportsTwitchAccount) return
  startTwitchAccountChecks()
  store.watch(
    () => [getTwitchAccount()?.signInId ?? '', store.getters.getTwitchAccountSyncFollows, isTwitchUnused()].join('\n'),
    () => syncWithTwitch({ ifOlderThan: MIN_SYNC_INTERVAL_MS })
  )
  syncWithTwitch({ ifOlderThan: STARTUP_SYNC_INTERVAL_MS })
}

/**
 * What the platform feed does for Twitch: it brings in the follows of the
 * Twitch account before it refreshes, and repeats follows on it.
 * @type {import('./platformFeed').PlatformFeedHooks}
 */
export const twitchPlatformFeedHooks = {
  beforeRefresh: syncTwitchFollowsBeforeRefresh,
  onFollow(channel) {
    mirrorTwitchFollow(channel.id, true, channel.name)
    // The streams of followed channels are announced
    if (process.env.IS_CAPACITOR && store.getters.getTwitchLiveNotifications) requestCapacitorNotificationPermission()
  },
  onUnfollow(channel) {
    mirrorTwitchFollow(channel.id, false, channel.name)
  }
}
