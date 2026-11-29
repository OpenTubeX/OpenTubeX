import { randomUUID } from 'node:crypto'

import { IpcChannels } from '../constants'
import { settings, videoMetadataCache } from '../datastores'
import { REMOVED_VIDEO_FEEDS, REMOVED_VIDEO_STATUSES, findMissingFeedEntries } from '../removedVideos.js'
import { handleTrusted, sendToAppWindows } from './ipc'
import { enqueueVideoMetadataCacheTask as enqueue, getVideoMetadataCacheClearedAt } from './videoMetadataCache'

const TYPE = 'removed-video'
const VIDEO_ID = /^[\w-]{11}$/
const CHECK_RESULTS = new Set(['available', 'uncertain', ...REMOVED_VIDEO_STATUSES.filter(status => status !== 'unverified')])
/** How long a window has to check the videos it claimed before another one may. */
const CLAIM_LEASE_MS = 10 * 60_000
const CLAIM_LIMIT = 10
/** A removal is reported once a second check after this long agrees that the video is gone. */
const CONFIRMATION_DELAY_MS = 30 * 60_000
/** Uncertain checks retry after these delays, then the video counts as unverified. */
const RETRY_DELAYS_MS = [60 * 60_000, 3 * 60 * 60_000, 12 * 60 * 60_000]
const CLEANUP_INTERVAL_MS = 60 * 60_000
const MAX_TEXT_LENGTH = 1000

/**
 * @param {(key: string, parameters?: Record<string, string>) => string} t
 * @param {string} status
 * @param {string} channel
 */
function notificationTitle(t, status, channel) {
  switch (status) {
    case 'deleted': return t('Removed Videos.Notifications.Deleted', { channel })
    case 'private': return t('Removed Videos.Notifications.Private', { channel })
    case 'unlisted': return t('Removed Videos.Notifications.Unlisted', { channel })
    default: return t('Removed Videos.Notifications.Unavailable', { channel })
  }
}

const removedVideoId = videoId => `${TYPE}:${videoId}`
const videoIdOf = doc => doc._id.slice(TYPE.length + 1)
const text = value => typeof value === 'string' ? value.slice(0, MAX_TEXT_LENGTH) : ''

async function readSetting(id, defaultValue) {
  return (await settings.findOneAsync({ _id: id }))?.value ?? defaultValue
}

/** Tracking needs the metadata history, which keeps what the removed videos looked like. */
async function isTrackingEnabled() {
  return await readSetting('enableVideoMetadataCache', false) === true &&
    await readSetting('trackRemovedVideos', false) === true
}

let lastCleanup = 0

/** Removes the entries older than the retention period that were not kept. */
async function removeExpired(now) {
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return false
  lastCleanup = now
  const days = Number(await readSetting('removedVideoRetentionDays', 90))
  if (!Number.isFinite(days) || days <= 0) return false
  const removed = await videoMetadataCache.removeAsync({
    type: TYPE,
    status: { $ne: 'pending' },
    kept: { $ne: true },
    detectedAt: { $lt: now - days * 86_400_000 }
  }, { multi: true })
  return removed > 0
}

let checkTimer = null

/** Tells the windows to check the videos that are due, now or once the next one is. */
async function scheduleChecks() {
  clearTimeout(checkTimer)
  checkTimer = null
  const pending = await videoMetadataCache.findAsync({ type: TYPE, status: 'pending' })
  if (pending.length === 0) return
  const next = Math.min(...pending.map(doc => doc.nextCheckAt))
  const delay = next - Date.now()
  if (delay <= 0) {
    sendToAppWindows(IpcChannels.REMOVED_VIDEOS_PENDING)
    return
  }
  // Timers overflow after about 24.8 days; the next one reschedules.
  checkTimer = setTimeout(() => {
    scheduleChecks().catch(error => console.error('Failed to schedule removed video checks', error))
  }, Math.min(delay, 2 ** 31 - 1))
  checkTimer.unref?.()
}

