import { app, BrowserWindow, ipcMain, net, session } from 'electron'
import { stat } from 'node:fs/promises'
import * as http from 'node:http'
import * as https from 'node:https'

import { getApiOrder } from '../apiBackends'
import { IpcChannels } from '../constants'
import { settings, videoMetadataCache } from '../datastores'
import { desktopDatastorePaths } from '../datastores/sqliteNode'
import { fetchCastMedia, resolveCastMediaAddresses } from './castMediaServer'
import { fetchOriginalTitle } from './originalTitle'
import { createSerialQueue } from './serialQueue'
import { isNonPublicNetworkAddress, isOpenTubeXUrl } from './utils'
import { isTrustedSender } from './ipc'
const MAX_TITLE_LENGTH = 10_000
const MAX_DESCRIPTION_LENGTH = 1_000_000
const MAX_THUMBNAIL_DATA_URL_LENGTH = 8_000_000
const ORIGINAL_TITLE_LOOKUP_CONCURRENCY = 4
const CARD_TITLE_LIMIT = 2000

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
/**
 * Link titles that YouTube shows for linked videos and channels change with
 * those pages and with how the app parses them, not with the description.
 * @param {string} html
 */
function withoutLinkTitles(html) {
  return html.replaceAll(/<a href="([^"]*)" data-link-icon="[a-z\d]+">[^<]*<\/a>/g, '$1')
}

/**
 * The history used to keep the title and description that the watch page
 * showed, which YouTube may have translated, and the description as the HTML
 * that the page rendered. A saved rendering or translation of the current
 * text is that text, not an earlier one, so it becomes the plain original.
 * Descriptions are compared as saved, as those that the Invidious API sent
 * were already plain text.
 * Revisions saved with known original texts are not taken for translations,
 * as the creator may have rewritten the text in another language that
 * translates the same.
 * @param {object[]} revisions
 * @param {{ title: string, description: string, descriptionHtml?: string, localizedTitle?: string, localizedDescription?: string, localizedDescriptionHtml?: string }} input
 */
async function replaceSavedTranslations(revisions, input) {
  const title = normalizeText(input.title, MAX_TITLE_LENGTH)
  const description = normalizeText(input.description, MAX_DESCRIPTION_LENGTH)
  const localizedTitle = normalizeText(input.localizedTitle, MAX_TITLE_LENGTH)
  const descriptionHtml = typeof input.descriptionHtml === 'string'
    ? withoutLinkTitles(normalizeText(input.descriptionHtml, MAX_DESCRIPTION_LENGTH))
    : null
  const localizedDescriptionHtml = typeof input.localizedDescriptionHtml === 'string'
    ? withoutLinkTitles(normalizeText(input.localizedDescriptionHtml, MAX_DESCRIPTION_LENGTH))
    : null
  const localizedDescription = typeof input.localizedDescription === 'string'
    ? normalizeText(input.localizedDescription, MAX_DESCRIPTION_LENGTH)
    : null

  // Only a page that knows the original texts also sends their translation.
  const knowsOriginals = typeof input.localizedTitle === 'string'

  for (const revision of revisions) {
    const replacement = {}
    // Replaced texts are originals, which a later translation may equal.
    const hasOriginalTitle = revision.originalTexts === true || revision.hasOriginalTitle === true
    const hasOriginalDescription = revision.originalTexts === true || revision.hasOriginalDescription === true
    if (!hasOriginalTitle && title && localizedTitle && localizedTitle !== title && revision.title === localizedTitle) {
      replacement.title = title
      replacement.hasOriginalTitle = true
    }
    const isTranslation = !hasOriginalDescription && (revision.plainDescription
      // Saved from a page that did not know the original texts.
      ? localizedDescription !== null && localizedDescription !== description && revision.description === localizedDescription
      : localizedDescriptionHtml !== null && localizedDescriptionHtml !== descriptionHtml && withoutLinkTitles(revision.description ?? '') === localizedDescriptionHtml)
    if (isTranslation || (!revision.plainDescription && withoutLinkTitles(revision.description ?? '') === descriptionHtml)) {
      replacement.description = description
      replacement.plainDescription = true
      if (knowsOriginals) replacement.hasOriginalDescription = true
    }
    if (Object.keys(replacement).length === 0) continue

    await videoMetadataCache.updateAsync({ _id: revision._id }, { $set: replacement })
    Object.assign(revision, replacement)
  }
}

function feedTitlesId(videoId) {
  return `feed-titles:${videoId}`
}

/**
 * @param {object[]} revisions
 * @param {{ title: string, observedAt: number }[]} feedTitles
 */
