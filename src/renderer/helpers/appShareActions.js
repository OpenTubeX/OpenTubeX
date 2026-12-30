import store from '../store/index'
import { showToast } from './utils'
import { getDataScope } from '../../datastores/handlers/index'
import { dataScopeLoading } from './sync-data-scope'
import { supportsYtDlp } from './ytDlpCapabilities'
import { configureShareActions, drainShareActions, onShareActionsQueued } from './shareActionQueue'
import { ACTION_ICONS } from './shareActionIcons'
import { runShareAction, SHARE_ACTIONS, shareActionScope } from './shareActions'
import { getSharePlaylistId } from './sharePlaylist'
import { systemNotificationButtons } from './systemNotificationButtons'

// The actions that change a profile's data; downloads and opening a link run
// in any profile.
const PROFILE_ACTIONS = new Set(['favorites', 'playlist', 'queue', 'watched'])

/**
 * Runs the actions that the system share menu and the buttons of Android's
 * upload notifications queued, now and whenever they queue more, and keeps the
 * entries and buttons in line with the settings. Actions for another profile's
 * data wait until the app shows that profile.
 * @param {(text: string) => Promise<void>} openSharedText Opens the shared
 *   link like the "OpenTubeX" entry, for the iOS share extension's Open action.
 * @returns {Promise<() => void>} stops it
 */
export async function initializeAppShareActions(openSharedText) {
  if (!process.env.IS_CAPACITOR) return () => {}
  const controller = new AbortController()
  // Profile actions wait until the store shows their profile's data: a switch
  // changes the active profile before it loads its data, and a failed load
  // leaves the playlists unready.
  const runsHere = ({ action, scope }) => {
    if (!PROFILE_ACTIONS.has(action)) return true
    const target = shareActionScope(scope)
    return target === store.getters.getActiveDataScope && target === getDataScope() &&
      dataScopeLoading() === null && store.getters.getPlaylistsReady
  }
  const run = () => {
    // Runs the actions that wait for the switch once it loaded.
    dataScopeLoading()?.finally(() => { if (!controller.signal.aborted) run() }).catch(() => {})
    return drain()
  }
  const drain = () => drainShareActions(async entry => {
    if (entry.action === 'open') {
      await openSharedText(entry.text)
      return null
    }
    if (!SHARE_ACTIONS.has(entry.action)) return null
    const { ok, message } = await runShareAction(entry.action, entry.text, controller.signal, () => runsHere(entry), entry.playlistId)
    // Android shows the message as a system toast, also over other apps.
    if (!process.env.IS_IOS) return message
    showToast({ message, icon: ok ? ACTION_ICONS[entry.action] : ['fas', 'circle-exclamation'] })
    return null
  }, runsHere).catch(error => console.error('Unable to run the shared actions', error))

  const removeListener = await onShareActionsQueued(run)
  // Until the playlists load, the entries keep their labels, but later shares
  // already go to the profile the app shows.
  let configuration = { watchLater: store.getters.getSharePlaylistId === 'watchLater' }
  // The iOS share extension shows the playlist's name.
  const playlistEntry = () => {
    const playlistId = getSharePlaylistId()
    return {
      watchLater: playlistId === 'watchLater',
      playlistName: store.getters.getPlaylist(playlistId)?.playlistName ?? '',
      notificationButtons: systemNotificationButtons(),
    }
  }
  const stopWatching = store.watch(() => {
    const scope = store.getters.getActiveDataScope
    // A switch changes the scope before it clears the previous profile's playlists.
    const ready = store.getters.getPlaylistsReady && scope === getDataScope()
    return JSON.stringify({
      ready,
      scope,
      downloads: supportsYtDlp && store.getters.getEnableDownloads,
      ...(ready ? playlistEntry() : {}),
    })
  }, (value, previous) => {
    const { ready, notificationButtons, ...changes } = JSON.parse(value)
    configuration = { ...configuration, ...changes }
    // Without buttons, Android keeps the last ones with the profile they are for.
    configureShareActions({ ...configuration, ...(ready ? { notificationButtons } : {}) })
    const last = previous ? JSON.parse(previous) : null
    // Runs the actions that waited for the playlists or for this profile.
    if (!last || (ready && !last.ready) || last.scope !== changes.scope) run()
  }, { immediate: true })
  run()
  return () => {
    controller.abort()
    removeListener()
    stopWatching()
  }
}
