import { overrideShakaMethods } from './overrideShakaMethods.js'

// When a page element requests fullscreen, Electron starts the window's switch
// to fullscreen and keeps the page fullscreen until macOS reports that the
// switch ended. macOS can fail to report it, which leaves the video fullscreen
// inside a normal window with no way out but the green window button. Switching
// the window first, as View > Toggle fullscreen does, leaves the element's
// request no window switch to wait for.
export function bindMacFullscreen(controls, { isActive, enterWindowFullscreen }) {
  const toggle = controls.toggleFullScreen.bind(controls)
  let pending = null
  let disposed = false
  const restore = overrideShakaMethods(controls, {
    toggleFullScreen: () => {
      if (pending) return pending
      if (disposed || !isActive()) return Promise.resolve()
      if (controls.isFullScreenEnabled()) return toggle()
      pending = (async () => {
        try {
          if (await enterWindowFullscreen() && !disposed && isActive()) await toggle()
        } finally {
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
