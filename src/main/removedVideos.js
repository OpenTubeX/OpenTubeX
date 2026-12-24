import { randomUUID } from 'node:crypto'

import { IpcChannels, MAIN_PROFILE_ID } from '../constants'
import { profiles, subscriptionCache, videoMetadataCache } from '../datastores'
import { REMOVED_VIDEO_FEEDS, REMOVED_VIDEO_STATUSES, findMissingFeedEntries, isMeaningfulViewCountDrop, isViewCount } from '../removedVideos.js'
import { normalizeSubscriptionChannelSettings } from '../renderer/helpers/subscription-channels.js'
import { handleTrusted, sendToAppWindows } from './ipc'
import { readSetting } from './settings'
import { createIdQuery } from '../datastores/idQuery.js'
import { FEED_TITLES_TYPE, enqueueVideoMetadataCacheTask as enqueue, getVideoMetadataCacheClearedAt } from './videoMetadataCache'
import { isVideoId } from '../sharedUtils.js'

const TYPE = 'removed-video'
/** The last total view count of a tracked channel, and whether a window should check it. */
const CHANNEL_TYPE = 'removed-video-channel'
/** When the last scheduled scan ran. */
const SCAN_ID = 'removed-video-scan'
const CHECK_RESULTS = new Set(['available', 'uncertain', ...REMOVED_VIDEO_STATUSES.filter(status => status !== 'unverified')])
/**
 * How long a window has to make the check it claimed before another one may.
 * A channel's takes up to three requests of 20 seconds; this stays below the
 * confirmation delay.
 */
const CLAIM_LEASE_MS = 5 * 60_000
/** How often the main process looks whether a scheduled scan is due. */
const SCAN_TICK_MS = 15 * 60_000
/** The older videos a scheduled scan queues, those checked longest ago first. */
const SCAN_VIDEO_LIMIT = 30
/** The channels whose total view count a scheduled scan checks, those checked longest ago first. */
const SCAN_CHANNEL_LIMIT = 10
/** The known videos a channel's view count drop queues. */
const VIEW_DROP_VIDEO_LIMIT = 100
/** Queued checks come due this far apart, so a scan does not send its requests at once. */
const CHECK_SPACING_MS = 30_000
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
const channelDocId = channelId => `${CHANNEL_TYPE}:${channelId}`
const feedTitlesVideoId = doc => doc._id.slice(FEED_TITLES_TYPE.length + 1)
const feedTitlesDocId = videoId => `${FEED_TITLES_TYPE}:${videoId}`

/**
 * Keeps scheduled scans from listing videos again that the user dismissed or
 * that expired from the list, until a feed lists them again.
 * @param {string[]} videoIds
 */
function markRemovalHandled(videoIds) {
  if (videoIds.length === 0) return Promise.resolve()
  return videoMetadataCache.updateAsync(createIdQuery('_id', videoIds.map(feedTitlesDocId)), { $set: { removalHandled: true } }, { multi: true })
}
const text = value => typeof value === 'string' ? value.slice(0, MAX_TEXT_LENGTH) : ''

/**
 * @param {{ videoId: string, channelId: string, channelName: unknown, feed: string, title: unknown, published: unknown, lengthSeconds: unknown, lastSeenAt: number }} video
 * @param {number} detectedAt
 * @param {number} nextCheckAt
 */
function pendingRecord({ videoId, channelId, channelName, feed, title, published, lengthSeconds, lastSeenAt }, detectedAt, nextCheckAt) {
  return {
    _id: removedVideoId(videoId),
    type: TYPE,
    channelId,
    channelName: text(channelName),
    feed,
    title: text(title),
    published: Number(published) || 0,
    lengthSeconds: Number(lengthSeconds) || 0,
    lastSeenAt,
    detectedAt,
    status: 'pending',
    attempts: 0,
    nextCheckAt
  }
}

/** Tracking needs the metadata history, which keeps what the removed videos looked like. */
async function isTrackingEnabled() {
  return await readSetting('enableVideoMetadataCache') === true &&
    await readSetting('trackRemovedVideos') === true
}

/**
 * The subscribed channels that tracking is not turned off for. A channel that
 * several profiles with their own subscriptions follow is tracked when one of
 * them tracks it.
 * @returns {Promise<Set<string>>}
 */
