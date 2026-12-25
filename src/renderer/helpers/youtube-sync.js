import { toRaw } from 'vue'

import store from '../store/index'
import i18n from '../i18n/index'
import { MAIN_PROFILE_ID } from '../../constants'
import { deepCopy, ERROR_TOAST_ICON, showToast } from './utils'
import { recordNotification } from './notificationHistory'
import { generateRandomUniqueId, getPlaylistSortOrder, isSortedByYouTube, SORT_BY_VALUES, YOUTUBE_PLAYLIST_ORDERS } from './playlists'
import { getYouTubeChannelKey, getYouTubeSyncKey } from './youtube-account-state'
import { setYouTubePlaylistChangeListener } from './youtube-playlist-changes'
import { DBPlaylistHandlers, DBProfileHandlers, getDataScope, withDataScope } from '../../datastores/handlers/index'
import { startProgressBarOperation } from './progressBar'
import { dataScopeLoading } from './sync-data-scope.js'
import { playlistGroupKey } from './playlist-groups'
import {
  completeYouTubePlaylistVideos,
  diffAccountChannels,
  mergeYouTubePlaylistDescription,
  mergeYouTubePlaylistVideos,
  pendingAccountChannelChanges,
  planYouTubePlaylistMoves,
  resolveYouTubeSetVideoIds,
  restoreAfterRefusedEdit,
  unlinkYouTubePlaylist,
  updatePendingAccountChannelChanges,
  youTubeHistoryRecords
} from './youtube-sync-merge'
import {
  createYouTubePlaylist,
  deleteYouTubePlaylist,
  editYouTubePlaylist,
  getCurrentYouTubeAccount,
  getYouTubeAccountPlaylists,
  getYouTubeAccountSubscriptions,
  getYouTubePlaylistVideos,
  getYouTubeWatchHistory,
  rateYouTubeVideo,
  subscribeOnYouTube,
  unsubscribeOnYouTube
} from './api/youtube-account'
import { startAccountRatingRecord } from './accountRatings'
import {
  AccountChangedError,
  MIN_SYNC_INTERVAL_MS,
  STARTUP_SYNC_INTERVAL_MS,
  createAccountSyncState,
  errorMessage,
  runAccountSyncPart,
} from './accountSync.js'

// Keeps subscriptions and playlists in step with the signed-in YouTube account.
// Changes on YouTube come in when the app starts, when a subscription feed
// refreshes, and when a synced playlist opens. Changes made here go out as
// they happen. YouTube playlists are saved like other playlists, with a
// `youTube` link, but stay off the sync server, exports, and backups.

const LOCK_NAME = 'opentubex-youtube-sync'
const LIKED_VIDEOS = 'LL'
const WATCH_LATER = 'WL'
// How many edits one request carries.
const EDIT_BATCH_SIZE = 50

/**
 * @typedef {import('./api/youtube-account').YouTubeAccount} YouTubeAccount
 * @typedef {import('./api/youtube-account-parsers').YouTubePlaylistSummary} YouTubePlaylistSummary
 * @typedef {import('./youtube-playlist-changes').YouTubePlaylistChange} YouTubePlaylistChange
 *
 * @typedef {object} YouTubeSyncState
 * @property {string} key the sign-in and channel it belongs to
 * @property {string[] | null} subscriptions the channels YouTube had at the last sync
 * @property {import('./youtube-sync-merge').PendingChannelChange[]} [pendingSubscriptions] subscribes and
 *   unsubscribes made here that did not reach YouTube. Each sync sends them again first.
 * @property {number} subscriptionsSyncedAt
 * @property {number} playlistsSyncedAt
 *
 * @typedef {object} YouTubePlaylistLink saved as `youTube` on a synced playlist
 * @property {string} playlistId
 * @property {string} accountKey the sign-in and channel it was synced from
 * @property {string} title the name on YouTube at the last sync
 * @property {string} [description] the description on YouTube at the last sync
 * @property {string | null} signature from the playlist list at the last sync
 *
 * @typedef {{ name: boolean, description: boolean }} PlaylistRestore
 */

const ACCOUNT_CHANGED_MESSAGE = 'Signed out, or switched YouTube channels, during the sync'

/** @returns {YouTubeAccount | null} */
function getSyncAccount() {
  const account = getCurrentYouTubeAccount()
  return getYouTubeSyncKey(account) ? account : null
}

/** @param {YouTubeAccount} account */
function throwIfAccountChanged(account) {
  if (getYouTubeSyncKey(getSyncAccount()) !== getYouTubeSyncKey(account)) throw new AccountChangedError(ACCOUNT_CHANGED_MESSAGE)
}

/**
 * Whether the store holds the shared playlists, which the YouTube account
 * syncs with, as it syncs the shared subscriptions. A separate profile keeps
 * its playlists to itself.
 */
function showsSharedPlaylists() {
  return getDataScope() === null && dataScopeLoading() === null
}

/**
 * Stops playlist sync work that a switch to a separate profile overtook, as
 * its writes would reach that profile's playlists.
 * @param {YouTubeAccount} account
 */
