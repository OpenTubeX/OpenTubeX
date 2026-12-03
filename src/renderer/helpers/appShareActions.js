import store from '../store/index'
import { showToast } from './utils'
import { getDataScope } from '../../datastores/handlers/index'
import { dataScopeLoading } from './sync-data-scope'
import { supportsYtDlp } from './ytDlpCapabilities'
import { configureShareActions, drainShareActions, onShareActionsQueued } from './shareActionQueue'
import { runShareAction, SHARE_ACTIONS, shareActionScope } from './shareActions'
import { getSharePlaylistId } from './sharePlaylist'

const ACTION_ICONS = {
  favorites: ['fas', 'heart'],
  playlist: ['fas', 'bookmark'],
  queue: ['fas', 'queue'],
  download: ['fas', 'download'],
}

// The actions that change a profile's data; downloads and opening a link run
// in any profile.
const PROFILE_ACTIONS = new Set(['favorites', 'playlist', 'queue'])

/**
 * Runs the actions that the system share menu queued, now and whenever it
 * queues more, and keeps the menu's entries in line with the settings. Actions
 * for another profile's data wait until the app shows that profile.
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
    const { ok, message } = await runShareAction(entry.action, entry.text, controller.signal, () => runsHere(entry))
    // Android shows the message as a system toast, also over other apps.
    if (!process.env.IS_IOS) return message
    showToast({ message, icon: ok ? ACTION_ICONS[entry.action] : ['fas', 'circle-exclamation'] })
    return null
  }, runsHere).catch(error => console.error('Unable to run the shared actions', error))

  const removeListener = await onShareActionsQueued(run)
  const stopWatching = store.watch(() => {
    if (!store.getters.getPlaylistsReady) return null
    const playlistId = getSharePlaylistId()
    return JSON.stringify({
      playlistName: store.getters.getPlaylist(playlistId)?.playlistName ?? '',
      watchLater: playlistId === 'watchLater',
      scope: store.getters.getActiveDataScope,
      downloads: supportsYtDlp && store.getters.getEnableDownloads,
    })
  }, (value, previous) => {
    if (value === null) return
    configureShareActions(JSON.parse(value))
    // Runs the actions that waited for the playlists or for this profile.
    if (previous == null || JSON.parse(previous).scope !== JSON.parse(value).scope) run()
  }, { immediate: true })
  run()
  return () => {
    controller.abort()
    removeListener()
    stopWatching()
  }
}
