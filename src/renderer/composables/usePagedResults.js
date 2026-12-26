// @ts-check
import { onBeforeUnmount, ref, shallowRef } from 'vue'

import { appendPlatformResults } from '../../platforms/results.js'
import { useAutoLoadRevision } from './useAutoLoadRevision.js'

/** @import { PlatformPage, PlatformResult } from '../../platforms/types.js' */

/**
 * A list of results that grows page by page. Starting over stops the requests
 * of the list before it, whose signal tells that their answers came too late.
 * @param {(continuation: string, signal: AbortSignal) => Promise<PlatformPage>} fetchPage
 * @param {(results: PlatformResult[], page: PlatformResult[]) => PlatformResult[]} [append] leaves
 *   out results the list has already, unless the list can repeat them
 */
export function usePagedResults(fetchPage, append = appendPlatformResults) {
  const results = shallowRef(/** @type {PlatformResult[]} */ ([]))
  /** The next page, null after the last */
  const continuation = ref(/** @type {string | null} */ (null))
  const moreLoading = ref(false)
  const moreError = ref(false)
  let controller = new AbortController()

  /** Empties the list for a new first page, which the caller loads with the returned signal */
  function startOver() {
    controller.abort()
    controller = new AbortController()
    results.value = []
    continuation.value = null
    moreLoading.value = false
    moreError.value = false
    return controller.signal
  }

  /** Loads the next page below the results the list shows */
  async function loadMore() {
    if (moreLoading.value || continuation.value === null) return
    const { signal } = controller
    moreLoading.value = true
    moreError.value = false
    try {
      const page = await fetchPage(continuation.value, signal)
      if (signal.aborted) return
      results.value = append(results.value, page.results)
      continuation.value = page.continuation
    } catch (error) {
      if (signal.aborted) return
      console.error('Failed to load more results', error)
      moreError.value = true
    } finally {
      if (!signal.aborted) moreLoading.value = false
    }
  }

  onBeforeUnmount(() => controller.abort())

  return { results, continuation, moreLoading, moreError, startOver, loadMore, autoLoadRevision: useAutoLoadRevision(() => continuation.value) }
}
