import store from '../store/index'
import { getDataScope } from '../../datastores/handlers/dataScope.js'
import { useMediaPlaylistSaving } from '../composables/useMediaPlaylistSaving'
import { share } from '../platform/share'
import { removeTrackingParameters } from '../../trackingParameters'
import { downloadFileTitle, isExternalMediaDownload, isSectionDownload } from './downloadPlayback'
import { UNFINISHED_DOWNLOAD_STATUSES } from './downloadStatuses'
import { externalMediaPlaylistEntry, getExternalMediaHistoryId, isLiveChannelHistoryId } from './externalMediaHistory'
import { getYoutubeVideoShareUrl } from './share'
import { copyToClipboard, ERROR_TOAST_ICON, getVideoParamsFromUrl, showToast } from './utils'

/** @param {any} download */
const isPlaylistDownload = download => !download.videoId && Boolean(download.playlistId || download.playlistKey)

/**
 * The YouTube videos of a download, also when their files are gone or not there yet.
 * @param {any} download
 * @returns {string[]}
 */
function downloadVideoIds(download) {
  if (download.videoId) return [download.videoId]
  // Its files only appear one by one, so a running playlist would only be saved in part.
  if (isPlaylistDownload(download) && UNFINISHED_DOWNLOAD_STATUSES.has(download.status)) return []
  const videoIds = new Set((download.files ?? []).map(file => file.videoId).filter(Boolean))
  const linkedId = download.retryPayload?.externalUrl ? getVideoParamsFromUrl(download.retryPayload.externalUrl).videoId : null
  if (videoIds.size === 0 && linkedId) videoIds.add(linkedId)
  return [...videoIds]
}

/** What the history knows of a video. Imported entries can have its ID as their title. @param {string} videoId */
function savedDetails(videoId) {
  const saved = store.getters.getHistoryCacheById[videoId]
  return saved?.title === videoId ? { ...saved, title: '' } : saved
}

/**
 * What playlists save for a download, from its files and the history, so that it works offline.
 * @param {any} download
 * @returns {object[]}
 */
function downloadPlaylistEntries(download) {
  const isSection = isSectionDownload(download)
  if (isExternalMediaDownload(download)) {
    const url = download.retryPayload.externalUrl
    const historyId = getExternalMediaHistoryId(url)
    if (historyId === null) return []
    const saved = savedDetails(historyId)
    const file = download.files?.[0]
    const entry = externalMediaPlaylistEntry({
      url,
      title: saved?.title || download.title,
      author: saved?.author || file?.author || download.author,
      thumbnail: saved?.thumbnail || (/^https?:/i.test(download.thumbnail) ? download.thumbnail : ''),
      duration: saved?.lengthSeconds || (isSection ? 0 : file?.duration),
      published: saved?.published,
      isLive: isLiveChannelHistoryId(historyId),
    })
    return entry ? [{ ...entry, authorId: saved?.authorId || entry.authorId }] : []
  }
  /** @type {Map<string, any>} */
  const files = new Map()
  for (const file of download.files ?? []) {
    if (!files.has(file.videoId)) files.set(file.videoId, file)
  }
  return downloadVideoIds(download).map(videoId => {
    const saved = savedDetails(videoId)
    const file = files.get(videoId)
    return {
      videoId,
      title: saved?.title || (file ? downloadFileTitle(download, file) : download.title) || videoId,
      author: saved?.author || file?.author || download.author || '',
      authorId: saved?.authorId || file?.authorId || download.authorId || '',
      lengthSeconds: saved?.lengthSeconds || (isSection ? 0 : file?.duration) || 0,
      ...(saved?.published > 0 ? { published: saved.published } : {}),
      ...(saved?.isMusic === true ? { isMusic: true } : {}),
    }
  })
}

/** Whether playlists need no more details of the entry. @param {any} download @param {any} entry */
const isCompleteEntry = (download, entry) => entry.lengthSeconds > 0 && Boolean(entry.author || isExternalMediaDownload(download))

/**
 * The entry of a single video with its details, which load if the download lacks them.
 * @param {any} download
 * @param {any} entry
 * @param {(key: string) => string} t
 * @returns {Promise<object | null>} null when they didn't load, which a toast tells
 */
async function completeEntry(download, entry, t) {
  if (isCompleteEntry(download, entry)) return entry
  // Loaded on demand, as the menus of links are only needed here for incomplete downloads.
  const { loadLinkPlaylistEntry } = await import('./youtube-link-context-menu')
  return await loadLinkPlaylistEntry(isExternalMediaDownload(download) ? { externalUrl: entry.videoId } : { videoId: entry.videoId }, t)
}

