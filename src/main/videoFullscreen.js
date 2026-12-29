import { IpcChannels } from '../constants'
import { handleTrusted, onTrusted } from './ipc'

/**
 * Lets the player switch a window to fullscreen for its video, which leaves
 * fullscreen with the video.
 *
 * When a page element requests fullscreen, Electron switches the window to
 * fullscreen and keeps the page fullscreen until macOS reports the end of
 * that switch. macOS can fail to report it, and then nothing but the green
 * window button exits the video's fullscreen. The player switches the window
 * first, as View > Toggle fullscreen does, which macOS completes.
 * @param {import('electron').BrowserWindow} window
 * @param {Set<number>} htmlFullscreenWindowIds the windows that a page made fullscreen
 * @returns {{ isFullscreenForVideo: () => boolean }}
 */
export function setupVideoFullscreen(window, htmlFullscreenWindowIds) {
  // Whether the window went fullscreen for a video, so it leaves fullscreen with it
  let fullscreenForVideo = false
  if (process.platform !== 'darwin') return { isFullscreenForVideo: () => fullscreenForVideo }

  window.on('leave-html-full-screen', () => {
    if (fullscreenForVideo) {
      fullscreenForVideo = false
      window.setFullScreen(false)
    }
  })

  window.on('leave-full-screen', () => {
    fullscreenForVideo = false
  })

  const ipc = window.webContents.ipc
  handleTrusted(IpcChannels.ENTER_WINDOW_FULLSCREEN_FOR_VIDEO, () => {
    if (window.isFullScreen() || !window.isFullScreenable()) return true
    return new Promise(resolve => {
      const finish = () => {
        clearTimeout(timeout)
        window.off('enter-full-screen', finish)
        if (window.isDestroyed()) return resolve(false)
        const entered = window.isFullScreen()
        // Set once entered: an exit still animating reports leaving after this request
        if (entered) fullscreenForVideo = true
        // The video stays in the page, so the window mustn't finish entering late
        else window.setFullScreen(false)
        resolve(entered)
      }
      // The video's fullscreen request needs the click's user activation,
      // which expires after five seconds.
      const timeout = setTimeout(finish, 4000)
      window.once('enter-full-screen', finish)
      window.setFullScreen(true)
    })
  }, false, { ipc })

  onTrusted(IpcChannels.LEAVE_WINDOW_FULLSCREEN_FOR_VIDEO, () => {
    if (!fullscreenForVideo || htmlFullscreenWindowIds.has(window.id)) return
    fullscreenForVideo = false
    window.setFullScreen(false)
  }, { ipc })

  return { isFullscreenForVideo: () => fullscreenForVideo }
}