async function getTrackedChannelIds() {
  const tracked = new Set()
  for (const profile of await profiles.findAsync({})) {
    if (profile._id !== MAIN_PROFILE_ID && profile.separate !== true) continue
    for (const channel of Array.isArray(profile.subscriptions) ? profile.subscriptions : []) {
      if (typeof channel?.id === 'string' && normalizeSubscriptionChannelSettings(channel).trackRemovedVideos) {
        tracked.add(channel.id)
      }
    }
  }
  return tracked
}

/**
 * The videos that the stored feeds of the channels list, which are available.
 * Older uploads that the feeds only kept are left out, as the latest refresh
 * did not list them, see `keepOlderSubscriptionUploads`.
 * @param {Iterable<string>} channelIds
 */
async function getListedVideoIds(channelIds) {
  const docs = await subscriptionCache.findAsync(createIdQuery('_id', [...channelIds]))
  return new Set(docs.flatMap(doc => [...REMOVED_VIDEO_FEEDS].flatMap(field => (
    Array.isArray(doc[field])
      ? doc[field].filter(entry => entry?.lastListedAt === undefined).map(entry => entry?.videoId).filter(id => typeof id === 'string')
      : []
  ))))
}

/**
 * The latest title of a video in the feeds: the saved original or, while it
 * is not resolved, the title the feed showed.
 * @param {{ titles?: { title: string }[], pendingTitle?: { feedTitle: string }, feedTitle?: string | null }} doc
 * @returns {string | undefined}
 */
function latestFeedTitle(doc) {
  return doc.titles?.at(-1)?.title || doc.pendingTitle?.feedTitle || doc.feedTitle || undefined
}

/**
 * Queues checks of videos of the channels that subscription feeds listed
 * before but no longer do, those checked longest ago first, one every
 * `CHECK_SPACING_MS`. Runs in the metadata history's queue.
 * @param {Set<string>} channelIds
 * @param {number} limit
 * @param {number} now
 * @returns {Promise<number>} how many were queued
 */
async function queueKnownVideos(channelIds, limit, now) {
  if (channelIds.size === 0 || now < getVideoMetadataCacheClearedAt()) return 0
  const listed = await getListedVideoIds(channelIds)
  const known = (await videoMetadataCache.findAsync({ type: FEED_TITLES_TYPE }))
    .filter(doc => channelIds.has(doc.channelId) && latestFeedTitle(doc) && doc.removalHandled !== true &&
      !listed.has(feedTitlesVideoId(doc)))
  if (known.length === 0) return 0
  // Videos that are pending already, or on the Removed Videos page, need no other check.
  const recorded = new Set((await videoMetadataCache.findAsync(createIdQuery('_id', known.map(doc => removedVideoId(feedTitlesVideoId(doc))))))
    .map(videoIdOf))
  const due = known
    .filter(doc => !recorded.has(feedTitlesVideoId(doc)))
    // Never checked first, then the ones that left the feeds most recently
    .sort((left, right) => (left.scannedAt ?? 0) - (right.scannedAt ?? 0) || right.observedAt - left.observedAt)
    .slice(0, limit)
  for (const [index, doc] of due.entries()) {
    const videoId = feedTitlesVideoId(doc)
    await videoMetadataCache.insertAsync(pendingRecord({
      videoId,
      channelId: doc.channelId,
      channelName: doc.channelName,
      feed: doc.feed,
      title: latestFeedTitle(doc),
      published: doc.published,
      lengthSeconds: doc.lengthSeconds,
      lastSeenAt: doc.observedAt
    }, now, now + index * CHECK_SPACING_MS))
    await videoMetadataCache.updateAsync({ _id: doc._id }, { $set: { scannedAt: now } })
  }
  return due.length
}

/**
 * Asks the windows for the total view counts of the tracked channels that
 * were checked longest ago, one every `CHECK_SPACING_MS`. Runs in the
 * metadata history's queue.
 * @param {Set<string>} tracked
 * @param {number} start when the first check is due
 */
