import { computed, shallowRef } from 'vue'

import store from '../store/index'
import i18n from '../i18n/index'
import { startProgressBarOperation } from './progressBar'
import { shouldShowProgressStartToast } from './progressPresentation'
import { showToastOnAllTabs } from './utils'
import { appFetch, appFetchAllowingHttp } from './appFetch'
import { sanitizeRequestErrorMessage } from './api/requestDiagnostics.js'
import { supportsYtDlp } from './ytDlpCapabilities'
import {
  applySeenMarks,
  getChangedSeenKeys,
  onRssFeedSeenItemsSynced,
  parseRssFeedSeenItems,
  toRssFeedSeenMarks,
  unwatchMarkedUnseen
} from './rssFeedSeenItems'
import { unwatchExternalMediaMarkedUnseen } from './externalMediaHistory'
import { holdAndroidBackgroundWork } from './androidBackgroundSync.js'
import { waitForPageGestures } from './pageGestures'
import { compareFeedItems, decodeRssFeed, parseRssFeed } from './rssFeedParser.js'
import { createFeedCacheMirror, loadMigratedFeedCache } from './feedCacheStore.js'
import { readStored, writeStored } from './deviceStorage.js'
import { createCrossWindowRefresh, storedTimestamp } from './feedRefreshState.js'
import { createFollowedFeedErrors, toFollowedFeedError } from './followedFeedErrors.js'
import { forEachConcurrently } from './forEachConcurrently.js'
import { RSS_FEED_CACHE_PREFIX } from '../../feedCache.js'
import { normalizeHttpUrl, withRequestTimeout } from '../../sharedUtils.js'
import { isBrowserCheckResponse, PlatformBrowserCheckError } from '../../platforms/browserCheck.js'
import { readLimitedBytes } from '../../platforms/request.js'
import { findAnnouncedRssFeedItems, readAnnouncedRssFeedItems } from './rssFeedNewItems.js'
import { filterByGroup } from './subscription-groups.js'
import { fetchPodcastChapters, toMediaChapters } from './podcasts.js'

const FETCH_TIMEOUT_MS = 15_000
// Far above any real feed, but stops a pasted media file from filling the memory
const MAX_FEED_BYTES = 50 * 1024 * 1024
/**
 * Feeds that load at once from one server, such as an RSSHub instance, and
 * from all servers. The browser queues further requests to a server, which
 * would count towards their timeout.
 */
const SERVER_CONCURRENCY = 4
const FEED_CONCURRENCY = 12

/**
 * @typedef {{ url: string, title: string, avatar?: string, notifications?: boolean }} RssFeed
 * `notifications` announces the feed's new items, off when missing
 * @typedef {{
 *   id: string,
 *   url: string,
 *   title: string,
 *   author: string,
 *   thumbnail: string,
 *   published: number | null,
 *   feedUrl: string,
 *   duration?: number,
 *   enclosure?: boolean,
 *   isNew?: boolean,
 *   description?: string,
 *   chapters?: { startSeconds: number, title: string, image?: string }[],
 *   chaptersUrl?: string
 * }} RssFeedItem
 */

export { parseRssFeed }

/**
 * The creator of an RSSHub feed, in the shape of yt-dlp metadata for the
 * creator avatar lookup. RSSHub instances run on any host, so this only
 * applies to feeds that RSSHub generated.
 * @param {string} feedUrl the address of a fetched feed
 */
function getRssHubCreator(feedUrl) {
  const channel = new URL(feedUrl).pathname.match(/^\/twitch\/(?:video|live|schedule)\/([a-zA-Z0-9_]{1,25})(?:\/|$)/)?.[1].toLowerCase()
  return channel ? { webpage_url: `https://www.twitch.tv/${channel}`, channel } : null
}

/**
 * @param {string} url
 * @param {AbortSignal} [signal]
 */
export async function fetchRssFeed(url, signal) {
  const response = await appFetchAllowingHttp(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    // Capacitor would decode the body as UTF-8 otherwise.
    responseType: 'arraybuffer',
    signal: withRequestTimeout(signal, FETCH_TIMEOUT_MS)
  })
  if (!response.ok) {
    if (await isBrowserCheckResponse(response)) throw new PlatformBrowserCheckError('rss', url)
    throw new Error(`Feed returned HTTP ${response.status}`)
  }
  // `text()` always decodes UTF-8, but older feeds use other encodings.
  const source = decodeRssFeed(await readLimitedBytes(response, MAX_FEED_BYTES), response.headers.get('content-type'))
  return parseRssFeed(source, url, response.url || url)
}