function throwIfPlaylistsChanged(account) {
  throwIfAccountChanged(account)
  if (!showsSharedPlaylists()) throw new AccountChangedError(ACCOUNT_CHANGED_MESSAGE)
}

// Sync work runs one at a time, also across windows, so a sync never reads
// YouTube while an edit from here is on its way.
const { get: getSyncState, update: updateSyncState, withSyncLock } = createAccountSyncState({
  setting: 'youTubeAccountSyncState',
  getter: 'getYouTubeAccountSyncState',
  action: 'updateYouTubeAccountSyncState',
  lockName: LOCK_NAME,
  /** @returns {YouTubeSyncState} */
  initial: key => ({ key, subscriptions: null, pendingSubscriptions: [], subscriptionsSyncedAt: 0, playlistsSyncedAt: 0 }),
  service: 'YouTube',
})

/**
 * The playlists synced from the given sign-in and channel.
 * @param {string | null} key
 */
function getLinkedPlaylists(key) {
  return store.getters.getAllPlaylists.filter(playlist => playlist.youTube && playlist.youTube.accountKey === key)
}

/**
 * The shared playlists synced from YouTube, which the store holds unless a
 * separate profile is in use.
 * @param {boolean} shared whether the store holds the shared playlists
 * @returns {Promise<any[]>}
 */
async function findYouTubePlaylists(shared) {
  const playlists = shared ? store.getters.getAllPlaylists : await withDataScope(null, () => DBPlaylistHandlers.find())
  return playlists.filter(playlist => playlist.youTube)
}

/** Whether signing out or turning playlist sync off would remove playlists from this device. */
export async function hasYouTubePlaylists() {
  return (await findYouTubePlaylists(showsSharedPlaylists())).length > 0
}

/**
 * Runs `end`, which signs out or turns playlist sync off, then turns the
 * playlists it stopped syncing into regular playlists. No sync can remove
 * them in between.
 * @param {() => Promise<boolean>} end resolves to whether it succeeded
 */
export async function keepYouTubePlaylists(end) {
  await withSyncLock(async () => {
    // A failed sign-out can still hide the account from the sync until the
    // app restarts, when it would bring kept playlists back as copies.
    if (!await end()) return
    // Playlists the sync still covers stay linked, as it would bring kept
    // ones back as copies. This also leaves them all linked when `end` failed.
    const key = store.getters.getYouTubeAccountSyncPlaylists ? getYouTubeSyncKey(getSyncAccount()) : null
    const shared = showsSharedPlaylists()
    const failed = []
    for (const playlist of await findYouTubePlaylists(shared)) {
      if (key && playlist.youTube.accountKey === key) continue
      if (!await unlinkLatestYouTubePlaylist(playlist._id)) failed.push(playlist.playlistName)
    }
    if (failed.length > 0) throw new Error(`Could not keep the playlists ${failed.join(', ')}`)
  })
}

/**
 * Turns playlist sync on once no sync work runs, so it can't start covering
 * playlists that `keepYouTubePlaylists` is turning into regular ones.
 */
export async function enableYouTubePlaylistSync() {
  await withSyncLock(() => store.dispatch('updateYouTubeAccountSyncPlaylists', true))
}

/**
 * Turns a synced playlist into a regular one. Another window can save it in
 * between, which fails the save, so each attempt starts from the latest
 * version, waiting for it to reach this window's store.
 * @param {string} id
 * @returns {Promise<boolean>} whether the playlist is no longer linked
 */
async function unlinkLatestYouTubePlaylist(id) {
  for (let attempt = 0; attempt < 20; attempt++) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 100))
    // The profile can switch between attempts.
    const shared = showsSharedPlaylists()
    const playlist = (await findYouTubePlaylists(shared)).find(item => item._id === id)
    // Removed or unlinked meanwhile.
    if (!playlist) return true
    const previous = deepCopy(toRaw(playlist))
    const kept = unlinkYouTubePlaylist(previous)
    // Groups name synced playlists by their YouTube playlist, and kept ones by
    // their ID. The ID joins the groups before the unlink, which it doesn't
    // change while the playlist stays linked, and again after it, for groups
    // another window assigned meanwhile. Keeping the playlist matters more
    // than its groups, so neither write stops the unlink.
    const groupKeys = { fromKey: playlistGroupKey(previous), toKey: kept._id }
    await store.dispatch('addPlaylistKeyToGroups', groupKeys)
    const saved = shared
      ? await store.dispatch('updatePlaylistFromSync', { playlist: kept, previous })
      : await withDataScope(null, () => DBPlaylistHandlers.upsertIfUnchanged({ ...kept, lastUpdatedAt: Date.now() }, previous))
    if (saved) {
      await store.dispatch('addPlaylistKeyToGroups', groupKeys)
      return true
    }
  }
  return false
}

/**
 * Adds the account's watch history to the active profile's history. Videos
 * already there keep their watch time and progress.
 * @returns {Promise<number>} how many videos the history has
 */