function createMetadataHistory(revisions, feedTitles) {
  const currentTitles = new Set([revisions.at(-1).title, feedTitles.at(-1)?.title])
  // Feed titles saved before their originals were looked up may be
  // translations, so feed titles are only compared with each other. The latest
  // one is what the feed shows now, not a previous title.
  const previousFeedTitles = feedTitles.filter(({ title }) => !currentTitles.has(title))
  // Replacing saved translations can make the latest revisions equal while
  // an earlier one still differs.
  const hasRevisionChange = revisions.slice(1).some((_, index) => compareRevisions(
    materializeRevision(revisions, index),
    materializeRevision(revisions, index + 1)
  ).length > 0)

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
 * The title and description are the creator's originals, the description as
 * plain text, so that the history does not change with how it is rendered.
 * The HTML description is the watch page's rendering of the original, and the
 * localized texts are YouTube's translation of them, if known.
 *
 * @param {{ videoId: string, title: string, description: string, descriptionHtml?: string, localizedTitle?: string, localizedDescription?: string, localizedDescriptionHtml?: string, thumbnailUrl: string, thumbnail: string | null, observedAt?: number }} input
 */
export function updateVideoMetadataCache(input) {
  return enqueue(async () => {
    if (typeof input?.videoId !== 'string' || !/^[\w-]{11}$/.test(input.videoId)) {
      throw new TypeError('Invalid video ID')
    }

    const revisions = await videoMetadataCache
      .findAsync({ videoId: input.videoId, cachedAt: { $exists: true } })
      .sort({ cachedAt: 1 })
    const observedAt = Number.isSafeInteger(input.observedAt) && input.observedAt > 0
      ? Math.min(input.observedAt, Date.now())
      : Date.now()
    const latestRevision = revisions.at(-1)
    // An older observation must not change texts that a newer one saved.
    if (!latestRevision || Math.max(latestRevision.cachedAt, latestRevision.lastObservedAt ?? 0) <= observedAt) {
      await replaceSavedTranslations(revisions, input)
    }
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
      plainDescription: true,
      thumbnailUrl,
      thumbnail,
      cachedAt: observedAt
    }

    if (!current.title) return null
    // The watch page knows the original texts when it also sends their translations.
    const originalTexts = typeof input.localizedTitle === 'string' ? { originalTexts: true } : {}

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
        ...originalTexts,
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
        ...originalTexts,
        hasThumbnailChange: changedFields.includes('thumbnail')
      })
      revisions.push(storedRevision)
    } else {
      const latest = revisions.at(-1)
      // Original texts that confirm the latest revision keep it from being
      // taken for a saved translation later.
      const confirmed = { lastObservedAt: current.cachedAt, plainDescription: true, ...originalTexts }
      await videoMetadataCache.updateAsync({ _id: latest._id }, { $set: confirmed })
      Object.assign(latest, confirmed)
    }

    return createMetadataHistory(revisions, feedTitles)
  })
}

/**
 * The original titles that feed cards looked up recently, by video ID, with
 * the time of each lookup. A card can show a refreshed feed before its titles
 * are saved.
 * @type {Map<string, { feedTitle: string, title: string, lookedUpAt: number }>}
 */
const cardTitles = new Map()

let runningLookups = 0
/** @type {(() => void)[]} */
const waitingLookups = []
/** @type {Map<string, Promise<{ title: string | null | undefined, lookedUpAt: number }>>} */
const pendingLookups = new Map()

/**
 * Looks up a video's original title, with the time the request started.
 * Feeds refreshed together share a few requests at a time, and one request
 * per video.
 * @param {string} videoId
 */
function lookUpOriginalTitle(videoId) {
  let lookup = pendingLookups.get(videoId)
  if (!lookup) {
    lookup = (async () => {
      if (runningLookups < ORIGINAL_TITLE_LOOKUP_CONCURRENCY) {
        runningLookups += 1
      } else {
        // A finished lookup hands its slot to the next one.
        await new Promise(resolve => waitingLookups.push(resolve))
      }
      try {
        const lookedUpAt = Date.now()
        return { title: await fetchOriginalTitle((input, init) => net.fetch(input, init), videoId), lookedUpAt }
      } finally {
        const next = waitingLookups.shift()
        if (next) next()
        else runningLookups -= 1
        pendingLookups.delete(videoId)
      }
    })()
    pendingLookups.set(videoId, lookup)
  }
  return lookup
}

/**
 * Saves the original title of the title a translating feed shows. The time is
 * when the feed first showed it.
 * @param {object} doc the video's feed titles
 * @param {string} feedTitle
 * @param {string | null} title null when YouTube has no original title for the video
 * @param {number} observedAt
 */
