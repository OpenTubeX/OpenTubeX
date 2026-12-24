import { computed } from 'vue'

import { startOfDay } from '../helpers/watchStatsPeriods'
import { useRelativeTimeClock } from './useRelativeTimeClock'

/**
 * The start of the current day, which moves on at midnight and with the time
 * zone while the page is shown, and catches up when it is shown again.
 * @returns {import('vue').ComputedRef<Date>}
 */
export function useToday() {
  const now = useRelativeTimeClock()
  // Only changes with the day, so what depends on it doesn't update on every tick.
  const start = computed(() => startOfDay(new Date(now.value)).getTime())
  return computed(() => new Date(start.value))
}