/**
 * The entries of downloads, with the details they lack, such as the lengths of videos they only saved sections of.
 * Videos whose details don't load keep what the download knows, so that they are all still saved.
 * @param {{ download: any, entry: any }[]} items
 * @param {AbortSignal} [cancelSignal]
 * @returns {Promise<object[] | null>} null when it was canceled or the profile changed meanwhile
 */
async function completeEntries(items, cancelSignal) {
  const incomplete = items.filter(({ download, entry }) => !isCompleteEntry(download, entry))
  if (incomplete.length === 0) return items.map(({ entry }) => entry)
  const scope = getDataScope()
  const [{ loadLinks }, { fillHistoryEntry, loadVideoDetails }, { loadSharedMediaEntry }] = await Promise.all([
    import('./linkBatch'), import('./videoDetails'), import('./sharedMediaEntry'),
  ])
  // Another profile's history must not reach this one's playlists, also when this one is shown again meanwhile
  let stopped = false
  const checkStopped = () => {
    stopped ||= cancelSignal?.aborted === true || scope !== getDataScope()
    return stopped
  }
  const details = new Map()
  await loadLinks(incomplete, async ({ download, entry: { videoId } }, timeout) => {
    if (checkStopped()) return
    const signal = cancelSignal ? AbortSignal.any([timeout, cancelSignal]) : timeout
    const video = isExternalMediaDownload(download)
      ? await loadSharedMediaEntry(videoId, signal, { feedPages: true })
      : await loadVideoDetails(videoId, false, signal)
    if (!checkStopped() && video) details.set(videoId, video)
  })
  if (checkStopped()) return null
  return items.map(({ entry }) => {
    const video = details.get(entry.videoId)
    return video ? { ...fillHistoryEntry(entry, video), lengthSeconds: entry.lengthSeconds || video.lengthSeconds } : entry
  })
}

/** Whether playlists can save what the download is of. @param {any} download */
export function canSaveDownloadInPlaylist(download) {
  if (store.getters.getHidePlaylists) return false
  if (!isExternalMediaDownload(download)) return downloadVideoIds(download).length > 0
  const historyId = getExternalMediaHistoryId(download.retryPayload.externalUrl)
  return historyId !== null && !isLiveChannelHistoryId(historyId)
}

/**
 * Lets the user choose the playlists that save the videos of several downloads, each video once.
 * @param {any[]} downloads
 */
export function addDownloadsToPlaylist(downloads) {
  const items = new Map()
  for (const download of downloads) {
    for (const entry of downloadPlaylistEntries(download)) {
      if (!items.has(entry.videoId)) items.set(entry.videoId, { download, entry })
    }
  }
  if (items.size === 0) return
  // The prompt opens right away, while the details that the downloads lack load
  const controller = new AbortController()
  const entries = [...items.values()]
  return store.dispatch('showAddToPlaylistPromptForManyVideos', entries.every(({ download, entry }) => isCompleteEntry(download, entry))
    ? { videos: entries.map(({ entry }) => entry) }
    : {
        pendingVideos: {
          promise: completeEntries(entries, controller.signal),
          cancel: () => controller.abort(),
          videoCount: entries.length,
          previewVideos: entries.slice(0, 3).map(({ entry }) => entry),
        }
      })
}

/**
 * Saves all videos of a playlist download in the quick bookmark playlist, or removes them when it has them all.
 * @param {any} download
 * @param {any[]} entries
 * @param {{ _id: string, playlistName: string, videos: any[] }} playlist
 * @param {boolean} saved
 * @param {(key: string, ...parameters: any[]) => string} t
 */
async function toggleBookmarkedVideos(download, entries, playlist, saved, t) {
  const { _id, playlistName } = playlist
  try {
    if (saved) {
      const videoIds = new Set(entries.map(entry => entry.videoId))
      const playlistItemIds = playlist.videos.filter(video => videoIds.has(video.videoId)).map(video => video.playlistItemId)
      await store.dispatch('removeVideos', { _id, playlistItemIds })
      showToast({
        message: t('User Playlists.SinglePlaylistView.Toast.{videoCount} video(s) have been removed', { videoCount: playlistItemIds.length }, playlistItemIds.length),
        icon: ['fas', 'trash'],
      })
      return
    }
    const videos = await completeEntries(entries.map(entry => ({ download, entry })))
    if (videos === null) return
    if (!await store.dispatch('addVideos', { _id, videos, deduplicate: true })) throw new Error('The videos were not saved')
    showToast({
      message: t('User Playlists.AddVideoPrompt.Toast.Video(s) added to {playlistCount} playlists', { playlistCount: 1 }, 1),
      icon: ['fas', 'bookmark'],
    })
  } catch (error) {
    console.error(error)
    showToast({
      message: saved
        ? t('Video.There was a problem removing the video from {playlistName}', { playlistName })
        : t('Video.There was a problem saving the video to {playlistName}', { playlistName }),
      icon: ERROR_TOAST_ICON,
    })
  }
}