export async function importYouTubeWatchHistory() {
  const message = count => i18n.global.t('Settings.YouTube Account Settings.Importing Watch History', { count })
  const progress = startProgressBarOperation(store, { icon: ['fas', 'clock-rotate-left'], message: message(0), percentage: 0 })
  // The import goes to the profile active when it started.
  const scope = getDataScope()
  try {
    const videos = await getYouTubeWatchHistory(count => progress.update({ message: message(count) }))
    const records = youTubeHistoryRecords(videos, Date.now())
    if (getDataScope() !== scope || dataScopeLoading()) throw new Error('The profile changed during the import')
    if (records.length > 0 && await store.dispatch('importHistory', { records, rule: 'undated' }) !== true) {
      throw new Error('Could not save the watch history')
    }
    return records.length
  } finally {
    progress.finish()
  }
}

/**
 * Removes the playlists of a sign-in or channel no longer in use, or all of
 * them once playlist sync is off. They stay on YouTube.
 * @param {YouTubeAccount | null} account
 */
async function removeUnsyncedPlaylists(account) {
  if (!showsSharedPlaylists()) return
  const key = store.getters.getYouTubeAccountSyncPlaylists ? getYouTubeSyncKey(account) : null
  const ids = store.getters.getAllPlaylists
    .filter(playlist => playlist.youTube && playlist.youTube.accountKey !== key)
    .map(playlist => playlist._id)
  if (ids.length > 0) await store.dispatch('removePlaylists', ids)
}

/** The channels in All Channels now, which the YouTube account syncs with. */
function mainChannelIds(profiles = store.getters.getProfileList) {
  return new Set(profiles.find(profile => profile._id === MAIN_PROFILE_ID)?.subscriptions.map(channel => channel.id))
}

/**
 * Applies the subscription changes on YouTube since the last sync. Channels
 * subscribed to on YouTube are added to All Channels, and channels
 * unsubscribed from there leave every profile.
 * @param {YouTubeAccount} account
 */
async function syncSubscriptions(account) {
  const key = getYouTubeSyncKey(account)
  // Otherwise the comparison below takes a change that never reached YouTube
  // as one made there, and the two would stay apart.
  const pendingError = await sendPendingSubscriptions(account, mainChannelIds)
  // Subscriptions changed here while YouTube answers only reach it afterwards.
  const mainIdsAtRead = mainChannelIds()
  const remote = await getYouTubeAccountSubscriptions(account)
  throwIfAccountChanged(account)
  if (!store.getters.getYouTubeAccountSyncSubscriptions) return

  const profiles = store.getters.getProfileList
  const { subscriptions: previousIds, pendingSubscriptions } = getSyncState(key)
  const { added, removedIds, nextIds } = diffAccountChannels(previousIds, remote, mainChannelIds(), mainIdsAtRead, { pending: pendingSubscriptions })

  if (added.length > 0 && await store.dispatch('mergeImportedProfile', { _id: MAIN_PROFILE_ID, subscriptions: added }) !== true) {
    throw new Error('Could not save the subscriptions from YouTube')
  }
  if (removedIds.length > 0) {
    const removed = new Set(removedIds)
    // A removal that did not save must come again with the next sync.
    if (!await store.dispatch('removeChannelFromProfiles', {
      channelIds: removedIds,
      // The YouTube account syncs the shared subscriptions, not a separate profile's.
      profileIds: profiles
        .filter(profile => profile.separate !== true && profile.subscriptions.some(channel => removed.has(channel.id)))
        .map(profile => profile._id)
    })) {
      throw new Error('Could not remove the channels unsubscribed from on YouTube')
    }
  }
  await updateSyncState(key, { subscriptions: nextIds, subscriptionsSyncedAt: Date.now() })

  if (added.length > 0 || removedIds.length > 0) {
    const message = i18n.global.t('YouTube Account.Subscriptions Synced', { added: added.length, removed: removedIds.length })
    showToast({ message, icon: ['fas', 'subscriptions'] })
    recordNotification({
      kind: 'youtube-subscriptions',
      path: '/subscribedchannels',
      title: i18n.global.t('Settings.YouTube Account Settings.YouTube Account Settings'),
      body: message
    })
  }
  if (pendingError) throw pendingError
}

/**
 * Sends the subscription changes again that did not reach YouTube. Runs
 * inside the sync lock.
 * @param {YouTubeAccount} account
 * @param {() => Set<string>} getLocalIds the channels in All Channels now
 * @returns {Promise<unknown>} the error that stopped them, or null once all reached YouTube
 */
