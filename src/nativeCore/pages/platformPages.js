// @ts-check
// Channels, playlists and categories of other sites.
import { computed, shallowReactive, shallowRef, watch } from 'vue'
import store from '../../renderer/store/index'
import { rememberPlatformPageLink } from '../../renderer/helpers/platformPageLinks'
import { getPlatformFetch } from '../../renderer/helpers/platformFetch'
import { forgetChannel, getRecentChannel, rememberChannel, startChannelLoad } from '../../renderer/helpers/recentPlatformChannels'
import { getPlatform } from '../../platforms/index'
import { itemResults } from '../../platforms/normalize'
import { appendPlatformResults, platformResultKey } from '../../platforms/results'
import { getPlatformCategoryRoute, getPlatformChannelKey, getPlatformChannelRoute, getPlatformPlaylistRoute, PLATFORM_ICONS } from '../../platforms/routes.js'
import { iconName } from '../format/icons.js'
import { describePlatformFilters, platformFilters, platformTab } from '../format/platformFilters.js'
import { linkedText } from '../format/richText.js'
import { routeText } from '../format/routes.js'
import { t, videosText, watchingText } from '../format/text.js'
import { formatSubscriberCount } from '../../renderer/helpers/utils'
import { createList, listInfo } from '../lists.js'
import { platformError, verifyBeforeRetry } from './platformError.js'

/** @typedef {{ id: string, signal: AbortSignal }} PageContext */

/** @param {any} platform */
export const describePlatform = platform => platform && { id: platform.id, name: platform.name, icon: iconName(PLATFORM_ICONS[platform.id]) }

/** @param {number | null | undefined} count */
const followersText = count => count == null || store.getters.getHideChannelSubscriptions
  ? null
  : t('Platforms.Follower Count', { count: formatSubscriberCount(count) }, count)

/** @param {string} message */
const missing = message => ({ message, icon: 'link-slash', neutral: true, canVerify: false, action: t("User Playlists.SinglePlaylistView['Retry']") })

/** @param {boolean} incognito @returns {import('../format/context.js').ItemContext} */
export const resultContext = incognito => ({ page: 'other', incognito, category: true, canHideVideo: true })

/**
 * @param {{ platform: string, id: string, tab?: string, incognito?: boolean }} input
 * @param {PageContext} page
 */
