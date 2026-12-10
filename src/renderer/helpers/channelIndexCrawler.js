import { watch } from 'vue'

import { usesInvidiousApi } from '../../apiBackends'
import { channelIndexItemId } from '../../channelIndex'
import {
  getIndexedChannels,
  loadIndexedChannel,
  saveIndexedChannel,
  saveIndexedPlaylist,
  saveIndexedTab,
  onChannelIndexCleared,
  setIndexedChannelCrawled,
} from './channelIndex'
import {
  getInvidiousChannelLive,
  getInvidiousChannelPlaylists,
  getInvidiousChannelShorts,
  getInvidiousChannelVideos,
  invidiousGetChannelInfo,
  invidiousGetCommunityPosts,
  invidiousGetPlaylistInfo,
} from './api/invidious'
import { hasMoreInvidiousPlaylistPages } from './api/invidious-playlists'
import {
  getLocalChannel,
  getLocalPlaylist,
  getLocalPlaylistContinuation,
  parseIndexedChannelVideos,
  parseIndexedPlaylistPage,
  parseLocalChannelHeader,
  parseLocalChannelShorts,
  parseLocalCommunityPosts,
  parseLocalListPlaylists,
  parseLocalSubscriberCount,
} from './api/local'
import { parseInRequestLanguage } from './youtube-text'
import { isPageGestureActive } from './pageGestures'

/**
 * Indexes the subscribed channels in the background when the user turns it
 * on, see src/channelIndex.js: every page of each channel's tabs and the
 * videos of its playlists once, then the new items and changed playlists about
 * once a day. Requests go out one at a time with pauses, and only from one
 * window.
 */

const LOCK_NAME = 'opentubex-channel-index-crawler'
// Pauses between requests, and between channels
const REQUEST_PAUSE_MS = 3000
const CHANNEL_PAUSE_MS = 10_000
// The first run waits for the startup's own requests
const START_DELAY_MS = 60_000
const RECRAWL_INTERVAL_MS = 24 * 60 * 60 * 1000
const FAILED_RETRY_MS = 6 * 60 * 60 * 1000
const MAX_IDLE_MS = 60 * 60 * 1000
const PLAYLIST_REFRESH_MS = 30 * 24 * 60 * 60 * 1000
const CHANNEL_ID = /^UC[\w-]{22}$/
const TABS = ['videos', 'shorts', 'live', 'playlists', 'community']

class Stopped extends Error {}

/**
 * Resolves once no page gesture runs.
 * @param {AbortSignal} signal
 */
function untilGesturesEnd(signal) {
  return new Promise((resolve, reject) => {
    const stopWatching = watch(isPageGestureActive, check)
    signal.addEventListener('abort', check, { once: true })
    check()
    function check() {
      if (!signal.aborted && isPageGestureActive.value) return
      stopWatching()
      signal.removeEventListener('abort', check)
      if (signal.aborted) reject(new Stopped())
      else resolve()
    }
  })
}

/**
 * Waits `ms`, then while the app is offline or a page gesture runs.
 * @param {number} ms
 * @param {AbortSignal} signal
 */
async function pause(ms, signal) {
  await new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Stopped())
      return
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      if (signal.aborted) reject(new Stopped())
      else resolve()
    }
  })
  for (;;) {
    if (isPageGestureActive.value) {
      await untilGesturesEnd(signal)
      continue
    }
    if (navigator.onLine) return
    await new Promise((resolve, reject) => {
      const done = () => {
        window.removeEventListener('online', done)
        signal.removeEventListener('abort', done)
        if (signal.aborted) reject(new Stopped())
        else resolve()
      }
      window.addEventListener('online', done)
      signal.addEventListener('abort', done, { once: true })
    })
  }
}

/**
 * The channel that is due next: one never indexed, then the one indexed longest ago.
 * @param {string[]} channelIds
 * @param {Map<string, { crawledAt?: number, crawlFailed?: boolean }>} states
 * @param {number} now
 * @returns {{ channelId: string | null, waitMs: number }}
 */
