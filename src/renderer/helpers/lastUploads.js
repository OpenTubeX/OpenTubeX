import { toRaw } from 'vue'

import { getPlatformChannelKey } from '../../platforms/routes'
import { getIndexedChannels } from './channelIndex'
import { platformFeed, platformFeedCacheLoaded } from './platformFeed'
import { rssFeedCacheLoaded, rssFeedItems } from './rssFeeds'
import store from '../store/index'

/**
 * When subscribed channels and followed feeds last published something, as
 * far as OpenTubeX loaded it: from the subscription feeds, the channel index
 * (see src/channelIndex.js) and the cached items of other platforms and feeds.
 */

/** The periods without uploads that the inactivity filter and notifications offer, in days */
export const INACTIVITY_PERIODS = [30, 90, 180, 365, 730]

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * @param {Map<string, number>} latest updated in place
 * @param {string} key
 * @param {unknown} published
 * @param {number} now
 */
function record(latest, key, published, now) {
  const time = typeof published === 'number' ? published : published instanceof Date ? published.getTime() : NaN
  if (!Number.isFinite(time) || time <= 0 || time > now) return
  if (!(latest.get(key) >= time)) latest.set(key, time)
}

/**
 * The last uploads of YouTube channels, by channel ID
 * @param {string[]} channelIds
 * @param {number} [now]
 * @returns {Promise<Map<string, number>>}
 */
export async function loadYouTubeLastUploads(channelIds, now = Date.now()) {
  const latest = new Map()
  const { videoCache, shortsCache, liveCache } = store.state.subscriptionCache
  for (const cache of [videoCache, shortsCache, liveCache]) {
    for (const channelId of channelIds) {
      for (const video of toRaw(cache[channelId]?.videos) ?? []) {
        if (video.isCollaboration === true || video.isUpcoming === true) continue
        record(latest, channelId, video.published, now)
      }
    }
  }
  try {
    for (const channel of await getIndexedChannels(channelIds)) {
      for (const published of Object.values(channel.latestUploads ?? {})) record(latest, channel.channelId, published, now)
    }
  } catch (error) {
    console.error(error)
  }
  return latest
}

/**
 * The last uploads of the followed channels of other platforms, by `getPlatformChannelKey`
 * @param {number} [now]
 * @returns {Map<string, number>}
 */
export function getPlatformLastUploads(now = Date.now()) {
  // Startup reads the cached items only for the pages that show them. A
  // computed that calls this updates once they are read.
  platformFeedCacheLoaded.then(() => {}, () => {})
  const latest = new Map()
  // A running stream counts, since its recording is not among the videos yet
  const { live, videos, clips } = platformFeed.value
  for (const item of [...live, ...videos, ...clips]) {
    record(latest, getPlatformChannelKey({ platform: item.platform, id: item.channelId }), item.published, now)
  }
  return latest
}

/**
 * The newest items of the followed RSS feeds, by feed URL
 * @param {number} [now]
 * @returns {Map<string, number>}
 */
export function getRssFeedLastItems(now = Date.now()) {
  // See getPlatformLastUploads
  rssFeedCacheLoaded.then(() => {}, () => {})
  const latest = new Map()
  for (const item of rssFeedItems.value) record(latest, item.feedUrl, item.published, now)
  return latest
}

/**
 * Whether something that last published at `lastUpload` counts as inactive
 * @param {number | null | undefined} lastUpload
 * @param {number} days
 * @param {number} [now]
 */
export function isInactive(lastUpload, days, now = Date.now()) {
  return typeof lastUpload === 'number' && days > 0 && now - lastUpload >= days * DAY_MS
}

/**
 * How recently something last published: within the shortest inactivity
 * period, within half a year, longer ago, or not known
 * @param {number | null | undefined} lastUpload
 * @param {number} [now]
 * @returns {'recent' | 'slowing' | 'inactive' | 'unknown'}
 */
export function getActivityLevel(lastUpload, now = Date.now()) {
  if (typeof lastUpload !== 'number') return 'unknown'
  if (!isInactive(lastUpload, INACTIVITY_PERIODS[0], now)) return 'recent'
  return isInactive(lastUpload, INACTIVITY_PERIODS[2], now) ? 'inactive' : 'slowing'
}

/**
 * A period of days as the inactivity options name it, like "3 months"
 * @param {number} days one of INACTIVITY_PERIODS
 * @param {string} locale
 */
export function formatInactivityPeriod(days, locale) {
  const [value, unit] = days % 365 === 0 ? [days / 365, 'year'] : [Math.round(days / 30), 'month']
  return new Intl.NumberFormat([locale, 'en'], { style: 'unit', unit, unitDisplay: 'long' }).format(value)
}
