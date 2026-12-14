import { computed, shallowRef } from 'vue'
import { LocalNotifications } from '@capacitor/local-notifications'

import store from '../store/index'
import i18n from '../i18n/index'
import { getPlatformFetch } from './platformFetch'
import {
  deliverAndroidNotification,
  holdAndroidBackgroundWork,
  onPeriodicBackgroundTask,
  setPeriodicBackgroundTask
} from './androidBackgroundSync.js'
import { isAppHidden } from './appVisibility'
import { afterPageGestures } from './pageGestures'
import { capacitorNotificationHistory } from './capacitorNotificationHistory'
import { getTwitchLocalNotificationId } from './capacitorSystemNotifications'
import { markFeedNotificationsRead, notificationThumbnailsAllowed, openNotificationEntry, showInAppNotification } from './notificationHistory'
import { getNotificationQuietHours, isNotificationQuietTime } from './notificationQuietHours'
import { isRssFeedItemSeen, onRssFeedSeenItemsSynced, parseRssFeedSeenItems, toRssFeedSeenMarks } from './rssFeedSeenItems'
import { unwatchExternalMediaMarkedUnseen } from './externalMediaHistory'
import { supportsYtDlp } from './ytDlpCapabilities'
import { forEachConcurrently } from './forEachConcurrently'
import { createFeedCacheMirror } from './feedCacheStore.js'
import { PLATFORM_FEED_CACHE_PREFIX } from '../../feedCache.js'
import {
  getLoadedPlatform,
  getPlatformChannelKey,
  getPlatformItemKey,
  PLATFORM_METADATA
} from '../../platforms/routes'
import {
  fetchTwitchChannels,
  getTwitchLiveNotificationTarget,
  getTwitchNotificationId,
  parseTwitchChannelLogin,
  sortNewestFirst,
  takeNewTwitchStreams
} from '../../twitchFollows'
import { mirrorTwitchFollow, syncTwitchFollowsBeforeRefresh } from './twitchFollowSync'

/**
 * @typedef {import('../../platforms/types').Platform} Platform
 * @typedef {import('../../platforms/types').PlatformChannel} PlatformChannel
 * @typedef {import('../../platforms/types').PlatformItem} PlatformItem
 * @typedef {{ platform: string, id: string, name: string, url: string, avatar?: string }} FollowedChannel
 * @typedef {{ live: PlatformItem[], videos: PlatformItem[], clips: PlatformItem[], channelKeys: string[] }} PlatformFeedCache
 * the items, and the channels they were loaded for
 * @typedef {{ enabled: boolean, channels: { id: string, login: string, name: string }[], title: string, quietHours?: { start: number, end: number } }} TwitchLiveConfiguration
 */

const LAST_REFRESH_STORAGE_KEY = 'platformFeedLastRefresh'
const NEXT_AUTO_REFRESH_STORAGE_KEY = 'platformFeedNextAutoRefresh'
const FILTER_STORAGE_KEY = 'platformFeedFilter'
const MAX_HISTORY_PER_CHANNEL = 300
/** The streams of each channel at the last check, on mobile, where the app checks on its own */
const KNOWN_STREAMS_STORAGE_KEY = 'twitchKnownStreams'
// Turning notifications off counts up, so checks that started before keep no streams.
let knownStreamsGeneration = 0
const LIVE_CHECK_INTERVAL_MS = 3 * 60_000
/**
 * Channels of platforms without batch requests that load at once from one
 * server, and from all servers of a platform, such as PeerTube instances
 */
const CHANNEL_CONCURRENCY = 4
const PLATFORM_CONCURRENCY = 12
const isAndroid = process.env.IS_CAPACITOR && !process.env.IS_IOS

/**
 * @param {string} key
 * @returns {number | null}
 */
function loadTimestamp(key) {
  try {
    const timestamp = Number(localStorage.getItem(key))
    return timestamp > 0 ? timestamp : null
  } catch {
    return null
  }
}

/** @returns {number | null} */
function loadLastRefresh() {
  return loadTimestamp(LAST_REFRESH_STORAGE_KEY)
}

/** @returns {number | null} */
export function loadPlatformFeedNextAutoRefresh() {
  return loadTimestamp(NEXT_AUTO_REFRESH_STORAGE_KEY)
}

/** The cached items of the followed channels, so they show right away after a restart */
export const platformFeed = shallowRef(/** @type {PlatformFeedCache} */ ({ live: [], videos: [], clips: [], channelKeys: [] }))
export const platformFeedLastRefresh = shallowRef(loadLastRefresh())
export const platformFeedRefreshing = shallowRef(false)
/** The channels that failed in the last refresh, by key */
export const platformFeedFailedChannels = shallowRef(/** @type {string[]} */ ([]))
/** When a window refreshes the feed next on its own */
export const platformFeedNextAutoRefresh = shallowRef(loadPlatformFeedNextAutoRefresh())
/** The platform whose items the feed shows, or `all` */
export const platformFeedFilter = shallowRef(localStorage.getItem(FILTER_STORAGE_KEY) ?? 'all')

/** @param {string} platform */
export function setPlatformFeedFilter(platform) {
  platformFeedFilter.value = platform
  localStorage.setItem(FILTER_STORAGE_KEY, platform)
}

/** The platforms of the followed channels, in the usual order */
export const followedPlatforms = computed(() => {
  const ids = new Set(getFollowedChannels().map(channel => channel.platform))
  return PLATFORM_METADATA.filter(platform => ids.has(platform.id))
})

