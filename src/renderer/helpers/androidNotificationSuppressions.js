import { DBHistoryHandlers, getDataScope } from '../../datastores/handlers/index'
import { isHistoryEntryWatched } from '../../history'
import store from '../store/index'
import { setAndroidNotificationSync, suppressAndroidNotifications } from './androidBackgroundSync.js'
import { capacitorNotificationHistory } from './capacitorNotificationHistory.js'
import { closeDeferredReminders, suppressDismissedAndroidNotifications } from './capacitorSystemNotifications.js'

// Android announces uploads up to a week old, but its automatic downloads check
// everything a channel lists, which can be months old.
const WATCHED_WINDOW_MS = 365 * 24 * 60 * 60 * 1000
const WATCHED_LIMIT = 1000

function toRecentEntry(record) {
  return { videoId: record.videoId, timeWatched: record.timeWatched, finished: isHistoryEntryWatched(record) }
}

/**
 * @param {object[]} history newest first
 * @param {number} [since]
 * @returns {{ videoId: string, timeWatched: number, finished: boolean }[]}
 */
function getRecentlyWatchedStoreEntries(history, since = Date.now() - WATCHED_WINDOW_MS) {
  const entries = []
  for (const record of history) {
    if (entries.length === WATCHED_LIMIT || !(record.timeWatched >= since)) break
    entries.push(toRecentEntry(record))
  }
  return entries
}

/**
 * The videos watched recently in any profile, newest first. Notifications
 * cover the channels of every profile, while the store only holds the history
 * of one data scope. That one comes from the store, which has it loaded and
 * reflects its writes, rather than from reading the whole history again.
 */
async function getRecentlyWatchedEntries() {
  const since = Date.now() - WATCHED_WINDOW_MS
  const scope = getDataScope()
  const others = await DBHistoryHandlers.findRecentlyWatchedInEveryScope(since, WATCHED_LIMIT, scope)
  // A switch to another profile's data meanwhile runs this again once its history loads.
  const shown = scope === getDataScope() ? store.state.history.historyCacheSorted : []
  const entries = [...others.map(toRecentEntry), ...getRecentlyWatchedStoreEntries(shown, since)]
  return entries.sort((a, b) => b.timeWatched - a.timeWatched)
}

function getNewestIds(entries) {
  return [...new Set(entries.map(entry => entry.videoId))].slice(0, WATCHED_LIMIT)
}

/**
 * Keeps Android from announcing videos in the watch history, also ones watched on
 * another device, and from automatically downloading those that count as watched.
 */
export async function suppressWatchedAndroidNotifications() {
  const entries = await getRecentlyWatchedEntries()
  return suppressAndroidNotifications({
    watched: getNewestIds(entries),
    finished: getNewestIds(entries.filter(entry => entry.finished))
  })
}

/**
 * Keeps Android from announcing what the user already watched, read or
 * removed, and removes such notifications it showed. Syncs before the hidden
 * app shows notifications. The renderer that syncs while the app is closed
 * does both after its sync.
 * @returns {() => void} stops following the watch history
 */
export function startAndroidNotificationSuppressions() {
  if (!process.env.IS_ANDROID) return () => {}
  capacitorNotificationHistory.getDismissals().then(suppressDismissedAndroidNotifications)
  closeDeferredReminders()
  let update = Promise.resolve()
  setAndroidNotificationSync(async () => {
    try {
      // Null or nothing when it skipped the sync, as while offline.
      return await store.dispatch('syncSyncServerInBackground', true) != null
    } finally {
      // Queued behind the reads that the synced history started, also when a
      // later stage failed, so Android has the newest watched videos before it
      // shows anything.
      update = update.then(suppressWatchedAndroidNotifications).catch(error => console.error(error))
      await update
    }
  })
  // Reads the histories again when a video joins or leaves the recent history
  // the store shows or its watched status changes, or when separate profiles
  // come or go. Datastore reads queue behind the history writes the store
  // reflects.
  return store.watch(
    state => [
      ...state.profiles.profileList.filter(profile => profile.separate === true).map(profile => profile._id),
      ...getRecentlyWatchedStoreEntries(state.history.historyCacheSorted).map(entry => `${entry.videoId} ${entry.finished}`),
    ].join('\n'),
    () => {
      update = update.then(suppressWatchedAndroidNotifications).catch(error => console.error(error))
    },
    { immediate: true }
  )
}