function resolveFeedTitle(doc, feedTitle, title, observedAt) {
  // Titles saved before the originals were resolved are the feed's own, so
  // the latest one may be the translation of the original.
  const latest = doc.titles.at(-1)
  if (doc.feedTitle === undefined && title !== null && latest?.title === feedTitle) latest.title = title
  doc.feedTitle = feedTitle
  doc.originalTitle = title
  delete doc.pendingTitle
  if (title !== null && doc.titles.at(-1)?.title !== title) doc.titles.push({ title, observedAt })
}

/**
 * Keeps every distinct title that subscription feeds delivered for a video,
 * so a title the feed showed before the first visit, such as one variant of
 * a title A/B test, still reaches the history. Observations of a channel's
 * own videos also keep the channel, which lets removed video tracking check
 * the videos after they left the channel's latest uploads.
 *
 * Feeds other than RSS may carry YouTube's translation of a title, while the
 * history keeps the creator's original. Each title such a feed shows is
 * resolved once, either here or, when the app shows original titles, by the
 * feed card that looks it up anyway. Until then it stays out of the history.
 * @param {{ videoId: string, title: string, observedAt: number, original?: boolean, channel?: { channelId: string, channelName: string, feed: string, published: number, lengthSeconds: number } }[]} observations
 * @param {{ lookUpTitles?: boolean }} [options]
 */
