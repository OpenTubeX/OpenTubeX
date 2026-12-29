import { bindGuardedFullscreenToggle } from './fullscreenToggle.js'

// When a page element requests fullscreen, Electron starts the window's switch
// to fullscreen and keeps the page fullscreen until macOS reports that the
// switch ended. macOS can fail to report it, which leaves the video fullscreen
// inside a normal window with no way out but the green window button. Switching
// the window first, as View > Toggle fullscreen does, leaves the element's
// request no window switch to wait for.
export function bindMacFullscreen(controls, { enterWindowFullscreen, leaveWindowFullscreen }) {
  return bindGuardedFullscreenToggle(controls, {
    before: enterWindowFullscreen,
    after(disposed) {
      // Leave the window fullscreen entered for a video that didn't follow,
      // because the player closed or the element request failed.
      if (disposed || !controls.isFullScreenEnabled()) leaveWindowFullscreen()
    },
  })
}
