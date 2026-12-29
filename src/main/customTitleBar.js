import { screen } from 'electron'

import { IpcChannels } from '../constants'
import { handleTrusted, onTrusted } from './ipc'
import { isOpenTubeXUrl } from './utils'
import { getWindowButtonLayout, onWindowButtonLayoutChanged } from './windowButtonLayout'

/**
 * The window options of the custom title bar, where the renderer draws its
 * tab bar or top navigation, leaving only the window controls overlay.
 * @param {string} backgroundColor
 * @param {boolean} systemDark
 * @returns {Electron.BrowserWindowConstructorOptions}
 */
export function customTitleBarWindowOptions(backgroundColor, systemDark) {
  return {
    titleBarStyle: 'hidden',
    // Linux draws the controls in the renderer to match the desktop's
    // decorations, which the overlay's generic buttons don't follow.
    ...process.platform === 'linux'
      ? {}
      : {
          titleBarOverlay: process.platform === 'darwin'
            ? true
            : {
                color: backgroundColor,
                symbolColor: systemDark ? '#ffffff' : '#000000',
                height: 32
              }
        }
  }
}

/**
 * Lets the renderer draw a window's title bar: the window controls on Linux,
 * and the overlay's colors and height elsewhere.
 * @param {import('electron').BrowserWindow} window
 */
export function setupCustomTitleBar(window) {
  const ipc = window.webContents.ipc
  if (process.platform === 'linux') {
    const getWindowControlsState = async () => ({
      layout: await getWindowButtonLayout(),
      maximized: window.isMaximized(),
      fullScreen: window.isFullScreen()
    })
    const sendWindowControlsState = async () => {
      const state = await getWindowControlsState()
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send(IpcChannels.WINDOW_CONTROLS_STATE, state)
      }
    }
    for (const event of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) {
      window.on(event, sendWindowControlsState)
    }
    window.once('closed', onWindowButtonLayoutChanged(sendWindowControlsState))

    handleTrusted(IpcChannels.WINDOW_CONTROLS_GET, () => getWindowControlsState(), null, { ipc })
    onTrusted(IpcChannels.WINDOW_CONTROL_ACTION, (_event, action) => {
      if (window.isDestroyed()) return
      if (action === 'minimize') {
        window.minimize()
      } else if (action === 'maximize') {
        if (window.isMaximized()) {
          window.unmaximize()
        } else {
          window.maximize()
        }
      } else if (action === 'close') {
        window.close()
      }
    }, { ipc })
    return
  }

  // The renderer reports the colors and height of the bar under the
  // window controls whenever its theme, layout or UI scale changes.
  onTrusted(IpcChannels.SET_TITLE_BAR_OVERLAY, (_event, overlay) => {
    if (window.isDestroyed()) return
    const { color, symbolColor, height } = overlay ?? {}
    if (typeof color !== 'string' || typeof symbolColor !== 'string' ||
      !Number.isFinite(height) || height <= 0) return
    if (process.platform === 'darwin') {
      // The overlay spans the traffic lights' 16 px tall frames and their
      // margins, so equal margins center them in the bar at its scaled
      // height. 7 px is the system's horizontal margin.
      window.setWindowButtonPosition({ x: 7, y: Math.max(0, Math.round((height - 16) / 2)) })
    } else {
      window.setTitleBarOverlay({ color, symbolColor, height: Math.round(height) })
    }
  }, { ipc })

  if (process.platform === 'darwin') {
    // The full window player hides the traffic lights like fullscreen.
    onTrusted(IpcChannels.SET_WINDOW_BUTTONS_HIDDEN, (_event, hidden) => {
      if (window.isDestroyed()) return
      window.setWindowButtonVisibility(hidden !== true)
    }, { ipc })
    // A crashed or reloaded renderer can't show them again.
    const showWindowButtons = () => {
      if (!window.isDestroyed()) window.setWindowButtonVisibility(true)
    }
    window.webContents.on('render-process-gone', showWindowButtons)
    window.webContents.on('did-start-navigation', (_event, url, isInPlace, isMainFrame) => {
      // Other documents are blocked and keep the current renderer.
      if (isMainFrame && !isInPlace && isOpenTubeXUrl(url)) showWindowButtons()
    })
  }

  if (process.platform === 'win32') {
    // Windows treats drag regions as the title bar, so their mouse buttons
    // never reach the page. Forward middle clicks so the empty tab strip
    // still opens tabs.
    const WM_NCMBUTTONUP = 0x00A8
    const HTCAPTION = 2
    window.hookWindowMessage(WM_NCMBUTTONUP, (wParam, lParam) => {
      if (wParam.readUInt32LE(0) !== HTCAPTION || window.webContents.isDestroyed()) return
      const point = screen.screenToDipPoint({ x: lParam.readInt16LE(0), y: lParam.readInt16LE(2) })
      const bounds = window.getContentBounds()
      window.webContents.send(IpcChannels.TITLE_BAR_MIDDLE_CLICK, {
        x: point.x - bounds.x,
        y: point.y - bounds.y
      })
    })
  }
}
