import { DOWNLOADED_MEDIA_MIME_TYPES } from '../../constants.js'
import { hasDownloadSectionsArgument, parseDownloadTimestamp } from '../../ytDlpArguments.js'
import { isYouTubeMediaUrl } from './externalMediaUrlChecks.js'
import { getExternalMediaHistoryId } from './externalMediaHistory.js'
import { requestQueuedPlayback } from './queuedPlayback.js'
import { withTabTitle } from './tabTitles.js'

const IOS_PLAYABLE_EXTENSIONS = new Set(['mp4', 'm4v', 'm4a', 'mp3', 'mov', 'aac'])

/**
 * Whether the download is of media from another site than YouTube, such as a
 * podcast episode, which plays on the external media page.
 */
export function isExternalMediaDownload(download) {
  const url = download?.retryPayload?.externalUrl
  return typeof url === 'string' && url !== '' && !isYouTubeMediaUrl(url)
}

/** Whether the download is of an episode of a followed RSS feed, which the feed's card started. */
export function isRssEpisodeDownload(download) {
  return isExternalMediaDownload(download) && typeof download.retryPayload.rssFeedUrl === 'string' &&
    download.retryPayload.rssFeedUrl !== ''
}

/**
 * Whether the download saved only a section of its media, such as its first
 * minutes, which can't stand in for the whole media.
 */
export function isSectionDownload(download) {
  const { startTime, endTime, customArgs, globalSections } = download?.retryPayload ?? {}
  // Like the download, which ignores times it can't read. A range from the
  // start to the end, such as a start time of 00:00 alone, saves the whole media.
  return (parseDownloadTimestamp(startTime) ?? 0) > 0 || parseDownloadTimestamp(endTime) !== null ||
    hasDownloadSectionsArgument(customArgs) || globalSections === true
}

/** Platform and status gates shared by download actions; files are checked separately. */
export function isDownloadPlaybackSupported(download) {
  return (download.status === 'completed' || (process.env.IS_ANDROID && download.status === 'failed')) &&
    ['video', 'audio'].includes(download.mode)
}

/**
 * The type the player gets for a downloaded file, or undefined for files it can't play.
 * @param {{ mode: string }} download
 * @param {{ path?: string, extension?: string }} file
 * @returns {string | undefined}
 */
export function downloadedFileMimeType(download, file) {
  const extension = (file.extension ?? file.path?.split('.').at(-1) ?? '').toLowerCase()
  if (download.mode === 'audio' && extension === 'webm') return 'audio/webm'
  if (download.mode === 'audio' && extension === 'mp4') return 'audio/mp4'
  // Not the inherited properties of the map, which a file name can end in
  return Object.hasOwn(DOWNLOADED_MEDIA_MIME_TYPES, extension) ? DOWNLOADED_MEDIA_MIME_TYPES[extension] : undefined
}

/**
 * The download that plays the external media at `url` from this device: the
 * one the route names, or else the newest completed download of the whole RSS
 * episode. Other media opened without a download streams, since its page
 * knows more than its file, unless its site doesn't have it anymore.
 * @param {Record<string, object>} downloads
 * @param {string} url
 * @param {{ downloadId?: unknown, filePath?: unknown, unavailable?: boolean }} [options] the
 *   download and file the route names, and whether the site doesn't have the media anymore, so
 *   that any download of the whole media plays, preferably a video
 * @returns {{ download: object, file: object } | null}
 */
