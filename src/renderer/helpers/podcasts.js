// @ts-check

import { appFetch, appFetchAllowingHttp } from './appFetch.js'
import { withRequestTimeout } from '../../sharedUtils.js'

const SEARCH_URL = 'https://itunes.apple.com/search'
const SEARCH_LIMIT = 25
const MAX_FOUND_EPISODES = 200
const FETCH_TIMEOUT_MS = 15_000
const CHAPTERS_FETCH_TIMEOUT_MS = 10_000
/** Chapter files list a few kilobytes of text, so anything this large is not one */
export const MAX_PODCAST_CHAPTERS_BYTES = 1_000_000
export const MAX_PODCAST_CHAPTERS = 500
const MAX_CHAPTER_TITLE_LENGTH = 200

/**
 * @typedef {{ feedUrl: string, title: string, author: string, artwork: string | null }} PodcastSearchResult
 * @typedef {{ startSeconds: number, endSeconds?: number, title: string, image?: string }} PodcastChapter
 * @typedef {import('./rssFeeds.js').RssFeedItem} PodcastEpisode
 */

/**
 * The length of a podcast episode from its `itunes:duration`, which is either
 * seconds or a `[[HH:]MM:]SS` timestamp.
 * @param {string} text
 * @returns {number | undefined} whole seconds
 */
export function parsePodcastDuration(text) {
  const parts = text.trim().split(':')
  if (parts.length > 3 || !parts.every(part => /^\d+(?:\.\d+)?$/.test(part))) return undefined
  const seconds = Math.round(parts.reduce((total, part) => total * 60 + Number(part), 0))
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined
}

/**
 * A Normal Play Time, such as `01:02:03.500`, `2:03` or `123.5`, which
 * Podlove Simple Chapters start at.
 * @param {string} text
 * @returns {number | undefined} seconds
 */
export function parseNormalPlayTime(text) {
  const parts = text.trim().split(':')
  if (parts.length > 3 || !parts.every((part, index) => (index === parts.length - 1 ? /^\d+(?:\.\d+)?$/ : /^\d+$/).test(part))) {
    return undefined
  }
  const seconds = parts.reduce((total, part) => total * 60 + Number(part), 0)
  return Number.isFinite(seconds) ? seconds : undefined
}

/**
 * @param {string} text
 */
export function normalizePlainText(text) {
  return text
    // Control characters other than tabs and line breaks, and invisible zero-width ones
    // eslint-disable-next-line no-control-regex
    .replaceAll(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B\uFEFF]/g, '')
    .replaceAll(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replaceAll(/\s+/g, ' ').trim())
    .join('\n')
    .replaceAll(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Cuts long text after the last whole word that fits.
 * @param {string} text
 * @param {number} length
 */
export function truncatePlainText(text, length) {
  if (text.length <= length) return text
  const cut = text.slice(0, length - 1)
  const wordEnd = cut.search(/\s+\S*$/)
  return `${(wordEnd > length / 2 ? cut.slice(0, wordEnd) : cut).trimEnd()}…`
}

/**
 * Sorts chapters by their start and drops repeated starts.
 * @template {{ startSeconds: number }} T
 * @param {T[]} chapters
 * @returns {T[]}
 */
export function orderChapters(chapters) {
  const ordered = chapters.toSorted((a, b) => a.startSeconds - b.startSeconds)
  return ordered.filter((chapter, index) => index === 0 || chapter.startSeconds !== ordered[index - 1].startSeconds)
    .slice(0, MAX_PODCAST_CHAPTERS)
}

/**
 * @param {string | null | undefined} title
 * @param {number} index
 */
export function chapterTitle(title, index) {
  return truncatePlainText(normalizePlainText(title ?? '').replaceAll(/\n+/g, ' '), MAX_CHAPTER_TITLE_LENGTH) || String(index + 1)
}

/**
 * Reads a Podcasting 2.0 JSON chapters file. Chapters that are only meant for
 * the artwork or the links of a part, not for the table of contents, are left
 * out.
 * @param {unknown} json
 * @returns {PodcastChapter[]}
 */
export function parsePodcastChapters(json) {
  const chapters = /** @type {{ chapters?: unknown }} */ (json)?.chapters
  if (!Array.isArray(chapters)) throw new Error('Not a podcast chapters file')
  // The response's size limit bounds the entries, and the cap applies to the
  // listed ones, so entries only meant for the artwork don't push them out
  return orderChapters(chapters.flatMap((chapter, index) => {
    if (chapter === null || typeof chapter !== 'object' || chapter.toc === false) return []
    const startSeconds = chapter.startTime
    if (typeof startSeconds !== 'number' || !Number.isFinite(startSeconds) || startSeconds < 0) return []
    const endSeconds = typeof chapter.endTime === 'number' && Number.isFinite(chapter.endTime) && chapter.endTime > startSeconds
      ? chapter.endTime
      : undefined
    const image = webUrl(chapter.img)
    return [{
      startSeconds,
      ...(endSeconds === undefined ? {} : { endSeconds }),
      title: chapterTitle(typeof chapter.title === 'string' ? chapter.title : '', index),
      ...(image ? { image } : {})
    }]
  }))
}

/**
 * Reads at most `limit` bytes of a response.
 * @param {Response} response
 * @param {number} limit
 */
async function readLimitedText(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) throw new Error('Response too large')
  const reader = response.body?.getReader()
  if (!reader) {
    const text = await response.text()
    if (text.length > limit) throw new Error('Response too large')
    return text
  }
  /** @type {Uint8Array[]} */
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      reader.cancel().catch(() => {})
      throw new Error('Response too large')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

/**
 * Loads the Podcasting 2.0 chapters of an episode from the address its feed gave.
 * @param {string} url
 * @param {AbortSignal} [signal]
 * @returns {Promise<PodcastChapter[]>}
 */
export async function fetchPodcastChapters(url, signal) {
  const chaptersUrl = webUrl(url)
  if (!chaptersUrl) throw new Error('Not a web address')
  // Feeds can list their chapters on plain HTTP, like the feeds themselves
  const response = await appFetchAllowingHttp(chaptersUrl, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    // The mobile apps' native client reads the whole response before the
    // limit can stop it, so servers that support ranges send one byte past it at most
    ...(process.env.IS_CAPACITOR ? { headers: { Range: `bytes=0-${MAX_PODCAST_CHAPTERS_BYTES}` } } : {}),
    signal: withRequestTimeout(signal, CHAPTERS_FETCH_TIMEOUT_MS)
  })
  if (!response.ok) throw new Error(`Podcast chapters returned HTTP ${response.status}`)
  // A range of a larger file
  const total = Number(response.headers.get('content-range')?.split('/')[1])
  if (response.status === 206 && total > MAX_PODCAST_CHAPTERS_BYTES) throw new Error('Response too large')
  return parsePodcastChapters(JSON.parse(await readLimitedText(response, MAX_PODCAST_CHAPTERS_BYTES)))
}

