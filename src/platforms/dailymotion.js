// @ts-check
import { loadChannelWithPage } from './channelWithPage.js'
import { count, decodeEntities, emptyPage, httpsUrl, removeAll, siteUrl, text, unixTimestamp } from './normalize.js'
import { platformRequest } from './request.js'
import { getPlatformMetadata } from './routes.js'
import { searchDurationMinutes, searchTimeStart } from './searchFilters.js'

/**
 * Dailymotion, through its public REST API. Users are the channels,
 * identified by their xid, which stays the same when they change their
 * username. Their pages have the username, which the API also takes.
 *
 * @typedef {import('./types.js').Platform} Platform
 * @typedef {import('./types.js').PlatformChannel} PlatformChannel
 * @typedef {import('./types.js').PlatformChannelTab} PlatformChannelTab
 * @typedef {import('./types.js').PlatformFetch} PlatformFetch
 * @typedef {import('./types.js').PlatformItem} PlatformItem
 * @typedef {import('./types.js').PlatformPage} PlatformPage
 * @typedef {import('./types.js').PlatformPlaylist} PlatformPlaylist
 * @typedef {import('./types.js').PlatformResult} PlatformResult
 */

const PLATFORM = 'dailymotion'
const API_URL = 'https://api.dailymotion.com'
const WEB_URL = 'https://www.dailymotion.com'
const WEB_HOSTS = ['dailymotion.com', 'www.dailymotion.com']
const PAGE_SIZE = 20

const USER_FIELDS = 'id,username,screenname,url,avatar_360_url,cover_url,description,followers_total,status'
const OWNER_FIELDS = 'owner,owner.screenname,owner.username,owner.avatar_80_url'
const VIDEO_FIELDS = `id,title,${OWNER_FIELDS},thumbnail_360_url,created_time,start_time,duration,views_total,mode,onair,private,published`
const PLAYLIST_FIELDS = `id,name,${OWNER_FIELDS},thumbnail_360_url,videos_total,private`

/** The IDs of users, videos and playlists */
const XID_PATTERN = /^x[\da-z]{1,19}$/i
/** Usernames, without dot-only ones that would climb API paths */
const USERNAME_PATTERN = /^(?!\.+$)[\w.-]{1,100}$/
const PAGE_PATTERN = /^[1-9]\d{0,4}$/
/** First path segments of Dailymotion pages that aren't users */
const RESERVED_PATHS = new Set([
  'account', 'crawler', 'embed', 'explore', 'following', 'hashtag', 'library', 'player', 'playlist', 'search',
  'settings', 'signin', 'signup', 'swf', 'tag', 'upload', 'video'
])
/** Pages below a user's page that still show the user */
const USER_SUBPAGES = new Set(['videos', 'playlists'])

/**
 * Descriptions are HTML with line breaks. Text that only looks like an
 * entity, such as a lone `&`, stays as it is.
 * @param {unknown} value
 */
