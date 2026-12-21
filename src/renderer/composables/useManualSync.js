import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'
import { formatDateTime } from '../helpers/dateFormat'
import { syncProgressLabel } from '../helpers/syncProgressLabel'
import { showToast } from '../helpers/utils'

/**
 * The Sync now button of quick settings and the header, which shows while
 * sync is set up and automatic sync is off.
 */
export function useManualSync() {
  const { locale, t } = useI18n()

  const available = computed(() => (
    store.getters.getSyncServerEnabled &&
    store.getters.getSyncServerToken !== '' &&
    !store.getters.getSyncServerAutoSync
  ))
  const syncing = computed(() => store.getters.getSyncServerStatus === 'syncing')
  const label = computed(() => t('Settings.Sync Settings.Sync Now'))
  const tooltip = computed(() => {
    if (syncing.value) return syncProgressLabel(t, store.getters.getSyncServerProgress?.stage)
    const lastSyncAt = store.getters.getSyncServerLastSyncAt
    if (!lastSyncAt) return label.value
    const date = formatDateTime(
      lastSyncAt,
      locale.value,
      store.getters.getDateFormat,
      { dateStyle: 'medium' },
      { timeStyle: 'short' },
      store.getters.getTimeFormat
    )
    return `${label.value}\n${t('Settings.Sync Settings.Last synced', { date })}`
  })

  async function sync() {
    if (syncing.value) return
    const previousError = store.getters.getSyncServerError
    try {
      const result = await store.dispatch('syncWithSyncServer')
      if (result !== null) {
        showToast({ message: t('Settings.Sync Settings.Sync completed'), icon: ['fas', 'arrows-rotate'] })
      }
    } catch {
      // The app shows failed syncs when their error changes, and the review of
      // deletions they stopped at. A click that fails again with the same error,
      // such as one failing before the sync starts, gets its toast here.
      const error = store.getters.getSyncServerError
      if (error !== '' && error === previousError && !store.getters.getSyncServerPendingDeletion) {
        showToast({ message: t('Settings.Sync Settings.Sync failed', { error }), icon: ['fas', 'circle-exclamation'] })
      }
    }
  }

  return { available, syncing, label, tooltip, sync }
}