/** The filter, or `all` once no followed channel is on its platform */
export const activePlatformFeedFilter = computed(() => {
  return followedPlatforms.value.some(platform => platform.id === platformFeedFilter.value) ? platformFeedFilter.value : 'all'
})

/**
 * The kinds of items that the shown platforms have, which the tabbed view has a
 * tab for each.
 * @type {import('vue').ComputedRef<('videos' | 'live' | 'clips')[]>}
 */
export const platformFeedCategories = computed(() => {
  const platforms = followedPlatforms.value.filter(platform => activePlatformFeedFilter.value === 'all' || platform.id === activePlatformFeedFilter.value)
  return [
    'videos',
    ...(platforms.some(platform => platform.liveStreams) ? /** @type {const} */ (['live']) : []),
    ...(platforms.some(platform => platform.channelTabs.includes('clips')) ? /** @type {const} */ (['clips']) : [])
  ]
})

/**
 * The deadline is shared, so that only one window refreshes the feed.
 * @param {number | null} timestamp
 */
export function setPlatformFeedNextAutoRefresh(timestamp) {
  platformFeedNextAutoRefresh.value = timestamp
  try {
    if (timestamp === null) localStorage.removeItem(NEXT_AUTO_REFRESH_STORAGE_KEY)
    else localStorage.setItem(NEXT_AUTO_REFRESH_STORAGE_KEY, String(timestamp))
  } catch (error) {
    console.error('Failed to save the next platform feed refresh', error)
  }
}

/**
 * The auto refresh interval in milliseconds, 0 while it doesn't apply.
 */
export function getPlatformFeedAutoRefreshInterval() {
  if (getFollowedChannels().length === 0) return 0
  return Math.max(Number.parseInt(store.getters.getPlatformFeedAutoRefreshInterval, 10) || 0, 0)
}

/**
 * The IDs of the items each channel had when it loaded before, so that later
 * ones are new, by channel key
 * @type {Record<string, string[]>}
 */
let channelHistory = {}

/**
 * The cache keeps a document for each channel with its items, whether they
 * loaded, and its history.
 * @typedef {{ live: PlatformItem[], videos: PlatformItem[], clips: PlatformItem[], loaded?: true, history?: string[] }} PlatformFeedCacheDocument
 */
const feedCache = createFeedCacheMirror(PLATFORM_FEED_CACHE_PREFIX, (changes) => {
  if (changes === null) {
    // The cache was cleared, so every channel loads again
    platformFeed.value = { live: [], videos: [], clips: [], channelKeys: [] }
    channelHistory = {}
  } else {
    applyCachedChannels(/** @type {Map<string, PlatformFeedCacheDocument | null>} */ (changes))
  }
})

/**
 * Takes over the cached channels that loaded or that other windows changed.
 * @param {Map<string, PlatformFeedCacheDocument | null>} documents by channel key, `null` for removed channels
 */
function applyCachedChannels(documents) {
  const current = platformFeed.value
  const others = (/** @type {PlatformItem[]} */ items) => items.filter(item => !documents.has(itemChannelKey(item)))
  const feed = {
    live: others(current.live),
    videos: others(current.videos),
    clips: others(current.clips),
    channelKeys: current.channelKeys.filter(key => !documents.has(key))
  }
  const nextHistory = Object.fromEntries(Object.entries(channelHistory).filter(([key]) => !documents.has(key)))
  for (const [key, document] of documents) {
    if (document === null) continue
    for (const field of /** @type {const} */ (['live', 'videos', 'clips'])) {
      if (Array.isArray(document[field])) feed[field].push(...document[field])
    }
    if (document.loaded === true) feed.channelKeys.push(key)
    if (Array.isArray(document.history)) nextHistory[key] = document.history
  }
  sortLive(feed.live)
  sortNewestFirst(feed.videos)
  sortNewestFirst(feed.clips)
  platformFeed.value = applySeenMarks(feed, toRssFeedSeenMarks(store.getters.getRssFeedSeenItems))
  channelHistory = nextHistory
}

// Earlier versions kept the cache in the local storage
const LOCAL_STORAGE_CACHE_KEYS = { feedKey: 'platformFeed', historyKey: 'platformFeedHistory' }

/** @returns {Map<string, PlatformFeedCacheDocument> | null} */
function readLocalStorageCache() {
  const { feedKey, historyKey } = LOCAL_STORAGE_CACHE_KEYS
  try {
    if (localStorage.getItem(feedKey) === null && localStorage.getItem(historyKey) === null) return null
    const feed = JSON.parse(localStorage.getItem(feedKey) ?? 'null')
    const storedHistory = JSON.parse(localStorage.getItem(historyKey) ?? '{}')
    const valid = ['live', 'videos', 'clips', 'channelKeys'].every(key => Array.isArray(feed?.[key]))
    return toCacheDocuments(
      valid ? feed : { live: [], videos: [], clips: [], channelKeys: [] },
      storedHistory !== null && typeof storedHistory === 'object' && !Array.isArray(storedHistory) ? storedHistory : {}
    )
  } catch {
    return new Map()
  }
}

/**
 * @param {PlatformFeedCache} feed
 * @param {Record<string, string[]>} historyByChannel
 * @returns {Map<string, PlatformFeedCacheDocument>} by channel key
 */
