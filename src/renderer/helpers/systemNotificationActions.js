import store from '../store/index'
import i18n from '../i18n/index'
import { getDataScope } from '../../datastores/handlers/index'
import { ACTION_ICONS } from './shareActionIcons'
import { runShareAction } from './shareActions'
import { dataScopeLoading } from './sync-data-scope'
import { systemNotificationButtons } from './systemNotificationButtons'
import { showToast } from './utils'

/**
 * Runs what the buttons of the desktop's system notifications do, now and
 * whenever the main process has more for this window's profile, and tells it
 * the buttons. Android runs them as shared actions, see `initializeAppShareActions`.
 * @returns {() => void} stops it
 */
export function startSystemNotificationActions() {
  const controller = new AbortController()
  const { notificationHistory } = window.ftElectron

  /**
   * @param {import('../../main/notificationActions').QueuedNotificationAction} entry
   * @param {string | null} scope the data scope it is for
   * @returns {Promise<boolean>} false when the window went away before it finished, which leaves the action to another one
   */
  async function runAction({ action, text, playlistId }, scope) {
    const canWrite = () => {
      if (shownScope() !== scope) return false
      // Tells that it ran right before it adds to the queue, which happens at once. If this window closed afterwards,
      // another one would add it twice. The others can repeat, so they stay recoverable until they saved.
      if (action === 'queue') notificationHistory.takeAction(undefined)
      return true
    }
    try {
      const { ok, message } = await runShareAction(action, text, controller.signal, canWrite, playlistId)
      if (ok) showToast({ message, icon: ACTION_ICONS[action] })
      else showFailure(message)
    } catch (error) {
      if (controller.signal.aborted) return false
      if (error?.name !== 'AbortError') console.error('Unable to run a notification action', error)
      // Also after a profile switch while the video loaded, as it must not write into the other profile's data
      showFailure(i18n.global.t('Share.Video Information Failed'))
    }
    return true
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

  let running = false
  let runAgain = false

  // One at a time, so the others stay queued for their profile when the user switches it.
  async function run() {
    for (let ran = true; ran;) {
      const scope = controller.signal.aborted ? undefined : shownScope()
      // Also without a scope, as this tells the main process that the last one ended, such as when it failed.
      const entry = await notificationHistory.takeAction(scope)
      if (entry === null) return
      ran = await runAction(entry, scope)
    }
  }

  function start() {
    // Runs the actions for the profile that a switch is loading.
    dataScopeLoading()?.finally(() => { if (!controller.signal.aborted) start() }).catch(() => {})
    if (running) {
      runAgain = true
      return
    }
    running = true
    run().catch(error => console.error('Unable to run the notification actions', error)).finally(() => {
      running = false
      // Once the window goes away, taking another one would tell that an interrupted one ran.
      if (!runAgain || controller.signal.aborted) return
      runAgain = false
      start()
    })
  }

  const stopListening = notificationHistory.onActionsQueued(start)
  // The buttons include a playlist's name, so they wait for the playlists. A
  // switch changes the scope before it clears the previous profile's playlists.
  const stopWatching = store.watch(
    () => {
      const scope = store.getters.getActiveDataScope
      return store.getters.getPlaylistsReady && scope === getDataScope()
        ? JSON.stringify({ ...systemNotificationButtons(), scope })
        : null
    },
    buttons => {
      if (buttons === null) return
      notificationHistory.configureActions(JSON.parse(buttons))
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
