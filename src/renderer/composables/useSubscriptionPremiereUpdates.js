import { onActivated, onBeforeUnmount, onDeactivated, onMounted, watch } from 'vue'

import { isAppHidden } from '../helpers/appVisibility'
import { useTabContext } from '../tabs/TabContext'

const POLL_INTERVAL_MS = 60_000

export function useSubscriptionPremiereUpdates() {
  const { isTabPresented } = useTabContext()
  let active = false
  let timer = null
  let generation = 0
  let lastRefreshAt = 0

  function stop() {
    generation++
    clearTimeout(timer)
    timer = null
  }

  function schedule() {
    stop()
    // Android keeps Chromium visible during background playback, so ask the
    // activity. A refresh that came due meanwhile runs when the app is shown.
    if (!active || isTabPresented?.value === false || isAppHidden()) return
    const currentGeneration = generation
    const isCurrent = () => active && generation === currentGeneration
    timer = setTimeout(async () => {
      timer = null
      lastRefreshAt = Date.now()
      try {
        const { refreshSubscriptionPremieres } = await import('../helpers/subscriptions')
        await refreshSubscriptionPremieres(isCurrent)
      } finally {
        if (isCurrent()) schedule()
      }
    }, Math.max(0, lastRefreshAt + POLL_INTERVAL_MS - Date.now()))
  }

  function start() {
    active = true
    // The page loaded its premieres when it was created.
    if (lastRefreshAt === 0) lastRefreshAt = Date.now()
    schedule()
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', schedule)
    start()
  })
  onActivated(start)
  onDeactivated(() => {
    active = false
    stop()
  })
  if (isTabPresented !== null) watch(isTabPresented, schedule)
  onBeforeUnmount(() => {
    active = false
    stop()
    document.removeEventListener('visibilitychange', schedule)
  })
}