async function queueChannelChecks(tracked, start) {
  const docs = new Map((await videoMetadataCache.findAsync({ type: CHANNEL_TYPE })).map(doc => [doc.channelId, doc]))
  const due = [...tracked]
    .filter(channelId => !Number.isFinite(docs.get(channelId)?.nextCheckAt))
    .sort((left, right) => (docs.get(left)?.viewsCheckedAt ?? 0) - (docs.get(right)?.viewsCheckedAt ?? 0))
    .slice(0, SCAN_CHANNEL_LIMIT)
  for (const [index, channelId] of due.entries()) {
    await videoMetadataCache.updateAsync(
      { _id: channelDocId(channelId) },
      { $set: { type: CHANNEL_TYPE, channelId, nextCheckAt: start + index * CHECK_SPACING_MS, claim: null } },
      { upsert: true }
    )
  }
  return due.length
}

/**
 * Checks a batch of the videos that left the latest uploads of tracked
 * channels, and the view counts of some of the channels, once the check
 * interval passed since the last scan.
 */
async function scanIfDue() {
  if (!await isTrackingEnabled()) return
  const hours = Number(await readSetting('removedVideoCheckIntervalHours'))
  if (!Number.isFinite(hours) || hours <= 0) return
  const queued = await enqueue(async () => {
    const now = Date.now()
    const lastScan = (await videoMetadataCache.findOneAsync({ _id: SCAN_ID }))?.scannedAt ?? 0
    // A scan from the future, after the clock was set back, does not hold off the next one.
    if ((lastScan <= now && now - lastScan < hours * 3_600_000) || now < getVideoMetadataCacheClearedAt()) return 0
    await videoMetadataCache.updateAsync({ _id: SCAN_ID }, { $set: { scannedAt: now } }, { upsert: true })
    const tracked = await getTrackedChannelIds()
    const videos = await queueKnownVideos(tracked, SCAN_VIDEO_LIMIT, now)
    // The channel checks follow the video checks, with the same spacing.
    return videos + await queueChannelChecks(tracked, now + videos * CHECK_SPACING_MS)
  })
  if (queued > 0) await scheduleChecks()
}

let lastCleanup = 0

/** Removes the entries older than the retention period that were not kept. */
async function removeExpired(now) {
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return false
  lastCleanup = now
  const days = Number(await readSetting('removedVideoRetentionDays'))
  if (!Number.isFinite(days) || days <= 0) return false
  const query = {
    type: TYPE,
    status: { $ne: 'pending' },
    kept: { $ne: true },
    detectedAt: { $lt: now - days * 86_400_000 }
  }
  const expired = await videoMetadataCache.findAsync(query)
  if (expired.length === 0) return false
  await markRemovalHandled(expired.map(videoIdOf))
  await videoMetadataCache.removeAsync(query, { multi: true })
  return true
}

let checkTimer = null

