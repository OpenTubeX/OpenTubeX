import { watch } from 'vue'

import { usesInvidiousApi } from '../../apiBackends'
import { CHANNEL_INDEX_VIDEO_TABS, channelIndexItemId, hasCompleteChannelIndexVideos } from '../../channelIndex'
import {
  createIndexedTabWriter,
  getIndexedChannels,
  loadIndexedChannel,
  saveIndexedChannel,
  saveIndexedPlaylist,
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
import { selectCreatedChannelPlaylists } from './api/local-channel-playlists'
import { parseInRequestLanguage } from './youtube-text'
import { isPageGestureActive } from './pageGestures'

/**
 * Indexes the subscribed channels in the background when the user turns it
 * on, see src/channelIndex.js: every page of each channel's video tabs, so
 * that searches find the videos of all channels soon, then its other tabs and
 * the videos of its playlists, and after that the new items and changed
 * playlists about once a day. Requests go out one at a time with pauses, and
 * only from one window.
 */

const LOCK_NAME = 'opentubex-channel-index-crawler'
// Pauses between requests, and between channels
const REQUEST_PAUSE_MS = 3000
const CHANNEL_PAUSE_MS = 10_000
// The first run waits for the startup's own requests
const START_DELAY_MS = 60_000
// How long a request may take, such as on a connection that died without an
// error after the network changed
const REQUEST_TIMEOUT_MS = 60_000
// How many items of a tab load before its first save, so a stopped walk
// keeps them. Later saves wait for as many items as were saved before,
// since each save reads what the tab already holds.
const SAVE_EVERY_ITEMS = 300
// The longest time between saves, well within the hour after which the
// datastore forgets the parts of an unfinished save, see `ChannelIndex.saveTab`
const SAVE_EVERY_MS = 15 * 60 * 1000
// Pages in a row without new items, as from a continuation that repeats
const MAX_STALE_PAGES = 3
const RECRAWL_INTERVAL_MS = 24 * 60 * 60 * 1000
const FAILED_RETRY_MS = 6 * 60 * 60 * 1000
const MAX_IDLE_MS = 60 * 60 * 1000
const PLAYLIST_REFRESH_MS = 30 * 24 * 60 * 60 * 1000
const CHANNEL_ID = /^UC[\w-]{22}$/
const TABS = ['videos', 'shorts', 'live', 'playlists', 'community']

class Stopped extends Error {}

/**
 * The subscribed channels the indexer saves
 * @param {{ id: string }[]} subscriptions
 * @returns {string[]}
 */
export function indexedSubscriptionIds(subscriptions) {
  return [...new Set(subscriptions.map(channel => channel.id))].filter(channelId => CHANNEL_ID.test(channelId))
}

/**
 * The requests for one channel. One that takes longer than
 * `REQUEST_TIMEOUT_MS` fails and cancels the others, so the indexer moves on
 * to the next channel instead of waiting forever.
 * @param {AbortSignal} stopped
 */
function channelRequests(stopped) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (stopped.aborted) abort()
  else stopped.addEventListener('abort', abort, { once: true })
  return {
    signal: controller.signal,
    /**
     * @template T
     * @param {() => Promise<T>} request
     * @returns {Promise<T>}
     */
    async run(request) {
      let timer
      const timeout = new Promise((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`No response within ${REQUEST_TIMEOUT_MS / 1000} seconds`))
          controller.abort()
        }, REQUEST_TIMEOUT_MS)
      })
      try {
        return await Promise.race([request(), timeout])
      } finally {
        clearTimeout(timer)
      }
    },
    close() {
      stopped.removeEventListener('abort', abort)
    },
  }
}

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
 * @typedef {object} CrawlState the parts of a channel's saved details that tell when to index it
 * @property {number} [crawledAt]
 * @property {boolean} [crawlFailed]
 * @property {boolean} [crawledVideosOnly] missing for channels that older versions indexed
 * @property {string[]} [tabs]
 * @property {Record<string, number | null>} [complete]
 */

/**
 * When a channel is due, and whether for its video tabs only: until those are
 * saved, a channel is indexed without its other tabs and playlists.
 * @param {CrawlState | undefined} state
 */
function nextCrawl(state) {
  if (typeof state?.crawledAt !== 'number') return { due: 0, videosOnly: !hasCompleteChannelIndexVideos(state) }
  if (state.crawlFailed) {
    return { due: state.crawledAt + FAILED_RETRY_MS, videosOnly: state.crawledVideosOnly ?? !hasCompleteChannelIndexVideos(state) }
  }
  return { due: state.crawledVideosOnly ? 0 : state.crawledAt + RECRAWL_INTERVAL_MS, videosOnly: false }
}