/**
 * The chapters of the media page, which end where the next one starts.
 * @param {PodcastChapter[]} chapters
 * @param {number | null | undefined} duration
 * @returns {{ startSeconds: number, endSeconds: number | null, title: string }[]}
 */
export function toMediaChapters(chapters, duration) {
  const length = typeof duration === 'number' && duration > 0 ? duration : null
  return chapters.flatMap((chapter, index) => {
    if (length !== null && chapter.startSeconds >= length) return []
    const next = chapters[index + 1]?.startSeconds ?? null
    const ends = [chapter.endSeconds ?? next ?? length, next, length].filter(end => typeof end === 'number')
    const endSeconds = ends.length > 0 ? Math.min(...ends) : null
    return [{
      startSeconds: chapter.startSeconds,
      endSeconds: endSeconds !== null && endSeconds > chapter.startSeconds ? endSeconds : null,
      title: chapter.title
    }]
  })
}

/**
 * @param {unknown} value
 * @returns {string | null}
 */
function webUrl(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

/**
 * Reads the podcasts of an Apple Podcasts search response. Podcasts without a
 * public feed can't be followed, so they are left out.
 * @param {unknown} response
 * @returns {PodcastSearchResult[]}
 */
export function parseApplePodcastSearch(response) {
  const results = /** @type {{ results?: unknown }} */ (response)?.results
  if (!Array.isArray(results)) throw new Error('Not a podcast search response')
  /** @type {Set<string>} */
  const feedUrls = new Set()
  return results.flatMap(result => {
    const feedUrl = webUrl(result?.feedUrl)
    const title = typeof result?.collectionName === 'string' ? result.collectionName.trim() : ''
    if (!feedUrl || !title || feedUrls.has(feedUrl)) return []
    feedUrls.add(feedUrl)
    return [{
      feedUrl,
      title,
      author: typeof result.artistName === 'string' ? result.artistName.trim() : '',
      artwork: webUrl(result.artworkUrl100) ?? webUrl(result.artworkUrl60)
    }]
  })
}

/**
 * Reads the episodes of an Apple Podcasts search response, like the items of
 * their feeds.
 * @param {unknown} response
 * @returns {PodcastEpisode[]}
 */
export function parseApplePodcastEpisodes(response) {
  const results = /** @type {{ results?: unknown }} */ (response)?.results
  if (!Array.isArray(results)) throw new Error('Not a podcast search response')
  const text = (/** @type {unknown} */ value) => typeof value === 'string' ? value.trim() : ''
  /** @type {Map<string, PodcastEpisode>} */
  const episodes = new Map()
  for (const result of results) {
    const url = webUrl(result?.episodeUrl)
    const feedUrl = webUrl(result?.feedUrl)
    const title = text(result?.trackName)
    if (!url || !feedUrl || !title || episodes.has(url)) continue
    const published = Date.parse(result.releaseDate)
    const duration = Math.round(result.trackTimeMillis / 1000)
    episodes.set(url, {
      id: text(result.episodeGuid) || url,
      url,
      title,
      author: text(result.collectionName),
      thumbnail: webUrl(result.artworkUrl600) ?? webUrl(result.artworkUrl160) ?? '',
      published: Number.isNaN(published) ? null : published,
      feedUrl,
      ...(duration > 0 ? { duration } : {}),
      enclosure: true
    })
  }
  return [...episodes.values()]
}

/** The episodes that searches found last, by their files' addresses @type {Map<string, PodcastEpisode>} */
const foundEpisodes = new Map()

/**
 * An episode that a search found, whose feed usually isn't followed, for the
 * details that its media file lacks.
 * @param {string} url
 * @returns {PodcastEpisode | null}
 */
export function findSearchedPodcastEpisode(url) {
  const href = webUrl(url)
  return (href && foundEpisodes.get(href)) || null
}

/**
 * Searches the episodes of the Apple Podcasts directory.
 * @param {string} query
 * @param {AbortSignal} [signal]
 * @returns {Promise<PodcastEpisode[]>}
 */
export async function searchPodcastEpisodes(query, signal) {
  const episodes = parseApplePodcastEpisodes(await requestApplePodcastSearch('podcastEpisode', query, signal))
  for (const episode of episodes) {
    foundEpisodes.delete(episode.url)
    foundEpisodes.set(episode.url, episode)
  }
  for (const url of foundEpisodes.keys()) {
    if (foundEpisodes.size <= MAX_FOUND_EPISODES) break
    foundEpisodes.delete(url)
  }
  return episodes
}

/**
 * Searches the Apple Podcasts directory, which needs no account or key.
 * @param {string} query
 * @param {AbortSignal} [signal]
 * @returns {Promise<PodcastSearchResult[]>}
 */
export async function searchPodcasts(query, signal) {
  return parseApplePodcastSearch(await requestApplePodcastSearch('podcast', query, signal))
}

/**
 * @param {'podcast' | 'podcastEpisode'} entity
 * @param {string} query
 * @param {AbortSignal} [signal]
 * @returns {Promise<unknown>}
 */
async function requestApplePodcastSearch(entity, query, signal) {
  const url = new URL(SEARCH_URL)
  url.search = new URLSearchParams({ media: 'podcast', entity, limit: String(SEARCH_LIMIT), term: query }).toString()
  const response = await appFetch(url.href, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: withRequestTimeout(signal, FETCH_TIMEOUT_MS)
  })
  if (!response.ok) throw new Error(`Podcast search returned HTTP ${response.status}`)
  return response.json()
}