async function sendPendingSubscriptions(account, getLocalIds) {
  const key = getYouTubeSyncKey(account)
  const pending = getSyncState(key).pendingSubscriptions ?? []
  const due = pendingAccountChannelChanges(pending, getLocalIds())
  // Changes undone here since need nothing sent.
  if (due.length !== pending.length) {
    await updateSyncState(key, { pendingSubscriptions: due })
  }
  const channelKey = getYouTubeChannelKey(account)
  for (const [channelId, subscribed] of due) {
    // Each request goes to the channel in use, so after a channel switch or
    // turning sync off, the rest would change subscriptions no longer wanted
    // changed. The sync stops at the account check that follows.
    if (!store.getters.getYouTubeAccountSyncSubscriptions || getYouTubeChannelKey(getCurrentYouTubeAccount()) !== channelKey) return null
    // Undone here while an earlier one was on its way.
    if (getLocalIds().has(channelId) !== subscribed) {
      await updateSyncState(key, {
        pendingSubscriptions: updatePendingAccountChannelChanges(getSyncState(key).pendingSubscriptions, { sent: [channelId] })
      })
      continue
    }
    try {
      await sendSubscription(channelId, subscribed, key)
    } catch (error) {
      // Stop at the first failure instead of repeating it. The rest stays for
      // the next sync, which starts with the change after this one.
      await updateSyncState(key, {
        pendingSubscriptions: updatePendingAccountChannelChanges(getSyncState(key).pendingSubscriptions, { failed: [channelId], subscribed })
      }).catch(console.error)
      return error
    }
  }
  return null
}

/**
 * Sends one subscription change to YouTube, and makes it the comparison base
 * of the next sync. Runs inside the sync lock.
 * @param {string} channelId
 * @param {boolean} subscribed
 * @param {string} key
 */
async function sendSubscription(channelId, subscribed, key) {
  if (subscribed) {
    await subscribeOnYouTube(channelId)
  } else {
    await unsubscribeOnYouTube(channelId)
  }
  const { subscriptions: previous, pendingSubscriptions } = getSyncState(key)
  await updateSyncState(key, {
    ...(previous !== null
      ? { subscriptions: subscribed ? [...new Set([...previous, channelId])] : previous.filter(id => id !== channelId) }
      : {}),
    pendingSubscriptions: updatePendingAccountChannelChanges(pendingSubscriptions, { sent: [channelId] })
  })
}

let subscriptionPushes = Promise.resolve()

/**
 * Repeats a subscription change in OpenTubeX on the YouTube account, when
 * the user turned on subscription sync.
 * @param {string | string[]} channelIds
 * @param {boolean} subscribed
 * @param {YouTubeAccount | null} [account] the sign-in and channel in use when the change was made
 */
export function mirrorYouTubeSubscription(channelIds, subscribed, account = getCurrentYouTubeAccount()) {
  // Only YouTube channels can be subscribed to on YouTube.
  const youTubeChannelIds = [channelIds].flat().filter(channelId => /^UC[\w-]{22}$/.test(channelId))
  if (!account || !store.getters.getYouTubeAccountSyncSubscriptions || youTubeChannelIds.length === 0) {
    return Promise.resolve()
  }

  // Changes go out in the order they were made, so a quick unsubscribe
  // cannot finish before the subscribe it undoes.
  subscriptionPushes = subscriptionPushes.then(() => pushSubscriptions(youTubeChannelIds, subscribed, account))
  return subscriptionPushes
}

/**
 * @param {string[]} channelIds
 * @param {boolean} subscribed
 * @param {YouTubeAccount} account the sign-in and channel in use when the change was made
 */
async function pushSubscriptions(channelIds, subscribed, account) {
  const channelKey = getYouTubeChannelKey(account)
  const key = getYouTubeSyncKey(account)
  try {
    // One at a time, and stop at the first failure instead of repeating it.
    // The next sync sends the failed change and the rest again.
    for (const [index, channelId] of channelIds.entries()) {
      // The next sync compares with YouTube as it is after this change, so a
      // change made there in between is not missed. No sync may read YouTube
      // between the change and the comparison base.
      const sent = await withSyncLock(async () => {
        // After turning sync off, a channel switch, or signing out, the rest
        // would change subscriptions the user no longer wants changed.
        if (!store.getters.getYouTubeAccountSyncSubscriptions || getYouTubeChannelKey(getCurrentYouTubeAccount()) !== channelKey) return false
        // Another window can undo the change while it waits, and send that to YouTube first.
        // Reads the datastore, as its broadcast may still be on its way to the store.
        const mainIds = await DBProfileHandlers.find().then(mainChannelIds, error => {
          console.error(error)
          return mainChannelIds()
        })
        const isCurrent = id => mainIds.has(id) === subscribed
        if (!isCurrent(channelId)) return true
        try {
          await sendSubscription(channelId, subscribed, key)
        } catch (error) {
          await updateSyncState(key, {
            pendingSubscriptions: updatePendingAccountChannelChanges(getSyncState(key).pendingSubscriptions, {
              failed: channelIds.slice(index).filter(isCurrent),
              subscribed
            })
          }).catch(console.error)
          throw error
        }
        return true
      })
      if (!sent) return
    }
  } catch (error) {
    console.error(error)
    const details = { error: errorMessage(error) }
    showToast({
      message: subscribed
        ? i18n.global.t('YouTube Account.Subscribe Failed', details)
        : i18n.global.t('YouTube Account.Unsubscribe Failed', details),
      icon: ERROR_TOAST_ICON
    })
  }
}

