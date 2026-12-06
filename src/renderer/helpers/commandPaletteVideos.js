import { downloadFileTitle, isDownloadPlaybackSupported, isPlayableDownloadFile } from './downloadPlayback.js'
import { isExternalMediaHistoryId } from './externalMediaHistory.js'

/**
 * Builds searchable video actions from metadata already held in the local
 * library. Keep source entries separate so playlist and download playback
 * retain their context even when the same video is also in history.
 * @param {object} context
 * Yields actions one at a time so searching never builds the full registry.
 */
export function * iterateLocalVideoCommands(context) {
  const { history, playlists, downloads, queue, subscriptionVideos = [], group, subscriptionGroup, sources, playLibraryVideo, playDownloadedVideo, playQueuedVideo, removeQueuedVideo } = context
  let index = 0
  function entry(video, source, icon, run, identifier = video?.videoId, entryGroup = group) {
    if (!identifier) return null
    const author = video.author || video.channelName || ''
    return {
      id: `videos.local.${index++}`,
      label: video.title || identifier,
      group: entryGroup,
      detail: [source, author].filter(Boolean).join(' · '),
      aliases: [source, author, identifier],
      icon,
      searchOnly: true,
      localVideo: true,
      run,
    }
  }

  for (const video of history) {
    const command = entry(video, sources.history, ['fas', 'clock-rotate-left'], () => playLibraryVideo(video, videoRoute(video,
      context.saveVideoHistoryWithLastViewedPlaylist && video.lastViewedPlaylistId
        ? {
            playlistId: video.lastViewedPlaylistId,
            playlistType: video.lastViewedPlaylistType,
            playlistItemId: video.lastViewedPlaylistItemId,
          }
        : {}
    )))
    if (command) yield command
  }
  for (const playlist of playlists) {
    for (const video of playlist.videos) {
      const command = entry(video, `${sources.playlists}: ${playlist.playlistName}`, ['far', 'bookmark'], () => playLibraryVideo(video, videoRoute(video, {
        playlistId: playlist._id,
        playlistType: 'user',
        ...(video.playlistItemId ? { playlistItemId: video.playlistItemId } : {}),
      })))
      if (command) yield command
    }
  }
  for (const download of Object.values(downloads)) {
    if (!isDownloadPlaybackSupported(download)) continue
    for (const file of download.files ?? []) {
      if (!isPlayableDownloadFile(file)) continue
      const command = entry({ ...file, title: downloadFileTitle(download, file), author: file.author || download.author },
        sources.downloads, ['fas', 'download'], () => playDownloadedVideo(download.id, file),
        process.env.IS_IOS ? file.videoId || file.path : file.videoId)
      if (command) yield command
    }
  }
  for (const video of queue) {
    const command = entry(video, sources.queue, ['fas', 'queue'], () => {
      removeQueuedVideo(video.queueItemId)
      return playQueuedVideo(video.route ?? videoRoute(video))
    })
    if (command) yield command
  }
  // The saved videos of the subscribed channels, see src/channelIndex.js
  for (const video of subscriptionVideos) {
    const command = entry(video, video.unlisted ? sources.unlisted : '', ['fas', 'subscriptions'],
      () => playLibraryVideo(video, videoRoute(video)), video.videoId, subscriptionGroup)
    if (command) yield command
  }
}

// Search metadata changes; playback progress and download byte counts do not.
const LOCAL_VIDEO_MUTATIONS = new Set([
  'setHistoryCacheSorted', 'upsertToHistoryCache', 'removeFromHistoryCacheById',
  'removeMultipleFromHistoryCache', 'applyHistorySyncChanges',
  'applyPlaylistMetadataRepairs', 'addPlaylist', 'addPlaylists', 'upsertPlaylistToList',
  'addVideo', 'addVideos', 'removeAllPlaylists', 'removeAllVideos', 'removeVideo',
  'removeVideos', 'removePlaylist', 'removePlaylists', 'setAllPlaylists',
  'upsertYtDlpDownload', 'removeYtDlpDownload', 'addVideoToWatchQueue',
  'addVideosToWatchQueue', 'removeVideoFromWatchQueue', 'moveVideoInWatchQueue',
  'clearWatchQueue',
])

/** Whether a store mutation changes locally searchable video metadata. */
export function isLocalVideoMutation(type) {
  return LOCAL_VIDEO_MUTATIONS.has(type)
}

/** Ignore download progress updates that leave locally searchable files unchanged. */
export function hasDownloadSearchChanged(previous, next) {
  if (!previous) return true
  if (['id', 'videoId', 'title', 'author', 'status', 'mode', 'playlistId', 'playlistKey'].some(key => previous[key] !== next[key])) return true
  if (previous.retryPayload?.externalUrl !== next.retryPayload?.externalUrl) return true
  const previousFiles = previous.files ?? []
  const nextFiles = next.files ?? []
  return previousFiles.length !== nextFiles.length || previousFiles.some((file, index) => (
    ['videoId', 'title', 'author', 'isShort', 'available', 'extension', 'path'].some(key => file[key] !== nextFiles[index][key])
  ))
}

function videoRoute(video, query = {}) {
  if (isExternalMediaHistoryId(video.videoId)) return { path: '/external-media', query: { url: video.videoId } }
  return {
    path: `/watch/${encodeURIComponent(video.videoId)}`,
    query: {
      ...query,
      ...(typeof video.isShort === 'boolean' ? { short: String(video.isShort) } : {}),
    },
  }
}
