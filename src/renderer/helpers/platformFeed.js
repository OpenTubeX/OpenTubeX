import { computed, shallowRef } from 'vue'
import { LocalNotifications } from '@capacitor/local-notifications'

import store from '../store/index'
import { showsSystemNotifications } from '../../notificationModes'
import { getPlatformFetch } from './platformFetch'
import { holdAndroidBackgroundWork } from './androidBackgroundSync.js'
import { waitForPageGestures } from './pageGestures'
import { markAnnouncedFeedItemNotificationsRead, markFeedItemNotificationsRead, markFeedNotificationsRead } from './notificationHistory'
import { isPlatformEnabled } from './platformEnabled'
import {
  applySeenMarks,
  getChangedSeenKeys,
  onRssFeedSeenItemsSynced,
  parseRssFeedSeenItems,
  toRssFeedSeenMarks,
  unwatchMarkedUnseen,
  withNew
} from './rssFeedSeenItems'
import { unwatchExternalMediaMarkedUnseen } from './externalMediaHistory'
import { supportsYtDlp } from './ytDlpCapabilities'
import { forEachConcurrently } from './forEachConcurrently'
import { createFeedCacheMirror, loadMigratedFeedCache } from './feedCacheStore.js'
import { readStored, writeStored } from './deviceStorage.js'
import { createCrossWindowRefresh, storedTimestamp } from './feedRefreshState.js'
import { createFollowedFeedErrors, toFollowedFeedError } from './followedFeedErrors.js'
import { PLATFORM_FEED_CACHE_PREFIX } from '../../feedCache.js'
import {
  findPlatformMetadata,
  getLoadedPlatform,
  getPlatformChannelKey,
  getPlatformItemKey,
  PLATFORM_METADATA
} from '../../platforms/routes'
import { sortNewestFirst } from '../../platforms/normalize.js'
import { findAnnouncedPlatformItems } from './platformFeedNewItems.js'
import { ANNOUNCED_PLATFORM_ITEMS_KEY, readAnnouncedRssFeedItems } from './rssFeedNewItems.js'
import { filterByGroup } from './subscription-groups.js'

/**
 * @import { Platform, PlatformChannel, PlatformItem } from '../../platforms/types'
 * @typedef {'live' | 'videos' | 'clips'} PlatformNotificationType
 * @typedef {{ platform: string, id: string, name: string, url: string, avatar?: string, notifications?: PlatformNotificationType[], dailyVideoLimit?: number | null, showRefreshErrors?: false }} FollowedChannel
 * `notifications` are what the channel notifies about, when missing its live
 * streams, where the app checks for them. `dailyVideoLimit` is how many videos,
 * and how many clips, the feed shows of it per day, `null` for all of them, and
 * the global limit when missing, like that of subscriptions. `showRefreshErrors`
 * is false once the user hid the errors of its refreshes.
 * @typedef {{ live: PlatformItem[], videos: PlatformItem[], clips: PlatformItem[], channelKeys: string[] }} PlatformFeedCache
 * the items, and the channels they were loaded for
 * @typedef {object} PlatformFeedHooks the renderer's own work of a platform
 * @property {() => Promise<unknown> | null} [beforeRefresh] runs before the feed refreshes, which waits for it
 * @property {(channel: FollowedChannel) => void} [onFollow] runs once a channel of the platform is followed
 * @property {(channel: FollowedChannel) => void} [onUnfollow] runs once a channel of the platform is unfollowed
 */

const FILTER_STORAGE_KEY = 'platformFeedFilter'
const MAX_HISTORY_PER_CHANNEL = 300
/**
 * Channels of platforms without batch requests that load at once from one
 * server, and from all servers of a platform, such as PeerTube instances
 */
const CHANNEL_CONCURRENCY = 4
const PLATFORM_CONCURRENCY = 12

/**
 * The hooks of the platforms that have any, which load once the feed needs them.
 * @type {Record<string, () => Promise<PlatformFeedHooks>>}
 */
const PLATFORM_FEED_HOOKS = {
  twitch: async () => (await import('./twitchFollowSync')).twitchPlatformFeedHooks,
  odysee: async () => (await import('./odyseeFollowSync')).odyseePlatformFeedHooks
}

/**
 * @param {string} platformId
 * @returns {Promise<PlatformFeedHooks>}
 */
async function getPlatformFeedHooks(platformId) {
  return Object.hasOwn(PLATFORM_FEED_HOOKS, platformId) ? await PLATFORM_FEED_HOOKS[platformId]() : {}
}

// Other windows refresh the feed too
const lastRefresh = storedTimestamp('platformFeedLastRefresh')
/** The deadline is shared, so that only one window refreshes the feed. */
const nextAutoRefresh = storedTimestamp('platformFeedNextAutoRefresh')
const crossWindowRefresh = createCrossWindowRefresh('platform-feed')

export const loadPlatformFeedNextAutoRefresh = nextAutoRefresh.load
export const setPlatformFeedNextAutoRefresh = nextAutoRefresh.set

