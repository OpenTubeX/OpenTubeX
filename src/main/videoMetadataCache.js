import { app, BrowserWindow, ipcMain, net, session } from 'electron'
import { stat } from 'node:fs/promises'
import * as http from 'node:http'
import * as https from 'node:https'

import { IpcChannels } from '../constants'
import { settings, videoMetadataCache } from '../datastores'
import { desktopDatastorePaths } from '../datastores/sqliteNode'
import { fetchCastMedia, resolveCastMediaAddresses } from './castMediaServer'
import { createSerialQueue } from './serialQueue'
import { isNonPublicNetworkAddress, isOpenTubeXUrl } from './utils'
import { isTrustedSender } from './ipc'
const MAX_TITLE_LENGTH = 10_000
const MAX_DESCRIPTION_LENGTH = 1_000_000
const MAX_THUMBNAIL_DATA_URL_LENGTH = 8_000_000

const enqueue = createSerialQueue()
// Feeds fetched before a clear may finish saving after it.
let clearedAt = 0

/**
 * Runs an operation on the cache after the ones before it, so it cannot
 * write again what a clear removed.
 * @template T
 * @param {() => Promise<T>} operation
 * @returns {Promise<T>}
 */
export function enqueueVideoMetadataCacheTask(operation) {
  return enqueue(operation)
}

/** When the cache was last cleared, so observations made before can be dropped. */
export function getVideoMetadataCacheClearedAt() {
  return clearedAt
}

function normalizeText(value, maximumLength) {
  return typeof value === 'string' ? value.slice(0, maximumLength) : ''
}

