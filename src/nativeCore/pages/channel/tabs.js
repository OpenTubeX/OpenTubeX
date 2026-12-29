// @ts-check
// The lists of a channel's tabs, page by page, from the local API and from
// Invidious servers. Pages of one are continued only by the same one.
import store from '../../../renderer/store/index'
import { invidiousFallbackSignal } from '../../../renderer/helpers/api/fallback'
import {
  getInvidiousChannelCourses,
  getInvidiousChannelLive,
  getInvidiousChannelPlaylists,
  getInvidiousChannelPodcasts,
  getInvidiousChannelReleases,
  getInvidiousChannelShorts,
  getInvidiousChannelShows,
  getInvidiousChannelVideos,
  invidiousGetCommunityPosts,
} from '../../../renderer/helpers/api/invidious'
import {
  getLocalArtistTopicChannelReleases,
  getLocalArtistTopicChannelReleasesContinuation,
  getLocalPlaylist,
  getLocalPlaylistContinuation,
  isLocalPlaylistAlertError,
  parseLocalChannelShorts,
  parseLocalChannelVideos,
  parseLocalCommunityPosts,
  parseLocalListPlaylists,
  parseLocalPlaylistVideos,
} from '../../../renderer/helpers/api/local'
import { getChannelPlaylistSortFilters, selectCreatedChannelPlaylists, sortChannelPlaylists } from '../../../renderer/helpers/api/local-channel-playlists'
import { getChannelPlaylistId } from '../../../renderer/helpers/utils'
import { parseInRequestLanguage } from '../../../renderer/helpers/youtube-text'

export const CHANNEL_TABS = /** @type {const} */ (['home', 'videos', 'shorts', 'live', 'releases', 'shows', 'podcasts', 'courses', 'playlists', 'community', 'about'])
/** The tabs with a list, which the channel index also keeps. */
export const LIST_TABS = /** @type {const} */ (['videos', 'shorts', 'live', 'releases', 'shows', 'podcasts', 'courses', 'playlists', 'community'])

/**
 * @typedef {typeof LIST_TABS[number]} ListTab
 * @typedef {{ items: any[], continuation: any, sortable?: boolean }} TabPage
 * @typedef {object} Channel
 * @property {string} id
 * @property {string} name
 * @property {boolean} isTopic an artist's channel that YouTube generated, whose uploads are a playlist
 * @property {boolean} mixed whether its tabs can list videos of other channels
 * @property {() => Promise<any>} instance the channel of the local API
 */

/** The place of each sort order among YouTube's filters. */
const VIDEO_SORTS = ['newest', 'popular', 'oldest']
const PLAYLIST_SORTS = ['newest', 'last']

/** @param {any} list @param {any[]} items @returns {TabPage} */
const pageOf = (list, items) => ({ items, continuation: list.has_continuation ? list : null })

/** @param {any} list @param {Channel} channel @returns {TabPage} */
const playlistsPage = (list, { id, name }) => pageOf(list, parseLocalListPlaylists(list.playlists, id, name))

/** YouTube can answer with pages that only have a continuation. @param {any} list @param {'videos' | 'posts'} key */
async function skipEmptyPages(list, key) {
  let page = list
  while (page[key].length === 0 && page.has_continuation) page = await page.getContinuation()
  return page
}

/** Shorts name the channel, so that its Shorts player goes on with the list. @param {any[]} shorts @param {string} channelId */
export function withShortsSource(shorts, channelId) {
  for (const short of shorts) {
    short.shortSource = 'channel'
    short.shortChannelId = channelId
  }
  return shorts
}

/** @param {any} list @param {Channel} channel @returns {TabPage} */
const videosPage = (list, { id, name }) => pageOf(list, parseInRequestLanguage(list, () => parseLocalChannelVideos(list.videos, id, name)))

/** @param {any} list @param {Channel} channel @returns {TabPage} */
const shortsPage = (list, { id, name, mixed }) => pageOf(list, withShortsSource(
  parseInRequestLanguage(list, () => mixed ? parseLocalChannelShorts(list.videos) : parseLocalChannelShorts(list.videos, id, name)), id))

/** @param {any} list @param {string} sort */
async function sorted(list, sort) {
  const sortable = list.filters.length > 1
  return { list: sortable && sort !== 'newest' ? await list.applyFilter(list.filters[VIDEO_SORTS.indexOf(sort)]) : list, sortable }
}

