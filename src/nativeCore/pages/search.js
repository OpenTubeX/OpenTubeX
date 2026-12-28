// @ts-check
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'

/**
 * Searches a list that can be long, in batches between which other work runs.
 * It searches again when what it looked at changes, and keeps the results of
 * the search before until then.
 * @template T
 * @param {{
 *   items: () => T[],
 *   query: () => string,
 *   fields?: (items: T[]) => void,
 *   options?: () => unknown,
 *   filter: (items: T[], query: string, isCancelled: () => boolean) => Promise<T[] | null>
 * }} search `fields` reads what the filter compares, and `options` what else it depends on
 */
export function createSearch({ items, query, fields, options, filter }) {
  /** @type {import('vue').ShallowRef<T[] | null>} */
  const matches = shallowRef(null)
  const searching = ref(false)
  let generation = 0
  watch(() => {
    const text = query()
    if (text === '') return null
    const list = items()
    fields?.(list)
    return /** @type {const} */ ([list, text, options?.()])
  }, async search => {
    const current = ++generation
    if (search === null) {
      matches.value = null
      searching.value = false
      return
    }
    searching.value = true
    const found = await filter(search[0], search[1], () => current !== generation)
    if (found === null || current !== generation) return
    matches.value = found
    searching.value = false
  }, { immediate: true })
  onScopeDispose(() => { generation++ })
  return {
    searching,
    results: computed(() => query() === '' ? items() : matches.value ?? (searching.value ? [] : items())),
  }
}