/**
 * Saves a playlist as YouTube has it, unless it is unchanged since the last
 * sync. A playlist changed here meanwhile is left for the next sync.
 * @param {YouTubeAccount} account
 * @param {YouTubePlaylistSummary} summary
 * @param {boolean} force reads the playlist even when its count and first video are unchanged
 * @param {PlaylistRestore} [restore] what to take from YouTube, after YouTube refused an edit of it
 */
async function pullPlaylist(account, summary, force, restore = { name: false, description: false }) {
  const key = getYouTubeSyncKey(account)
  const saved = getLinkedPlaylists(key).find(playlist => playlist.youTube.playlistId === summary.playlistId)
  const renamed = saved !== undefined && saved.youTube.title !== summary.title
  if (saved && !force && !renamed && saved.youTube.signature === summary.signature) return

  const previous = saved ? deepCopy(toRaw(saved)) : null
  const savedVideos = previous?.videos ?? []
  // Liked videos only gains videos at its start, so the start and the count
  // show every change. Other playlists can change anywhere.
  const readAll = summary.playlistId !== LIKED_VIDEOS
  const { title, description, videos } = await getYouTubePlaylistVideos(summary.playlistId, account,
    readAll ? undefined : read => completeYouTubePlaylistVideos(read, savedVideos, summary.videoCount))
  throwIfPlaylistsChanged(account)
  if (!store.getters.getYouTubeAccountSyncPlaylists) return

  const merged = mergeYouTubePlaylistVideos(savedVideos, videos, {
    now: Date.now(),
    newestFirst: summary.playlistId === LIKED_VIDEOS,
    createId: generateRandomUniqueId
  })
  const name = summary.title || title || summary.playlistId
  /** @type {YouTubePlaylistLink} */
  const youTube = { playlistId: summary.playlistId, accountKey: key, title: summary.title, signature: summary.signature }
  // YouTube names Watch later and Liked videos itself and gives them no description,
  // so the ones here stay here.
  const hasOwnDescription = summary.playlistId !== LIKED_VIDEOS && summary.playlistId !== WATCH_LATER
  // A page without a description leaves the saved one alone.
  const remoteDescription = hasOwnDescription ? description : null
  if (remoteDescription !== null) youTube.description = remoteDescription
  else if (previous?.youTube.description !== undefined) youTube.description = previous.youTube.description

  if (!previous) {
    await store.dispatch('importPlaylist', {
      // The ID leads, as in the saved document, so later conditional saves can
      // compare the two.
      _id: `ft-playlist--${generateRandomUniqueId()}`,
      playlistName: name,
      protected: false,
      description: remoteDescription ?? '',
      videos: merged,
      // YouTube adds new likes at the start.
      ...(summary.playlistId === LIKED_VIDEOS ? { addVideosToTop: true } : {}),
      youTube
    })
    return
  }

  // A name changed here stays until the playlist is renamed on YouTube.
  await store.dispatch('updatePlaylistFromSync', {
    playlist: {
      ...previous,
      playlistName: renamed || restore.name ? name : previous.playlistName,
      description: mergeYouTubePlaylistDescription(previous.description, previous.youTube.description, remoteDescription, restore.description),
      videos: merged,
      youTube
    },
    previous
  })
}

/**
 * The playlists to sync: the account's own, Watch later, and Liked videos.
 * Playlists saved from other channels are left out.
 * @param {YouTubeAccount} account
 * @returns {Promise<YouTubePlaylistSummary[]>}
 */
async function getSyncedPlaylistSummaries(account) {
  const { playlists, ownedIds } = await getYouTubeAccountPlaylists(account)
  return playlists.filter(playlist => playlist.playlistId === LIKED_VIDEOS || ownedIds.has(playlist.playlistId))
}

/** @param {YouTubeAccount} account */
async function syncPlaylists(account) {
  // Synced once the shared playlists show again
  if (!showsSharedPlaylists()) return
  const key = getYouTubeSyncKey(account)
  const summaries = await getSyncedPlaylistSummaries(account)
  throwIfPlaylistsChanged(account)
  if (!store.getters.getYouTubeAccountSyncPlaylists) return

  // Deleted on YouTube
  const remoteIds = new Set(summaries.map(summary => summary.playlistId))
  const deleted = getLinkedPlaylists(key).filter(playlist => !remoteIds.has(playlist.youTube.playlistId))
  if (deleted.length > 0) await store.dispatch('removePlaylists', deleted.map(playlist => playlist._id))

  for (const summary of summaries) {
    await pullPlaylist(account, summary, false)
  }
  await updateSyncState(key, { playlistsSyncedAt: Date.now() })
}

/**
 * Brings changes from YouTube in. Each part only runs while its sync is on.
 * @param {object} [options]
 * @param {boolean} [options.subscriptions]
 * @param {boolean} [options.playlists]
 * @param {number} [options.ifOlderThan] skips parts synced more recently, in milliseconds
 * @param {boolean} [options.manual] started by the user, who sees failures and the result
 * @param {boolean} [options.waitForOtherWork] false skips the sync while other sync work runs
 * @returns {Promise<boolean>} whether the parts that ran succeeded; never rejects
 */
