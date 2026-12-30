// @ts-check
// What the menus, swipes and buttons of videos and of media from other sites do.
import { toRaw } from 'vue'
import store from '../../renderer/store/index'
import { externalMediaPlaylistEntry, getExternalMediaAuthorId, getExternalMediaHistoryId, playlistTakesVideo } from '../../renderer/helpers/externalMediaHistory'
import { isHistoryEntryWatched } from '../../renderer/helpers/history.js'
import { removeWatchedVideoNotifications } from '../../renderer/helpers/notificationHistory'
import { removeVideoFromPlaylist, saveVideoInPlaylist } from '../../renderer/helpers/playlistVideos.js'
import { getUpcomingPremiereTimestamp } from '../../renderer/helpers/subscription-entries.js'
import { deepCopy } from '../../renderer/helpers/utils'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import { ERROR_TOAST_ICON, showToast } from './toasts.js'
import { collaborators, originalTexts, platformAvatar } from '../format/details.js'
import { shownViewCount, videoLength, videoThumbnail } from '../format/items.js'
import { t } from '../format/text.js'

/** @typedef {import('../format/context.js').ItemContext} ItemContext */

/** Toasts leave the image out where lists show the placeholder. @param {any} video */
export function toastImage(video) {
  return video.thumbnail && !video.videoId ? video.thumbnail : videoThumbnail(video)
}

/** What a video is saved with, using the names the lists show. @param {any} video */
export function videoNames(video) {
  const channels = video.collaborators?.length > 0 ? video.collaborators : collaborators.get(video.videoId) ?? []
  const original = originalTexts.get(video.videoId)
  return {
    title: original?.title ?? video.title ?? '',
    author: original?.author ?? video.author ?? null,
    authorId: video.authorId ?? channels[0]?.id ?? null,
    /** The name for the channel filter, which hides the first of several channels. */
    channelName: channels[0]?.name ?? original?.author ?? video.author ?? '',
  }
}

/** @param {any} video */
function publishedTime(video) {
  return getUpcomingPremiereTimestamp(video) ?? (typeof video.published === 'number' && video.published > 0 ? video.published : undefined)
}

/** The entry that saves the video in playlists. @param {any} video @param {ItemContext} context */
export function playlistEntry(video, context) {
  const { title, author, authorId } = videoNames(video)
  const viewCount = shownViewCount(video, context)
  return {
    videoId: video.videoId,
    title,
    author,
    authorId,
    lengthSeconds: video.lengthSeconds,
    published: publishedTime(video),
    ...(viewCount != null ? { viewCount } : {}),
    premiereDate: video.premiereDate,
    premiereTimestamp: video.premiereTimestamp,
    isMembersOnly: video.isMembersOnly === true,
    // Home's recommendations can leave saved music out.
    ...(video.isMusic === true ? { isMusic: true } : {}),
  }
}

/** @param {any} item @param {string | null} avatar */
export function mediaPlaylistEntry(item, avatar) {
  if (!supportsYtDlp) return null
  const entry = externalMediaPlaylistEntry(item)
  return entry && typeof avatar === 'string' && /^https?:\/\//.test(avatar) ? { ...entry, authorThumbnail: avatar } : entry
}

function historyFailed() {
  showToast({ message: t('Video.History could not be updated'), icon: ERROR_TOAST_ICON })
}

/** @param {any} video @param {ItemContext} context @param {boolean} [fully] */
export async function markVideoWatched(video, context, fully = false) {
  const { videoId } = video
  try {
    // Startup may not have read the history yet, and the record keeps its details.
    await store.dispatch('ensureHistoryEntries', [videoId])
  } catch (error) {
    // A record built without the stored one would replace its details.
    console.error(error)
    historyFailed()
    return
  }
  const entry = store.getters.getHistoryCacheById[videoId]
  const { title, author, authorId } = videoNames(video)
  const lengthSeconds = videoLength(video)
  const record = {
    ...entry,
    videoId,
    title,
    author,
    authorId,
    published: publishedTime(video),
    description: video.description,
    viewCount: shownViewCount(video, context),
    lengthSeconds,
    watchProgress: fully ? lengthSeconds : entry?.watchProgress ?? 0,
    isWatched: true,
    timeWatched: entry?.timeWatched ?? Date.now(),
    isLive: false,
    isStation: false,
    isUpcoming: false,
    isMembersOnly: video.isMembersOnly === true,
    ...(video.isMusic === true ? { isMusic: true } : {}),
    type: 'video',
  }
  if (await store.dispatch('updateHistory', { record, explicitFields: fully ? ['watchProgress'] : [] }) === false) {
    historyFailed()
    return
  }
  removeWatchedVideoNotifications([videoId])
  showToast({ message: t('Video.Video has been marked as watched'), image: toastImage(video), icon: ['fas', 'eye'] })
}

/** @param {string} videoId @param {string | null} image */
export async function unmarkWatched(videoId, image) {
  let saved
  try {
    await store.dispatch('ensureHistoryEntries', [videoId])
    saved = store.getters.getWatchedPercentageThreshold === 0
      ? await store.dispatch('removeFromHistory', videoId)
      : await store.dispatch('updateHistory', { ...store.getters.getHistoryCacheById[videoId], isWatched: false })
  } catch (error) {
    console.error(error)
    saved = false
  }
  if (saved === false) {
    historyFailed()
    return
  }
  showToast({ message: t('Video.Video has been unmarked as watched'), image, icon: ['fas', 'eye-slash'] })
}

