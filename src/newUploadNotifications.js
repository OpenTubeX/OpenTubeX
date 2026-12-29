import { containsForbiddenText } from './forbiddenText.js'
import { decodeEntities } from './platforms/normalize.js'
import { normalizeSubscriptionChannelSettings } from './renderer/helpers/subscription-channels.js'
import { isWithinDailyWindow, minuteOfDay } from './renderer/helpers/digitalWellbeing.js'

/**
 * Only channels with notifications turned on are included, limited to the
 * feed types that subscription refreshes fetch.
 * @param {{
 *   enabled: boolean,
 *   mode?: import('./notificationModes.js').NotificationMode,
 *   thumbnailUrl?: string | null,
 *   subscriptions: object[],
 *   hiddenFeedTypes?: string[],
 *   showMembersOnly: boolean,
 *   titles: Record<string, string>,
 *   quietHours?: { start: number, end: number } | null,
 *   originalTitles?: boolean,
 *   isChannelBlocked?: (channel: { id: string, name?: string }) => boolean,
 *   forbiddenTitles?: string[],
 *   hiddenChannels?: Set<string>,
 *   hiddenVideoIds?: Set<string>
 * }} input quiet hours are minutes since midnight during which notifications are silent;
 * original titles replace YouTube's auto-translated video titles; `titles` holds the notification
 * title for each feed type, with a {channel} placeholder, and types without one use the channel name
 */
export function createUploadNotificationConfiguration({ enabled, mode = 'both', thumbnailUrl = null, subscriptions, hiddenFeedTypes = [], showMembersOnly, titles, quietHours = null, originalTitles = false, isChannelBlocked = () => false, forbiddenTitles = [], hiddenChannels = new Set(), hiddenVideoIds = new Set() }) {
  const channels = enabled
    ? Object.fromEntries(subscriptions.flatMap(channel => {
        if (typeof channel?.id !== 'string' || channel.id.length === 0) return []
        const settings = normalizeSubscriptionChannelSettings(channel)
        const feedTypes = settings.notificationFeedTypes
          .filter(feedType => settings.feedTypes.includes(feedType) && !hiddenFeedTypes.includes(feedType))
        if (feedTypes.length === 0) return []
        return [[channel.id, {
          name: channel.name ?? '',
          feedTypes,
          membersOnly: showMembersOnly && settings.showMembersOnly,
          // Kept instead of left out, so blocking a channel for a while doesn't
          // drop its baseline and the uploads that wait to become public
          ...(isChannelBlocked(channel) ? { blocked: /** @type {const} */ (true) } : {})
        }]]
      }))
    : {}
  if (Object.keys(channels).length === 0) return { enabled: false }
  // Android keeps a history and defers to the visible app with both and in-app only,
  // and shows no system notifications with in-app only.
  // The thumbnail URL has an {id} placeholder for the video ID.
  return {
    enabled: true,
    mode,
    titles,
    channels,
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    ...(quietHours ? { quietHours } : {}),
    ...(originalTitles ? { originalTitles } : {}),
    ...(forbiddenTitles.length > 0 ? { forbiddenTitles } : {}),
    ...(hiddenChannels.size > 0 ? { hiddenChannels: [...hiddenChannels] } : {}),
    ...(hiddenVideoIds.size > 0 ? { hiddenVideoIds: [...hiddenVideoIds] } : {})
  }
}

/**
 * Whether a block list matches an upload. As in the feeds, the text of posts
 * doesn't count. Mirrored by UploadNotifications.java.
 * @param {{ forbiddenTitles?: string[], hiddenChannels?: string[], hiddenVideoIds?: string[] } | null | undefined} configuration
 * @param {string} feedType
 * @param {{ id: string, title: string, author?: string, channelIds?: string[] }} upload
 * @param {string} [shownTitle] the title that the notification shows, if it isn't the feed's
 */
export function isUploadBlocked(configuration, feedType, upload, shownTitle) {
  // Hidden channels are listed by ID or name
  if (configuration?.hiddenChannels?.some(channel => channel === upload.author || upload.channelIds?.includes(channel))) return true
  if (feedType === 'posts') return false
  return configuration?.hiddenVideoIds?.includes(upload.id) === true ||
    containsForbiddenText([upload.title, shownTitle, upload.author], configuration?.forbiddenTitles ?? [])
}

/**
 * Whether notifications should be silent. Mirrored by UploadNotifications.java.
 * @param {{ start: number, end: number } | undefined} quietHours
 * @param {Date} [date]
 */
