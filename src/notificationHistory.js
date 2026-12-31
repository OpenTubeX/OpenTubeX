// @ts-check
import { getCommentNotificationTarget } from './commentReplyTracking.js'
import { getLiveNotificationTarget, isLiveNotificationFeedType, isSameLiveChannel, parseAndroidLiveNotification, parseLiveChannel, parseLiveStreamChannel } from './liveNotificationTargets.js'

/** Older entries are dropped once the history holds this many. */
export const NOTIFICATION_HISTORY_LIMIT = 100

/**
 * What the app adds to the history itself, without a system notification,
 * for news it otherwise shows only as a toast.
 */
const RECORDED_NOTIFICATION_KINDS = /** @type {const} */ ([
  'download-completed',
  'download-failed',
  'app-update',
  'sync-blocked',
  'youtube-signed-out',
  'youtube-subscriptions',
  'twitch-signed-out',
  'twitch-follows',
  'odysee-signed-out',
  'odysee-follows',
  'tool-update-failed',
  'tool-outdated',
  'channels-inactive',
  'feeds-inactive'
])

const NOTIFICATION_HISTORY_KINDS = /** @type {const} */ ([
  'live-reminder',
  'live',
  'video',
  'short',
  'post',
  'video-removed',
  'comment-reply',
  'comment-heart',
  'comment-like',
  'feed-item',
  'download-started',
  ...RECORDED_NOTIFICATION_KINDS
])

/** News about this device alone, which other devices cannot dismiss. */
const DEVICE_NOTIFICATION_KINDS = new Set(['download-started', ...RECORDED_NOTIFICATION_KINDS])

/** Entries that lead to a view of the app instead of a page, and cannot open in a tab. */
export const VIEW_NOTIFICATION_PATHS = ['/downloads', '/settings', '/update']

/**
 * @typedef {typeof NOTIFICATION_HISTORY_KINDS[number]} NotificationHistoryKind
 * @typedef {{ kind: NotificationHistoryKind, path: string, query?: Record<string, string> }} NotificationHistoryTarget
 * @typedef {NotificationHistoryTarget & { title: string, body: string, thumbnail?: string }} NotificationHistoryInput
 * @typedef {NotificationHistoryInput & { id: string, createdAt: number, read: boolean }} NotificationHistoryEntry
 */

const ID_PATTERN = /^[\w-]+$/

/**
 * Whether a value is a thumbnail URL the app may load: YouTube's, or one of the
 * configured Invidious instance, which can be a local server.
 * @param {unknown} url
 * @returns {url is string}
 */
export function isThumbnailUrl(url) {
  if (typeof url !== 'string' || url.length > 2048) return false
  return ['https:', 'http:'].includes(URL.parse(url)?.protocol ?? '')
}

/**
 * @param {unknown} query
 * @returns {query is Record<string, string> | undefined}
 */
function isQuery(query) {
  return query === undefined || (typeof query === 'object' && query !== null && !Array.isArray(query) &&
    Object.values(query).every(value => typeof value === 'string'))
}

/**
 * @param {any} entry
 * @returns {entry is NotificationHistoryEntry}
 */
function isNotificationHistoryEntry(entry) {
  return typeof entry?.id === 'string' &&
    NOTIFICATION_HISTORY_KINDS.includes(entry.kind) &&
    typeof entry.title === 'string' &&
    typeof entry.body === 'string' &&
    typeof entry.path === 'string' && entry.path.startsWith('/') &&
    isQuery(entry.query) &&
    (entry.thumbnail === undefined || isThumbnailUrl(entry.thumbnail)) &&
    Number.isFinite(entry.createdAt) &&
    typeof entry.read === 'boolean'
}

/**
 * Keeps the valid entries of a saved history, newest first.
 * @param {unknown} value
 * @returns {NotificationHistoryEntry[]}
 */