export function createPlatformChannel({ platform: platformId, id, tab: requestedTab, incognito = false }, page) {
  const platform = /** @type {any} */ (getPlatform(platformId))
  const channel = shallowRef(/** @type {any} */ (null))
  const status = shallowReactive({ loading: true, notFound: false, error: /** @type {unknown} */ (null) })
  /** @typedef {{ results: any[], continuation: string | null, loading: boolean, loaded: boolean, error: unknown }} Tab */
  /** @type {Record<string, Tab>} */
  const pages = {}
  const tabs = /** @type {string[]} */ (platform?.channelTabs ?? [])
  const current = shallowRef(tabs.includes(requestedTab ?? '') ? /** @type {string} */ (requestedTab) : tabs[0] ?? 'videos')
  for (const tab of tabs) pages[tab] = shallowReactive({ results: [], continuation: null, loading: false, loaded: false, error: null })
  /** Pages only stay with the load that showed the channel. */
  let load = startChannelLoad()

  /** @param {any} shown */
  function show(shown) {
    channel.value = shown
    const route = routeText(getPlatformChannelRoute(shown.platform, id))
    if (route) rememberPlatformPageLink(route, shown.url)
    store.dispatch('refreshPinnedChannelMetadata', { id: getPlatformChannelKey(shown), name: shown.name, thumbnail: shown.avatar })
  }

  async function loadChannel() {
    Object.assign(status, { loading: true, notFound: false, error: null })
    if (!platform || !id) {
      Object.assign(status, { loading: false, notFound: true })
      return
    }
    const recent = getRecentChannel(platform.id, id)
    if (recent) {
      load = recent
      for (const [tab, saved] of Object.entries(recent.pages)) if (pages[tab]) Object.assign(pages[tab], saved, { loaded: true })
      show(recent.channel)
      status.loading = false
      // Unless the tab has not loaded before.
      loadTab(current.value)
      return
    }
    load = startChannelLoad()
    const tab = current.value
    try {
      const result = await platform.getChannelWithPage(getPlatformFetch(platform.id), id, tab, page.signal)
      if (page.signal.aborted) return
      if (!result) {
        status.notFound = true
        return
      }
      show(result.channel)
      loadTab(tab, false, result.page)
      // Unless the user chose another tab meanwhile, this one already loads.
      loadTab(current.value)
    } catch (error) {
      if (page.signal.aborted) return
      console.error('Failed to load the channel', error)
      status.error = error
    } finally {
      status.loading = false
    }
  }

  /** @param {string} tab @param {boolean} [more] @param {Promise<any>} [first] the page that loads with the channel */
  async function loadTab(tab, more = false, first) {
    const state = pages[tab]
    if (!channel.value || !state || state.loading || (state.loaded && !more)) return
    Object.assign(state, { loading: true, error: null })
    try {
      const result = await (first ?? platform.getChannelPage(getPlatformFetch(platform.id), channel.value, tab, more ? state.continuation : null, page.signal))
      if (page.signal.aborted) return
      Object.assign(state, { results: more ? appendPlatformResults(state.results, result.results) : result.results, continuation: result.continuation, loaded: true })
      if (incognito) return
      const loaded = Object.entries(pages).filter(([, entry]) => entry.loaded).map(([name, { results, continuation }]) => [name, { results, continuation }])
      rememberChannel(platform.id, id, channel.value, Object.fromEntries(loaded), load)
    } catch (error) {
      if (page.signal.aborted) return
      console.error('Failed to load the channel page', error)
      state.error = error
      if (more) throw error
    } finally {
      state.loading = false
    }
  }

  const lists = Object.fromEntries(tabs.map(tab => [tab, createList(`${page.id}/${tab}`, {
    items: () => pages[tab].results,
    key: result => platformResultKey(result),
    // A channel's own page lists its uploads though the user hides them elsewhere, but not those of other hidden channels.
    context: () => ({
      ...resultContext(incognito),
      page: 'channel',
      ownChannel: channel.value ? getPlatformChannelKey(channel.value) : undefined,
      videosHidden: false,
      canHideVideo: false,
      avatar: channel.value?.avatar,
    }),
    hasMore: () => pages[tab].continuation !== null,
    more: () => loadTab(tab, true),
  })]))
  loadChannel()

  return {
    /** @param {{ tab?: string }} next */
    update(next) {
      if (next.tab && next.tab !== current.value && tabs.includes(next.tab)) this.selectTab(next.tab)
    },
    beforeReload: () => { if (platform) forgetChannel(platform.id, id) },
    state() {
      const shown = channel.value
      const tab = pages[current.value]
      const { getHideUnsubscribeButton, getPinnedChannels } = store.getters
      return {
        platform: describePlatform(platform),
        loading: status.loading,
        error: status.notFound ? missing(t('Platforms.Channel Not Found')) : status.error ? platformError(platformId, status.error) : null,
        channel: shown && {
          platform: shown.platform,
          id: shown.id,
          name: shown.name,
          url: shown.url,
          avatar: shown.avatar ?? null,
          banner: shown.banner ?? null,
          description: shown.description ? linkedText(shown.description) : null,
          followers: followersText(shown.followerCount),
          canFollow: !getHideUnsubscribeButton,
          pinned: getPinnedChannels.some((/** @type {{ id: string }} */ pin) => pin.id === getPlatformChannelKey(shown)),
        },
        website: platform ? t('Platforms.Open Website', { platform: platform.name }) : null,
        tabs: tabs.length > 1 ? tabs.map(platformTab) : [],
        tab: current.value,
        route: shown ? routeText(getPlatformChannelRoute(shown.platform, id)) + (tabs.length > 1 && current.value !== tabs[0] ? `&tab=${current.value}` : '') : null,
        content: shown && tab
          ? {
              loading: tab.loading && tab.results.length === 0,
              error: tab.error ? platformError(platformId, tab.error) : null,
              empty: t('Platforms.Empty Tab'),
              list: listInfo(lists[current.value]),
            }
          : null,
      }
    },
    /** @param {string} tab */
    selectTab(tab) {
      if (!tabs.includes(tab)) return
      current.value = tab
      loadTab(tab)
    },
    /** Loads what failed again: the channel, or the shown tab. */
    async retry() {
      if (!channel.value) {
        await verifyBeforeRetry(status.error)
        await loadChannel()
        return
      }
      const tab = current.value
      await verifyBeforeRetry(pages[tab].error)
      // The list also keeps the error of its next page, until it loads more.
      await (pages[tab].loaded ? lists[tab].more() : loadTab(tab))
    },
  }
}

