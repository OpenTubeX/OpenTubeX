import { app, BrowserWindow, Menu, nativeImage, Tray } from 'electron'
import path from 'path'
import asyncFs from 'fs/promises'

import { IpcChannels } from '../constants'
import { handleTrusted } from './ipc'
import { createSerialQueue } from '../serialQueue.js'
import { TabManager } from './tabs/TabManager'
import { watchTrayColorScheme } from './trayColorScheme'
import { getTrayMenuIcon } from './trayMenuIcons'
import { forwardWindowState } from './windowState'
import { writeFileAtomic } from './writeFileAtomic'

const MAC_TRAY_ICON_HEIGHT = 18

/**
 * Monochrome tray icons arrive as a black glyph. Bitmaps use premultiplied
 * alpha, so white keeps each pixel's alpha in its color channels.
 * @param {Electron.NativeImage} image
 * @returns {Electron.NativeImage}
 */
function createWhiteTrayImage(image) {
  const bitmap = image.toBitmap()
  for (let i = 0; i < bitmap.length; i += 4) {
    bitmap[i] = bitmap[i + 1] = bitmap[i + 2] = bitmap[i + 3]
  }
  return nativeImage.createFromBitmap(bitmap, image.getSize())
}

/**
 * macOS status items draw an image at its point size, so the full-size app
 * logo would fill the menu bar. Supply 1x and 2x representations at the
 * standard menu bar height instead.
 * @param {Electron.NativeImage} image
 * @returns {Electron.NativeImage}
 */
function createMacTrayImage(image) {
  const resized = nativeImage.createEmpty()
  resized.addRepresentation({
    scaleFactor: 1,
    buffer: image.resize({ height: MAC_TRAY_ICON_HEIGHT }).toPNG()
  })
  resized.addRepresentation({
    scaleFactor: 2,
    buffer: image.resize({ height: MAC_TRAY_ICON_HEIGHT * 2 }).toPNG()
  })
  return resized
}

/**
 * The tray icon and menu, and hiding windows to the tray when they are
 * closed or minimized. The tray also stays while subscriptions refresh in
 * the background, so the app can be reopened.
 * @param {object} options
 * @param {string} options.userDataPath
 * @param {string} options.defaultIconPath the app logo, which the tray shows until the user picks an icon
 * @param {() => BrowserWindow | null | undefined} options.getMainWindow
 * @param {(window: BrowserWindow) => void} options.setMainWindow
 * @param {(options?: object) => unknown} options.createWindow
 * @param {(window: BrowserWindow | null | undefined) => void} options.requestQuit
 * @param {() => boolean} options.isQuitting
 * @param {() => boolean} options.isRefreshingInBackground whether subscriptions keep refreshing without windows, which needs the tray
 * @param {() => boolean} options.isMinimizeSupported whether minimizing can hide a window, which needs window state Wayland only reports on KDE
 * @param {boolean} options.isX11
 * @param {() => string} options.getIconPack
 * @param {(iconFor: (name: string) => unknown) => Electron.MenuItemConstructorOptions[]} options.createMediaMenuItems
 * @param {() => string} options.getNewWindowLabel
 */