/** The cached items of the followed channels, so they show right away after a restart */
export const platformFeed = shallowRef(/** @type {PlatformFeedCache} */ ({ live: [], videos: [], clips: [], channelKeys: [] }))
export const platformFeedLastRefresh = lastRefresh.ref
/** Whether this or another window refreshes the feed */
export const platformFeedRefreshing = crossWindowRefresh.refreshing
const feedErrors = createFollowedFeedErrors()
/** The errors of the channels that failed in their last refresh, by key */
export const platformFeedErrors = feedErrors.errors
/** Whether the user closed the box that lists them */
export const platformFeedErrorsDismissed = feedErrors.dismissed
/** When a window refreshes the feed next on its own */
export const platformFeedNextAutoRefresh = nextAutoRefresh.ref
/** The platform whose items the feed shows, or `all` */
const platformFeedFilter = shallowRef(readStored(FILTER_STORAGE_KEY) ?? 'all')

/** @param {string} platform */
export function setPlatformFeedFilter(platform) {
  platformFeedFilter.value = platform
  writeStored(FILTER_STORAGE_KEY, platform)
}

/** The followed channels whose items the feeds show for the selected subscription group */
export const shownFollowedChannels = computed(() => filterByGroup(getFollowedChannels(), store.getters.getActiveFeedFilter, getPlatformChannelKey))

/** The platforms of the shown channels, in the usual order */
export const shownPlatforms = computed(() => {
  const ids = new Set(shownFollowedChannels.value.map(channel => channel.platform))
  return PLATFORM_METADATA.filter(platform => ids.has(platform.id))
})

/** The filter, or `all` while no shown channel is on its platform */
export const activePlatformFeedFilter = computed(() => {
  return shownPlatforms.value.some(platform => platform.id === platformFeedFilter.value) ? platformFeedFilter.value : 'all'
})

/**
 * The kinds of items that the shown platforms have, which the tabbed view has a
 * tab for each.
 * @type {import('vue').ComputedRef<('videos' | 'live' | 'clips')[]>}
 */
export const platformFeedCategories = computed(() => {
  const platforms = shownPlatforms.value.filter(platform => activePlatformFeedFilter.value === 'all' || platform.id === activePlatformFeedFilter.value)
  return [
    'videos',
    ...(platforms.some(platform => platform.liveStreams) ? /** @type {const} */ (['live']) : []),
    ...(platforms.some(platform => platform.feedClips) ? /** @type {const} */ (['clips']) : [])
  ]
})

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
  platformFeed.value = applyFeedSeenMarks(feed, toRssFeedSeenMarks(store.getters.getRssFeedSeenItems))
  channelHistory = nextHistory
}

/**
 * The cache that earlier versions kept in the local storage
 * @param {any} feed
 * @param {any} storedHistory
 */