export function nextChannelToIndex(channelIds, states, now) {
  let next = null
  let nextDue = Infinity
  for (const channelId of channelIds) {
    const state = states.get(channelId)
    const due = typeof state?.crawledAt === 'number'
      ? state.crawledAt + (state.crawlFailed ? FAILED_RETRY_MS : RECRAWL_INTERVAL_MS)
      : 0
    if (due < nextDue) {
      next = channelId
      nextDue = due
    }
  }
  if (next === null) return { channelId: null, waitMs: MAX_IDLE_MS }
  return nextDue <= now
    ? { channelId: next, waitMs: 0 }
    : { channelId: null, waitMs: Math.min(nextDue - now, MAX_IDLE_MS) }
}

/**
 * Walks a tab from its newest page. A tab that was complete before stops at
 * the first page without new items.
 * @param {object} options
 * @param {() => Promise<{ items: Record<string, any>[], next: (() => Promise<any>) | null }>} options.first
 * @param {Set<string>} options.known the tab's saved item IDs
 * @param {boolean} options.wasComplete
 * @param {() => Promise<void>} options.wait
 * @returns {Promise<{ items: Record<string, any>[], complete: boolean }>}
 */
export async function walkChannelIndexTab({ first, known, wasComplete, wait }) {
  let page = await first()
  const items = [...page.items]
  while (page.next) {
    if (wasComplete && page.items.every(item => known.has(channelIndexItemId(item)))) {
      return { items, complete: false }
    }
    await wait()
    page = await page.next()
    items.push(...page.items)
  }
  return { items, complete: true }
}

/** Requests of the local API for each tab, see `walkChannelIndexTab` */
function localApi() {
  return {
    async channel(channelId) {
      const channel = await getLocalChannel(channelId)
      if (channel.alert) throw new Error(channel.alert)
      const header = parseLocalChannelHeader(channel)
      const name = header.name ?? ''
      const subCount = header.subscriberText ? parseInRequestLanguage(channel, () => parseLocalSubscriberCount(header.subscriberText)) : NaN
      const tabs = [
        channel.has_about && 'about',
        channel.has_videos && 'videos',
        channel.has_shorts && 'shorts',
        channel.has_live_streams && 'live',
        channel.has_playlists && 'playlists',
        channel.has_community && 'community',
      ].filter(Boolean)
      const page = (result, parse) => ({
        items: parseInRequestLanguage(result, () => parse(result)),
        next: result.has_continuation ? async () => page(await result.getContinuation(), parse) : null,
      })
      const videos = result => parseIndexedChannelVideos(result.videos, channelId, name)
      return {
        details: {
          name,
          thumbnailUrl: header.thumbnailUrl?.startsWith('//') ? `https:${header.thumbnailUrl}` : header.thumbnailUrl,
          bannerUrl: header.bannerUrl ?? null,
          handle: header.handle ?? null,
          subCount: Number.isNaN(subCount) ? null : subCount,
          verified: header.authorVerified,
          verifiedArtist: header.authorVerifiedArtist,
          isFamilyFriendly: !!channel.metadata.is_family_safe,
          tabs,
        },
        tabs: {
          videos: async () => page(await channel.getVideos(), videos),
          shorts: async () => page(await channel.getShorts(), result => parseLocalChannelShorts(result.videos, channelId, name)),
          live: async () => page(await channel.getLiveStreams(), videos),
          playlists: async () => {
            let result = await channel.getPlaylists()
            // Only the channel's own playlists, as on its page
            if (result.content_type_filters.length > 1) {
              const created = result.current_tab.content.sub_menu.content_type_sub_menu_items.find(contentType => (
                new URL(`https://youtube.com/${contentType.endpoint.metadata.url}`).searchParams.get('view') === '1'
              ))
              if (created) result = await result.applyContentTypeFilter(created.title)
            }
            return page(result, result => parseLocalListPlaylists(result.playlists, channelId, name))
          },
          community: async () => page(await channel.getCommunity(), result => parseLocalCommunityPosts(result, channel)),
        },
      }
    },
    async playlist(playlistId, wait) {
      let result = await getLocalPlaylist(playlistId)
      const videos = parseInRequestLanguage(result, () => parseIndexedPlaylistPage(result.items))
      while (result?.has_continuation) {
        await wait()
        result = await getLocalPlaylistContinuation(result)
        if (result) videos.push(...parseInRequestLanguage(result, () => parseIndexedPlaylistPage(result.items)))
      }
      return videos
    },
  }
}