function toCacheDocuments(feed, historyByChannel) {
  /** @type {Map<string, PlatformFeedCacheDocument>} */
  const documents = new Map()
  const documentOf = (/** @type {string} */ key) => {
    let document = documents.get(key)
    if (!document) {
      document = { live: [], videos: [], clips: [] }
      documents.set(key, document)
    }
    return document
  }
  for (const field of /** @type {const} */ (['live', 'videos', 'clips'])) {
    for (const item of feed[field]) documentOf(itemChannelKey(item))[field].push(item)
  }
  for (const key of feed.channelKeys) documentOf(key).loaded = true
  for (const [key, ids] of Object.entries(historyByChannel)) {
    if (Array.isArray(ids)) documentOf(key).history = ids
  }
  return documents
}

/**
 * Resolves once the cached items and history loaded. Before, a refresh would
 * take every channel for new. Loaded lazily on first await so importing this
 * module does not open the feed-cache datastore when no channels are followed.
 */
let platformFeedCacheLoadPromise = null
function loadPlatformFeedCache() {
  platformFeedCacheLoadPromise ??= feedCache.loaded.then((documents) => {
    const migrated = documents.size === 0 ? readLocalStorageCache() : null
    applyCachedChannels(/** @type {Map<string, PlatformFeedCacheDocument>} */ (migrated ?? documents))
    // Kept until the datastore has them, so a failed write loses nothing
    if (migrated) {
      savePlatformFeedCache().then((saved) => { if (saved) removeLocalStorageCache() })
    } else {
      removeLocalStorageCache()
    }
  })
  return platformFeedCacheLoadPromise
}
export const platformFeedCacheLoaded = {
  then(onFulfilled, onRejected) {
    return loadPlatformFeedCache().then(onFulfilled, onRejected)
  }
}

function removeLocalStorageCache() {
  try {
    for (const key of Object.values(LOCAL_STORAGE_CACHE_KEYS)) localStorage.removeItem(key)
  } catch {
    // Without access, there is nothing to remove either
  }
}

/** Writes the documents of the channels that changed */
function savePlatformFeedCache() {
  return feedCache.save(() => toCacheDocuments(platformFeed.value, channelHistory))
}

/** @param {PlatformFeedCache} feed */
function setFeed(feed) {
  platformFeed.value = feed
  return savePlatformFeedCache()
}

if (typeof window !== 'undefined') {
  // Other windows refresh the feed too
  window.addEventListener('storage', (event) => {
    if (event.key === null || event.key === LAST_REFRESH_STORAGE_KEY) platformFeedLastRefresh.value = loadLastRefresh()
    if (event.key === null || event.key === NEXT_AUTO_REFRESH_STORAGE_KEY) platformFeedNextAutoRefresh.value = loadPlatformFeedNextAutoRefresh()
  })
}

/**
 * Items open through yt-dlp, so only builds with it can follow channels.
 */
export const supportsPlatformFollows = supportsYtDlp

/**
 * The followed channels on the platforms the user uses. Those on the others
 * stay saved, but nothing loads or shows them until their platform is used
 * again.
 * @returns {FollowedChannel[]}
 */
export function getFollowedChannels() {
  if (!supportsPlatformFollows) return []
  const followed = store.getters.getFollowedChannels
  const disabled = store.getters.getDisabledPlatforms
  return disabled.length === 0 ? followed : followed.filter(channel => !disabled.includes(channel.platform))
}

/**
 * PeerTube finds channel names regardless of case, so a channel followed by
 * its address can differ in case from the name in search results.
 * @param {string} platform
 * @param {string} id
 */
function followLookupKey(platform, id) {
  return getPlatformChannelKey({ platform, id: platform === 'peertube' ? id.toLowerCase() : id })
}

const followedChannelKeys = computed(() => new Set(getFollowedChannels().map(channel => followLookupKey(channel.platform, channel.id))))

/**
 * Whether the user follows an item's channel, without scanning the followed
 * channels for each item of a list.
 * @param {{ platform: string, channelId?: string }} item
 */
export function followsItemChannel(item) {
  return !!item.channelId && followedChannelKeys.value.has(followLookupKey(item.platform, item.channelId))
}

/**
 * @param {PlatformItem} item
 */
function itemChannelKey(item) {
  return getPlatformChannelKey({ platform: item.platform, id: item.channelId })
}

/**
 * The followed channel that an ID from a channel's address or an earlier lookup
 * belongs to, also on a platform the user doesn't use right now.
 * @param {string} platformId
 * @param {string} id
 * @returns {FollowedChannel | undefined}
 */
export function findFollowedChannel(platformId, id) {
  const platform = getLoadedPlatform(platformId)
  return (supportsPlatformFollows ? store.getters.getFollowedChannels : []).find(channel => channel.platform === platformId &&
    (channel.id === id || platform?.parseChannelUrl(channel.url) === id))
}

/**
 * @param {PlatformItem} item
 * @param {boolean} isNew
 * @returns {PlatformItem}
 */
function withNew(item, isNew) {
  if (isNew) return item.isNew ? item : { ...item, isNew: true }
  if (!item.isNew) return item
  const copy = { ...item }
  delete copy.isNew
  return copy
}

/**
 * Live streams and uploads that appeared since their channel loaded before are
 * new until they are seen. The first load of a channel has nothing to compare
 * to. The video that records a live stream isn't new again once the stream ends.
 * @param {PlatformItem[]} items loaded live streams and uploads
 * @param {string[]} channelKeys the channels whose items loaded, to remember them
 * @returns {PlatformItem[]}
 */