export function normalizeNotificationHistory(value) {
  return Array.isArray(value)
    ? value.filter(isNotificationHistoryEntry)
        .sort((left, right) => right.createdAt - left.createdAt)
        .slice(0, NOTIFICATION_HISTORY_LIMIT)
    : []
}

/**
 * @param {NotificationHistoryEntry[]} entries
 * @param {(NotificationHistoryInput & { createdAt?: number })[]} additions
 * @param {number} [now]
 * @returns {NotificationHistoryEntry[]}
 */
export function addNotificationHistoryEntries(entries, additions, now = Date.now()) {
  const added = additions.map(({ kind, title, body, path, query, thumbnail, createdAt = now }) => ({
    id: crypto.randomUUID(),
    kind,
    title,
    body,
    path,
    ...(query ? { query } : {}),
    ...(isThumbnailUrl(thumbnail) ? { thumbnail } : {}),
    createdAt,
    read: false
  }))
  return normalizeNotificationHistory([...added, ...entries])
}

/**
 * Marks one entry read, or all of them without an ID. Returns the same array
 * when nothing changes.
 * @param {NotificationHistoryEntry[]} entries
 * @param {string} [id]
 * @returns {NotificationHistoryEntry[]}
 */
export function markNotificationHistoryRead(entries, id) {
  const marked = entry => !entry.read && (id === undefined || entry.id === id)
  return entries.some(marked) ? entries.map(entry => marked(entry) ? { ...entry, read: true } : entry) : entries
}

/**
 * Removes one entry. Returns the same array when it is missing.
 * @param {NotificationHistoryEntry[]} entries
 * @param {string} id
 * @returns {NotificationHistoryEntry[]}
 */
export function removeNotificationHistoryEntry(entries, id) {
  return entries.some(entry => entry.id === id) ? entries.filter(entry => entry.id !== id) : entries
}

// News about something to watch, which the user has seen once it opens.
const WATCH_KINDS = ['video', 'short', 'live', 'live-reminder']

/** The longest key of a dismissal that sync shares, see `normalizeNotificationDismissals` */
const MAX_NOTIFICATION_KEY_LENGTH = 2048

/**
 * Where the notification about a new item of a followed RSS feed, such as a
 * podcast episode, leads: the media page that plays or shows it, like the
 * feed's items. Only plain web links without credentials qualify.
 * @param {unknown} url
 * @returns {{ kind: 'feed-item', path: '/external-media', query: { url: string } } | null}
 */
