// @ts-check
import { readonly, ref } from 'vue'

const INTERVAL_MS = 30_000

const time = ref(Date.now())
/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer
let users = 0

/** The time that relative dates count from. It moves while something on screen holds the clock. */
export const now = readonly(time)

function tick() {
  time.value = Date.now()
  // In step with the wall clock, so that a new minute or day shows right away.
  timer = setTimeout(tick, INTERVAL_MS - Date.now() % INTERVAL_MS)
}

/**
 * The time to count an age from, which also moves with the clock. A date that
 * was estimated from a text such as "3 hours ago" when its data loaded is right
 * only from then on, which the clock can lag behind until its next tick.
 */
export function currentTime() {
  return Math.max(now.value, Date.now())
}

/** @returns {() => void} releases the clock */
export function holdClock() {
  if (users++ === 0) tick()
  let held = true
  return () => {
    if (!held) return
    held = false
    if (--users === 0) clearTimeout(timer)
  }
}
