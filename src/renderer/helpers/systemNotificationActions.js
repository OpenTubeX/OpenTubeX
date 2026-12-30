import store from '../store/index'
import { getDataScope } from '../../datastores/handlers/index'
import { ACTION_ICONS } from './shareActionIcons'
import { runShareAction } from './shareActions'
import { systemNotificationActionLabels } from './systemNotificationActionLabels'
import { dataScopeLoading } from './sync-data-scope'
import { showToast } from './utils'

/**
 * Runs what the buttons of the desktop's system notifications do, now and
 * whenever the main process has more for this window's profile, and tells it
 * their labels.
 * Android runs them as shared actions, see `initializeAppShareActions`.
 * @returns {() => void} stops it
 */
export function startSystemNotificationActions() {
  const controller = new AbortController()
  const { notificationHistory } = window.ftElectron

  /** @param {{ action: import('./shareActions').ShareAction, text: string }} entry */
  async function runAction({ action, text }) {
    const scope = getDataScope()
    try {
      // Dropped after a profile switch, so that it can't write into the other profile's data.
      const { ok, message } = await runShareAction(action, text, controller.signal, () => scope === getDataScope())
      if (ok) showToast({ message, icon: ACTION_ICONS[action] })
      else showFailure(message)
    } catch (error) {
      if (error?.name !== 'AbortError') console.error('Unable to run a notification action', error)
    }
  }

  /** The user pressed the button outside the app, which can be hidden, so a failure waits for them. */
  function showFailure(message) {
    const show = () => showToast({ message, icon: ['fas', 'circle-exclamation'], important: true })
    if (document.hasFocus()) show()
    else window.addEventListener('focus', show, { once: true, signal: controller.signal })
  }

  /** The data scope this window shows, or undefined until its playlists loaded. */
  function shownScope() {
    const scope = store.getters.getActiveDataScope
    return store.getters.getPlaylistsReady && scope === getDataScope() && dataScopeLoading() === null ? scope : undefined
  }

  async function run() {
    // Runs the actions for the profile that a switch is loading.
    dataScopeLoading()?.finally(() => { if (!controller.signal.aborted) start() }).catch(() => {})
    const scope = shownScope()
    if (scope === undefined) return
    for (const entry of await notificationHistory.takeActions(scope)) await runAction(entry)
  }
  const start = () => run().catch(error => console.error('Unable to run the notification actions', error))

  /** Notifications act on the profile of the window used last. */
  function configure() {
    const { getPlaylistsReady, getActiveDataScope } = store.getters
    // The labels include a playlist's name, so they wait for the playlists.
    if (getPlaylistsReady) notificationHistory.configureActions(systemNotificationActionLabels(), getActiveDataScope)
  }

  const stopListening = notificationHistory.onActionsQueued(start)
  window.addEventListener('focus', configure, { signal: controller.signal })
  const stopWatching = store.watch(
    () => JSON.stringify([store.getters.getPlaylistsReady, store.getters.getActiveDataScope, systemNotificationActionLabels()]),
    () => {
      configure()
      start()
    },
    { immediate: true }
  )
  return () => {
    controller.abort()
    stopListening()
    stopWatching()
  }
}