const FILTER_STORAGE_KEY = 'rssFeedFilter'
const MAX_SEEN_HISTORY_PER_FEED = 500

/**
 * @returns {import('./rssFeedSeenItems').RssFeedSeenMarks} whether each marked item is seen
 */
function loadRssFeedSeenMarks() {
  return toRssFeedSeenMarks(store.getters.getRssFeedSeenItems)
}

/**
 * @param {RssFeedItem[]} items
 * @param {import('./rssFeedSeenItems').RssFeedSeenMarks} marks whether each marked item is seen
 */
function applyItemSeenMarks(items, marks) {
  return applySeenMarks(items, marks, getRssFeedItemKey)
}

/**
 * The cache keeps a document for each feed with its last loaded items, so that
 * they show right away after a restart and stay when their feed fails to
 * refresh, and its seen history, see `seenHistory`.
 * @typedef {{ items: RssFeedItem[], seen?: string[] }} RssFeedCacheDocument
 */
const feedCache = createFeedCacheMirror(RSS_FEED_CACHE_PREFIX, (changes) => {
  if (changes === null) {
    // The cache was cleared, so every feed loads again
    rssFeedItems.value = []
    seenHistory = new Map()
    refreshedFeedUrls = new Set()
  } else {
    applyCachedFeeds(/** @type {Map<string, RssFeedCacheDocument | null>} */ (changes))
  }
})

/**
 * Takes over the cached feeds that loaded or that other windows changed.
 * @param {Map<string, RssFeedCacheDocument | null>} documents by feed URL, `null` for removed feeds
 */
function applyCachedFeeds(documents) {
  const items = rssFeedItems.value.filter(item => !documents.has(item.feedUrl))
  const history = new Map([...seenHistory].filter(([url]) => !documents.has(url)))
  for (const [url, document] of documents) {
    if (Array.isArray(document?.items)) items.push(...document.items)
    if (Array.isArray(document?.seen)) history.set(url, document.seen)
  }
  rssFeedItems.value = applyItemSeenMarks(items.sort(compareFeedItems), loadRssFeedSeenMarks())
  seenHistory = history
}

/**
 * The cache that earlier versions kept in the local storage
 * @param {any} items
 * @param {any} history
 * @returns {Map<string, RssFeedCacheDocument>}
 */
function fromLocalStorageCache(items, history) {
  /** @type {Map<string, RssFeedCacheDocument>} */
  const documents = new Map()
  for (const item of Array.isArray(items) ? items : []) {
    if (typeof item?.feedUrl !== 'string') continue
    if (!documents.has(item.feedUrl)) documents.set(item.feedUrl, { items: [] })
    documents.get(item.feedUrl).items.push(item)
  }
  for (const [url, ids] of Object.entries(history !== null && typeof history === 'object' ? history : {})) {
    if (Array.isArray(ids)) documents.set(url, { items: documents.get(url)?.items ?? [], seen: ids })
  }
  return documents
}

/**
 * Resolves once the cached items and seen history loaded. Before, a refresh
 * would take every feed for new. Loaded by the first call so importing this
 * module does not open the feed-cache datastore when RSS feeds are disabled.
 */
let rssFeedCacheLoadPromise = null
/**
 * Whether the cache loaded, also when that failed. Until then, the feeds
 * can't tell whether they are empty or still have to load.
 */
export const rssFeedCacheReady = shallowRef(false)
export function loadRssFeedCache() {
  rssFeedCacheLoadPromise ??= loadMigratedFeedCache(feedCache, {
    localStorageKeys: ['rssFeedItems', 'rssFeedSeenHistory'],
    toDocuments: fromLocalStorageCache,
    apply: documents => applyCachedFeeds(/** @type {Map<string, RssFeedCacheDocument>} */ (documents)),
    save: saveRssFeedCache
  }).finally(() => { rssFeedCacheReady.value = true })
  return rssFeedCacheLoadPromise
}

/**
 * @param {RssFeedItem[]} items
 * @returns {Map<string, RssFeedItem[]>} by feed URL
 */
function groupByFeed(items) {
  /** @type {Map<string, RssFeedItem[]>} */
  const byFeed = new Map()
  for (const item of items) {
    const feedItems = byFeed.get(item.feedUrl)
    if (feedItems) feedItems.push(item)
    else byFeed.set(item.feedUrl, [item])
  }
  return byFeed
}

/** Writes the documents of the feeds that changed */
function saveRssFeedCache() {
  return feedCache.save(() => {
    /** @type {Map<string, RssFeedCacheDocument>} */
    const documents = new Map()
    for (const [url, items] of groupByFeed(rssFeedItems.value)) documents.set(url, { items })
    for (const [url, seen] of seenHistory) documents.set(url, { items: documents.get(url)?.items ?? [], seen })
    return documents
  })
}

