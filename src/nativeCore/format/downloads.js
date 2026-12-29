// @ts-check
// Downloads as their list, the download prompt and Home show them.
import store from '../../renderer/store/index'
import { displayAndroidPath } from '../../renderer/helpers/androidStorage'
import {
  canStopRecording,
  downloadActivityStart,
  downloadActivityText,
  downloadOutputLine,
  downloadTransferText,
  formatDownloadPercent,
  hasDownloadDetailLine,
  hasDownloadPercent,
} from '../../renderer/helpers/downloadActivity'
import { downloadErrorMessage, suggestsYtDlpUpdate } from '../../renderer/helpers/downloadErrors'
import { downloadFormats } from '../../renderer/helpers/downloadFilters'
import { isDownloadPlaybackSupported, playsDownloadFile } from '../../renderer/helpers/downloadPlayback'
import { recordingStatusText } from '../../renderer/helpers/downloadRecording'
import { downloadTemplateName } from '../../renderer/helpers/downloadTemplates'
import { UNFINISHED_DOWNLOAD_STATUSES } from '../../renderer/helpers/downloadStatuses'
import { formatBytes } from '../../renderer/helpers/fileSize'
import { mayBeBlockedProxy } from '../../renderer/helpers/proxyBlockHint'
import { savesTwitchChat } from '../../ytDlpArguments'
import { compact } from './items.js'
import { locale, t } from './text.js'

const RUNNING = new Set(['preparing', 'downloading', 'processing'])
const MAX_DESTINATIONS = 3
const YT_DLP_ISSUES_URL = 'https://github.com/yt-dlp/yt-dlp/issues?q=is%3Aissue%20sort%3Acreated-desc%20YouTube'

/** @param {any} download */
export const isUnfinished = download => UNFINISHED_DOWNLOAD_STATUSES.has(download.status)

/** Waiting for its turn, also when it was paused before it started. @param {any} download */
export const isWaiting = download => ['queued', 'paused'].includes(download.status) && download.started !== true

/** @param {any} download */
export const isPaused = download => ['paused', 'pausing'].includes(download.status)

/** @param {any} download */
export function canRetryDownload(download) {
  return ['failed', 'cancelled'].includes(download.status) && Boolean(download.retryPayload || download.videoId || download.playlistId)
}

/** Whether files of the download can be shared or opened. @param {any} download */
export function hasDownloadFiles(download) {
  return ['completed', 'failed'].includes(download.status) && Boolean(download.destination) && download.availability !== 'missing'
}

/** @param {any} download */
export function canPlayDownload(download) {
  return isDownloadPlaybackSupported(download) && Array.isArray(download.files) && download.files.some((/** @type {any} */ file) => playsDownloadFile(download, file))
}

/**
 * What the download does now, empty once it is done.
 * @param {any} download @param {number} [position] in the queue, from 1
 */
function downloadStatus(download, position = 0) {
  if (download.status === 'downloading' && download.live) return recordingStatusText(download, t)
  const activity = downloadActivityText(download, t)
  if (activity !== '') return activity
  switch (download.status) {
    case 'queued':
      if (download.waitingFor === 'unmetered') return t('Downloads.Waiting for Unmetered Network')
      if (download.waitingFor === 'charging') return t('Downloads.Waiting for Charging')
      return position > 0 ? t('Downloads.Queued Position', { position }) : t('Downloads.Queued')
    case 'paused': return t('Downloads.Paused')
    case 'pausing': return t('Downloads.Pausing')
    case 'downloading': return t('Downloads.Downloading')
    case 'preparing': return t('Downloads.Preparing')
    case 'processing': return t('Downloads.Processing')
    case 'completed':
    case 'cancelled': return ''
    case 'skipped': return t('Downloads.Automatic Download Skipped')
    default: return t('Downloads.Download Failed')
  }
}