function invidiousApi() {
  const page = (load, list, continuation = null) => async () => {
    const result = await load(continuation)
    return {
      items: result[list],
      next: result.continuation ? page(load, list, result.continuation) : null,
    }
  }
  return {
    async channel(channelId) {
      const info = await invidiousGetChannelInfo(channelId)
      return {
        details: {
          name: info.author,
          thumbnailUrl: info.authorThumbnails?.at(-1)?.url ?? null,
          bannerUrl: info.authorBanners?.[0]?.url ?? null,
          subCount: info.subCount ?? null,
          verified: info.authorVerified === true,
          isFamilyFriendly: info.isFamilyFriendly !== false,
          tabs: ['about', ...info.tabs],
          about: {
            description: info.description ?? '',
            joined: info.joined ? info.joined * 1000 : 0,
            viewCount: info.totalViews ?? null,
          },
        },
        tabs: {
          videos: page(continuation => getInvidiousChannelVideos(channelId, 'newest', continuation, { enrichPublicationDates: false }), 'videos'),
          shorts: page(continuation => getInvidiousChannelShorts(channelId, 'newest', continuation), 'videos'),
          live: page(continuation => getInvidiousChannelLive(channelId, 'newest', continuation), 'videos'),
          playlists: page(continuation => getInvidiousChannelPlaylists(channelId, 'newest', continuation), 'playlists'),
          community: page(continuation => invidiousGetCommunityPosts(channelId, continuation), 'posts'),
        },
      }
    },
    async playlist(playlistId, wait) {
      const videos = new Map()
      for (let pageNumber = 1; ; pageNumber++) {
        if (pageNumber > 1) await wait()
        const result = await invidiousGetPlaylistInfo(playlistId, pageNumber)
        for (const video of result.videos) videos.set(video.videoId, video)
        // Pages without available videos still lead to later ones
        if (!hasMoreInvidiousPlaylistPages(result.videoCount, pageNumber, videos.size, result.pageVideoCount)) break
      }
      return [...videos.values()]
    },
  }
}

/**
 * Indexes one channel, see the top of this file.
 * @param {string} channelId
 * @param {object} api see `localApi`
 * @param {() => Promise<void>} wait
 * @param {AbortSignal} signal
 */
