// @ts-check
import { getKickChannelUrl, isKickSlug, KICK_STREAM_ID_PATTERN, parseKickChannelSlug } from './kickUrls.js'
import { getTwitchLiveNotificationTarget } from './twitchFollows.js'
import { parseTwitchChannelLogin } from './twitchUrls.js'

/**
 * Where the notifications about live streams lead, for the platforms with
 * `liveNotifications`. A channel's `login` names it in its address.
 *
 * @typedef {{ kind: 'live', path: string, query: { url: string, stream: string } }} LiveNotificationTarget
 */

/** @type {Record<string, { parseLogin: (url: unknown) => string | null, getTarget: (login: unknown, streamId: unknown) => LiveNotificationTarget | null }>} */
const PLATFORMS = {
  twitch: { parseLogin: parseTwitchChannelLogin, getTarget: getTwitchLiveNotificationTarget },
  kick: {
    parseLogin: parseKickChannelSlug,
    getTarget: (login, streamId) => isKickSlug(login) && typeof streamId === 'string' && KICK_STREAM_ID_PATTERN.test(streamId)
      ? { kind: 'live', path: '/external-media', query: { url: getKickChannelUrl(login), stream: streamId } }
      : null
  }
}

/**
 * The stream is part of the target, so that dismissing the notification about
 * one broadcast doesn't dismiss the ones about later broadcasts of the channel.
 * @param {string} platform
 * @param {unknown} login
 * @param {unknown} streamId
 * @returns {LiveNotificationTarget | null}
 */
export function getLiveNotificationTarget(platform, login, streamId) {
  return Object.hasOwn(PLATFORMS, platform) ? PLATFORMS[platform].getTarget(login, streamId) : null
}

/**
 * The channel that an address belongs to, on the platforms with live notifications.
 * @param {unknown} url
 * @returns {{ platform: string, login: string } | null}
 */
export function parseLiveChannel(url) {
  for (const [platform, { parseLogin }] of Object.entries(PLATFORMS)) {
    const login = parseLogin(url)
    if (login) return { platform, login }
  }
  return null
}

/**
 * The channel whose live stream an address shows: only the channel's own
 * address does, unlike its clips and videos.
 * @param {unknown} url
 */
export function parseLiveStreamChannel(url) {
  const channel = parseLiveChannel(url)
  try {
    return channel && new URL(String(url)).pathname.replace(/\/$/, '').toLowerCase() === `/${channel.login}` ? channel : null
  } catch {
    return null
  }
}

/**
 * Whether two addresses belong to the same channel.
 * @param {{ platform: string, login: string } | null} left
 * @param {{ platform: string, login: string } | null} right
 */
export function isSameLiveChannel(left, right) {
  return left !== null && right !== null && left.platform === right.platform && left.login === right.login
}

/**
 * The notification about a live stream on Android, whose ID keeps the channel
 * with the stream.
 * @param {string} platform
 * @param {string} login
 * @param {string} streamId
 */
export function getAndroidLiveNotification(platform, login, streamId) {
  return { feedType: platform, id: `${login}/${streamId}` }
}

/**
 * Where a notification from `getAndroidLiveNotification` leads.
 * @param {string} feedType
 * @param {unknown} id
 */
export function parseAndroidLiveNotification(feedType, id) {
  const parts = typeof id === 'string' ? id.split('/') : []
  return parts.length === 2 ? getLiveNotificationTarget(feedType, parts[0], parts[1]) : null
}

/**
 * @param {string} feedType
 */
export function isLiveNotificationFeedType(feedType) {
  return Object.hasOwn(PLATFORMS, feedType)
}
