import { ref } from 'vue'
import { isAppHidden } from '../appVisibility.js'

// A short visit to another app keeps the quality
const OFF_SCREEN_DELAY_MS = 30_000

/**
 * Whether the Android app has been off screen for a while, where playback goes
 * on without anyone seeing the video. Picture-in-Picture keeps the app visible.
 */
export const videoOffScreen = ref(false)

if (process.env.IS_ANDROID) {
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null
  const update = () => {
    if (!isAppHidden()) {
      clearTimeout(timer)
      timer = null
      videoOffScreen.value = false
    } else {
      // The event also repeats while the app stays hidden
      timer ??= setTimeout(() => { videoOffScreen.value = true }, OFF_SCREEN_DELAY_MS)
    }
  }
  document.addEventListener('visibilitychange', update)
  update()
}
