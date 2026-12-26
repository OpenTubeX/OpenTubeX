import { computed, ref, watch } from 'vue'

import { holdWindowedLists } from './windowedList.js'

// Tab swipes, the phone tab organizer's morph and the Android Back slide move
// pages on every frame. A long task meanwhile, such as publishing a refreshed
// subscription feed, makes them stutter, so work that can wait holds off.
const holds = ref(0)

/** Whether a page gesture or its settling animation is running. */
export const isPageGestureActive = computed(() => holds.value > 0)

/**
 * Marks a page gesture as running until released. It also keeps windowed
 * rows as they are, see {@link holdWindowedLists}.
 * @returns {() => void} release
 */
export function holdPageGesture() {
  const releaseWindowedLists = holdWindowedLists()
  holds.value++
  let held = true
  return () => {
    if (!held) return
    held = false
    holds.value--
    releaseWindowedLists()
  }
}

/**
 * Runs the callback now, or once the running page gestures have ended.
 * @param {() => void} callback
 */
export function afterPageGestures(callback) {
  if (!isPageGestureActive.value) {
    callback()
    return
  }
  const stop = watch(isPageGestureActive, (active) => {
    if (active) return
    stop()
    callback()
  })
}

/**
 * Resolves immediately when no page gesture or tab transition is active, or
 * once they finish (or `signal` aborts).
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<void>}
 */
export function waitForPageGestures(signal = null) {
  if (!isPageGestureActive.value || signal?.aborted) {
    return Promise.resolve()
  }
  return new Promise(resolve => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      stop()
      signal?.removeEventListener('abort', finish)
      resolve()
    }
    const stop = watch(isPageGestureActive, (active) => {
      if (!active) finish()
    })
    signal?.addEventListener('abort', finish, { once: true })
  })
}
