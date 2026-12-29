import { BrowserWindow, screen } from 'electron'
import path from 'path'

import { IpcChannels } from '../constants'
import { loadWindowsShare } from './desktopShare'
import { onTrusted } from './ipc'
import { isKdePlasmaDesktop } from './kdeWaylandWindowState'
import { startKwinPictureInPictureBounds } from './kwinPictureInPictureBounds'
import {
  createNativePictureInPictureBounds,
  createPictureInPictureBoundsStore,
  loadMacosNative
} from './pictureInPictureBounds'
import { createPictureInPictureIcon } from './pictureInPictureIcon'
import { findX11PictureInPictureWindow, setX11WindowIcon } from './x11Windows'

/**
 * Integrates Chromium's video Picture-in-Picture window with the desktop:
 * it reopens where the user left it and shows the app icon.
 * @param {object} options
 * @param {string} options.userDataPath
 * @param {ReturnType<typeof import('./appIcon').createAppIconManager>} options.appIcon
 * @param {boolean} options.isWaylandPlatform
 * @returns {{ close: () => Promise<void> }} close stops the integration and settles its last saved bounds
 */
export function setupPictureInPicture({ userDataPath, appIcon, isWaylandPlatform }) {
  const development = process.env.NODE_ENV === 'development'
  const getAppWindowHandles = () => BrowserWindow.getAllWindows().map(window => window.getNativeWindowHandle())
  /** @type {{ shown: (sender: Electron.WebContents) => unknown, hidden: (sender: Electron.WebContents) => unknown }[]} */
  const integrations = []

  const boundsStore = createPictureInPictureBoundsStore(path.join(userDataPath, 'picture-in-picture-bounds.json'))
  // KWin places the window with a script, as Wayland clients cannot place their own windows.
  const usesKwinBounds = process.platform === 'linux' && isKdePlasmaDesktop(process.env)
  const closeKwinBounds = usesKwinBounds
    ? startKwinPictureInPictureBounds({ store: boundsStore })
    : Promise.resolve(null)
  if (!usesKwinBounds) {
    try {
      const native = process.platform === 'win32'
        ? loadWindowsShare(__dirname, development)
        : process.platform === 'darwin' ? loadMacosNative(__dirname, development) : null
      if (native !== null) {
        const bounds = createNativePictureInPictureBounds({
          native,
          store: boundsStore,
          getWorkAreas: () => screen.getAllDisplays().map(display => display.workArea),
          getExcludedHandles: getAppWindowHandles,
          // Windows reports physical pixels
          ...(process.platform === 'win32' && {
            toNative: rect => screen.dipToScreenRect(null, rect),
            fromNative: rect => screen.screenToDipRect(null, rect)
          })
        })
        integrations.push({
          shown: sender => bounds.shown(sender).catch(error => {
            console.error('Failed to restore the Picture-in-Picture bounds', error)
          }),
          hidden: sender => bounds.hidden(sender)
        })
      }
    } catch (error) {
      console.error('Failed to load the Picture-in-Picture window integration', error)
    }
  }

  let icon = null
  try {
    if (process.platform === 'win32') {
      const native = loadWindowsShare(__dirname, development)
      icon = createPictureInPictureIcon({
        findWindow: () => native.findPictureInPictureWindow(getAppWindowHandles()),
        setIcon: handle => {
          if (!native.setWindowIcon(handle, appIcon.getIcoPath() ?? process.execPath)) {
            throw new Error('Windows did not accept the icon')
          }
        }
      })
    } else if (process.platform === 'linux' && !isWaylandPlatform) {
      // Wayland offers no way to set another client's icon. Taskbars show the
      // desktop entry's icon there, which follows the app icon.
      icon = createPictureInPictureIcon({
        findWindow: () => findX11PictureInPictureWindow(getAppWindowHandles().map(handle => handle.readUInt32LE(0))),
        setIcon: handle => setX11WindowIcon(handle, appIcon.getImage())
      })
    }
  } catch (error) {
    console.error('Failed to load the Picture-in-Picture window icon integration', error)
  }
  if (icon !== null) {
    const { shown, hidden, refresh } = icon
    const watchedSenders = new WeakSet()
    integrations.push({
      shown: sender => {
        // A crashed or closed page never reports that its window hid.
        if (!watchedSenders.has(sender)) {
          watchedSenders.add(sender)
          sender.once('destroyed', () => hidden(sender))
          sender.on('render-process-gone', () => hidden(sender))
        }
        shown(sender)
      },
      hidden
    })
    appIcon.onChange(refresh)
  }

  if (integrations.length > 0) {
    onTrusted(IpcChannels.PICTURE_IN_PICTURE_SHOWN, event => {
      for (const { shown } of integrations) shown(event.sender)
    })
    onTrusted(IpcChannels.PICTURE_IN_PICTURE_HIDDEN, event => {
      for (const { hidden } of integrations) hidden(event.sender)
    })
  }

  return {
    // A script left in KWin would act on a later process with the same ID
    close: () => closeKwinBounds.then(close => close?.())
      .finally(() => boundsStore.settled())
  }
}