/**
 * @param {RssFeedItem[]} items
 */
function setRssFeedItems(items) {
  rssFeedItems.value = items
  return saveRssFeedCache()
}

/**
 * @param {Map<string, string[]>} history
 */
function setSeenHistory(history) {
  seenHistory = history
  return saveRssFeedCache()
}

/**
 * @param {Map<string, string[]>} history updated in place
 * @param {string} feedUrl
 * @param {RssFeedItem[]} items the freshly loaded items of the feed
 * @param {RssFeedItem[]} previousItems the items of the feed it replaces
 */
function recordSeenHistory(history, feedUrl, items, previousItems) {
  // Items seen since the last refresh may have left the feed already
  const seenIds = new Set([...items, ...previousItems].filter(item => item.isNew !== true).map(item => item.id))
  const ids = new Set(items.map(item => item.id))
  // The seen items of the feed all stay, however many it has
  history.set(feedUrl, [
    ...seenIds,
    ...(history.get(feedUrl) ?? []).filter(id => !seenIds.has(id) && !ids.has(id))
  ].slice(0, Math.max(MAX_SEEN_HISTORY_PER_FEED, seenIds.size)))
}

// Other windows refresh the feeds too
const lastRefresh = storedTimestamp('rssFeedsLastRefresh')
/** The deadline is shared, so that only one window refreshes the feeds. */
const nextAutoRefresh = storedTimestamp('rssFeedsNextAutoRefresh')
// Every window shows the refreshes of the others and can cancel them
const crossWindowRefresh = createCrossWindowRefresh('rss-feeds')

export const loadRssFeedsNextAutoRefresh = nextAutoRefresh.load
export const setRssFeedsNextAutoRefresh = nextAutoRefresh.set

/**
 * The auto refresh interval in milliseconds, 0 while it doesn't apply.
 */
export function getRssFeedsAutoRefreshInterval() {
  if (!supportsYtDlp || !store.getters.getEnableRssFeeds || store.getters.getFollowedRssFeeds.length === 0) {
    return 0
  }
  return Math.max(Number.parseInt(store.getters.getRssFeedsAutoRefreshInterval, 10) || 0, 0)
}

/** @type {import('vue').ShallowRef<RssFeedItem[]>} */
export const rssFeedItems = shallowRef([])
const feedErrors = createFollowedFeedErrors()
/** The errors of the feeds that failed in their last refresh, by URL */
export const rssFeedErrors = feedErrors.errors
/** Whether the user closed the box that lists them */
export const rssFeedErrorsDismissed = feedErrors.dismissed
/** When any window last refreshed every feed, kept across restarts like the items */
export const rssFeedsLastRefresh = lastRefresh.ref
/** Whether this window refreshed every feed */
let refreshedAllHere = false
/**
 * Whether the refresh on startup started here or settled in another window,
 * even if it was canceled. Opening another feed then doesn't start it again.
 */
let startupRefreshStarted = false
/** Whether this or another window refreshes the feeds */
export const rssFeedsRefreshing = crossWindowRefresh.refreshing
export const rssFeedsNextAutoRefresh = nextAutoRefresh.ref
/** The URL of the feed whose items the RSS tab shows, or `all` */
const rssFeedFilter = shallowRef(readStored(FILTER_STORAGE_KEY) ?? 'all')

/** @param {string} feedUrl */
export function setRssFeedFilter(feedUrl) {
  rssFeedFilter.value = feedUrl
  writeStored(FILTER_STORAGE_KEY, feedUrl)
}

/**
 * The key of a feed among the channels of other platforms, such as in
 * subscription groups.
 * @param {string} url
 */
export function getRssFeedKey(url) {
  return `rss:${url}`
}

/**
 * The followed feeds whose items show for the selected subscription group
 * @type {import('vue').ComputedRef<RssFeed[]>}
 */
export const shownRssFeeds = computed(() => supportsYtDlp && store.getters.getEnableRssFeeds
  ? filterByGroup(store.getters.getFollowedRssFeeds, store.getters.getActiveFeedFilter, (/** @type {RssFeed} */ feed) => getRssFeedKey(feed.url))
  : [])

/** The filter, or `all` while its feed isn't shown */
export const activeRssFeedFilter = computed(() => {
  return shownRssFeeds.value.some(feed => feed.url === rssFeedFilter.value) ? rssFeedFilter.value : 'all'
})
/** The feeds that the cached items belong to */
let refreshedFeedUrls = new Set()
/**
 * The IDs of the items that weren't new in each feed that loaded before,
 * newest first. Unlike the cached items, they outlast items that leave their
 * feed, so that the items keep their state when they come back. A feed that
 * loaded empty, such as a live stream feed, has no IDs, so that its first item
 * still becomes new.
 * @type {Map<string, string[]>}
 */