function htmlText(value) {
  return decodeEntities(removeAll(text(value).replaceAll(/<br\s*\/?>/gi, '\n'), /<[^>]*>/g)).trim()
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function isXid(value) {
  return typeof value === 'string' && XID_PATTERN.test(value)
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function isUsername(value) {
  return typeof value === 'string' && USERNAME_PATTERN.test(value) && !RESERVED_PATHS.has(value.toLowerCase())
}

/**
 * @param {any} data a user in an API response
 * @returns {PlatformChannel | null}
 */
function parseUser(data) {
  if (!data || typeof data !== 'object' || !isXid(data.id) || (data.status !== undefined && data.status !== 'active')) return null
  const username = isUsername(data.username) ? data.username : ''
  /** @type {PlatformChannel} */
  const channel = {
    platform: PLATFORM,
    id: data.id,
    name: text(data.screenname) || username || data.id,
    url: `${WEB_URL}/${encodeURIComponent(username || data.id)}`
  }
  const avatar = httpsUrl(data.avatar_360_url)
  const banner = httpsUrl(data.cover_url)
  const description = htmlText(data.description)
  const followerCount = count(data.followers_total)
  if (avatar) channel.avatar = avatar
  if (banner) channel.banner = banner
  if (description) channel.description = description
  if (followerCount !== undefined) channel.followerCount = followerCount
  return channel
}

/**
 * The fields of a video or playlist's owner.
 * @param {any} data
 * @returns {{ author: string, channelId: string, authorAvatar: string }}
 */
function owner(data) {
  return {
    author: text(data['owner.screenname']) || text(data['owner.username']),
    channelId: isXid(data.owner) ? data.owner : '',
    authorAvatar: httpsUrl(data['owner.avatar_80_url'])
  }
}

/**
 * @param {any} video a video in an API response
 * @returns {PlatformItem | null}
 */
function parseVideo(video) {
  if (!video || typeof video !== 'object' || !isXid(video.id) || video.private === true || video.published === false) return null
  const { author, channelId, authorAvatar } = owner(video)
  const isLive = video.mode === 'live'
  const start = unixTimestamp(video.start_time)
  /** @type {PlatformItem} */
  const item = {
    platform: PLATFORM,
    id: video.id,
    url: `${WEB_URL}/video/${video.id}`,
    title: text(video.title) || author,
    author,
    channelId,
    thumbnail: httpsUrl(video.thumbnail_360_url),
    published: unixTimestamp(video.created_time)
  }
  if (authorAvatar) item.authorAvatar = authorAvatar
  const duration = count(video.duration)
  const viewCount = count(video.views_total)
  if (isLive && video.onair === true) {
    item.isLive = true
  } else if (isLive && start !== null && start > Date.now()) {
    item.isUpcoming = true
    item.published = start
  } else if (!isLive && duration !== undefined) {
    item.duration = duration
  }
  if (viewCount !== undefined) item.viewCount = viewCount
  return item
}

/**
 * @param {any} data a playlist in an API response
 * @returns {PlatformPlaylist | null}
 */
function parsePlaylist(data) {
  if (!data || typeof data !== 'object' || !isXid(data.id) || data.private === true) return null
  const { author, channelId, authorAvatar } = owner(data)
  /** @type {PlatformPlaylist} */
  const playlist = {
    platform: PLATFORM,
    id: data.id,
    url: `${WEB_URL}/playlist/${data.id}`,
    title: text(data.name),
    author,
    channelId,
    thumbnail: httpsUrl(data.thumbnail_360_url)
  }
  if (authorAvatar) playlist.authorAvatar = authorAvatar
  const itemCount = count(data.videos_total)
  if (itemCount !== undefined) playlist.itemCount = itemCount
  return playlist
}

/**
 * @param {any} video
 * @returns {PlatformResult | null}
 */
function videoResult(video) {
  const item = parseVideo(video)
  return item ? { kind: 'item', item } : null
}

/**
 * @param {any} data
 * @returns {PlatformResult | null}
 */
function playlistResult(data) {
  const playlist = parsePlaylist(data)
  return playlist ? { kind: 'playlist', playlist } : null
}

/**
 * @param {any} data
 * @returns {PlatformResult | null}
 */
function userResult(data) {
  const channel = parseUser(data)
  return channel ? { kind: 'channel', channel } : null
}

/**
 * @param {PlatformFetch} fetch
 * @param {string} path
 * @param {Record<string, string | number>} params
 * @param {AbortSignal} [signal]
 * @returns {Promise<any>} the response, or null for unknown users, videos and playlists
 */
async function request(fetch, path, params, signal) {
  const url = new URL(`${API_URL}${path}`)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value))
  return platformRequest(fetch, url.href, { platform: 'Dailymotion', signal })
}

/**
 * A page of a list. Continuations are the number of the next page.
 * @param {PlatformFetch} fetch
 * @param {string} path
 * @param {Record<string, string>} params
 * @param {string | null} continuation
 * @param {(entry: any) => PlatformResult | null} toResult
 * @param {AbortSignal} [signal]
 * @returns {Promise<PlatformPage>}
 */
async function listPage(fetch, path, params, continuation, toResult, signal) {
  if (continuation !== null && !PAGE_PATTERN.test(continuation)) return emptyPage()
  const page = continuation === null ? 1 : Number(continuation)
  const data = await request(fetch, path, { ...params, limit: PAGE_SIZE, page }, signal)
  const entries = Array.isArray(data?.list) ? data.list : []
  return {
    results: entries.flatMap(entry => toResult(entry) ?? []),
    continuation: entries.length > 0 && data.has_more === true ? String(page + 1) : null
  }
}

/**
 * @param {PlatformFetch} fetch
 * @param {string} id an xid or username
 * @param {PlatformChannelTab} tab
 * @param {string | null} continuation
 * @param {AbortSignal} [signal]
 * @returns {Promise<PlatformPage>}
 */
function userPage(fetch, id, tab, continuation, signal) {
  if (!isUsername(id)) return Promise.resolve(emptyPage())
  const base = `/user/${encodeURIComponent(id)}`
  if (tab === 'videos') {
    return listPage(fetch, `${base}/videos`, { fields: VIDEO_FIELDS, sort: 'recent' }, continuation, videoResult, signal)
  }
  if (tab === 'playlists') {
    return listPage(fetch, `${base}/playlists`, { fields: PLAYLIST_FIELDS }, continuation, playlistResult, signal)
  }
  return Promise.resolve(emptyPage())
}

