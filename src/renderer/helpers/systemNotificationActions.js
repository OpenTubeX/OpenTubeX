import store from '../store/index'
import { getDataScope } from '../../datastores/handlers/index'
import { ACTION_ICONS } from './shareActionIcons'
import { runShareAction } from './shareActions'
import { systemNotificationActionLabels } from './systemNotificationActionLabels'
import { showToast } from './utils'

/**
 * Runs what the buttons of the desktop's system notifications do, now and
 * whenever the main process hands this window more, and tells it their labels.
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

  async function run() {
    for (const entry of await notificationHistory.takeActions()) await runAction(entry)
  }
  const start = () => run().catch(error => console.error('Unable to run the notification actions', error))

  const stopListening = notificationHistory.onActionsQueued(start)
  // The labels include a playlist's name, so they wait for the playlists.
  const stopWatching = store.watch(
    () => store.getters.getPlaylistsReady ? JSON.stringify(systemNotificationActionLabels()) : null,
    labels => { if (labels) notificationHistory.configureActions(JSON.parse(labels)) },
    { immediate: true }
  )
  start()
  return () => {
    controller.abort()
    stopListening()
    stopWatching()
  }
}
