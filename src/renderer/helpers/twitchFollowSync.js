import store from '../store/index'
import i18n from '../i18n/index'
import { ERROR_TOAST_ICON, showToast } from './utils'
import { recordNotification } from './notificationHistory'
import { appFetch } from './appFetch'
import { diffAccountChannels } from './youtube-sync-merge'
import { getFollowedChannels, refreshPlatformFeed, requestCapacitorNotificationPermission } from './platformFeed'
import { isPlatformEnabled } from './platformEnabled'
import { getTwitchAccount, startTwitchAccountChecks, supportsTwitchAccount, withTwitchAccount } from './twitchAccount'
import { fetchTwitchFollowedChannels, setTwitchFollow } from '../../twitchAccount.js'
import { getTwitchChannelUrl } from '../../twitchUrls.js'

// Keeps the followed Twitch channels in step with the signed-in Twitch
// account, like the YouTube account's subscription sync. Changes on Twitch
// come in when the app starts, when the feed refreshes, and when the sync is
// turned on. Changes made here go out as they happen.

const LOCK_NAME = 'opentubex-twitch-sync'
const STARTUP_SYNC_INTERVAL_MS = 5 * 60_000
// Feed refreshes, settings changes, and every window ask for a sync.
const MIN_SYNC_INTERVAL_MS = 60_000

/**
 * @typedef {import('./twitchAccount').TwitchAccount} TwitchAccount
 *
 * @typedef {object} TwitchSyncState
 * @property {string} key the sign-in it belongs to
 * @property {string[] | null} follows the channels the account followed at the last sync
 * @property {number} syncedAt
 */

class AccountChangedError extends Error {
  constructor() {
    super('Signed out of Twitch during the sync')
    this.name = 'AccountChangedError'
  }
}

/** Without Web Locks, sync work queues here, which covers one window. */
let localSyncWork = Promise.resolve()
let localSyncWorkCount = 0

/**
 * Runs sync work one at a time, also across windows, so a sync never reads
 * Twitch while a follow from here is on its way.
 * @template T
 * @param {() => Promise<T>} callback
 * @param {boolean} [ifAvailable] skips the work instead of waiting for other work
 * @returns {Promise<T | null>}
 */
function withSyncLock(callback, ifAvailable = false) {
  if (navigator.locks) return navigator.locks.request(LOCK_NAME, { ifAvailable }, lock => lock ? callback() : null)
  if (ifAvailable && localSyncWorkCount > 0) return Promise.resolve(null)
  localSyncWorkCount++
  const result = localSyncWork.then(callback).finally(() => localSyncWorkCount--)
  localSyncWork = result.catch(() => {})
  return result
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
  if (getTwitchAccount()?.signInId !== account.signInId) throw new AccountChangedError()
}

/**
 * @param {string} key
 * @returns {TwitchSyncState}
 */
function getSyncState(key) {
  const state = store.getters.getTwitchAccountSyncState
  return state?.key === key ? state : { key, follows: null, syncedAt: 0 }
}

/**
 * @param {string} key
 * @param {Partial<TwitchSyncState>} changes
 */
async function updateSyncState(key, changes) {
  if (!await store.dispatch('updateTwitchAccountSyncState', { ...getSyncState(key), ...changes })) {
    throw new Error('Could not save the Twitch sync state')
  }
}

/** @param {unknown} error */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Applies the follows and unfollows on Twitch since the last sync.
 * @param {TwitchAccount} account
 * @returns {Promise<boolean>} whether channels were added
 */
async function syncFollows(account) {
  const isTwitch = channel => channel.platform === 'twitch'
  const twitchIds = () => new Set(getFollowedChannels().filter(isTwitch).map(channel => channel.id))
  // Follows made here while Twitch answers only reach it afterwards.
  const localIdsAtRead = twitchIds()
  const remote = await withTwitchAccount(current => fetchTwitchFollowedChannels(appFetch, current.accessToken, current.id), account)
  throwIfAccountChanged(account)
  if (!store.getters.getTwitchAccountSyncFollows || isTwitchUnused()) return false

  // Twitch lists every follow, so an empty list means the account follows no one.
  const { added, removedIds, nextIds } = diffAccountChannels(getSyncState(account.signInId).follows, remote, twitchIds(), localIdsAtRead, { emptyMeansNone: true })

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
  return added.length > 0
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
    try {
      const state = getSyncState(account.signInId)
      if (!store.getters.getTwitchAccountSyncFollows) {
        // Turning the sync on again starts over, without the changes from meanwhile.
        if (state.syncedAt !== 0) await updateSyncState(account.signInId, { follows: null, syncedAt: 0 })
        return
      }
      if (!isTwitchUnused() && Date.now() - state.syncedAt >= ifOlderThan) addedChannels = await syncFollows(account)
    } catch (error) {
      succeeded = false
      if (error instanceof AccountChangedError) return
      console.error(error)
      if (manual) {
        showToast({
          message: i18n.global.t('Settings.Twitch Account Settings.Sync Failed', { error: errorMessage(error) }),
          icon: ERROR_TOAST_ICON
        })
      }
    }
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
      await withTwitchAccount(current => setTwitchFollow(appFetch, current.accessToken, channelId, follow), account)
      const previous = getSyncState(account.signInId).follows
      if (previous !== null) {
        await updateSyncState(account.signInId, {
          follows: follow ? [...new Set([...previous, channelId])] : previous.filter(id => id !== channelId)
        })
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
