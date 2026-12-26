// @ts-check

// What the converters of other apps' exports share. Each converter returns an
// `ImportResult`, which the Data settings warn about and save, see `runImport`.

import { isVideoId } from '../../../sharedUtils.js'

/**
 * @template [T=Record<string, any>]
 * @typedef {{ records: T[], skipped: number, unknownKeys: string[] }} ImportResult
 */

/**
 * @template T
 * @param {T[]} records
 * @param {number} [skipped] entries left out because they lack data
 * @param {Iterable<string>} [unknownKeys] keys of the file that the import ignored
 * @returns {ImportResult<T>}
 */
export function importResult(records, skipped = 0, unknownKeys = []) {
  return { records, skipped, unknownKeys: [...unknownKeys] }
}

/**
 * Made-up times one millisecond apart that end at `now`, for exports that keep
 * their order but no times. Sorting by them keeps that order, newest last.
 * @param {number} count
 * @param {number} [now]
 * @returns {(index: number) => number} the time of the entry at `index`
 */
export function spacedTimes(count, now = Date.now()) {
  return index => now - (count - 1 - index)
}

/**
 * The ID of a YouTube video URL, or of a bare video ID, as other apps save them
 * @param {unknown} url
 * @returns {string | null}
 */
export function parseYouTubeVideoId(url) {
  if (typeof url !== 'string') return null
  const trimmedUrl = url.trim()
  if (isVideoId(trimmedUrl)) return trimmedUrl
  const parsedUrl = URL.parse(trimmedUrl)
  if (!parsedUrl) return null
  const { hostname, pathname, searchParams } = parsedUrl
  const host = hostname.replace(/^(?:www|m|music)\./, '')
  const videoId = host === 'youtu.be'
    ? pathname.slice(1)
    : host === 'youtube.com'
      ? searchParams.get('v') ?? pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1]
      : null
  return isVideoId(videoId) ? videoId : null
}

/**
 * A watch history record. Other apps save less than OpenTubeX, so the fields
 * they lack get defaults: a watched video, titled with its ID, which the
 * History page's repair action replaces.
 * @param {{ videoId: string, timeWatched: number } & Record<string, unknown>} fields
 */
export function historyRecord({ videoId, timeWatched, ...fields }) {
  return {
    videoId,
    title: videoId,
    author: '',
    authorId: '',
    published: 0,
    timeWatched,
    description: '',
    lengthSeconds: null,
    watchProgress: 0,
    isWatched: true,
    isLive: false,
    type: 'video',
    ...fields,
  }
}