export async function recordFeedVideoTitles(observations, { lookUpTitles = true } = {}) {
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
  // A lookup finds the original of the title that the feeds show now, the
  // latest one, not of an earlier title in the same batch.
  const latestFeedTitles = new Map(valid.map(({ videoId, title }) => [videoId, normalizeText(title, MAX_TITLE_LENGTH)]))

  let originalTitles = new Map()
  if (lookUpTitles) {
    // Looked up outside the queue, so slow requests do not hold up other cache work.
    const resolved = new Map((await videoMetadataCache.findAsync({ _id: { $in: ids } }))
      .map(doc => [doc._id, doc.feedTitle]))
    const lookupIds = [...new Set(valid
      .filter(({ videoId, title, original }) => {
        const feedTitle = normalizeText(title, MAX_TITLE_LENGTH)
        return original !== true && feedTitle === latestFeedTitles.get(videoId) &&
          resolved.get(feedTitlesId(videoId)) !== feedTitle
      })
      .map(({ videoId }) => videoId))]
    originalTitles = new Map(await Promise.all(lookupIds.map(async videoId => [videoId, await lookUpOriginalTitle(videoId)])))
  }

  await enqueue(async () => {
    const stored = await videoMetadataCache.findAsync({ _id: { $in: ids } })
    const documents = new Map(stored.map(doc => [doc._id, doc]))
    const changed = new Map()

    // The cache may have been cleared during the lookups.
    for (const observation of valid.filter(({ observedAt }) => observedAt > clearedAt)) {
      const id = feedTitlesId(observation.videoId)
      // feedTitle is the last title that a translating feed showed, and
      // originalTitle the one resolved for it, or null if YouTube had none.
      // pendingTitle is a title such a feed showed that is not resolved yet.
      const doc = documents.get(id) ?? { _id: id, titles: [], observedAt: 0, feedTitle: null, originalTitle: null }
      const feedTitle = normalizeText(observation.title, MAX_TITLE_LENGTH)
      const observedAt = Math.min(observation.observedAt, Date.now())
      // An older feed refresh that finished late, such as another channel's
      // feed with the same collaboration video, must not undo a newer title.
      // Unchanged titles advance this time too, so it covers every refresh.
      if (doc.observedAt > observedAt) continue

      if (observation.original === true) {
        delete doc.pendingTitle
        // A renamed original makes the saved one outdated, even if YouTube
        // still translates the new title the same.
        // Cards may still show the outdated one, which they looked up before.
        if (doc.originalTitle !== feedTitle) {
          doc.feedTitle = null
          doc.originalTitle = null
          doc.originalChangedAt = observedAt
        }
        if (doc.titles.at(-1)?.title !== feedTitle) doc.titles.push({ title: feedTitle, observedAt })
      } else if (doc.feedTitle === feedTitle) {
        delete doc.pendingTitle
        if (doc.originalTitle !== null && doc.titles.at(-1)?.title !== doc.originalTitle) {
          doc.titles.push({ title: doc.originalTitle, observedAt })
        }
      } else {
        if (doc.pendingTitle?.feedTitle !== feedTitle) doc.pendingTitle = { feedTitle, observedAt }
        const cardTitle = cardTitles.get(observation.videoId)
        const cardTitleCurrent = cardTitle?.feedTitle === feedTitle && isLookupCurrent(doc, cardTitle)
        const lookup = feedTitle === latestFeedTitles.get(observation.videoId)
          ? originalTitles.get(observation.videoId)
          : undefined
        // null when YouTube has no original title, undefined when the lookup failed
        const lookedUp = lookup && isLookupCurrent(doc, lookup) ? lookup.title : undefined
        const title = lookedUp !== undefined
          ? lookedUp
          : cardTitleCurrent ? cardTitle.title : undefined
        // Otherwise the title waits for a card, or the next refresh tries again.
        if (title !== undefined) resolveFeedTitle(doc, feedTitle, title, doc.pendingTitle.observedAt)
      }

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
 * Whether an original title was looked up after another feed last showed a
 * new original title. A lookup in the same millisecond may have started
 * before, so it counts as earlier.
 * @param {object} doc the video's feed titles
 * @param {{ lookedUpAt: number }} lookup
 */
function isLookupCurrent(doc, { lookedUpAt }) {
  return lookedUpAt > (doc.originalChangedAt ?? 0)
}

/**
 * Saves the original titles that feed cards looked up for the titles a
 * translating feed showed, if those titles are still waiting for them.
 * @param {{ videoId: string, feedTitle: string, title: string, lookedUpAt: number }[]} titles
 */
export function recordOriginalFeedTitles(titles) {
  const valid = titles.filter(({ videoId, feedTitle, title, lookedUpAt }) =>
    typeof videoId === 'string' && /^[\w-]{11}$/.test(videoId) &&
    typeof feedTitle === 'string' && typeof title === 'string' && title !== '' &&
    Number.isSafeInteger(lookedUpAt)
  )
  if (valid.length === 0) return Promise.resolve()

  for (const { videoId, feedTitle, title, lookedUpAt } of valid) {
    cardTitles.delete(videoId)
    cardTitles.set(videoId, { feedTitle: normalizeText(feedTitle, MAX_TITLE_LENGTH), title: normalizeText(title, MAX_TITLE_LENGTH), lookedUpAt })
    // Map iterates in insertion order, so the first key is the oldest one.
    if (cardTitles.size > CARD_TITLE_LIMIT) cardTitles.delete(cardTitles.keys().next().value)
  }

  return enqueue(async () => {
    const documents = new Map((await videoMetadataCache.findAsync({ _id: { $in: valid.map(({ videoId }) => feedTitlesId(videoId)) } }))
      .map(doc => [doc._id, doc]))
    const changed = new Map()

    for (const cardTitle of valid) {
      const { videoId, feedTitle, title } = cardTitle
      const doc = documents.get(feedTitlesId(videoId))
      // Cards also show videos outside the subscription feeds, and titles
      // the feeds no longer show.
      if (doc?.pendingTitle?.feedTitle !== normalizeText(feedTitle, MAX_TITLE_LENGTH)) continue
      if (!isLookupCurrent(doc, cardTitle)) continue

      resolveFeedTitle(doc, doc.pendingTitle.feedTitle, normalizeText(title, MAX_TITLE_LENGTH), doc.pendingTitle.observedAt)
      changed.set(doc._id, doc)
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
    const setting = async (id, defaultValue) => (await settings.findOneAsync({ _id: id }))?.value ?? defaultValue
    if (await setting('enableVideoMetadataCache', false) !== true) return
    // Users who only allow an Invidious-compatible backend keep the feed's own
    // titles, as the lookups would contact YouTube.
    const contactsYouTube = getApiOrder(await setting('backendPreference', 'local'), await setting('backendFallback', false), true)
      .includes('local')
    // Feed cards then look up the original titles, and report them.
    const cardsLookUpTitles = contactsYouTube && await setting('avoidTranslation', 'disabled') === 'entire_app'

    await recordFeedVideoTitles(updates
      .filter(({ field, entries }) => VIDEO_FEED_FIELDS.has(field) && Array.isArray(entries))
      .flatMap(({ channelId, field, entries, timestamp }) => {
        const observedAt = new Date(timestamp).getTime()
        // RSS feeds carry the original titles.
        return entries.map(entry => ({
          videoId: entry?.videoId,
          title: entry?.title,
          observedAt,
          original: entry?.isRSS === true || !contactsYouTube,
          // Collaborations belong to another channel, and members-only videos leave the feed with their setting.
          ...(entry?.isCollaboration !== true && entry?.isMembersOnly !== true && {
            channel: { channelId, channelName: entry.author, feed: field, published: entry.published, lengthSeconds: entry.lengthSeconds }
          })
        }))
      }), { lookUpTitles: !cardsLookUpTitles })
  } catch (error) {
    console.error('Failed to record subscription feed titles', error)
  }
}

export async function getVideoMetadataCacheSize() {
  // A linked legacy file keeps the cache beside its target. The legacy file
  // itself stays until the start after its import.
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
  cardTitles.clear()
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

  ipcMain.handle(IpcChannels.VIDEO_METADATA_CACHE_RECORD_ORIGINAL_TITLES, async (event, titles) => {
    if (!isTrustedSender(event) || !Array.isArray(titles)) return
    await recordOriginalFeedTitles(titles)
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