/**
 * The lowercase path segments of a Dailymotion page.
 * @param {unknown} input
 * @returns {string[] | null}
 */
function dailymotionPath(input) {
  const url = siteUrl(input, WEB_HOSTS, { bareHost: true })
  if (!url) return null
  try {
    return url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  } catch {
    return null
  }
}

/**
 * User pages, also older ones below `/user/`.
 * @param {string} url
 * @returns {string | null}
 */
function parseChannelUrl(url) {
  const segments = dailymotionPath(url)
  if (segments?.[0] === 'user') segments.shift()
  if (!segments || segments.length < 1 || segments.length > 2) return null
  const [username, subpage] = segments
  return isUsername(username) && (subpage === undefined || USER_SUBPAGES.has(subpage.toLowerCase())) ? username : null
}

/**
 * @param {PlatformFetch} fetch
 * @param {string} id
 * @param {AbortSignal} [signal]
 * @returns {Promise<PlatformChannel | null>}
 */
async function getChannel(fetch, id, signal) {
  if (!isUsername(id)) return null
  return parseUser(await request(fetch, `/user/${encodeURIComponent(id)}`, { fields: USER_FIELDS }, signal))
}

/**
 * @param {import('./types.js').PlatformSearchOptions} [options]
 * @returns {Record<string, string>}
 */
function searchFilterParams({ sort, time, duration } = {}) {
  const start = searchTimeStart(time)
  const minutes = searchDurationMinutes(duration)
  return {
    ...(sort === 'date' ? { sort: 'recent' } : sort === 'popularity' ? { sort: 'visited' } : {}),
    ...(start === null ? {} : { created_after: String(Math.floor(start / 1000)) }),
    ...(minutes?.min ? { longer_than: String(minutes.min) } : {}),
    ...(minutes?.max ? { shorter_than: String(minutes.max) } : {})
  }
}

/** @type {Platform} */
const dailymotion = {
  ...getPlatformMetadata(PLATFORM),
  parseChannelUrl,
  getChannel,

  getChannelPage(fetch, channel, tab, continuation, signal) {
    return userPage(fetch, channel.id, tab, continuation, signal)
  },

  // The API takes usernames as well as xids, so the page loads alongside the channel
  getChannelWithPage(fetch, id, tab, signal) {
    if (!isUsername(id)) return Promise.resolve(null)
    return loadChannelWithPage(dailymotion, fetch, id, tab, signal, userPage(fetch, id, tab, null, signal))
  },

  // A live that started before the newest uploads isn't on their first page
  async getLatestItems(fetch, channel, signal) {
    if (!isUsername(channel.id)) return []
    const [lives, uploads] = await Promise.all([
      listPage(fetch, `/user/${encodeURIComponent(channel.id)}/videos`, { fields: VIDEO_FIELDS, flags: 'live_onair' }, null, videoResult, signal)
        .catch((error) => {
          if (signal?.aborted) throw error
          return emptyPage()
        }),
      userPage(fetch, channel.id, 'videos', null, signal)
    ])
    // A live that ends between both requests is listed by the uploads as it is now
    /** @type {Map<string, PlatformItem>} */
    const items = new Map()
    for (const result of [...lives.results, ...uploads.results]) {
      if (result.kind === 'item') items.set(result.item.id, result.item)
    }
    // Lives on air stay first when only the uploads loaded
    return [...items.values()].sort((a, b) => Number(b.isLive === true) - Number(a.isLive === true))
  },

  // Searching playlists needs an account, and longer terms are rejected
  search(fetch, query, type, continuation, signal, options) {
    const terms = typeof query === 'string' ? query.trim() : ''
    if (!terms || terms.length > 150) return Promise.resolve(emptyPage())
    if (type === 'videos') return listPage(fetch, '/videos', { search: terms, fields: VIDEO_FIELDS, ...searchFilterParams(options) }, continuation, videoResult, signal)
    if (type === 'channels') return listPage(fetch, '/users', { search: terms, fields: USER_FIELDS }, continuation, userResult, signal)
    return Promise.resolve(emptyPage())
  },

  async getPlaylist(fetch, id, continuation, signal) {
    if (!isXid(id)) return { playlist: null, page: emptyPage() }
    const path = `/playlist/${encodeURIComponent(id)}`
    const [data, page] = await Promise.all([
      request(fetch, path, { fields: PLAYLIST_FIELDS }, signal),
      listPage(fetch, `${path}/videos`, { fields: VIDEO_FIELDS }, continuation, videoResult, signal)
    ])
    const playlist = parsePlaylist(data)
    return playlist ? { playlist, page } : { playlist: null, page: emptyPage() }
  }
}

export default dailymotion
