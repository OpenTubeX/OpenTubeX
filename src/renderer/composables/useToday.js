import { computed } from 'vue'

import { fromDateKey, toDateKey } from '../helpers/watchStatsPeriods'
import { useRelativeTimeClock } from './useRelativeTimeClock'

/**
 * The start of the current day, which moves on at midnight while the page is
 * shown and catches up when it is shown again.
 * @returns {import('vue').ComputedRef<Date>}
 */
export function useToday() {
  const now = useRelativeTimeClock()
  // The key only changes with the day, so what depends on it doesn't update on every tick.
  const key = computed(() => toDateKey(new Date(now.value)))
  return computed(() => fromDateKey(key.value))
}