let seenHistory = new Map()
/** Feeds that were added or retried on their own during the active refresh, with their items cached */
let loadedDuringRefresh = new Set()

/**
 * @param {RssFeedItem} item
 */
export function getRssFeedItemKey(item) {
  return `${item.feedUrl}\n${item.id}`
}

/**
 * Items that appeared since the previous load of their feed are new until
 * they are seen. The first load of a feed has nothing to compare to.
 * @param {string} feedUrl
 * @param {RssFeedItem[]} items
 * @param {RssFeedItem[]} previousItems the cached items of the same feed
 */
function reconcileNewItems(feedUrl, items, previousItems) {
  const marks = loadRssFeedSeenMarks()
  const seenIds = seenHistory.get(feedUrl)
  if (seenIds === undefined && previousItems.length === 0) return applyItemSeenMarks(items, marks)
  const previousById = new Map(previousItems.map(item => [item.id, item]))
  const seenBefore = new Set(seenIds)
  return items.map((item) => {
    const previous = previousById.get(item.id)
    const seen = marks.get(getRssFeedItemKey(item))
    return (seen === undefined ? (previous ? previous.isNew === true : !seenBefore.has(item.id)) : !seen)
      ? { ...item, isNew: true }
      : item
  })
}

/**
 * @typedef {{ feed: RssFeed, item: RssFeedItem, key: string }} RssFeedAnnouncement
 */

/**
 * The new items of a freshly loaded feed to announce, if the user turned on
 * its notifications. Runs before the load updates the seen history.
 * @param {RssFeed | undefined} feed the feed as followed now, as its bell can change during a refresh
 * @param {RssFeedItem[]} items the loaded items, after `reconcileNewItems`
 * @param {RssFeedItem[]} previousItems the cached items of the same feed
 * @returns {RssFeedAnnouncement[]}
 */
function getAnnouncements(feed, items, previousItems) {
  if (!(process.env.IS_ELECTRON || process.env.IS_CAPACITOR) || store.getters.getNotificationMode === 'off') return []
  if (feed?.notifications !== true) return []
  const marks = loadRssFeedSeenMarks()
  return findAnnouncedRssFeedItems(items, previousItems, seenHistory.get(feed.url), item => marks.get(getRssFeedItemKey(item)) !== undefined)
    .map(item => ({ feed, item, key: getRssFeedItemKey(item) }))
}

/**
 * Announces new items without holding up the refresh, but keeps a hidden
 * Android app running until they are announced.
 * @param {RssFeedAnnouncement[]} announcements
 */
function announce(announcements) {
  if (announcements.length === 0) return
  const releaseBackgroundHold = holdAndroidBackgroundWork()
  import('./rssFeedNotifications.js')
    .then(({ announceRssFeedItems }) => announceRssFeedItems(announcements))
    .then((announced) => {
      // Items seen, also through a sync, while their news was on its way
      const marks = loadRssFeedSeenMarks()
      const seenUrls = announced.filter(({ key }) => marks.get(key) === true).map(({ item }) => item.url)
      markNotificationsRead(seenUrls, seenUrls)
    })
    .catch(error => console.error('Failed to announce new RSS feed items', error))
    .finally(releaseBackgroundHold)
}

/**
 * @param {RssFeedItem[]} items
 * @param {boolean} seen
 */
export function setRssFeedItemsSeen(items, seen) {
  const changedKeys = getChangedSeenKeys(items, rssFeedItems.value, seen, getRssFeedItemKey)
  if (changedKeys.length === 0) return
  store.dispatch('mergeRssFeedSeenItems', { keys: changedKeys, seen }).catch((error) => {
    console.error('Failed to save the seen RSS feed items', error)
  })
  setRssFeedItems(applyItemSeenMarks(rssFeedItems.value, new Map(changedKeys.map(key => [key, seen]))))
}

/**
 * Seeing items sees their news.
 * @param {string[]} urls the items' links
 * @param {string[]} announcedUrls the links of those this device announced
 */
function markNotificationsRead(urls, announcedUrls = []) {
  if (urls.length === 0 || !(process.env.IS_ELECTRON || process.env.IS_CAPACITOR)) return
  import('./notificationHistory.js')
    .then(({ markAnnouncedFeedItemNotificationsRead, markFeedItemNotificationsRead }) => {
      markAnnouncedFeedItemNotificationsRead(announcedUrls)
      return markFeedItemNotificationsRead(urls)
    })
    .catch(error => console.error('Failed to mark the notifications of seen RSS feed items read', error))
}

