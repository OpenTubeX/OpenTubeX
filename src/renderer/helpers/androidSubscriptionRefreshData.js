import { Constants } from 'youtubei.js'
import { createBackgroundSubscriptionRequests } from '../../subscriptionBackgroundRequests.js'
import { getAutomaticThumbnailRule, normalizeAutomaticDownloadRule } from './automaticDownloadRules.js'
import { getRelativeTimePatternSources } from './youtube-text.js'
import { PREMIERE_LABELS } from './youtube-premiere-labels.js'
import { mapConcurrently } from './concurrent-map.js'

const FEED_TYPES = ['videos', 'shorts', 'live', 'posts']

export class AndroidSubscriptionRefreshPayloadError extends Error {
  constructor(cause) {
    super('The stored Android subscription refresh payload is invalid', { cause })
    this.name = 'AndroidSubscriptionRefreshPayloadError'
  }
}

export function normalizeAndroidSubscriptionRefreshPayload(normalize, feedType, payload, channelId) {
  try {
    return normalize(feedType, payload, channelId)
  } catch (error) {
    throw new AndroidSubscriptionRefreshPayloadError(error)
  }
}

/** A stored feed that needs data the app could not load now, such as Shorts dates. */
export class AndroidSubscriptionRefreshIncompleteError extends Error {
  constructor(cause) {
    super('The stored Android subscription refresh payload could not be completed', { cause })
    this.name = 'AndroidSubscriptionRefreshIncompleteError'
  }
}

/**
 * @returns {Promise<AndroidSubscriptionRefreshIncompleteError | null>} the
 *  error of a skipped result, which the caller logs once for all of them
 */
export async function processAndroidSubscriptionRefreshChannelResult(result, reconcile, acknowledge) {
  try {
    await reconcile(result)
  } catch (error) {
    if (error instanceof AndroidSubscriptionRefreshIncompleteError) {
      // Waiting for the data would hold up every result queued after this one.
      // Skip it, and let the next closed-app refresh queue the feed again.
      await acknowledge(result.id, true)
      return error
    }
    if (!(error instanceof AndroidSubscriptionRefreshPayloadError)) throw error
  }
  await acknowledge(result.id)
  return null
}

/**
 * Imports channel results with bounded concurrency, as reading and storing
 * each one mostly waits. The results of one channel are imported in order.
 * After a failure no further results start, and the first error is thrown
 * once those already started have settled.
 * @template T
 * @param {T[]} results
 * @param {number} concurrency
 * @param {(result: T) => Promise<unknown>} importResult
 */
export async function importAndroidSubscriptionRefreshChannelResults(results, concurrency, importResult) {
  const byChannel = new Map()
  for (const result of results) {
    const channelResults = byChannel.get(result.channelId)
    if (channelResults) channelResults.push(result)
    else byChannel.set(result.channelId, [result])
  }
  await mapConcurrently([...byChannel.values()], concurrency, async channelResults => {
    for (const result of channelResults) await importResult(result)
  })
}

/**
 * Prevents an asynchronous refresh-start handler from restoring progress
 * after the matching refresh already finished.
 */
export function createSubscriptionRefreshStartGuard() {
  let generation = 0

  return {
    begin() {
      const startGeneration = ++generation
      return () => generation === startGeneration
    },
    finish() {
      generation++
    }
  }
}

export { createSubscriptionRefreshStartController } from './androidSubscriptionRefreshStart.js'

/**
 * Builds the renderer-to-native snapshot used by closed-app Android workers
 * and the desktop background refresh. The native side receives channel IDs
 * and the names thumbnail file names show, never browser datastore files.
 * @param {{
 *   profiles: object[],
 *   automaticDownloadRules?: Record<string, object>,
 *   thumbnails?: { folder: string, pattern: string, baseUrl: string } | null,
 *   closedAppRefreshEnabled: boolean,
 *   backend?: string,
 *   useRss?: boolean,
 *   fallback?: boolean,
 *   region?: string,
 *   language?: string,
 *   intervals: Record<string, string | number>,
 *   hiddenFeedTypes: string[],
 *   instanceUrl: string,
 *   authorization: string | null,
 *   titles: Record<string, string>,
 *   cancelLabel: string
 * }} input
 */
