import { registerPluginOnce } from './capacitorPlugins'

/**
 * The native queue of the system share menu's entries, and of the buttons on
 * Android's upload notifications, that run without opening the app. Android
 * hands them to the app's renderer, or to a hidden one while the app is
 * closed. The iOS share extension cannot run the app's code, so the app runs
 * them once it opens.
 */
const ShareQueue = process.env.IS_CAPACITOR
  ? registerPluginOnce(process.env.IS_IOS ? 'IOSShare' : 'AndroidShare')
  : null

/**
 * @typedef QueuedShareAction
 * @property {string} id
 * @property {import('./shareActions').ShareAction | 'open'} action `open` comes only from iOS.
 * @property {string} text
 * @property {string | null} [scope] The data scope of the profile the app
 *   showed when the action was queued, see `shareActionScope`.
 * @property {string | null} [playlistId] The playlist that a notification's
 *   button named, on Android.
 * @property {boolean} [fromNotification] true on Android when a button of a
 *   notification queued it.
 * @property {boolean} [runsHidden] false on Android once hidden renderers used
 *   up their attempts at it, which leaves it to the app.
 */

/** @type {Promise<void> | null} */
let draining = null
let drainAgain = false

/**
 * Runs the queued actions one at a time until none that `accepts` is left;
 * the others stay queued. A call while they run checks the queue again
 * afterwards, with the first call's functions.
 * @param {(entry: QueuedShareAction) => Promise<string | null | false>} run
 *   Returns the message the native side shows, as Android shows them as system
 *   toasts, or false to leave the action queued, which `accepts` then rejects.
 * @param {(entry: QueuedShareAction) => boolean} [accepts]
 * @returns {Promise<void>}
 */
export function drainShareActions(run, accepts = () => true) {
  if (!ShareQueue) return Promise.resolve()
  if (draining) {
    drainAgain = true
    return draining
  }
  draining = (async () => {
    do {
      drainAgain = false
      const actions = (await pendingShareActions()).filter(accepts)
      let interrupted = false
      for (const entry of actions) {
        // The app may have switched profiles while an earlier one ran.
        if (!accepts(entry)) continue
        let message = null
        try {
          message = await run(entry)
        } catch (error) {
          // The renderer is going away, or the profile changed, which runs
          // the drain again; the action stays queued for then.
          if (error?.name === 'AbortError') {
            interrupted = true
            break
          }
          console.error('Unable to run a shared action', error)
        }
        if (message === false) continue
        await ShareQueue.completeAction({ id: entry.id, ...(message ? { message } : {}) })
      }
      if (actions.length > 0 && !interrupted) drainAgain = true
    } while (drainAgain)
  })().finally(() => { draining = null })
  return draining
}

/**
 * The actions the share menu queued, which a hidden renderer checks before it
 * loads the library to run them.
 * @returns {Promise<QueuedShareAction[]>}
 */
export async function pendingShareActions() {
  if (!ShareQueue) return []
  const { actions } = await ShareQueue.pendingActions()
  return actions
}

/**
 * Calls `callback` whenever the share menu queues an action while this
 * renderer runs.
 * @param {() => void} callback
 * @returns {Promise<() => void>} removes the listener
 */
export async function onShareActionsQueued(callback) {
  if (!ShareQueue) return () => {}
  const listener = await ShareQueue.addListener('shareActionsQueued', callback)
  return () => listener.remove()
}

/**
 * Tells the native side which entries the share menu offers: the playlist
 * entry's label follows the chosen playlist, and downloads can be off. The
 * iOS share extension shows the playlist's name. Actions queued afterwards
 * run in `scope`, the active profile's data scope. Android also takes the
 * buttons of upload notifications, once the playlists loaded.
 * @param {{ playlistName: string, watchLater: boolean, downloads: boolean, scope: string | null, notificationButtons?: ReturnType<typeof import('./systemNotificationButtons').systemNotificationButtons> }} configuration
 */
export function configureShareActions(configuration) {
  ShareQueue?.configureActions(configuration).catch(error => {
    console.error('Unable to configure the share menu entries', error)
  })
}