export function getFeedItemNotificationTarget(url) {
  if (typeof url !== 'string' || url.length > MAX_NOTIFICATION_KEY_LENGTH) return null
  const parsed = URL.parse(url)
  if (!parsed || !['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) return null
  /** @type {{ kind: 'feed-item', path: '/external-media', query: { url: string } }} */
  const target = { kind: 'feed-item', path: '/external-media', query: { url: parsed.href } }
  // Reading or removing the news of longer links couldn't sync, and Android
  // couldn't leave it out once read elsewhere
  return /** @type {string} */ (getNotificationKey(target)).length <= MAX_NOTIFICATION_KEY_LENGTH ? target : null
}

/**
 * Whether an entry announced a live stream of a channel on another platform.
 * @param {NotificationHistoryEntry} entry
 * @param {ReturnType<typeof parseLiveChannel>} channel
 */
export function isLiveNotificationAbout(entry, channel) {
  return entry.kind === 'live' && entry.path === '/external-media' && isSameLiveChannel(parseLiveChannel(entry.query?.url), channel)
}

/**
 * Whether an entry is news about what the page at a route shows, which opening the page sees.
 * @param {NotificationHistoryEntry} entry
 * @param {string} path
 * @param {Record<string, unknown>} [query]
 */
export function isNotificationAboutRoute(entry, path, query) {
  if (path.startsWith('/watch/')) return WATCH_KINDS.includes(entry.kind) && entry.path === path
  if (path.startsWith('/post/')) return entry.kind === 'post' && entry.path === path
  if (path === '/external-media' && entry.kind === 'feed-item') return entry.query?.url === query?.url
  return path === '/external-media' && isLiveNotificationAbout(entry, parseLiveStreamChannel(query?.url))
}

/**
 * @param {string} videoId
 * @returns {NotificationHistoryTarget}
 */
export function getLiveReminderTarget(videoId) {
  return { kind: 'live-reminder', path: `/watch/${videoId}` }
}

/**
 * Where an upload notification leads in the app. Ended streams in the live
 * feed are announced like videos.
 * @param {string} feedType
 * @param {unknown} id
 * @param {boolean} [live]
 * @returns {NotificationHistoryTarget | null}
 */
export function getUploadTarget(feedType, id, live = false) {
  // Android announces the streams of other platforms like uploads
  if (isLiveNotificationFeedType(feedType)) return parseAndroidLiveNotification(feedType, id)
  // and new items of RSS feeds, whose ID is their link
  if (feedType === 'rss') return getFeedItemNotificationTarget(id)
  // and replies to watched comments and hearts on the account's, whose ID is `videoId/commentId`,
  // and its like milestones, whose ID is `videoId/commentId/likes`
  if (feedType === 'comment-reply' || feedType === 'comment-heart' || feedType === 'comment-like') {
    const [videoId, commentId, ...rest] = typeof id === 'string' ? id.split('/') : []
    if (feedType === 'comment-like') return rest.length === 1 ? getCommentNotificationTarget(feedType, videoId, commentId, rest[0]) : null
    return rest.length === 0 ? getCommentNotificationTarget(feedType, videoId, commentId) : null
  }
  // and finished downloads, whose ID is the download's, followed by `/videoId` when the player can play it
  if (feedType === 'download-completed' || feedType === 'download-failed') {
    const match = /^(\d+)(?:\/([\w-]+))?$/.exec(typeof id === 'string' ? id : '')
    return match && getDownloadTarget(feedType === 'download-completed' ? 'completed' : 'failed', match[2], Number(match[1]))
  }
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return null
  if (feedType === 'posts') return { kind: 'post', path: `/post/${id}` }
  if (feedType === 'shorts') return { kind: 'short', path: `/watch/${id}`, query: { short: 'true' } }
  return { kind: live ? 'live' : 'video', path: `/watch/${id}` }
}

/**
 * The web link an Android notification opens. Notifications wrap it as
 * `opentubex://notification?url=…` so the app opens it in a new tab, like
 * the ones in its notification list. Mirrored by UploadNotifications.java.
 * @param {string} url
 * @returns {string | null}
 */
export function getNotificationOpenUrl(url) {
  if (!/^opentubex(?:-nightly)?:\/\/notification\?/.test(url)) return null
  const target = new URL(url).searchParams.get('url')
  return target?.startsWith('https://') ? target : null
}

/**
 * The page an Android notification about a live stream of another platform
 * opens. Its link is the channel's address, which leads to the channel's page
 * everywhere else.
 * @param {string} url
 * @returns {{ path: string, query: { url: string } } | null}
 */
export function getNotificationOpenLiveStream(url) {
  const link = getNotificationOpenUrl(url)
  return link && parseLiveStreamChannel(link) ? { path: '/external-media', query: { url: link } } : null
}

/**
 * Where a notification that iOS shows for the app leads: one about a live
 * stream of another platform, a reply, heart, or like on a comment, or a new RSS feed item.
 * Checked, as the notification keeps its target in `extra`.
 * @param {any} extra the notification's extra data
 * @returns {NotificationHistoryTarget | null}
 */
export function getLocalNotificationTarget(extra) {
  // Earlier versions only announced Twitch streams
  const live = extra?.liveStreamTarget ?? extra?.twitchLiveTarget
  if (live) {
    const channel = parseLiveChannel(live.query?.url)
    return channel && getLiveNotificationTarget(channel.platform, channel.login, live.query?.stream)
  }
  const comment = extra?.commentReplyTarget
  if (comment) {
    return getCommentNotificationTarget(comment.kind, typeof comment.path === 'string' ? comment.path.split('/')[2] : undefined,
      comment.query?.commentId, comment.query?.likes)
  }
  if (extra?.feedItemTarget) return getFeedItemNotificationTarget(extra.feedItemTarget.query?.url)
  return null
}

/**
 * The page an Android notification about a new RSS feed item opens, wrapped as
 * `opentubex://notification?feedItem=…` with the item's link, which can be
 * any web link, so the app opens its media page rather than the link itself.
 * Mirrored by UploadNotifications.java.
 * @param {string} url
 * @returns {ReturnType<typeof getFeedItemNotificationTarget>}
 */
export function getNotificationOpenFeedItem(url) {
  if (!/^opentubex(?:-nightly)?:\/\/notification\?/.test(url)) return null
  return getFeedItemNotificationTarget(new URL(url).searchParams.get('feedItem'))
}

/** @typedef {'playlist' | 'queue' | 'watched'} NotificationAction the `ShareAction` a button of a system notification runs */

/**
 * What the buttons of a system notification do, which only those about videos
 * and RSS feed items have, and the address they act on. Mirrored by
 * UploadNotifications.java.
 * @param {NotificationHistoryTarget | null} target
 * @returns {{ actions: NotificationAction[], text: string }}
 */
export function getNotificationActions(target) {
  if (target?.kind === 'feed-item') {
    const query = new URLSearchParams({ feedItem: target.query?.url ?? '' })
    return { actions: ['playlist', 'queue', 'watched'], text: `opentubex://notification?${query}` }
  }
  const videoId = target && ['video', 'short', 'live'].includes(target.kind) && target.path.startsWith('/watch/')
    ? target.path.slice('/watch/'.length)
    : null
  if (!videoId) return { actions: [], text: '' }
  return {
    // A stream counts as watched only once it ended.
    actions: target?.kind === 'live' ? ['playlist', 'queue'] : ['playlist', 'queue', 'watched'],
    text: `https://www.youtube.com/watch?v=${videoId}`
  }
}

/**
 * Where a download notification leads: the downloaded video, or the downloads
 * for other files, which the player cannot play.
 * @param {'started' | 'completed' | 'failed'} phase
 * @param {unknown} videoId
 * @param {number | null} downloadId
 * @param {unknown} [mode] automatic downloads are always videos or audio
 * @returns {NotificationHistoryTarget}
 */
export function getDownloadTarget(phase, videoId, downloadId, mode = 'video') {
  // The download's ID also lets the app remove the entry once it was played or removed.
  const query = Number.isInteger(downloadId) ? { downloadId: String(downloadId) } : null
  if (phase === 'completed' && (mode === 'video' || mode === 'audio') && typeof videoId === 'string' && ID_PATTERN.test(videoId) && query) {
    return { kind: 'download-completed', path: `/watch/${videoId}`, query }
  }
  return { kind: /** @type {const} */ (`download-${phase}`), path: '/downloads', ...(query ? { query } : {}) }
}

/**
 * A notification the app records itself, or null when it is not one.
 * @param {any} value
 * @returns {NotificationHistoryInput | null}
 */
export function parseRecordedNotification(value) {
  if (!RECORDED_NOTIFICATION_KINDS.includes(value?.kind) ||
    typeof value.title !== 'string' || typeof value.body !== 'string' ||
    typeof value.path !== 'string' || !value.path.startsWith('/') || value.path.length > 2048 ||
    !isQuery(value.query)) {
    return null
  }
  return {
    kind: value.kind,
    title: value.title.slice(0, 200),
    body: value.body.slice(0, 500),
    path: value.path,
    ...(value.query ? { query: { ...value.query } } : {}),
    ...(isThumbnailUrl(value.thumbnail) ? { thumbnail: value.thumbnail } : {})
  }
}

/**
 * Whether the history already holds a recorded notification, as when several
 * tabs report the same news. Saying it again is new once it was read, except
 * for an update, which stays the same news until it is installed.
 * @param {NotificationHistoryEntry[]} entries
 * @param {NotificationHistoryInput} notification
 */
function hasRecordedNotification(entries, { kind, title, body, path, query }) {
  const search = JSON.stringify(query ?? null)
  return entries.some(entry => entry.kind === kind && entry.path === path && JSON.stringify(entry.query ?? null) === search &&
    (kind === 'app-update' || (!entry.read && entry.title === title && entry.body === body)))
}

/**
 * Adds a recorded notification unless the history already holds it. Returns
 * the same array when nothing changes.
 * @param {NotificationHistoryEntry[]} entries
 * @param {NotificationHistoryInput} notification
 * @param {number} [now]
 * @returns {NotificationHistoryEntry[]}
 */
export function addRecordedNotification(entries, notification, now = Date.now()) {
  return hasRecordedNotification(entries, notification) ? entries : addNotificationHistoryEntries(entries, [notification], now)
}

/**
 * Read and removed notifications, shared with other devices by sync. Each
 * device creates its own entries, so dismissals match them by target. `at` is
 * when the item was last read or removed, and `removedAt` when it was last removed.
 * @typedef {{ key: string, at: number, removedAt?: number }} NotificationDismissal
 * @typedef {{ readThrough: number, clearedThrough: number, dismissals: NotificationDismissal[] }} NotificationDismissals
 */

/**
 * Each device keeps only its newest notifications, so a dismissal that much
 * older than the newest ones no longer matches any entry. Clearing a full
 * history alone records as many as the history holds.
 */
export const NOTIFICATION_DISMISSAL_LIMIT = 2 * NOTIFICATION_HISTORY_LIMIT

/**
 * The key of the item a notification is about, the same on every device.
 * Downloads and other news about one device have none.
 * @param {NotificationHistoryTarget} target
 * @returns {string | null}
 */
export function getNotificationKey({ kind, path, query }) {
  if (DEVICE_NOTIFICATION_KINDS.has(kind)) return null
  const search = query ? new URLSearchParams(Object.entries(query).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)).toString() : ''
  return `${kind}:${path}${search ? `?${search}` : ''}`
}

/**
 * The target a key from `getNotificationKey` names.
 * @param {string} key
 * @returns {{ kind: string, path: string, query?: Record<string, string> } | null}
 */
export function parseNotificationKey(key) {
  const match = /^([^:/?]+):(\/[^?]*)(?:\?(.*))?$/.exec(key)
  if (!match) return null
  const [, kind, path, search] = match
  return { kind, path, ...(search ? { query: Object.fromEntries(new URLSearchParams(search)) } : {}) }
}

/** @param {unknown} value */
const timestamp = value => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

/**
 * Keeps the valid dismissals, one per key, newest first, in an order every
 * device agrees on.
 * @param {any} value
 * @returns {NotificationDismissals}
 */
export function normalizeNotificationDismissals(value) {
  /** @type {Map<string, NotificationDismissal>} */
  const byKey = new Map()
  for (const dismissal of Array.isArray(value?.dismissals) ? value.dismissals : []) {
    if (typeof dismissal?.key !== 'string' || dismissal.key.length > MAX_NOTIFICATION_KEY_LENGTH) continue
    const removedAt = Math.max(timestamp(dismissal.removedAt), byKey.get(dismissal.key)?.removedAt ?? 0)
    const at = Math.max(timestamp(dismissal.at), removedAt, byKey.get(dismissal.key)?.at ?? 0)
    if (!at) continue
    byKey.set(dismissal.key, { key: dismissal.key, at, ...(removedAt ? { removedAt } : {}) })
  }
  return {
    readThrough: timestamp(value?.readThrough),
    clearedThrough: timestamp(value?.clearedThrough),
    dismissals: [...byKey.values()]
      .sort((left, right) => right.at - left.at || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
      .slice(0, NOTIFICATION_DISMISSAL_LIMIT)
  }
}

/**
 * Combines dismissals from several devices. A removal outlasts a read of the
 * same notification.
 * @param {NotificationDismissals[]} values
 * @returns {NotificationDismissals}
 */
export function mergeNotificationDismissals(...values) {
  return normalizeNotificationDismissals({
    readThrough: Math.max(0, ...values.map(value => value.readThrough)),
    clearedThrough: Math.max(0, ...values.map(value => value.clearedThrough)),
    dismissals: values.flatMap(value => value.dismissals)
  })
}

/**
 * @param {NotificationDismissals} left
 * @param {NotificationDismissals} right
 */
export function areNotificationDismissalsEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

/**
 * Records that entries were read or removed here, and with `through`, also
 * the ones other devices hold from before then.
 * Returns the same dismissals when nothing changes.
 * @param {NotificationDismissals} dismissals
 * @param {NotificationHistoryEntry[]} entries
 * @param {{ removed: boolean, through?: boolean, now?: number }} options
 * @returns {NotificationDismissals}
 */
export function recordNotificationDismissals(dismissals, entries, { removed, through = false, now = Date.now() }) {
  const added = entries.flatMap(entry => {
    const key = getNotificationKey(entry)
    return key ? [{ key, at: now, ...(removed ? { removedAt: now } : {}) }] : []
  })
  if (added.length === 0 && !through) return dismissals
  const next = mergeNotificationDismissals(dismissals, {
    readThrough: through && !removed ? now : 0,
    clearedThrough: through && removed ? now : 0,
    dismissals: added
  })
  return areNotificationDismissalsEqual(next, dismissals) ? dismissals : next
}

/**
 * Devices may show a reminder shortly before it is due, and their clocks
 * differ slightly, so dismissals from just before its start still apply.
 */
export const REMINDER_EARLY_MS = 60_000

/**
 * Marks entries read or removes them as dismissals say, including entries
 * this device adds after another one dismissed them. Returns the same array
 * when nothing changes.
 * @param {NotificationHistoryEntry[]} entries
 * @param {NotificationDismissals} dismissals
 * @returns {NotificationHistoryEntry[]}
 */
export function applyNotificationDismissals(entries, { readThrough, clearedThrough, dismissals }) {
  const byKey = new Map(dismissals.map(dismissal => [dismissal.key, dismissal]))
  let changed = false
  const next = entries.flatMap(entry => {
    const key = getNotificationKey(entry)
    if (!key) return [entry]
    const dismissal = byKey.get(key)
    // A reminder for a later premiere of the same video is a new notification,
    // so only what happened after it was due applies to it.
    const since = entry.kind === 'live-reminder' ? entry.createdAt - REMINDER_EARLY_MS : 0
    if ((dismissal?.removedAt ?? 0) >= Math.max(since, 1) || entry.createdAt <= clearedThrough) {
      changed = true
      return []
    }
    if (!entry.read && ((dismissal && dismissal.at >= since) || entry.createdAt <= readThrough)) {
      changed = true
      return [{ ...entry, read: true }]
    }
    return [entry]
  })
  return changed ? next : entries
}

/**
 * The entries that were unread and are now read or gone, whose system
 * notifications have become stale.
 * @param {NotificationHistoryEntry[]} previous
 * @param {NotificationHistoryEntry[]} next
 * @returns {NotificationHistoryEntry[]}
 */
export function getDismissedNotificationEntries(previous, next) {
  if (previous === next) return []
  const byId = new Map(next.map(entry => [entry.id, entry]))
  return previous.filter(entry => !entry.read && byId.get(entry.id)?.read !== false)
}
