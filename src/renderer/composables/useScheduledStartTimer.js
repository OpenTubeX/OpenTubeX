import { onActivated, onBeforeUnmount, onDeactivated, watch } from 'vue'

import { afterPageGestures } from '../helpers/pageGestures'
import { useTabContext } from '../tabs/TabContext'
import { runAt } from '../../sharedUtils.js'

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
  let cancelWait = () => {}
  let isActive = true

  const isShown = () => isActive && isTabPresented?.value !== false

  function schedule() {
    cancelWait()
    // A refresh can finish after this tab was hidden or closed.
    if (!isShown() || nextStart === null) return

    cancelWait = runAt(() => {
      afterPageGestures(() => {
        // A gesture that hid this tab leaves the update for when it shows again
        if (isShown()) reload()
      })
    }, nextStart)
  }

  function stop() {
    isActive = false
    cancelWait()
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