// Marks also change in other windows and with syncs
store.watch((_, getters) => getters.getRssFeedSeenItems, () => {
  const items = applyItemSeenMarks(rssFeedItems.value, loadRssFeedSeenMarks())
  if (items !== rssFeedItems.value) setRssFeedItems(items)
})

// Seeing items sees their news, also when a device without it saw them, and
// after they left their feed. Marks from this window, other windows, and syncs
// all arrive as changes.
store.subscribe(({ type, payload }) => {
  if (type !== 'applySeenMarkChanges' || payload?.setting !== 'rssFeedSeenItems' ||
    !(process.env.IS_ELECTRON || process.env.IS_CAPACITOR)) return
  // By the marks that win, as an older change can arrive after a newer one
  const marks = loadRssFeedSeenMarks()
  const seen = new Set(parseRssFeedSeenItems(payload.changes?.upserts).map(({ key }) => key).filter(key => marks.get(key) === true))
  if (seen.size === 0) return
  const announcedUrls = readAnnouncedRssFeedItems().filter(({ key }) => seen.has(key)).map(({ url }) => url)
  markNotificationsRead([...new Set([
    ...rssFeedItems.value.filter(item => seen.has(getRssFeedItemKey(item))).map(item => item.url),
    ...announcedUrls
  ])], announcedUrls)
})

/**
 * @param {RssFeedItem[]} items
 * @param {import('./rssFeedSeenItems').RssFeedSeenItem[]} [entries]
 */
function unwatchItemsMarkedUnseen(items, entries = parseRssFeedSeenItems(store.getters.getRssFeedSeenItems)) {
  unwatchMarkedUnseen(items, entries, getRssFeedItemKey, (url, unseenAt) => unwatchExternalMediaMarkedUnseen(store, url, unseenAt))
}

onRssFeedSeenItemsSynced(entries => unwatchItemsMarkedUnseen(rssFeedItems.value, entries))

/**
 * The feeds whose cached items don't need a refresh. Removed feeds are filtered
 * out of the cached items, added ones need a refresh. Before the first refresh
 * in a window, the items cached by earlier sessions cover the feeds that loaded
 * before (those with a seen history), unless feeds are fetched on startup and
 * that refresh didn't start yet.
 * @returns {Set<string>}
 */
function getCachedRssFeedUrls() {
  if (refreshedAllHere) return new Set(refreshedFeedUrls)
  if (!startupRefreshStarted && store.getters.getFetchSubscriptionsAutomatically) return new Set()
  return new Set([...seenHistory.keys(), ...refreshedFeedUrls])
}

/**
 * Loads the followed feeds without cached items. Feeds that never loaded, for
 * example because they failed, don't reload the cached ones.
 * @param {ReadonlySet<string>} attempted feeds that don't load again either
 */
function refreshUncachedRssFeeds(attempted) {
  // The user can turn the feeds off while a check waits
  /** @type {RssFeed[]} */
  const feeds = store.getters.getEnableRssFeeds ? store.getters.getFollowedRssFeeds : []
  const cachedUrls = new Set([...getCachedRssFeedUrls(), ...attempted])
  if (feeds.some(feed => !cachedUrls.has(feed.url))) refreshRssFeeds(feeds, { cachedUrls })
}

/**
 * Loads the feeds when the cached items don't cover the followed ones, such as
 * when the first feed opens or after feeds were added. Waits for the refreshes
 * of every window, as starting another one would abort this window's. Feeds that
 * failed in them don't load again.
 */
export async function refreshRssFeedsIfNeeded() {
  await loadRssFeedCache()
  return crossWindowRefresh.checkWhenIdle((attempted) => {
    refreshUncachedRssFeeds(attempted)
    // Only now, as the window of the refresh can close before it settles
    if (attempted.size > 0) startupRefreshStarted = true
  })
}

/**
 * Whether followed feeds without cached items wait for the check that loads
 * them. Until then, they can't tell whether they are empty.
 */
export const rssFeedsLoadPending = computed(() => {
  if (!crossWindowRefresh.checkPending.value) return false
  const cachedUrls = getCachedRssFeedUrls()
  return store.getters.getFollowedRssFeeds.some((/** @type {RssFeed} */ feed) => !cachedUrls.has(feed.url))
})

const rssFeedMediaUrls = computed(() => new Set(rssFeedItems.value.filter(item => item.enclosure === true).map(item => item.url)))

/**
 * Whether `url` is the media file of a cached feed item, such as a podcast
 * episode, like {@link findRssFeedItem} without searching every item.
 * @param {string} url
 */
