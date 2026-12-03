import store from '../store/index'
import { getDataScope } from '../../datastores/handlers/index'
import { dataScopeLoading } from './sync-data-scope'
import { supportsYtDlp } from './ytDlpCapabilities'
import { configureShareActions, drainShareActions, onShareActionsQueued } from './shareActionQueue'
import { runShareAction, SHARE_ACTIONS, shareActionScope } from './shareActions'
import { getSharePlaylistId } from './sharePlaylist'

// The actions that change a profile's data; downloads run in any profile.
const PROFILE_ACTIONS = new Set(['favorites', 'playlist', 'queue'])

/**
 * Runs the actions that the Android share menu queued, now and whenever it
 * queues more, and keeps the menu's entries in line with the settings. Actions
 * for another profile's data wait until the app shows that profile.
 * @returns {Promise<() => void>} stops it
 */
export async function initializeAppShareActions() {
  if (!process.env.IS_CAPACITOR || process.env.IS_IOS) return () => {}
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
  // Android shows the message as a system toast, also over other apps.
  const run = () => {
    // Runs the actions that wait for the switch once it loaded.
    dataScopeLoading()?.finally(() => { if (!controller.signal.aborted) run() }).catch(() => {})
    return drain()
  }
  const drain = () => drainShareActions(async entry => {
    if (!SHARE_ACTIONS.has(entry.action)) return null
    return (await runShareAction(entry.action, entry.text, controller.signal, () => runsHere(entry))).message
  }, runsHere).catch(error => console.error('Unable to run the shared actions', error))

  const removeListener = await onShareActionsQueued(run)
  // Until the playlists load, the entries keep their labels, but later shares
  // already go to the profile the app shows.
  let configuration = { watchLater: store.getters.getSharePlaylistId === 'watchLater' }
  const stopWatching = store.watch(() => {
    const ready = store.getters.getPlaylistsReady
    return JSON.stringify({
      ready,
      scope: store.getters.getActiveDataScope,
      downloads: supportsYtDlp && store.getters.getEnableDownloads,
      ...(ready ? { watchLater: getSharePlaylistId() === 'watchLater' } : {}),
    })
  }, (value, previous) => {
    const { ready, ...changes } = JSON.parse(value)
    configuration = { ...configuration, ...changes }
    configureShareActions(configuration)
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
