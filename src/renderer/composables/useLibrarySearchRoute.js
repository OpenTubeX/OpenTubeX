import { nextTick, watch } from 'vue'
import { isNavigationFailure, NavigationFailureType, useRoute, useRouter } from 'vue-router'

/**
 * Restore the search and pagination together on entry and Back. A route
 * replacement for an earlier keystroke must never undo a newer edit.
 * @param {string} path
 * @param {string[]} fields
 * @param {() => Record<string, string>} getState
 * @param {(query: import('vue-router').LocationQuery, limit: number) => void} restore
 */
export function useLibrarySearchRoute(path, fields, getState, restore) {
  const route = useRoute()
  const router = useRouter()
  const pending = new Set()

  function apply(query) {
    const limit = Number.parseInt(query.searchDataLimit)
    restore(query, limit > 0 ? limit : 100)
  }

  apply(route.query)
  watch(() => route.query, query => {
    if (route.path !== path) return
    const matches = state => fields.every(field => query[field] === state[field])
    if (matches(getState()) || [...pending].some(matches)) return
    apply(query)
  })

  return async function saveStateInRouter() {
    const query = getState()
    pending.add(query)
    try {
      await router.replace({ path, query, state: { preserveScroll: true } })
    } catch (failure) {
      if (!isNavigationFailure(failure, NavigationFailureType.duplicated)) throw failure
    } finally {
      // Keep the snapshot until the route watcher has processed the navigation.
      await nextTick()
      pending.delete(query)
    }
  }
}