export function isRssFeedMediaUrl(url) {
  const href = normalizeHttpUrl(url)
  return href !== null && rssFeedMediaUrls.value.has(href)
}

/**
 * The cached item at `url`, a media file or a page with the media, and the
 * followed feed it belongs to.
 * @param {string} url
 * @param {boolean} [mediaFile] whether only items whose address is a media file count
 * @returns {{ item: RssFeedItem, feed: RssFeed | null } | null}
 */
export function findRssFeedItem(url, mediaFile = false) {
  // Feeds save their addresses normalized, while shared links keep their spelling.
  const href = normalizeHttpUrl(url)
  if (href === null) return null
  const item = rssFeedItems.value.find(candidate => (!mediaFile || candidate.enclosure === true) && candidate.url === href)
  if (!item) return null
  /** @type {RssFeed[]} */
  const feeds = store.getters.getFollowedRssFeeds
  return { item, feed: feeds.find(feed => feed.url === item.feedUrl) ?? null }
}

/**
 * Marks the download of a feed's media file, such as a podcast episode, with
 * the feed. Its record keeps telling that it is an episode after the item
 * leaves the feed, see `isRssEpisodeDownload`.
 * @param {string | undefined} externalUrl
 * @returns {Promise<{ rssFeedUrl?: string }>}
 */
export async function getRssEpisodeDownloadFields(externalUrl) {
  if (!externalUrl || !store.getters.getEnableRssFeeds) return {}
  try {
    await loadRssFeedCache()
  } catch (error) {
    console.error('Failed to read the cached feeds', error)
    return {}
  }
  const match = findRssFeedItem(externalUrl, true)
  return match ? { rssFeedUrl: match.item.feedUrl } : {}
}

/**
 * The chapters that the feed of a media file lists, or links to.
 * @param {string} externalUrl
 * @param {number | null | undefined} duration
 */
export async function getRssEpisodeChapters(externalUrl, duration) {
  if (!store.getters.getEnableRssFeeds) return []
  await loadRssFeedCache()
  const item = findRssFeedItem(externalUrl, true)?.item
  if (item?.chapters?.length) return toMediaChapters(item.chapters, duration)
  return item?.chaptersUrl ? toMediaChapters(await fetchPodcastChapters(item.chaptersUrl), duration) : []
}

/**
 * Creator avatars of RSSHub feeds come from the creator's platform, other
 * feeds can supply their own image.
 * @param {string} feedUrl
 * @param {{ image: string | null, isRssHub: boolean }} feed
 * @returns {Promise<string | null>}
 */
async function resolveRssFeedAvatar(feedUrl, { image, isRssHub }) {
  const creator = isRssHub ? getRssHubCreator(feedUrl) : null
  // The lookup loads the modules of the platforms it asks
  const avatar = creator ? await (await import('../../main/ytDlpCreatorAvatar')).resolveYtDlpCreatorAvatarUrl(creator, appFetch) : null
  return avatar ?? image
}

/** Feeds whose avatar was already looked up in this window */
const avatarLookups = new Set()

/**
 * Looks up the avatars of followed feeds that don't have one yet, once per window.
 * @param {[RssFeed, { image: string | null, isRssHub: boolean }][]} results
 */
export async function updateMissingRssFeedAvatars(results) {
  const pending = results.filter(([feed]) => !feed.avatar && !avatarLookups.has(feed.url))
  if (pending.length === 0) return
  pending.forEach(([feed]) => avatarLookups.add(feed.url))

  const avatars = new Map()
  await Promise.all(pending.map(async ([feed, result]) => {
    const avatar = await resolveRssFeedAvatar(feed.url, result).catch(() => null)
    if (avatar) avatars.set(feed.url, avatar)
  }))
  if (avatars.size === 0) return

  // Feeds can change while the lookups run
  await store.dispatch('updateFollowedRssFeeds', feeds => feeds.map(feed => (
    avatars.has(feed.url) && !feed.avatar ? { ...feed, avatar: avatars.get(feed.url) } : feed
  )))
}

/**
 * Adds a freshly loaded feed to the cached items, so that adding or retrying a
 * feed doesn't reload the others.
 * @param {RssFeed} feed
 * @param {{ items: RssFeedItem[], image: string | null, isRssHub: boolean }} result
 * @returns {Promise<void>} once the items are cached
 */
