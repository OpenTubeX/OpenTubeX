import { extractAssignedJsonObject } from '../assigned-json.js'
import { mapConcurrently } from '../concurrent-map.js'
import { hasExactPublicationDate } from '../feed-metadata.js'

// YouTube's RSS feeds list a channel's 15 newest uploads
const RSS_FEED_ENTRY_COUNT = 15
// YouTube answers watch pages with HTTP 429 for a while after many of them,
// and further requests keep the limit going, so lookups pause instead.
const WATCH_PAGE_PAUSE_MS = 15 * 60 * 1000
let watchPagesPausedUntil = 0

/**
 * Shorts playlists and tabs omit publication dates, which subscriptions need
 * for sorting and New badges: undated entries can never be marked as new.
 * Cached dates are reused and the rest are loaded from watch pages. With
 * `newOnly`, only entries ahead of the first cached one are loaded, as only
 * those can become new (see reconcileFetchedSubscriptionEntries), or the RSS
 * feed's window when none is cached. Entries left undated are dropped.
 * @param {any[]} entries newest first
 * @param {(videoId: string, signal: AbortSignal) => Promise<string>} fetchHtml
 *  rejects with an error whose `status` is the HTTP status of a failed response
 * @param {{ videoId: string, published?: number, isPublishedExact?: boolean, isRSS?: boolean }[]} [cachedEntries]
 * @param {{ newOnly?: boolean }} [options]
 * @returns {Promise<any[]>} The dated entries
 */
export async function enrichShortPublicationDates(entries, fetchHtml, cachedEntries = [], { newOnly = false } = {}) {
  const cached = new Map(cachedEntries
    .filter(entry => Number.isFinite(entry.published))
    .map(entry => [entry.videoId, entry]))
  let fetchLimit = entries.length
  if (newOnly) {
    const firstCachedIndex = entries.findIndex(entry => cached.has(entry.videoId))
    fetchLimit = firstCachedIndex >= 0 ? firstCachedIndex : RSS_FEED_ENTRY_COUNT
  }
  // One missing date fails the channel, so stop the other lookups too.
  const lookups = new AbortController()
  const dated = await mapConcurrently(entries, 3, async (entry, index) => {
    if (Number.isFinite(entry.published)) return entry
    const cachedEntry = cached.get(entry.videoId)
    let published = cachedEntry?.published
    if (published === undefined) {
      if (index >= fetchLimit) return null
      if (Date.now() < watchPagesPausedUntil) {
        lookups.abort()
        throw Object.assign(new Error('Watch pages are rate limited (HTTP 429)'), { status: 429 })
      }
      try {
        const html = await fetchHtml(entry.videoId, lookups.signal)
        const player = JSON.parse(extractAssignedJsonObject(html, 'ytInitialPlayerResponse') ?? 'null')
        published = Date.parse(player?.microformat?.playerMicroformatRenderer?.publishDate)
        if (player?.videoDetails?.videoId !== entry.videoId || !Number.isFinite(published)) {
          throw new Error(`Could not load the publication date for Short ${entry.videoId}`)
        }
      } catch (error) {
        if (error?.status === 429) watchPagesPausedUntil = Date.now() + WATCH_PAGE_PAUSE_MS
        lookups.abort()
        throw error
      }
    }
    return {
      ...entry,
      published,
      ...(cachedEntry === undefined || hasExactPublicationDate(cachedEntry) ? { isPublishedExact: true } : {})
    }
  })
  return dated.filter(entry => entry !== null)
}
