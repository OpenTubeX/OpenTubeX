import { getPlatformChannelKey, isKnownPlatform, parsePlatformChannelKey } from '../../platforms/routes.js'
import { isHistoryEntryWatched } from '../../history.js'
import { parseKickChannelSlug } from '../../kickUrls.js'
import { getLocalFileId } from '../../localFiles.js'
import { normalizeHttpUrl } from '../../sharedUtils.js'
import { parseTwitchChannelLogin } from '../../twitchUrls.js'
import { writeStored } from './deviceStorage.js'

// Before media from other sites had history records, it saved only where it was left.
const LEGACY_POSITION_PREFIX = 'externalMediaPosition:'

/**
 * History keys media from other sites by its address, which never looks like a
 * YouTube video ID.
 * @param {unknown} url
 * @returns {string | null}
 */
export function getExternalMediaHistoryId(url) {
  return normalizeHttpUrl(url)
}

/**
 * @param {unknown} videoId
 * @returns {videoId is string}
 */
export function isExternalMediaHistoryId(videoId) {
  // Schemes are case-insensitive, and imports can have any case. Queued files of
  // this device are media from elsewhere too, but never join the history.
  return typeof videoId === 'string' && (/^https?:\/\//i.test(videoId) || getLocalFileId(videoId) !== null)
}

/**
 * Whether a history ID is the page of a Twitch or Kick channel, which only
 * plays its live stream.
 * @param {string} videoId
 */
export function isLiveChannelHistoryId(videoId) {
  return isExternalMediaHistoryId(videoId) && /^\/[^/]+\/?$/.test(URL.parse(videoId)?.pathname ?? '') &&
    Boolean(parseTwitchChannelLogin(videoId) ?? parseKickChannelSlug(videoId))
}

/** How far apart sources can state the start of one live stream */
export const SAME_LIVE_STREAM_TOLERANCE_MS = 60_000

/**
 * Names media from another site in a file name. The query of its address is
 * left out, as it can hold access tokens.
 * @param {string} url
 */
export function getExternalMediaFileNameId(url) {
  const { hostname, pathname } = new URL(url)
  return (hostname.replace(/^www\./, '') + pathname).replaceAll(/[^\w.-]+/g, '-').slice(0, 100).replace(/-$/, '')
}

/**
 * Whether a playlist can save a video. Playlists synced with a YouTube account
 * only take YouTube videos: they leave this device with everything saved in
 * them when the sign-in, its channel or playlist sync changes, or YouTube
 * deletes them, and backups, exports and the sync server skip them.
 * @param {{ youTube?: unknown } | null | undefined} playlist
 * @param {unknown} videoId
 */
export function playlistTakesVideo(playlist, videoId) {
  return !playlist?.youTube || !isExternalMediaHistoryId(videoId)
}

/**
 * Whether saved data, such as an imported playlist entry, keys media from
 * another site by a plain web address in the form the history saves.
 * @param {unknown} videoId
 * @returns {videoId is string}
 */
export function isValidExternalMediaId(videoId) {
  return isExternalMediaHistoryId(videoId) && getExternalMediaHistoryId(videoId) === videoId
}

/**
 * Imported playlist entries of media from other sites, keyed by their address
 * in the form the history saves. Entries with other addresses, such as ones
 * with credentials, are left out. YouTube videos stay as they are.
 * @template {{ videoId?: unknown }} T
 * @param {T[]} videos
 * @returns {T[]}
 */
export function normalizeImportedPlaylistVideos(videos) {
  return videos.flatMap(video => {
    if (!isExternalMediaHistoryId(video.videoId)) return [video]
    const videoId = getExternalMediaHistoryId(video.videoId)
    if (videoId === null) return []
    return [videoId === video.videoId ? video : { ...video, videoId }]
  })
}

/**
 * Where a saved video, such as a playlist entry, opens: the watch page, or the
 * media page for media from other sites. Both take the playlist's query.
 * @param {string} videoId
 * @param {Record<string, string | undefined>} [query]
 */
export function savedVideoRoute(videoId, query = {}) {
  return isExternalMediaHistoryId(videoId)
    ? { path: '/external-media', query: { url: videoId, ...query } }
    : { path: `/watch/${videoId}`, query }
}

/**
 * The entry that saves a feed item in a playlist, like the history record of
 * the media page: keyed by its address, with the details lists show for it.
 * Live streams play from their channel's address, so they have none.
 * @param {{ url: string, title?: string, author?: string, platform?: string | null, channelId?: string | null, thumbnail?: string, published?: number | null, duration?: number, viewCount?: number, isLive?: boolean }} item
 * @returns {object | null}
 */
export function externalMediaPlaylistEntry(item) {
  const videoId = getExternalMediaHistoryId(item.url)
  if (videoId === null || item.isLive) return null
  return {
    videoId,
    title: item.title || videoId,
    author: item.author ?? '',
    authorId: getExternalMediaAuthorId(item.platform, item.channelId),
    ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
    lengthSeconds: Number.isFinite(item.duration) && item.duration > 0 ? item.duration : 0,
    published: Number.isFinite(item.published) && item.published > 0 ? item.published : 0,
    ...(Number.isFinite(item.viewCount) ? { viewCount: item.viewCount } : {}),
    type: 'video',
  }
}

/**
 * @param {unknown} url
 * @param {Record<string, object>} historyById
 */
export function isExternalMediaWatched(url, historyById) {
  const videoId = getExternalMediaHistoryId(url)
  return videoId !== null && isHistoryEntryWatched(historyById[videoId])
}

/**
 * Whether the block list hides the media. Every broadcast of a channel shares
 * its address, so live streams can't be hidden.
 * @param {{ url: string, isLive?: boolean }} item
 * @param {Set<string>} hiddenVideoIds
 */
export function isExternalMediaHidden(item, hiddenVideoIds) {
  return hiddenVideoIds.size > 0 && !item.isLive && hiddenVideoIds.has(getExternalMediaHistoryId(item.url))
}

/**
 * As with YouTube subscription videos, an unseen mark from after the media was
 * last watched unmarks it as watched, while watching it again later still counts.
 * @param {{ getters: { getHistoryCacheById: Record<string, object> }, dispatch: (type: string, payload: object) => Promise<unknown> }} store
 * @param {unknown} url
 * @param {number} unseenAt
 */
export function unwatchExternalMediaMarkedUnseen(store, url, unseenAt) {
  const videoId = getExternalMediaHistoryId(url)
  const entry = videoId === null ? undefined : store.getters.getHistoryCacheById[videoId]
  if (!isHistoryEntryWatched(entry) || !(unseenAt > (entry.timeWatched ?? 0))) return
  store.dispatch('updateHistory', { ...entry, isWatched: false })
}

/**
 * The channel of an external history record, saved as its followable key, or
 * empty for sites without channel pages in the app.
 * @param {string | null | undefined} platform
 * @param {string | null | undefined} id
 */
export function getExternalMediaAuthorId(platform, id) {
  return platform && id && isKnownPlatform(platform) ? getPlatformChannelKey({ platform, id }) : ''
}

function hostname(url) {
  return URL.parse(url)?.hostname ?? url
}

/**
 * How lists show an external history record, in the shape of a feed item.
 * @param {object} record
 */
export function externalMediaHistoryItem(record) {
  const channel = parsePlatformChannelKey(record.authorId)
  return {
    url: record.videoId,
    title: record.title && record.title !== record.videoId ? record.title : hostname(record.videoId),
    author: record.author ?? '',
    platform: channel?.platform,
    channelId: channel?.id ?? '',
    thumbnail: record.thumbnail ?? '',
    published: Number.isFinite(record.published) && record.published > 0 ? record.published : null,
    duration: record.lengthSeconds,
    viewCount: record.viewCount ?? undefined,
    isLive: record.isLive === true,
  }
}

/**
 * Turns the positions saved before media from other sites had history records
 * into records, and removes them. Records the history already has win.
 * @param {Record<string, object>} historyById
 * @param {number | null} cutoff positions saved before this are dropped
 * @returns {{ records: object[], keys: string[] }}
 */
export function readLegacyExternalMediaPositions(historyById, cutoff) {
  const records = []
  const keys = []
  try {
    if (typeof localStorage === 'undefined') return { records, keys }
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (!key?.startsWith(LEGACY_POSITION_PREFIX)) continue
      keys.push(key)
      const videoId = getExternalMediaHistoryId(key.slice(LEGACY_POSITION_PREFIX.length))
      let position
      try {
        position = JSON.parse(localStorage.getItem(key) ?? 'null')
      } catch {
        continue
      }
      if (videoId === null || historyById[videoId] || !Number.isFinite(position?.seconds) || position.seconds < 0 ||
        !Number.isFinite(position.updatedAt) || (cutoff !== null && position.updatedAt < cutoff)) continue
      const lengthSeconds = Number.isFinite(position.duration) && position.duration > 0 ? position.duration : 0
      records.push({
        videoId,
        // Sync takes a title equal to the ID for a missing one, which a played copy fills.
        title: videoId,
        author: '',
        authorId: '',
        published: 0,
        description: '',
        lengthSeconds,
        watchProgress: position.seconds,
        isWatched: position.watched === true,
        timeWatched: position.updatedAt,
        isLive: false,
        isUpcoming: false,
        type: 'video',
      })
    }
  } catch (error) {
    console.error('Failed to read saved external media positions:', error)
  }
  return { records, keys }
}

/** @param {string[]} keys */
export function removeLegacyExternalMediaPositions(keys) {
  for (const key of keys) writeStored(key, null)
}
