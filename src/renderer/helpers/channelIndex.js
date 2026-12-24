import { DBChannelIndexHandlers } from '../../datastores/handlers/index'
import {
  CHANNEL_INDEX_TABS,
  CHANNEL_INDEX_VIDEO_TABS,
  UNLISTED_VIDEOS,
  channelIndexItemId,
  channelIndexItemPublished,
  channelIndexItemTitle,
  channelIndexPlaylistSummary,
  compareChannelIndexItems,
  compareChannelIndexSearchResults,
  countChannelIndexPlaylist,
  findUnlistedVideos,
  hasCompleteChannelIndexVideos,
  isChannelIndexId,
  splitChannelIndexTabWrite,
} from '../../channelIndex'
import { createLocalSearch, defineSearchFields, filterBySearch, matchesLocalSearch } from './localSearch'

/**
 * Renderer access to the channel index, see `src/channelIndex.js`. Saving is
 * best effort: a failed write only leaves the index less complete.
 */

function logFailure(error) {
  console.error('Unable to update the channel index', error)
}

/**
 * @param {{ channelId: string } & Record<string, any>} details
 */
export function saveIndexedChannel(details) {
  if (!isChannelIndexId(details.channelId)) return Promise.resolve()
  return DBChannelIndexHandlers.saveChannel(details).catch(logFailure)
}

/**
 * Saves a list of a channel tab's items, in the order the tab shows them.
 * @param {string} channelId
 * @param {string} tab
 * @param {Record<string, any>[]} items
 * @param {object} options
 * @param {'newest' | 'oldest' | 'other'} options.order how the list is sorted
 * @param {boolean} options.complete whether the list holds every item of the tab
 * @param {boolean} [options.fromStart] false when the list continues the one saved before
 * @returns {Promise<boolean>} false when a write failed
 */
export async function saveIndexedTab(channelId, tab, items, { order, complete, fromStart = true }) {
  complete &&= order !== 'other'
  // An empty list only matters when it empties the tab
  if (!isChannelIndexId(channelId) || !CHANNEL_INDEX_TABS.includes(tab) || (items.length === 0 && !complete)) return true
  const newestFirst = order === 'oldest' ? items.toReversed() : items
  const anchor = order === 'newest' ? 'top' : order === 'oldest' && fromStart ? 'bottom' : null
  return saveTabWrites(channelId, tab, splitChannelIndexTabWrite(newestFirst, anchor, complete, newBatchId()))
}

function newBatchId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/**
 * @param {string} channelId
 * @param {string} tab
 * @param {ReturnType<typeof splitChannelIndexTabWrite>} writes
 * @returns {Promise<boolean>} false when a write failed
 */
async function saveTabWrites(channelId, tab, writes) {
  let latestUploadChanged = false
  let completeChanged = false
  try {
    for (const write of writes) {
      const result = await DBChannelIndexHandlers.saveTab({ channelId, tab, ...write })
      if (result?.latestUploadChanged === true) latestUploadChanged = true
      if (result?.completeChanged === true) completeChanged = true
    }
    return true
  } catch (error) {
    logFailure(error)
    return false
  } finally {
    // Including what parts saved before one failed
    if (latestUploadChanged) announceLastUploadChange(channelId)
    // The tab can complete the channel or leave it incomplete, see `hasCompleteChannelIndexVideos`
    if (completeChanged) announceIndexedChannel(channelId)
  }
}

/**
 * Saves a tab that loads page by page from its newest item, as the parts of
 * one save, so that the pages loaded so far stay saved when the rest never
 * comes. Only the last part, the one with `complete`, removes stored items
 * that no part saved.
 * @param {string} channelId
 * @param {string} tab
 * @returns {(items: Record<string, any>[], complete: boolean) => Promise<boolean>}
 *   saves the items after those of the parts before, false when the write failed
 */
export function createIndexedTabWriter(channelId, tab) {
  const batch = newBatchId()
  let part = 0
  /** @type {Record<string, any> | null} */
  let last = null
  return async (items, complete) => {
    if (!isChannelIndexId(channelId) || !CHANNEL_INDEX_TABS.includes(tab)) return true
    const ided = items.filter(item => channelIndexItemId(item) !== null)
    if (ided.length === 0 && !complete) return true
    // The last item of the part before places the new ones after it
    const list = last === null ? ided : [last, ...ided]
    const writes = splitChannelIndexTabWrite(list, 'top', complete, batch)
      .map((write, index) => ({ ...write, batch, part: part + index }))
    part += writes.length
    if (ided.length > 0) last = ided.at(-1)
    return saveTabWrites(channelId, tab, writes)
  }
}

// Feed entries keep whether each profile saw them, which lists elsewhere don't show
const FEED_STATE_FIELDS = ['isNewInSubscriptionFeed', 'arrivedNewInSubscriptionFeed', 'sharedNewInSubscriptionFeed', 'separateProfileFeedStates', 'subscriptionFeedScope']

