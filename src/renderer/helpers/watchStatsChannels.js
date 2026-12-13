// @ts-check

// Bounds for values from other devices, backups, and other windows
const MAX_KEY_LENGTH = 2048
const MAX_NAME_LENGTH = 512

/**
 * What playback counts toward: a YouTube channel ID, or the key of a channel
 * on another platform (`getPlatformChannelPreferenceKey`), and its media.
 * @typedef {object} WatchTimeSource
 * @property {string} id
 * @property {string} name
 * @property {string} videoId the video ID, or the address of other media
 * @property {boolean} [completed] whether the video reached the watched threshold
 */

/**
 * One channel's watch time on one day.
 * @typedef {object} ChannelWatchTime
 * @property {string} id
 * @property {string} name
 * @property {number} seconds
 * @property {string[]} videos the videos played that day
 * @property {string[]} completed the videos that reached the watched threshold that day
 */

/**
 * @typedef {object} ChannelWatchSummary
 * @property {string} id
 * @property {string} name
 * @property {number} seconds
 * @property {number} videos distinct videos started
 * @property {number} completed distinct videos completed
 */

/** @param {unknown} value */
function validKey(value) {
  return typeof value === 'string' && value !== '' && value.length <= MAX_KEY_LENGTH
}

/** @param {unknown} value */
function keyList(value) {
  return Array.isArray(value) ? [...new Set(value.filter(validKey))] : []
}

/**
 * @param {unknown} value
 * @returns {WatchTimeSource | null}
 */
export function normalizeWatchTimeSource(value) {
  if (value === null || typeof value !== 'object') return null
  const { id, name, videoId, completed } = /** @type {Record<string, unknown>} */ (value)
  if (!validKey(id) || !validKey(videoId)) return null
  return {
    id: /** @type {string} */ (id),
    name: typeof name === 'string' ? name.slice(0, MAX_NAME_LENGTH) : '',
    videoId: /** @type {string} */ (videoId),
    ...(completed === true ? { completed: true } : {}),
  }
}

/**
 * The well-formed entries of a day, with one entry per channel.
 * @param {unknown} value
 * @returns {ChannelWatchTime[]}
 */
export function normalizeChannelWatchTimes(value) {
  if (!Array.isArray(value)) return []
  /** @type {Map<string, ChannelWatchTime>} */
  const byId = new Map()
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object' || !validKey(entry.id) ||
      !Number.isFinite(entry.seconds) || entry.seconds < 0) continue
    const name = typeof entry.name === 'string' ? entry.name.slice(0, MAX_NAME_LENGTH) : ''
    const videos = keyList(entry.videos)
    const completed = keyList(entry.completed)
    const existing = byId.get(entry.id)
    if (!existing) {
      byId.set(entry.id, {
        id: entry.id,
        name,
        seconds: entry.seconds,
        videos,
        completed,
      })
    } else {
      byId.set(entry.id, {
        id: entry.id,
        name: name || existing.name,
        seconds: existing.seconds + entry.seconds,
        videos: union(existing.videos, videos),
        completed: union(existing.completed, completed),
      })
    }
  }
  return [...byId.values()]
}

/**
 * @param {ChannelWatchTime[] | undefined} channels a day's entries
 * @param {number} seconds
 * @param {WatchTimeSource} source
 * @returns {ChannelWatchTime[]}
 */
export function addChannelWatchTime(channels, seconds, source) {
  return combineChannelWatchTimes(channels ?? [], [{
    id: source.id,
    name: source.name,
    seconds,
    videos: [source.videoId],
    completed: source.completed ? [source.videoId] : [],
  }])
}

/** @param {string[]} a @param {string[]} b */
function union(a, b) {
  return b.every(item => a.includes(item)) ? a : [...new Set([...a, ...b])]
}

/**
 * Adds the entries of a day to those of the same day.
 * @param {ChannelWatchTime[]} current
 * @param {ChannelWatchTime[]} other
 * @returns {ChannelWatchTime[]}
 */
export function combineChannelWatchTimes(current, other) {
  const byId = new Map(current.map(entry => [entry.id, entry]))
  for (const entry of other) {
    const existing = byId.get(entry.id)
    byId.set(entry.id, existing
      ? {
          id: entry.id,
          // The later entry has the name the channel had last
          name: entry.name || existing.name,
          seconds: existing.seconds + entry.seconds,
          videos: union(existing.videos, entry.videos),
          completed: union(existing.completed, entry.completed),
        }
      : entry)
  }
  return [...byId.values()]
}

