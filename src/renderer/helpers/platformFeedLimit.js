// @ts-check
import { getPlatformChannelKey } from '../../platforms/routes.js'
import { getLocalPublicationDay } from './subscription-channels.js'

/** @import { PlatformItem } from '../../platforms/types' */

/**
 * Keeps the newest videos, and the newest clips, that each channel published
 * per day, up to the limit the user chose for it. As with YouTube channels,
 * the newest one kept of a day counts the hidden ones, on a copy. Live streams
 * and items without a date always show.
 * @template {{ videos: PlatformItem[], clips: PlatformItem[] }} T
 * @param {T} feed with the newest items first
 * @param {{ platform: string, id: string, dailyVideoLimit?: number }[]} channels the followed channels
 * @returns {T} `feed` itself without a limit
 */
export function applyPlatformDailyLimits(feed, channels) {
  const limits = new Map(channels.flatMap(channel => (
    Number.isInteger(channel.dailyVideoLimit) && Number(channel.dailyVideoLimit) > 0
      ? [[getPlatformChannelKey(channel), Number(channel.dailyVideoLimit)]]
      : []
  )))
  if (limits.size === 0) return feed

  /** @param {PlatformItem[]} items */
  const limitItems = (items) => {
    /** @type {PlatformItem[]} */
    const kept = []
    /** @type {Map<string, { count: number, firstIndex: number }>} */
    const days = new Map()
    for (const item of items) {
      const key = getPlatformChannelKey({ platform: item.platform, id: item.channelId })
      const limit = limits.get(key)
      if (limit === undefined || item.published === null) {
        kept.push(item)
        continue
      }
      const dayKey = `${key}\n${getLocalPublicationDay(item)}`
      const day = days.get(dayKey) ?? { count: 0, firstIndex: kept.length }
      days.set(dayKey, day)
      day.count++
      if (day.count <= limit) kept.push(item)
      else kept[day.firstIndex] = { ...kept[day.firstIndex], subscriptionHiddenVideoCount: day.count - limit }
    }
    return kept
  }
  return { ...feed, videos: limitItems(feed.videos), clips: limitItems(feed.clips) }
}
