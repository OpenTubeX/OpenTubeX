// Google Takeout's YouTube data, which YouTube's own exports share: the
// subscriptions, and the watch and search history of My Activity.

import { DEFAULT_SEARCH_SETTINGS, normalizeSearchSettings } from '../../../search-history.js'
import { getOpmlYouTubeChannelId, parseOpmlFeeds } from '../opml.js'
import { parseImportedGroupNames } from '../subscription-groups.js'
import { parseCsvRecords } from '../youtube-takeout-zip.js'
import { historyRecord, importResult, parseYouTubeVideoId } from './records.js'

/**
 * Takeout's text before watched titles in languages whose text is known. Titles
 * that share more words, such as a series, keep them.
 */
const KNOWN_WATCHED_PREFIXES = ['Watched ']

/**
 * Find the localized text around watched titles, such as "Watched " in
 * English. Removed videos are titled with their URL, which shows the template
 * exactly; otherwise use the known text, or the start all titles share. Ads
 * are not imported, but share the template.
 */
function findWatchTitleTemplate(records) {
  const templates = new Map()
  for (const { title, titleUrl } of records) {
    const index = title.indexOf(titleUrl)
    if (index === -1) continue
    const prefix = title.slice(0, index)
    const suffix = title.slice(index + titleUrl.length)
    const template = templates.get(`${prefix}\n${suffix}`) ?? { prefix, suffix, count: 0 }
    template.count++
    templates.set(`${prefix}\n${suffix}`, template)
  }
  if (templates.size > 0) {
    return [...templates.values()].reduce((best, template) => template.count > best.count ? template : best)
  }
  const knownPrefix = KNOWN_WATCHED_PREFIXES.find(prefix => records.length > 0 && records.every(({ title }) => title.startsWith(prefix)))
  if (knownPrefix !== undefined) return { prefix: knownPrefix, suffix: '' }
  if (new Set(records.map(({ title }) => title)).size < 2) return { prefix: '', suffix: '' }
  // Without a template, a shared ending may be part of every title, so keep it.
  const first = records[0].title
  let prefixLength = first.length
  for (const { title } of records.slice(1)) {
    let index = 0
    while (index < prefixLength && title[index] === first[index]) index++
    prefixLength = index
  }
  // Titles can share their first letters. Keep whole words in templates that
  // separate them with spaces.
  const prefix = first.slice(0, prefixLength)
  return { prefix: /\s/u.test(prefix) ? prefix.replace(/\S+$/u, '') : prefix, suffix: '' }
}

/**
 * Takeout's and YouTube's own watch history export. The preview and the
 * import read the same records.
 * @param {unknown[]} history
 */
export function parseTakeoutWatchHistory(history) {
  let skipped = 0
  const isWatchUrl = url => typeof url === 'string' && url.includes('www.youtube.com/watch?')
  const titled = history.filter(item => Array.isArray(item?.products) && item.products.includes('YouTube') && typeof item.title === 'string' && isWatchUrl(item.titleUrl))
  const records = history.filter(item => {
    if (!Array.isArray(item?.products) || !item.products.includes('YouTube') || !isWatchUrl(item.titleUrl) || item.details != null) return false
    if (typeof item.title !== 'string' || !Number.isFinite(Date.parse(item.time)) || !parseYouTubeVideoId(item.titleUrl)) { skipped++; return false }
    return true
  })
  const { prefix, suffix } = findWatchTitleTemplate(titled)
  const getTitle = title => title.length >= prefix.length + suffix.length && title.startsWith(prefix) && title.endsWith(suffix)
    ? title.slice(prefix.length, title.length - suffix.length)
    : title
  const knownKeys = new Set(['header', 'description', 'products', 'details', 'activityControls', 'title', 'titleUrl', 'time', 'subtitles'])
  const unknownKeys = new Set()
  const entries = records.map(record => {
    for (const key of Object.keys(record)) {
      if (!knownKeys.has(key)) unknownKeys.add(key)
    }
    const author = Array.isArray(record.subtitles) ? record.subtitles[0] : null
    const timeWatched = Date.parse(record.time)
    return historyRecord({
      videoId: parseYouTubeVideoId(record.titleUrl),
      title: getTitle(record.title),
      timeWatched,
      author: typeof author?.name === 'string' ? author.name : '',
      authorId: typeof author?.url === 'string' ? author.url.replaceAll(/https:\/\/www\.youtube\.com\/channel\//gi, '') : '',
      published: timeWatched,
      watchProgress: 1,
    })
  })
  return importResult(entries, skipped, unknownKeys)
}

/**
 * Takeout's and YouTube's own search history export
 * @param {unknown[]} history
 */
export function parseTakeoutSearchHistory(history) {
  const entries = []
  let skipped = 0
  for (const entry of history) {
    if (!entry?.products?.includes('YouTube') || !entry.titleUrl?.includes('youtube.com/results?search_query') || entry.details != null) continue
    try {
      const query = new URL(entry.titleUrl).searchParams.get('search_query')
      const lastUpdatedAt = Date.parse(entry.time)
      if (!query || !Number.isFinite(lastUpdatedAt)) { skipped++; continue }
      entries.push({ _id: query, query, lastUpdatedAt, searchSettings: entry.searchSettings && typeof entry.searchSettings === 'object' && !Array.isArray(entry.searchSettings) ? normalizeSearchSettings(entry.searchSettings) : DEFAULT_SEARCH_SETTINGS })
    } catch {
      skipped++
    }
  }
  return importResult(entries, skipped)
}

export function parseTakeoutSubscriptions(entry) {
  if (entry.path.toLowerCase().endsWith('.csv')) {
    const rows = parseCsvRecords(entry.content)
    if (!rows) throw new Error('Invalid subscriptions CSV')
    return rows.slice(1).filter(row => row.some(value => value.trim() !== '')).map(fields => {
      if (fields.length < 3 || !fields[0].trim()) throw new Error('Invalid subscription record')
      // Columns after the channel title can name groups for the channel
      return { id: fields[0], name: fields[2], thumbnail: null, groups: parseImportedGroupNames(fields.slice(3)) }
    })
  }
  if (entry.path.toLowerCase().endsWith('.opml')) {
    const feeds = parseOpmlFeeds(entry.content)
    if (!feeds.length) throw new Error('Invalid subscriptions file')
    return feeds.map(feed => {
      const id = getOpmlYouTubeChannelId(feed.xmlUrl)
      if (!id) throw new Error('Invalid subscription feed')
      return { id, name: feed.title, thumbnail: null, groups: feed.folders }
    })
  }
  return JSON.parse(entry.content).map(channel => {
    const snippet = channel.snippet
    if (!snippet?.resourceId?.channelId) throw new Error('Invalid subscription record')
    return { id: snippet.resourceId.channelId, name: snippet.title, thumbnail: snippet.thumbnails?.default?.url ?? null }
  })
}
