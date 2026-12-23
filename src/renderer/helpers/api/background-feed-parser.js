import { enrichShortPublicationDates } from './short-publication.js'
import { createLocalFeedParsers } from './local-feed-parsers.js'
import { createInvidiousFeedParsers } from './invidious-feed-parsers.js'
import { parseSubscriptionRss, parseRssUpcomingInfo, isRssUpcomingPremiereCandidate } from './feed-rss.js'
import { mapConcurrently } from '../concurrent-map.js'
import { applyRssPremiereVerdict } from '../subscription-entries.js'
import { withYouTubeTextLanguage } from '../youtube-text.js'

// Preserve entries here; the receiving UI applies its current authentication policy.
const local = createLocalFeedParsers(() => false)

/**
 * @param {object} payload
 * @param {string} feedType
 * @param {string} channelId
 * @param {string} instanceUrl
 * @param {number} [timestamp]
 * @param {string} [language] the YouTube `hl` code that local API responses are in
 */
export function parseBackgroundFeed(payload, feedType, channelId, instanceUrl, timestamp = Date.now(), language = 'en') {
  let entries
  if (payload.backgroundFormat === 'rss') {
    entries = parseSubscriptionRss(payload.text, channelId).videos
  } else if (payload.backgroundFormat?.startsWith('local')) {
    entries = withYouTubeTextLanguage(language, () => local.normalizeLocalSubscriptionFeed(feedType, payload, channelId, timestamp))
  } else {
    entries = createInvidiousFeedParsers(() => instanceUrl).normalizeInvidiousSubscriptionFeed(feedType, payload, channelId)
  }
  if (feedType === 'shorts') entries.forEach(entry => { entry.isShort = true })
  return entries
}

/**
 * Whether a failed watch-page lookup left an RSS entry that could still be an
 * upcoming premiere or a live stream rather than an upload
 * @param {{ isRSS?: boolean, viewCount?: number | string, isUpcoming?: boolean }} entry
 */
export function isUnresolvedRssEntry(entry) {
  return entry.isRSS === true && isRssUpcomingPremiereCandidate(entry.viewCount) && typeof entry.isUpcoming !== 'boolean'
}

/**
 * Complete RSS metadata in the utility process before committing its cache result.
 * `cachedShorts` are earlier entries whose dates spare those Shorts a watch page.
 */
export async function parseAndEnrichBackgroundFeed(payload, feedType, channelId, instanceUrl, fetchText, signal, cachedShorts = [], language = 'en') {
  let entries = parseBackgroundFeed(payload, feedType, channelId, instanceUrl, Date.now(), language)
  if (feedType === 'shorts' && payload.backgroundFormat?.startsWith('local')) {
    // The app replaces its saved Shorts with these entries, and the worker's
    // own dates are lost on restart, so every entry is dated, not only new ones.
    entries = await enrichShortPublicationDates(entries, (videoId, lookupSignal) => {
      signal.throwIfAborted()
      return fetchText({ url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}` }, AbortSignal.any([signal, lookupSignal]))
    }, cachedShorts)
  }
  return mapConcurrently(entries, 3, async entry => {
    signal.throwIfAborted()
    if (!entry.isRSS || !isRssUpcomingPremiereCandidate(entry.viewCount)) return entry
    try {
      const html = await fetchText({ url: `https://www.youtube.com/watch?v=${encodeURIComponent(entry.videoId)}` }, signal)
      return applyRssPremiereVerdict(entry, parseRssUpcomingInfo(html))
    } catch {
      signal.throwIfAborted()
      // Failed lookups must remain eligible for enrichment when the app reopens.
      return entry
    }
  })
}