export async function addLoadedRssFeed(feed, result) {
  await loadRssFeedCache()
  const previousItems = rssFeedItems.value.filter(item => item.feedUrl === feed.url)
  // Items can be marked on another device before they load here
  unwatchItemsMarkedUnseen(result.items)
  const items = reconcileNewItems(feed.url, result.items, previousItems)
  const announcements = getAnnouncements(store.getters.getFollowedRssFeeds.find(followed => followed.url === feed.url), items, previousItems)
  setRssFeedItems([...rssFeedItems.value.filter(item => item.feedUrl !== feed.url), ...items].sort(compareFeedItems))
  const history = new Map(seenHistory)
  recordSeenHistory(history, feed.url, items, previousItems)
  const saved = setSeenHistory(history)
  refreshedFeedUrls.add(feed.url)
  loadedDuringRefresh.add(feed.url)
  feedErrors.set(new Map([...rssFeedErrors.value].filter(([url]) => url !== feed.url)))
  await saved
  announce(announcements)
}

/**
 * Feed addresses, which titles can repeat, can hold access tokens, so the details for bug reports only have their server.
 * @param {RssFeed} feed
 * @param {unknown} error
 */
function toFeedError(feed, error) {
  const server = feedServer(feed)
  return toFollowedFeedError(error, feed.title ? `${sanitizeRequestErrorMessage(feed.title)} (${server})` : server, { category: 'RSS feed', backend: 'RSS' })
}

/**
 * @param {RssFeed} feed
 */
export async function retryRssFeed(feed) {
  const releaseBackgroundHold = holdAndroidBackgroundWork()
  try {
    const result = await fetchRssFeed(feed.url)
    await addLoadedRssFeed(feed, result)
    updateMissingRssFeedAvatars([[feed, result]])
  } finally {
    releaseBackgroundHold()
  }
}

const AUTO_REFRESH_TOAST_DURATION = 5000

export const followedFeedUrls = computed(() => new Set(store.getters.getFollowedRssFeeds.map(feed => feed.url)))

/** @param {RssFeed} feed */
function feedServer(feed) {
  return URL.parse(feed.url)?.origin ?? ''
}

/**
 * @param {RssFeed[]} feeds
 * @param {{ automatic?: boolean, cachedUrls?: Set<string>, retry?: boolean }} [options] `cachedUrls`
 * are feeds that keep their cached items instead of loading, such as the
 * feeds that loaded in an earlier session. The refresh then only loads the
 * others, and doesn't count as a refresh of all feeds. Neither does a `retry`
 * of failed feeds, even of all of them.
 */