function notifyListChanged() {
  sendToAppWindows(IpcChannels.REMOVED_VIDEOS_UPDATED)
}

/**
 * Records the videos that disappeared from the subscription feeds that were
 * replaced, so the windows check whether they were removed. Videos that
 * appear in a feed again are no longer removed. Failures only cost the
 * tracking, never the feed write.
 * @param {{ channelId: string, field: string, previous: object[] | undefined, previousTimestamp: unknown, entries: object[] }[]} replacements
 */
export async function observeSubscriptionFeedReplacements(replacements) {
  try {
    const feeds = replacements.filter(({ field, entries }) => REMOVED_VIDEO_FEEDS.has(field) && Array.isArray(entries))
    if (feeds.length === 0 || !await isTrackingEnabled()) return
    const observedAt = Date.now()

    const listed = new Set(feeds.flatMap(({ entries }) => entries.map(entry => entry?.videoId).filter(id => typeof id === 'string')))
    /** @type {Map<string, object>} */
    const candidates = new Map()
    for (const { channelId, field, previous, previousTimestamp, entries } of feeds) {
      for (const entry of findMissingFeedEntries(previous, entries)) {
        // A video can move to another feed of the channel, such as a stream that ended.
        if (listed.has(entry.videoId) || candidates.has(entry.videoId)) continue
        const lastSeenAt = new Date(previousTimestamp).getTime()
        candidates.set(entry.videoId, {
          _id: removedVideoId(entry.videoId),
          type: TYPE,
          channelId,
          channelName: text(entry.author),
          feed: field,
          title: text(entry.title),
          published: Number(entry.published) || 0,
          lengthSeconds: Number(entry.lengthSeconds) || 0,
          lastSeenAt: Number.isFinite(lastSeenAt) ? lastSeenAt : observedAt,
          detectedAt: observedAt,
          status: 'pending',
          attempts: 0,
          nextCheckAt: observedAt
        })
      }
    }

    const { added, reappeared, expired } = await enqueue(async () => {
      if (observedAt < getVideoMetadataCacheClearedAt()) return { added: 0, reappeared: 0, expired: false }
      const ids = [...new Set([...listed, ...candidates.keys()])].map(removedVideoId)
      const existing = await videoMetadataCache.findAsync({ _id: { $in: ids } })
      const known = new Set(existing.map(videoIdOf))
      const back = existing.filter(doc => listed.has(videoIdOf(doc)))
      if (back.length > 0) await videoMetadataCache.removeAsync({ _id: { $in: back.map(doc => doc._id) } }, { multi: true })
      const added = [...candidates.values()].filter(doc => !known.has(videoIdOf(doc)))
      for (const doc of added) await videoMetadataCache.insertAsync(doc)
      return { added: added.length, reappeared: back.filter(doc => doc.status !== 'pending').length, expired: await removeExpired(observedAt) }
    })
    if (reappeared > 0 || expired) notifyListChanged()
    if (added > 0) await scheduleChecks()
  } catch (error) {
    console.error('Failed to track removed subscription videos', error)
  }
}

/**
 * The videos due for a check, which the calling window checks within the
 * lease and reports with the claim. A due confirmation is half an hour after
 * the first check, so only reports for live claims may confirm a removal.
 * @returns {Promise<{ claim: string, videoIds: string[] }>}
 */
function claim() {
  return enqueue(async () => {
    const claimId = randomUUID()
    if (!await isTrackingEnabled()) return { claim: claimId, videoIds: [] }
    const now = Date.now()
    const due = (await videoMetadataCache.findAsync({ type: TYPE, status: 'pending' }))
      .filter(doc => doc.nextCheckAt <= now)
      .sort((left, right) => left.nextCheckAt - right.nextCheckAt)
      .slice(0, CLAIM_LIMIT)
    for (const doc of due) {
      await videoMetadataCache.updateAsync({ _id: doc._id }, { $set: { nextCheckAt: now + CLAIM_LEASE_MS, claim: claimId } })
    }
    return { claim: claimId, videoIds: due.map(videoIdOf) }
  })
}

