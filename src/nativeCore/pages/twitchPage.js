// @ts-check
// The Twitch page: its categories, live streams of all categories, the
// channels the user follows, and a search.
import { computed, effectScope, onScopeDispose, shallowReactive, shallowRef, watch } from 'vue'
import { getFollowedChannels } from '../../renderer/helpers/platformFeed'
import { getPlatformFetch } from '../../renderer/helpers/platformFetch'
import { getPlatform } from '../../platforms/index'
import { itemResults } from '../../platforms/normalize'
import { appendPlatformResults, platformResultKey } from '../../platforms/results'
import { fetchTwitchChannels } from '../../twitchFollows'
import { getTwitchChannelUrl } from '../../twitchUrls'
import { describePlatformFilters, platformFilters } from '../format/platformFilters.js'
import { locale, t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'
import { platformError, verifyBeforeRetry } from './platformError.js'
import { describePlatform, resultContext } from './platformPages.js'
import { createPlatformSearch } from './platformSearch.js'

const TABS = /** @type {const} */ (['categories', 'channels', 'following'])
/** @typedef {typeof TABS[number]} Tab */

/**
 * @param {{ tab?: string, query?: string, filters?: import('./platformPages.js').ChosenFilters, incognito?: boolean }} input
 * @param {{ id: string, signal: AbortSignal }} page
 */
export function createTwitchPage(input, page) {
  const twitch = /** @type {any} */ (getPlatform('twitch'))
  const incognito = input.incognito === true
  const tab = shallowRef(/** @type {Tab} */ (TABS.find(id => id === input.tab) ?? 'categories'))
  const query = shallowRef(input.query?.trim() ?? '')
  const chosen = shallowRef(input.filters ?? {})
  const filters = computed(() => platformFilters(twitch, twitch.liveStreamFilters, chosen.value))
  const status = shallowReactive({ loading: true, error: /** @type {unknown} */ (null), continuation: /** @type {string | null} */ (null) })
  const results = shallowRef(/** @type {any[]} */ ([]))
  const following = shallowRef({ live: /** @type {any[]} */ ([]), offline: /** @type {any[]} */ ([]) })
  /** @type {AbortController | null} */
  let request = null
  page.signal.addEventListener('abort', () => request?.abort())
  /** The followed channels that the tab has loaded. */
  let loadedIds = new Set()
  const followed = () => getFollowedChannels().filter(channel => channel.platform === 'twitch')

  /** Searches cover all of Twitch, so they replace the lists except for the followed channels. */
  const isSearching = () => query.value !== '' && tab.value !== 'following'
  /** @type {import('vue').ShallowRef<ReturnType<typeof createPlatformSearch> | null>} */
  const search = shallowRef(null)
  let searchScope = effectScope(true)
  onScopeDispose(() => searchScope.stop())
  watch(() => isSearching() ? [query.value, tab.value] : null, searched => {
    searchScope.stop()
    searchScope = effectScope(true)
    search.value = searched && /** @type {any} */ (searchScope.run(() => createPlatformSearch({
      platform: 'twitch',
      query: searched[0],
      type: searched[1],
      filters: { prioritize: 'relevance', time: '', duration: '' },
      incognito,
    }, `${page.id}/search`)))
  }, { immediate: true })

  /** @param {AbortSignal} signal */
  async function loadFollowing(signal) {
    const channels = followed()
    const ids = channels.map(channel => channel.id)
    loadedIds = new Set(ids)
    if (channels.length === 0) return { live: [], offline: [] }
    const { channels: current, feed } = await fetchTwitchChannels(getPlatformFetch('twitch'), ids, { liveOnly: true, collaborations: true, signal })
    const currentById = new Map(current.map(channel => [channel.id, channel]))
    const liveIds = new Set(feed.live.map(item => item.channelId))
    // Channels that Twitch doesn't know anymore stay listed, so that they can be unfollowed.
    const latest = channels.map(channel => {
      const found = currentById.get(channel.id)
      const avatar = found?.avatar ?? channel.avatar
      return { platform: 'twitch', id: channel.id, name: found?.name ?? channel.name, url: found ? getTwitchChannelUrl(found.login) : channel.url, ...(avatar ? { avatar } : {}) }
    })
    const avatars = new Map(latest.map(channel => [channel.id, channel.avatar]))
    const collator = new Intl.Collator(locale(), { sensitivity: 'base' })
    return {
      live: feed.live.map(item => {
        const authorAvatar = avatars.get(item.channelId)
        return { kind: 'item', item: authorAvatar ? { ...item, authorAvatar } : item }
      }),
      offline: latest.filter(channel => !liveIds.has(channel.id)).sort((a, b) => collator.compare(a.name, b.name)).map(channel => ({ kind: 'channel', channel })),
    }
  }

  async function load() {
    request?.abort()
    const controller = new AbortController()
    request = controller
    results.value = []
    following.value = { live: [], offline: [] }
    list.state.error = null
    Object.assign(status, { loading: !isSearching(), error: null, continuation: null })
    if (isSearching()) return
    try {
      const fetch = getPlatformFetch('twitch')
      if (tab.value === 'following') {
        const found = await loadFollowing(controller.signal)
        if (!controller.signal.aborted) following.value = found
      } else if (tab.value === 'categories') {
        const categories = await twitch.getTopCategories(fetch, controller.signal)
        if (!controller.signal.aborted) results.value = categories.map((/** @type {any} */ category) => ({ kind: 'category', category }))
      } else {
        const { items, continuation } = await twitch.getLiveStreams(fetch, filters.value, null, controller.signal)
        if (controller.signal.aborted) return
        results.value = items.flatMap(itemResults)
        status.continuation = continuation
      }
    } catch (error) {
      if (controller.signal.aborted) return
      console.error('Failed to load Twitch', error)
      status.error = error
    } finally {
      if (!controller.signal.aborted) status.loading = false
    }
  }

  const list = createList(`${page.id}/browse`, {
    items: () => results.value,
    key: result => platformResultKey(result),
    context: resultContext(incognito),
    hasMore: () => status.continuation !== null,
    async more() {
      const signal = /** @type {AbortController} */ (request).signal
      const result = await twitch.getLiveStreams(getPlatformFetch('twitch'), filters.value, status.continuation, signal).catch((/** @type {unknown} */ error) => {
        if (!signal.aborted) throw error
      })
      if (!result || signal.aborted) return
      results.value = appendPlatformResults(results.value, result.items.flatMap(itemResults))
      status.continuation = result.continuation
    },
  })
  const live = createList(`${page.id}/live`, { items: () => following.value.live, key: result => platformResultKey(result), context: resultContext(incognito) })
  const offline = createList(`${page.id}/offline`, { items: () => following.value.offline, key: result => platformResultKey(result), context: resultContext(incognito) })
  watch(() => JSON.stringify([tab.value, isSearching(), tab.value === 'channels' ? filters.value : null]), load, { immediate: true })
  // Channels that were followed meanwhile load in, also through the sync with
  // the Twitch account. Unfollowed ones stay, so that they can be followed again.
  watch(() => followed().map(channel => channel.id), ids => {
    if (tab.value === 'following' && ids.some(id => !loadedIds.has(id))) load()
  })

  /** @param {Tab} id */
  function describeTab(id) {
    switch (id) {
      case 'categories': return { id, label: t('Platforms.Categories'), icon: 'gamepad' }
      case 'channels': return { id, label: t('Search Filters.Type.Channels'), icon: 'circle-user' }
      case 'following': return { id, label: t('Twitch Page.Following'), icon: 'heart' }
    }
  }

  return {
    /** @param {{ tab?: string, query?: string }} next the address, when it changed */
    update(next) {
      const nextTab = TABS.find(id => id === next.tab)
      if (nextTab) tab.value = nextTab
      if (next.query !== undefined) query.value = next.query.trim()
    },
    state() {
      const isFollowing = tab.value === 'following'
      const hasFollowed = live.entries.value.length > 0 || offline.entries.value.length > 0
      return {
        platform: describePlatform(twitch),
        tabs: TABS.map(describeTab),
        tab: tab.value,
        query: query.value,
        search: search.value?.state() ?? null,
        loading: status.loading,
        error: status.error ? platformError('twitch', status.error) : null,
        filters: tab.value === 'channels' && !isSearching() ? describePlatformFilters(twitch, twitch.liveStreamFilters, filters.value) : null,
        list: isFollowing || isSearching() ? null : listInfo(list),
        empty: t('Platforms.Empty Tab'),
        following: isFollowing
          ? {
              empty: hasFollowed ? null : t('Twitch Page.No Followed Channels'),
              live: { title: t('Global.Live'), empty: t('Twitch Page.No Followed Channels Live'), list: listInfo(live) },
              offline: { title: t('Twitch Page.Offline'), empty: null, list: listInfo(offline) },
            }
          : null,
      }
    },
    /** @param {string} id */
    selectTab(id) {
      const next = TABS.find(candidate => candidate === id)
      if (!next) return
      if (next === 'following') query.value = ''
      tab.value = next
    },
    /** @param {string} text */
    search(text) {
      query.value = text.trim()
      // A search started from the followed channels shows matching channels.
      if (query.value && tab.value === 'following') tab.value = 'channels'
    },
    /** @param {import('./platformPages.js').ChosenFilters} change */
    setFilters(change) { chosen.value = { ...chosen.value, ...change } },
    async retry() {
      if (search.value) return await search.value.retry()
      await verifyBeforeRetry(status.error)
      await load()
    },
  }
}
