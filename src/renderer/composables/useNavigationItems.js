import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'

import { filterAvailableNavigationItems } from '../../navigationAvailability'
import { NAVIGATION_ITEM_DEFINITIONS } from '../../navigationItems'
import { supportsYtDlp } from '../helpers/ytDlpCapabilities'

/**
 * The main pages that the navigation shows, in the user's order, without the
 * ones that the backend, history or features in use leave empty.
 * @returns {import('vue').ComputedRef<{ id: string, label: string, shortLabel: string, icon: string[] }[]>}
 */
export function useNavigationItems() {
  const { t } = useI18n()

  const navigationCatalog = computed(() => new Map(NAVIGATION_ITEM_DEFINITIONS.map(item => [
    item.id,
    {
      ...item,
      // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
      label: t(item.labelKey),
      // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
      shortLabel: t(`Mobile Navigation.${item.id}`),
    },
  ])))

  return computed(() => filterAvailableNavigationItems(
    store.getters.getNavigationItems,
    {
      supportsLocalApi: !!process.env.SUPPORTS_LOCAL_API,
      backendPreference: store.getters.getBackendPreference,
      backendFallback: store.getters.getBackendFallback,
      showWatchStats: store.getters.getRememberHistory && store.getters.getEnableWatchStats,
      supportsYtDlp,
      enableTwitchPage: store.getters.getEnableTwitchPage,
      enableTimestampNotes: store.getters.getEnableTimestampNotes,
    }
  )
    .map(id => navigationCatalog.value.get(id))
    .filter(item => item != null))
}