/** Tells the windows to check the videos and channels that are due, now or once the next one is. */
async function scheduleChecks() {
  clearTimeout(checkTimer)
  checkTimer = null
  const pending = [
    ...await videoMetadataCache.findAsync({ type: TYPE, status: 'pending' }),
    ...(await videoMetadataCache.findAsync({ type: CHANNEL_TYPE })).filter(doc => Number.isFinite(doc.nextCheckAt))
  ]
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
    const tracked = await getTrackedChannelIds()

    // A write of the whole cached feed, such as a collaboration check, also has
    // the older uploads that the feed only kept, which it didn't see listed.
    const listed = new Set(feeds.flatMap(({ entries }) => entries
      .filter(entry => entry?.lastListedAt === undefined).map(entry => entry?.videoId).filter(id => typeof id === 'string')))
    /** @type {Map<string, object>} */
    const candidates = new Map()
    for (const { channelId, field, previous, previousTimestamp, entries } of feeds) {
      if (!tracked.has(channelId)) continue
      for (const entry of findMissingFeedEntries(previous, entries)) {
        // A video can move to another feed of the channel, such as a stream that ended.
        if (listed.has(entry.videoId) || candidates.has(entry.videoId)) continue
        // An upload the previous write only kept was last listed before it.
        const lastSeenAt = typeof entry.lastListedAt === 'number' ? entry.lastListedAt : new Date(previousTimestamp).getTime()
        candidates.set(entry.videoId, pendingRecord({
          videoId: entry.videoId,
          channelId,
          channelName: entry.author,
          feed: field,
          title: entry.title,
          published: entry.published,
          lengthSeconds: entry.lengthSeconds,
          lastSeenAt: Number.isFinite(lastSeenAt) ? lastSeenAt : observedAt
        }, observedAt, observedAt))
      }
    }

    const { added, reappeared, expired } = await enqueue(async () => {
      if (observedAt < getVideoMetadataCacheClearedAt()) return { added: 0, reappeared: 0, expired: false }
      const ids = [...new Set([...listed, ...candidates.keys()])].map(removedVideoId)
      const existing = await videoMetadataCache.findAsync(createIdQuery('_id', ids))
      const known = new Set(existing.map(videoIdOf))
      const back = existing.filter(doc => listed.has(videoIdOf(doc)))
      // Videos that are listed again can be removed again.
      await videoMetadataCache.updateAsync({ ...createIdQuery('_id', [...listed].map(feedTitlesDocId)), removalHandled: true },
        { $unset: { removalHandled: true } }, { multi: true })
      if (back.length > 0) await videoMetadataCache.removeAsync(createIdQuery('_id', back.map(doc => doc._id)), { multi: true })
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

/** When the last check was claimed, or -Infinity */
let lastClaimAt = -Infinity

/**
 * The video or channel due for a check first, which the calling window checks
 * within the lease and reports with the claim. Overdue checks, such as after
 * the app was closed, then come due one every `CHECK_SPACING_MS` again. A due confirmation is half an
 * hour after the first check, so only reports for live claims may confirm a
 * removal. Checks of channels that are no longer tracked are dropped.
 * @returns {Promise<{ claim: string, videoIds: string[], channelIds: string[] }>}
 */
function claim() {
  return enqueue(async () => {
    const claimId = randomUUID()
    if (!await isTrackingEnabled()) return { claim: claimId, videoIds: [], channelIds: [] }
    const now = Date.now()
    const tracked = await getTrackedChannelIds()
    const pending = await videoMetadataCache.findAsync({ type: TYPE, status: 'pending' })
    const channels = await videoMetadataCache.findAsync({ type: CHANNEL_TYPE })
    const untracked = [...pending, ...channels].filter(doc => !tracked.has(doc.channelId)).map(doc => doc._id)
    if (untracked.length > 0) await videoMetadataCache.removeAsync(createIdQuery('_id', untracked), { multi: true })
    // Checks that another window holds wait for its report or the end of its lease.
    const queue = [...pending, ...channels]
      .filter(doc => tracked.has(doc.channelId) && Number.isFinite(doc.nextCheckAt) && !(doc.claim && doc.nextCheckAt > now))
      .sort((left, right) => left.nextCheckAt - right.nextCheckAt)
    // The first check starts `CHECK_SPACING_MS` after the one before it, also when it was
    // queued after that one started, such as by a view count drop.
    const floor = lastClaimAt <= now ? lastClaimAt + CHECK_SPACING_MS : -Infinity
    let dueAt = queue.length > 0 ? Math.max(queue[0].nextCheckAt, floor) : Infinity
    const next = dueAt <= now ? queue[0] : undefined
    if (next) dueAt = now
    // The checks after it keep their order and come due at least `CHECK_SPACING_MS` apart,
    // and reports for leases that ended no longer count.
    for (const [index, doc] of queue.entries()) {
      if (doc === next) continue
      if (index > 0) dueAt = Math.max(doc.nextCheckAt, dueAt + CHECK_SPACING_MS)
      if (dueAt !== doc.nextCheckAt || doc.claim) {
        await videoMetadataCache.updateAsync({ _id: doc._id }, { $set: { nextCheckAt: dueAt, claim: null } })
      }
    }
    if (next) {
      await videoMetadataCache.updateAsync({ _id: next._id }, { $set: { nextCheckAt: now + CLAIM_LEASE_MS, claim: claimId } })
      // After the writes, which can take a while, so the spacing counts from the hand-off
      lastClaimAt = Date.now()
    }
    return {
      claim: claimId,
      videoIds: next?.type === TYPE ? [videoIdOf(next)] : [],
      channelIds: next?.type === CHANNEL_TYPE ? [next.channelId] : []
    }
  })
}

/**
 * Saves the channel view counts a window reported for its claim. A count that
 * dropped meaningfully queues checks of the channel's known videos; a failed
 * check waits for the next scan.
 * @param {string} claimId
 * @param {unknown} results
 * @param {number} now
 * @returns {Promise<number>} how many videos were queued
 */
async function applyChannelResults(claimId, results, now) {
  const valid = Array.isArray(results)
    ? results.filter(result => typeof result?.channelId === 'string' && (result.viewCount === null || isViewCount(result.viewCount)))
    : []
  if (valid.length === 0) return 0
  const docs = new Map((await videoMetadataCache.findAsync({ _id: { $in: valid.map(({ channelId }) => channelDocId(channelId)) } }))
    .filter(doc => doc.claim === claimId && doc.nextCheckAt > now)
    .map(doc => [doc.channelId, doc]))
  const dropped = new Set()
  for (const { channelId, viewCount } of valid) {
    const doc = docs.get(channelId)
    if (!doc) continue
    docs.delete(channelId)
    if (viewCount === null) {
      // Failed channels take their turn in the rotation, so they cannot hold up the others.
      await videoMetadataCache.updateAsync({ _id: doc._id }, { $set: { viewsCheckedAt: now, nextCheckAt: null, claim: null } })
      continue
    }
    if (isMeaningfulViewCountDrop(doc.viewCount, viewCount)) dropped.add(channelId)
    await videoMetadataCache.updateAsync({ _id: doc._id }, { $set: { viewCount, viewsCheckedAt: now, nextCheckAt: null, claim: null } })
  }
  return await queueKnownVideos(dropped, VIEW_DROP_VIDEO_LIMIT, now)
}

/**
 * Applies the results of a window's checks. A video that is available again
 * is dropped; a removal is confirmed by a matching check half an hour later,
 * and uncertain checks retry until the video counts as unverified.
 * Reports for claims that ended or were reported already are ignored.
 * @param {unknown} claimId
 * @param {unknown} results
 * @param {unknown} channelResults
 * @returns {Promise<object[]>} the removals to announce
 */
function applyResults(claimId, results, channelResults) {
  const valid = Array.isArray(results)
    ? results.filter(result => isVideoId(result?.videoId) && CHECK_RESULTS.has(result.status))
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
    if (typeof claimId === 'string') await applyChannelResults(claimId, channelResults, now)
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
    const feedTitles = new Map((await videoMetadataCache.findAsync(createIdQuery('_id', videoIds.map(id => `feed-titles:${id}`))))
      .map(doc => [doc._id.slice('feed-titles:'.length), doc.titles]))
    const revisions = (await videoMetadataCache.findAsync({ ...createIdQuery('videoId', videoIds), cachedAt: { $exists: true } }))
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
  if (!isVideoId(videoId)) return Promise.resolve(null)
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
    // Retries the claimed check once its lease ends, in case the window closes before it reports it, and
    // keeps the timer for the next check after a claim that only dropped the checks of untracked channels.
    await scheduleChecks()
    return claimed
  }, null)

  handleTrusted(IpcChannels.REMOVED_VIDEOS_REPORT, async (_event, claimId, results, channelResults) => {
    const confirmed = await applyResults(claimId, results, channelResults)
    await scheduleChecks()
    if (confirmed.length === 0 || await readSetting('removedVideoNotifications') !== true) return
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
    if (!isVideoId(videoId) || typeof kept !== 'boolean') return
    await enqueue(() => videoMetadataCache.updateAsync({ _id: removedVideoId(videoId), status: { $ne: 'pending' } }, { $set: { kept } }))
    notifyListChanged()
  })

  handleTrusted(IpcChannels.REMOVED_VIDEOS_DISMISS, async (_event, videoIds) => {
    if (!Array.isArray(videoIds) || !videoIds.every(isVideoId)) return
    await enqueue(async () => {
      await markRemovalHandled(videoIds)
      await videoMetadataCache.removeAsync(createIdQuery('_id', videoIds.map(removedVideoId)), { multi: true })
    })
    notifyListChanged()
  })

  // Checks that were due while the app was closed run once a window asks.
  scheduleChecks().catch(error => console.error('Failed to schedule removed video checks', error))

  const scan = () => scanIfDue().catch(error => console.error('Failed to scan for removed videos', error))
  scan()
  setInterval(scan, SCAN_TICK_MS).unref?.()
}
