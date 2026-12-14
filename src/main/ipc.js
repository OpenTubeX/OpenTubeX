// @ts-check
import { BrowserWindow, ipcMain } from 'electron'

import { isOpenTubeXUrl } from './utils.js'

/**
 * Whether an IPC message comes from an OpenTubeX page. A frame that has
 * navigated away or been destroyed since sending it does not qualify.
 * @param {{ senderFrame: import('electron').WebFrameMain | null }} event
 * @returns {boolean}
 */
export function isTrustedSender(event) {
  const url = event.senderFrame?.url
  return typeof url === 'string' && isOpenTubeXUrl(url)
}

/**
 * @typedef {object} TrustedIpcOptions
 * @property {boolean} [requireFocus] Also reject senders whose window isn't
 *   focused, for actions the user starts in the window
 * @property {Pick<import('electron').IpcMain, 'handle' | 'on' | 'removeListener'>} [ipc]
 *   Where to register, such as one window's `webContents.ipc`; `ipcMain` by default
 */

/**
 * @param {import('electron').IpcMainEvent | import('electron').IpcMainInvokeEvent} event
 * @param {TrustedIpcOptions} options
 */
function isAccepted(event, { requireFocus = false }) {
  return isTrustedSender(event) && (!requireFocus || event.sender.isFocused())
}

/**
 * Registers an invoke handler that only OpenTubeX pages may call. This and
 * `onTrusted` are the only ways to register main-process IPC handlers, which
 * ESLint enforces. Arguments come from the renderer, so handlers must
 * validate them.
 * @template Result
 * @template [Untrusted=undefined]
 * @param {string} channel
 * @param {(event: import('electron').IpcMainInvokeEvent, ...args: any[]) => Result} handler
 * @param {Untrusted} [untrustedResult] What other senders receive. An `Error`
 *   is thrown to them instead.
 * @param {TrustedIpcOptions} [options]
 */
export function handleTrusted(channel, handler, untrustedResult, options = {}) {
  const { ipc = ipcMain } = options
  ipc.handle(channel, (event, ...args) => {
    if (isAccepted(event, options)) return handler(event, ...args)
    if (untrustedResult instanceof Error) throw untrustedResult
    return untrustedResult
  })
}

/**
 * Registers a listener for messages that only OpenTubeX pages may send.
 * Arguments come from the renderer, so listeners must validate them.
 * @param {string} channel
 * @param {(event: import('electron').IpcMainEvent, ...args: any[]) => void} listener
 * @param {TrustedIpcOptions} [options]
 * @returns {() => void} removes the listener
 */
export function onTrusted(channel, listener, options = {}) {
  const { ipc = ipcMain } = options
  /** @param {import('electron').IpcMainEvent} event @param {...any} args */
  const trustedListener = (event, ...args) => {
    if (isAccepted(event, options)) listener(event, ...args)
  }
  ipc.on(channel, trustedListener)
  return () => { ipc.removeListener(channel, trustedListener) }
}

/**
 * Sends a message to every window that shows OpenTubeX. A window that closes
 * meanwhile doesn't keep the others from receiving it.
 * @param {string} channel
 * @param {...unknown} args
 */
export function sendToAppWindows(channel, ...args) {
  sendToOtherAppWindows(null, channel, ...args)
}

/**
 * Like `sendToAppWindows`, but skips the window that caused the message, for
 * example because it already receives the result as its reply.
 * @param {import('electron').WebContents | null} sender
 * @param {string} channel
 * @param {...unknown} args
 */
export function sendToOtherAppWindows(sender, channel, ...args) {
  for (const window of BrowserWindow.getAllWindows()) {
    try {
      if (window.isDestroyed() || window.webContents.isDestroyed() || window.webContents === sender || !isOpenTubeXUrl(window.webContents.getURL())) continue
      window.webContents.send(channel, ...args)
    } catch (error) {
      console.warn(`Could not send ${channel} to a window`, error)
    }
  }
}
