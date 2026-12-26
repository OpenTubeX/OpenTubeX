/**
 * Whether a right-click keeps the browser's menu instead of opening the app's.
 * Electron merges its native commands into the app's menu, and the web version
 * adds its own image and selection commands, which need the clipboard of a
 * secure connection. The mobile apps can't add either. Shift+right-click keeps
 * the browser's menu.
 * @param {MouseEvent | KeyboardEvent} event
 */
export function keepsBrowserContextMenu(event) {
  if (process.env.IS_ELECTRON || !(event.target instanceof Element)) return false
  const target = event.target
  if (event.type === 'contextmenu' && event.shiftKey) return true
  // Videos outside the player, whose controls have their own menu, have no commands of ours
  if (target.closest('video')) return true
  if (!process.env.IS_CAPACITOR && window.isSecureContext) return false
  const selection = window.getSelection()
  return target.closest('img') !== null || (selection !== null && !selection.isCollapsed && selection.containsNode(target, true))
}