export function createAndroidSubscriptionRefreshConfiguration(input) {
  /** Channels whose automatic downloads need a feed type, from a profile that holds every channel of its own */
  const automaticChannelsOf = root => Object.fromEntries(FEED_TYPES.map(feedType => [feedType,
    (root?.subscriptions ?? []).filter(channel => {
      const rawRule = input.automaticDownloadRules?.[channel.id]
      if (!rawRule || feedType === 'posts') return false
      const rule = normalizeAutomaticDownloadRule(rawRule)
      if (feedType === 'shorts') return rule.includeShorts
      if (feedType === 'live') return rule.includeLivestreams
      return rule.includeVideos || rule.includeLivestreams
    }).map(channel => channel.id)
  ]))
  const automaticChannels = automaticChannelsOf(input.profiles?.[0])
  const hiddenFeedTypes = new Set(input.hiddenFeedTypes)
  const intervals = Object.fromEntries(FEED_TYPES.map(feedType => {
    const interval = Number(input.intervals[feedType])
    return [
      feedType,
      input.closedAppRefreshEnabled === false ||
      hiddenFeedTypes.has(feedType) ||
      !Number.isFinite(interval) ||
      interval <= 0
        ? 0
        : Math.floor(interval)
    ]
  }))

  const profiles = Array.isArray(input.profiles)
    ? input.profiles.flatMap(profile => {
        if (typeof profile?._id !== 'string' || !Array.isArray(profile.subscriptions)) return []
        // A separate profile holds its channels itself, the others share the all channels profile's.
        const automatic = profile.separate === true ? automaticChannelsOf(profile) : automaticChannels

        const channels = Object.fromEntries(FEED_TYPES.map(feedType => {
          const channelIds = profile.subscriptions
            .filter(channel => (
              typeof channel?.id === 'string' &&
            channel.id.length > 0 &&
            (!Array.isArray(channel.feedTypes) || channel.feedTypes.includes(feedType))
            ))
            .map(channel => channel.id)
          return [feedType, [...new Set([...channelIds, ...automatic[feedType]])]]
        }))
        return [{ id: profile._id, channels }]
      })
    : []

  return {
    thumbnails: createClosedAppThumbnailConfiguration(input),
    requests: createBackgroundSubscriptionRequests({ ...input, clientVersion: Constants.CLIENTS.WEB.VERSION }),
    // The YouTube language of the local API's responses, and how Android reads their relative times
    language: input.language ?? 'en',
    relativeTimes: getRelativeTimePatternSources(input.language ?? 'en'),
    // Android marks live premieres by their badge, which it reads in English otherwise
    premiereBadge: PREMIERE_LABELS[input.language ?? 'en']?.[1] ?? '',
    instanceUrl: input.instanceUrl,
    authorization: input.authorization,
    intervals,
    profiles,
    titles: input.titles,
    cancelLabel: input.cancelLabel
  }
}

/**
 * What closed-app refreshes need to save thumbnails like the app's automatic
 * saving: each subscribed channel's thumbnail rule and the name its files show.
 * Android saves into `folder`; the desktop main process uses its saved folder.
 * @param {{ profiles: object[], automaticDownloadRules?: Record<string, object>, thumbnails?: { folder: string, pattern: string, baseUrl: string } | null }} input
 */
function createClosedAppThumbnailConfiguration(input) {
  if (!input.thumbnails || !Array.isArray(input.profiles)) return null
  const channels = {}
  for (const channel of input.profiles.flatMap(profile => Array.isArray(profile?.subscriptions) ? profile.subscriptions : [])) {
    const rawRule = input.automaticDownloadRules?.[channel?.id]
    if (typeof channel?.id !== 'string' || Object.hasOwn(channels, channel.id) || rawRule?.saveThumbnail !== true) continue
    const rule = getAutomaticThumbnailRule(rawRule)
    if (rule.enabledAt !== null) channels[channel.id] = { name: typeof channel.name === 'string' ? channel.name : '', rule }
  }
  return Object.keys(channels).length === 0 ? null : { ...input.thumbnails, channels }
}