export function isWithinQuietHours(quietHours, date = new Date()) {
  return quietHours != null && isWithinDailyWindow(minuteOfDay(date), quietHours.start, quietHours.end)
}

const KNOWN_ID_LIMIT = 200
const NOTIFIED_ID_LIMIT = 1000
// Feeds can surface older entries, for example when a video becomes public.
const MAXIMUM_AGE_MS = 7 * 86_400_000

/**
 * Reduces parsed feed entries to the fields notifications need, newest first.
 * @param {unknown} entries
 * @returns {{ id: string, title: string, published: number, live: boolean, upcoming: boolean, membersOnly: boolean, author?: string, channelIds: string[] }[]}
 *   `channelIds` are the uploader and its collaborators, as far as the feed names them
 */
export function normalizeUploadEntries(entries) {
  if (!Array.isArray(entries)) return []
  return entries.flatMap(entry => {
    const id = entry?.videoId ?? entry?.postId
    if (typeof id !== 'string' || id.length === 0) return []
    const title = typeof entry.title === 'string'
      ? entry.title
      : typeof entry.postText === 'string' ? htmlToText(entry.postText) : ''
    return [{
      id,
      title,
      published: Number(entry.published ?? entry.publishedTime) || 0,
      live: entry.liveNow === true,
      upcoming: entry.isUpcoming === true,
      membersOnly: entry.isMembersOnly === true,
      author: typeof entry.author === 'string' ? entry.author : undefined,
      channelIds: [entry.authorId, ...(entry.collaborators ?? []).map(({ id }) => id)].filter(channelId => typeof channelId === 'string')
    }]
  })
}

/**
 * @param {string} html
 */
function htmlToText(html) {
  const breaks = html.replaceAll(/<br\s*\/?>/gi, '\n')
  // Scan instead of matching /<[^>]*>/, which retries every unclosed '<' to the end.
  // One pass removes each '<' through the next '>'; any '<' left has no '>' after it.
  let text = ''
  for (let index = 0; index < breaks.length;) {
    const open = breaks.indexOf('<', index)
    const close = open < 0 ? -1 : breaks.indexOf('>', open)
    if (close < 0) {
      text += breaks.slice(index)
      break
    }
    text += breaks.slice(index, open)
    index = close + 1
  }
  return decodeEntities(text)
}

/** @returns {{ known: Record<string, string[]>, notified: string[], withheld?: Record<string, string[]>, upcoming?: Record<string, string[]> }} */
export function createUploadNotificationState() {
  return { known: {}, notified: [] }
}

/**
 * Drops the baselines of feeds whose notifications are off, so turning them on
 * again does not report what was uploaded in the meantime.
 * @param {ReturnType<typeof createUploadNotificationState>} state
 * @param {ReturnType<typeof createUploadNotificationConfiguration>} configuration
 * @returns {boolean} whether any baseline was dropped
 */
export function forgetUnconfiguredFeeds(state, configuration) {
  let changed = false
  for (const key of Object.keys(state.known)) {
    const separator = key.lastIndexOf(':')
    if (configuration.channels?.[key.slice(0, separator)]?.feedTypes.includes(key.slice(separator + 1))) continue
    delete state.known[key]
    changed = true
  }
  for (const byChannel of [state.withheld, state.upcoming]) {
    for (const channelId of Object.keys(byChannel ?? {})) {
      if (configuration.channels?.[channelId]?.feedTypes.length > 0) continue
      delete byChannel[channelId]
      changed = true
    }
  }
  return changed
}

/**
 * Records a channel feed and returns its entries that appeared since the last
 * observation. The first observation of a feed only establishes a baseline,
 * and a response without overlap is treated as a replaced list, not as uploads.
 * Both still return videos that a feed of the channel listed as upcoming.
 * Upcoming entries are skipped until they go live or are published. Their IDs
 * are kept per channel, as newer uploads can be listed above them by then.
 * @param {ReturnType<typeof createUploadNotificationState>} state
 * @param {string} channelId
 * @param {string} feedType
 * @param {ReturnType<typeof normalizeUploadEntries>} entries
 * @param {number} [now]
 */