function reconcileNewItems(items, channelKeys) {
  const history = { ...channelHistory }
  const marks = toRssFeedSeenMarks(store.getters.getRssFeedSeenItems)
  const current = platformFeed.value
  const wasNew = new Set([...current.live, ...current.videos].filter(item => item.isNew).map(getPlatformItemKey))
  const reconciled = items.map((item) => {
    const key = getPlatformItemKey(item)
    const seen = marks.get(key)
    const known = history[itemChannelKey(item)]
    return withNew(item, seen === undefined
      ? Array.isArray(known) && (wasNew.has(key) || !known.includes(item.id))
      : !seen)
  })
  for (const channelKey of channelKeys) {
    const ids = items.filter(item => itemChannelKey(item) === channelKey)
      .flatMap(item => item.archiveId ? [item.id, item.archiveId] : [item.id])
    history[channelKey] = [...new Set([...ids, ...history[channelKey] ?? []])].slice(0, MAX_HISTORY_PER_CHANNEL)
  }
  // Saved with the items
  channelHistory = history
  return reconciled
}

/**
 * @param {PlatformFeedCache} feed
 * @param {import('./rssFeedSeenItems').RssFeedSeenMarks} marks whether each marked item is seen
 * @returns {PlatformFeedCache}
 */
function applySeenMarks(feed, marks) {
  let changed = false
  const apply = (/** @type {PlatformItem[]} */ items) => items.map((item) => {
    const seen = marks.get(getPlatformItemKey(item))
    const next = seen === undefined ? item : withNew(item, !seen)
    if (next !== item) changed = true
    return next
  })
  const next = { ...feed, live: apply(feed.live), videos: apply(feed.videos) }
  return changed ? next : feed
}

/**
 * @param {PlatformItem[]} items
 */
export function markPlatformItemsAsSeen(items) {
  setPlatformItemsSeen(items, true)
}

/**
 * @param {PlatformItem[]} items
 */
export function markPlatformItemsAsUnseen(items) {
  setPlatformItemsSeen(items, false)
}

/**
 * @param {PlatformItem[]} items
 * @param {boolean} seen
 */
function setPlatformItemsSeen(items, seen) {
  const keys = new Set(items.map(getPlatformItemKey))
  const { live, videos } = platformFeed.value
  const changed = [...live, ...videos].filter(item => (!seen || item.isNew === true) && keys.has(getPlatformItemKey(item)))
  if (changed.length === 0) return
  const changedKeys = changed.map(getPlatformItemKey)
  if (seen) markNotificationsRead(changed)
  store.dispatch('mergeRssFeedSeenItems', { keys: changedKeys, seen }).catch((error) => {
    console.error('Failed to save the seen platform items', error)
  })
  setFeed(applySeenMarks(platformFeed.value, new Map(changedKeys.map(key => [key, seen]))))
}

/**
 * Seeing Twitch streams sees their news.
 * @param {PlatformItem[]} items
 */
function markNotificationsRead(items) {
  markFeedNotificationsRead({ twitchStreamIds: items.filter(item => item.platform === 'twitch' && item.isLive === true).map(item => item.id) })
}

/** For the cards of live streams and uploads */
export const platformSeenMarks = { markSeen: markPlatformItemsAsSeen, markUnseen: markPlatformItemsAsUnseen }

// Marks also change in other windows and with syncs, which see the news of
// streams seen on devices without it
store.watch((_, getters) => getters.getRssFeedSeenItems, (value) => {
  const feed = applySeenMarks(platformFeed.value, toRssFeedSeenMarks(value))
  if (feed === platformFeed.value) return
  markNotificationsRead(platformFeed.value.live.filter((item, index) => item.isNew === true && feed.live[index].isNew !== true))
  setFeed(feed)
})

/**
 * Devices can watch an upload and mark it as unseen without knowing about each
 * other. As with RSS items, the later change wins, so an unseen mark after the
 * upload was last saved as watched unmarks it as watched, and brings it back to
 * the New feed. Live streams have no watched state.
 * @param {PlatformItem[]} items
 * @param {import('./rssFeedSeenItems').RssFeedSeenItem[]} entries
 */
function unwatchItemsMarkedUnseen(items, entries) {
  const unseenAt = new Map(entries.filter(entry => !isRssFeedItemSeen(entry)).map(entry => [entry.key, entry.unseenAt ?? 0]))
  if (unseenAt.size === 0) return
  for (const item of items) {
    const timestamp = item.isLive ? undefined : unseenAt.get(getPlatformItemKey(item))
    if (timestamp !== undefined) unwatchExternalMediaMarkedUnseen(store, item.url, timestamp)
  }
}

onRssFeedSeenItemsSynced(entries => unwatchItemsMarkedUnseen(platformFeed.value.videos, entries))

/**
 * @param {PlatformItem[]} items
 */
function sortLive(items) {
  return items.sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0))
}

/**
 * Replaces the items of some channels, keeping those of the others.
 * @param {Set<string>} channelKeys
 * @param {{ live: PlatformItem[], videos: PlatformItem[], clips: PlatformItem[] }} items the new items of these channels
 * @param {boolean} [loaded] whether the items loaded, or the channels were removed
 * @returns {Promise<void>} once the items are cached
 */
function replaceChannelItems(channelKeys, { live, videos, clips }, loaded = true) {
  const current = platformFeed.value
  const others = (/** @type {PlatformItem[]} */ items) => items.filter(item => !channelKeys.has(itemChannelKey(item)))
  return setFeed({
    live: sortLive([...others(current.live), ...live]),
    videos: sortNewestFirst([...others(current.videos), ...videos]),
    clips: sortNewestFirst([...others(current.clips), ...clips]),
    channelKeys: [...current.channelKeys.filter(key => !channelKeys.has(key)), ...(loaded ? channelKeys : [])]
  })
}

/**
 * @param {PlatformItem[]} items
 * @param {string[]} channelKeys
 */
