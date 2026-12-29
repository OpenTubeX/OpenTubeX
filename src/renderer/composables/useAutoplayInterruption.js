import { onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'
import { showToast } from '../helpers/utils'

/**
 * Like on the watch page, autoplay stops once the user hasn't pressed a key or
 * clicked for the interval of the Autoplay Interruption Timer setting.
 */
export function useAutoplayInterruption() {
  const { t } = useI18n()
  let blocked = false
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timeout

  function reset() {
    clearTimeout(timeout)
    timeout = setTimeout(() => { blocked = true }, store.getters.getDefaultAutoplayInterruptionIntervalHours * 3_600_000)
    blocked = false
  }

  onMounted(() => {
    document.addEventListener('keydown', reset)
    document.addEventListener('click', reset)
    reset()
  })

  onBeforeUnmount(() => {
    document.removeEventListener('keydown', reset)
    document.removeEventListener('click', reset)
    clearTimeout(timeout)
  })

  /** @returns {boolean} whether autoplay stops, which a toast tells the user */
  function stopsAutoplay() {
    if (!blocked) return false
    const hours = store.getters.getDefaultAutoplayInterruptionIntervalHours
    showToast({
      message: t('Autoplay Interruption Timer', { autoplayInterruptionIntervalHours: hours }, hours),
      time: 3_600_000,
      icon: ['fas', 'clock'],
      important: true,
    })
    reset()
    return true
  }

  return { stopsAutoplay }
}
