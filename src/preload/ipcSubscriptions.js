// @ts-check
import { ipcRenderer } from 'electron/renderer'

/**
 * Calls `listener` with the arguments of each message on `channel`, without
 * the IPC event, which must not reach the page.
 * @param {string} channel
 * @param {(...args: any[]) => void} listener
 * @returns {() => void} unsubscribes
 */
export function subscribe(channel, listener) {
  /** @param {import('electron').IpcRendererEvent} _event @param {...any} args */
  const ipcListener = (_event, ...args) => listener(...args)
  ipcRenderer.on(channel, ipcListener)
  // Returns nothing, as the page must not get ipcRenderer
  return () => { ipcRenderer.removeListener(channel, ipcListener) }
}

/**
 * Like `subscribe`, but for channels that many components subscribe to at
 * once, such as one per row of a video list. Those would exceed Node's
 * listener warning threshold, so they share one IPC listener.
 * @param {string} channel
 * @returns {(listener: (...args: any[]) => void) => () => void} subscribes
 */
export function sharedSubscription(channel) {
  /** @type {Set<{ listener: (...args: any[]) => void }>} */
  const subscriptions = new Set()
  ipcRenderer.on(channel, (_event, ...args) => {
    for (const { listener } of subscriptions) listener(...args)
  })
  return listener => {
    // Each subscription is its own entry, so one listener can subscribe twice
    const subscription = { listener }
    subscriptions.add(subscription)
    return () => { subscriptions.delete(subscription) }
  }
}