export function takeNewUploads(state, channelId, feedType, entries, now = Date.now()) {
  const key = `${channelId}:${feedType}`
  const available = entries.filter(entry => !entry.upcoming)
  const known = state.known[key]
  // Shorts and streams can move between feeds, so IDs another feed of the channel
  // already recorded are not new, even when this feed's baseline is younger.
  // Each refresh observes every feed, so this scans the keys without copying them.
  const knownElsewhere = new Set()
  const channelPrefix = `${channelId}:`
  for (const otherKey in state.known) {
    if (otherKey === key || !otherKey.startsWith(channelPrefix)) continue
    for (const id of state.known[otherKey]) knownElsewhere.add(id)
  }
  state.known[key] = [...new Set([...available.map(entry => entry.id), ...(known ?? [])])].slice(0, KNOWN_ID_LIMIT)
  const availableIds = new Set(available.map(entry => entry.id))
  const scheduled = new Set(state.upcoming?.[channelId])
  const nextUpcoming = [...new Set([...entries.filter(entry => entry.upcoming).map(entry => entry.id), ...scheduled])]
    .filter(id => !availableIds.has(id)).slice(0, KNOWN_ID_LIMIT)
  state.upcoming ??= {}
  if (nextUpcoming.length > 0) state.upcoming[channelId] = nextUpcoming
  else delete state.upcoming[channelId]

  const knownIds = new Set(known)
  const firstKnownIndex = known?.length === 0
    ? available.length
    : available.findIndex(entry => knownIds.has(entry.id))
  // Shorts and streams can also appear in another feed of the same channel.
  const notifiedIds = new Set(state.notified)
  const uploads = available.filter((entry, index) => (
    (index < firstKnownIndex || (scheduled.has(entry.id) && !knownIds.has(entry.id))) &&
    !notifiedIds.has(entry.id) && !knownElsewhere.has(entry.id) &&
    (entry.live || entry.published === 0 || now - entry.published <= MAXIMUM_AGE_MS)
  ))
  state.notified = [...uploads.map(entry => entry.id), ...state.notified].slice(0, NOTIFIED_ID_LIMIT)
  return uploads
}

/**
 * Like takeNewUploads, but withholds members-only uploads unless they are shown.
 * The baseline still records them, so turning members-only content on does not
 * report old ones. A withheld upload notifies once it is no longer members-only,
 * as members-first videos do when they become public. Withheld IDs are kept per
 * channel because shorts and streams can move between a channel's feeds.
 * @param {ReturnType<typeof createUploadNotificationState>} state
 * @param {string} channelId
 * @param {string} feedType
 * @param {ReturnType<typeof normalizeUploadEntries>} entries
 * @param {boolean} showMembersOnly
 * @param {number} [now]
 */
export function takeVisibleUploads(state, channelId, feedType, entries, showMembersOnly, now = Date.now()) {
  // Once members-only content is shown, withheld uploads are already accessible.
  const withheld = showMembersOnly ? [] : state.withheld?.[channelId] ?? []
  const released = entries.filter(entry => !entry.membersOnly && !entry.upcoming && withheld.includes(entry.id))
  const uploads = takeNewUploads(state, channelId, feedType, entries, now)
  const visible = uploads.filter(entry => showMembersOnly || !entry.membersOnly)
  const releasedIds = new Set(released.map(entry => entry.id))
  const nextWithheld = [
    ...uploads.filter(entry => !visible.includes(entry)).map(entry => entry.id),
    ...withheld.filter(id => !releasedIds.has(id))
  ].slice(0, KNOWN_ID_LIMIT)
  state.withheld = { ...state.withheld, [channelId]: nextWithheld }
  if (nextWithheld.length === 0) delete state.withheld[channelId]
  return [...released, ...visible.filter(entry => !releasedIds.has(entry.id))]
}

/**
 * The thumbnail of an uploaded video, if the configuration has one. Posts have none.
 * @param {{ thumbnailUrl?: string } | null | undefined} configuration
 * @param {string} feedType
 * @param {string} id
 */
export function getUploadThumbnailUrl(configuration, feedType, id) {
  return feedType !== 'posts' && typeof configuration?.thumbnailUrl === 'string'
    ? configuration.thumbnailUrl.replace('{id}', encodeURIComponent(id))
    : undefined
}

/**
 * @param {string} feedType
 * @param {string} id
 */
export function getUploadUrl(feedType, id) {
  if (feedType === 'posts') return `https://www.youtube.com/post/${encodeURIComponent(id)}`
  if (feedType === 'shorts') return `https://www.youtube.com/shorts/${encodeURIComponent(id)}`
  return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`
}
