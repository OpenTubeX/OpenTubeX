import { createSubscriptionBackgroundResults } from './subscriptionBackgroundResults'
import { randomUUID } from 'node:crypto'
import { createSubscriptionBackgroundScheduler } from './subscriptionBackgroundScheduler'
import { isUnresolvedRssEntry, parseAndEnrichBackgroundFeed } from '../renderer/helpers/api/background-feed-parser'
import { fetchBackgroundSubscriptionChannel } from '../subscriptionBackgroundRequests'
import { processSubscriptionFeed } from '../subscriptionFeedProcessing.js'
import { normalizeUploadEntries } from '../newUploadNotifications.js'
import { hasExactPublicationDate } from '../renderer/helpers/feed-metadata.js'
import { matchesClosedAppThumbnailRule } from '../renderer/helpers/automaticDownloadRules.js'

const results = createSubscriptionBackgroundResults(process.argv[2])
const requests = new Map()
let configurationJson = null

function fetchText(request, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const id = randomUUID()
    const abort = () => {
      requests.delete(id)
      process.parentPort.postMessage({ type: 'abort', id })
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    requests.set(id, {
      resolve: value => { signal.removeEventListener('abort', abort); resolve(value) },
      reject: error => { signal.removeEventListener('abort', abort); reject(error) }
    })
    process.parentPort.postMessage({ type: 'fetch', id, request })
  })
}

/**
 * Channels with upload notifications turned on, by ID, each with its feed types.
 * Other channels' feeds are not reported, as the notifier would discard them.
 * @type {Record<string, { feedTypes: string[] }> | null}
 */
let uploadChannels = null

/**
 * Shorts publication dates from earlier runs, by channel ID. Without them, every
 * refresh that falls back to the undated Shorts playlist or tab reloads a watch
 * page per Short. Merged, as RSS lists fewer Shorts than the playlist.
 * @type {Map<string, { videoId: string, published: number, isPublishedExact: boolean }[]>}
 */
const shortDates = new Map()
/**
 * Channels whose last Shorts refresh found none, so the next one asks their
 * Shorts tab before the RSS feed and playlist, which are missing for them.
 * @type {Set<string>}
 */
const channelsWithoutShorts = new Set()

const scheduler = createSubscriptionBackgroundScheduler({
  fetchChannel: async (configuration, feed, channel, signal) => {
    const cachedShorts = feed === 'shorts' ? shortDates.get(channel) : undefined
    const payload = await fetchBackgroundSubscriptionChannel(configuration, feed, channel, signal, fetchText, async payload => ({
      backgroundFormat: 'entries', entries: await parseAndEnrichBackgroundFeed(payload, feed, channel, configuration.instanceUrl, fetchText, signal, cachedShorts, configuration.language)
    }), { withoutShorts: feed === 'shorts' && channelsWithoutShorts.has(channel) })
    if (feed === 'shorts' && payload?.backgroundFormat === 'entries') {
      if (payload.entries.length === 0) channelsWithoutShorts.add(channel)
      else channelsWithoutShorts.delete(channel)
      const dates = new Map((cachedShorts ?? []).map(short => [short.videoId, short]))
      for (const entry of payload.entries) {
        const { videoId, published } = entry
        if (Number.isFinite(published)) dates.set(videoId, { videoId, published, isPublishedExact: hasExactPublicationDate(entry) })
      }
      // The playlist, the longest Shorts source, lists the newest 100 Shorts
      shortDates.set(channel, [...dates.values()].sort((a, b) => b.published - a.published).slice(0, 100))
    }
    if (payload?.backgroundFormat === 'entries' && uploadChannels?.[channel]?.feedTypes.includes(feed)) {
      process.parentPort.postMessage({ type: 'uploads', channelId: channel, feedType: feed, entries: normalizeUploadEntries(payload.entries) })
    }
    const thumbnails = configuration.thumbnails?.channels?.[channel]
    if (thumbnails && feed !== 'posts' && payload?.backgroundFormat === 'entries') {
      // The main process saves them, skipping those saved before. Entries whose kind is unknown
      // wait for a later refresh, unless the rule takes every kind.
      const takesAllKinds = thumbnails.rule.includeVideos && thumbnails.rule.includeLivestreams
      const videos = payload.entries
        .filter(entry => (takesAllKinds || !isUnresolvedRssEntry(entry)) && matchesClosedAppThumbnailRule(entry, feed, thumbnails.rule))
        .map(({ videoId, title, author, published }) => ({ videoId, title, author, published }))
      if (videos.length > 0) process.parentPort.postMessage({ type: 'thumbnails', channelName: thumbnails.name, videos })
    }
    return payload
  },
  saveResult: result => results.save(result)
})

const methods = {
  processFeed: processSubscriptionFeed,
  async configure(configuration) {
    const encoded = JSON.stringify(configuration)
    if (encoded === configurationJson) return
    scheduler.configure(configuration)
    await results.retain(configuration)
    configurationJson = encoded
  },
  configureUploads(value) { uploadChannels = value?.enabled === true ? value.channels : null },
  async background(value) { await scheduler.setBackground(value); tick() },
  completed({ profileId, feedType, timestamp }) { scheduler.completed(profileId, feedType, timestamp) },
  next: feedType => results.next(feedType),
  acknowledge: id => results.acknowledge(id)
}

function tick() {
  scheduler.tick().catch(error => console.error('Background subscription scheduling failed', error))
}
setInterval(tick, 30000)

process.parentPort.on('message', ({ data }) => {
  if (data.type === 'response') {
    const request = requests.get(data.id)
    requests.delete(data.id)
    // The status lets Shorts date lookups pause on a rate limit
    if (data.error) request?.reject(Object.assign(new Error(data.error), data.status ? { status: data.status } : {}))
    else request?.resolve(data.text)
    return
  }
  Promise.resolve().then(() => {
    if (!Object.hasOwn(methods, data.method)) throw new Error('Unknown background operation')
    return methods[data.method](data.value)
  }).then(value => {
    process.parentPort.postMessage({ id: data.id, value })
  }, error => {
    process.parentPort.postMessage({ id: data.id, error: error.message })
  })
})