export async function refreshRssFeeds(feeds, { automatic = false, cachedUrls = new Set(), retry = false } = {}) {
  const refresh = crossWindowRefresh.start()
  const { signal } = refresh
  loadedDuringRefresh = new Set()
  // Shown as a notification or in the progress bar, like subscription refreshes
  const message = i18n.global.t('Subscriptions.RSS Feeds.Refreshing')
  const progress = startProgressBarOperation(store, { icon: ['fas', 'rss'], message, percentage: 0 })
  if (automatic && shouldShowProgressStartToast(store.getters.getEffectiveShowProgressBarToast)) {
    showToastOnAllTabs(message, AUTO_REFRESH_TOAST_DURATION, ['fas', 'rss'])
  }

  // Keep a hidden Android app running until the refresh ends. Subscription
  // refresh batches must not wait for RSS feeds, so this holds on its own.
  const releaseBackgroundHold = holdAndroidBackgroundWork()
  let finished = false
  try {
    const cachedFeedUrls = new Set(feeds.filter(feed => cachedUrls.has(feed.url)).map(feed => feed.url))
    const fetchedFeeds = feeds.filter(feed => !cachedFeedUrls.has(feed.url))
    const refreshesAll = cachedFeedUrls.size === 0 && !retry
    if (refreshesAll) startupRefreshStarted = true
    refresh.attempt(fetchedFeeds.map(feed => feed.url))
    let settledCount = 0
    const settle = () => {
      if (!signal.aborted) progress.update({ percentage: (++settledCount / fetchedFeeds.length) * 100 })
    }
    /** @type {Map<string, Awaited<ReturnType<typeof fetchRssFeed>>>} the feeds that loaded, by URL */
    const results = new Map()
    /** @type {Map<string, import('./followedFeedErrors').FollowedFeedError>} the errors of the others, by URL */
    const failures = new Map()
    const slowServers = new Set()
    const load = async (/** @type {RssFeed} */ feed) => {
      try {
        results.set(feed.url, await fetchRssFeed(feed.url, signal))
      } catch (error) {
        failures.set(feed.url, toFeedError(feed, error))
        // Chromium can report a timeout as an abort
        if (['TimeoutError', 'AbortError'].includes(error?.name)) slowServers.add(feedServer(feed))
      }
      settle()
    }
    /** Feeds removed while they waited for their turn, which don't load */
    const removedUrls = new Set()
    /** @type {Promise<void>[]} */
    const unlimited = []
    await forEachConcurrently(fetchedFeeds, signal, async (feed) => {
      if (!followedFeedUrls.value.has(feed.url)) {
        removedUrls.add(feed.url)
        settle()
        return
      }
      // Once a request to a server timed out, its other feeds load at once, as
      // each turn could take as long and hold up the feeds of the other servers
      if (slowServers.has(feedServer(feed))) unlimited.push(load(feed))
      else await load(feed)
    }, { limit: FEED_CONCURRENCY, perGroup: SERVER_CONCURRENCY, group: feedServer })
    await Promise.all(unlimited)
    // The checks that wait for the refresh load removed feeds that are followed again
    if (removedUrls.size > 0) refresh.attempt(fetchedFeeds.map(feed => feed.url).filter(url => !removedUrls.has(url)))
    await loadRssFeedCache()
    // Publishing the items during a tab swipe would make it stutter
    await waitForPageGestures(signal)
    if (signal.aborted) return

    // Feeds added or retried while this refresh ran keep their own, newer result,
    // and cached feeds and feeds that fail or were removed keep their previous items
    const loadedUrls = loadedDuringRefresh
    const unloadedUrls = new Set(fetchedFeeds.map(feed => feed.url).filter(url => !results.has(url) && !loadedUrls.has(url)))
    // In the order of the feeds, not the one they loaded in
    const loaded = fetchedFeeds.flatMap(({ url }) => results.has(url) && !loadedUrls.has(url) ? [[url, results.get(url)]] : [])
    // Items can be marked on another device before they load here
    unwatchItemsMarkedUnseen(loaded.flatMap(([, { items }]) => items))
    const previousItems = groupByFeed(rssFeedItems.value)
    /** @type {Map<string, RssFeedItem[]>} */
    const refreshedItems = new Map(loaded.map(([url, { items }]) => [url, reconcileNewItems(url, items, previousItems.get(url) ?? [])]))
    /** @type {Map<string, RssFeed>} */
    const followedFeeds = new Map(store.getters.getFollowedRssFeeds.map(feed => [feed.url, feed]))
    const announcements = [...refreshedItems].flatMap(([url, items]) => (
      getAnnouncements(followedFeeds.get(url), items, previousItems.get(url) ?? [])
    ))
    setRssFeedItems([
      ...rssFeedItems.value.filter(item => cachedFeedUrls.has(item.feedUrl) || loadedUrls.has(item.feedUrl) || unloadedUrls.has(item.feedUrl)),
      ...[...refreshedItems.values()].flat()
    ].sort(compareFeedItems))
    feedErrors.set(new Map([
      ...[...rssFeedErrors.value].filter(([url]) => cachedFeedUrls.has(url)),
      ...[...failures].filter(([url]) => unloadedUrls.has(url))
    ]))
    if (refreshesAll) {
      refreshedAllHere = true
      // Not when every feed failed
      if (unloadedUrls.size < fetchedFeeds.length || unloadedUrls.size === removedUrls.size) lastRefresh.set(Date.now())
      const interval = getRssFeedsAutoRefreshInterval()
      setRssFeedsNextAutoRefresh(interval > 0 ? Date.now() + interval : null)
    }
    refreshedFeedUrls = new Set([...feeds.map(feed => feed.url).filter(url => !removedUrls.has(url)), ...loadedUrls])
    // Removed feeds start over when they are added again
    const feedUrls = new Set(feeds.map(feed => feed.url))
    const history = new Map([...seenHistory].filter(([url]) => feedUrls.has(url) || loadedUrls.has(url)))
    for (const [url, items] of refreshedItems) recordSeenHistory(history, url, items, previousItems.get(url) ?? [])
    const saved = setSeenHistory(history)
    updateMissingRssFeedAvatars(fetchedFeeds.flatMap(feed => results.has(feed.url) ? [[feed, results.get(feed.url)]] : []))
    // A hidden Android app keeps running until the items are written. The
    // windows that wait for the refresh load what it couldn't cache.
    finished = await saved
    announce(announcements)
  } finally {
    releaseBackgroundHold()
    progress.finish()
    refresh.end(finished)
  }
}

/**
 * Stops the running refreshes of every window. Their feeds keep their previous
 * items and errors.
 */
export const cancelRssFeedsRefresh = crossWindowRefresh.cancel

export function openRssFeedManager() {
  store.commit('setSettingsWindowSection', { section: 'subscriptions', subpage: 'rss-feeds' })
  store.dispatch('showSettingsWindow')
}
