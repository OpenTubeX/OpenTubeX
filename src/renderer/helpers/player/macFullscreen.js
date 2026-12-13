import { overrideShakaMethods } from './overrideShakaMethods.js'

// When a page element requests fullscreen, Electron starts the window's switch
// to fullscreen and keeps the page fullscreen until macOS reports that the
// switch ended. macOS can fail to report it, which leaves the video fullscreen
// inside a normal window with no way out but the green window button. Switching
// the window first, as View > Toggle fullscreen does, leaves the element's
// request no window switch to wait for.
export function bindMacFullscreen(controls, { enterWindowFullscreen, leaveWindowFullscreen }) {
  const toggle = controls.toggleFullScreen.bind(controls)
  let pending = null
  let disposed = false
  const restore = overrideShakaMethods(controls, {
    toggleFullScreen: () => {
      if (pending) return pending
      if (disposed) return Promise.resolve()
      if (controls.isFullScreenEnabled()) return toggle()
      pending = (async () => {
        try {
          if (await enterWindowFullscreen() && !disposed) await toggle()
        } finally {
          // Leave the window fullscreen entered for a video that didn't follow,
          // because the player closed or the element request failed.
          if (disposed || !controls.isFullScreenEnabled()) leaveWindowFullscreen()
          pending = null
        }
      })()
      return pending
    },
  })
  return () => {
    disposed = true
    restore()
  }
}