/**
 * Applies the results of a window's checks. A video that is available again
 * is dropped; a removal is confirmed by a matching check half an hour later,
 * and uncertain checks retry until the video counts as unverified.
 * Reports for claims that ended or were reported already are ignored.
 * @param {unknown} claimId
 * @param {unknown} results
 * @returns {Promise<object[]>} the removals to announce
 */
function applyResults(claimId, results) {
  const valid = Array.isArray(results)
    ? results.filter(result => VIDEO_ID.test(result?.videoId) && CHECK_RESULTS.has(result.status))
    : []
  return enqueue(async () => {
    const now = Date.now()
    const docs = new Map((await videoMetadataCache.findAsync({ _id: { $in: valid.map(({ videoId }) => removedVideoId(videoId)) } }))
      .filter(doc => doc.status === 'pending' && typeof claimId === 'string' && doc.claim === claimId && doc.nextCheckAt > now)
      .map(doc => [videoIdOf(doc), doc]))
    const confirmed = []
    let listChanged = false
    for (const { videoId, status } of valid) {
      const doc = docs.get(videoId)
      if (!doc) continue
      docs.delete(videoId)
      if (status === 'available') {
        await videoMetadataCache.removeAsync({ _id: doc._id }, {})
        continue
      }
      let update
      if (status === 'uncertain') {
        const attempts = doc.attempts + 1
        update = attempts > RETRY_DELAYS_MS.length
          ? { status: 'unverified', checkedAt: now, attempts }
          : { attempts, nextCheckAt: now + RETRY_DELAYS_MS[attempts - 1] }
      } else if (doc.firstResult === status) {
        update = { status, checkedAt: now }
        confirmed.push({ ...doc, status })
      } else {
        // The first result, or one the confirmation contradicted, waits for a matching check
        update = { firstResult: status, nextCheckAt: now + CONFIRMATION_DELAY_MS }
      }
      if (update.status) listChanged = true
      await videoMetadataCache.updateAsync({ _id: doc._id }, { $set: { ...update, claim: null } })
    }
    if (listChanged) notifyListChanged()
    return confirmed
  })
}

/**
 * The checked videos, newest first, with when the feeds first showed them and
 * whether the metadata history has more about them.
 */
function list() {
  return enqueue(async () => {
    if (await removeExpired(Date.now())) notifyListChanged()
    const docs = (await videoMetadataCache.findAsync({ type: TYPE }))
      .filter(doc => doc.status !== 'pending')
      .sort((left, right) => right.detectedAt - left.detectedAt)
    if (docs.length === 0) return []
    const videoIds = docs.map(videoIdOf)
    const feedTitles = new Map((await videoMetadataCache.findAsync({ _id: { $in: videoIds.map(id => `feed-titles:${id}`) } }))
      .map(doc => [doc._id.slice('feed-titles:'.length), doc.titles]))
    const revisions = (await videoMetadataCache.findAsync({ videoId: { $in: videoIds }, cachedAt: { $exists: true } }))
      .sort((left, right) => left.cachedAt - right.cachedAt)
    const visited = new Map()
    for (const revision of revisions) {
      const known = visited.get(revision.videoId)
      visited.set(revision.videoId, {
        count: (known?.count ?? 0) + 1,
        thumbnail: revision.hasThumbnailChange && revision.thumbnail ? revision.thumbnail : known?.thumbnail ?? null
      })
    }
    return docs.map(doc => {
      const videoId = videoIdOf(doc)
      const titles = feedTitles.get(videoId) ?? []
      const metadata = visited.get(videoId)
      return {
        videoId,
        channelId: doc.channelId,
        channelName: doc.channelName,
        feed: doc.feed,
        title: doc.title,
        published: doc.published,
        lengthSeconds: doc.lengthSeconds,
        firstSeenAt: titles[0]?.observedAt ?? null,
        lastSeenAt: doc.lastSeenAt,
        detectedAt: doc.detectedAt,
        checkedAt: doc.checkedAt,
        status: doc.status,
        kept: doc.kept === true,
        // The last thumbnail the metadata history saved, as the video's own may be gone.
        thumbnail: metadata?.thumbnail ?? null,
        // A saved revision has more than the title, while a single feed title is the one shown
        hasHistory: (metadata?.count ?? 0) > 0 || titles.length > 1
      }
    })
  })
}