function splitLoadedItems(items, channelKeys) {
  const reconciled = reconcileNewItems(items, channelKeys)
  return {
    live: reconciled.filter(item => item.isLive),
    videos: reconciled.filter(item => !item.isLive)
  }
}

/**
 * Updates the live streams of Twitch channels, which the app checks more often
 * than the rest.
 * @param {PlatformItem[]} live the live streams of the followed Twitch channels
 */
export async function applyTwitchLiveStreams(live) {
  await platformFeedCacheLoaded
  // A check that ends after Twitch was turned off keeps the cached streams, and with them their new marks
  if (store.getters.getDisabledPlatforms.includes('twitch')) return
  const keys = new Set(getFollowedChannels().filter(channel => channel.platform === 'twitch').map(getPlatformChannelKey))
  // Channels that never loaded start comparing when their uploads load
  const loadedKeys = [...keys].filter(key => Array.isArray(channelHistory[key]))
  const followedLive = live.filter(stream => keys.has(itemChannelKey(stream)))
  const current = platformFeed.value
  await setFeed({
    ...current,
    live: sortLive([
      ...current.live.filter(item => item.platform !== 'twitch'),
      ...reconcileNewItems(followedLive, loadedKeys)
    ])
  })
}

/** Whether this window loaded the feed */
let refreshedHere = false

/**
 * The cached items cover the followed channels until the feed loads in a
 * window, unless the feed is fetched on startup. Channels followed on another
 * device need a refresh.
 */
export function platformFeedNeedsRefresh() {
  const followed = getFollowedChannels()
  if (followed.length === 0) return false
  if (!refreshedHere && (store.getters.getFetchSubscriptionsAutomatically || platformFeedLastRefresh.value === null)) return true
  const cached = new Set(platformFeed.value.channelKeys)
  return followed.some(channel => !cached.has(getPlatformChannelKey(channel)))
}

/**
 * Loads the feed when its cached items don't cover the followed channels.
 */
export async function refreshPlatformFeedIfNeeded() {
  if (getFollowedChannels().length === 0) return
  await platformFeedCacheLoaded
  if (!platformFeedRefreshing.value && platformFeedNeedsRefresh()) refreshPlatformFeed()
}

/**
 * Channels can be renamed and change their avatar. The followed channels are
 * identified by their ID, so they keep their place.
 * @param {PlatformChannel[]} channels
 */
async function updateChannelDetails(channels) {
  const current = new Map(channels.map(channel => [getPlatformChannelKey(channel), channel]))
  const update = (/** @type {FollowedChannel} */ channel) => {
    const next = current.get(getPlatformChannelKey(channel))
    if (!next) return channel
    // A response without the avatar keeps the known one
    return toFollowedChannel({ ...next, avatar: next.avatar || channel.avatar })
  }
  const changed = getFollowedChannels().some(channel => JSON.stringify(update(channel)) !== JSON.stringify(channel))
  if (!changed) return
  // The channels may have changed during the refresh
  await store.dispatch('updateFollowedChannels', followed => followed.map(update))
}

/**
 * @param {PlatformChannel} channel
 * @returns {FollowedChannel}
 */
function toFollowedChannel({ platform, id, name, url, avatar }) {
  return { platform, id, name, url, ...(avatar ? { avatar } : {}) }
}

/**
 * The server a channel's requests go to, as far as its web page tells. All
 * channels of most platforms share one.
 * @param {FollowedChannel} channel
 */
function channelServer(channel) {
  try {
    return new URL(channel.url).hostname
  } catch {
    return ''
  }
}

/**
 * Loads the newest uploads of a channel. They belong to it, whatever channel
 * ID the platform reports for them.
 * @param {import('../../platforms/types').Platform} platform
 * @param {PlatformChannel} channel
 * @param {AbortSignal} [signal]
 */
async function loadChannelItems(platform, channel, signal) {
  const items = await platform.getLatestItems(getPlatformFetch(platform.id), channel, signal)
  return items.map(item => ({ ...item, platform: platform.id, channelId: channel.id }))
}

let activeRefresh = null

/**
 * Loads the live streams, uploads and clips of every followed channel. Channels
 * that fail keep their previous items.
 */
