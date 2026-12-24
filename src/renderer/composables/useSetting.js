import { computed, toValue } from 'vue'

import store from '../store/index'
import { defaultGetterId, defaultUpdaterId } from '../store/modules/settings'

/**
 * A setting's value, which saves the setting when assigned.
 * @param {import('vue').MaybeRefOrGetter<string>} key the setting's key, such as `autoplayVideos`
 * @returns {import('vue').WritableComputedRef<any>}
 */
export function useSetting(key) {
  return computed({
    get: () => store.getters[defaultGetterId(toValue(key))],
    set: (value) => {
      store.dispatch(defaultUpdaterId(toValue(key)), value)
    }
  })
}
