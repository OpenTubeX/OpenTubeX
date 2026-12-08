// @ts-check
import { IpcChannels } from '../constants'
import { onTrusted, sendToOtherAppWindows } from './ipc'

/**
 * @param {unknown} icon
 * @returns {icon is [string, string] | null | undefined}
 */
function isValidIcon(icon) {
  return icon == null || (Array.isArray(icon) && icon.length === 2 && icon.every(part => typeof part === 'string'))
}

/** Shows a toast from one window in every OpenTubeX window, or in all the others. */
export function setupToastIpc() {
  onTrusted(IpcChannels.SHOW_TOAST, (event, message, time, icon, buttonAction, otherWindowsOnly) => {
    if (
      typeof message !== 'string' ||
      (time !== null && typeof time !== 'number') ||
      !isValidIcon(icon) ||
      (buttonAction != null && buttonAction !== 'open-sync-settings')
    ) {
      return
    }

    const sender = otherWindowsOnly === true ? event.sender : null
    sendToOtherAppWindows(sender, IpcChannels.SHOW_TOAST, message, time, icon ?? null, buttonAction ?? null)
  })
}
