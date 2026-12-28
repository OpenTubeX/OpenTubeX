import { runAppExitTasks } from './appExit.js'

// webOS reports its remotes' own keys only by these codes.
const BACK = 461
const PLAY = 415
const PAUSE = 19

/**
 * Listens to the keys of LG's remotes that browsers don't know.
 * @param {object} options
 * @param {() => void} options.onBack
 * @param {() => void} options.onPlayPause
 * @returns {() => void} stops listening
 */
export function listenToWebosRemote({ onBack, onPlayPause }) {
  /** @param {KeyboardEvent} event */
  function handleKeydown(event) {
    if (![BACK, PLAY, PAUSE].includes(event.keyCode)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.repeat) return
    if (event.keyCode === BACK) {
      onBack()
      return
    }
    const video = document.querySelector('.ftVideoPlayer video')
    if (video !== null && video.paused === (event.keyCode === PLAY)) onPlayPause()
  }
  window.addEventListener('keydown', handleKeydown, true)
  return () => window.removeEventListener('keydown', handleKeydown, true)
}

/** Returns to the TV's home screen. */
export async function leaveWebosApp() {
  await runAppExitTasks()
  // webOS adds its functions to the outer page only, see src/webos/frame.js.
  window.top.webOSSystem.platformBack()
}