function normalizeThumbnailDataUrl(value) {
  if (
    typeof value !== 'string' ||
    value.length > MAX_THUMBNAIL_DATA_URL_LENGTH ||
    !/^data:image\/(?:avif|gif|jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/i.test(value)
  ) {
    return null
  }

  return value
}

function thumbnailChanged(previous, current) {
  if (previous.thumbnail && current.thumbnail) {
    return previous.thumbnail !== current.thumbnail
  }

  return previous.thumbnailUrl !== current.thumbnailUrl
}

function compareRevisions(previous, current) {
  const changedFields = []

  if (previous.title !== current.title) changedFields.push('title')
  if (thumbnailChanged(previous, current)) changedFields.push('thumbnail')
  if (previous.description !== current.description) changedFields.push('description')

  return changedFields
}

function findThumbnailRevisionIndex(revisions, index) {
  for (let revisionIndex = index; revisionIndex >= 0; revisionIndex -= 1) {
    if (revisions[revisionIndex].hasThumbnailChange) return revisionIndex
  }

  return -1
}

function materializeRevision(revisions, index) {
  const revision = revisions[index]
  const thumbnailRevisionIndex = findThumbnailRevisionIndex(revisions, index)
  const thumbnail = thumbnailRevisionIndex === -1
    ? null
    : revisions[thumbnailRevisionIndex].thumbnail

  return { ...revision, thumbnail }
}

const VIDEO_FEED_FIELDS = new Set(['videos', 'liveStreams', 'shorts'])
export const FEED_TITLES_TYPE = 'feed-titles'

function feedTitlesId(videoId) {
  return `feed-titles:${videoId}`
}

/**
 * @param {object[]} revisions
 * @param {{ title: string, observedAt: number }[]} feedTitles
 */
function createMetadataHistory(revisions, feedTitles) {
  const currentTitles = new Set([revisions.at(-1).title, feedTitles.at(-1)?.title])
  // Feeds may carry a translated title, so their titles are only compared with
  // each other. The latest one is what the feed shows now, not a previous title.
  const previousFeedTitles = feedTitles.filter(({ title }) => !currentTitles.has(title))
  const hasRevisionChange = revisions.length > 1 && compareRevisions(
    materializeRevision(revisions, revisions.length - 2),
    materializeRevision(revisions, revisions.length - 1)
  ).length > 0

  return hasRevisionChange || previousFeedTitles.length > 0
    ? { revisions, feedTitles: previousFeedTitles }
    : null
}

async function findFeedTitles(videoId) {
  return (await videoMetadataCache.findOneAsync({ _id: feedTitlesId(videoId) }))?.titles ?? []
}

/**
 * Keeps every distinct metadata revision for a video. The current thumbnail
 * bytes are supplied by the main process so a replacement is detected even when
 * YouTube reuses the same thumbnail URL.
 *
 * @param {{ videoId: string, title: string, description: string, thumbnailUrl: string, thumbnail: string | null, observedAt?: number }} input
 */
export function updateVideoMetadataCache(input) {
  return enqueue(async () => {
    if (typeof input?.videoId !== 'string' || !/^[\w-]{11}$/.test(input.videoId)) {
      throw new TypeError('Invalid video ID')
    }

    const revisions = await videoMetadataCache
      .findAsync({ videoId: input.videoId, cachedAt: { $exists: true } })
      .sort({ cachedAt: 1 })
    const previous = revisions.length > 0
      ? materializeRevision(revisions, revisions.length - 1)
      : null
    const thumbnailUrl = normalizeText(input.thumbnailUrl, 20_000)
    let thumbnail = normalizeThumbnailDataUrl(input.thumbnail)

    // A temporary thumbnail request failure must not look like a thumbnail edit.
    if (!thumbnail && previous && (!thumbnailUrl || thumbnailUrl === previous.thumbnailUrl)) {
      thumbnail = previous.thumbnail
    }

    const current = {
      title: normalizeText(input.title, MAX_TITLE_LENGTH),
      description: normalizeText(input.description, MAX_DESCRIPTION_LENGTH),
      thumbnailUrl,
      thumbnail,
      cachedAt: Number.isSafeInteger(input.observedAt) && input.observedAt > 0
        ? Math.min(input.observedAt, Date.now())
        : Date.now()
    }

    if (!current.title) return null

    // If an earlier request detected a new thumbnail URL but could not download
    // its bytes, fill that gap later without inventing another metadata revision.
    if (previous && !previous.thumbnail && thumbnail && previous.thumbnailUrl === thumbnailUrl) {
      const thumbnailRevisionIndex = findThumbnailRevisionIndex(revisions, revisions.length - 1)
      if (thumbnailRevisionIndex !== -1) {
        const thumbnailRevision = revisions[thumbnailRevisionIndex]
        await videoMetadataCache.updateAsync(
          { _id: thumbnailRevision._id },
          { $set: { thumbnail } }
        )
        thumbnailRevision.thumbnail = thumbnail
        previous.thumbnail = thumbnail
      }
    }

    const feedTitles = await findFeedTitles(input.videoId)
    // Concurrent tabs may finish fetching the thumbnail out of order. Do not
    // let an older observation replace a newer revision that already won, or
    // a newer observation that confirmed the latest revision unchanged.
    if (previous && Math.max(previous.cachedAt, previous.lastObservedAt ?? 0) > current.cachedAt) {
      return createMetadataHistory(revisions, feedTitles)
    }

    if (!previous) {
      await videoMetadataCache.insertAsync({
        videoId: input.videoId,
        ...current,
        hasThumbnailChange: true
      })
      return createMetadataHistory([current], feedTitles)
    }

    const changedFields = compareRevisions(previous, current)
    if (changedFields.length > 0) {
      const storedRevision = await videoMetadataCache.insertAsync({
        videoId: input.videoId,
        ...current,
        // Thumbnail bytes are by far the largest part of the cache. A title- or
        // description-only revision inherits the preceding image instead of
        // storing an identical base64 copy.
        thumbnail: changedFields.includes('thumbnail') ? current.thumbnail : null,
        hasThumbnailChange: changedFields.includes('thumbnail')
      })
      revisions.push(storedRevision)
    } else {
      const latest = revisions.at(-1)
      await videoMetadataCache.updateAsync({ _id: latest._id }, { $set: { lastObservedAt: current.cachedAt } })
      latest.lastObservedAt = current.cachedAt
    }

    return createMetadataHistory(revisions, feedTitles)
  })
}

/**
 * Keeps every distinct title that subscription feeds delivered for a video,
 * so a title the feed showed before the first visit, such as one variant of
 * a title A/B test, still reaches the history. Observations of a channel's
 * own videos also keep the channel, which lets removed video tracking check
 * the videos after they left the channel's latest uploads.
 * @param {{ videoId: string, title: string, observedAt: number, channel?: { channelId: string, channelName: string, feed: string, published: number, lengthSeconds: number } }[]} observations
 */
export function recordFeedVideoTitles(observations) {
  return enqueue(async () => {
    const valid = observations.filter(({ videoId, title, observedAt }) =>
      typeof videoId === 'string' && /^[\w-]{11}$/.test(videoId) &&
      typeof title === 'string' && title !== '' &&
      Number.isSafeInteger(observedAt) && observedAt > clearedAt
    )
    if (valid.length === 0) return
    // One refresh can list a collaboration video in several channels' feeds,
    // in any order, and an older observation must not be dropped.
    valid.sort((a, b) => a.observedAt - b.observedAt)

    const ids = [...new Set(valid.map(({ videoId }) => feedTitlesId(videoId)))]
    const stored = await videoMetadataCache.findAsync({ _id: { $in: ids } })
    const documents = new Map(stored.map(doc => [doc._id, doc]))
    const changed = new Map()

    for (const observation of valid) {
      const id = feedTitlesId(observation.videoId)
      const doc = documents.get(id) ?? { _id: id, titles: [], observedAt: 0 }
      const title = normalizeText(observation.title, MAX_TITLE_LENGTH)
      const observedAt = Math.min(observation.observedAt, Date.now())
      // An older feed refresh that finished late, such as another channel's
      // feed with the same collaboration video, must not undo a newer title.
      // Unchanged titles advance this time too, so it covers every refresh.
      if (doc.observedAt > observedAt) continue

      if (doc.titles.at(-1)?.title !== title) doc.titles.push({ title, observedAt })
      doc.observedAt = observedAt
      // Indexed, so removed video scans find the videos without reading the revisions.
      doc.type = FEED_TITLES_TYPE
      const channel = observation.channel
      if (typeof channel?.channelId === 'string' && channel.channelId !== '') {
        doc.channelId = normalizeText(channel.channelId, 100)
        doc.channelName = normalizeText(channel.channelName, 1000)
        doc.feed = VIDEO_FEED_FIELDS.has(channel.feed) ? channel.feed : 'videos'
        doc.published = Number(channel.published) || 0
        doc.lengthSeconds = Number(channel.lengthSeconds) || 0
      }
      documents.set(id, doc)
      changed.set(id, doc)
    }

    if (changed.size > 0) await videoMetadataCache.replaceManyAsync([...changed.values()])
  })
}

/**
 * Records the titles of stored subscription feeds while the metadata history
 * is enabled. Failures only cost the history entries, never the feed write.
 * @param {{ channelId: string, field: string, entries: object[], timestamp: Date | string | number }[]} updates
 */
export async function recordSubscriptionFeedTitles(updates) {
  try {
    if ((await settings.findOneAsync({ _id: 'enableVideoMetadataCache' }))?.value !== true) return

    await recordFeedVideoTitles(updates
      .filter(({ field, entries }) => VIDEO_FEED_FIELDS.has(field) && Array.isArray(entries))
      .flatMap(({ channelId, field, entries, timestamp }) => {
        const observedAt = new Date(timestamp).getTime()
        return entries.map(entry => ({
          videoId: entry?.videoId,
          title: entry?.title,
          observedAt,
          // Collaborations belong to another channel, and members-only videos leave the feed with their setting.
          ...(entry?.isCollaboration !== true && entry?.isMembersOnly !== true && {
            channel: { channelId, channelName: entry.author, feed: field, published: entry.published, lengthSeconds: entry.lengthSeconds }
          })
        }))
      }))
  } catch (error) {
    console.error('Failed to record subscription feed titles', error)
  }
}

export async function getVideoMetadataCacheSize() {
  // A linked legacy file keeps the cache beside its target. The legacy file
  // itself stays until the cache is cleared.
  const { filename, legacy } = desktopDatastorePaths(app.getPath('userData'), 'video-metadata-cache')
  const sizes = await Promise.all([filename, `${filename}-wal`, `${filename}-shm`, legacy].map(async path => {
    try {
      return (await stat(path)).size
    } catch (error) {
      if (error?.code === 'ENOENT') return 0
      throw error
    }
  }))
  return sizes.reduce((total, size) => total + size, 0)
}

export function clearVideoMetadataCache() {
  clearedAt = Date.now()
  return enqueue(async () => {
    await videoMetadataCache.dropDatabaseAsync()
  })
}

const MAX_VIDEO_METADATA_THUMBNAIL_BYTES = 5 * 1024 * 1024
const MAX_VIDEO_METADATA_THUMBNAIL_REDIRECTS = 3
const VIDEO_METADATA_THUMBNAIL_MIME_TYPES = new Set([
  'image/avif',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp'
])

async function isAllowedNetworkMediaUrl(parsedUrl, allowedPrivateOrigin) {
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) return false
  if (parsedUrl.origin === allowedPrivateOrigin) return true

  const hostname = parsedUrl.hostname.startsWith('[') && parsedUrl.hostname.endsWith(']')
    ? parsedUrl.hostname.slice(1, -1)
    : parsedUrl.hostname

  try {
    const { endpoints } = await session.defaultSession.resolveHost(hostname, {
      cacheUsage: 'disallowed'
    })
    return endpoints.length > 0 && endpoints.every(({ address }) => !isNonPublicNetworkAddress(address))
  } catch {
    return false
  }
}