/**
 * Saves the newest items of a subscribed channel that a feed refresh fetched,
 * without the collaborations of other channels.
 * @param {string} channelId
 * @param {'videos' | 'shorts' | 'live' | 'community'} tab
 * @param {Record<string, any>[]} entries newest first
 */
export function saveIndexedFeedEntries(channelId, tab, entries) {
  if (!Array.isArray(entries)) return Promise.resolve()
  const items = entries
    .filter(entry => entry?.isCollaboration !== true && (entry?.authorId == null || entry.authorId === channelId))
    .map(entry => {
      const item = { ...entry }
      for (const field of FEED_STATE_FIELDS) delete item[field]
      return item
    })
  return saveIndexedTab(channelId, tab, items, { order: 'newest', complete: false })
}

/**
 * @param {string} playlistId
 * @param {string | null} channelId
 * @param {Record<string, any>[]} videos every video from the first one
 * @param {boolean} complete
 * @param {number | null} [listedCount] the number of videos the playlist reports
 * @returns {Promise<boolean>} false when the write failed
 */
export function saveIndexedPlaylist(playlistId, channelId, videos, complete, listedCount = null) {
  if (!isChannelIndexId(playlistId)) return Promise.resolve(true)
  return DBChannelIndexHandlers.savePlaylist({
    playlistId,
    channelId: isChannelIndexId(channelId) ? channelId : null,
    videos,
    complete,
    listedCount: Number.isFinite(listedCount) ? listedCount : null,
  }).then(() => true, (error) => {
    logFailure(error)
    return false
  })
}

/**
 * @typedef {object} IndexedChannel
 * @property {Record<string, any> | null} channel the saved details
 * @property {Record<string, Record<string, any>[]>} tabs each tab's documents, newest first
 * @property {Record<string, any>[]} unlisted videos of the channel found only in its playlists
 * @property {Map<string, { complete: boolean, total: number, membersOnly: number }>} playlistCounts
 */

/**
 * Everything saved about a channel
 * @param {string} channelId
 * @returns {Promise<IndexedChannel | null>}
 */
export async function loadIndexedChannel(channelId) {
  if (!isChannelIndexId(channelId)) return null
  try {
    const { channel, items, playlists } = await DBChannelIndexHandlers.getChannel(channelId)
    const tabs = {}
    for (const doc of items) {
      (tabs[doc.tab] ??= []).push(doc)
    }
    // By rank within each tab, which dates of other tabs would interleave
    for (const docs of Object.values(tabs)) docs.sort(compareChannelIndexItems)
    const listed = new Set(CHANNEL_INDEX_VIDEO_TABS.flatMap(tab => tabs[tab]?.map(doc => doc.itemId) ?? []))
    return {
      channel,
      tabs,
      unlisted: hasCompleteChannelIndexVideos(channel) ? findUnlistedVideos(channelId, playlists, listed) : [],
      playlistCounts: new Map(playlists.map(playlist => [playlist.playlistId, countChannelIndexPlaylist(playlist)])),
    }
  } catch (error) {
    console.error(error)
    return null
  }
}

/**
 * The saved video counts of playlists, by playlist ID
 * @param {string[]} playlistIds
 */
export async function loadIndexedPlaylistCounts(playlistIds) {
  const ids = playlistIds.filter(isChannelIndexId)
  if (ids.length === 0) return new Map()
  try {
    return new Map((await DBChannelIndexHandlers.getPlaylistCounts(ids)).map(counts => [counts.playlistId, counts]))
  } catch (error) {
    console.error(error)
    return new Map()
  }
}

/**
 * Applies what the saved playlist contents tell about playlists: their real
 * number of videos, and whether every video is members-only and hidden.
 * @param {Record<string, any>[]} playlists
 * @param {Map<string, { complete: boolean, total: number, membersOnly: number }>} counts
 * @param {boolean} hideMembersOnly
 */
export function applyIndexedPlaylistCounts(playlists, counts, hideMembersOnly) {
  if (counts.size === 0) return playlists
  return playlists.flatMap(playlist => {
    const summary = channelIndexPlaylistSummary(counts.get(playlist.playlistId), hideMembersOnly)
    if (summary === null) return [playlist]
    if (summary.onlyMembersOnly && hideMembersOnly) return []
    return summary.videoCount === playlist.videoCount ? [playlist] : [{ ...playlist, videoCount: summary.videoCount }]
  })
}

// Titles match with typos. Descriptions and posts are long enough that nearly
// any term would match some word in them fuzzily, so they only match as typed.
const INDEXED_DOCUMENT_SEARCH_FIELDS = defineSearchFields(['title'], { exact: [doc => doc.item.description] })
const INDEXED_VIDEO_SEARCH_FIELDS = defineSearchFields(['title'])
const INDEXED_ITEM_SEARCH_FIELDS = defineSearchFields(['title'], {
  exact: [item => typeof item.title === 'string' ? null : channelIndexItemTitle(item)]
})