export function findExternalMediaDownload(downloads, url, { downloadId, filePath, unavailable = false } = {}) {
  const historyId = getExternalMediaHistoryId(url)
  if (historyId === null) return null
  // Like on the watch page, Android plays what a failed download saved when Downloads opens it
  const playableFile = (download, routed = false) => download &&
    (routed ? isDownloadPlaybackSupported(download) : download.status === 'completed' && ['video', 'audio'].includes(download.mode)) &&
    isExternalMediaDownload(download) && getExternalMediaHistoryId(download.retryPayload.externalUrl) === historyId
    ? download.files?.find(file => playsDownloadFile(download, file) &&
      (typeof filePath !== 'string' || file.path === filePath))
    : undefined
  const routeId = Number(downloadId)
  if (downloadId !== undefined && Number.isInteger(routeId)) {
    const file = playableFile(downloads[routeId], true)
    if (file) return { download: downloads[routeId], file }
  }
  const newest = Object.values(downloads)
    .filter(download => (unavailable ? !isSectionDownload(download) : playsWholeEpisode(download)) && playableFile(download))
    .sort((a, b) => (unavailable ? Number(b.mode === 'video') - Number(a.mode === 'video') : 0) || b.id - a.id)[0]
  return newest ? { download: newest, file: playableFile(newest) } : null
}

/** Whether the download can stand in for its whole RSS episode when the episode opens without a chosen download. */
function playsWholeEpisode(download) {
  return isRssEpisodeDownload(download) && !isSectionDownload(download)
}

/**
 * Maps the history ID of each RSS episode to the download its media page
 * plays when the episode opens without a chosen one, as in
 * findExternalMediaDownload, so cards can mark downloaded episodes.
 * @returns {Map<string, number>}
 */
export function localEpisodeDownloadIds(downloads) {
  const newest = new Map()
  for (const download of Object.values(downloads)) {
    if (download.status !== 'completed' || !['video', 'audio'].includes(download.mode) || !playsWholeEpisode(download) ||
      !download.files?.some(file => playsDownloadFile(download, file))) continue
    const historyId = getExternalMediaHistoryId(download.retryPayload.externalUrl)
    if (historyId !== null && !(newest.get(historyId) > download.id)) newest.set(historyId, download.id)
  }
  return newest
}

/**
 * Checks whether the files of downloads still exist, and updates the store.
 * @param {object} api
 * @param {import('vuex').Store} store
 * @param {number[]} [ids] the only downloads to check, all by default
 */
export async function refreshDownloadRecords(api, store, ids) {
  const records = await api.ytDlpListDownloads(ids)
  for (const download of records) store.commit('upsertYtDlpDownload', download)
  return records
}

/** Refresh availability on selection, then play the chosen file with the platform's player. */
export async function playDownloadedFile(downloadId, selectedFile, { refreshDownloads, playNative, navigate, fileNotFound }) {
  const download = (await refreshDownloads([downloadId])).find(record => record.id === downloadId)
  const file = download && isDownloadPlaybackSupported(download)
    ? download.files?.find(file => file.available && playsDownloadFile(download, file) && (
        !selectedFile || (selectedFile.path ? file.path === selectedFile.path : file.videoId === selectedFile.videoId)
      ))
    : null
  if (!file) {
    fileNotFound()
    return
  }
  // The page shows the chat replay, which the native player can't
  if (process.env.IS_IOS && !(download.chatFile && isExternalMediaDownload(download))) {
    if (!await playNative(download.id, file.path).catch(() => false)) fileNotFound()
    return
  }
  const route = downloadFileRoute(download, file)
  if (typeof file.isShort === 'boolean' && !isExternalMediaDownload(download)) route.query.short = String(file.isShort)
  return navigate(withTabTitle(route, downloadFileTitle(download, file)))
}

export function isPlayableDownloadFile(file) {
  return file.available !== false &&
    (!process.env.IS_IOS || IOS_PLAYABLE_EXTENSIONS.has(file.extension?.toLowerCase()))
}

/**
 * Whether the page of the download plays the file: the media page of another
 * site's download only plays files with a type, not its subtitles or images.
 */
export function playsDownloadFile(download, file) {
  return isPlayableDownloadFile(file) &&
    (!isExternalMediaDownload(download) || downloadedFileMimeType(download, file) !== undefined)
}

/**
 * Maps each video ID to the download that plays it locally, preferring video
 * files over audio and newer downloads over older ones. Downloads of a section
 * only play when chosen, so they don't mark the video as downloaded.
 * @returns {Map<string, number>}
 */
