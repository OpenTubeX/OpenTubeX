import { computed, toValue } from 'vue'
import { useI18n } from 'vue-i18n'

import { SYNC_SETTING_VALUE_LABELS } from '../helpers/sync-setting-labels'

/**
 * The options that SYNC_SETTING_VALUE_LABELS lists for a setting.
 * @param {import('vue').MaybeRefOrGetter<string>} setting
 */
export function useSettingOptions(setting) {
  const { t } = useI18n()
  const options = computed(() => SYNC_SETTING_VALUE_LABELS[toValue(setting)])
  return {
    optionValues: computed(() => Object.keys(options.value)),
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    optionNames: computed(() => Object.values(options.value).map(key => t(key))),
  }
}
