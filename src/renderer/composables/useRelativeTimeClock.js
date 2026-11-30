import { onActivated, onBeforeUnmount, onDeactivated, onMounted, readonly, ref } from 'vue'

import { isAppHidden } from '../helpers/appVisibility'

const RELATIVE_TIME_CLOCK_INTERVAL_MS = 30000

const now = ref(Date.now())
let subscriberCount = 0
let running = false
/** @type {ReturnType<typeof setInterval> | null} */
let ticker = null

function updateNow() {
  now.value = Date.now()
}

// Nobody sees the timestamps while the app is hidden, so the clock only
// catches up when it is shown again.
function updateTicker() {
  const tick = running && !isAppHidden()
  if (tick) updateNow()
  if (tick === (ticker !== null)) return
  if (tick) {
    ticker = setInterval(updateNow, RELATIVE_TIME_CLOCK_INTERVAL_MS)
  } else {
    clearInterval(ticker)
    ticker = null
  }
}

function startClock() {
  if (running) return

  running = true
  updateTicker()
  document.addEventListener('visibilitychange', updateTicker)
}

function stopClock() {
  if (!running) return

  running = false
  updateTicker()
  document.removeEventListener('visibilitychange', updateTicker)
}

/**
 * Returns a shared clock for relative timestamps. A single timer updates every
 * mounted consumer together.
 *
 * @returns {Readonly<import('vue').Ref<number>>}
 */
export function useRelativeTimeClock() {
  let active = false

  function activate() {
    if (active) return

    active = true
    subscriberCount += 1
    startClock()
  }

  function deactivate() {
    if (!active) return

    active = false
    subscriberCount -= 1
    if (subscriberCount === 0) stopClock()
  }

  onMounted(activate)
  onActivated(activate)
  onDeactivated(deactivate)
  onBeforeUnmount(deactivate)

  return readonly(now)
}