export async function syncWithYouTube({
  subscriptions = true,
  playlists = true,
  ifOlderThan = 0,
  manual = false,
  waitForOtherWork = true
} = {}) {
  // Until playlists and profiles load, they would all look new.
  if (!store.getters.getPlaylistsReady || store.getters.getProfileList.length === 0) return false

  let succeeded = true
  /**
   * @param {(account: YouTubeAccount) => Promise<void>} part
   * @param {YouTubeAccount} account
   */
  const run = async (part, account) => {
    const partSucceeded = await runAccountSyncPart(() => part(account), manual, error => (
      i18n.global.t('Settings.YouTube Account Settings.Sync Failed', { error })
    ))
    if (!partSucceeded) succeeded = false
  }

  await withSyncLock(async () => {
    const account = getSyncAccount()
    await run(removeUnsyncedPlaylists, account)
    if (!account) {
      succeeded = false
      return
    }
    const key = getYouTubeSyncKey(account)
    // Turning a sync on again starts over: subscriptions without the changes
    // from meanwhile, and both right away.
    const state = getSyncState(key)
    const reset = {
      ...(!store.getters.getYouTubeAccountSyncSubscriptions && (state.subscriptionsSyncedAt !== 0 || (state.pendingSubscriptions?.length ?? 0) > 0)
        ? { subscriptions: null, pendingSubscriptions: [], subscriptionsSyncedAt: 0 }
        : {}),
      ...(!store.getters.getYouTubeAccountSyncPlaylists && state.playlistsSyncedAt !== 0 ? { playlistsSyncedAt: 0 } : {})
    }
    if (Object.keys(reset).length > 0) await run(() => updateSyncState(key, reset), account)

    const now = Date.now()
    if (subscriptions && store.getters.getYouTubeAccountSyncSubscriptions &&
      now - getSyncState(key).subscriptionsSyncedAt >= ifOlderThan) {
      await run(syncSubscriptions, account)
    }
    if (playlists && store.getters.getYouTubeAccountSyncPlaylists &&
      now - getSyncState(key).playlistsSyncedAt >= ifOlderThan) {
      await run(syncPlaylists, account)
    }
  }, !waitForOtherWork)

  return succeeded
}

/**
 * Before a subscription feed refreshes, brings in the channels subscribed to
 * or unsubscribed from on YouTube. Skipped while other sync work runs, so a
 * long playlist sync cannot hold up the feed.
 * @param {boolean} automatic
 * @returns {Promise<boolean> | null} null without subscription sync, so the refresh need not wait
 */
export function syncYouTubeSubscriptionsBeforeRefresh(automatic) {
  if (!store.getters.getYouTubeAccountSyncSubscriptions || !getSyncAccount()) return null
  return syncWithYouTube({ playlists: false, ifOlderThan: MIN_SYNC_INTERVAL_MS, manual: !automatic, waitForOtherWork: false })
}

/**
 * Playlists waiting to be read again, so opening one twice reads it once.
 * @type {Map<string, PlaylistRestore>}
 */
const pendingPlaylistRefreshes = new Map()

/**
 * Reads an opened synced playlist again, which also finds videos moved on YouTube.
 * @param {string} localId
 * @param {PlaylistRestore} [restore] what to take from YouTube, after YouTube refused an edit of it
 */
export function refreshYouTubePlaylist(localId, restore = { name: false, description: false }) {
  const playlist = store.getters.getPlaylist(localId)
  const playlistId = playlist?.youTube?.playlistId
  if (!playlistId || !store.getters.getYouTubeAccountSyncPlaylists) return
  const pending = pendingPlaylistRefreshes.get(localId)
  if (pending) {
    pending.name ||= restore.name
    pending.description ||= restore.description
    return
  }
  const refresh = { ...restore }
  pendingPlaylistRefreshes.set(localId, refresh)

  withSyncLock(async () => {
    const account = getSyncAccount()
    if (!account || getYouTubeSyncKey(account) !== playlist.youTube.accountKey) return
    const summary = (await getSyncedPlaylistSummaries(account)).find(entry => entry.playlistId === playlistId)
    throwIfPlaylistsChanged(account)
    // Deleted on YouTube, which the next sync handles.
    if (summary) await pullPlaylist(account, summary, true, refresh)
  }).catch(error => {
    if (!(error instanceof AccountChangedError)) console.error(error)
  }).finally(() => pendingPlaylistRefreshes.delete(localId))
}

/**
 * Removes entries by their YouTube entries. Entries added here since the last
 * sync get theirs from the playlist first, as removing by video would also
 * remove the video's other entries.
 * @param {Extract<YouTubePlaylistChange, { type: 'remove' }>} change
 * @param {string} playlistId
 * @param {YouTubeAccount} account
 * @returns {Promise<object[]>}
 */
