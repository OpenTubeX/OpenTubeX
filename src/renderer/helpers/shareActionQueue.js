import { registerPlugin } from '@capacitor/core'

/**
 * The native queue of the system share menu's entries that run without
 * opening the app. Android hands them to the app's renderer, or to a hidden
 * one while the app is closed. The iOS share extension cannot run the app's
 * code, so the app runs them once it opens.
 */
const ShareQueue = process.env.IS_CAPACITOR
  ? registerPlugin(process.env.IS_IOS ? 'IOSShare' : 'AndroidShare')
  : null

/**
 * @typedef QueuedShareAction
 * @property {string} id
 * @property {import('./shareActions').ShareAction | 'open'} action `open` comes only from iOS.
 * @property {string} text
 */

/** @type {Promise<void> | null} */
let draining = null
let drainAgain = false

/**
 * Runs the queued actions one at a time until none is left. A call while
 * they run checks the queue again afterwards.
 * @param {(entry: QueuedShareAction) => Promise<string | null>} run Returns
 *   the message the native side shows, as Android shows them as system toasts.
 * @returns {Promise<void>}
 */
export function drainShareActions(run) {
  if (!ShareQueue) return Promise.resolve()
  if (draining) {
    drainAgain = true
    return draining
  }
  draining = (async () => {
    do {
      drainAgain = false
      /** @type {{ actions: QueuedShareAction[] }} */
      const { actions } = await ShareQueue.pendingActions()
      for (const entry of actions) {
        let message = null
        try {
          message = await run(entry)
        } catch (error) {
          console.error('Unable to run a shared action', error)
        } finally {
          await ShareQueue.completeAction({ id: entry.id, ...(message ? { message } : {}) })
        }
      }
      if (actions.length > 0) drainAgain = true
    } while (drainAgain)
  })().finally(() => { draining = null })
  return draining
}

/**
 * Whether the share menu queued actions, which a hidden renderer checks
 * before it loads the library to run them.
 * @returns {Promise<boolean>}
 */
export async function hasShareActions() {
  if (!ShareQueue) return false
  const { actions } = await ShareQueue.pendingActions()
  return actions.length > 0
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
 * iOS share extension shows the playlist's name.
 * @param {{ playlistName: string, watchLater: boolean, downloads: boolean }} configuration
 */
export function configureShareActions(configuration) {
  ShareQueue?.configureActions(configuration).catch(error => {
    console.error('Unable to configure the share menu entries', error)
  })
}
