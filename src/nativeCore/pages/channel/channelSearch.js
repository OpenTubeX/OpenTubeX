// @ts-check
// The search in a channel, which adds what the channel index saved of it.
import { computed, onScopeDispose, ref, shallowReactive, shallowRef } from 'vue'
import store from '../../../renderer/store/index'
import { usesInvidiousApi } from '../../../apiBackends'
import { channelIndexItemPublished, compareChannelIndexSearchResults, UNLISTED_VIDEOS } from '../../../channelIndex'
import { invidiousFallbackSignal } from '../../../renderer/helpers/api/fallback'
import { searchInvidiousChannel } from '../../../renderer/helpers/api/invidious'
import { parseLocalListPlaylist, parseLocalListVideo } from '../../../renderer/helpers/api/local'
import { searchIndexedChannel } from '../../../renderer/helpers/channelIndex'
import { getInvidiousApiErrorMessage, showApiErrorToast, showInvidiousFallbackToast } from '../../../renderer/helpers/utils'
import { parseInRequestLanguage } from '../../../renderer/helpers/youtube-text'
import {
  CHANNEL_SEARCH_FILTERS,
  getInvidiousChannelSearchResultType,
  getLocalChannelSearchResultType,
} from '../../../renderer/views/Channel/channel-search'
import { showToast } from '../../actions/toasts.js'
import { locale, t } from '../../format/text.js'

/** @type {Record<string, string>} */
const SAVED_TYPES = { videos: 'videos', shorts: 'shorts', live: 'live', [UNLISTED_VIDEOS]: 'unlisted' }

/** @param {any} item */
const resultId = item => item.videoId ?? item.playlistId

/**
 * YouTube's results with the saved ones it did not return.
 * @param {any[]} online
 * @param {any[]} saved newest first
 * @param {'relevance' | 'newest' | 'oldest'} sort
 * @param {boolean} hasMore whether YouTube has further pages, which saved results of the same rank wait for
 */
function combineResults(online, saved, sort, hasMore) {
  const onlineIds = new Set(online.map(resultId))
  const extra = saved.filter(doc => !onlineIds.has(resultId(doc.item)))
  if (sort === 'relevance') return hasMore ? online : online.concat(extra.map(doc => doc.item))
  const savedById = new Map(saved.map(doc => [resultId(doc.item), doc]))
  const results = [
    // The saved copy only places YouTube's result, which can be newer.
    ...online.map(item => {
      const doc = savedById.get(resultId(item))
      return { tab: null, rank: null, ...doc, published: channelIndexItemPublished(item) ?? doc?.published ?? null, item }
    }),
    ...extra,
  ].sort(compareChannelIndexSearchResults).map(doc => doc.item)
  return sort === 'oldest' ? results.reverse() : results
}

/**
 * @param {{
 *   channel: import('./tabs.js').Channel,
 *   source: () => 'local' | 'invidious' | 'saved',
 *   readIndex: () => Promise<any>,
 *   hidesMembersOnly: () => boolean,
 * }} options
 */
