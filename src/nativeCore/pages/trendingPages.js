// @ts-check
// Trending videos by category, and the popular feed of Invidious servers.
import { computed, reactive, shallowRef, watch } from 'vue'
import store from '../../renderer/store/index'
import { getInvidiousPopularFeed } from '../../renderer/helpers/api/invidious'
import { getLocalTrending } from '../../renderer/helpers/api/local'
import { getInvidiousApiErrorMessage, getRelativeTimeFromDate, showApiErrorToast } from '../../renderer/helpers/utils'
import { now } from '../format/clock.js'
import { iconName } from '../format/icons.js'
import { t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'

/** @param {Date | number | null | undefined} time */
const refreshedText = time => time ? getRelativeTimeFromDate(Number(time), true, true, now.value) : null

const CATEGORIES = /** @type {const} */ (['gaming', 'music', 'sports', 'podcasts'])
/** @typedef {typeof CATEGORIES[number]} Category */

/** The category that Trending opens with, the last used one. @type {Category} */
let lastCategory = 'gaming'

/** @param {Category} category */
function categoryTab(category) {
  switch (category) {
    case 'gaming': return { id: category, label: t('Trending.Gaming'), icon: iconName(['fas', 'gamepad']) }
    case 'music': return { id: category, label: t('Trending.Music'), icon: iconName(['fas', 'music']) }
    case 'sports': return { id: category, label: t('Trending.Sports'), icon: iconName(['fas', 'trophy']) }
    case 'podcasts': return { id: category, label: t('Channel.Podcasts.Podcasts'), icon: iconName(['fas', 'podcast']) }
  }
}

/** @param {{ tab?: string, incognito?: boolean }} input @param {{ id: string }} page */
export function createTrendingPage(input, page) {
  const { getters } = store
  const region = computed(() => getters.getRegion.toUpperCase())
  const results = computed(() => getters.getTrendingCacheForRegion(region.value))
  const category = shallowRef(/** @type {Category} */ (CATEGORIES.find(id => id === input.tab) ?? lastCategory))
  const loading = reactive({ gaming: false, music: false, sports: false, podcasts: false })
  /** @type {Record<Category, string | null>} */
  const errors = reactive({ gaming: null, music: null, sports: null, podcasts: null })
  const isSupported = () => Boolean(process.env.SUPPORTS_LOCAL_API) && (getters.getBackendFallback || getters.getBackendPreference === 'local')

  const list = createList(`${page.id}/videos`, {
    items: () => results.value[category.value] ?? [],
    context: { page: 'other', incognito: input.incognito === true, canHideVideo: true },
  })

  /** @param {Category} id @returns {Promise<void>} */
  async function load(id) {
    if (loading[id] || !isSupported()) return
    loading[id] = true
    errors[id] = null
    const requestedRegion = region.value
    try {
      const videos = await getLocalTrending(requestedRegion, id)
      // Results for a region changed while loading are stale, and load again below.
      if (requestedRegion === region.value) {
        store.commit('setTrendingCache', { value: videos, page: id, region: requestedRegion })
        store.commit('setLastTrendingRefreshTimestamp', { page: id, timestamp: new Date() })
      }
    } catch (error) {
      console.error(error)
      if (requestedRegion === region.value) {
        errors[id] = t('Trending.Load Error')
        if (category.value === id) showApiErrorToast(t('Local API Error (Click to copy)'), error)
      }
    } finally {
      loading[id] = false
    }
    if (requestedRegion !== region.value && category.value === id) await load(id)
  }

  function loadMissing() {
    if (results.value[category.value] === null && errors[category.value] === null) load(category.value)
  }
  loadMissing()
  watch(region, () => {
    // Errors from another region must not keep the other categories from loading.
    Object.assign(errors, { gaming: null, music: null, sports: null, podcasts: null })
    loadMissing()
  })

  return {
    state() {
      const id = category.value
      return {
        tabs: CATEGORIES.map(categoryTab),
        tab: id,
        loading: loading[id],
        error: isSupported() ? errors[id] : t('Trending.Unsupported Backend'),
        canRetry: isSupported(),
        refreshed: refreshedText(getters.getLastTrendingRefreshTimestamp[id]),
        list: listInfo(list),
      }
    },
    /** @param {Category} id */
    selectTab(id) {
      if (!CATEGORIES.includes(id)) return
      category.value = id
      lastCategory = id
      loadMissing()
    },
    async refresh() {
      if (loading[category.value] || !isSupported()) return
      store.commit('clearTrendingCache', category.value)
      await load(category.value)
    },
  }
}

/** @param {{ incognito?: boolean }} input @param {{ id: string }} page */
export function createPopularPage(input, page) {
  const { getters } = store
  const status = reactive({ loading: false, failed: false })
  const list = createList(`${page.id}/videos`, {
    items: () => getters.getPopularCache ?? [],
    context: { page: 'other', incognito: input.incognito === true, canHideVideo: true },
  })

  async function refresh() {
    if (status.loading) return
    Object.assign(status, { loading: true, failed: false })
    try {
      const videos = await getInvidiousPopularFeed()
      store.commit('setPopularCache', videos)
      store.commit('setLastPopularRefreshTimestamp', new Date())
    } catch (error) {
      console.error(error)
      status.failed = true
      showApiErrorToast(getInvidiousApiErrorMessage(getters.getBackendPreference), error)
    } finally {
      status.loading = false
    }
  }
  if (!getters.getPopularCache?.length) refresh()

  return {
    state: () => ({
      loading: status.loading,
      error: status.failed ? t('Most Popular Load Error') : null,
      empty: t('Most Popular Feed Empty'),
      refreshed: refreshedText(getters.getLastPopularRefreshTimestamp),
      list: listInfo(list),
    }),
    refresh,
  }
}