/**
 * The public address of what a download saves, or null for user playlists, which have none.
 * @param {any} download
 * @returns {string | null}
 */
function downloadShareUrl(download) {
  if (isExternalMediaDownload(download)) return removeTrackingParameters(download.retryPayload.externalUrl)
  if (isPlaylistDownload(download)) {
    return download.playlistId ? `https://www.youtube.com/playlist?list=${encodeURIComponent(download.playlistId)}` : null
  }
  const videoIds = downloadVideoIds(download)
  return videoIds.length === 1 ? getYoutubeVideoShareUrl(videoIds[0]) : null
}

/**
 * What swiping over a download does for the actions that need no file: saving its videos in playlists, and its link.
 * @param {string} actionId a value of the thumbnail swipe settings
 * @param {any} download
 * @param {(key: string, ...parameters: any[]) => string} t
 * @param {(videos: object[]) => any} pickPlaylists lets the user choose the playlists that save the videos
 * @returns {{ label: string, icon: string[], undo?: boolean, run: () => Promise<any> } | null}
 */
export function downloadLinkSwipeAction(actionId, download, t, pickPlaylists) {
  if (actionId === 'copyYoutube' || actionId === 'share') {
    const url = downloadShareUrl(download)
    if (url === null) return null
    if (actionId === 'share') {
      return process.env.IS_CAPACITOR
        ? { label: t('Share.Share Link'), icon: ['fas', 'share-nodes'], run: async () => { await share.shareLink(url) } }
        : null
    }
    const isExternal = isExternalMediaDownload(download)
    return {
      label: isExternal ? t('Share.Copy Link') : t('Context Menu.Copy YouTube Link'),
      icon: ['fas', 'link'],
      run: async () => { await copyToClipboard(url, isExternal ? {} : { messageOnSuccess: t('Share.YouTube URL copied to clipboard') }) },
    }
  }
  if (actionId !== 'addToPlaylist' && actionId !== 'quickBookmark') return null

  const entries = downloadPlaylistEntries(download)
  if (entries.length === 0) return null
  const [entry] = entries
  const saving = useMediaPlaylistSaving(() => entry, () => download.thumbnail, () => completeEntry(download, entry, t))
  if (actionId === 'addToPlaylist') {
    if (!saving.canSave.value) return null
    const isSaved = entries.every(({ videoId }) => store.getters.getPlaylistVideoCounts.has(videoId))
    return {
      label: t('User Playlists.Add to Playlist'),
      icon: ['fac', isSaved ? 'playlist-check' : 'playlist-add'],
      run: async () => {
        const videos = entries.length > 1 ? await completeEntries(entries.map(entry => ({ download, entry }))) : [await completeEntry(download, entry, t)]
        return videos?.[0] ? await pickPlaylists(videos) : null
      },
    }
  }
  if (!saving.quickBookmarkEnabled.value) return null
  if (entries.length === 1) {
    return {
      label: saving.quickBookmarkLabel.value,
      icon: saving.quickBookmarkIcon.value,
      undo: saving.isQuickBookmarked.value,
      run: saving.toggleQuickBookmark,
    }
  }
  const { getQuickBookmarkVideoIds, getQuickBookmarkSavedIcon, getQuickBookmarkIcon } = store.getters
  const playlist = saving.quickBookmarkPlaylist.value
  const { playlistName } = playlist
  const saved = entries.every(({ videoId }) => getQuickBookmarkVideoIds.has(videoId))
  return {
    label: saved ? t('User Playlists.Remove from Favorites', { playlistName }) : t('User Playlists.Add to Favorites', { playlistName }),
    icon: saved ? getQuickBookmarkSavedIcon : getQuickBookmarkIcon,
    undo: saved,
    run: () => toggleBookmarkedVideos(download, entries, playlist, saved, t),
  }
}