/** @param {string} videoId @param {string | null} image */
export async function removeFromHistory(videoId, image) {
  if (await store.dispatch('removeFromHistory', videoId) === false) {
    historyFailed()
    return
  }
  showToast({ message: t('Video.Video has been removed from your history'), image, icon: ['fas', 'trash'] })
}

/**
 * Marks media of another site watched, which gains the details its record lacks.
 * @param {any} item
 * @param {boolean} fully
 * @param {string | null} avatar
 */
export async function markMediaWatched(item, fully, avatar) {
  const videoId = getExternalMediaHistoryId(item.url)
  if (videoId === null) return false
  try {
    await store.dispatch('ensureHistoryEntries', [videoId])
  } catch (error) {
    console.error(error)
    historyFailed()
    return false
  }
  const entry = store.getters.getHistoryCacheById[videoId]
  const lengthSeconds = entry?.lengthSeconds > 0 ? entry.lengthSeconds : item.duration ?? 0
  const saved = await store.dispatch('updateHistory', {
    record: {
      videoId,
      title: item.title,
      author: item.author,
      authorId: getExternalMediaAuthorId(item.platform, item.channelId),
      ...(avatar ? { authorThumbnail: avatar } : {}),
      thumbnail: item.thumbnail,
      published: item.published ?? 0,
      description: '',
      ...(Number.isFinite(item.viewCount) ? { viewCount: item.viewCount } : {}),
      isLive: false,
      isUpcoming: false,
      type: 'video',
      ...entry,
      lengthSeconds,
      watchProgress: fully ? lengthSeconds : entry?.watchProgress ?? 0,
      isWatched: true,
      timeWatched: entry?.timeWatched ?? Date.now(),
    },
    // Marking it fully watched sets the progress even when it already equals the length.
    explicitFields: fully ? ['watchProgress'] : [],
  })
  if (saved === false) {
    historyFailed()
    return false
  }
  removeWatchedVideoNotifications([videoId])
  showToast({ message: t('Video.Video has been marked as watched'), image: item.thumbnail || null, icon: ['fas', 'eye'] })
  return true
}

/**
 * The playlist that lists a video, which the history remembers when the queue plays it.
 * @param {{ id: string, type: string } | undefined} playlist @param {string | undefined} playlistItemId
 */
export const queuedFrom = (playlist, playlistItemId) => playlist
  ? { fromPlaylist: { playlistId: playlist.id, playlistType: playlist.type, playlistItemId } }
  : {}

/** @param {any} video @param {boolean} playNext @param {string | null} [image] */
export function addToQueue(video, playNext, image = toastImage(video)) {
  store.commit('addVideoToWatchQueue', { video: deepCopy(toRaw(video)), playNext })
  showToast({ message: playNext ? t('Video.Added to Play Next') : t('Video.Added to Queue'), image, icon: ['fas', 'list'] })
}

/** The queue opens the item's media page, like the item itself. @param {any} item */
export function mediaQueueVideo(item) {
  return {
    videoId: getExternalMediaHistoryId(item.url),
    title: item.title,
    author: item.author,
    authorId: getExternalMediaAuthorId(item.platform, item.channelId),
    thumbnail: item.thumbnail,
    ...(item.duration > 0 ? { lengthSeconds: item.duration } : {}),
    ...(item.isLive ? { isLive: true } : {}),
    route: { path: '/external-media', query: { url: item.url } },
  }
}

/** @param {any} entry a playlist entry */
export function quickBookmark(entry) {
  const { getters } = store
  const playlist = getters.getHidePlaylists ? null : getters.getQuickBookmarkPlaylist
  if (!playlist || !entry) return null
  const saved = getters.getQuickBookmarkVideoIds.has(entry.videoId)
  // A playlist synced with YouTube only takes YouTube videos.
  if (!saved && !playlistTakesVideo(playlist, entry.videoId)) return null
  return { playlist, saved, icon: saved ? getters.getQuickBookmarkSavedIcon : getters.getQuickBookmarkIcon }
}

/** Saves the video in the quick bookmark playlist or removes it there. @param {any} entry @param {string | null} image */
export async function toggleQuickBookmark(entry, image) {
  const bookmark = quickBookmark(entry)
  if (!bookmark) return
  // Removes every entry of the video.
  if (bookmark.saved) await removeVideoFromPlaylist(bookmark.playlist, { videoId: entry.videoId }, image)
  else await saveVideoInPlaylist(bookmark.playlist, entry, image)
}

/** @param {string | null} videoId */
export function isWatched(videoId) {
  return videoId !== null && isHistoryEntryWatched(store.getters.getHistoryCacheById[videoId])
}

/** @param {any} item @param {ItemContext} context */
export function mediaAvatar(item, context) {
  return platformAvatar({ platform: item.platform, channelId: item.channelId, avatar: context.avatar || item.authorAvatar })
}