function fromLocalStorageCache(feed, storedHistory) {
  const valid = ['live', 'videos', 'clips', 'channelKeys'].every(key => Array.isArray(feed?.[key]))
  return toCacheDocuments(
    valid ? feed : { live: [], videos: [], clips: [], channelKeys: [] },
    storedHistory !== null && typeof storedHistory === 'object' && !Array.isArray(storedHistory) ? storedHistory : {}
  )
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
 * take every channel for new. Loaded by the first call so importing this
 * module does not open the feed-cache datastore when no channels are followed.
 */
let platformFeedCacheLoadPromise = null
/** Whether the cache loaded, also when that failed */
const platformFeedCacheReady = shallowRef(false)
export function loadPlatformFeedCache() {
  platformFeedCacheLoadPromise ??= loadMigratedFeedCache(feedCache, {
    localStorageKeys: ['platformFeed', 'platformFeedHistory'],
    toDocuments: fromLocalStorageCache,
    apply: documents => applyCachedChannels(/** @type {Map<string, PlatformFeedCacheDocument>} */ (documents)),
    save: savePlatformFeedCache
  }).finally(() => { platformFeedCacheReady.value = true })
  return platformFeedCacheLoadPromise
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
 * Platforms like PeerTube find channels regardless of the case of their IDs,
 * so a channel followed by its address can differ in case from the one in
 * search results.
 * @param {string} platform
 * @param {string} id
 */
function followLookupKey(platform, id) {
  return getPlatformChannelKey({ platform, id: findPlatformMetadata(platform)?.caseInsensitiveIds ? id.toLowerCase() : id })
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
 * The followed channels by key, also those on platforms the user doesn't use right now.
 * @param {(channel: FollowedChannel) => string | null | undefined} getId
 */
function followedChannelsBy(getId) {
  const channels = /** @type {Map<string, FollowedChannel>} */ (new Map())
  for (const channel of supportsPlatformFollows ? store.getters.getFollowedChannels : []) {
    const id = getId(channel)
    const key = id && getPlatformChannelKey({ platform: channel.platform, id })
    if (key && !channels.has(key)) channels.set(key, channel)
  }
  return channels
}

const followedChannelsById = computed(() => followedChannelsBy(channel => channel.id))
/** Only read once the platforms have loaded, as nothing tells it when they do */
const followedChannelsByAddress = computed(() => followedChannelsBy(channel => getLoadedPlatform(channel.platform)?.parseChannelUrl(channel.url)))

/**
 * The followed channel that an ID from a channel's address or an earlier lookup
 * belongs to, also on a platform the user doesn't use right now.
 * @param {string} platformId
 * @param {string} id
 * @returns {FollowedChannel | undefined}
 */
export function findFollowedChannel(platformId, id) {
  const key = getPlatformChannelKey({ platform: platformId, id })
  return followedChannelsById.value.get(key) ?? (getLoadedPlatform(platformId) ? followedChannelsByAddress.value.get(key) : undefined)
}

/** What a followed channel can notify about, in the order they show */
export const PLATFORM_NOTIFICATION_TYPES = /** @type {const} */ (['live', 'videos', 'clips'])

/**
 * What the channels of a platform notify about until the user chooses. Only
 * platforms with `liveNotifications` announce live streams.
 * @param {string} platform
 * @returns {readonly PlatformNotificationType[]}
 */
function getDefaultNotifications(platform) {
  return findPlatformMetadata(platform)?.liveNotifications ? ['live'] : []
}

/**
 * What turning on the notifications of a channel starts with: its live
 * streams, which also show without a refresh of the feed, or else its uploads.
 * @param {string} platform
 * @returns {PlatformNotificationType}
 */
export function getMainNotificationType(platform) {
  return getDefaultNotifications(platform)[0] ?? 'videos'
}

/**
 * What a followed channel notifies about.
 * @param {FollowedChannel} channel
 * @returns {readonly PlatformNotificationType[]}
 */
export function getPlatformChannelNotifications(channel) {
  return Array.isArray(channel.notifications) ? channel.notifications : getDefaultNotifications(channel.platform)
}

/**
 * @param {{ platform: string, id: string }[]} channels
 * @param {(channel: FollowedChannel) => FollowedChannel} edit
 * @returns {Promise<boolean>} whether it was saved
 */
async function editFollowedChannels(channels, edit) {
  const keys = new Set(channels.map(getPlatformChannelKey))
  const saved = await store.dispatch('updateFollowedChannels', followed => (
    followed.map((/** @type {FollowedChannel} */ channel) => keys.has(getPlatformChannelKey(channel)) ? edit(channel) : channel)
  ))
  return saved !== false
}

/**
 * Changes what followed channels notify about. The default isn't saved, so
 * the channels follow a later change of it.
 * @param {{ platform: string, id: string }[]} channels
 * @param {(notifications: readonly PlatformNotificationType[]) => readonly PlatformNotificationType[]} update
 */
export async function updatePlatformChannelNotifications(channels, update) {
  let announces = false
  const saved = await editFollowedChannels(channels, (channel) => {
    const updated = update(getPlatformChannelNotifications(channel))
    const types = PLATFORM_NOTIFICATION_TYPES.filter(type => updated.includes(type))
    // Another setting turns the notifications about live streams off
    announces ||= types.some(type => type !== 'live' || store.getters.getTwitchLiveNotifications)
    const defaults = getDefaultNotifications(channel.platform)
    const isDefault = types.length === defaults.length && defaults.every(type => types.includes(type))
    const { notifications: _, ...rest } = channel
    return isDefault ? rest : { ...rest, notifications: types }
  })
  if (process.env.IS_CAPACITOR && saved && announces) requestCapacitorNotificationPermission()
  return saved
}

/**
 * Sets how many videos, and how many clips, the feed shows of followed channels per day.
 * @param {{ platform: string, id: string }[]} channels
 * @param {number | null | undefined} limit `null` for all, `undefined` for the global limit
 */
export function updatePlatformChannelDailyLimit(channels, limit) {
  return editFollowedChannels(channels, ({ dailyVideoLimit: _, ...rest }) => (
    limit === undefined ? rest : { ...rest, dailyVideoLimit: limit }
  ))
}

/**
 * Whether the feed lists the errors of followed channels. Listing them is the default, which isn't saved.
 * @param {{ platform: string, id: string }[]} channels
 * @param {boolean} shown
 */
export function updatePlatformChannelRefreshErrors(channels, shown) {
  return editFollowedChannels(channels, ({ showRefreshErrors: _, ...rest }) => (
    shown ? rest : { ...rest, showRefreshErrors: false }
  ))
}

/**
 * What some channels' items add to their channel, such as the IDs for its
 * history, in the order of the items. Grouping them once keeps thousands of
 * channels from each scanning every item.
 * @template T
 * @param {PlatformItem[]} items
 * @param {ReadonlySet<string>} channelKeys
 * @param {(item: PlatformItem) => T[]} valuesOf
 * @returns {Map<string, T[]>} by channel key
 */
function groupByChannel(items, channelKeys, valuesOf) {
  /** @type {Map<string, T[]>} */
  const byChannel = new Map()
  for (const item of items) {
    const key = itemChannelKey(item)
    if (!channelKeys.has(key)) continue
    const values = byChannel.get(key)
    if (values) values.push(...valuesOf(item))
    else byChannel.set(key, valuesOf(item))
  }
  return byChannel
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
  const idsByChannel = groupByChannel(items, new Set(channelKeys), item => item.archiveId ? [item.id, item.archiveId] : [item.id])
  for (const channelKey of channelKeys) {
    history[channelKey] = [...new Set([...idsByChannel.get(channelKey) ?? [], ...history[channelKey] ?? []])].slice(0, MAX_HISTORY_PER_CHANNEL)
  }
  // Saved with the items
  channelHistory = history
  return reconciled
}

/**
 * Clips come from viewers, so only live streams and uploads are new.
 * @param {PlatformFeedCache} feed
 * @param {import('./rssFeedSeenItems').RssFeedSeenMarks} marks whether each marked item is seen
 * @returns {PlatformFeedCache} `feed` itself when no item changed
 */
function applyFeedSeenMarks(feed, marks) {
  const live = applySeenMarks(feed.live, marks, getPlatformItemKey)
  const videos = applySeenMarks(feed.videos, marks, getPlatformItemKey)
  return live === feed.live && videos === feed.videos ? feed : { ...feed, live, videos }
}

/**
 * @param {PlatformItem[]} items
 * @param {boolean} seen
 */
export function setPlatformItemsSeen(items, seen) {
  const { live, videos } = platformFeed.value
  const changedKeys = getChangedSeenKeys(items, [...live, ...videos], seen, getPlatformItemKey)
  if (changedKeys.length === 0) return
  store.dispatch('mergeRssFeedSeenItems', { keys: changedKeys, seen }).catch((error) => {
    console.error('Failed to save the seen platform items', error)
  })
  setFeed(applyFeedSeenMarks(platformFeed.value, new Map(changedKeys.map(key => [key, seen]))))
}

// Marks also change in other windows and with syncs
store.watch((_, getters) => getters.getRssFeedSeenItems, (value) => {
  const feed = applyFeedSeenMarks(platformFeed.value, toRssFeedSeenMarks(value))
  if (feed !== platformFeed.value) setFeed(feed)
})

// Seeing live streams sees their news, also when a device without it saw
// them. Marks from this window, other windows, and syncs all arrive as
// changes, whose keys name the streams, which may have ended since.
store.subscribe(({ type, payload }) => {
  if (type !== 'applySeenMarkChanges' || payload?.setting !== 'rssFeedSeenItems') return
  // By the marks that win, as an older change can arrive after a newer one
  const marks = toRssFeedSeenMarks(store.getters.getRssFeedSeenItems)
  const seen = new Set(parseRssFeedSeenItems(payload.changes?.upserts).map(({ key }) => key).filter(key => marks.get(key) === true))
  if (seen.size === 0) return
  markFeedNotificationsRead({
    liveStreams: [...seen]
      .map(key => ({ platform: key.slice(0, key.indexOf(':')), id: key.slice(key.indexOf('\n') + 1) }))
      .filter(({ platform }) => findPlatformMetadata(platform)?.liveNotifications)
  })
  // And the news of the videos and clips announced, also when they left the feed since
  const announcedUrls = readAnnouncedRssFeedItems(ANNOUNCED_PLATFORM_ITEMS_KEY).filter(({ key }) => seen.has(key)).map(({ url }) => url)
  const urls = new Set([
    ...[...platformFeed.value.videos, ...platformFeed.value.clips].filter(item => seen.has(getPlatformItemKey(item))).map(item => item.url),
    ...announcedUrls
  ])
  if (urls.size > 0 && (process.env.IS_ELECTRON || process.env.IS_CAPACITOR)) {
    markAnnouncedFeedItemNotificationsRead(announcedUrls)
    markFeedItemNotificationsRead([...urls]).catch(error => console.error('Failed to mark the notifications of seen platform items read', error))
  }
})

/**
 * As with RSS items, an unseen mark after an upload was last saved as watched
 * unmarks it as watched. Live streams have no watched state, so only the
 * uploads count.
 * @param {PlatformItem[]} videos
 * @param {import('./rssFeedSeenItems').RssFeedSeenItem[]} entries
 */
function unwatchUploadsMarkedUnseen(videos, entries) {
  unwatchMarkedUnseen(videos, entries, getPlatformItemKey, (url, unseenAt) => unwatchExternalMediaMarkedUnseen(store, url, unseenAt))
}

onRssFeedSeenItemsSynced(entries => unwatchUploadsMarkedUnseen(platformFeed.value.videos, entries))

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
 * @returns {Promise<boolean>} once the items are cached, whether that worked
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
 * Updates the live streams of some of a platform's channels, which the app can
 * check more often than the rest, as it does for the live notifications.
 * @param {string} platformId
 * @param {PlatformItem[]} live the live streams of the checked channels
 * @param {string[]} channelIds the checked channels. The others keep their
 * streams, as with those whose notifications are off.
 */
export async function applyPlatformLiveStreams(platformId, live, channelIds) {
  await loadPlatformFeedCache()
  // A check that ends after the platform was turned off keeps the cached streams, and with them their new marks
  if (!isPlatformEnabled(platformId)) return
  const followedKeys = new Set(getFollowedChannels().filter(channel => channel.platform === platformId).map(getPlatformChannelKey))
  const keys = new Set(channelIds.map(id => getPlatformChannelKey({ platform: platformId, id })).filter(key => followedKeys.has(key)))
  // Channels that never loaded start comparing when their uploads load
  const loadedKeys = [...keys].filter(key => Array.isArray(channelHistory[key]))
  const checkedLive = live.filter(stream => keys.has(itemChannelKey(stream)))
  const current = platformFeed.value
  await setFeed({
    ...current,
    live: sortLive([
      // Streams of unfollowed channels go too
      ...current.live.filter(item => item.platform !== platformId || (followedKeys.has(itemChannelKey(item)) && !keys.has(itemChannelKey(item)))),
      ...reconcileNewItems(checkedLive, loadedKeys)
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
function platformFeedNeedsRefresh() {
  const followed = getFollowedChannels()
  if (followed.length === 0) return false
  if (!refreshedHere && (store.getters.getFetchSubscriptionsAutomatically || platformFeedLastRefresh.value === null)) return true
  return platformFeedMissesChannels()
}

/**
 * Whether followed channels have no cached items yet
 * @param {ReadonlySet<string>} [skipped] channels that don't count, by key
 */
function platformFeedMissesChannels(skipped = new Set()) {
  const cached = new Set(platformFeed.value.channelKeys)
  return getFollowedChannels().some((channel) => {
    const key = getPlatformChannelKey(channel)
    return !cached.has(key) && !skipped.has(key)
  })
}

/**
 * Whether the feed loads or is about to, as its cache loads first and channels
 * followed during a refresh load after it. Until then, it can't tell whether
 * it is empty.
 */
export const platformFeedLoading = computed(() => platformFeedRefreshing.value || (
  getFollowedChannels().length > 0 &&
  (!platformFeedCacheReady.value || (crossWindowRefresh.checkPending.value && platformFeedMissesChannels()))
))

/**
 * Changes only when channels are followed or unfollowed, not with their
 * settings, so that hiding the errors of a channel doesn't refresh the feed.
 */
export const followedChannelsIdentity = computed(() => getFollowedChannels().map(getPlatformChannelKey).join('\n'))

/**
 * Loads the feed when its cached items don't cover the followed channels.
 */
export async function refreshPlatformFeedIfNeeded() {
  if (getFollowedChannels().length === 0) return
  await loadPlatformFeedCache()
  if (!platformFeedNeedsRefresh()) return
  if (!platformFeedRefreshing.value) {
    refreshPlatformFeed()
    return
  }
  // The running refresh, also one of another window, counts as the startup
  // one, which keeps a canceled refresh canceled
  refreshedHere = true
  // It loads the channels that were followed when it started, so the feed
  // checks again once it ends. Channels that it or a later one tried to load
  // and failed don't refresh the feed again.
  crossWindowRefresh.checkWhenIdle((attempted) => {
    if (platformFeedMissesChannels(attempted)) refreshPlatformFeed()
  })
}

/**
 * Channels can be renamed and change their avatar. The followed channels are
 * identified by their ID, so they keep their place.
 * @param {PlatformChannel[]} channels
 * @param {Map<string, number | undefined>} forgottenBefore how often the channels were forgotten when the refresh took them
 */
async function updateChannelDetails(channels, forgottenBefore) {
  const current = new Map(channels.map(channel => [getPlatformChannelKey(channel), channel]))
  const update = (/** @type {FollowedChannel} */ channel) => {
    const key = getPlatformChannelKey(channel)
    const next = current.get(key)
    // Channels followed again since keep the details of that follow
    if (!next || timesForgotten.get(key) !== forgottenBefore.get(key)) return channel
    // A response without the avatar keeps the known one
    const { platform, id, name, url, avatar, ...settings } = channel
    return { ...toFollowedChannel({ ...next, avatar: next.avatar || avatar }), ...settings }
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
export function toFollowedChannel({ platform, id, name, url, avatar }) {
  return { platform, id, name, url, ...(avatar ? { avatar } : {}) }
}

/**
 * The server a channel's requests go to, as far as its web page tells. All
 * channels of most platforms share one.
 * @param {FollowedChannel} channel
 */
function channelServer(channel) {
  return URL.parse(channel.url)?.hostname ?? ''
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

/** Marks the clips in a channel's history, and that its clips loaded */
const CLIP_HISTORY_PREFIX = 'clip:'

/**
 * Remembers the clips of channels whose clips loaded, so that a clip that
 * leaves a channel's top clips and returns isn't announced again.
 * @param {Set<string>} channelKeys
 * @param {PlatformItem[]} clips
 */
function recordClipHistory(channelKeys, clips) {
  if (channelKeys.size === 0) return
  const byChannel = groupByChannel(clips, channelKeys, item => [CLIP_HISTORY_PREFIX + item.id])
  const history = { ...channelHistory }
  for (const key of channelKeys) {
    history[key] = [...new Set([...byChannel.get(key) ?? [], CLIP_HISTORY_PREFIX, ...history[key] ?? []])].slice(0, MAX_HISTORY_PER_CHANNEL)
  }
  // Saved with the items
  channelHistory = history
}

/**
 * The new videos and clips to announce of the loaded channels whose
 * notifications include them.
 * @param {FollowedChannel[]} channels the loaded channels, as followed now, as their notifications can change during the refresh
 * @param {{ videos: PlatformItem[], clips: PlatformItem[] }} loaded their loaded videos and clips
 * @param {PlatformFeedCache} previous the feed before the refresh
 * @param {Record<string, string[]>} historyBefore the channels' history before the refresh
 * @param {Set<string>} clipKeys the channels whose clips loaded
 * @returns {import('./platformFeedNotifications').PlatformAnnouncement[]}
 */
function findAnnouncements(channels, loaded, previous, historyBefore, clipKeys) {
  if (!(process.env.IS_ELECTRON || process.env.IS_CAPACITOR) || store.getters.getNotificationMode === 'off') return []
  const announcing = channels.flatMap((channel) => {
    const notifications = getPlatformChannelNotifications(channel)
    const key = getPlatformChannelKey(channel)
    const types = /** @type {const} */ (['videos', 'clips']).filter(type => notifications.includes(type) && (type === 'videos' || clipKeys.has(key)))
    return types.length > 0 ? [{ channel, key, types }] : []
  })
  if (announcing.length === 0) return []
  const keys = new Set(announcing.map(({ key }) => key))
  const byChannel = (/** @type {PlatformItem[]} */ items) => groupByChannel(items, keys, item => [item])
  const lists = {
    videos: { loaded: byChannel(loaded.videos), previous: byChannel(previous.videos) },
    clips: { loaded: byChannel(loaded.clips), previous: byChannel(previous.clips) }
  }
  const marks = toRssFeedSeenMarks(store.getters.getRssFeedSeenItems)
  const isMarked = (/** @type {PlatformItem} */ item) => marks.get(getPlatformItemKey(item)) !== undefined
  return announcing.flatMap(({ channel, key, types }) => types.flatMap((type) => {
    const history = historyBefore[key]
    // The history also lists the videos that recorded live streams, which
    // become videos once the streams end, so only the previous videos count
    const knownIds = type === 'videos'
      ? (Array.isArray(history) ? new Set() : null)
      : (history?.includes(CLIP_HISTORY_PREFIX)
          ? new Set(history.filter(id => id.startsWith(CLIP_HISTORY_PREFIX)).map(id => id.slice(CLIP_HISTORY_PREFIX.length)))
          : null)
    return findAnnouncedPlatformItems(lists[type].loaded.get(key) ?? [], lists[type].previous.get(key) ?? [], knownIds, { newerOnly: type === 'videos', isMarked })
      .map(item => ({ channel, item, type, key: getPlatformItemKey(item) }))
  }))
}

/**
 * Announces new videos and clips without holding up the refresh, but keeps a
 * hidden Android app running until they are announced.
 * @param {import('./platformFeedNotifications').PlatformAnnouncement[]} announcements
 */
function announce(announcements) {
  if (announcements.length === 0) return
  const releaseBackgroundHold = holdAndroidBackgroundWork()
  import('./platformFeedNotifications.js')
    .then(({ announcePlatformItems }) => announcePlatformItems(announcements))
    .then((announced) => {
      // Items seen, also through a sync, while their news was on its way
      const marks = toRssFeedSeenMarks(store.getters.getRssFeedSeenItems)
      const seenUrls = announced.filter(({ key }) => marks.get(key) === true).map(({ item }) => item.url)
      if (seenUrls.length === 0) return
      markAnnouncedFeedItemNotificationsRead(seenUrls)
      return markFeedItemNotificationsRead(seenUrls)
    })
    .catch(error => console.error('Failed to announce new platform items', error))
    .finally(releaseBackgroundHold)
}

/**
 * @param {FollowedChannel} channel
 * @param {unknown} error
 */
function toChannelError(channel, error) {
  return toFollowedFeedError(error, `${channel.name} (${getPlatformChannelKey(channel)})`, {
    category: 'platform feed',
    backend: findPlatformMetadata(channel.platform)?.name ?? channel.platform
  })
}

/**
 * Loads the live streams, uploads and clips of every followed channel, or only
 * of some to retry them, which doesn't count as a refresh of the feed. Channels
 * that fail keep their previous items.
 * @param {{ onlyKeys?: ReadonlySet<string> | null }} [options] `onlyKeys` are the keys of the retried channels
 */
export async function refreshPlatformFeed({ onlyKeys = null } = {}) {
  const getRefreshedChannels = () => onlyKeys === null
    ? getFollowedChannels()
    : getFollowedChannels().filter(channel => onlyKeys.has(getPlatformChannelKey(channel)))
  const refresh = crossWindowRefresh.start()
  const { signal } = refresh
  // Keep a hidden Android app running until the refresh ends
  const releaseBackgroundHold = holdAndroidBackgroundWork()
  // Named before the platforms sync, so that windows waiting for a refresh
  // canceled meanwhile don't start another one for channels that failed before
  refresh.attempt(getRefreshedChannels().map(getPlatformChannelKey))
  /**
   * Channels whose items were removed while the refresh loaded them
   * @type {string[]}
   */
  let removed
  let finished = false
  try {
    // Channels followed or unfollowed on the platforms, such as with a Twitch account, come in first.
    // Their sync is optional, so the feed still refreshes the local follows without it.
    await Promise.all(Object.keys(PLATFORM_FEED_HOOKS).filter(id => onlyKeys === null && isPlatformEnabled(id)).map(async platformId => {
      try {
        await (await getPlatformFeedHooks(platformId)).beforeRefresh?.()
      } catch (error) {
        console.error(`Failed to sync the channels followed on ${platformId}`, error)
      }
    }))
    if (signal.aborted) return
    const followed = getRefreshedChannels()
    refresh.attempt(followed.map(getPlatformChannelKey))
    const forgottenBefore = new Map(followed.map(channel => [getPlatformChannelKey(channel), timesForgotten.get(getPlatformChannelKey(channel))]))
    const { getPlatform } = await import('../../platforms/index')
    if (signal.aborted) return
    /** @type {Map<string, FollowedChannel[]>} */
    const byPlatform = new Map()
    /** @type {Map<string, import('./followedFeedErrors').FollowedFeedError>} */
    const failed = new Map()
    for (const channel of followed) {
      if (!getPlatform(channel.platform)) {
        failed.set(getPlatformChannelKey(channel), toChannelError(channel, new Error(`Unknown platform ${channel.platform}`)))
        continue
      }
      const channels = byPlatform.get(channel.platform)
      if (channels) channels.push(channel)
      else byPlatform.set(channel.platform, [channel])
    }
    /** @type {PlatformItem[]} */
    const items = []
    /** @type {PlatformItem[]} */
    const clips = []
    /** @type {PlatformChannel[]} */
    const details = []
    /** Channels whose other items loaded, but not their clips */
    const failedClips = new Set()
    /** Channels of platforms whose feed has clips */
    const clipChannels = new Set()
    await Promise.all([...byPlatform].map(async ([platformId, channels]) => {
      const platform = /** @type {Platform} */ (getPlatform(platformId))
      if (platform.getFeed) {
        try {
          const result = await platform.getFeed(getPlatformFetch(platform.id), channels, signal)
          if (findPlatformMetadata(platform.id)?.feedClips) {
            channels.forEach(channel => clipChannels.add(getPlatformChannelKey(channel)))
          }
          items.push(...result.items)
          clips.push(...result.clips)
          details.push(...result.channels)
          for (const channel of channels) {
            if (result.failed?.has(channel.id)) failed.set(getPlatformChannelKey(channel), toChannelError(channel, result.failed.get(channel.id)))
          }
          for (const id of result.failedClips ?? []) failedClips.add(getPlatformChannelKey({ platform: platform.id, id }))
        } catch (error) {
          if (!signal.aborted) console.error(`Failed to refresh the ${platform.name} channels`, error)
          channels.forEach(channel => failed.set(getPlatformChannelKey(channel), toChannelError(channel, error)))
        }
        return
      }
      const limits = { limit: PLATFORM_CONCURRENCY, perGroup: CHANNEL_CONCURRENCY, group: channelServer }
      await forEachConcurrently(channels, signal, async (channel) => {
        try {
          items.push(...await loadChannelItems(platform, channel, signal))
        } catch (error) {
          if (!signal.aborted) console.error('Failed to refresh the %s channel %s', platform.name, channel.id, error)
          failed.set(getPlatformChannelKey(channel), toChannelError(channel, error))
        }
      }, limits)
    }))
    await loadPlatformFeedCache()
    // Publishing the items during a tab swipe would make it stutter
    await waitForPageGestures(signal)
    if (signal.aborted) return

    if (onlyKeys === null) refreshedHere = true
    // Channels unfollowed during the refresh stay removed, with their items and history,
    // and the ones followed again meanwhile keep the items loaded for that follow
    const stillFollowed = new Set(getFollowedChannels().map(getPlatformChannelKey)
      .filter(key => timesForgotten.get(key) === forgottenBefore.get(key)))
    removed = followed.map(getPlatformChannelKey).filter(key => timesForgotten.get(key) !== forgottenBefore.get(key))
    const loadedKeys = followed.map(getPlatformChannelKey).filter(key => !failed.has(key) && stillFollowed.has(key))
    const loaded = new Set(loadedKeys)
    // The feed shows the avatars of the followed channels, so the cache doesn't keep them for each item
    const ofLoadedChannels = (/** @type {PlatformItem[]} */ list) => list
      .filter(item => loaded.has(itemChannelKey(item)))
      .map(({ authorAvatar, ...item }) => item)
    const previous = platformFeed.value
    const historyBefore = channelHistory
    const { live, videos } = splitLoadedItems(ofLoadedChannels(items), loadedKeys)
    const loadedClips = ofLoadedChannels(clips)
    const clipKeys = new Set(loadedKeys.filter(key => clipChannels.has(key) && !failedClips.has(key)))
    const announcements = findAnnouncements(getFollowedChannels().filter(channel => loaded.has(getPlatformChannelKey(channel))),
      { videos, clips: loadedClips }, previous, historyBefore, clipKeys)
    recordClipHistory(clipKeys, loadedClips)
    // Uploads can be marked on another device before they load here
    unwatchUploadsMarkedUnseen(videos, parseRssFeedSeenItems(store.getters.getRssFeedSeenItems))
    // Channels whose clips failed keep the ones they had
    const keptClips = platformFeed.value.clips.filter(item => failedClips.has(itemChannelKey(item)))
    const saved = replaceChannelItems(loaded, { live, videos, clips: [...loadedClips, ...ofLoadedChannels(keptClips)] })
    announce(announcements)
    feedErrors.set(new Map([
      // A retry keeps the errors of the other channels
      ...[...platformFeedErrors.value].filter(([key]) => onlyKeys !== null && !onlyKeys.has(key)),
      ...[...failed].filter(([key]) => stillFollowed.has(key))
    ]))
    if (onlyKeys === null) {
      // Not when every channel failed
      if (followed.length === 0 || followed.some(channel => !failed.has(getPlatformChannelKey(channel)))) lastRefresh.set(Date.now())
      const interval = getPlatformFeedAutoRefreshInterval()
      setPlatformFeedNextAutoRefresh(interval > 0 ? Date.now() + interval : null)
    }
    await updateChannelDetails(details, forgottenBefore)
    // A hidden Android app keeps running until the items are written. The
    // windows that wait for the refresh load what it couldn't cache.
    finished = await saved
  } finally {
    releaseBackgroundHold()
    refresh.end(finished)
  }
  if (!signal.aborted) await loadRemovedChannels(refresh, removed)
}

/**
 * Loads the channels whose items a refresh removed while it loaded them, once
 * no refresh runs. They are followed again, or still, when their unfollow
 * couldn't be saved. Only the refreshes that start once it ended count as
 * their attempt. The refresh and the ones that ran with it loaded an earlier
 * follow, or started while they weren't followed. A cancel in any window after
 * the refresh started skips the load.
 * @param {ReturnType<typeof crossWindowRefresh.start>} refresh the refresh that ended
 * @param {string[]} keys
 */
async function loadRemovedChannels(refresh, keys) {
  const missing = (/** @type {ReadonlySet<string>} */ attempted) => {
    const cached = new Set(platformFeed.value.channelKeys)
    const followed = new Set(getFollowedChannels().map(getPlatformChannelKey))
    return keys.some(key => followed.has(key) && !cached.has(key) && !attempted.has(key))
  }
  if (!missing(new Set())) return
  /** @type {Promise<void> | undefined} */
  let replacement
  // The windows check one at a time, so that only one of them loads the channels
  await refresh.checkWhenIdle((attempted) => {
    if (missing(attempted)) replacement = refreshPlatformFeed()
  })
  await replacement
}

/**
 * Stops the running refreshes of every window. Their channels keep their
 * previous items.
 */
export const cancelPlatformFeedRefresh = crossWindowRefresh.cancel

/** Thrown for input that is no channel address of a supported platform */
export class PlatformChannelInputError extends Error {}

/**
 * @param {string} platformId
 * @param {string} id the channel's ID, or one from the address of one of its pages
 * @returns {Promise<{ channel: FollowedChannel, followed: boolean } | null>} null for
 * unknown channels, `followed` is false when the channel was followed already
 */
export async function followPlatformChannel(platformId, id) {
  const { getPlatform } = await import('../../platforms/index')
  const platform = getPlatform(platformId)
  if (!platform) throw new PlatformChannelInputError('Unknown platform')
  // Loaded before the follow is saved, so a saved follow always reaches the platform
  const hooks = await getPlatformFeedHooks(platformId)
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
      await loadPlatformFeedCache()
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
      if (!saved) await forgetChannels([key])
    }
    if (!saved) throw new Error('The channel could not be saved')
  } finally {
    releaseBackgroundHold()
  }
  hooks.onFollow?.(followedChannel)
  // The streams of followed channels are announced
  if (process.env.IS_CAPACITOR && findPlatformMetadata(platformId)?.liveNotifications && store.getters.getTwitchLiveNotifications) {
    requestCapacitorNotificationPermission()
  }
  return { channel: followedChannel, followed: true }
}

/**
 * @param {{ platform: string, id: string }} channel
 */
export async function unfollowPlatformChannel(channel) {
  const key = getPlatformChannelKey(channel)
  const followedChannel = getFollowedChannels().find(entry => getPlatformChannelKey(entry) === key) ??
    { platform: channel.platform, id: channel.id, name: channel.id, url: '' }
  // Loaded before the unfollow is saved, so a saved unfollow always reaches the platform
  const hooks = await getPlatformFeedHooks(channel.platform)
  // Forgotten once the setting changes, like channels unfollowed elsewhere
  const saved = await store.dispatch('updateFollowedChannels', followed => followed.filter(entry => getPlatformChannelKey(entry) !== key))
  if (saved === false) return
  hooks.onUnfollow?.(followedChannel)
}

/** How often the cached items of each channel were removed, so that refreshes don't bring back older ones */
const timesForgotten = new Map()

/**
 * Removes the cached items of channels, their history and errors, so that following
 * them again starts over. Together, as each removal goes through the whole feed.
 * @param {string[]} keys
 */
async function forgetChannels(keys) {
  for (const key of keys) timesForgotten.set(key, (timesForgotten.get(key) ?? 0) + 1)
  feedErrors.set(new Map([...platformFeedErrors.value].filter(([key]) => !keys.includes(key))))
  await loadPlatformFeedCache()
  const history = { ...channelHistory }
  for (const key of keys) delete history[key]
  channelHistory = history
  return replaceChannelItems(new Set(keys), { live: [], videos: [], clips: [] }, false)
}

// Channels also get unfollowed in other windows and on other devices, whose
// changes arrive through settings sync
store.watch((_, getters) => getters.getFollowedChannels, (channels, previous) => {
  const followed = new Set(channels.map(getPlatformChannelKey))
  const unfollowed = (previous ?? []).map(getPlatformChannelKey).filter((/** @type {string} */ key) => !followed.has(key))
  if (unfollowed.length > 0) forgetChannels(unfollowed)
})

export async function requestCapacitorNotificationPermission() {
  // In-app only shows no system notifications, so it needs no permission.
  if (!showsSystemNotifications(store.getters.getNotificationMode)) return false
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