export async function refreshPlatformFeed() {
  activeRefresh?.abort()
  const controller = new AbortController()
  activeRefresh = controller
  platformFeedRefreshing.value = true
  // Keep a hidden Android app running until the refresh ends
  const releaseBackgroundHold = holdAndroidBackgroundWork()
  try {
    // Channels followed or unfollowed on Twitch come in first.
    await syncTwitchFollowsBeforeRefresh()
    if (controller.signal.aborted) return
    const followed = getFollowedChannels()
    const { getPlatform } = await import('../../platforms/index')
    if (controller.signal.aborted) return
    /** @type {Map<string, FollowedChannel[]>} */
    const byPlatform = new Map()
    for (const channel of followed) {
      if (getPlatform(channel.platform)) byPlatform.set(channel.platform, [...byPlatform.get(channel.platform) ?? [], channel])
    }
    /** @type {PlatformItem[]} */
    const items = []
    /** @type {PlatformItem[]} */
    const clips = []
    /** @type {PlatformChannel[]} */
    const details = []
    const failed = new Set(followed.filter(channel => !getPlatform(channel.platform)).map(getPlatformChannelKey))
    /** Channels whose other items loaded, but not their clips */
    const failedClips = new Set()
    await Promise.all([...byPlatform].map(async ([platformId, channels]) => {
      const platform = /** @type {Platform} */ (getPlatform(platformId))
      if (platform.getFeed) {
        try {
          const result = await platform.getFeed(getPlatformFetch(platform.id), channels, controller.signal)
          items.push(...result.items)
          clips.push(...result.clips)
          details.push(...result.channels)
          for (const id of result.failed ?? []) failed.add(getPlatformChannelKey({ platform: platform.id, id }))
          for (const id of result.failedClips ?? []) failedClips.add(getPlatformChannelKey({ platform: platform.id, id }))
        } catch (error) {
          if (!controller.signal.aborted) console.error(`Failed to refresh the ${platform.name} channels`, error)
          channels.forEach(channel => failed.add(getPlatformChannelKey(channel)))
        }
        return
      }
      const limits = { limit: PLATFORM_CONCURRENCY, perGroup: CHANNEL_CONCURRENCY, group: channelServer }
      await forEachConcurrently(channels, controller.signal, async (channel) => {
        try {
          items.push(...await loadChannelItems(platform, channel, controller.signal))
        } catch (error) {
          if (!controller.signal.aborted) console.error(`Failed to refresh the ${platform.name} channel ${channel.id}`, error)
          failed.add(getPlatformChannelKey(channel))
        }
      }, limits)
    }))
    await platformFeedCacheLoaded
    // Publishing the items during a tab swipe would make it stutter
    await new Promise(resolve => afterPageGestures(resolve))
    if (controller.signal.aborted) return

    refreshedHere = true
    // Channels unfollowed during the refresh stay removed, with their items and history
    const stillFollowed = new Set(getFollowedChannels().map(getPlatformChannelKey))
    const loadedKeys = followed.map(getPlatformChannelKey).filter(key => !failed.has(key) && stillFollowed.has(key))
    const loaded = new Set(loadedKeys)
    // The feed shows the avatars of the followed channels, so the cache doesn't keep them for each item
    const ofLoadedChannels = (/** @type {PlatformItem[]} */ list) => list
      .filter(item => loaded.has(itemChannelKey(item)))
      .map(({ authorAvatar, ...item }) => item)
    const { live, videos } = splitLoadedItems(ofLoadedChannels(items), loadedKeys)
    // Uploads can be marked on another device before they load here
    unwatchItemsMarkedUnseen(videos, parseRssFeedSeenItems(store.getters.getRssFeedSeenItems))
    // Channels whose clips failed keep the ones they had
    const keptClips = platformFeed.value.clips.filter(item => failedClips.has(itemChannelKey(item)))
    const saved = replaceChannelItems(loaded, { live, videos, clips: [...ofLoadedChannels(clips), ...ofLoadedChannels(keptClips)] })
    platformFeedFailedChannels.value = [...failed].filter(key => stillFollowed.has(key))
    platformFeedLastRefresh.value = Date.now()
    localStorage.setItem(LAST_REFRESH_STORAGE_KEY, String(platformFeedLastRefresh.value))
    const interval = getPlatformFeedAutoRefreshInterval()
    setPlatformFeedNextAutoRefresh(interval > 0 ? Date.now() + interval : null)
    await updateChannelDetails(details)
    // A hidden Android app keeps running until the items are written
    await saved
  } finally {
    releaseBackgroundHold()
    if (activeRefresh === controller) {
      activeRefresh = null
      platformFeedRefreshing.value = false
    }
  }
}

export function cancelPlatformFeedRefresh() {
  activeRefresh?.abort()
}

/** Thrown for input that is no channel address of a supported platform */
export class PlatformChannelInputError extends Error {}

/**
 * Follows a channel.
 * @param {string} platformId
 * @param {string} id the channel's ID, or one from the address of one of its pages
 * @returns {Promise<{ channel: FollowedChannel, followed: boolean } | null>} null for
 * unknown channels, `followed` is false when the channel was followed already
 */
export async function followPlatformChannel(platformId, id) {
  const { getPlatform } = await import('../../platforms/index')
  const platform = getPlatform(platformId)
  if (!platform) throw new PlatformChannelInputError('Unknown platform')
  // Lets the channel load and save in a hidden Android app
  const releaseBackgroundHold = holdAndroidBackgroundWork()
  let followedChannel
  try {
    const channel = await platform.getChannel(getPlatformFetch(platform.id), id)
    if (channel === null) return null
    followedChannel = toFollowedChannel(channel)
    const key = getPlatformChannelKey(channel)
    if (store.getters.getFollowedChannels.some(followed => getPlatformChannelKey(followed) === key)) {
      return { channel: followedChannel, followed: false }
    }
    // Cached first, so that the tab shows the channel without a refresh. Its
    // current items are where later ones are compared to. Without them, the
    // next refresh loads them.
    try {
      const items = await loadChannelItems(platform, channel)
      await platformFeedCacheLoaded
      const { live, videos } = splitLoadedItems(items, [key])
      await replaceChannelItems(new Set([key]), { live, videos, clips: [] })
    } catch (error) {
      console.error('Failed to load the items of the followed channel', error)
    }
    // Another follow of the channel can have finished while its items loaded
    if (store.getters.getFollowedChannels.some(followed => getPlatformChannelKey(followed) === key)) {
      return { channel: followedChannel, followed: false }
    }
    let saved = false
    try {
      saved = await store.dispatch('updateFollowedChannels', followed => followed.some(entry => getPlatformChannelKey(entry) === key)
        ? followed
        : [...followed, followedChannel]) !== false
    } finally {
      // The channel isn't followed, so it keeps neither the items cached for it nor their history
      if (!saved) await forgetChannel(key)
    }
    if (!saved) throw new Error('The channel could not be saved')
  } finally {
    releaseBackgroundHold()
  }
  if (platformId === 'twitch') {
    mirrorTwitchFollow(followedChannel.id, true, followedChannel.name)
    if (process.env.IS_CAPACITOR && store.getters.getTwitchLiveNotifications) requestCapacitorNotificationPermission()
  }
  return { channel: followedChannel, followed: true }
}

