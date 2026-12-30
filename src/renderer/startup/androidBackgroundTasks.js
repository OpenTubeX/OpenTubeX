import { MAIN_PROFILE_ID } from '../../constants'
import { setDataScope } from '../../datastores/handlers/index'
import { waitForDatastores } from '../../datastores/index'
import i18n from '../i18n/index'
import {
  finishAndroidBackgroundTasks,
  markAndroidNotificationsSynced,
  setAndroidNotificationSync,
  setPeriodicBackgroundTask,
} from '../helpers/androidBackgroundSync.js'
import { suppressWatchedAndroidNotifications } from '../helpers/androidNotificationSuppressions.js'
import { handleRestoredAndroidAppData } from '../helpers/androidStorage.js'
import { checkCommentRepliesInBackground } from '../helpers/commentReplyNotifications.js'
import { loadCustomThemes } from '../helpers/customTheme.js'
import { checkLiveStreamsInBackground } from '../helpers/platformLiveNotifications.js'
import { isSyncReasonEnabled } from '../helpers/sync-server-scheduling.js'
import { drainShareActions, pendingShareActions } from '../helpers/shareActionQueue.js'
import { runShareAction, shareActionScope } from '../helpers/shareActions.js'

/**
 * Runs the background tasks once in the hidden renderer that the periodic job
 * loads while the Android app is closed, without mounting the app. Each task
 * turns itself off when its settings are off. The system share menu loads it
 * to run only the actions it queued, and Android to sync only before it shows
 * new notifications.
 * @param {import('vuex').Store<any>} store
 * @param {'periodic' | 'share' | 'notifications'} reason
 */
export async function runAndroidBackgroundTasks(store, reason) {
  // Android waits for a renderer loaded before notifications to sync.
  let finishedSync = reason !== 'notifications'
  try {
    await waitForDatastores()
    const { hasExistingSettings } = await store.dispatch('grabUserSettings')
    // The loaders report failures instead of throwing. Syncing default data
    // would look like deleting the library, which pauses automatic sync.
    if (hasExistingSettings === null) throw new Error('Unable to load the settings')
    // Restored app data must not sync as the installation it came from.
    await handleRestoredAndroidAppData(store)
    await store.dispatch('loadAndroidProxySettings')
    // Before the other tasks, as it can switch to a separate profile's data,
    // which the sync must not see. Actions queued later run in another renderer.
    if (reason !== 'notifications') {
      await runShareActions(store).catch(error => console.error('Android share actions failed', error))
    }
    if (reason === 'share') return
    // A library that failed to load must not sync, as its data would look deleted.
    let libraryLoaded = false
    const synced = sync(store, () => { libraryLoaded = true })
    let initialSyncEnded = false
    synced.then(done => { if (done) markAndroidNotificationsSynced() }, () => {})
      .finally(() => { initialSyncEnded = true })
    // The checks show what they find once a sync brought what other devices
    // read, removed or watched, also when a long check finds something later,
    // or after the first sync failed, for example while offline.
    setAndroidNotificationSync(async () => {
      if (!initialSyncEnded || !libraryLoaded) return synced
      try {
        // Null or nothing when it skipped the sync, as while offline.
        return await store.dispatch('syncSyncServerInBackground', true) != null
      } finally {
        await suppressWatchedAndroidNotifications()
      }
    })
    await Promise.all([
      synced,
      ...reason === 'notifications' ? [] : [checkCommentRepliesInBackground(), checkLiveStreamsInBackground()],
    ].map(task => task.catch(error => console.error('Android background task failed', error))))
    if (reason === 'notifications') finishedSync = await synced.catch(() => false)
  } catch (error) {
    console.error('Android background tasks failed', error)
  } finally {
    await finishAndroidBackgroundTasks(finishedSync).catch(() => {})
  }
}

/**
 * @param {import('vuex').Store<any>} store
 * @param {() => void} onLibraryLoaded
 * @returns {Promise<boolean>} whether it synced, rather than skipping or failing quietly, as while offline
 */
async function sync(store, onLibraryLoaded) {
  const settings = store.state.settings
  if (!settings.syncServerEnabled || !settings.syncServerToken || !settings.syncServerAutoSync ||
      !isSyncReasonEnabled(settings, 'automatic')) {
    // Automatic sync was turned off without cancelling the task.
    setPeriodicBackgroundTask('sync', false)
    return false
  }
  // The sync compares everything it syncs with the last synced state, so
  // anything left unloaded here would look deleted. Load it as App.vue does.
  store.commit('setCustomThemes', await loadCustomThemes())
  const [profilesLoaded, historyLoaded] = await Promise.all([
    store.dispatch('grabAllProfiles', i18n.global.t('Profile.All Channels')),
    store.dispatch('grabHistory'),
    store.dispatch('grabAllPlaylists'),
  ])
  if (profilesLoaded === null || !historyLoaded || !store.state.playlists.playlistsReady) {
    throw new Error('Unable to load the library')
  }
  onLibraryLoaded()
  // These are the shared libraries. A separate default profile syncs its own
  // while it is active in the app.
  store.commit('setActiveProfile', MAIN_PROFILE_ID)
  // Open tabs and live reminders belong to the app's renderer, so they sync
  // when the app opens.
  const lastSyncAt = settings.syncServerLastSyncAt
  try {
    // Notifications wait for this sync, so it does not skip a recent one.
    await store.dispatch('initializeSyncServer', { skipIfRecent: false })
  } finally {
    // Uploads watched on another device need no notification here, also
    // when a later stage failed after the history synced.
    await suppressWatchedAndroidNotifications()
  }
  // Pairing or disconnecting resets it instead.
  return settings.syncServerLastSyncAt > lastSyncAt
}

/**
 * Runs the actions of the system share menu in the data of the profile the
 * app showed when they were queued, and returns to the shared data afterwards.
 * @param {import('vuex').Store<any>} store
 */
async function runShareActions(store) {
  // The app runs those that hidden renderers failed at too often.
  const runsHere = entry => entry.runsHidden !== false
  const actions = (await pendingShareActions()).filter(runsHere)
  if (actions.length === 0) return
  if (await store.dispatch('grabAllProfiles', i18n.global.t('Profile.All Channels')) === null) {
    throw new Error('Unable to load the profiles')
  }
  const signal = new AbortController().signal
  const leftToApp = new Set()
  for (const scope of new Set(actions.map(entry => shareActionScope(entry.scope)))) {
    try {
      setDataScope(scope)
      await store.dispatch('loadWatchQueueScope', scope)
      await store.dispatch('grabAllPlaylists')
      if (!store.state.playlists.playlistsReady) throw new Error('Unable to load the playlists')
      // Marking a video as watched reads its record, and the history before it writes.
      store.commit('setHistoryDeferred', true)
      await drainShareActions(
        async ({ id, action, text, playlistId, fromNotification }) => {
          const { ok, message } = await runShareAction(action, text, signal, undefined, playlistId)
          if (ok || !fromNotification) return message
          // The notification is gone and its open shade hides toasts, so the
          // app tries again, for example once it is online.
          leftToApp.add(id)
          return false
        },
        entry => runsHere(entry) && !leftToApp.has(entry.id) && shareActionScope(entry.scope) === scope
      )
    } finally {
      setDataScope(null)
      await store.dispatch('loadWatchQueueScope', null)
      store.commit('setAllPlaylists', [])
      store.commit('setPlaylistsReady', false)
      store.commit('setHistoryCacheSorted', [])
      store.commit('setHistoryCacheById', {})
    }
  }
}
