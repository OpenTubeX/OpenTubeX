// @ts-check
// Changes to playlists that menus, the playlist pages and the prompts share.
import { toRaw } from 'vue'
import store from '../../renderer/store/index'
import { getDataScope } from '../../datastores/handlers/dataScope.js'
import { isExternalMediaHistoryId, playlistTakesVideo, savedVideoRoute } from '../../renderer/helpers/externalMediaHistory'
import { isHistoryEntryWatched } from '../../renderer/helpers/history'
import { deepCopy, getSavedVideoThumbnailUrl, getTodayDateStrLocalTimezone, writeFileWithPicker } from '../../renderer/helpers/utils'
import { canCreateYouTubePlaylists, createYouTubePlaylistWithVideos, isRejectedByYouTube, YOUTUBE_REJECTED_PLAYLIST_CHARACTERS } from '../../renderer/helpers/youtube-sync'
import { ERROR_TOAST_ICON, showToast } from './toasts.js'
import { queuedFrom } from './videos.js'
import { t } from '../format/text.js'

const updateFailed = () => t('User Playlists.SinglePlaylistView.Toast["There was an issue with updating this playlist."]')

/** @param {string} [message] */
export function playlistFailed(message = updateFailed()) {
  showToast({ message, icon: ERROR_TOAST_ICON })
}

/** @param {string} id @param {'top' | 'navigation'} target @param {boolean} pinned */
export async function setPlaylistPinned(id, target, pinned) {
  await store.dispatch(target === 'top' ? 'updateUserPlaylistsPinnedIds' : 'updatePinnedPlaylistIds',
    (/** @type {string[]} */ ids) => [...ids.filter(pinnedId => pinnedId !== id), ...(pinned ? [id] : [])])
}

/** @param {string} groupId @param {string} playlistId the key of the playlist @param {boolean} included */
export async function setPlaylistInGroup(groupId, playlistId, included) {
  if (!await store.dispatch('setPlaylistInPlaylistGroup', { groupId, playlistId, included })) {
    showToast({ message: t('Subscription Groups.Save Failed'), icon: ERROR_TOAST_ICON })
  }
}

/** @param {string} id */
export async function removeSavedPlaylist(id) {
  if (!await store.dispatch('removePlaylistBookmark', id)) playlistFailed()
}

/** Makes the bookmark button save in this playlist. @param {string} id */
export function setQuickBookmarkTarget(id) {
  const previous = store.getters.getQuickBookmarkPlaylist
  // An undo after a profile switch restores this profile's target.
  const scope = getDataScope()
  store.dispatch('updateActiveQuickBookmarkTarget', id)
  if (previous == null) {
    showToast({ message: t('User Playlists.SinglePlaylistView.Toast.This playlist is now used for quick bookmark'), icon: ['fas', 'bookmark'] })
    return
  }
  showToast({
    message: t('User Playlists.SinglePlaylistView.Toast["This playlist is now used for quick bookmark instead of {oldPlaylistName}. Click here to undo"]', {
      oldPlaylistName: previous.playlistName,
    }),
    time: 5000,
    icon: ['fas', 'bookmark'],
    action: () => {
      store.dispatch('updateActiveQuickBookmarkTarget', { playlistId: previous._id, scope })
      showToast({
        message: t('User Playlists.SinglePlaylistView.Toast["Reverted to use {oldPlaylistName} for quick bookmark"]', { oldPlaylistName: previous.playlistName }),
        time: 5000,
        icon: ['fas', 'arrow-rotate-left'],
      })
    },
  })
}

/** @param {any[]} videos */
export function countDuplicates(videos) {
  return videos.length - new Set(toRaw(videos).map(video => video.videoId)).size
}

/** @param {any[]} videos */
export function countWatched(videos) {
  // The revision covers changes, so long playlists are read without tracking every entry.
  store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  const history = toRaw(store.getters.getHistoryCacheById)
  return toRaw(videos).reduce((count, video) => isHistoryEntryWatched(history[video.videoId]) ? count + 1 : count, 0)
}