export function createChannelSearch({ channel, source, readIndex, hidesMembersOnly }) {
  const query = ref('')
  const sort = ref(/** @type {'relevance' | 'newest' | 'oldest'} */ ('relevance'))
  const filter = ref(CHANNEL_SEARCH_FILTERS.ALL)
  const online = shallowRef(/** @type {any[]} */ ([]))
  const saved = shallowRef(/** @type {any[]} */ ([]))
  const continuation = shallowRef(/** @type {any} */ (null))
  const status = shallowReactive({ loading: false, failed: false, unavailable: false })
  let request = 0
  let api = /** @type {'local' | 'invidious'} */ ('local')

  const results = computed(() => combineResults(online.value, saved.value, sort.value, continuation.value !== null || status.loading))
  const shown = computed(() => filter.value === CHANNEL_SEARCH_FILTERS.ALL
    ? results.value
    : results.value.filter(result => result.channelSearchResultType === filter.value))

  const hidesPlaylists = () => store.getters.getHideChannelPlaylists

  /** @param {boolean} more */
  async function searchLocal(more) {
    const instance = await channel.instance()
    if (!more && !instance.has_search) return null
    const result = more ? await continuation.value.getContinuation() : await instance.search(query.value)
    const contents = more ? result.contents.contents : result.current_tab.content.contents
    const items = parseInRequestLanguage(result, () => contents.filter((/** @type {any} */ node) => node.type === 'ItemSection')
      .flatMap((/** @type {any} */ section) => section.contents)
      .filter((/** @type {any} */ item) => item.type === 'Video' || (!hidesPlaylists() && item.type === 'Playlist'))
      .map((/** @type {any} */ item) => ({
        .../** @type {any} */ (item.type === 'Video' ? parseLocalListVideo(item) : parseLocalListPlaylist(item, channel.id, channel.name)),
        channelSearchResultType: getLocalChannelSearchResultType(item),
      })))
    return { items, continuation: result.has_continuation ? result : null }
  }

  /** @param {boolean} more */
  async function searchInvidious(more) {
    const page = more ? continuation.value.page : 1
    const { getters } = store
    const signal = more ? undefined : invidiousFallbackSignal({ backend: getters.getBackendPreference, fallback: getters.getBackendFallback })
    const response = /** @type {any[]} */ (await searchInvidiousChannel(channel.id, query.value, page, signal))
    return {
      items: response.map(item => ({ ...item, channelSearchResultType: getInvidiousChannelSearchResultType(item) }))
        .filter(item => !hidesPlaylists() || item.type !== 'playlist'),
      // The last page is the first empty one. Yattee servers return the first for every number.
      continuation: response.length > 0 && getters.getBackendPreference !== 'yattee' ? { page: page + 1 } : null,
    }
  }

  /** @param {boolean} more @param {'local' | 'invidious'} from @param {boolean} [isFallback] */
  async function load(more, from, isFallback = false) {
    const current = request
    const { getters } = store
    try {
      const page = from === 'local' ? await searchLocal(more) : await searchInvidious(more)
      if (current !== request) return
      if (page === null) {
        showToast({ message: t('Channel.This channel does not allow searching'), time: 5000, icon: ['fas', 'magnifying-glass'] })
        // After a failed search on a server, trying again can still work.
        if (isFallback) status.failed = true
        else status.unavailable = true
        return
      }
      api = from
      online.value = more ? online.value.concat(page.items) : page.items
      continuation.value = page.continuation
    } catch (error) {
      if (current !== request) return
      console.error(error)
      showApiErrorToast(from === 'local' ? t('Local API Error (Click to copy)') : getInvidiousApiErrorMessage(getters.getBackendPreference), error)
      // Only the first page falls back, as another backend can only start over.
      if (more) throw error
      if (!isFallback && getters.getBackendFallback) {
        if (from === 'local' && getters.getBackendPreference === 'local') {
          showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
          return await load(false, 'invidious', true)
        }
        if (from === 'invidious' && process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(getters.getBackendPreference)) {
          showInvidiousFallbackToast(getters.getBackendPreference)
          return await load(false, 'local', true)
        }
      }
      status.failed = true
    }
  }

  /** @param {string} text */
  async function start(text) {
    const current = ++request
    query.value = text
    online.value = []
    saved.value = []
    continuation.value = null
    filter.value = CHANNEL_SEARCH_FILTERS.ALL
    Object.assign(status, { loading: text !== '', failed: false, unavailable: false })
    if (text === '') return
    const savedSearch = readIndex().then(indexed => {
      if (current !== request) return
      const tabs = ['videos', 'shorts', 'live', ...(hidesPlaylists() ? [] : ['playlists', 'releases', 'podcasts', 'courses', 'shows'])]
      saved.value = indexed === null
        ? []
        : searchIndexedChannel(indexed, text, locale(), tabs)
            .filter((/** @type {any} */ doc) => !(hidesMembersOnly() && doc.item.isMembersOnly))
            .map((/** @type {any} */ doc) => ({ ...doc, item: { ...doc.item, channelSearchResultType: SAVED_TYPES[doc.tab] ?? CHANNEL_SEARCH_FILTERS.PLAYLISTS } }))
    }).catch(error => console.error(error))
    const from = source()
    await (from === 'saved' ? savedSearch : load(false, from))
    if (current === request) status.loading = false
  }

  onScopeDispose(() => { request++ })

  /** @param {string[]} tabs the channel's */
  function filters(tabs) {
    const { getters } = store
    return [
      { value: CHANNEL_SEARCH_FILTERS.ALL, label: t('Channel.All Results') },
      ...(tabs.includes('videos') ? [{ value: CHANNEL_SEARCH_FILTERS.VIDEOS, label: t('Global.Videos') }] : []),
      ...(tabs.includes('shorts') && !getters.getHideChannelShorts ? [{ value: CHANNEL_SEARCH_FILTERS.SHORTS, label: t('Global.Shorts') }] : []),
      ...(tabs.includes('live') ? [{ value: CHANNEL_SEARCH_FILTERS.LIVE, label: t('Global.Live') }] : []),
      ...(tabs.includes('playlists') && !hidesPlaylists() ? [{ value: CHANNEL_SEARCH_FILTERS.PLAYLISTS, label: t('Channel.Playlists.Playlists') }] : []),
      ...(results.value.some(result => result.channelSearchResultType === CHANNEL_SEARCH_FILTERS.UNLISTED) ? [{ value: CHANNEL_SEARCH_FILTERS.UNLISTED, label: t('Video.Unlisted') }] : []),
    ]
  }

  return { query, sort, filter, shown, results, continuation, status, start, filters, more: () => load(true, api) }
}