/** @param {ChannelWatchTime[]} entries */
function attributedSeconds(entries) {
  return entries.reduce((total, entry) => total + entry.seconds, 0)
}

/**
 * Combines the days like `combineWatchStatsDays` combines their seconds. A
 * replaced device whose time overlaps keeps, for each day, the channels of the
 * device with more of them, so they never add up to more than the day's total.
 * @param {Record<string, ChannelWatchTime[]>} current
 * @param {Record<string, ChannelWatchTime[]>} other
 * @param {'max' | 'sum'} overlap
 * @returns {Record<string, ChannelWatchTime[]>}
 */
export function combineChannelWatchDays(current, other, overlap) {
  const days = { ...current }
  for (const [date, channels] of Object.entries(other)) {
    const existing = days[date] ?? []
    days[date] = overlap === 'sum'
      ? combineChannelWatchTimes(existing, channels)
      : attributedSeconds(channels) > attributedSeconds(existing) ? channels : existing
  }
  return days
}

/**
 * The channel entries of each day of the watch statistics records.
 * @param {{ date: string, channels?: unknown }[]} records
 * @returns {Record<string, ChannelWatchTime[]>}
 */
export function channelWatchDaysFromRecords(records) {
  return Object.fromEntries(records.flatMap(record => {
    const channels = normalizeChannelWatchTimes(record.channels)
    return channels.length > 0 ? [[record.date, channels]] : []
  }))
}

/**
 * @param {unknown} value the `channels` of a synced device
 * @returns {Record<string, ChannelWatchTime[]>}
 */
export function normalizeChannelWatchDays(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).flatMap(([date, channels]) => {
    const entries = /^\d{4}-\d{2}-\d{2}$/.test(date) ? normalizeChannelWatchTimes(channels) : []
    return entries.length > 0 ? [[date, entries]] : []
  }))
}

/**
 * Totals each channel over the given days. A video counts once, however many
 * days it was played on.
 * @param {Record<string, ChannelWatchTime[]>} days
 * @param {(date: string) => boolean} [includes]
 * @returns {ChannelWatchSummary[]}
 */
export function summarizeChannelWatchTime(days, includes = () => true) {
  /** @type {Map<string, { id: string, name: string, seconds: number, videos: Set<string>, completed: Set<string> }>} */
  const byId = new Map()
  // Later days come last, so their names win
  for (const date of Object.keys(days).filter(includes).sort()) {
    for (const entry of days[date]) {
      const total = byId.get(entry.id) ?? { id: entry.id, name: '', seconds: 0, videos: new Set(), completed: new Set() }
      byId.set(entry.id, total)
      if (entry.name) total.name = entry.name
      total.seconds += entry.seconds
      entry.videos.forEach(video => total.videos.add(video))
      entry.completed.forEach(video => total.completed.add(video))
    }
  }
  return [...byId.values()].map(total => ({
    id: total.id,
    name: total.name,
    seconds: total.seconds,
    videos: total.videos.size,
    // Only the videos started in the range, so the rate stays at most 100%
    completed: [...total.completed].filter(video => total.videos.has(video)).length,
  }))
}

/**
 * @typedef {ChannelWatchSummary & { channels: number }} GroupWatchSummary
 */

/**
 * Totals the channels of each subscription group. A channel in several groups
 * counts toward each of them.
 * @param {ChannelWatchSummary[]} channels
 * @param {import('./subscription-groups').SubscriptionGroup[]} groups
 * @returns {GroupWatchSummary[]}
 */
export function summarizeGroupWatchTime(channels, groups) {
  const byId = new Map(channels.map(channel => [channel.id, channel]))
  return groups.flatMap(group => {
    const members = group.channelIds.map(id => byId.get(id)).filter(channel => channel !== undefined)
    if (members.length === 0) return []
    return [{
      id: group.id,
      name: group.name,
      seconds: members.reduce((total, channel) => total + channel.seconds, 0),
      // Each video is attributed to one channel, so the counts add up
      videos: members.reduce((total, channel) => total + channel.videos, 0),
      completed: members.reduce((total, channel) => total + channel.completed, 0),
      channels: members.length,
    }]
  })
}