async function removalActions(change, playlistId, account) {
  let removed = change.videos
  if (removed.some(video => !video.youTubeSetVideoId)) {
    const { videos } = await getYouTubePlaylistVideos(playlistId, account)
    const resolved = new Map(resolveYouTubeSetVideoIds(change.playlist.videos, videos)
      .map(video => [video.playlistItemId, video.youTubeSetVideoId]))
    removed = removed.map(video => ({ ...video, youTubeSetVideoId: resolved.get(video.playlistItemId) ?? null }))
  }
  // Entries YouTube does not have need no removal.
  return removed
    .filter(video => video.youTubeSetVideoId)
    .map(video => ({ action: 'ACTION_REMOVE_VIDEO', setVideoId: video.youTubeSetVideoId }))
}

/**
 * @param {string} playlistId
 * @param {object[]} actions
 * @param {YouTubeAccount} account
 */
async function editInBatches(playlistId, actions, account) {
  for (let start = 0; start < actions.length; start += EDIT_BATCH_SIZE) {
    throwIfAccountChanged(account)
    await editYouTubePlaylist(playlistId, actions.slice(start, start + EDIT_BATCH_SIZE), account)
  }
}

/**
 * @param {Extract<YouTubePlaylistChange, { type: 'reorder' }>} change
 * @param {YouTubeAccount} account
 */
async function pushReorder(change, account) {
  const { playlistId } = change.playlist.youTube
  let current = change.previous.map(video => video.youTubeSetVideoId)
  let desired = change.playlist.videos
  // Without the order before, read the one YouTube has.
  if (current.length === 0 || current.some(id => !id) || desired.some(video => !video.youTubeSetVideoId)) {
    // Videos added here since the last sync need their YouTube entries to move.
    const { videos } = await getYouTubePlaylistVideos(playlistId, account)
    current = videos.map(video => video.setVideoId)
    desired = resolveYouTubeSetVideoIds(desired, videos)
  }
  const moves = planYouTubePlaylistMoves(
    current.filter(Boolean),
    desired.map(video => video.youTubeSetVideoId).filter(Boolean)
  )
  await editInBatches(playlistId, moves, account)
}

/**
 * @param {YouTubePlaylistChange} change
 * @param {string} playlistId the playlist on YouTube
 * @param {string} localId
 * @param {YouTubeAccount} account the sign-in and channel the playlist belongs to
 * @returns {Promise<boolean>} whether YouTube now lists the videos in another order
 */
async function pushPlaylistChange(change, playlistId, localId, account) {
  throwIfAccountChanged(account)
  // Turned off while the edit waited for other sync work
  if (!store.getters.getYouTubeAccountSyncPlaylists) return false
  const isLikedVideos = playlistId === LIKED_VIDEOS

  switch (change.type) {
    case 'add': {
      if (isLikedVideos) {
        for (const videoId of change.videoIds) {
          const record = startAccountRatingRecord('video', videoId, account)
          await rateYouTubeVideo(videoId, 'LIKE', account)
          // The watch page shows the like too.
          await record('LIKE')
        }
        break
      }
      await editInBatches(playlistId, change.videoIds.map(videoId => ({ action: 'ACTION_ADD_VIDEO', addedVideoId: videoId })), account)
      // YouTube adds to the end, so a playlist that adds to the start here
      // moves them there.
      const current = store.getters.getPlaylist(localId)
      if (current?.addVideosToTop === true) {
        await pushReorder({ type: 'reorder', playlist: deepCopy(toRaw(current)), previous: [] }, account)
      }
      // A playlist sorted on YouTube shows them where YouTube sorts them in.
      const sortOrder = getPlaylistSortOrder(current, store.getters.getUserPlaylistSortOrder)
      return sortOrder !== SORT_BY_VALUES.Custom && isSortedByYouTube(current, sortOrder)
    }
    case 'remove':
      if (isLikedVideos) {
        for (const video of change.videos) {
          const record = startAccountRatingRecord('video', video.videoId, account)
          await rateYouTubeVideo(video.videoId, 'INDIFFERENT', account)
          await record(null)
        }
      } else {
        await editInBatches(playlistId, await removalActions(change, playlistId, account), account)
      }
      break
    case 'reorder':
      if (!isLikedVideos) await pushReorder(change, account)
      break
    case 'details': {
      // YouTube names these itself, so their names here stay here.
      if (isLikedVideos || playlistId === WATCH_LATER) break
      const actions = []
      if (change.playlistName !== null) actions.push({ action: 'ACTION_SET_PLAYLIST_NAME', playlistName: change.playlistName })
      if (change.description !== null) actions.push({ action: 'ACTION_SET_PLAYLIST_DESCRIPTION', playlistDescription: change.description })
      await editYouTubePlaylist(playlistId, actions, account)
      break
    }
    case 'order': {
      // YouTube sorts Liked videos itself.
      const order = YOUTUBE_PLAYLIST_ORDERS[change.sortOrder]
      if (isLikedVideos || order === undefined) break
      await editYouTubePlaylist(playlistId, [{ action: 'ACTION_SET_PLAYLIST_VIDEO_ORDER', playlistVideoOrder: order }], account)
      return true
    }
    case 'delete':
      await deleteYouTubePlaylist(playlistId, account)
      break
  }
  return false
}