async function indexChannel(channelId, api, wait, signal) {
  // Responses that arrive after the indexer stopped are dropped
  const checkStopped = () => {
    if (signal.aborted) throw new Stopped()
  }
  const indexed = await loadIndexedChannel(channelId)
  const channel = await api.channel(channelId)
  checkStopped()
  await saveIndexedChannel({ channelId, ...channel.details })

  let playlists = []
  for (const tab of TABS) {
    if (!channel.details.tabs.includes(tab)) continue
    await wait()
    const known = new Set((indexed?.tabs[tab] ?? []).map(doc => doc.itemId))
    const { items, complete } = await walkChannelIndexTab({
      first: channel.tabs[tab],
      known,
      // Every playlist, since adding videos to one doesn't move it up the tab
      wasComplete: tab !== 'playlists' && !!indexed?.channel?.complete?.[tab],
      wait,
    })
    checkStopped()
    // A failed write retries the channel sooner, see `nextChannelToIndex`
    if (!await saveIndexedTab(channelId, tab, items, { order: 'newest', complete })) throw new Error(`Unable to save the ${tab} tab`)
    if (tab === 'playlists') playlists = items
  }

  // Playlists whose number of videos changed since their videos were saved,
  // and now and then the others, whose videos may have been replaced
  for (const playlist of playlists) {
    const counts = indexed?.playlistCounts.get(playlist.playlistId)
    const listedCount = Number.isFinite(playlist.videoCount) ? playlist.videoCount : null
    const current = counts?.complete && Date.now() - counts.savedAt < PLAYLIST_REFRESH_MS
    if (current && (listedCount === null || counts.listedCount === listedCount)) continue
    await wait()
    const videos = await api.playlist(playlist.playlistId, wait)
    checkStopped()
    if (!await saveIndexedPlaylist(playlist.playlistId, channelId, videos, true, listedCount)) throw new Error('Unable to save a playlist')
  }
}

/**
 * Runs the indexer while it and saving channel data are on, see the top of this file.
 * @param {import('vuex').Store} store
 * @returns {() => void} stops it
 */
export function startChannelIndexCrawler(store) {
  if (typeof navigator === 'undefined' || !navigator.locks) return () => {}
  /** @type {AbortController | null} */
  let controller = null

  async function run(signal) {
    await navigator.locks.request(LOCK_NAME, { signal }, async () => {
      await pause(START_DELAY_MS, signal)
      // When each channel was indexed. Only this indexer records that, so the
      // states stay current without reading every channel's again for each one.
      /** @type {Map<string, { crawledAt?: number, crawlFailed?: boolean }>} */
      let states = new Map()
      const read = new Set()
      const stopWatchingClears = onChannelIndexCleared(() => {
        states = new Map()
        read.clear()
      })
      try {
        while (!signal.aborted) {
          const channelIds = [...new Set(store.getters.getAllRootSubscriptions.map(channel => channel.id))]
            .filter(channelId => CHANNEL_ID.test(channelId))
          const unread = channelIds.filter(channelId => !read.has(channelId))
          if (unread.length > 0) {
            for (const doc of await getIndexedChannels(unread)) states.set(doc.channelId, doc)
            for (const channelId of unread) read.add(channelId)
          }
          const { channelId, waitMs } = nextChannelToIndex(channelIds, states, Date.now())
          if (channelId === null) {
            await pause(waitMs, signal)
            // Read them again, such as after another indexer changed them
            states = new Map()
            read.clear()
            continue
          }
          const backend = store.getters.getBackendPreference
          const api = process.env.SUPPORTS_LOCAL_API && !usesInvidiousApi(backend) ? localApi() : invidiousApi()
          let failed = false
          try {
            await indexChannel(channelId, api, () => pause(REQUEST_PAUSE_MS, signal), signal)
          } catch (error) {
            if (error instanceof Stopped) throw error
            console.warn(`Unable to index channel ${channelId}`, error)
            failed = true
          }
          if (signal.aborted) throw new Stopped()
          await setIndexedChannelCrawled(channelId, failed)
          states.set(channelId, { ...states.get(channelId), crawledAt: Date.now(), crawlFailed: failed })
          await pause(CHANNEL_PAUSE_MS, signal)
        }
      } finally {
        stopWatchingClears()
      }
    })
  }

  const stopWatching = watch(() => store.getters.getSaveChannelData === true && store.getters.getIndexSubscribedChannels === true, (enabled) => {
    controller?.abort()
    controller = null
    if (!enabled) return
    controller = new AbortController()
    run(controller.signal).catch((error) => {
      if (!(error instanceof Stopped) && error?.name !== 'AbortError') console.error(error)
    })
  }, { immediate: true })

  return () => {
    stopWatching()
    controller?.abort()
  }
}
