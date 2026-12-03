import store from '../store/index'
import { showToast } from './utils'
import { supportsYtDlp } from './ytDlpCapabilities'
import { configureShareActions, drainShareActions, onShareActionsQueued } from './shareActionQueue'
import { runShareAction, SHARE_ACTIONS } from './shareActions'
import { getSharePlaylistId } from './sharePlaylist'

const ACTION_ICONS = {
  favorites: ['fas', 'heart'],
  playlist: ['fas', 'bookmark'],
  queue: ['fas', 'queue'],
  download: ['fas', 'download'],
}

/**
 * Runs the actions that the system share menu queued, now and whenever it
 * queues more, and keeps the menu's entries in line with the settings.
 * @param {(text: string) => Promise<void>} openSharedText Opens the shared
 *   link like the "OpenTubeX" entry, for the iOS share extension's Open action.
 * @returns {Promise<() => void>} stops it
 */
export async function initializeAppShareActions(openSharedText) {
  if (!process.env.IS_CAPACITOR) return () => {}
  const controller = new AbortController()
  const run = () => drainShareActions(async ({ action, text }) => {
    if (action === 'open') {
      await openSharedText(text)
      return null
    }
    if (!SHARE_ACTIONS.has(action)) return null
    const { ok, message } = await runShareAction(action, text, controller.signal)
    // Android shows the message as a system toast, also over other apps.
    if (!process.env.IS_IOS) return message
    showToast({ message, icon: ok ? ACTION_ICONS[action] : ['fas', 'circle-exclamation'] })
    return null
  }).catch(error => console.error('Unable to run the shared actions', error))

  const removeListener = await onShareActionsQueued(run)
  const stopWatching = store.watch(() => {
    if (!store.getters.getPlaylistsReady) return null
    const playlistId = getSharePlaylistId()
    return JSON.stringify({
      playlistName: store.getters.getPlaylist(playlistId)?.playlistName ?? '',
      watchLater: playlistId === 'watchLater',
      downloads: supportsYtDlp && store.getters.getEnableDownloads,
    })
  }, value => {
    if (value !== null) configureShareActions(JSON.parse(value))
  }, { immediate: true })
  run()
  return () => {
    controller.abort()
    removeListener()
    stopWatching()
  }
}