/**
 * Follows a channel by the address of one of its pages.
 * @param {string} input
 */
export async function followChannelByUrl(input) {
  const { findEnabledPlatformChannel } = await import('./enabledPlatforms')
  const found = findEnabledPlatformChannel(input.trim())
  if (!found) throw new PlatformChannelInputError('Not the address of a channel')
  return followPlatformChannel(found.platform, found.id)
}

/**
 * @param {{ platform: string, id: string }} channel
 */
export async function unfollowPlatformChannel(channel) {
  const key = getPlatformChannelKey(channel)
  const name = getFollowedChannels().find(entry => getPlatformChannelKey(entry) === key)?.name ?? channel.id
  // Forgotten once the setting changes, like channels unfollowed elsewhere
  const saved = await store.dispatch('updateFollowedChannels', followed => followed.filter(entry => getPlatformChannelKey(entry) !== key))
  if (saved !== false && channel.platform === 'twitch') mirrorTwitchFollow(channel.id, false, name)
}

/**
 * Removes the cached items of a channel and their history, so that following
 * it again starts over.
 * @param {string} key
 */
async function forgetChannel(key) {
  await platformFeedCacheLoaded
  const { [key]: _, ...history } = channelHistory
  channelHistory = history
  return replaceChannelItems(new Set([key]), { live: [], videos: [], clips: [] }, false)
}

// Channels also get unfollowed in other windows and on other devices, whose
// changes arrive through settings sync
store.watch((_, getters) => getters.getFollowedChannels, (channels, previous) => {
  const followed = new Set(channels.map(getPlatformChannelKey))
  for (const channel of previous ?? []) {
    const key = getPlatformChannelKey(channel)
    if (!followed.has(key)) forgetChannel(key)
  }
})

export async function requestCapacitorNotificationPermission() {
  try {
    let status = await LocalNotifications.checkPermissions()
    if (status.display === 'prompt' || status.display === 'prompt-with-rationale') {
      status = await LocalNotifications.requestPermissions()
    }
    return status.display === 'granted'
  } catch (error) {
    console.error('Failed to request the notification permission', error)
    return false
  }
}

/**
 * Which channels to check, and how to announce their streams.
 * @returns {TwitchLiveConfiguration}
 */
function getLiveConfiguration() {
  const channels = getFollowedChannels().flatMap(({ platform, id, name, url }) => {
    const login = platform === 'twitch' ? parseTwitchChannelLogin(url) : null
    return login ? [{ id, login, name }] : []
  })
  const quietHours = getNotificationQuietHours()
  return {
    enabled: store.getters.getTwitchLiveNotifications && store.getters.getNotificationMode !== 'off' && channels.length > 0,
    channels,
    title: i18n.global.t('Subscriptions.{channel} is live', { channel: '{channel}' }),
    // For the desktop app, which announces streams in its main process
    ...(quietHours ? { quietHours } : {})
  }
}

/**
 * Announces a stream on mobile, where the app checks on its own.
 * @param {TwitchLiveConfiguration} configuration
 * @param {PlatformItem} stream
 */
async function announceStream(configuration, stream) {
  const channel = configuration.channels.find(({ id }) => id === stream.channelId)
  const target = channel ? getTwitchLiveNotificationTarget(channel.login, stream.id) : null
  if (!target) return
  const notification = {
    title: configuration.title.replaceAll('{channel}', channel.name),
    body: stream.title,
    ...(stream.thumbnail && notificationThumbnailsAllowed() ? { thumbnail: stream.thumbnail } : {})
  }
  if (store.getters.getNotificationMode === 'off') return
  const silent = isNotificationQuietTime()
  if (isAndroid) {
    // Android shows it like an upload, or leaves it to the visible app, which
    // adds it to the history.
    await deliverAndroidNotification({
      feedType: 'twitch',
      id: getTwitchNotificationId(channel.login, stream.id),
      live: true,
      ...notification,
      silent,
      history: store.getters.getNotificationMode === 'both'
    })
    return
  }
  // Checked first, as the system suspends hidden apps, also during the check,
  // so the app may be visible again once it returns
  const granted = (await LocalNotifications.checkPermissions()).display === 'granted'
  if (store.getters.getNotificationMode === 'both') {
    const [entry] = capacitorNotificationHistory.add([{ ...notification, ...target }])
    // Read on another device already
    if (!entry || entry.read) return
    if (!isAppHidden()) {
      showInAppNotification(entry)
      return
    }
  }
  if (!granted) return
  await LocalNotifications.schedule({
    notifications: [{
      id: getTwitchLocalNotificationId(stream.id),
      title: notification.title,
      body: notification.body,
      // Shown right away, so it needs no exact alarm, which the system would ask the user to allow
      isExactNotification: false,
      // iOS plays no sound for notifications that name none, and during quiet
      // hours adds them to the list without lighting up the screen
      ...(silent ? { interruptionLevel: /** @type {const} */ ('passive') } : {}),
      extra: { twitchLiveTarget: target }
    }]
  })
}

/**
 * Checks which followed channels are live while the app is in use. Android
 * also checks while the app is hidden or closed, and desktop apps check in the
 * main process.
 * @param {TwitchLiveConfiguration} configuration
 */