export function localPlaybackDownloadIds(downloads) {
  const best = new Map()
  for (const download of Object.values(downloads)) {
    // Files of other sites have their extractor's IDs, and a section isn't the whole video.
    if (!isDownloadPlaybackSupported(download) || isExternalMediaDownload(download) || isSectionDownload(download)) continue
    for (const file of download.files ?? []) {
      const extension = file.extension ?? file.path?.split('.').at(-1)?.toLowerCase() ?? ''
      // The watch page only plays formats it has a MIME type for.
      if (!file.videoId || !isPlayableDownloadFile(file) || !Object.hasOwn(DOWNLOADED_MEDIA_MIME_TYPES, extension)) continue
      const current = best.get(file.videoId)
      if (current === undefined || (download.mode === 'video') > (current.mode === 'video') ||
        (download.mode === current.mode && download.id > current.id)) {
        best.set(file.videoId, download)
      }
    }
  }
  return new Map([...best].map(([videoId, download]) => [videoId, download.id]))
}

/**
 * Picks the download a video card opens. The watch page playlist passes its
 * current download to every item, so that one only wins when it contains the
 * video.
 */
export function cardDownloadId(downloads, videoId, inheritedId, localId) {
  if (inheritedId && downloads[inheritedId]?.files?.some(file => file.videoId === videoId && isPlayableDownloadFile(file))) {
    return inheritedId
  }
  return localId !== undefined ? String(localId) : inheritedId
}

/**
 * Picks the download that playlist and queue navigation open, matching what
 * the video's card links to.
 * @param {object} getters the store getters
 * @param {string} videoId
 * @param {string} [inheritedId] the download the current video was opened from
 */
export function navigationDownloadId(getters, videoId, inheritedId) {
  // iOS plays downloads natively from the card click instead of on the watch page.
  if (process.env.IS_IOS) return inheritedId
  const localId = getters.getEnableDownloads ? getters.getLocalPlaybackDownloadIds.get(videoId) : undefined
  return cardDownloadId(getters.getYtDlpDownloads, videoId, inheritedId, localId)
}

/**
 * The watch route that the queue and autoplay open for a YouTube video.
 * @param {object} getters the store getters
 * @param {{ videoId: string, title?: string, isMusic?: boolean }} video
 */
export function watchRouteForVideo(getters, video) {
  const downloadId = navigationDownloadId(getters, video.videoId)
  const query = {
    ...(video.isMusic === true ? { musicVideo: 'true' } : {}),
    ...(downloadId ? { downloadId } : {})
  }
  return withTabTitle({
    path: `/watch/${video.videoId}`,
    ...(Object.keys(query).length > 0 ? { query } : {})
  }, video.title)
}

export function downloadFileTitle(download, file) {
  // yt-dlp names media files after their file, while the feed or page that started the download knows their title
  // On iOS, the files include those saved with the media, such as its chat
  if (isExternalMediaDownload(download) && download.title &&
    download.files?.filter(file => downloadedFileMimeType(download, file) !== undefined).length === 1) return download.title
  return file.title || (download.videoId && download.videoId === file.videoId ? download.title : '') ||
    file.path?.split(/[/\\]/).at(-1)?.replace(/\.[^.]+$/, '') || file.videoId
}

export function downloadWatchRoute(download, videoId, filePath) {
  const query = { downloadId: String(download.id) }
  if (download.playlistId) {
    query.playlistId = download.playlistId
  } else if (download.playlistKey) {
    query.playlistId = download.playlistKey
    query.playlistType = 'user'
  }
  if (typeof filePath === 'string') query.downloadFilePath = filePath

  return { path: `/watch/${videoId}`, query }
}

/**
 * The media page of another site's download plays its file under the media's
 * address, so that its progress and history match the media's.
 */
function externalMediaDownloadRoute(download, filePath) {
  return {
    path: '/external-media',
    query: {
      url: download.retryPayload.externalUrl,
      downloadId: String(download.id),
      ...(typeof filePath === 'string' ? { downloadFilePath: filePath } : {})
    }
  }
}

