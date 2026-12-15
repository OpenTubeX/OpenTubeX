import { hasReachedWatchedThreshold } from '../../../history.js'
import { isRecord } from '../../../sharedUtils.js'
import { historyRecord, importResult, parseYouTubeVideoId, spacedTimes } from './records.js'

const YOUTUBE_CHANNEL_ID_LENGTH = 24
const YOUTUBE_CHANNEL_ID_REGEX = /^UC[\w-]{22}$/

/**
 * @param {unknown} channelId
 */
function normalizeChannelId(channelId) {
  if (typeof channelId !== 'string') {
    return ''
  }

  const trimmedChannelId = channelId.trim()
  if (YOUTUBE_CHANNEL_ID_REGEX.test(trimmedChannelId)) {
    return trimmedChannelId
  }

  return ''
}

/**
 * @param {unknown} value
 */
function toFiniteNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null
  }

  return value
}

/**
 * @param {unknown} data
 */
function getSubscriptionArrays(data) {
  if (!isRecord(data)) {
    return []
  }

  return [
    data.localSubscriptions,
    data.subscriptions,
  ].filter(Array.isArray)
}

/**
 * @param {unknown} uploaderUrl
 */
export function extractChannelIdFromUploaderUrl(uploaderUrl) {
  if (typeof uploaderUrl !== 'string') {
    return ''
  }

  const trimmedUploaderUrl = uploaderUrl.trim()
  const channelPathMatch = trimmedUploaderUrl.match(/(?:^|\/)channel\/(UC[\w-]{22})(?:[/?#]|$)/)
  if (channelPathMatch) {
    return channelPathMatch[1]
  }

  if (trimmedUploaderUrl.length === YOUTUBE_CHANNEL_ID_LENGTH) {
    return normalizeChannelId(trimmedUploaderUrl)
  }

  return ''
}

/**
 * @param {unknown} data
 */
export function isLibreTubeBackup(data) {
  return isRecord(data) &&
    (data.format === 'Piped' ||
      Array.isArray(data.watchHistory) ||
      Array.isArray(data.subscriptions) ||
      Array.isArray(data.localSubscriptions))
}

/**
 * @param {object} backupData
 */
export function getLibreTubeSubscriptions(backupData) {
  return getSubscriptionArrays(backupData).flat()
}

/**
 * @param {unknown} data
 */
export function isLibreTubeWatchHistoryBackup(data) {
  return isLibreTubeBackup(data) && Array.isArray(data.watchHistory)
}

/**
 * @param {unknown} subscription
 */
export function convertLibreTubeSubscription(subscription) {
  if (!isRecord(subscription)) {
    return null
  }

  const channelId = normalizeChannelId(subscription.channelId) ||
    normalizeChannelId(subscription.id) ||
    extractChannelIdFromUploaderUrl(subscription.url)

  if (!channelId) {
    return null
  }

  return {
    id: channelId,
    name: typeof subscription.name === 'string' ? subscription.name : '',
    thumbnail: typeof subscription.avatar === 'string'
      ? subscription.avatar
      : typeof subscription.thumbnail === 'string'
        ? subscription.thumbnail
        : null,
  }
}

/**
 * @param {unknown[]} subscriptions
 */
export function convertLibreTubeSubscriptions(subscriptions) {
  const convertedSubscriptions = []
  const seenChannelIds = new Set()

  subscriptions.forEach((subscription) => {
    const convertedSubscription = convertLibreTubeSubscription(subscription)

    if (convertedSubscription && !seenChannelIds.has(convertedSubscription.id)) {
      seenChannelIds.add(convertedSubscription.id)
      convertedSubscriptions.push(convertedSubscription)
    }
  })

  return convertedSubscriptions
}

/**
 * @param {unknown} data
 * @returns {'youtube' | 'newpipe' | 'libretube-backup' | 'libretube-freetube' | null}
 */
export function detectSubscriptionJsonFormat(data) {
  if (Array.isArray(data)) {
    return 'youtube'
  }

  if (!isRecord(data)) {
    return null
  }

  const subscriptionArrays = getSubscriptionArrays(data)
  if (subscriptionArrays.length === 0) {
    return null
  }

  const subscriptions = subscriptionArrays.flat()

  if ((data.format === 'Piped' || Array.isArray(data.localSubscriptions)) &&
    subscriptions.some(subscription => convertLibreTubeSubscription(subscription) !== null)) {
    return 'libretube-backup'
  }

  if (subscriptions.some(subscription => isRecord(subscription) && subscription.channelId != null)) {
    return 'libretube-backup'
  }

  if (data.app_version != null ||
    subscriptions.some(subscription => isRecord(subscription) && subscription.service_id != null)) {
    return 'newpipe'
  }

  if (subscriptions.some(subscription => {
    return isRecord(subscription) &&
      subscription.id != null &&
      subscription.channelId == null &&
      subscription.service_id == null
  })) {
    return 'libretube-freetube'
  }

  return null
}

/**
 * @param {{ watchHistory: unknown[], watchPositions?: unknown }} backupData
 * @param {number} now
 */
export function convertLibreTubeWatchHistory(backupData, now = Date.now()) {
  const historyItems = new Map()
  const watchPositionsByVideoId = new Map()

  if (Array.isArray(backupData.watchPositions)) {
    backupData.watchPositions.forEach((position) => {
      if (!isRecord(position) || typeof position.videoId !== 'string') {
        return
      }

      const watchPosition = toFiniteNumber(position.position)
      if (watchPosition != null) {
        watchPositionsByVideoId.set(position.videoId, watchPosition)
      }
    })
  }

  // LibreTube backs up its history oldest first and has no watch times,
  // so spaced times keep its newest entry on top
  const timeWatchedAt = spacedTimes(backupData.watchHistory.length, now)
  let skipped = 0

  backupData.watchHistory.forEach((item, index) => {
    if (!isRecord(item) || typeof item.videoId !== 'string') {
      skipped++
      return
    }

    const duration = toFiniteNumber(item.duration)
    const isLive = duration == null || duration <= 0
    const watchPosition = watchPositionsByVideoId.get(item.videoId)
    let watchProgress = duration != null && duration > 0 ? duration : 0
    let isWatched = true

    if (watchPosition != null && duration != null && duration > 0) {
      // LibreTube stores positions in milliseconds and durations in seconds
      const positionSeconds = watchPosition / 1000
      watchProgress = Math.min(Math.max(positionSeconds, 0), duration)
      isWatched = hasReachedWatchedThreshold(watchProgress, duration)
    }

    const timeWatched = timeWatchedAt(index)
    historyItems.set(item.videoId, historyRecord({
      videoId: item.videoId,
      title: item.title ?? '',
      author: item.uploader ?? '',
      authorId: extractChannelIdFromUploaderUrl(item.uploaderUrl),
      // History page displays `published`; LibreTube does not store watch timestamps.
      published: timeWatched,
      timeWatched,
      lengthSeconds: isLive ? null : duration,
      watchProgress,
      isWatched,
      isLive,
    }))
  })

  return importResult([...historyItems.values()], skipped)
}

/**
 * LibreTube backups and Piped's and LibreTube's playlist exports
 * @param {unknown} data
 */
export function isLibreTubePlaylistsExport(data) {
  return isRecord(data) && (Array.isArray(data.localPlaylists) || (data.format === 'Piped' && Array.isArray(data.playlists)))
}

/**
 * Spaced add times keep the saved order when sorting by date added. They are
 * made up, so a repeated import must match videos by ID.
 * @param {object[]} videos
 * @param {number} now
 */
function withAddTimes(videos, now) {
  const timeAddedAt = spacedTimes(videos.length, now)
  return videos.map((video, index) => ({ ...video, timeAdded: timeAddedAt(index) }))
}

/**
 * LibreTube backups save local playlists twice: with their video details, and
 * as video URLs in Piped's format, which Piped and LibreTube also export.
 * Videos whose details are missing use their ID as the title, which the
 * Playlists page's repair action replaces.
 * @param {Record<string, any>} data
 * @param {number} now
 */
export function convertLibreTubePlaylists(data, now = Date.now()) {
  const playlists = []
  let skipped = 0
  if (Array.isArray(data.localPlaylists) && data.localPlaylists.length > 0) {
    for (const entry of data.localPlaylists) {
      const name = entry?.playlist?.name
      if (typeof name !== 'string' || !name.trim() || !Array.isArray(entry.videos)) {
        console.warn('Skipping invalid LibreTube playlist', entry)
        skipped++
        continue
      }
      const videos = entry.videos.flatMap((item) => {
        const videoId = parseYouTubeVideoId(item?.videoId)
        if (videoId === null) return []
        const duration = toFiniteNumber(item.duration)
        return [{
          videoId,
          title: typeof item.title === 'string' && item.title ? item.title : videoId,
          author: typeof item.uploader === 'string' ? item.uploader : '',
          authorId: extractChannelIdFromUploaderUrl(item.uploaderUrl),
          lengthSeconds: duration != null && duration > 0 ? duration : 0,
        }]
      })
      const description = entry.playlist.description
      playlists.push({
        playlistName: name,
        // An empty description must not replace the one of a saved playlist with this name
        ...(typeof description === 'string' && description.trim() ? { description } : {}),
        videos: withAddTimes(videos, now),
      })
    }
  } else if (Array.isArray(data.playlists)) {
    for (const playlist of data.playlists) {
      if (!isRecord(playlist) || typeof playlist.name !== 'string' || !playlist.name.trim() || !Array.isArray(playlist.videos)) {
        console.warn('Skipping invalid Piped playlist', playlist)
        skipped++
        continue
      }
      const videos = playlist.videos.map(parseYouTubeVideoId)
        .filter(videoId => videoId !== null)
        .map(videoId => ({ videoId, title: videoId, lengthSeconds: 0 }))
      playlists.push({ playlistName: playlist.name, videos: withAddTimes(videos, now) })
    }
  }
  return importResult(playlists, skipped)
}

/**
 * @param {unknown} data
 */
export function isLibreTubeSearchHistoryBackup(data) {
  return isLibreTubeBackup(data) && Array.isArray(data.searchHistory)
}

/**
 * LibreTube backs up its searches oldest first and without their times.
 * @param {{ searchHistory: unknown[] }} backupData
 * @param {number} now
 */
export function convertLibreTubeSearchHistory(backupData, now = Date.now()) {
  const queries = new Map()
  const searchedAt = spacedTimes(backupData.searchHistory.length, now)
  let skipped = 0
  backupData.searchHistory.forEach((item, index) => {
    const query = isRecord(item) && typeof item.query === 'string' ? item.query.trim() : ''
    if (!query) {
      skipped++
      return
    }
    queries.delete(query)
    queries.set(query, searchedAt(index))
  })
  return importResult(Array.from(queries, ([query, lastUpdatedAt]) => ({ _id: query, query, lastUpdatedAt })), skipped)
}