async function checkLiveStreams(configuration) {
  const channelIds = configuration.channels.map(channel => channel.id)
  const generation = knownStreamsGeneration
  try {
    const { feed } = await fetchTwitchChannels(getPlatformFetch('twitch'), channelIds, { liveOnly: true })
    await applyTwitchLiveStreams(feed.live)
    if (generation !== knownStreamsGeneration) return
    let known = {}
    try {
      known = JSON.parse(localStorage.getItem(KNOWN_STREAMS_STORAGE_KEY) ?? '{}') ?? {}
    } catch { }
    const fresh = takeNewTwitchStreams(known, channelIds, feed.live)
    localStorage.setItem(KNOWN_STREAMS_STORAGE_KEY, JSON.stringify(known))
    for (const stream of fresh) {
      // Nothing is announced once notifications are off, nor for channels unfollowed meanwhile
      const current = getLiveConfiguration()
      if (!current.enabled || generation !== knownStreamsGeneration) return
      await announceStream(current, stream).catch(error => console.error('Failed to announce a Twitch stream', error))
    }
  } catch (error) {
    console.error('Failed to check the live Twitch channels', error)
  }
}

/**
 * Whether Android checks while the app is hidden or closed, which it does when
 * it may refresh subscriptions then.
 */
function checksWhileClosed() {
  return Boolean(isAndroid) && getLiveConfiguration().enabled && store.getters.getEnableClosedAppSubscriptionRefresh
}

/**
 * Checks the followed channels once in the renderer that the periodic job
 * loads while the Android app is closed.
 */
export async function checkTwitchLiveInBackground() {
  if (!supportsPlatformFollows || !checksWhileClosed()) {
    setPeriodicBackgroundTask('twitchLive', false)
    return
  }
  await checkLiveStreams(getLiveConfiguration())
}

/**
 * Keeps the live stream checks configured, and checks while the app is in use
 * on mobile. Android's periodic job checks while the app is hidden, also
 * after it was closed, if it may refresh subscriptions then.
 * @returns {() => void} stops the checks
 */
export function startTwitchLiveNotifications() {
  if (!supportsPlatformFollows) return () => {}
  let stopped = false
  let timer = null
  let lastCheck = 0
  /** @type {Promise<void> | null} */
  let running = null
  let checkAgain = false

  // One check at a time. A check requested during another, such as after a
  // change of the channels, runs once that ends, with the configuration then.
  const check = async () => {
    clearTimeout(timer)
    timer = null
    if (running) {
      checkAgain = true
      return
    }
    running = (async () => {
      do {
        checkAgain = false
        const configuration = getLiveConfiguration()
        if (!stopped && configuration.enabled && !isAppHidden()) {
          lastCheck = Date.now()
          await checkLiveStreams(configuration)
        }
      } while (checkAgain)
    })().finally(() => { running = null })
    await running
    if (!stopped) timer = setTimeout(check, LIVE_CHECK_INTERVAL_MS)
  }
  // The checks pause while the app is hidden, and catch up when it returns
  const checkWhenVisible = () => {
    if (!isAppHidden() && timer !== null && Date.now() - lastCheck >= LIVE_CHECK_INTERVAL_MS) check()
  }

  const stopConfiguring = store.watch(() => JSON.stringify(getLiveConfiguration()), (value) => {
    const configuration = JSON.parse(value)
    if (process.env.IS_ELECTRON) {
      window.ftElectron.configureTwitchLiveNotifications(configuration)
        .catch(error => console.error('Failed to configure the Twitch live checks', error))
    } else if (!configuration.enabled) {
      // Turning notifications on again starts from the streams that are live then
      knownStreamsGeneration++
      localStorage.removeItem(KNOWN_STREAMS_STORAGE_KEY)
    }
    if (process.env.IS_CAPACITOR && configuration.enabled && !stopped) check()
  }, { immediate: true })

  let removeLiveListener = null
  let removeTapListener = null
  let stopBackgroundChecks = null
  if (isAndroid) {
    stopBackgroundChecks = store.watch(checksWhileClosed, enabled => setPeriodicBackgroundTask('twitchLive', enabled), { immediate: true })
    // While the app is hidden, but not yet closed
    onPeriodicBackgroundTask(async () => {
      if (stopped || !checksWhileClosed()) return
      // A check that started before the app was hidden keeps the app awake until it ends.
      if (running) await running
      else await checkLiveStreams(getLiveConfiguration())
    })
  }
  if (process.env.IS_ELECTRON) {
    removeLiveListener = window.ftElectron.onTwitchLiveUpdated(applyTwitchLiveStreams)
  } else if (process.env.IS_CAPACITOR) {
    document.addEventListener('visibilitychange', checkWhenVisible)
    // iOS notifications; Android shows them like uploads
    LocalNotifications.addListener('localNotificationActionPerformed', ({ actionId, notification }) => {
      const target = notification?.extra?.twitchLiveTarget
      const checked = getTwitchLiveNotificationTarget(parseTwitchChannelLogin(target?.query?.url), target?.query?.stream)
      if (!checked) return
      capacitorNotificationHistory.markTargetsRead([checked])
      if (actionId !== 'dismiss') openNotificationEntry({ ...checked, read: true })
    }).then(handle => {
      if (stopped) handle.remove()
      else removeTapListener = () => handle.remove()
    })
  }

  return () => {
    stopped = true
    clearTimeout(timer)
    stopConfiguring()
    stopBackgroundChecks?.()
    removeLiveListener?.()
    removeTapListener?.()
    document.removeEventListener('visibilitychange', checkWhenVisible)
  }
}