/** @type {Record<ListTab, { first: (channel: Channel, sort: string) => Promise<TabPage>, more: (channel: Channel, continuation: any) => Promise<TabPage> }>} */
export const localTabs = {
  videos: {
    async first(channel, sort) {
      if (channel.isTopic) {
        // Topic channels have no Videos tab, but YouTube keeps their uploads playlists.
        try {
          const playlist = /** @type {any} */ (await getLocalPlaylist(getChannelPlaylistId(channel.id, 'videos', /** @type {any} */ (sort))))
          return pageOf(playlist, parseInRequestLanguage(playlist, () => parseLocalPlaylistVideos(playlist.items, channel.id)))
        } catch (error) {
          if (isLocalPlaylistAlertError(error)) return { items: [], continuation: null }
          throw error
        }
      }
      const { list, sortable } = await sorted(await (await channel.instance()).getVideos(), sort)
      return { ...videosPage(list, channel), sortable }
    },
    async more(channel, continuation) {
      if (!channel.isTopic) return videosPage(await continuation.getContinuation(), channel)
      const playlist = /** @type {any} */ (await getLocalPlaylistContinuation(continuation))
      return playlist
        ? pageOf(playlist, parseInRequestLanguage(playlist, () => parseLocalPlaylistVideos(playlist.items, channel.id)))
        : { items: [], continuation: null }
    },
  },
  shorts: {
    async first(channel, sort) {
      const { list, sortable } = await sorted(await (await channel.instance()).getShorts(), sort)
      return { ...shortsPage(list, channel), sortable }
    },
    more: async (channel, continuation) => shortsPage(await continuation.getContinuation(), channel),
  },
  live: {
    async first(channel, sort) {
      const { list, sortable } = await sorted(await (await channel.instance()).getLiveStreams(), sort)
      return { ...videosPage(await skipEmptyPages(list, 'videos'), channel), sortable }
    },
    more: async (channel, continuation) => videosPage(await continuation.getContinuation(), channel),
  },
  releases: {
    async first(channel) {
      const instance = await channel.instance()
      if (!channel.isTopic) return playlistsPage(await instance.getReleases(), channel)
      const { releases, continuationData } = await getLocalArtistTopicChannelReleases(instance)
      return { items: releases, continuation: continuationData }
    },
    async more(channel, continuation) {
      if (!channel.isTopic) return playlistsPage(await continuation.getContinuation(), channel)
      const { releases, continuationData } = await getLocalArtistTopicChannelReleasesContinuation(await channel.instance(), continuation)
      return { items: releases, continuation: continuationData }
    },
  },
  shows: playlistTab('getShows'),
  podcasts: playlistTab('getPodcasts'),
  courses: playlistTab('getCourses'),
  playlists: {
    async first(channel, sort) {
      // Only the channel's own playlists, without the categories of other ones.
      const tab = /** @type {any} */ (await selectCreatedChannelPlaylists(await (await channel.instance()).getPlaylists()))
      const filters = getChannelPlaylistSortFilters(tab)
      const sortable = filters.length > 1 && tab.playlists.length > 1
      const list = sortable && sort !== 'newest' ? await sortChannelPlaylists(tab, filters[PLAYLIST_SORTS.indexOf(sort)]) : tab
      return { ...playlistsPage(list, channel), sortable }
    },
    more: async (channel, continuation) => playlistsPage(await continuation.getContinuation(), channel),
  },
  community: {
    first: async channel => postsPage(await skipEmptyPages(await (await channel.instance()).getCommunity(), 'posts'), channel),
    more: async (channel, continuation) => postsPage(await skipEmptyPages(await continuation.getContinuation(), 'posts'), channel),
  },
}

/** @param {any} list @param {Channel} channel @returns {Promise<TabPage>} */
async function postsPage(list, channel) {
  const instance = await channel.instance()
  return pageOf(list, parseInRequestLanguage(list, () => parseLocalCommunityPosts(list, instance)))
}

/** @param {'getShows' | 'getPodcasts' | 'getCourses'} method */
function playlistTab(method) {
  return {
    first: async (/** @type {Channel} */ channel) => playlistsPage(await (await channel.instance())[method](), channel),
    more: async (/** @type {Channel} */ channel, /** @type {any} */ continuation) => playlistsPage(await continuation.getContinuation(), channel),
  }
}

/** Only the first page falls back to the local API when the server fails. */
const fallbackSignal = () => invidiousFallbackSignal({ backend: store.getters.getBackendPreference, fallback: store.getters.getBackendFallback })

/**
 * @param {ListTab} tab
 * @param {Channel} channel
 * @param {string} sort
 * @param {any} continuation null for the first page
 * @returns {Promise<TabPage>}
 */
export async function loadInvidiousTab(tab, { id }, sort, continuation) {
  const more = continuation ?? undefined
  const signal = continuation == null ? fallbackSignal() : undefined
  /** @type {any} */
  let response
  switch (tab) {
    case 'videos': response = await getInvidiousChannelVideos(id, sort, more, { signal }); break
    case 'shorts': response = await getInvidiousChannelShorts(id, sort, more, signal); break
    case 'live': response = await getInvidiousChannelLive(id, sort, more, signal); break
    case 'releases': response = await getInvidiousChannelReleases(id, more, signal); break
    case 'shows': response = await getInvidiousChannelShows(id, more, signal); break
    case 'podcasts': response = await getInvidiousChannelPodcasts(id, more, signal); break
    case 'courses': response = await getInvidiousChannelCourses(id, more, signal); break
    case 'playlists': response = await getInvidiousChannelPlaylists(id, sort, more, signal); break
    default: response = await invidiousGetCommunityPosts(id, more, signal)
  }
  const items = response.videos ?? response.playlists ?? response.posts ?? []
  return { items: tab === 'shorts' ? withShortsSource(items, id) : items, continuation: response.continuation || null }
}