/**
 * @param {{ platform: string, id: string, incognito?: boolean }} input
 * @param {PageContext} page
 */
export function createPlatformPlaylist({ platform: platformId, id, incognito = false }, page) {
  const platform = /** @type {any} */ (getPlatform(platformId))
  const playlist = shallowRef(/** @type {any} */ (null))
  const results = shallowRef(/** @type {any[]} */ ([]))
  const status = shallowReactive({ loading: true, notFound: false, error: /** @type {unknown} */ (null), continuation: /** @type {string | null} */ (null) })

  async function load() {
    Object.assign(status, { loading: true, notFound: false, error: null })
    if (!platform?.getPlaylist || !id) {
      Object.assign(status, { loading: false, notFound: true })
      return
    }
    try {
      const result = await platform.getPlaylist(getPlatformFetch(platform.id), id, null, page.signal)
      if (page.signal.aborted) return
      playlist.value = result.playlist
      results.value = result.page.results
      Object.assign(status, { notFound: result.playlist === null, continuation: result.page.continuation })
      const route = result.playlist && routeText(getPlatformPlaylistRoute(platform.id, id))
      if (route) rememberPlatformPageLink(route, result.playlist.url)
    } catch (error) {
      if (page.signal.aborted) return
      console.error('Failed to load the playlist', error)
      status.error = error
    } finally {
      status.loading = false
    }
  }

  const list = createList(`${page.id}/items`, {
    items: () => results.value,
    // Like on YouTube, playlists list hidden videos.
    context: { ...resultContext(incognito), forbiddenTitles: false, videosHidden: false, canHideVideo: false },
    hasMore: () => status.continuation !== null,
    async more() {
      const result = await platform.getPlaylist(getPlatformFetch(platform.id), id, status.continuation, page.signal)
      if (page.signal.aborted) return
      results.value = [...results.value, ...result.page.results]
      status.continuation = result.page.continuation
    },
  })
  load()

  return {
    state() {
      const shown = playlist.value
      const channelRoute = shown?.channelId ? routeText(getPlatformChannelRoute(shown.platform, shown.channelId)) : null
      return {
        platform: describePlatform(platform),
        loading: status.loading,
        error: status.notFound ? missing(t('Platforms.Playlist Not Found')) : status.error ? platformError(platformId, status.error) : null,
        playlist: shown && {
          title: shown.title,
          url: shown.url,
          author: shown.author ?? null,
          avatar: shown.authorAvatar ?? null,
          channelRoute: store.getters.getDisableChannelLinks ? null : channelRoute,
          thumbnail: shown.thumbnail ?? null,
          count: shown.itemCount == null ? null : videosText(shown.itemCount),
        },
        website: platform ? t('Platforms.Open Website', { platform: platform.name }) : null,
        moreError: platform ? t('Platforms.Load Error', { platform: platform.name }) : null,
        empty: t('Platforms.Empty Tab'),
        list: listInfo(list),
      }
    },
    async retry() {
      await verifyBeforeRetry(status.error)
      await load()
    },
  }
}

/**
 * @typedef {{ sort?: string, type?: string, languages?: string[], tags?: string[] }} ChosenFilters
 *
 * @param {{ platform: string, id: string, tab?: string, filters?: ChosenFilters, incognito?: boolean }} input
 * @param {PageContext} page
 */