/** The video of a playlist that the progress belongs to. @param {any} download */
function currentVideo({ status, currentTitle, currentVideoId, playlistIndex, playlistCount, retryPayload }) {
  if (!UNFINISHED_DOWNLOAD_STATUSES.has(status) || retryPayload?.isPlaylist !== true) return ''
  const videoIds = Array.isArray(retryPayload.videoIds) ? retryPayload.videoIds : []
  const index = playlistIndex || videoIds.indexOf(currentVideoId) + 1
  const count = playlistCount || videoIds.length
  return [index > 0 && count > 0 ? t('Downloads.Playlist Video Position', { index, count }) : '', currentTitle].filter(Boolean).join(' • ')
}

/** The parts of a split playlist download, which loads several videos at once. @param {any} download */
function activeVideos({ activeVideos: videos, status, retryPayload }) {
  if (!RUNNING.has(status) || !Array.isArray(videos) || videos.length < 2) return []
  const videoIds = Array.isArray(retryPayload?.videoIds) ? retryPayload.videoIds : []
  return videos.map(video => {
    const position = video.playlistIndex || videoIds.indexOf(video.videoId) + 1
    const percent = Number.isFinite(video.percent) ? Math.min(100, Math.max(0, video.percent)) : 0
    return {
      title: [position > 0 ? String(position) : '', video.title || video.videoId].filter(Boolean).join(' • '),
      status: video.status !== 'downloading'
        ? downloadActivityText({ status: video.status, step: video.step }, t)
        : video.live ? t('Downloads.Recording') : formatDownloadPercent(percent, locale()),
      percent: video.status !== 'downloading' || video.live === true ? null : percent,
    }
  })
}

/** @param {any} download */
function warnings(download) {
  const { status, availability, spaceWarning, availableSpaceBytes, errorMessage } = download
  const texts = []
  if (UNFINISHED_DOWNLOAD_STATUSES.has(status)) {
    if (spaceWarning === 'unknown-estimate' && Number.isFinite(availableSpaceBytes)) texts.push(t('Downloads.Unknown Download Size', { available: formatBytes(availableSpaceBytes) }))
    if (spaceWarning === 'space-check-unavailable') texts.push(t('Downloads.Disk Space Check Unavailable'))
  }
  if (status === 'completed') {
    if (availability === 'missing') texts.push(t('Downloads.Files Missing', { count: download.destinationCount }, download.destinationCount))
    if (availability === 'partial') texts.push(t('Downloads.Files Available', { available: download.availableDestinationCount, total: download.destinationCount }))
    if (errorMessage) texts.push(t('Downloads.Some Videos Not Downloaded'))
    if (availability !== 'missing' && !download.chatFile && savesTwitchChat(download.retryPayload)) texts.push(t('Downloads.Chat Not Saved'))
  }
  return texts
}

/** @param {any} download */
function errorText({ status, errorMessage, estimatedSizeBytes, availableSpaceBytes }) {
  if (!errorMessage || !['failed', 'completed'].includes(status)) return undefined
  if (errorMessage === 'INSUFFICIENT_SPACE') return t('Downloads.Insufficient Disk Space', { required: formatBytes(estimatedSizeBytes), available: formatBytes(availableSpaceBytes) })
  return errorMessage === 'ENOENT' ? t('Downloads.yt-dlp Not Found') : downloadErrorMessage(errorMessage, t)
}

/** @param {any} download */
function modeText({ mode }) {
  switch (mode) {
    case 'video': return t('Downloads.Video')
    case 'audio': return t('Downloads.Audio')
    case 'subtitles': return t('Search Listing.Label.Subtitles')
    default: return ''
  }
}

/** @param {any} download */
function channelName({ files }) {
  const authors = [...new Set((files ?? []).map((/** @type {any} */ file) => file.author).filter(Boolean))]
  return authors.length === 1 ? authors[0] : undefined
}

/** @param {any} download */
const sizeText = ({ sizeBytes }) => Number.isFinite(sizeBytes) && sizeBytes > 0 ? formatBytes(sizeBytes) : ''

/**
 * The progress of a download, for its row and the prompt that started it.
 * @param {any} download @param {number} [position]
 */
