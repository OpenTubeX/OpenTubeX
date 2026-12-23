import { calculatePublishedDate } from './feed-metadata.js'
import { isLocalizedRelativeTime, parseRelativeDay, parseYouTubeDate } from './youtube-text.js'

const YOUTUBE_THUMBNAIL_ORIGIN = 'https://i.ytimg.com'
const YOUTUBE_AVATAR_ORIGIN = 'https://yt3.googleusercontent.com'

function canonicalYouTubeImageUrl(url, proxiedPath, youtubeOrigin) {
  if (typeof url !== 'string' || url === '') return null

  try {
    const parsedUrl = new URL(url)
    if (parsedUrl.pathname.startsWith(proxiedPath)) {
      return `${youtubeOrigin}${parsedUrl.pathname.slice(proxiedPath.length)}${parsedUrl.search}`
    }
  } catch {
    return url
  }

  return url
}

export function canonicalPlaylistThumbnailUrl(url) {
  return canonicalYouTubeImageUrl(url, '/vi/', `${YOUTUBE_THUMBNAIL_ORIGIN}/vi/`)
}

export function canonicalChannelAvatarUrl(url) {
  return canonicalYouTubeImageUrl(url, '/ggpht/', `${YOUTUBE_AVATAR_ORIGIN}/`)
}

export function createPlaylistBookmark({
  id,
  title,
  description = '',
  thumbnailUrl = null,
  videoCount = null,
  uploaderId,
  uploaderName,
  uploaderAvatar = null,
  uploaderVerified = false,
  updatedAt = null,
  isShow = false,
  savedAt = Date.now(),
}) {
  const bookmark = {
    playlist: {
      id,
      title,
      description,
      thumbnail_url: canonicalPlaylistThumbnailUrl(thumbnailUrl),
      video_count: Number.isFinite(videoCount) ? videoCount : null,
    },
    uploader: {
      id: uploaderId,
      name: uploaderName,
      avatar: canonicalChannelAvatarUrl(uploaderAvatar),
      verified: uploaderVerified,
    },
    savedAt,
  }
  if (Number.isFinite(updatedAt)) bookmark.updatedAt = updatedAt
  if (isShow) bookmark.isShow = true
  return bookmark
}

/**
 * Applies freshly loaded playlist metadata to a saved playlist.
 * `updatedAt` is when the channel last changed the playlist, and `isShow` marks
 * shows, which reopen with their seasons. Both stay local, as sync only sends
 * the `playlist` and `uploader` metadata. Only links to shows say a playlist is
 * one, so other links leave the mark.
 * @param {any} bookmark
 * @param {{ title: string, description: string, thumbnailUrl: string | null, videoCount: number,
 *   uploaderId: string, uploaderName: string, uploaderAvatar: string | null, updatedAt: number | null, isShow?: boolean }} metadata
 * @returns {any} the same bookmark when nothing changed
 */
export function updatePlaylistBookmarkMetadata(bookmark, metadata) {
  const updated = {
    ...bookmark,
    playlist: {
      ...bookmark.playlist,
      title: metadata.title,
      description: metadata.description ?? '',
      thumbnail_url: canonicalPlaylistThumbnailUrl(metadata.thumbnailUrl),
      video_count: Number.isFinite(metadata.videoCount) ? metadata.videoCount : null,
    },
    uploader: {
      ...bookmark.uploader,
      id: metadata.uploaderId,
      name: metadata.uploaderName,
      avatar: canonicalChannelAvatarUrl(metadata.uploaderAvatar),
    },
  }
  if (Number.isFinite(metadata.updatedAt)) updated.updatedAt = metadata.updatedAt
  if (metadata.isShow) updated.isShow = true
  return JSON.stringify(updated) === JSON.stringify(bookmark) ? bookmark : updated
}

/**
 * Parses the update text of a YouTube playlist, such as "Last updated on Jun 17, 2014",
 * "Zuletzt am 17.06.2014 aktualisiert", "Updated today" or "Updated 3 days ago".
 * The text names a day, so this returns the start of that local day, which
 * stays the same however often the playlist is refreshed that day.
 * @param {unknown} text
 * @returns {number | null}
 */
export function parseLocalPlaylistLastUpdated(text) {
  if (typeof text !== 'string') return null

  let date
  const dayOffset = parseRelativeDay(text)
  const timestamp = dayOffset === null ? parseYouTubeDate(text) : null
  if (dayOffset !== null) {
    date = new Date()
    date.setDate(date.getDate() + dayOffset)
  } else if (timestamp !== null) {
    date = new Date(timestamp)
  } else if (/\bago\b/i.test(text) || isLocalizedRelativeTime(text, true)) {
    const published = calculatePublishedDate(text)
    if (published === undefined) return null
    date = new Date(published)
  } else {
    return null
  }

  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

export function isValidPlaylistBookmark(bookmark) {
  return typeof bookmark?.playlist?.id === 'string' && bookmark.playlist.id !== '' &&
    typeof bookmark.playlist.title === 'string' &&
    typeof bookmark?.uploader?.id === 'string' && bookmark.uploader.id !== '' &&
    typeof bookmark.uploader.name === 'string'
}

export function playlistBookmarkToListData(bookmark) {
  const { playlist, uploader } = bookmark
  const savedAt = Number.isFinite(bookmark.savedAt) ? bookmark.savedAt : 0

  return {
    type: 'playlist',
    isPlaylistBookmark: true,
    title: playlist.title,
    playlistName: playlist.title,
    description: playlist.description ?? '',
    playlistId: playlist.id,
    playlistThumbnail: playlist.thumbnail_url ?? '',
    author: uploader.name,
    authorId: uploader.id,
    authorVerified: uploader.verified === true,
    authorThumbnails: uploader.avatar ? [{ url: uploader.avatar }] : [],
    videoCount: Number.isFinite(playlist.video_count) ? playlist.video_count : 0,
    createdAt: savedAt,
    // Sort saved playlists by the channel's last change once it is known
    lastUpdatedAt: Number.isFinite(bookmark.updatedAt) ? bookmark.updatedAt : savedAt,
    videos: [],
    ...(bookmark.isShow === true ? { isShow: true } : {}),
  }
}

export function playlistBookmarkForSync(bookmark) {
  return {
    // Copy the scalar metadata out of Vue proxies for encrypted sync's structuredClone.
    playlist: { ...bookmark.playlist },
    uploader: { ...bookmark.uploader },
  }
}

export function mergePlaylistBookmarkConflict({ original, local, remote }) {
  const originalById = new Map(original.map(entry => [entry.playlist.id, entry]))
  const localById = new Map(local.map(entry => [entry.playlist.id, entry]))
  const remoteById = new Map(remote.map(entry => [entry.playlist.id, entry]))
  const ids = new Set([...remoteById.keys(), ...localById.keys(), ...originalById.keys()])

  return Array.from(ids).flatMap(id => {
    const originalEntry = originalById.get(id)
    const localEntry = localById.get(id)
    const remoteEntry = remoteById.get(id)

    if (originalEntry && (!localEntry || !remoteEntry)) return []
    if (!localEntry) return remoteEntry ? [remoteEntry] : []
    if (!remoteEntry || !originalEntry) return [localEntry]

    const localChanged = JSON.stringify(localEntry) !== JSON.stringify(originalEntry)
    const remoteChanged = JSON.stringify(remoteEntry) !== JSON.stringify(originalEntry)
    return [remoteChanged && !localChanged ? remoteEntry : localEntry]
  })
}