/** Keeps the first entry of every video. @param {string} id */
export async function removeDuplicates(id) {
  const playlist = store.getters.getPlaylist(id)
  const seen = new Set()
  const repeats = playlist.videos.filter((/** @type {any} */ video) => seen.has(video.videoId) || !seen.add(video.videoId))
  if (repeats.length === 0) {
    playlistFailed(t('User Playlists.SinglePlaylistView.Toast["There were no videos to remove."]'))
    return
  }
  try {
    // Removes the entries instead of saving the rest, so videos that another device added meanwhile stay.
    await store.dispatch('removeVideos', { _id: id, playlistItemIds: repeats.map((/** @type {any} */ video) => video.playlistItemId) })
    showToast({
      message: t('User Playlists.SinglePlaylistView.Toast.{videoCount} video(s) have been removed', { videoCount: repeats.length }, repeats.length),
      icon: ['fas', 'trash'],
    })
  } catch (error) {
    console.error(error)
    playlistFailed()
  }
}

/** @param {string} id */
export async function deletePlaylist(id) {
  const playlist = store.getters.getPlaylist(id)
  if (!playlist) return
  if (playlist.protected) {
    playlistFailed(t('User Playlists.SinglePlaylistView.Toast["This playlist is protected and cannot be removed."]'))
    return
  }
  const { playlistName } = playlist
  // A failed history cleanup or deletion keeps the playlist.
  if (await store.dispatch('removePlaylist', id) === false) {
    playlistFailed()
    return
  }
  showToast({ message: t('User Playlists.SinglePlaylistView.Toast["Playlist {playlistName} has been deleted."]', { playlistName }), icon: ['fas', 'trash'] })
}

/** @param {any[]} videos @param {{ id: string, type: string }} playlist */
export function queuePlaylist(videos, playlist) {
  if (videos.length === 0) return
  store.commit('addVideosToWatchQueue', {
    videos: deepCopy(videos).map((/** @type {any} */ video) => ({
      ...video,
      ...queuedFrom(playlist, video.playlistItemId),
      // Media from other sites plays on its media page, like from its feed.
      ...(isExternalMediaHistoryId(video.videoId) ? { route: savedVideoRoute(video.videoId) } : {}),
    })),
  })
  showToast({ message: t('Playlist.Playlist Added to Queue'), icon: ['fas', 'queue'] })
}

/** @param {any} video */
export function savedThumbnail(video) {
  const { getters } = store
  return getSavedVideoThumbnailUrl(video, getters.getBackendPreference, getters.getCurrentInvidiousInstanceUrl, getters.getThumbnailPreference)
}

/** Whether a video can go into the playlist, as those synced with YouTube only take YouTube videos. */
export { playlistTakesVideo }

/**
 * Saves videos in playlists and tells how many took them.
 * @param {string[]} playlistIds
 * @param {any[]} videos
 * @param {boolean} allowDuplicates
 */
export async function addVideosToPlaylists(playlistIds, videos, allowDuplicates) {
  let added = 0
  /** @type {(string | null)[]} */
  const failed = []
  for (const id of playlistIds) {
    const playlist = store.getters.getPlaylist(id)
    if (playlist == null) {
      failed.push(null)
      continue
    }
    const present = new Set(toRaw(playlist.videos).map((/** @type {any} */ video) => video.videoId))
    const taken = videos.filter(video => playlistTakesVideo(playlist, video.videoId) && (allowDuplicates || !present.has(video.videoId)))
    if (taken.length === 0) continue
    // The store completes the entries in place.
    if (await store.dispatch('addVideos', { _id: id, videos: taken.map(video => ({ ...video })) })) added++
    else failed.push(playlist.playlistName)
  }
  if (added > 0) {
    showToast({
      message: t('User Playlists.AddVideoPrompt.Toast.Video(s) added to {playlistCount} playlists', { playlistCount: added }, added),
      image: videos.length === 1 ? savedThumbnail(videos[0]) : null,
      icon: ['fac', 'playlist-check'],
    })
  }
  for (const name of failed) playlistFailed(name === null ? updateFailed() : `${name}: ${updateFailed()}`)
}

/**
 * Why a playlist cannot have this name, if so.
 * @param {string} name
 * @param {{ exceptId?: string, onYouTube?: boolean }} [options]
 */
export function playlistNameError(name, { exceptId, onYouTube = false } = {}) {
  const trimmed = name.trim()
  if (trimmed === '') return t('User Playlists.SinglePlaylistView.Toast["Playlist name cannot be empty. Please input a name."]')
  if (store.getters.getAllPlaylists.some((/** @type {any} */ playlist) => playlist._id !== exceptId && playlist.playlistName === trimmed)) {
    return t('User Playlists.CreatePlaylistPrompt.Toast["There is already a playlist with this name. Please pick a different name."]')
  }
  return onYouTube && isRejectedByYouTube(trimmed) ? t('User Playlists.YouTube Invalid Characters', { characters: YOUTUBE_REJECTED_PLAYLIST_CHARACTERS }) : null
}

