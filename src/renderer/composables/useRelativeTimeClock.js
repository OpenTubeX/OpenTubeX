import { effectScope, inject, onActivated, onBeforeUnmount, onDeactivated, onMounted, readonly, ref, watch } from 'vue'

import { isAppHidden } from '../helpers/appVisibility'
import { tabForegroundKey } from '../tabs/TabContext'

const RELATIVE_TIME_CLOCK_INTERVAL_MS = 30000
const SECONDS_CLOCK_INTERVAL_MS = 1000

/**
 * @typedef {object} Clock
 * @property {import('vue').Ref<number>} now
 * @property {Readonly<import('vue').Ref<number>>} readonlyNow
 * @property {import('vue').Ref<boolean> | null} presented
 * @property {number} subscribers
 * @property {import('vue').EffectScope | null} scope
 */

/** @param {import('vue').Ref<boolean> | null} presented @returns {Clock} */
function createClock(presented) {
  const now = ref(Date.now())
  return { now, readonlyNow: readonly(now), presented, subscribers: 0, scope: null }
}

/**
 * @param {number} intervalMs
 * @returns {() => Readonly<import('vue').Ref<number>>}
 */
function createSharedClock(intervalMs) {
  // Pages outside a tab are always shown.
  const defaultClock = createClock(null)
  /** @type {WeakMap<import('vue').Ref<boolean>, Clock>} */
  const tabClocks = new WeakMap()
  /** @type {Set<Clock>} Clocks with subscribers in a foreground tab */
  const activeClocks = new Set()
  /** @type {ReturnType<typeof setTimeout> | null} */
  let ticker = null

  function tick() {
    const now = Date.now()
    for (const clock of activeClocks) clock.now.value = now
  }

  // In step with the wall clock, so that a new minute or day shows right away.
  function scheduleTick() {
    ticker = setTimeout(() => {
      scheduleTick()
      tick()
    }, intervalMs - Date.now() % intervalMs)
  }

  // Nobody sees the timestamps while the app is hidden, so the clock only
  // catches up when it is shown again.
  function updateTicker() {
    const run = activeClocks.size > 0 && !isAppHidden()
    if (run) tick()
    if (run === (ticker !== null)) return
    if (run) {
      scheduleTick()
    } else {
      clearTimeout(ticker)
      ticker = null
    }
  }

  /** @param {Clock} clock */
  function updateClock(clock) {
    const active = clock.subscribers > 0 && clock.presented?.value !== false
    if (active === activeClocks.has(clock)) return

    if (active) {
      activeClocks.add(clock)
      if (activeClocks.size === 1) {
        document.addEventListener('visibilitychange', updateTicker)
        updateTicker()
      } else if (ticker !== null) {
        // A tab kept in the background catches up when it is shown again.
        clock.now.value = Date.now()
      }
    } else {
      activeClocks.delete(clock)
      if (activeClocks.size === 0) {
        document.removeEventListener('visibilitychange', updateTicker)
        updateTicker()
      }
    }
  }

  /** @param {import('vue').Ref<boolean> | null} presented @returns {Clock} */
  function getClock(presented) {
    if (!presented) return defaultClock
    let clock = tabClocks.get(presented)
    if (!clock) {
      clock = createClock(presented)
      tabClocks.set(presented, clock)
    }
    return clock
  }

  return function useSharedClock() {
    const clock = getClock(inject(tabForegroundKey, null))
    let active = false

    function activate() {
      if (active) return

      active = true
      clock.subscribers += 1
      if (clock.subscribers === 1 && clock.presented) {
        // Detached, as the clock outlives the component that mounted first.
        clock.scope = effectScope(true)
        clock.scope.run(() => watch(clock.presented, () => updateClock(clock)))
      }
      updateClock(clock)
    }

    function deactivate() {
      if (!active) return

      active = false
      clock.subscribers -= 1
      if (clock.subscribers === 0) {
        clock.scope?.stop()
        clock.scope = null
      }
      updateClock(clock)
    }

    onMounted(activate)
    onActivated(activate)
    onDeactivated(deactivate)
    onBeforeUnmount(deactivate)

    return clock.readonlyNow
  }
}

/**
 * Returns a shared clock for relative timestamps. A single timer updates every
 * mounted consumer together. Consumers in a tab kept in the background, behind
 * `content-visibility: hidden`, neither keep the timer running nor re-render on
 * its ticks.
 *
 * @returns {Readonly<import('vue').Ref<number>>}
 */
export const useRelativeTimeClock = createSharedClock(RELATIVE_TIME_CLOCK_INTERVAL_MS)

/**
 * Like {@link useRelativeTimeClock}, for a date that was estimated from a text
 * such as "3 hours ago" when its data loaded. The clock can have last ticked
 * before that, which would show "2 hours ago" until the next tick. Until then,
 * the time at which the date was first read is used.
 *
 * @param {() => number | undefined} getDate
 * @returns {() => number} reads the time to show the date relative to
 */
export function useRelativeTimeNow(getDate) {
  const clock = useRelativeTimeClock()
  /** @type {number | undefined} */
  let date
  let readAt = Date.now()
  let clockAtRead = clock.value

  return () => {
    const clockNow = clock.value
    const currentDate = getDate()
    if (currentDate !== date) {
      date = currentDate
      readAt = Date.now()
      clockAtRead = clockNow
    }
    return clockNow === clockAtRead ? readAt : clockNow
  }
}

/**
 * Like {@link useRelativeTimeClock}, but ticks every second, for elapsed times that
 * count up while they are shown.
 *
 * @returns {Readonly<import('vue').Ref<number>>}
 */
export const useSecondsClock = createSharedClock(SECONDS_CLOCK_INTERVAL_MS)
