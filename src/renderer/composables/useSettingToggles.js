import { computed, toValue } from 'vue'

import store from '../store/index'
import { DEFAULT_SETTINGS, defaultUpdaterId } from '../store/modules/settings'

/**
 * Settings that one multi-select or reset button covers.
 * @param {import('vue').MaybeRefOrGetter<readonly string[]>} keys
 */
export function useSettingToggles(keys) {
  const settings = store.state.settings
  const isChanged = key => settings[key] !== DEFAULT_SETTINGS[key]

  return {
    /** The keys of the settings that are on. Assigning saves the ones that change. */
    enabled: computed({
      get: () => toValue(keys).filter(key => settings[key]),
      set: (enabled) => {
        for (const key of toValue(keys)) {
          if (settings[key] !== enabled.includes(key)) store.dispatch(defaultUpdaterId(key), enabled.includes(key))
        }
      }
    }),
    changed: computed(() => toValue(keys).some(isChanged)),
    reset: () => {
      for (const key of toValue(keys).filter(isChanged)) store.dispatch('resetSettingToDefault', key)
    }
  }
}