/** What the metadata history kept of a video, including its latest version. */
function getHistory(videoId) {
  if (!VIDEO_ID.test(videoId)) return Promise.resolve(null)
  return enqueue(async () => {
    const revisions = await videoMetadataCache
      .findAsync({ videoId, cachedAt: { $exists: true } })
      .sort({ cachedAt: 1 })
    const feedTitles = (await videoMetadataCache.findOneAsync({ _id: `feed-titles:${videoId}` }))?.titles ?? []
    return { revisions, feedTitles }
  })
}

/**
 * @param {{
 *   show: (notification: { title: string, body: string, url: string, target: import('../notificationHistory.js').NotificationHistoryTarget }) => unknown,
 *   getTranslator: () => Promise<(key: string, parameters?: Record<string, string>) => string>,
 *   getAppUrl: (path: string, query: Record<string, string>) => string
 * }} options
 */
export function setupRemovedVideosIpc({ show, getTranslator, getAppUrl }) {
  handleTrusted(IpcChannels.REMOVED_VIDEOS_CLAIM, async () => {
    const claimed = await claim()
    // Retries the claimed videos once their lease ends, in case the window closes before it reports them.
    if (claimed.videoIds.length > 0) await scheduleChecks()
    return claimed
  }, null)

  handleTrusted(IpcChannels.REMOVED_VIDEOS_REPORT, async (_event, claimId, results) => {
    const confirmed = await applyResults(claimId, results)
    await scheduleChecks()
    if (confirmed.length === 0 || await readSetting('removedVideoNotifications', true) !== true) return
    const t = await getTranslator()
    for (const video of confirmed) {
      const target = { kind: 'video-removed', path: '/removed-videos', query: { video: videoIdOf(video) } }
      await show({
        title: notificationTitle(t, video.status, video.channelName || video.channelId),
        body: video.title,
        url: getAppUrl(target.path, target.query),
        target
      })
    }
  })

  handleTrusted(IpcChannels.REMOVED_VIDEOS_LIST, () => list(), [])

  handleTrusted(IpcChannels.REMOVED_VIDEOS_GET_HISTORY, (_event, videoId) => getHistory(videoId), null)

  handleTrusted(IpcChannels.REMOVED_VIDEOS_SET_KEPT, async (_event, videoId, kept) => {
    if (!VIDEO_ID.test(videoId) || typeof kept !== 'boolean') return
    await enqueue(() => videoMetadataCache.updateAsync({ _id: removedVideoId(videoId), status: { $ne: 'pending' } }, { $set: { kept } }))
    notifyListChanged()
  })

  handleTrusted(IpcChannels.REMOVED_VIDEOS_DISMISS, async (_event, videoIds) => {
    if (!Array.isArray(videoIds) || !videoIds.every(videoId => VIDEO_ID.test(videoId))) return
    await enqueue(() => videoMetadataCache.removeAsync({ _id: { $in: videoIds.map(removedVideoId) } }, { multi: true }))
    notifyListChanged()
  })

  // Checks that were due while the app was closed run once a window asks.
  scheduleChecks().catch(error => console.error('Failed to schedule removed video checks', error))
}
