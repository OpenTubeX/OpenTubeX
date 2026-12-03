import store from '../store/index'
import { supportsYtDlp } from './ytDlpCapabilities'
import { configureShareActions, drainShareActions, onShareActionsQueued } from './shareActionQueue'
import { runShareAction, SHARE_ACTIONS, shareActionScope } from './shareActions'
import { getSharePlaylistId } from './sharePlaylist'

/**
 * Runs the actions that the Android share menu queued, now and whenever it
 * queues more, and keeps the menu's entries in line with the settings. Actions
 * for another profile's data wait until the app shows that profile.
 * @returns {Promise<() => void>} stops it
 */
export async function initializeAppShareActions() {
  if (!process.env.IS_CAPACITOR || process.env.IS_IOS) return () => {}
  const controller = new AbortController()
  // Android shows the message as a system toast, also over other apps.
  const run = () => drainShareActions(async ({ action, text }) => {
    if (!SHARE_ACTIONS.has(action)) return null
    return (await runShareAction(action, text, controller.signal)).message
  }, entry => shareActionScope(entry.scope) === store.getters.getActiveDataScope).catch(error => console.error('Unable to run the shared actions', error))

  const removeListener = await onShareActionsQueued(run)
  const stopWatching = store.watch(() => {
    if (!store.getters.getPlaylistsReady) return null
    return JSON.stringify({
      watchLater: getSharePlaylistId() === 'watchLater',
      scope: store.getters.getActiveDataScope,
      downloads: supportsYtDlp && store.getters.getEnableDownloads,
    })
  }, (value, previous) => {
    if (value === null) return
    configureShareActions(JSON.parse(value))
    // Runs the actions that waited for this profile.
    if (previous != null && JSON.parse(previous).scope !== JSON.parse(value).scope) run()
  }, { immediate: true })
  run()
  return () => {
    controller.abort()
    removeListener()
    stopWatching()
  }
}
