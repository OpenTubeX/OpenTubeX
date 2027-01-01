import { IpcChannels } from '../constants'
import { monitorKdeWaylandWindowState } from './kdeWaylandWindowState'
import { TabManager } from './tabs/TabManager'

/**
 * KWin finds a window by a marker of invisible characters at the end of its
 * title, which encodes the window's ID, until the window's identity is known.
 * @param {import('electron').BrowserWindow} window
 * @param {boolean} enabled whether KWin tracks the window's state
 */
export function createKdeWindowIdentity(window, enabled) {
  const marker = enabled
    ? `\u2063${window.id.toString(2).replaceAll('0', '\u200b').replaceAll('1', '\u200c')}`
    : ''
  let released = false
  /** @param {string} title */
  const formatTitle = title => (
    released || marker === '' || title.endsWith(marker)
      ? title
      : `${title}${marker}`
  )
  return {
    formatTitle,
    apply() {
      const title = formatTitle(window.getTitle())
      if (title !== window.getTitle()) window.setTitle(title)
    },
    release() {
      released = true
      if (marker !== '' && !window.isDestroyed() && window.getTitle().endsWith(marker)) {
        window.setTitle(window.getTitle().slice(0, -marker.length))
      }
    },
  }
}

/**
 * Forwards the native window minimized and focused states to the renderer.
 * The renderer can't reliably detect minimize on its own (`document.hidden`
 * doesn't fire on Wayland), so the auto Picture-in-Picture feature relies on
 * these events instead.
 * @param {import('electron').BrowserWindow} window
 * @param {object} options
 * @param {Promise<unknown> | null} options.kdeBackend KWin's window state, on KDE Wayland
 * @param {ReturnType<typeof createKdeWindowIdentity>} options.identity
 * @param {() => boolean} options.isHidden whether the window is in the tray, which briefly restores a minimized window to hide it
 * @param {() => void} options.onKdeMinimized called when KWin reports the window minimized
 */
export function forwardWindowState(window, { kdeBackend, identity, isHidden, onKdeMinimized }) {
  const send = (channel, value) => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(channel, value)
    }
  }
  const sendMinimizedState = minimized => send(IpcChannels.WINDOW_MINIMIZED_STATE, minimized)
  window.on('minimize', () => sendMinimizedState(true))
  window.on('restore', () => sendMinimizedState(isHidden()))
  // Cover minimize-to-tray (and app hide), where the window is hidden rather than minimized.
  window.on('hide', () => sendMinimizedState(true))
  window.on('show', () => sendMinimizedState(false))

  // Renderer focus events can be skipped on Windows when focus returns after
  // another application's window is closed. Forward the native state so
  // blur-triggered auto PiP can still re-embed the video. KDE Wayland checks
  // KWin first because desktop popups blur the Wayland surface without
  // switching away from the app's top-level window.
  const sendFocusedState = focused => send(IpcChannels.WINDOW_FOCUSED_STATE, focused)
  if (kdeBackend !== null) {
    monitorKdeWaylandWindowState({
      browserWindow: window,
      backend: kdeBackend,
      applyWindowIdentity: identity.apply,
      onFocusedState: sendFocusedState,
      onMinimizedState: minimized => {
        // KWin can report restored after restore-before-hide; the window
        // still counts as minimized for auto PiP while it remains hidden.
        sendMinimizedState(minimized || !window.isVisible())
        if (minimized) onKdeMinimized()
      },
      releaseWindowIdentity: identity.release,
    })
  } else {
    window.on('focus', () => sendFocusedState(!isHidden()))
    window.on('blur', () => sendFocusedState(false))
  }
}

/**
 * Reloads a window whose renderer died (e.g. V8 out of memory), which would
 * otherwise stay frozen until the app is restarted. Stops after repeated
 * crashes to avoid a loop.
 * @param {import('electron').BrowserWindow} window
 */
export function reloadCrashedRenderer(window) {
  let lastRendererCrash = 0
  window.webContents.on('render-process-gone', async (_event, { reason, exitCode }) => {
    if (reason === 'clean-exit') return
    console.error(`Renderer process gone (${reason}, exit code ${exitCode})`)
    const now = Date.now()
    if (now - lastRendererCrash < 60_000) return
    lastRendererCrash = now
    await TabManager.getFromWebContents(window.webContents)?.unloadBackgroundTabs().catch(error => {
      console.error('Failed to unload background tabs after a renderer crash:', error)
    })
    if (!window.isDestroyed()) window.webContents.reload()
  })
}
