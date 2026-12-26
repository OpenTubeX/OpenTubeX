import { watch } from 'vue'

import store from '../store/index'

/**
 * Pages can show before startup has read the whole history, see
 * `grabHistoryForVideoIds`. Meanwhile this reads the records of the entries a
 * list shows, so they show their progress and watched state, and lists that
 * leave out watched entries do so from the start.
 * @param {() => (string | null)[]} getHistoryIds the entries' history IDs, null for those without one
 */
export function useEarlyHistoryEntries(getHistoryIds) {
  watch(() => store.state.history.historyDeferred ? getHistoryIds().filter(id => id !== null).join('\n') : '', ids => {
    if (ids === '') return
    store.dispatch('grabHistoryForVideoIds', ids.split('\n')).catch(error => console.error(error))
  }, { immediate: true })
}