/**
 * The saved items of a channel that match a search, newest first.
 * @param {IndexedChannel} indexed
 * @param {string} query
 * @param {string} locale
 * @param {string[]} tabs the tabs to search
 * @returns {Record<string, any>[]} documents, unlisted videos with the `unlisted` tab
 */
export function searchIndexedChannel(indexed, query, locale, tabs) {
  const search = createLocalSearch(query, { locale })
  if (search === null) return []
  const seen = new Set()
  const results = []
  for (const tab of tabs) {
    for (const doc of indexed.tabs[tab] ?? []) {
      if (seen.has(doc.itemId) || !matchesLocalSearch(search, doc, INDEXED_DOCUMENT_SEARCH_FIELDS)) continue
      seen.add(doc.itemId)
      results.push(doc)
    }
  }
  for (const video of indexed.unlisted) {
    if (seen.has(video.videoId) || !matchesLocalSearch(search, video, INDEXED_VIDEO_SEARCH_FIELDS)) continue
    seen.add(video.videoId)
    results.push({ tab: UNLISTED_VIDEOS, itemId: video.videoId, title: video.title ?? '', published: channelIndexItemPublished(video), rank: null, item: video })
  }
  return results.toSorted(compareChannelIndexSearchResults)
}

/**
 * Filters items, such as posts, by their text.
 * @template {Record<string, any>} T
 * @param {T[]} items
 * @param {string} query
 * @param {string} locale
 * @returns {T[]}
 */
export function filterByIndexSearch(items, query, locale) {
  return filterBySearch(items, query, INDEXED_ITEM_SEARCH_FIELDS, { locale })
}

/**
 * The saved videos of channels, for searching across subscriptions
 * @param {string[]} channelIds
 * @returns {Promise<{ channelId: string, videoId: string, title: string, author: string | null, isShort: boolean, published: number | null, isLive?: boolean, isUpcoming?: boolean, premiereTimestamp?: number, unlisted?: boolean }[]>}
 */
export async function findIndexedVideos(channelIds) {
  const ids = channelIds.filter(isChannelIndexId)
  if (ids.length === 0) return []
  return DBChannelIndexHandlers.findVideos(ids)
}

/** @param {string[]} channelIds */
export function getIndexedChannels(channelIds) {
  return DBChannelIndexHandlers.getChannels(channelIds.filter(isChannelIndexId))
}

const SAVED_CHANNEL = 'opentubex-channel-index-saved'

/** @param {string} channelId */
function announceIndexedChannel(channelId) {
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(SAVED_CHANNEL)
  channel.postMessage(channelId)
  channel.close()
}

/**
 * @param {string} channelId
 * @param {boolean} failed
 * @param {boolean} videosOnly whether it only went through the video tabs
 */
export async function setIndexedChannelCrawled(channelId, failed, videosOnly) {
  try {
    await DBChannelIndexHandlers.setCrawled(channelId, failed, videosOnly)
  } catch (error) {
    logFailure(error)
    return
  }
  announceIndexedChannel(channelId)
}

/**
 * Calls `handler` with each channel that the background indexer starts or
 * finishes, or whose tab a save makes complete or incomplete, in any window.
 * @param {(channelId: string) => void} handler
 * @returns {() => void} stops it
 */
export function onIndexedChannelSaved(handler) {
  if (typeof BroadcastChannel === 'undefined') return () => {}
  const channel = new BroadcastChannel(SAVED_CHANNEL)
  channel.onmessage = event => handler(event.data)
  return () => channel.close()
}

export function getChannelIndexStats() {
  return DBChannelIndexHandlers.getStats()
}

const CLEARED_CHANNEL = 'opentubex-channel-index-cleared'

export async function clearChannelIndex() {
  await DBChannelIndexHandlers.deleteAll()
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(CLEARED_CHANNEL)
  channel.postMessage(null)
  channel.close()
}

/**
 * Calls `handler` when the channel index is cleared, in any window.
 * @param {() => void} handler
 * @returns {() => void} stops it
 */
export function onChannelIndexCleared(handler) {
  if (typeof BroadcastChannel === 'undefined') return () => {}
  const channel = new BroadcastChannel(CLEARED_CHANNEL)
  channel.onmessage = () => handler()
  return () => channel.close()
}

const INDEXED_CHANNELS = 'opentubex-channel-index'

/**
 * Tells the windows that a save changed when a channel last uploaded.
 * @param {string} channelId
 */
function announceLastUploadChange(channelId) {
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(INDEXED_CHANNELS)
  channel.postMessage(channelId)
  channel.close()
}

/**
 * Calls `handler` with each channel whose last upload a save changes, in any window.
 * @param {(channelId: string) => void} handler
 * @returns {() => void} stops it
 */
export function onLastUploadChange(handler) {
  if (typeof BroadcastChannel === 'undefined') return () => {}
  const channel = new BroadcastChannel(INDEXED_CHANNELS)
  channel.onmessage = event => handler(event.data)
  return () => channel.close()
}