/** The page that plays a downloaded file */
function downloadFileRoute(download, file) {
  return isExternalMediaDownload(download)
    ? externalMediaDownloadRoute(download, file.path)
    : downloadWatchRoute(download, file.videoId, file.path)
}

/** Whether the app itself can play a file of the download. */
export function canPlayDownload(download) {
  return isDownloadPlaybackSupported(download) && Array.isArray(download.files) &&
    download.files.some(file => playsDownloadFile(download, file))
}

/**
 * The queue entries of the downloads that still play, in the order of the IDs.
 * @param {number[]} downloadIds
 * @param {(ids: number[]) => Promise<any[]>} refreshDownloads
 * @returns {Promise<any[]>}
 */
export async function playableQueueVideos(downloadIds, refreshDownloads) {
  const records = new Map((await refreshDownloads(downloadIds)).map(record => [record.id, record]))
  return downloadIds.flatMap(id => {
    const download = records.get(id)
    return download && canPlayDownload(download) ? downloadQueueVideos(download) : []
  })
}

/** Names the file that a queued video plays, null when it isn't one of a download. */
function queuedFileKey({ route }) {
  const { downloadId, downloadFilePath } = route?.query ?? {}
  return downloadId === undefined ? null : JSON.stringify([downloadId, downloadFilePath, route.path])
}

/**
 * Plays downloads one after another. The first file opens, and the others go
 * before what is queued already. Those that were queued move there.
 * @param {number[]} downloadIds
 * @param {object} options
 * @param {import('vuex').Store} options.store
 * @param {(ids: number[]) => Promise<object[]>} options.refreshDownloads
 * @param {(route: object) => string} options.toFullPath the address that the page of the first file opens with
 * @param {(route: object, video: object) => unknown} options.navigate opens the first file
 * @param {() => void} options.fileNotFound
 */
export async function playDownloadsInOrder(downloadIds, { store, refreshDownloads, toFullPath, navigate, fileNotFound }) {
  const videos = (await playableQueueVideos(downloadIds, refreshDownloads)).map(({ route, ...video }) => {
    // The list decides what plays next, not the playlist that a video was downloaded from
    const { playlistId, playlistType, ...query } = route.query
    return { ...video, route: { ...route, query } }
  })
  if (videos.length === 0) {
    fileNotFound()
    return
  }
  const [first, ...rest] = videos
  const files = new Set(videos.map(queuedFileKey))
  const replacedItemIds = store.getters.getWatchQueue.filter(item => files.has(queuedFileKey(item))).map(item => item.queueItemId)
  if (rest.length > 0 || replacedItemIds.length > 0) {
    store.commit('addVideosToWatchQueue', { videos: rest, playNext: true, replacedItemIds })
  }
  // Keeps another download of the same video that follows it
  store.commit('setPlayedQueueVideo', first)
  // Like the rest of the queue, it starts even where videos don't start automatically
  requestQueuedPlayback(store.getters.getPresentedTabId ?? store.getters.getActiveTabId, toFullPath(first.route))
  return navigate(withTabTitle(first.route, first.title), first)
}

export function downloadQueueVideos(download) {
  const external = isExternalMediaDownload(download)
  // Like the media page, the queue knows external media by its address
  const externalId = external ? getExternalMediaHistoryId(download.retryPayload.externalUrl) : null
  if (external && externalId === null) return []
  return (download.files ?? [])
    .filter(file => (external || file.videoId) && playsDownloadFile(download, file))
    // The media page plays one file of its address
    .slice(0, external ? 1 : undefined)
    .map(file => ({
      videoId: externalId ?? file.videoId,
      title: downloadFileTitle(download, file),
      author: file.author || download.author || '',
      authorId: external ? '' : file.authorId || download.authorId || '',
      thumbnail: download.thumbnail,
      ...(external && file.duration > 0 ? { lengthSeconds: file.duration } : {}),
      route: downloadFileRoute(download, file)
    }))
}