export function setupTray({
  userDataPath,
  defaultIconPath,
  getMainWindow,
  setMainWindow,
  createWindow,
  requestQuit,
  isQuitting,
  isRefreshingInBackground,
  isMinimizeSupported,
  isX11,
  getIconPack,
  createMediaMenuItems,
  getNewWindowLabel,
}) {
  /** @type {Tray | null} */
  let tray = null
  let menuSignature = null
  let useTrayIcon = true
  let hideOnClose = false
  let hideOnMinimize = false
  let translate = key => key
  /** @type {BrowserWindow[]} */
  let hiddenWindows = []
  const maximizedWindows = {}
  const closingWindowIds = new Set()
  /** @type {Set<BrowserWindow>} Minimized windows that hide once the window manager has restored them */
  const restoringWindows = new Set()

  const iconCachePath = path.join(userDataPath, 'tray-icon.png')
  // The suffix also makes macOS load the cached monochrome icon as a template image.
  const monochromeIconCachePath = path.join(userDataPath, 'tray-iconTemplate.png')
  let selectedImage = nativeImage.createFromPath(iconCachePath)
  let isMonochrome = false
  if (selectedImage.isEmpty()) {
    selectedImage = nativeImage.createFromPath(monochromeIconCachePath)
    isMonochrome = !selectedImage.isEmpty()
  }
  let isTrayDark = true
  /** @type {(() => void) | null} */
  let stopWatchingColorScheme = null
  function updateColorSchemeWatcher() {
    if (isMonochrome && process.platform !== 'darwin') {
      stopWatchingColorScheme ??= watchTrayColorScheme(dark => {
        if (dark === isTrayDark) return
        isTrayDark = dark
        if (tray) tray.setImage(getTrayImage())
      })
    } else {
      stopWatchingColorScheme?.()
      stopWatchingColorScheme = null
    }
  }
  app.whenReady().then(updateColorSchemeWatcher)

  const enqueueIconWrite = createSerialQueue()
  handleTrusted(IpcChannels.SET_TRAY_ICON, async (event, dataUrl, monochrome) => {
    if (!TabManager.getFromWebContents(event.sender)) return
    if (dataUrl !== null && (typeof dataUrl !== 'string' || dataUrl.length > 65536 || !dataUrl.startsWith('data:image/png;base64,'))) return
    if (typeof monochrome !== 'boolean') return
    const image = dataUrl === null ? nativeImage.createEmpty() : nativeImage.createFromDataURL(dataUrl)
    if (dataUrl !== null && (image.isEmpty() || image.getSize().width !== 64 || image.getSize().height !== 64)) return
    selectedImage = image
    isMonochrome = dataUrl !== null && monochrome
    updateColorSchemeWatcher()
    if (tray) tray.setImage(getTrayImage())
    const cachePath = isMonochrome ? monochromeIconCachePath : iconCachePath
    const otherCachePath = isMonochrome ? iconCachePath : monochromeIconCachePath
    // Serialize writes so rapid palette changes also preserve the latest icon on restart.
    await enqueueIconWrite(async () => {
      await asyncFs.rm(otherCachePath, { force: true })
      await (dataUrl === null
        ? asyncFs.rm(cachePath, { force: true })
        : writeFileAtomic(cachePath, image.toPNG()))
    })
  })

  function getTrayImage() {
    if (!selectedImage.isEmpty()) {
      if (process.platform === 'darwin') {
        const image = createMacTrayImage(selectedImage)
        // macOS recolors template images to match the menu bar.
        image.setTemplateImage(isMonochrome)
        return image
      }
      return isMonochrome && isTrayDark ? createWhiteTrayImage(selectedImage) : selectedImage
    }
    const image = nativeImage.createFromPath(defaultIconPath)
    // Chromium keeps several copies of the tray bitmap, so the 512px logo
    // would cost ~55 MB. Match the 64px size of the selectable tray icons.
    return process.platform === 'darwin'
      ? createMacTrayImage(image)
      : image.resize({ width: 64, height: 64, quality: 'best' })
  }

  function ensure() {
    if (!tray) {
      tray = new Tray(getTrayImage())
      menuSignature = null
      tray.setToolTip('OpenTubeX')
      tray.on('click', toggleWindow)
      if (process.platform === 'darwin') {
        tray.setIgnoreDoubleClickEvents(true)
        tray.on('right-click', () => tray.popUpContextMenu(Menu.buildFromTemplate(defaultMenu())))
      }
    }
    refreshMenu()
  }

  function isEnabled() {
    return useTrayIcon || isRefreshingInBackground()
  }

  function updateEnabled() {
    if (isEnabled()) {
      ensure()
    } else {
      // Restore every hidden window before removing its way back into the app.
      showHiddenWindows()
      destroy()
    }
  }

  function hideWindow(window) {
    if (!isEnabled() || isQuitting() || window.isDestroyed()) return
    ensure()
    if (!hiddenWindows.includes(window)) {
      hiddenWindows.push(window)
      if (window.isMaximized()) maximizedWindows[window.id] = true
    }
    window.hide()
    refreshMenu()
  }

  function toggleWindow() {
    const mainWindow = getMainWindow()
    const window = mainWindow && !mainWindow.isDestroyed()
      ? mainWindow
      : TabManager.getWindows()[0]
    if (!window) {
      createWindow()
    } else if (window.isVisible() && !window.isMinimized() && !hiddenWindows.includes(window)) {
      hideWindow(window)
    } else {
      showWindow(window)
    }
  }

  function showWindow(window) {
    if (window.isDestroyed()) return
    restoringWindows.delete(window)
    hiddenWindows = hiddenWindows.filter(item => item.id !== window.id)
    if (window.isMinimized()) window.restore()
    window.show()
    if (window.id in maximizedWindows) window.maximize()
    delete maximizedWindows[window.id]
    window.focus()
    setMainWindow(window)
    refreshMenu()
  }

  function refreshMenu() {
    if (!tray || tray.isDestroyed()) return
    // macOS opens an attached context menu on left click; show it explicitly
    // on right click so left click can toggle the window on every platform.
    if (process.platform !== 'darwin') {
      const template = defaultMenu()
      // Media position updates do not change menu items. Replacing an identical
      // menu interrupts the open StatusNotifier menu on Plasma.
      const signature = JSON.stringify([getIconPack(), template])
      if (signature === menuSignature) return
      tray.setContextMenu(Menu.buildFromTemplate(template))
      menuSignature = signature
    }
  }

  function defaultMenu() {
    const windows = TabManager.getWindows()
    const iconPack = getIconPack()
    const iconFor = name => getTrayMenuIcon(name, iconPack)
    const isShown = window => window.isVisible() && !window.isMinimized() && !hiddenWindows.includes(window)
    return [
      ...windows.map(window => ({
        id: `window-${window.id}`,
        icon: iconFor('display'),
        label: window.getTitle().replace(/\u2063[\u200b\u200c]+$/, '').replace(/ - OpenTubeX$/, ''),
        submenu: [
          {
            label: translate(isShown(window) ? 'Video.Player.Hide' : 'Video.Player.Show'),
            icon: iconFor(isShown(window) ? 'eye-slash' : 'eye'),
            click: () => isShown(window) ? hideWindow(window) : showWindow(window)
          },
          {
            label: translate('Close'),
            icon: iconFor('xmark'),
            click: () => {
              showWindow(window)
              closingWindowIds.add(window.id)
              window.close()
            }
          }
        ]
      })),
      { type: 'separator' },
      ...createMediaMenuItems(iconFor),
      { type: 'separator' },
      {
        label: getNewWindowLabel(),
        icon: iconFor('clone'),
        click: () => {
          const mainWindow = getMainWindow()
          createWindow({
            replaceMainWindow: !mainWindow || mainWindow.isDestroyed() || hiddenWindows.includes(mainWindow)
          })
        }
      },
      ...(windows.some(window => !isShown(window))
        ? [{
            label: translate('Tray.Show All Windows'),
            icon: iconFor('eye'),
            click: () => {
              for (const window of TabManager.getWindows()) {
                if (!isShown(window)) showWindow(window)
              }
            }
          }]
        : []),
      ...(windows.some(isShown)
        ? [{
            label: translate('Tray.Hide All Windows'),
            icon: iconFor('eye-slash'),
            click: () => {
              for (const window of TabManager.getWindows()) {
                if (isShown(window)) hideWindow(window)
              }
            }
          }]
        : []),
      {
        label: translate('Quit'),
        icon: iconFor('power-off'),
        click: () => requestQuit(BrowserWindow.getFocusedWindow() ?? getMainWindow())
      }
    ]
  }

  function destroy() {
    if (!tray || isEnabled()) return
    tray.destroy()
    tray = null
    menuSignature = null
  }

  function showHiddenWindows() {
    for (const window of [...hiddenWindows]) showWindow(window)
  }

  /**
   * Hides a minimized window to the tray when the user chose that.
   * @param {BrowserWindow} window
   */
  function minimizeToTray(window) {
    if (!isMinimizeSupported() || !hideOnMinimize || !isEnabled() ||
        isQuitting() || window.isDestroyed() || hiddenWindows.includes(window)) return
    // Some X11 window managers minimize a window again when it shows after it
    // was hidden minimized, so restore it first. Hiding it before the window
    // manager has done that can leave it on screen while Electron considers it
    // hidden, where it ignores every click.
    if (isX11 && window.isMinimized()) {
      hiddenWindows.push(window)
      restoringWindows.add(window)
      window.restore()
      refreshMenu()
    } else {
      hideWindow(window)
    }
  }

  /** @param {BrowserWindow} window */
  function hideRestoredWindow(window) {
    if (!restoringWindows.has(window) || window.isMinimized()) return
    restoringWindows.delete(window)
    hideWindow(window)
  }

  /**
   * Forwards a new window's minimized state to its renderer and follows it in
   * the tray, so the menu lists it and minimizing, also KWin's, can hide it.
   * @param {BrowserWindow} window
   * @param {Omit<Parameters<typeof forwardWindowState>[1], 'onKdeMinimized' | 'isHidden'>} windowState
   */
  function followWindow(window, windowState) {
    forwardWindowState(window, {
      ...windowState,
      isHidden: () => hiddenWindows.includes(window),
      onKdeMinimized: () => minimizeToTray(window)
    })
    window.on('minimize', () => minimizeToTray(window))
    window.on('maximize', () => { maximizedWindows[window.id] = true })
    window.on('unmaximize', () => {
      if (!hiddenWindows.includes(window)) delete maximizedWindows[window.id]
    })
    // Electron considers a window that hides before its focus arrives focused
    // until it shows again. Not every window manager focuses restored windows.
    window.on('focus', () => hideRestoredWindow(window))
    window.on('restore', () => setTimeout(hideRestoredWindow, 100, window))
    window.on('show', () => {
      hiddenWindows = hiddenWindows.filter(item => item !== window)
      refreshMenu()
    })
    window.on('page-title-updated', refreshMenu)
    window.once('closed', () => {
      restoringWindows.delete(window)
      hiddenWindows = hiddenWindows.filter(item => item !== window)
      delete maximizedWindows[window.id]
      closingWindowIds.delete(window.id)
      refreshMenu()
    })
  }

  /**
   * Hides a window that the user closes instead, when they chose that. An
   * explicit tray Close or closing the last tab still closes it.
   * @param {BrowserWindow} window
   * @param {boolean} hasTabs
   * @returns {boolean} whether the window was hidden
   */
  function hideOnCloseIfEnabled(window, hasTabs) {
    if (isQuitting() || !hideOnClose || !isEnabled() || closingWindowIds.has(window.id) || !hasTabs) return false
    hideWindow(window)
    return true
  }

  return {
    /** @param {{ useTrayIcon?: unknown, hideToTrayOnClose?: unknown, hideToTrayOnMinimize?: unknown }} preferences */
    configure(preferences) {
      if ('useTrayIcon' in preferences) useTrayIcon = preferences.useTrayIcon
      if ('hideToTrayOnClose' in preferences) hideOnClose = preferences.hideToTrayOnClose
      if ('hideToTrayOnMinimize' in preferences) hideOnMinimize = preferences.hideToTrayOnMinimize
    },
    /** @param {(key: string) => string} t */
    setTranslator(t) { translate = t },
    ensure,
    updateEnabled,
    hideWindow,
    showWindow,
    showHiddenWindows,
    refreshMenu,
    followWindow,
    hideOnCloseIfEnabled,
    /** @param {BrowserWindow} window */
    isHidden: window => hiddenWindows.includes(window),
    /** Whether new windows open as if from the tray, which restores their maximized state */
    showsNewWindowsFromTray: () => isMinimizeSupported() && hideOnMinimize && hiddenWindows.length > 0,
    /** @param {number} windowId */
    isClosingFromTray: windowId => closingWindowIds.has(windowId),
    /** @param {number} windowId */
    cancelClosing: windowId => { closingWindowIds.delete(windowId) },
    /** Forgets the hidden windows once all of them closed. */
    forgetHiddenWindows() { hiddenWindows = [] },
    /** Removes the tray when the app quits. */
    remove() {
      if (tray) { tray.destroy(); tray = null }
    },
    /** Settles once the last selected icon is saved. */
    settled: () => enqueueIconWrite(() => {}),
  }
}