/**
 * The channel that is due next: one whose videos aren't saved yet, then the
 * one that has been due the longest, such as one never indexed in full.
 * @param {string[]} channelIds
 * @param {Map<string, CrawlState>} states
 * @param {number} now
 * @returns {{ channelId: string | null, videosOnly: boolean, waitMs: number }}
 */
export function nextChannelToIndex(channelIds, states, now) {
  let next = { channelId: null, videosOnly: false, due: now + MAX_IDLE_MS }
  for (const channelId of channelIds) {
    const { due, videosOnly } = nextCrawl(states.get(channelId))
    const videosFirst = videosOnly && due <= now
    if (videosFirst === next.videosOnly ? due < next.due : videosFirst) next = { channelId, videosOnly: videosFirst, due }
  }
  return next.due <= now
    ? { channelId: next.channelId, videosOnly: next.videosOnly, waitMs: 0 }
    : { channelId: null, videosOnly: false, waitMs: next.due - now }
}

/**
 * Walks a tab from its newest page and saves its items as they load, see
 * `SAVE_EVERY_ITEMS`, so a walk that stops keeps what it loaded. A tab that
 * was complete before stops at the first page without new items, and any tab
 * after pages that only repeat items. A tab that was complete saves only once
 * it reaches saved items, since a part above them would leave a gap that
 * marks the tab incomplete.
 * @param {object} options
 * @param {() => Promise<{ items: Record<string, any>[], next: (() => Promise<any>) | null }>} options.first
 * @param {Set<string>} options.known the tab's saved item IDs
 * @param {boolean} options.wasComplete
 * @param {() => Promise<void>} options.wait
 * @param {(items: Record<string, any>[], complete: boolean) => Promise<void>} options.save
 *   saves the items loaded since the last save, see `createIndexedTabWriter`
 * @param {<T>(request: () => Promise<T>) => Promise<T>} [options.request] runs each later page's request
 * @returns {Promise<{ items: Record<string, any>[], complete: boolean }>}
 */
export async function walkChannelIndexTab({ first, known, wasComplete, wait, save, request = load => load() }) {
  const items = []
  const seen = new Set()
  let unsaved = []
  let savedCount = 0
  let savedAt = Date.now()
  let stalePages = 0
  let page = await first()
  for (;;) {
    let added = 0
    for (const item of page.items) {
      // Items without an ID can't be saved
      const id = channelIndexItemId(item)
      if (id === null || seen.has(id)) continue
      seen.add(id)
      added++
      items.push(item)
      unsaved.push(item)
    }
    stalePages = added === 0 ? stalePages + 1 : 0
    const complete = !page.next
    const done = complete || stalePages >= MAX_STALE_PAGES ||
      (wasComplete && page.items.every(item => known.has(channelIndexItemId(item))))
    if (done || (!wasComplete && (unsaved.length >= Math.max(SAVE_EVERY_ITEMS, savedCount) ||
      (unsaved.length > 0 && Date.now() - savedAt >= SAVE_EVERY_MS)))) {
      await save(unsaved, complete)
      savedCount += unsaved.length
      savedAt = Date.now()
      unsaved = []
    }
    if (done) return { items, complete }
    await wait()
    try {
      page = await request(page.next)
    } catch (error) {
      // Keeps the items since the last save. After the indexer stopped, `save` drops them.
      if (unsaved.length > 0) await save(unsaved, false).catch(() => {})
      throw error
    }
  }
}

/**
 * Requests of the local API for each tab, see `walkChannelIndexTab`. The
 * signal cancels the requests of a channel and its playlists.
 */