/**
 * Requests one hop without following redirects, or returns null for a refused destination.
 * @param {URL} parsedUrl
 * @param {string | null} allowedPrivateOrigin
 * @param {AbortSignal} signal
 * @returns {Promise<Response | null>}
 */
export async function fetchVideoMetadataThumbnailHop(parsedUrl, allowedPrivateOrigin, signal) {
  if (await session.defaultSession.resolveProxy(parsedUrl.href) === 'DIRECT') {
    // Connect only to the validated addresses, as a second lookup could rebind to the local network.
    const addresses = await resolveCastMediaAddresses(
      parsedUrl,
      url => url.origin === allowedPrivateOrigin,
      hostname => session.defaultSession.resolveHost(hostname, { cacheUsage: 'disallowed' })
    )
    if (!addresses) return null

    // Node's client sends no cookies and has no HTTP cache.
    return fetchCastMedia(parsedUrl.protocol === 'https:' ? https : http, parsedUrl.href, {
      method: 'GET',
      headers: new Headers({ 'User-Agent': session.defaultSession.getUserAgent() }),
      signal,
      addresses
    })
  }

  // The proxy resolves the hostname, so this connection cannot be pinned here.
  if (!await isAllowedNetworkMediaUrl(parsedUrl, allowedPrivateOrigin)) return null

  return net.fetch(parsedUrl.href, {
    // Thumbnail replacements often keep the same URL. Comparing a cached
    // response would hide the change until its HTTP cache entry expires.
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'manual',
    signal
  })
}

