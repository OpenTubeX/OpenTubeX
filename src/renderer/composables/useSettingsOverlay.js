import { inject, onMounted, shallowRef, watch } from 'vue'

import { settingsSubpageKey } from '../components/FtSettingsSubpage/settingsSubpage'

const ALWAYS_ACTIVE = shallowRef(true)

/**
 * Dismiss settings-owned overlays when their window closes or locks.
 * @param {() => void} dismiss
 */
export function useSettingsOverlay(dismiss) {
  const settingsWindow = inject(settingsSubpageKey, null)
  if (settingsWindow === null) return ALWAYS_ACTIVE
  const active = settingsWindow.isActive
  onMounted(() => {
    if (!active.value) dismiss()
  })
  watch(active, value => {
    if (!value) dismiss()
  }, { flush: 'sync' })
  return active
}
