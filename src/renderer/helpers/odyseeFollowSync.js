import store from '../store/index'
import i18n from '../i18n/index'
import { showToast } from './utils'
import { recordNotification } from './notificationHistory'
import { appFetch } from './appFetch'
import { diffAccountChannels } from './youtube-sync-merge'
import { getFollowedChannels, refreshPlatformFeed, toFollowedChannel } from './platformFeed'
import { isPlatformEnabled } from './platformEnabled'
import { getOdyseeAccount, supportsOdyseeAccount, withOdyseeAccessToken } from './odyseeAccount'
import { fetchOdyseeFollowedChannelIds } from '../../odyseeAccount.js'
import {
  AccountChangedError,
  MIN_SYNC_INTERVAL_MS,
  STARTUP_SYNC_INTERVAL_MS,
  createAccountSyncState,
  runAccountSyncPart,
  saveAccountFollows,
} from './accountSync.js'

// Brings the follows and unfollows of the signed-in Odysee account in, when
// the app starts, when the feed refreshes, and when the sync is turned on. It
// only reads from Odysee: a follow there is a change to one document with all
// settings and playlists of the account, which could undo a change from
// elsewhere.

/**
 * @typedef {object} OdyseeSyncState
 * @property {string} key the sign-in it belongs to
 * @property {string[] | null} follows the channels the account followed at the last sync
 * @property {number} syncedAt
 */

const { get: getSyncState, update: updateSyncState, withSyncLock } = createAccountSyncState({
  setting: 'odyseeAccountSyncState',
  getter: 'getOdyseeAccountSyncState',
  action: 'updateOdyseeAccountSyncState',
  lockName: 'opentubex-odysee-sync',
  /** @returns {OdyseeSyncState} */
  initial: key => ({ key, follows: null, syncedAt: 0 }),
  service: 'Odysee',
})

/**
 * The followed Odysee channels are hidden while the user doesn't use Odysee,
 * so the sync waits until they do again and then catches up since its last run.
 */
function isOdyseeUnused() {
  return !isPlatformEnabled('odysee')
}

/** @returns {Set<string>} */
function getLocalIds() {
  return new Set(getFollowedChannels().filter(channel => channel.platform === 'odysee').map(channel => channel.id))
}

/**
 * Applies the follows and unfollows on Odysee since the last sync.
 * @param {import('./odyseeAccount').OdyseeAccount} account
 * @returns {Promise<boolean>} whether channels were added
 */
async function syncFollows(account) {
  // Follows and unfollows made here while Odysee answers stay as they are.
  const localIdsAtRead = getLocalIds()
  const remoteIds = await withOdyseeAccessToken(account, accessToken => fetchOdyseeFollowedChannelIds(appFetch, accessToken))
  const diff = () => diffAccountChannels(getSyncState(account.signInId).follows, remoteIds.map(id => ({ id })), getLocalIds(), localIdsAtRead)

  const missingIds = diff().added.map(({ id }) => id)
  const { getOdyseeChannels } = await import('../../platforms/odysee')
  const channels = new Map((await getOdyseeChannels(appFetch, missingIds)).map(channel => [channel.id, channel]))
  if (getOdyseeAccount()?.signInId !== account.signInId) throw new AccountChangedError('Signed out of Odysee during the sync')
  if (!store.getters.getOdyseeAccountSyncFollows || isOdyseeUnused()) return false

  const { added, removedIds, nextIds } = diff()
  const newChannels = added.flatMap(({ id }) => channels.has(id) ? [toFollowedChannel(channels.get(id))] : [])
  if (newChannels.length > 0 || removedIds.length > 0) await saveAccountFollows('odysee', newChannels, removedIds)
  // Accounts keep following channels that were deleted. Those aren't
  // remembered, so a channel that Odysee only left out once still comes in.
  const unavailable = new Set(missingIds.filter(id => !channels.has(id)))
  await updateSyncState(account.signInId, { follows: nextIds.filter(id => !unavailable.has(id)), syncedAt: Date.now() })

  if (newChannels.length > 0 || removedIds.length > 0) {
    const message = i18n.global.t('Settings.Odysee Account Settings.Follows Synced', { added: newChannels.length, removed: removedIds.length })
    showToast({ message, icon: ['fab', 'odysee'] })
    recordNotification({
      kind: 'odysee-follows',
      path: '/subscribedchannels',
      title: i18n.global.t('Settings.Odysee Account Settings.Odysee Account Settings'),
      body: message
    })
  }
  return newChannels.length > 0
}

/**
 * Brings the follows and unfollows on Odysee in, while follow sync is on.
 * @param {object} [options]
 * @param {number} [options.ifOlderThan] skips the sync when it ran more recently, in milliseconds
 * @param {boolean} [options.manual] started by the user, who sees failures
 * @param {boolean} [options.waitForOtherWork] false skips the sync while another one runs
 * @param {boolean} [options.refreshFeed] loads the items of added channels right away
 * @returns {Promise<boolean>} whether it succeeded; never rejects
 */
export async function syncWithOdysee({ ifOlderThan = 0, manual = false, waitForOtherWork = true, refreshFeed = true } = {}) {
  let succeeded = true
  let addedChannels = false
  await withSyncLock(async () => {
    const account = getOdyseeAccount()
    if (!account || isOdyseeUnused()) {
      succeeded = false
      return
    }
    succeeded = await runAccountSyncPart(async () => {
      const { syncedAt } = getSyncState(account.signInId)
      if (!store.getters.getOdyseeAccountSyncFollows) {
        // Turning the sync on again starts over, without the changes from meanwhile.
        if (syncedAt !== 0) await updateSyncState(account.signInId, { follows: null, syncedAt: 0 })
        return
      }
      if (Date.now() - syncedAt < ifOlderThan) return
      addedChannels = await syncFollows(account)
    }, manual, error => i18n.global.t('Settings.Odysee Account Settings.Sync Failed', { error }))
  }, !waitForOtherWork)
  if (addedChannels && refreshFeed) refreshPlatformFeed()
  return succeeded
}

/**
 * Syncs once settings have loaded, and again whenever the sign-in or the sync
 * setting change, or the user uses Odysee again.
 */
export function startOdyseeFollowSync() {
  if (!supportsOdyseeAccount) return
  store.watch(
    () => [getOdyseeAccount()?.signInId ?? '', store.getters.getOdyseeAccountSyncFollows, isOdyseeUnused()].join('\n'),
    () => syncWithOdysee({ ifOlderThan: MIN_SYNC_INTERVAL_MS })
  )
  syncWithOdysee({ ifOlderThan: STARTUP_SYNC_INTERVAL_MS })
}

/**
 * What the platform feed does for Odysee: it brings in the follows of the
 * Odysee account before it refreshes.
 * @type {import('./platformFeed').PlatformFeedHooks}
 */
export const odyseePlatformFeedHooks = {
  // Null without follow sync, so the refresh need not wait
  beforeRefresh: () => store.getters.getOdyseeAccountSyncFollows && getOdyseeAccount()
    ? syncWithOdysee({ ifOlderThan: MIN_SYNC_INTERVAL_MS, waitForOtherWork: false, refreshFeed: false })
    : null
}