function localApi() {
  return {
    /**
     * @param {string} channelId
     * @param {AbortSignal} signal
     */
    async channel(channelId, signal) {
      const channel = await getLocalChannel(channelId, signal)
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
          // Only the channel's own playlists, as on its page
          playlists: async () => page(
            await selectCreatedChannelPlaylists(await channel.getPlaylists()),
            result => parseLocalListPlaylists(result.playlists, channelId, name)
          ),
          community: async () => page(await channel.getCommunity(), result => parseLocalCommunityPosts(result, channel)),
        },
      }
    },
    /**
     * @param {string} playlistId
     * @param {() => Promise<void>} wait
     * @param {ReturnType<typeof channelRequests>} requests
     */
    async playlist(playlistId, wait, { signal, run }) {
      let result = await run(() => getLocalPlaylist(playlistId, signal))
      const videos = parseInRequestLanguage(result, () => parseIndexedPlaylistPage(result.items))
      while (result?.has_continuation) {
        await wait()
        const previous = result
        result = await run(() => getLocalPlaylistContinuation(previous))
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
    /**
     * @param {string} channelId
     * @param {AbortSignal} signal
     */
    async channel(channelId, signal) {
      const info = await invidiousGetChannelInfo(channelId, signal)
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
          videos: page(continuation => getInvidiousChannelVideos(channelId, 'newest', continuation, { signal, enrichPublicationDates: false }), 'videos'),
          shorts: page(continuation => getInvidiousChannelShorts(channelId, 'newest', continuation, signal), 'videos'),
          live: page(continuation => getInvidiousChannelLive(channelId, 'newest', continuation, signal), 'videos'),
          playlists: page(continuation => getInvidiousChannelPlaylists(channelId, 'newest', continuation, signal), 'playlists'),
          community: page(continuation => invidiousGetCommunityPosts(channelId, continuation, signal), 'posts'),
        },
      }
    },
    /**
     * @param {string} playlistId
     * @param {() => Promise<void>} wait
     * @param {ReturnType<typeof channelRequests>} requests
     */
    async playlist(playlistId, wait, { signal, run }) {
      const videos = new Map()
      for (let pageNumber = 1; ; pageNumber++) {
        if (pageNumber > 1) await wait()
        const result = await run(() => invidiousGetPlaylistInfo(playlistId, pageNumber, signal))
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
 * @param {boolean} videosOnly whether to index only its video tabs
 */
async function indexChannel(channelId, api, wait, signal, videosOnly) {
  // Responses that arrive after the indexer stopped are dropped
  const checkStopped = () => {
    if (signal.aborted) throw new Stopped()
  }
  const requests = channelRequests(signal)
  try {
    const indexed = await loadIndexedChannel(channelId)
    const channel = await requests.run(() => api.channel(channelId, requests.signal))
    checkStopped()
    await saveIndexedChannel({ channelId, ...channel.details })

    let playlists = []
    for (const tab of videosOnly ? CHANNEL_INDEX_VIDEO_TABS : TABS) {
      if (!channel.details.tabs.includes(tab)) continue
      await wait()
      const known = new Set((indexed?.tabs[tab] ?? []).map(doc => doc.itemId))
      const saveTab = createIndexedTabWriter(channelId, tab)
      const { items } = await walkChannelIndexTab({
        first: () => requests.run(channel.tabs[tab]),
        known,
        // Every playlist, since adding videos to one doesn't move it up the tab
        wasComplete: tab !== 'playlists' && !!indexed?.channel?.complete?.[tab],
        wait,
        save: async (part, complete) => {
          checkStopped()
          // A failed write retries the channel sooner, see `nextChannelToIndex`
          if (!await saveTab(part, complete)) throw new Error(`Unable to save the ${tab} tab`)
        },
        request: requests.run,
      })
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
      const videos = await api.playlist(playlist.playlistId, wait, requests)
      checkStopped()
      if (!await saveIndexedPlaylist(playlist.playlistId, channelId, videos, true, listedCount)) throw new Error('Unable to save a playlist')
    }
  } finally {
    requests.close()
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
      /** @type {Map<string, CrawlState>} */
      let states = new Map()
      const read = new Set()
      const stopWatchingClears = onChannelIndexCleared(() => {
        states = new Map()
        read.clear()
      })
      try {
        while (!signal.aborted) {
          const channelIds = indexedSubscriptionIds(store.getters.getAllRootSubscriptions)
          const unread = channelIds.filter(channelId => !read.has(channelId))
          if (unread.length > 0) {
            for (const doc of await getIndexedChannels(unread)) states.set(doc.channelId, doc)
            for (const channelId of unread) read.add(channelId)
          }
          const { channelId, videosOnly, waitMs } = nextChannelToIndex(channelIds, states, Date.now())
          if (channelId === null) {
            await pause(waitMs, signal)
            // Read them again, such as after another indexer changed them
            states = new Map()
            read.clear()
            continue
          }
          const backend = store.getters.getBackendPreference
          const api = process.env.SUPPORTS_LOCAL_API && !usesInvidiousApi(backend) ? localApi() : invidiousApi()
          // Until it finishes, the channel counts as failed, so that after the
          // app closed during it, the others go first instead of it starting over
          await setIndexedChannelCrawled(channelId, true, videosOnly)
          states.set(channelId, { ...states.get(channelId), crawledAt: Date.now(), crawlFailed: true, crawledVideosOnly: videosOnly })
          let failed = false
          try {
            await indexChannel(channelId, api, () => pause(REQUEST_PAUSE_MS, signal), signal, videosOnly)
          } catch (error) {
            if (error instanceof Stopped || signal.aborted) throw new Stopped()
            console.warn(`Unable to index channel ${channelId}`, error)
            failed = true
          }
          if (signal.aborted) throw new Stopped()
          await setIndexedChannelCrawled(channelId, failed, videosOnly)
          states.set(channelId, { ...states.get(channelId), crawledAt: Date.now(), crawlFailed: failed, crawledVideosOnly: videosOnly })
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