export function createPlatformCategory({ platform: platformId, id, tab: requestedTab, filters: requestedFilters = {}, incognito = false }, page) {
  const platform = /** @type {any} */ (getPlatform(platformId))
  const tabs = Object.keys(platform?.categoryTabs ?? { live: null })
  const tab = shallowRef(tabs.includes(requestedTab ?? '') ? /** @type {string} */ (requestedTab) : tabs[0])
  const chosen = shallowRef(requestedFilters)
  const options = () => platform?.categoryTabs?.[tab.value]
  const filters = computed(() => platformFilters(platform, options(), chosen.value))
  const category = shallowRef(/** @type {any} */ (null))
  const results = shallowRef(/** @type {any[]} */ ([]))
  const status = shallowReactive({ loading: true, notFound: false, error: /** @type {unknown} */ (null), continuation: /** @type {string | null} */ (null) })
  /** @type {AbortController | null} */
  let request = null
  page.signal.addEventListener('abort', () => request?.abort())

  /** @param {string | null} continuation @param {AbortSignal} signal */
  const fetchPage = (continuation, signal) => platform.getCategory(getPlatformFetch(platform.id), id, tab.value, filters.value, continuation, signal)

  /** Other tabs and filters load the items below the category, which stays. */
  async function load() {
    request?.abort()
    const controller = new AbortController()
    request = controller
    Object.assign(status, { loading: true, notFound: false, error: null, continuation: null })
    results.value = []
    list.state.error = null
    if (!platform?.getCategory || !id) {
      Object.assign(status, { loading: false, notFound: true })
      return
    }
    try {
      const result = await fetchPage(null, controller.signal)
      if (controller.signal.aborted) return
      status.notFound = result === null
      category.value = result?.category ?? null
      if (!result) return
      results.value = result.items.flatMap(itemResults)
      status.continuation = result.continuation
      const route = routeText(getPlatformCategoryRoute(platform.id, id))
      if (route) rememberPlatformPageLink(route, result.category.url)
    } catch (error) {
      if (controller.signal.aborted) return
      console.error('Failed to load the category', error)
      status.error = error
    } finally {
      if (!controller.signal.aborted) status.loading = false
    }
  }

  const list = createList(`${page.id}/items`, {
    items: () => results.value,
    key: result => platformResultKey(result),
    context: { ...resultContext(incognito), category: false },
    hasMore: () => status.continuation !== null,
    async more() {
      const signal = /** @type {AbortController} */ (request).signal
      const result = await fetchPage(status.continuation, signal).catch((/** @type {unknown} */ error) => {
        if (!signal.aborted) throw error
      })
      if (signal.aborted) return
      if (result) results.value = appendPlatformResults(results.value, result.items.flatMap(itemResults))
      status.continuation = result?.continuation ?? null
    },
  })
  watch(() => JSON.stringify([tab.value, filters.value]), load, { immediate: true })

  return {
    state() {
      const shown = category.value
      return {
        platform: describePlatform(platform),
        loading: status.loading,
        error: status.notFound ? missing(t('Platforms.Category Not Found')) : status.error ? platformError(platformId, status.error) : null,
        category: shown && {
          name: shown.name,
          url: shown.url,
          thumbnail: shown.thumbnail ?? null,
          details: [
            shown.viewerCount == null || store.getters.getHideVideoViews ? null : watchingText(shown.viewerCount),
            followersText(shown.followerCount),
          ].filter(Boolean),
          tags: shown.tags ?? [],
          description: shown.description || null,
        },
        website: platform ? t('Platforms.Open Website', { platform: platform.name }) : null,
        tabs: tabs.length > 1 ? tabs.map(platformTab) : [],
        tab: tab.value,
        filters: describePlatformFilters(platform, options(), filters.value),
        empty: t('Platforms.Empty Tab'),
        list: listInfo(list),
      }
    },
    /** @param {string} next */
    selectTab(next) {
      if (!tabs.includes(next) || next === tab.value) return
      // The languages apply to every tab, the other filters only to their own.
      chosen.value = { languages: chosen.value.languages }
      tab.value = next
    },
    /** @param {ChosenFilters} change */
    setFilters(change) { chosen.value = { ...chosen.value, ...change } },
    async retry() {
      await verifyBeforeRetry(status.error)
      await load()
    },
  }
}