/**
 * @param {{ name: string, description?: string, videos?: any[], sourcePlaylistId?: string, addNewSourceVideos?: boolean, onYouTube?: boolean }} playlist
 * @returns {Promise<boolean>}
 */
export async function createPlaylist({ name, description = '', videos = [], sourcePlaylistId, addNewSourceVideos = false, onYouTube = false }) {
  const playlistName = name.trim()
  try {
    // The name is checked against every playlist, which startup reads after the first screen.
    await store.dispatch('ensurePlaylistsLoaded')
    if (playlistNameError(playlistName, { onYouTube }) !== null) return false
    const playlist = {
      playlistName,
      protected: false,
      description,
      videos: videos.map(video => ({ ...video })),
      ...(sourcePlaylistId ? { sourcePlaylistId, ...(addNewSourceVideos ? { addNewSourceVideos } : {}) } : {}),
    }
    const saved = onYouTube && canCreateYouTubePlaylists() ? await createYouTubePlaylistWithVideos(playlist) : await store.dispatch('addPlaylist', playlist)
    if (!saved) throw new Error('Could not save the playlist')
    showToast({
      message: t('User Playlists.CreatePlaylistPrompt.Toast["Playlist {playlistName} has been successfully created."]', { playlistName }),
      icon: ['fac', 'playlist-check'],
    })
    return true
  } catch (error) {
    console.error(error)
    playlistFailed(t('User Playlists.CreatePlaylistPrompt.Toast["There was an issue with creating the playlist."]'))
    return false
  }
}

/** @param {any} video */
const videoAddress = video => isExternalMediaHistoryId(video.videoId) ? video.videoId : `https://www.youtube.com/watch?v=${video.videoId}`

/**
 * The file that exports a playlist.
 * @param {any} playlist
 * @param {any[]} videos in the order shown
 * @param {'database' | 'youtube' | 'urls'} format
 */
export function playlistFile(playlist, videos, format) {
  const extension = { database: 'db', youtube: 'csv', urls: 'txt' }[format]
  const name = `freetube-playlist-${playlist.playlistName.replaceAll(/[ "%*/:<>?\\|]/g, '_')}-${getTodayDateStrLocalTimezone()}.${extension}`
  switch (format) {
    case 'youtube': {
      // YouTube only takes its own videos, with times in the form of its exports and 6 line feeds at the end.
      const rows = videos.filter(video => !isExternalMediaHistoryId(video.videoId))
        .map(video => `${video.videoId},${new Date(video.timeAdded).toISOString().slice(0, -5)}+00:00`)
      return { name, mimeType: 'text/csv', extension: '.csv', text: `Video ID,Playlist video creation timestamp\n${rows.join('\n')}\n\n\n\n\n\n` }
    }
    case 'urls':
      return { name, mimeType: 'text/plain', extension: '.txt', text: `${videos.map(videoAddress).join('\n')}\n` }
    default: {
      // A playlist synced from YouTube is exported as a copy, without its link to YouTube.
      const { youTube, ...copy } = deepCopy(playlist)
      for (const video of copy.videos) delete video.youTubeSetVideoId
      return { name, mimeType: 'application/x-freetube-db', extension: '.db', text: `${JSON.stringify(copy)}\n` }
    }
  }
}

/** Asks where to save the playlist's file, and saves it. @param {any} playlist @param {any[]} videos @param {'database' | 'youtube' | 'urls'} format */
export async function exportPlaylist(playlist, videos, format) {
  const { name, text, mimeType, extension } = playlistFile(playlist, videos, format)
  try {
    const description = format === 'database' ? t('Settings.Data Settings.Playlist File') : ''
    if (await writeFileWithPicker(name, text, description, mimeType, extension, 'single-playlist-export', 'downloads')) {
      showToast({ message: t('User Playlists.The playlist has been successfully exported'), icon: ['fas', 'file-arrow-down'] })
    }
  } catch (error) {
    showToast({ message: `${t('Settings.Data Settings.Unable to write file')}: ${error}`, icon: ERROR_TOAST_ICON })
  }
}
