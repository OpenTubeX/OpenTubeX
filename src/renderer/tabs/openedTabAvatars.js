import { shallowReactive } from 'vue'
import { getExternalMediaUrl } from './tabPageIcon.js'
import { createInvidiousFeedParsers } from '../helpers/api/invidious-feed-parsers.js'

// Always given the instance, so the parsers' own instance is never read
const { youtubeImageUrlToInvidious } = createInvidiousFeedParsers(() => '')

// Far more tabs than a session opens from lists; the oldest entries go first.
const OPENED_TAB_AVATAR_LIMIT = 200

/**
 * Avatars of channels, and creator avatars of videos and media, opened from
 * links that already showed them, so their tabs show them before the pages load their own.
 * @type {Map<string, string>}
 */
const avatars = shallowReactive(new Map())

/**
 * @param {string | undefined} path
 * @param {string | null | undefined} mediaUrl
 * @returns {string | null}
 */
function getKey(path, mediaUrl) {
  const videoId = path?.match(/^\/watch\/([^/]+)/)?.[1]
  if (videoId) return `video:${videoId}`
  const channelId = path?.match(/^\/channel\/([^/]+)/)?.[1]
  if (channelId) return `channel:${channelId}`
  if (path === '/external-media' && mediaUrl) return `media:${mediaUrl}`
  return null
}

/**
 * @param {string} path the internal path being opened
 * @param {Record<string, unknown> | undefined} query
 * @param {string | null | undefined} avatar
 */
export function rememberOpenedTabAvatar(path, query, avatar) {
  if (typeof avatar !== 'string' || avatar === '') return
  let mediaUrl = null
  if (path === '/external-media') {
    try {
      mediaUrl = new URL(String(query?.url)).href
    } catch {
      return
    }
  }
  const key = getKey(path, mediaUrl)
  if (!key) return

  avatars.delete(key)
  avatars.set(key, avatar.startsWith('//') ? `https:${avatar}` : avatar)
  if (avatars.size > OPENED_TAB_AVATAR_LIMIT) {
    avatars.delete(avatars.keys().next().value)
  }
}

/**
 * @param {{ route?: { path?: string, fullPath?: string, query?: { url?: string } }, url?: string }} tab
 * @returns {string | null}
 */
export function getOpenedTabAvatar(tab) {
  const path = tab?.route?.path
  const key = getKey(path, path === '/external-media' ? getExternalMediaUrl(tab)?.href : null)
  return key ? avatars.get(key) ?? null : null
}

/**
 * Saved subscriptions keep YouTube's image URLs, which Invidious users load through their instance.
 * @param {object} getters
 * @param {string} url
 * @returns {string}
 */
function getBackendImageUrl(getters, url) {
  const normalized = url.startsWith('//') ? `https:${url}` : url
  if (getters.getBackendPreference !== 'invidious') return normalized
  return youtubeImageUrlToInvidious(normalized, getters.getCurrentInvidiousInstanceUrl)
}

/**
 * The remote avatar of a channel, video or media tab that is known without a
 * request: loaded by a page this session, of a subscribed channel, or shown by
 * the link that opened the tab.
 * @param {object} getters the store's getters
 * @param {{ route?: { path?: string, fullPath?: string, query?: { url?: string } }, url?: string }} tab
 * @returns {string | null}
 */
export function getKnownTabAvatarUrl(getters, tab) {
  const path = tab?.route?.path ?? ''
  const channelId = path.match(/^\/channel\/([^/]+)/)?.[1]
  if (channelId) {
    const subscribed = getters.getSubscribedChannelsById?.get(channelId)?.thumbnail
    return getters.getChannelThumbnail(channelId) ??
      (subscribed ? getBackendImageUrl(getters, subscribed) : null) ??
      getOpenedTabAvatar(tab)
  }

  const videoId = path.match(/^\/watch\/([^/]+)/)?.[1]
  if (videoId) return getters.getVideoAvatar(videoId) ?? getOpenedTabAvatar(tab)

  return getOpenedTabAvatar(tab)
}