/** @param {YouTubePlaylistChange} change */
function handlePlaylistChange(change) {
  // Taken now, as the playlist can change before the edit goes out.
  const playlist = 'playlist' in change ? change.playlist : store.getters.getPlaylist(change.localId)
  const account = getSyncAccount()
  if (!sendsPlaylistChangesToYouTube(playlist, account)) return
  const { _id: localId, playlistName, youTube: { playlistId } } = playlist

  withSyncLock(() => pushPlaylistChange(change, playlistId, localId, account)).then(reordered => {
    // Reads YouTube's new order, which synced playlists show.
    if (reordered) refreshYouTubePlaylist(localId)
  }, error => {
    if (error instanceof AccountChangedError) return
    console.error(error)
    showToast({
      message: i18n.global.t('YouTube Account.Playlist Update Failed', { playlistName, error: errorMessage(error) }),
      icon: ERROR_TOAST_ICON
    })
    // Show what YouTube has instead of the edit it did not take.
    if (change.type === 'delete') {
      syncWithYouTube({ subscriptions: false })
    } else {
      refreshYouTubePlaylist(localId, restoreAfterRefusedEdit(change))
    }
  })
}

/**
 * Whether changes to the playlist go to YouTube too, which needs playlist sync
 * and the account that the playlist is synced from.
 * @param {{ youTube?: YouTubePlaylistLink } | null | undefined} playlist
 * @param {YouTubeAccount | null} [account]
 */
export function sendsPlaylistChangesToYouTube(playlist, account = getSyncAccount()) {
  return !!playlist?.youTube && account !== null && store.getters.getYouTubeAccountSyncPlaylists &&
    playlist.youTube.accountKey === getYouTubeSyncKey(account)
}

/** The characters YouTube refuses in playlist names and descriptions, for messages. */
export const YOUTUBE_REJECTED_PLAYLIST_CHARACTERS = '< >'

/**
 * Whether YouTube refuses this playlist name or description.
 * @param {string} text
 */
export function isRejectedByYouTube(text) {
  return /[<>]/.test(text)
}

/** Whether new playlists can be created on YouTube too. */
export function canCreateYouTubePlaylists() {
  return store.getters.getYouTubeAccountSyncPlaylists && getSyncAccount() !== null && showsSharedPlaylists()
}

/**
 * Creates a private playlist on YouTube and saves it here.
 * @param {{ playlistName: string, description?: string, videos: { videoId: string }[] }} playlist
 * @returns {Promise<boolean>} whether the playlist was saved here
 */
export async function createYouTubePlaylistWithVideos(playlist) {
  const account = getSyncAccount()
  if (!account) throw new Error('Not signed in to a YouTube account')
  const result = await withSyncLock(async () => {
    const playlistId = await createYouTubePlaylist(playlist.playlistName, playlist.videos.map(video => video.videoId), account)
    try {
      // A description YouTube refuses, as one copied from another playlist can be, stays here only.
      const description = playlist.description && !isRejectedByYouTube(playlist.description) ? playlist.description : ''
      if (description) {
        await editYouTubePlaylist(playlistId, [{ action: 'ACTION_SET_PLAYLIST_DESCRIPTION', playlistDescription: description }], account)
      }
      throwIfPlaylistsChanged(account)
      /** @type {YouTubePlaylistLink} */
      const youTube = { playlistId, accountKey: getYouTubeSyncKey(account), title: playlist.playlistName, description, signature: null }
      if (!await store.dispatch('addPlaylist', { ...playlist, youTube })) throw new Error('Could not save the playlist')
      return true
    } catch (error) {
      // Without a copy here, trying again would create a second one.
      await deleteYouTubePlaylist(playlistId, account).catch(cleanupError => console.error(cleanupError))
      throw error
    }
  })
  return result === true
}

/**
 * Starts syncing once settings, profiles, and playlists have loaded, and again
 * whenever the sync settings, the sign-in, or the channel change, or the
 * shared playlists show again after a separate profile.
 */
export function startYouTubeSync() {
  setYouTubePlaylistChangeListener(handlePlaylistChange)
  // Sync skips the shared playlists while a separate profile shows its own,
  // also removing those of a sign-in or playlist sync that ended meanwhile.
  store.subscribeAction({
    after: action => {
      if (action.type === 'loadDataScope' && showsSharedPlaylists()) syncWithYouTube({ ifOlderThan: MIN_SYNC_INTERVAL_MS })
    }
  })
  store.watch(
    () => [
      getYouTubeSyncKey(store.getters.getYouTubeAccount),
      store.getters.getYouTubeAccountSyncSubscriptions,
      store.getters.getYouTubeAccountSyncPlaylists
    ].join('\n'),
    () => syncWithYouTube({ ifOlderThan: MIN_SYNC_INTERVAL_MS })
  )
  syncWithYouTube({ ifOlderThan: STARTUP_SYNC_INTERVAL_MS })
}