/**
 * The main process downloads the thumbnails for the cache, so that private
 * addresses other than the configured API server stay out of reach.
 * @param {object} options
 * @param {() => Promise<string | undefined>} options.getConfiguredApiServerUrl
 */
export function setupVideoMetadataCacheIpc({ getConfiguredApiServerUrl }) {
  const isValidVideoId = videoId => typeof videoId === 'string' && /^[\w-]{11}$/.test(videoId)
  let videoMetadataCacheGeneration = 0

  async function fetchVideoMetadataThumbnail(url) {
    if (typeof url !== 'string' || url.length > 20_000) return null

    let parsedUrl
    try {
      parsedUrl = new URL(url)
    } catch {
      return null
    }
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) return null

    let allowedPrivateOrigin = null
    try {
      const configuredInstance = await getConfiguredApiServerUrl()
      if (typeof configuredInstance === 'string' && configuredInstance !== '') {
        allowedPrivateOrigin = new URL(configuredInstance).origin
      }
    } catch { }

    const abortController = new AbortController()
    const timeout = setTimeout(() => abortController.abort(), 15_000)

    try {
      let response

      for (let redirectCount = 0; redirectCount <= MAX_VIDEO_METADATA_THUMBNAIL_REDIRECTS; redirectCount += 1) {
        response = await fetchVideoMetadataThumbnailHop(parsedUrl, allowedPrivateOrigin, abortController.signal)
        if (!response) return null

        if (response.status < 300 || response.status >= 400) break
        if (redirectCount === MAX_VIDEO_METADATA_THUMBNAIL_REDIRECTS) return null

        const location = response.headers.get('location')
        if (location === null) return null

        await response.body?.cancel()
        parsedUrl = new URL(location, parsedUrl)
        if (parsedUrl.href.length > 20_000) return null
      }

      if (!response) return null
      const mimeType = response.headers.get('content-type')?.split(';', 1)[0].toLowerCase()
      const contentLength = Number(response.headers.get('content-length'))

      if (
        !response.ok ||
        !VIDEO_METADATA_THUMBNAIL_MIME_TYPES.has(mimeType) ||
        (Number.isFinite(contentLength) && contentLength > MAX_VIDEO_METADATA_THUMBNAIL_BYTES) ||
        !response.body
      ) {
        return null
      }

      const chunks = []
      let byteLength = 0
      const reader = response.body.getReader()

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        byteLength += value.byteLength
        if (byteLength > MAX_VIDEO_METADATA_THUMBNAIL_BYTES) {
          await reader.cancel()
          return null
        }
        chunks.push(Buffer.from(value))
      }

      return `data:${mimeType};base64,${Buffer.concat(chunks).toString('base64')}`
    } catch (error) {
      if (error?.name !== 'AbortError') {
        console.warn('Could not cache the video thumbnail', error)
      }
      return null
    } finally {
      clearTimeout(timeout)
    }
  }

  ipcMain.handle(IpcChannels.VIDEO_METADATA_CACHE_UPDATE, async (event, metadata) => {
    if (!isTrustedSender(event) || !isValidVideoId(metadata?.videoId)) {
      return null
    }

    const generation = videoMetadataCacheGeneration
    const thumbnail = await fetchVideoMetadataThumbnail(metadata.thumbnailUrl)
    if (generation !== videoMetadataCacheGeneration) return null

    return updateVideoMetadataCache({ ...metadata, thumbnail })
  })

  ipcMain.handle(IpcChannels.VIDEO_METADATA_CACHE_CLEAR, async (event) => {
    if (!isTrustedSender(event)) return false

    videoMetadataCacheGeneration += 1
    await clearVideoMetadataCache()
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed() && isOpenTubeXUrl(window.webContents.getURL())) {
        window.webContents.send(IpcChannels.VIDEO_METADATA_CACHE_CLEARED)
      }
    }
    return true
  })

  ipcMain.handle(IpcChannels.VIDEO_METADATA_CACHE_GET_SIZE, async (event) => {
    if (!isTrustedSender(event)) return 0
    return getVideoMetadataCacheSize()
  })
}
