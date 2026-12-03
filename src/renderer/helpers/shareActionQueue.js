import { registerPlugin } from '@capacitor/core'

/**
 * The native queue of the Android share menu's entries that run without
 * opening the app. Android hands them to the app's renderer, or to a hidden
 * one while the app is closed.
 */
const ShareQueue = process.env.IS_CAPACITOR && !process.env.IS_IOS
  ? registerPlugin('AndroidShare')
  : null

/**
 * @typedef QueuedShareAction
 * @property {string} id
 * @property {import('./shareActions').ShareAction} action
 * @property {string} text
 * @property {string | null} [scope] The data scope of the profile the app
 *   showed when the action was queued, see `shareActionScope`.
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
 * @param {(entry: QueuedShareAction) => Promise<string | null>} run Returns
 *   the message the native side shows as a system toast.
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
 * entry's label follows the chosen playlist, and downloads can be off. Actions
 * queued afterwards run in `scope`, the active profile's data scope.
 * @param {{ watchLater: boolean, downloads: boolean, scope: string | null }} configuration
 */
export function configureShareActions(configuration) {
  ShareQueue?.configureActions(configuration).catch(error => {
    console.error('Unable to configure the share menu entries', error)
  })
}
