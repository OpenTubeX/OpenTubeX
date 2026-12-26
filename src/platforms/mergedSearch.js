// @ts-check
import { appendPlatformResults } from './results.js'

/**
 * Searches several sources at once and lists their results together.
 *
 * @typedef {import('./types.js').MixedSearchResult} MixedSearchResult
 * @typedef {object} SearchSource
 * @property {string} id
 * @property {(continuation: any, signal: AbortSignal) => Promise<{ results: MixedSearchResult[], continuation: any }>} search
 *   Loads a page. The first has no continuation, and the last returns null as the next one.
 * @typedef {object} MergedSearchState
 * @property {MixedSearchResult[]} results
 * @property {boolean} loading Whether the user waits for the first results of a page
 * @property {string[]} pending The sources still loading
 * @property {Map<string, unknown>} errors What failed the last page of a source, by its ID
 * @property {boolean} hasMore Whether a source that isn't loading has another page
 * @property {number} progress Changes when the sources got further, also without new results
 */

/**
 * How long results wait for those of slower sources to mix with. It counts from
 * the first ones, so on a slow connection too, no source fills the start alone.
 */
const PATIENCE_MS = 2000

/**
 * Takes the first result of each page, then the second of each, and so on, as
 * the platforms' ranks don't compare.
 * @param {MixedSearchResult[][]} pages
 */
function interleave(pages) {
  /** @type {MixedSearchResult[]} */
  const results = []
  const length = Math.max(0, ...pages.map(page => page.length))
  for (let index = 0; index < length; index++) {
    for (const page of pages) if (index < page.length) results.push(page[index])
  }
  return results
}

/**
 * Results that show stay where they are: later ones, also of slow sources,
 * come after them. A source that fails leaves the others alone.
 * @param {object} options
 * @param {SearchSource[]} options.sources in the order that results of the same rank come in
 * @param {AbortSignal} options.signal ends the search
 * @param {(state: MergedSearchState) => void} options.onChange
 */
export function createMergedSearch({ sources, signal, onChange }) {
  const states = sources.map(source => ({
    source,
    /** @type {any} undefined before the first page */
    continuation: undefined,
    loading: false,
    /** @type {unknown} */
    error: null
  }))
  /** @type {MixedSearchResult[]} */
  let results = []
  /** Pages that don't show yet, by the position of their source @type {Map<number, MixedSearchResult[]>} */
  const arrived = new Map()
  let loading = false
  let progress = 0
  let shownProgress = 0
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true })

  const isLoading = () => states.some(state => state.loading)
  const readyIndexes = () => [...states.keys()].filter(index => {
    const { continuation, loading, error } = states[index]
    return !loading && error === null && continuation !== null && !arrived.has(index)
  })

  function publish() {
    onChange({
      results,
      loading,
      pending: states.filter(state => state.loading).map(state => state.source.id),
      errors: new Map(states.filter(state => state.error !== null).map(state => [state.source.id, state.error])),
      hasMore: readyIndexes().length > 0,
      progress: shownProgress
    })
  }

  function showArrived() {
    clearTimeout(timer)
    timer = undefined
    results = appendPlatformResults(results, interleave([...arrived].sort(([a], [b]) => a - b).map(([, page]) => page)))
    arrived.clear()
    shownProgress = progress
    loading = false
  }

  /** @param {number} index */
  async function loadPage(index) {
    const state = states[index]
    state.loading = true
    state.error = null
    let startsWait = false
    try {
      const page = await state.source.search(state.continuation ?? null, signal)
      if (signal.aborted) return
      // A source that repeats its continuation would load the same page in a loop
      if (page.continuation !== state.continuation) progress++
      state.continuation = page.continuation
      if (page.results.length > 0) {
        // The wait for a failure to show ends before the results that follow could mix
        startsWait = arrived.size === 0
        arrived.set(index, page.results)
      }
    } catch (error) {
      if (signal.aborted) return
      console.error(`Failed to search ${state.source.id}`, error)
      state.error = error ?? new Error('The search failed')
    }
    state.loading = false
    if (!isLoading()) {
      showArrived()
    } else if (startsWait || timer === undefined) {
      clearTimeout(timer)
      timer = setTimeout(() => {
        showArrived()
        publish()
      }, PATIENCE_MS)
    }
    publish()
  }

  return {
    /** Loads the next page of every source that has one, the first at the start */
    loadMore() {
      const indexes = readyIndexes()
      if (loading || indexes.length === 0) return
      loading = true
      for (const index of indexes) loadPage(index)
      publish()
    },
    /**
     * Loads the page again that failed a source.
     * @param {string} id
     */
    retry(id) {
      const index = states.findIndex(state => state.source.id === id && state.error !== null)
      if (index === -1) return
      loadPage(index)
      publish()
    }
  }
}
