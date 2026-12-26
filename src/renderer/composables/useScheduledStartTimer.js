import { onActivated, onBeforeUnmount, onDeactivated, watch } from 'vue'

import { afterPageGestures } from '../helpers/pageGestures'
import { useTabContext } from '../tabs/TabContext'

const MAX_TIMEOUT_MS = 2 ** 31 - 1

/**
 * Reloads a feed when its next live stream or premiere starts, as started ones
 * move from their announcement position and show as live.
 * @param {() => void} reload
 * @returns {(timestamp: number | null) => void} sets the next scheduled start
 */
export function useScheduledStartTimer(reload) {
  const { isTabPresented } = useTabContext()
  /** @type {number | null} */
  let nextStart = null
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer
  let isActive = true

  const isShown = () => isActive && isTabPresented?.value !== false

  function schedule() {
    clearTimeout(timer)
    // A refresh can finish after this tab was hidden or closed.
    if (!isShown() || nextStart === null) return

    timer = setTimeout(() => {
      afterPageGestures(() => {
        // A gesture that hid this tab leaves the update for when it shows again
        if (isShown()) reload()
      })
    }, Math.min(Math.max(nextStart - Date.now(), 0), MAX_TIMEOUT_MS))
  }

  function stop() {
    isActive = false
    clearTimeout(timer)
  }

  // Clears the timer while the tab is hidden, and catches up once it shows
  watch(() => isTabPresented?.value, schedule)

  onActivated(() => {
    isActive = true
    schedule()
  })
  onDeactivated(stop)
  onBeforeUnmount(stop)

  return timestamp => {
    nextStart = timestamp
    schedule()
  }
}
