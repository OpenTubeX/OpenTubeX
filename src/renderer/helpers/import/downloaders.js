// @ts-check

// The downloads in the exports of other download managers for Android.

import { DOWNLOADED_MEDIA_MIME_TYPES } from '../../../constants.js'
import { parseDownloadTimestamp } from '../../../ytDlpArguments.js'
import { isYtDlpMediaUrl } from '../../../ytDlpMediaUrl.js'
import { isYouTubeMediaUrl } from '../externalMediaUrlChecks.js'
import { importResult, parseYouTubeVideoId } from './records.js'

/**
 * @typedef {object} DownloaderEntry
 * @property {string} videoId the YouTube video, empty for media of other sites
 * @property {string} externalUrl the address of media of other sites, else empty
 * @property {string} title
 * @property {string} author
 * @property {'video' | 'audio'} mode
 * @property {number} duration in seconds, 0 when unknown
 * @property {number | null} completedAt Unix timestamp in milliseconds
 * @property {string[]} paths where the other app saved its media files, none when it didn't download them
 */

/** YTDLnis keeps downloads that didn't finish in these sections, each like the finished ones without files */
const YTDLNIS_UNFINISHED_SECTIONS = ['queued', 'scheduled', 'saved', 'cancelled', 'errored']

/** @param {unknown} value */
const text = value => typeof value === 'string' ? value.trim() : ''

/** @param {string} path */
export const fileName = path => path.split(/[/\\]/).at(-1) ?? ''

/** @param {string} path */
function mediaType(path) {
  const extension = fileName(path).split('.').at(-1)?.toLowerCase() ?? ''
  return Object.hasOwn(DOWNLOADED_MEDIA_MIME_TYPES, extension) ? DOWNLOADED_MEDIA_MIME_TYPES[extension] : null
}

/**
 * @param {{ url: unknown, title?: unknown, author?: unknown, type?: unknown, duration?: unknown, time?: unknown, paths?: unknown[] }} item
 * @returns {DownloaderEntry | null} null for what the app can't download or play
 */
function toEntry({ url, title, author, type, duration, time, paths = [] }) {
  const address = text(url)
  const videoId = parseYouTubeVideoId(address) ?? ''
  if (videoId === '' && (!isYtDlpMediaUrl(address) || isYouTubeMediaUrl(address))) return null
  // gallery-dl's pictures
  if (type === 'gallery') return null
  const mediaPaths = paths.map(text).filter(path => mediaType(path) !== null)
  const isAudio = type === 'audio' ||
    (type !== 'video' && mediaPaths.length > 0 && mediaPaths.every(path => mediaType(path)?.startsWith('audio/')))
  return {
    videoId,
    externalUrl: videoId === '' ? address : '',
    title: text(title) || fileName(mediaPaths[0] ?? '').replace(/\.[^.]+$/, '') || address,
    author: text(author),
    mode: isAudio ? 'audio' : 'video',
    duration: parseDownloadTimestamp(text(duration)) ?? 0,
    completedAt: typeof time === 'number' && time > 0 ? time * 1000 : null,
    paths: mediaPaths,
  }
}

/** @param {unknown} list @param {(item: any) => Parameters<typeof toEntry>[0]} convert */
const convertList = (list, convert) => Array.isArray(list) ? list.map(item => toEntry(convert(item ?? {}))) : []

/** @param {any} data the parsed export */
function convertExport(data) {
  if (data?.app === 'YTDLnis_backup') {
    return [
      ...YTDLNIS_UNFINISHED_SECTIONS.flatMap(section => convertList(data[section], item => item)),
      ...convertList(data.downloads, ({ downloadPath, ...item }) => ({ ...item, paths: Array.isArray(downloadPath) ? downloadPath : [] })),
    ]
  }
  return convertList(data?.downloadHistory, item => ({
    url: item.videoUrl,
    title: item.videoTitle,
    author: item.videoAuthor,
    paths: [item.videoPath],
  }))
}

/**
 * Reads a backup of YTDLnis, an export of Seal's download history, or Seal's
 * plain list of addresses.
 * @param {string} content
 * @returns {import('./records.js').ImportResult<DownloaderEntry> | null} null when it is none of them
 */
export function parseDownloaderExport(content) {
  let entries
  try {
    entries = convertExport(JSON.parse(content))
  } catch {
    const lines = content.split('\n').map(line => line.trim()).filter(Boolean)
    if (!lines.every(isYtDlpMediaUrl)) return null
    entries = lines.map(url => toEntry({ url }))
  }
  const records = entries.filter(entry => entry !== null)
  return records.length === 0 ? null : importResult(records, entries.length - records.length)
}