/**
 * yt-dlp names direct media files, such as podcast episodes, after their file,
 * since they carry no title of their own. Live streams also get the time they
 * started, such as `playlist 2026-01-01 12:00`.
 * @param {string | null} title
 * @param {string} url
 */
export function isMediaFileTitle(title, url) {
  if (!title) return true
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? '')
    const fileTitle = title.replace(/ \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, '')
    return [title, fileTitle].some(candidate => candidate === name || candidate === name.replace(/\.[^.]*$/, ''))
  } catch {
    return false
  }
}

/**
 * Replaces the metadata yt-dlp found for a media file with what its feed or an
 * earlier visit knew about it.
 * @param {import('../../main/ytDlpPlayback').YtDlpPlaybackInfo} info
 * @param {{ title: string, creator: string, creatorAvatar: string | null, thumbnail: string, published: number | null,
 *   duration: number | null, description?: string, chapters?: PodcastChapter[] }} metadata `published` in milliseconds.
 *   The feed's description and chapters only fill in what the media file lacks.
 * @returns {import('../../main/ytDlpPlayback').YtDlpPlaybackInfo}
 */
export function withMediaFileMetadata(info, metadata) {
  const duration = info.duration ?? metadata.duration
  const fileChapters = info.externalMetadata?.chapters ?? []
  return {
    ...info,
    title: metadata.title || info.title,
    channel: metadata.creator || info.channel,
    // The file's host is not the creator's page
    channelUrl: metadata.creator ? null : info.channelUrl,
    channelThumbnail: metadata.creatorAvatar || info.channelThumbnail,
    thumbnail: metadata.thumbnail || info.thumbnail,
    duration,
    description: info.description || metadata.description || null,
    externalMetadata: {
      ...info.externalMetadata,
      // Chapters that the file has embedded describe it best
      chapters: fileChapters.length > 0 ? fileChapters : toMediaChapters(metadata.chapters ?? [], duration),
      // For a media file, yt-dlp only knows when the server last modified it
      timestamp: metadata.published ? Math.floor(metadata.published / 1000) : info.externalMetadata?.timestamp ?? null
    }
  }
}