export function downloadProgress(download, position) {
  const setup = download.status === 'queued' && download.step === 'setup'
  const showsProgress = RUNNING.has(download.status) || setup
  const started = downloadActivityStart(download)
  return {
    status: download.status,
    text: downloadStatus(download, position) || undefined,
    // The interface counts up from here on its own.
    since: started ?? undefined,
    output: downloadOutputLine(download) || undefined,
    transfer: hasDownloadDetailLine(download) ? downloadTransferText(download, t, locale()) || undefined : undefined,
    showsProgress,
    percent: showsProgress && hasDownloadPercent(download) ? Math.min(100, Math.max(0, download.percent)) : undefined,
    videos: activeVideos(download),
    warnings: warnings(download),
    error: errorText(download),
    hint: download.status === 'failed' && suggestsYtDlpUpdate(download.errorMessage)
      ? {
          proxy: mayBeBlockedProxy(download.errorMessage, store.getters.getUseProxy) ? t('Settings.Proxy Settings.Proxy May Be Blocked') : undefined,
          text: t('Downloads.Download Failure Hint', { issuesLink: t('Downloads.yt-dlp YouTube Issues') }),
          linkText: t('Downloads.yt-dlp YouTube Issues'),
          url: YT_DLP_ISSUES_URL,
        }
      : undefined,
  }
}

/** The one button a row shows besides its menu. @param {any} download */
function mainAction(download) {
  if (canStopRecording(download)) return { id: 'stop', label: t('Downloads.Stop Recording'), icon: 'stop' }
  if (isUnfinished(download)) {
    if (isPaused(download)) return { id: 'resume', label: t('Downloads.Resume Download'), icon: 'play' }
    return download.live ? undefined : { id: 'pause', label: t('Downloads.Pause Download'), icon: 'pause' }
  }
  if (canPlayDownload(download)) return { id: 'play', label: t('Downloads.Play Download'), icon: 'play' }
  return canRetryDownload(download) ? { id: 'retry', label: t('Downloads.Retry Download'), icon: 'arrows-rotate' } : undefined
}

/**
 * @param {any} download
 * @param {{ key: string, position?: number, retrying?: boolean, canMoveUp?: boolean, canMoveDown?: boolean }} place
 */
export function formatDownload(download, { key, position = 0, retrying = false, canMoveUp = false, canMoveDown = false }) {
  return compact({
    key,
    type: 'download',
    id: String(download.id),
    title: download.title || t('Downloads.Downloading'),
    thumbnail: download.thumbnail || undefined,
    canMoveUp,
    canMoveDown,
    download: compact({
      ...downloadProgress(download, position),
      channel: download.status === 'completed' ? channelName(download) : undefined,
      currentVideo: currentVideo(download),
      summary: [downloadFormats(download).map((/** @type {string} */ format) => format.toUpperCase()).join(', ') || modeText(download), sizeText(download)].filter(Boolean).join(' | '),
      action: mainAction(download),
      retrying,
    }),
  })
}

/** What the details of a download tell beyond its row. @param {any} download */
export function downloadDetails(download) {
  // Downloads from before the file list was recorded only know their last file.
  const files = Array.isArray(download.destinations) && download.destinations.length > 0
    ? download.destinations
    : download.destination ? [download.destination] : []
  const template = downloadTemplateName(download.template, t)
  const hidden = files.length - MAX_DESTINATIONS
  return {
    title: download.title,
    thumbnail: download.thumbnail || null,
    channel: channelName(download) ?? null,
    currentVideo: currentVideo(download) || null,
    summary: [modeText(download), template && t('Downloads.Template Used', { name: template }), sizeText(download)].filter(Boolean).join(' • '),
    notice: download.titleTruncated ? t('Downloads.File Name Shortened') : null,
    files: files.slice(0, MAX_DESTINATIONS).map(displayAndroidPath),
    moreFiles: hidden > 0 ? t('Downloads.More Files', { count: hidden }, hidden) : null,
    hasLog: download.hasLog === true,
    /** Whether yt-dlp can still print to its log. */
    running: isUnfinished(download),
  }
}
