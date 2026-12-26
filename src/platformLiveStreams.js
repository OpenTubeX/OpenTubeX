// @ts-check
import { fetchKickLiveStreams } from './platforms/kick.js'
import { fetchTwitchChannels } from './twitchFollows.js'

/**
 * The checks for live streams of followed channels, which the desktop app runs
 * in its main process and the mobile apps in their renderer.
 *
 * @typedef {import('./platforms/types.js').PlatformItem} PlatformItem
 * @typedef {import('./platforms/types.js').PlatformFetch} PlatformFetch
 */

/** @type {Record<string, (fetch: PlatformFetch, channels: { id: string, name: string }[], signal?: AbortSignal) => Promise<{ live: PlatformItem[], failed: string[] }>>} */
const LIVE_CHECKS = {
  async twitch(fetch, channels, signal) {
    // The feed shows these streams, with the channels they stream together with
    const { feed } = await fetchTwitchChannels(fetch, channels.map(channel => channel.id), { liveOnly: true, collaborations: true, signal })
    return { live: feed.live, failed: [] }
  },
  kick: fetchKickLiveStreams
}

/**
 * Loads the live streams of channels on a platform with `liveNotifications`.
 * @param {string} platform
 * @param {PlatformFetch} fetch
 * @param {{ id: string, name: string }[]} channels
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ live: PlatformItem[], failed: string[] }>} `failed` lists the IDs of the channels it couldn't check
 */
export function fetchPlatformLiveStreams(platform, fetch, channels, signal) {
  return LIVE_CHECKS[platform](fetch, channels, signal)
}

/** Stream IDs kept per channel, so that a stream is announced once */
const KNOWN_STREAMS_PER_CHANNEL = 20

/**
 * Records the live streams of the followed channels and returns the ones that
 * started since the last check. The first check of a channel only records its
 * stream, so following a channel that is live announces nothing.
 * @param {Record<string, string[]>} known stream IDs by channel ID, updated in place
 * @param {string[]} channelIds the followed channels to check
 * @param {PlatformItem[]} live their live streams
 * @param {string[]} [failed] those of the channels that couldn't be checked, which keep their known streams
 * @returns {PlatformItem[]}
 */
export function takeNewLiveStreams(known, channelIds, live, failed = []) {
  const followed = new Set(channelIds)
  for (const channelId of Object.keys(known)) {
    if (!followed.has(channelId)) delete known[channelId]
  }
  for (const channelId of failed) followed.delete(channelId)
  const fresh = []
  for (const channelId of followed) {
    const streams = live.filter(stream => stream.channelId === channelId)
    const previous = Array.isArray(known[channelId]) ? known[channelId] : null
    if (previous) fresh.push(...streams.filter(stream => !previous.includes(stream.id)))
    // Streams that drop out of a response for a moment aren't announced again
    known[channelId] = [...new Set([...streams.map(stream => stream.id), ...previous ?? []])].slice(0, KNOWN_STREAMS_PER_CHANNEL)
  }
  return fresh
}
