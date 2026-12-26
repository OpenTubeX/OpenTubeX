import { PLAYBACK_RATE_SLIDER_MIN } from './player/playbackRates.js'

// Android's window brightness override that follows the system brightness.
export const SYSTEM_BRIGHTNESS = -1
// How far past 1% a brightness swipe must go to return to system brightness.
const SYSTEM_BRIGHTNESS_SWIPE = 0.05

// The slider sets speeds between steps. Rounding such a start to the nearest
// step could move against the swipe, so keep it until the swipe reaches a step
// on its side. The tolerance treats a return to the start position, which
// leaves floating-point noise, as no movement.
function snapSwipedPlaybackRate(value, start, step) {
  const snapped = Math.round(value / step) * step
  const direction = Math.abs(value - start) < 1e-6 ? 0 : Math.sign(value - start)
  return Math.sign(snapped - start) === direction ? snapped : start
}

// Serialize native calls so a slow read or write cannot undo a newer swipe.
// `systemBrightness` lets swipes below 1% return to the system brightness,
// which only Android's per-window override supports.
export function createMobilePlayerAdjustments({ read, write, onChange, onError, getPlaybackRateOptions, systemBrightness = false }) {
  let queue = Promise.resolve()
  let gesture = null
  let generation = 0
  let originalBrightness = null
  let fullscreenBrightness = null

  function enqueue(task) {
    queue = queue.then(task).catch(onError)
    return queue
  }

  function begin(action) {
    const current = { action, generation, cancelled: false, revision: 0, start: null, initial: null, delta: 0, lastValue: null, system: false }
    gesture = current
    enqueue(async () => {
      if (current.cancelled || current.generation !== generation) return
      const value = await read(action)
      if (!Number.isFinite(value)) throw new Error(`Invalid ${action} level`)
      if (current.cancelled || current.generation !== generation) return
      if (action === 'brightness' && originalBrightness === null) originalBrightness = value
      // Android reports -1 while following the system brightness. The plugin
      // does not expose that system level, so start the app override halfway.
      current.initial = value < 0 ? 0.5 : value
      current.start = value
      current.lastValue = value
    })
  }

  function update(delta) {
    const current = gesture
    if (!current) return
    const revision = ++current.revision
    enqueue(async () => {
      if (current.cancelled || current.generation !== generation || current.initial === null) return
      const speed = current.action === 'speed'
      const brightness = current.action === 'brightness'
      const { maximum = 1, step = 0 } = speed ? getPlaybackRateOptions() : {}
      // Stop at the slider's minimum, like the speed menu's - button, rather than
      // at the first step, which 0.5x and 1x steps would keep the swipe above.
      const minimum = speed ? PLAYBACK_RATE_SLIDER_MIN : brightness ? 0.01 : 0
      // Swiping past 1% crosses a short range that ends in system brightness.
      // Leaving it takes the same distance back up, so jitter cannot flash 1%.
      const lowest = brightness && systemBrightness ? minimum - SYSTEM_BRIGHTNESS_SWIPE : minimum
      // A full player-height swipe changes speed by 2x, independently of the
      // configured maximum. Keep sub-step movement until it adds up to a step.
      const value = Math.max(lowest, Math.min(maximum, current.initial + (delta - current.delta) * (speed ? 2 : 1)))
      // Anchor at each clamped value so reversing at a limit responds at once.
      // Process coalesced moves too: a quick reversal can cross a limit while
      // the native read or previous write is still pending.
      current.initial = value
      current.delta = delta
      current.system = value < minimum && (value <= lowest || current.system)
      if (revision !== current.revision) return
      const output = speed
        ? Number(Math.max(minimum, Math.min(maximum, snapSwipedPlaybackRate(value, current.start, step))).toFixed(2))
        : current.system ? SYSTEM_BRIGHTNESS : Math.max(minimum, value)
      if (speed && output === current.lastValue) return
      await write(current.action, output)
      current.lastValue = output
      if (!current.cancelled && current.generation === generation) onChange(current.action, output)
    })
  }

  function finish() {
    gesture = null
  }

  function cancel() {
    if (gesture) gesture.cancelled = true
    gesture = null
  }

  function reset() {
    cancel()
    generation++
    return enqueue(async () => {
      if (originalBrightness === null) return
      const brightness = originalBrightness
      await write('brightness', brightness)
      originalBrightness = null
      fullscreenBrightness = null
    })
  }

  function setFullscreenBrightness(enabled) {
    cancel()
    generation++
    const currentGeneration = generation
    return enqueue(async () => {
      if (currentGeneration !== generation) return
      if (enabled) {
        const brightness = await read('brightness')
        if (currentGeneration !== generation) return
        if (!Number.isFinite(brightness)) throw new Error('Invalid brightness level')
        if (originalBrightness === null) originalBrightness = brightness
        if (fullscreenBrightness === null) fullscreenBrightness = brightness
        await write('brightness', 1)
      } else if (fullscreenBrightness !== null) {
        await write('brightness', fullscreenBrightness)
        fullscreenBrightness = null
      }
    })
  }

  return { begin, update, finish, cancel, reset, setFullscreenBrightness, settled: () => queue }
}
