import {
  DBProfileHandlers,
  DBSubscriptionCacheHandlers,
  withDataScope,
} from '../../../datastores/handlers/index'
import { MAIN_PROFILE_ID } from '../../../constants'
import { reactive, toRaw } from 'vue'
import { ensureSubscriptionFeedEntryState, ensureUpcomingSubscriptionFeedPublished, getUpcomingPremiereTimestamp, keepCachedSubscriptionCollaborations } from '../../helpers/subscription-entries'
import { applySubscriptionSeenVideosToCache, applySubscriptionSeenPostsToCache } from '../../helpers/subscription-seen-videos'
import { feedEntryInScope, keepOlderSubscriptionUploads, keepStoredSubscriptionCollaborations, preserveSubscriptionSeenEntries, seenFeedEntryMark, toCachedFeedEntry } from '../../../subscriptionFeedState'
import { getSubscriptionsForFeed } from '../../helpers/subscription-channels'
import { updateVideoListAfterProcessing } from '../../helpers/subscriptionFilters'
import { forgetAndroidSubscriptionRefreshFingerprints } from '../../helpers/androidSubscriptionRefresh'
import { markFeedNotificationsRead } from '../../helpers/notificationHistory'
import { mergeSubscriptionCollaborations } from '../../helpers/subscriptionCollaborationChecks'
import { saveIndexedFeedEntries } from '../../helpers/channelIndex'
import { afterPageGestures, isPageGestureActive } from '../../helpers/pageGestures'
import { isSeenMarksState } from '../../../seenMarks'

/**
 * Electron datastore payloads are converted to plain JSON before crossing IPC,
 * which serializes dates as ISO strings.
 * @param {Date | number | string} timestamp
 * @returns {Date}
 */
function toDate(timestamp) {
  return timestamp instanceof Date ? timestamp : new Date(timestamp)
}

const VIDEO_CACHE_TABS = [['videoCache', 'videos'], ['shortsCache', 'shorts'], ['liveCache', 'live']]
// Mutations that replace or clear multiple channels at once
const VIDEO_LIST_RESET_MUTATIONS = new Set([
  'clearCaches', 'clearCachesForManyChannels', 'setCaches',
])
// Single-channel mutations that can update `videoChannelsIndex` incrementally
const VIDEO_LIST_CHANNEL_MUTATIONS = new Map([
  ['updateVideoCacheByChannel', 0],
  ['updateShortsCacheByChannel', 1],
  ['updateLiveCacheByChannel', 2],
])
/**
 * Per-tab maps from videoId -> channelId (or string[] when a video appears in
 * multiple channels, e.g. collaborations). Storing the channelId string
 * directly avoids allocating 67k+ wrapper objects/arrays on large libraries.
 * Built lazily only after repeated lookups on the same caches, since a single
 * raw scan is orders of magnitude faster than constructing a 30k+ entry Map
 * on first Watch page open.
 * @type {{ caches: object[], byTab: Map<string, string | string[]>[] } | null}
 */
let videoChannelsIndex = null
const VIDEO_CHANNELS_INDEX_THRESHOLD = 8
/** @type {object[] | null} */
let videoChannelsScanCaches = null
let videoChannelsScanCount = 0

function removeChannelFromIndexMap(map, channelId, videos) {
  if (!videos) return
  for (let i = 0; i < videos.length; i++) {
    const id = videos[i].videoId
    const existing = map.get(id)
    if (existing === undefined) continue
    if (typeof existing === 'string') {
      if (existing === channelId) map.delete(id)
    } else {
      const idx = existing.indexOf(channelId)
      if (idx !== -1) {
        existing.splice(idx, 1)
        if (existing.length === 0) map.delete(id)
        else if (existing.length === 1) map.set(id, existing[0])
      }
    }
  }
}

function addChannelToIndexMap(map, channelId, videos) {
  if (!videos) return
  for (let i = 0; i < videos.length; i++) {
    const id = videos[i].videoId
    const existing = map.get(id)
    if (existing === undefined) {
      map.set(id, channelId)
    } else if (typeof existing === 'string') {
      if (existing !== channelId) map.set(id, [existing, channelId])
    } else if (!existing.includes(channelId)) {
      existing.push(channelId)
    }
  }
}

/**
 * @param {typeof state} state
 * @param {string} videoId
 */
function findVideoChannels(state, videoId) {
  const caches = VIDEO_CACHE_TABS.map(([cacheKey]) => toRaw(state[cacheKey]))
  const indexValid = videoChannelsIndex !== null &&
    !videoChannelsIndex.caches.some((cache, index) => cache !== caches[index])

  if (!indexValid) {
    videoChannelsIndex = null
    if (!videoChannelsScanCaches || videoChannelsScanCaches.some((cache, index) => cache !== caches[index])) {
      videoChannelsScanCaches = caches
      videoChannelsScanCount = 0
    }
    videoChannelsScanCount++
    if (videoChannelsScanCount < VIDEO_CHANNELS_INDEX_THRESHOLD) {
      const result = []
      for (let index = 0; index < VIDEO_CACHE_TABS.length; index++) {
        const [cacheKey, tab] = VIDEO_CACHE_TABS[index]
        const cache = caches[index]
        for (const channelId in cache) {
          const videos = toRaw(cache[channelId]?.videos)
          if (!videos) continue
          for (let i = 0; i < videos.length; i++) {
            if (videos[i].videoId === videoId) {
              result.push({ cacheKey, tab, channelId })
              break
            }
          }
        }
      }
      return result
    }

    const byTab = VIDEO_CACHE_TABS.map((_, index) => {
      const map = new Map()
      const cache = caches[index]
      for (const channelId in cache) {
        const videos = toRaw(cache[channelId]?.videos)
        if (!videos) continue
        for (let i = 0; i < videos.length; i++) {
          const id = videos[i].videoId
          const existing = map.get(id)
          if (existing === undefined) {
            map.set(id, channelId)
          } else if (typeof existing === 'string') {
            if (existing !== channelId) map.set(id, [existing, channelId])
          } else if (!existing.includes(channelId)) {
            existing.push(channelId)
          }
        }
      }
      return map
    })
    videoChannelsIndex = { caches, byTab }
  }
  const result = []
  for (let index = 0; index < VIDEO_CACHE_TABS.length; index++) {
    const found = videoChannelsIndex.byTab[index].get(videoId)
    if (found === undefined) continue
    const [cacheKey, tab] = VIDEO_CACHE_TABS[index]
    if (typeof found === 'string') {
      result.push({ cacheKey, tab, channelId: found })
    } else {
      for (let i = 0; i < found.length; i++) {
        result.push({ cacheKey, tab, channelId: found[i] })
      }
    }
  }
  return result
}

const state = {
  videoCache: {},
  liveCache: {},
  shortsCache: {},
  postsCache: {},
  subscriptionVideosFeedVersion: 0,

  subscriptionCacheReady: false,
  subscriptionCachePartial: false,
  subscriptionCacheLoadFailed: false,
  // Incremented when in-place channel enrichment edits cached entry metadata
  // (e.g. Shorts titles), so filtered feeds recompute without wrapping every
  // cached entry in a reactive proxy before pagination.
  channelMetadataVersion: 0,
  subscriptionFeedRefreshInProgress: false,
  subscriptionFeedRefreshTab: null,
  subscriptionFeedRefreshProgress: 0,
  // The feed whose closed-app refresh results are being applied to the cache
  subscriptionFeedImportTab: null,
  subscriptionFeedLastRefreshTimestamp: null,
  subscriptionFeedNextAutoRefreshTimestamp: null,
  subscriptionShortsLastRefreshTimestamp: null,
  subscriptionShortsNextAutoRefreshTimestamp: null,
  subscriptionLiveLastRefreshTimestamp: null,
  subscriptionLiveNextAutoRefreshTimestamp: null,
  subscriptionPostsLastRefreshTimestamp: null,
  subscriptionPostsNextAutoRefreshTimestamp: null,
}

const getters = {
  getSubscriptionCacheReady: (state) => state.subscriptionCacheReady,
  getSubscriptionCachePartial: (state) => state.subscriptionCachePartial,
  getSubscriptionCacheLoadFailed: (state) => state.subscriptionCacheLoadFailed,
  getSubscriptionFeedRefreshInProgress: (state) => state.subscriptionFeedRefreshInProgress,
  getSubscriptionFeedRefreshTab: (state) => state.subscriptionFeedRefreshTab,
  getSubscriptionFeedRefreshProgress: (state) => state.subscriptionFeedRefreshProgress,
  getSubscriptionFeedImportTab: (state) => state.subscriptionFeedImportTab,
  getSubscriptionFeedLastRefreshTimestamp: (state) => state.subscriptionFeedLastRefreshTimestamp,
  getSubscriptionFeedNextAutoRefreshTimestamp: (state) => state.subscriptionFeedNextAutoRefreshTimestamp,
  getSubscriptionShortsLastRefreshTimestamp: (state) => state.subscriptionShortsLastRefreshTimestamp,
  getSubscriptionShortsNextAutoRefreshTimestamp: (state) => state.subscriptionShortsNextAutoRefreshTimestamp,
  getSubscriptionLiveLastRefreshTimestamp: (state) => state.subscriptionLiveLastRefreshTimestamp,
  getSubscriptionLiveNextAutoRefreshTimestamp: (state) => state.subscriptionLiveNextAutoRefreshTimestamp,
  getSubscriptionPostsLastRefreshTimestamp: (state) => state.subscriptionPostsLastRefreshTimestamp,
  getSubscriptionPostsNextAutoRefreshTimestamp: (state) => state.subscriptionPostsNextAutoRefreshTimestamp,

  getVideoCache: (state, getters) => applySubscriptionSeenVideosToCache(state.videoCache, getters.getSubscriptionSeenVideos, getters.getActiveDataScope),

  getShortsCache: (state, getters) => applySubscriptionSeenVideosToCache(state.shortsCache, getters.getSubscriptionSeenVideos, getters.getActiveDataScope),

  getLiveCache: (state, getters) => applySubscriptionSeenVideosToCache(state.liveCache, getters.getSubscriptionSeenVideos, getters.getActiveDataScope),

  getPostsCache: (state, getters) => applySubscriptionSeenPostsToCache(state.postsCache, getters.getSubscriptionSeenPosts, getters.getActiveDataScope),

  // Retain merged, sorted videos across route mounts and logical tabs.
  // Destructuring the version tracks explicit clock invalidation, while
  // processing always uses the current clock, including backward corrections.
  // Reads raw `state.videoCache` instead of `getters.getVideoCache` because
  // seen marks do not change membership or sort order here; cards and
  // `hasNewContent` resolve seen state per entry in O(1).
  getSubscriptionVideosFeed: (state, getters) => {
    state.subscriptionVideosFeedVersion // eslint-disable-line no-unused-expressions
    const now = Date.now()
    let nextPremiereTimestamp = null
    const cache = state.videoCache
    const includeCollaborations = getters.getIncludeSubscriptionCollaborations === true
    const channels = getSubscriptionsForFeed(getters.getActiveFeedSubscriptions, 'videos')
    // Collaborations can also be cached as uploads or collaborations of other channels
    const videoIds = new Set()
    if (includeCollaborations) {
      for (const channel of channels) {
        for (const video of toRaw(cache[channel.id]?.videos) ?? []) {
          if (video.isCollaboration !== true) videoIds.add(video.videoId)
        }
      }
    }
    const videos = []
    for (let c = 0; c < channels.length; c++) {
      const entry = cache[channels[c].id]
      if (entry == null) continue
      const entries = entry.videos
      if (!entries || entries.length === 0) continue
      const rawEntries = toRaw(entries)
      let timestamp = null
      for (let index = 0; index < rawEntries.length; index++) {
        const video = rawEntries[index]
        if (video.isCollaboration === true) {
          if (!includeCollaborations || videoIds.has(video.videoId)) continue
          videoIds.add(video.videoId)
        }
        const hasPremiereInfo = video.premiereDate != null || video.premiereTimestamp != null
        const premiereTimestamp = hasPremiereInfo ? getUpcomingPremiereTimestamp(video) : null
        if (premiereTimestamp > now && (nextPremiereTimestamp === null || premiereTimestamp < nextPremiereTimestamp)) {
          nextPremiereTimestamp = premiereTimestamp
        }
        if (premiereTimestamp > 0 || video.isUpcoming === true || video.premiere === true) {
          // Premiere processing copies entries. Track those source fields so
          // in-place edits invalidate the copied result.
          if (timestamp === null) timestamp = toDate(entry.timestamp).getTime()
          videos.push(ensureUpcomingSubscriptionFeedPublished(entries[index], timestamp, now))
        } else {
          videos.push(video)
        }
      }
    }
    return { videos: updateVideoListAfterProcessing(videos, now), nextPremiereTimestamp, processedAt: now }
  },
}

/**
 * The channels of the stored main profile and separate profiles, or `null`
 * if they can't be read.
 * @returns {Promise<string[] | null>}
 */
async function getStoredSubscribedChannelIds() {
  try {
    const profiles = await DBProfileHandlers.find()
    if (!Array.isArray(profiles)) return null
    const mainProfile = profiles.find(profile => profile._id === MAIN_PROFILE_ID)
    if (!Array.isArray(mainProfile?.subscriptions)) return null
    return profiles
      .filter(profile => profile === mainProfile || (profile.separate === true && Array.isArray(profile.subscriptions)))
      .flatMap(profile => profile.subscriptions.map(channel => channel.id))
  } catch (error) {
    console.error(error)
    return null
  }
}

// Video cache writes of a channel run one after another, each on the entries
// the previous one stored, so that an uploads write cannot drop the
// collaborations that a check stored while it was on its way.
const videoCacheWrites = new Map()

/**
 * @template T
 * @param {string} channelId
 * @param {() => Promise<T>} write
 * @returns {Promise<T>}
 */
function queueVideoCacheWrite(channelId, write) {
  const pending = videoCacheWrites.get(channelId)
  const queued = pending ? pending.then(write, write) : write()
  videoCacheWrites.set(channelId, queued)
  queued.catch(() => {}).finally(() => {
    if (videoCacheWrites.get(channelId) === queued) videoCacheWrites.delete(channelId)
  })
  return queued
}

/**
 * Cached entries as the active profile's feeds show them, so that entries
 * reconciled against them, such as those of a channel page, keep the other
 * profiles' states.
 * @param {object[] | null | undefined} entries
 */
function entriesInActiveScope(entries, rootGetters) {
  const scope = rootGetters?.getActiveDataScope ?? null
  return scope === null || !Array.isArray(entries) ? entries : entries.map(entry => feedEntryInScope(entry, scope))
}

/**
 * The entries to cache for entries that a profile's feeds show, see `toCachedFeedEntry`.
 * @param {object[] | null | undefined} entries
 */
function toCachedFeedEntries(entries) {
  if (!Array.isArray(entries)) return entries
  const cached = entries.map(toCachedFeedEntry)
  return cached.every((entry, index) => entry === entries[index]) ? entries : cached
}

// `save` tells whether to save the entries to the channel index, decided when
// the write was requested
async function writeVideoCache({ commit, state, rootGetters }, { channelId, videos, collaborationsFetched = false, collaborationsCheckedAt, timestamp = new Date(), save }) {
  const previousCache = state.videoCache[channelId]
  const include = rootGetters.getIncludeSubscriptionCollaborations === true
  videos = toCachedFeedEntries(ensureSubscriptionFeedEntryState(
    keepCachedSubscriptionCollaborations(videos, previousCache?.videos, { include, fetched: collaborationsFetched }),
    entriesInActiveScope(previousCache?.videos, rootGetters),
    'videoId',
    previousCache?.timestamp,
    rootGetters.getHistoryCacheById
  ))
  // Without the setting the collaborations are dropped, so turning it on
  // again checks the channel soon. A write without a check time keeps the
  // stored collaborations instead.
  if (!include) collaborationsCheckedAt = null

  try {
    const written = await DBSubscriptionCacheHandlers.updateVideosByChannelId(channelId, videos, timestamp, collaborationsCheckedAt)
    if (written === false) return false
    if (save) saveIndexedFeedEntries(channelId, 'videos', videos)
    // Including those another window stored meanwhile, as the datastore did
    if (!Array.isArray(written) && collaborationsCheckedAt === undefined) {
      videos = keepStoredSubscriptionCollaborations(videos, state.videoCache[channelId]?.videos)
    }
    commit('updateVideoCacheByChannel', { channelId, ...writtenFeed(videos, written), timestamp, collaborationsCheckedAt })
  } catch (errMessage) {
    console.error(errMessage)
  }
}

/**
 * The entries a feed write commits. The browser cache returns the ones it
 * stored, which another tab can have changed, while Electron's datastore
 * answers only whether it stored them, as its windows receive every write.
 * @param {object[]} entries the written entries
 * @param {unknown} written the datastore's answer
 */
function writtenFeed(entries, written) {
  return Array.isArray(written) ? { entries: written, stored: true } : { entries }
}

/**
 * A Videos, Shorts or Live feed as the datastore stored it. Other windows
 * receive the entries it stored, and the window that wrote them keeps the
 * same older uploads. The raw entries keep proxies out of the new list.
 * @param {{ videos: object[] | null, timestamp?: Date } | undefined} existingObject
 * @param {object[]} entries
 * @param {boolean} stored whether `entries` are the stored ones
 */
function feedUploadsAsStored(existingObject, entries, stored) {
  const seen = preserveSubscriptionSeenEntries(entries, existingObject?.videos)
  return stored ? seen : keepOlderSubscriptionUploads(seen, toRaw(existingObject?.videos), existingObject?.timestamp)
}

let fullSubscriptionCacheLoadPromise = null
let snapshotSaveTimer = null
let snapshotSaveIdleId = null
let snapshotSavePending = false
// Invalidates a save that waits for page gestures once a newer one replaces it.
let snapshotSaveGeneration = 0
// Clearing the cache holds snapshot saves, which would restore the cleared feeds.
let snapshotSavesHeld = 0

function cancelPendingSnapshotSave() {
  snapshotSaveGeneration++
  if (snapshotSaveTimer !== null) {
    clearTimeout(snapshotSaveTimer)
    snapshotSaveTimer = null
  }
  if (snapshotSaveIdleId !== null) {
    if (typeof globalThis.cancelIdleCallback === 'function') globalThis.cancelIdleCallback(snapshotSaveIdleId)
    else clearTimeout(snapshotSaveIdleId)
    snapshotSaveIdleId = null
  }
}

function isSubscriptionRefreshOrImportActive(state) {
  return state.subscriptionFeedRefreshInProgress || state.subscriptionFeedImportTab !== null
}

function scheduleStartupSnapshotSave(state) {
  if (typeof DBSubscriptionCacheHandlers.saveStartupSnapshot !== 'function' || state.subscriptionCachePartial || snapshotSavesHeld > 0) return
  // Rebuilding and serializing the full-cache startup snapshot mid-refresh
  // stalls gestures and tab navigation; save it once the refresh/import ends.
  if (isSubscriptionRefreshOrImportActive(state)) {
    snapshotSavePending = true
    cancelPendingSnapshotSave()
    return
  }
  snapshotSavePending = false
  cancelPendingSnapshotSave()
  const generation = snapshotSaveGeneration
  // Waits until page gestures end, then for an idle moment
  const queueSave = () => afterPageGestures(() => {
    if (generation !== snapshotSaveGeneration || state.subscriptionCachePartial || snapshotSavesHeld > 0) return
    if (isSubscriptionRefreshOrImportActive(state)) {
      snapshotSavePending = true
      return
    }
    snapshotSaveIdleId = typeof globalThis.requestIdleCallback === 'function'
      ? globalThis.requestIdleCallback(runSave, { timeout: 2000 })
      : setTimeout(runSave, 0)
  })
  const runSave = () => {
    snapshotSaveIdleId = null
    if (state.subscriptionCachePartial || snapshotSavesHeld > 0) return
    if (isSubscriptionRefreshOrImportActive(state)) {
      snapshotSavePending = true
      return
    }
    // The idle timeout can expire during a gesture that started meanwhile
    if (isPageGestureActive.value) {
      queueSave()
      return
    }
    const records = []
    const ids = new Set([
      ...Object.keys(toRaw(state.videoCache)),
      ...Object.keys(toRaw(state.shortsCache)),
      ...Object.keys(toRaw(state.liveCache)),
      ...Object.keys(toRaw(state.postsCache)),
    ])
    const rawVideos = toRaw(state.videoCache)
    const rawShorts = toRaw(state.shortsCache)
    const rawLive = toRaw(state.liveCache)
    const rawPosts = toRaw(state.postsCache)
    for (const id of ids) {
      const record = { _id: id }
      const v = toRaw(rawVideos[id])
      if (v && Array.isArray(v.videos)) {
        record.videos = toRaw(v.videos)
        record.videosTimestamp = v.timestamp
        if (typeof v.collaborationsCheckedAt === 'number') record.collaborationsCheckedAt = v.collaborationsCheckedAt
      }
      const s = toRaw(rawShorts[id])
      if (s && Array.isArray(s.videos)) {
        record.shorts = toRaw(s.videos)
        record.shortsTimestamp = s.timestamp
      }
      const l = toRaw(rawLive[id])
      if (l && Array.isArray(l.videos)) {
        record.liveStreams = toRaw(l.videos)
        record.liveStreamsTimestamp = l.timestamp
      }
      const p = toRaw(rawPosts[id])
      if (p && Array.isArray(p.posts)) {
        record.communityPosts = toRaw(p.posts)
        record.communityPostsTimestamp = p.timestamp
      }
      records.push(record)
    }
    DBSubscriptionCacheHandlers.saveStartupSnapshot(records).catch(error => {
      console.error('Failed to save subscription startup snapshot:', error)
    })
  }
  snapshotSaveTimer = setTimeout(() => {
    snapshotSaveTimer = null
    if (state.subscriptionCachePartial || snapshotSavesHeld > 0) return
    if (isSubscriptionRefreshOrImportActive(state)) {
      snapshotSavePending = true
      return
    }
    queueSave()
  }, 1500)
}

function hasMissingUnseenOverride(snapshotRecords, rootGetters) {
  const seenVideosState = rootGetters?.getSubscriptionSeenVideos
  const seenPostsState = rootGetters?.getSubscriptionSeenPosts
  const seenVideos = seenVideosState?.unseenCount === 0 ? null : seenVideosState?.byId
  const seenPosts = seenPostsState?.unseenCount === 0 ? null : seenPostsState?.byId
  let unseenVideoIds = null
  if (seenVideos && seenVideos.size > 0) {
    for (const [id, entry] of seenVideos) {
      if (entry.unseenAt >= entry.seenAt) {
        unseenVideoIds ??= new Set()
        unseenVideoIds.add(id)
      }
    }
  }
  let unseenPostIds = null
  if (seenPosts && seenPosts.size > 0) {
    for (const [id, entry] of seenPosts) {
      if (entry.unseenAt >= entry.seenAt) {
        unseenPostIds ??= new Set()
        unseenPostIds.add(id)
      }
    }
  }
  if (!unseenVideoIds && !unseenPostIds) return false
  for (let i = 0; i < snapshotRecords.length; i++) {
    const rec = snapshotRecords[i]
    if (unseenVideoIds) {
      for (const field of ['videos', 'shorts', 'liveStreams']) {
        const list = rec[field]
        if (!Array.isArray(list)) continue
        for (let j = 0; j < list.length; j++) unseenVideoIds.delete(list[j].videoId)
      }
    }
    if (unseenPostIds && Array.isArray(rec.communityPosts)) {
      for (let j = 0; j < rec.communityPosts.length; j++) unseenPostIds.delete(rec.communityPosts[j].postId)
    }
    if ((!unseenVideoIds || unseenVideoIds.size === 0) && (!unseenPostIds || unseenPostIds.size === 0)) return false
  }
  return (unseenVideoIds != null && unseenVideoIds.size > 0) || (unseenPostIds != null && unseenPostIds.size > 0)
}

/** Whether the store shows the startup snapshot, or no cache after a failed read. */
function lacksFullCache(state) {
  return state.subscriptionCachePartial || !state.subscriptionCacheReady
}

const actions = {
  async ensureFullSubscriptionCacheLoaded({ dispatch, state }) {
    if (!lacksFullCache(state)) return
    fullSubscriptionCacheLoadPromise ??= dispatch('grabAllSubscriptions', { useStartupSnapshot: false }).finally(() => {
      fullSubscriptionCacheLoadPromise = null
    })
    await fullSubscriptionCacheLoadPromise
    // Writes would replace the stored feeds with the trimmed startup snapshot.
    // The next call reads the cache again.
    if (state.subscriptionCachePartial) throw new Error('The subscription cache could not be loaded')
  },

  async grabAllSubscriptions({ commit, dispatch, state, rootState, rootGetters }, { useStartupSnapshot = false } = {}) {
    try {
      let payload = null
      let fromSnapshot = false
      if (useStartupSnapshot && typeof DBSubscriptionCacheHandlers.findStartupSnapshot === 'function') {
        const snapshot = await DBSubscriptionCacheHandlers.findStartupSnapshot()
        if (Array.isArray(snapshot) && !hasMissingUnseenOverride(snapshot, rootGetters)) {
          payload = snapshot
          fromSnapshot = true
        }
      }
      if (payload === null) {
        payload = await DBSubscriptionCacheHandlers.find()
      }

      const videos = {}
      const liveStreams = {}
      const shorts = {}
      const communityPosts = {}

      const toBeRemovedChannelIds = []
      // Separate profiles' feeds stay cached while another profile is active.
      let subscribedChannelIdSet = new Set(rootGetters.getAllRootSubscriptions.map(channel => channel.id))
      // Without loaded profiles every channel looks unsubscribed, so keep the data.
      // Partial startup snapshots defer unsubscribed cleanup to the full load.
      let canRemoveUnsubscribed = !fromSnapshot && rootState.profiles.profilesLoaded
      if (canRemoveUnsubscribed && payload.some(entry => !subscribedChannelIdSet.has(entry._id))) {
        // Another window may have changed the subscriptions and cached a feed
        // before this window received the profile change. The cache read above
        // came after that change was saved, so the stored profile has it.
        const storedChannelIds = await getStoredSubscribedChannelIds()
        if (storedChannelIds === null) {
          canRemoveUnsubscribed = false
        } else {
          subscribedChannelIdSet = new Set(storedChannelIds)
        }
      }
      const withFeedState = entries => {
        let needsCopy = false
        for (let i = 0; i < entries.length; i++) {
          if (typeof entries[i].isNewInSubscriptionFeed !== 'boolean') {
            needsCopy = true
            break
          }
        }
        if (!needsCopy) return entries
        return entries.map(entry => typeof entry.isNewInSubscriptionFeed === 'boolean'
          ? entry
          : { ...entry, isNewInSubscriptionFeed: false })
      }

      for (const dataEntry of payload) {
        const channelId = dataEntry._id
        if (!subscribedChannelIdSet.has(channelId)) {
          // Clean up cache data for unsubscribed channels
          if (canRemoveUnsubscribed) toBeRemovedChannelIds.push(channelId)
          // No need to load data for unsubscribed channels
          continue
        }

        let hasData = false

        if (Array.isArray(dataEntry.videos)) {
          videos[channelId] = {
            videos: withFeedState(dataEntry.videos),
            timestamp: toDate(dataEntry.videosTimestamp),
            ...(typeof dataEntry.collaborationsCheckedAt === 'number' ? { collaborationsCheckedAt: dataEntry.collaborationsCheckedAt } : {})
          }
          hasData = true
        }
        if (Array.isArray(dataEntry.liveStreams)) {
          liveStreams[channelId] = { videos: withFeedState(dataEntry.liveStreams), timestamp: toDate(dataEntry.liveStreamsTimestamp) }
          hasData = true
        }
        if (Array.isArray(dataEntry.shorts)) {
          shorts[channelId] = { videos: withFeedState(dataEntry.shorts), timestamp: toDate(dataEntry.shortsTimestamp) }
          hasData = true
        }
        if (Array.isArray(dataEntry.communityPosts)) {
          communityPosts[channelId] = { posts: dataEntry.communityPosts, timestamp: toDate(dataEntry.communityPostsTimestamp) }
          hasData = true
        }

        if (!hasData) { toBeRemovedChannelIds.push(channelId) }
      }

      if (toBeRemovedChannelIds.length > 0) {
        // Delete channels with no data
        dispatch('clearSubscriptionsCacheForManyChannels', toBeRemovedChannelIds)
      }
      commit('setCaches', { videos, liveStreams, shorts, communityPosts })
      commit('setSubscriptionCachePartial', fromSnapshot)
      commit('setSubscriptionCacheReady', true)
      commit('setSubscriptionCacheLoadFailed', false)
      if (!fromSnapshot && typeof DBSubscriptionCacheHandlers.saveStartupSnapshot === 'function') {
        // Persist a compact snapshot in the background when the full cache loaded
        // without one (first run or after a write invalidated the previous snapshot).
        const snapshotRecords = toBeRemovedChannelIds.length > 0
          ? payload.filter(entry => subscribedChannelIdSet.has(entry._id))
          : payload
        setTimeout(() => {
          DBSubscriptionCacheHandlers.saveStartupSnapshot(snapshotRecords, { readFrom: payload }).catch(error => {
            console.error('Failed to save subscription startup snapshot:', error)
          })
        }, 0)
      }
    } catch (errMessage) {
      console.error(errMessage)
      // A failed reload keeps the loaded cache. Without one, or with only the
      // startup snapshot, the feeds offer a retry and keep showing the snapshot.
      if (!state?.subscriptionCacheReady || state.subscriptionCachePartial) commit('setSubscriptionCacheLoadFailed', true)
    }
  },

  updateSubscriptionVideosCacheByChannel(context, { indexed = true, ...payload }) {
    // As the setting was when the write was requested, not when its turn comes
    const save = indexed && context.rootGetters.getSaveChannelData
    return queueVideoCacheWrite(payload.channelId, async () => {
      if (context.state.subscriptionCachePartial) await context.dispatch('ensureFullSubscriptionCacheLoaded')
      const result = await writeVideoCache(context, { ...payload, save })
      scheduleStartupSnapshotSave(context.state)
      return result
    })
  },

  /**
   * Stores the collaborations a check of the channel's Home tab found with
   * the channel's uploads cached now, and when the check happened.
   * @returns {Promise<object[] | null>} the stored entries, or null when
   * nothing was stored
   */
  updateSubscriptionCollaborationsByChannel(context, { channelId, collaborations }) {
    const save = context.rootGetters.getSaveChannelData
    return queueVideoCacheWrite(channelId, async () => {
      // The startup snapshot holds only the newest uploads, which this write would keep alone
      if (lacksFullCache(context.state)) {
        await context.dispatch('ensureFullSubscriptionCacheLoaded')
        // Merging into no cached uploads would drop the stored ones.
        if (!context.state.subscriptionCacheReady) throw new Error('The subscription cache could not be loaded')
      }
      const cacheEntry = context.state.videoCache[channelId]
      if (!Array.isArray(cacheEntry?.videos) || context.rootGetters.getIncludeSubscriptionCollaborations !== true) return null
      const checkedAt = Date.now()
      const videos = mergeSubscriptionCollaborations(
        { ...cacheEntry, videos: entriesInActiveScope(cacheEntry.videos, context.rootGetters) },
        collaborations,
        context.rootGetters.getHistoryCacheById
      )
      // The uploads' timestamp tells when they need their next full fetch
      await writeVideoCache(context, { channelId, videos, collaborationsFetched: true, collaborationsCheckedAt: checkedAt, timestamp: cacheEntry.timestamp, save })
      scheduleStartupSnapshotSave(context.state)
      return context.state.videoCache[channelId]?.collaborationsCheckedAt === checkedAt ? videos : null
    })
  },

  async updateSubscriptionShortsCacheByChannel({ commit, dispatch, state, rootGetters }, { channelId, videos, timestamp = new Date() }) {
    if (state.subscriptionCachePartial) await dispatch('ensureFullSubscriptionCacheLoaded')
    videos = toCachedFeedEntries(videos)
    const save = rootGetters.getSaveChannelData
    try {
      const written = await DBSubscriptionCacheHandlers.updateShortsByChannelId(channelId, videos, timestamp)
      if (written === false) return false
      if (save) saveIndexedFeedEntries(channelId, 'shorts', videos)
      commit('updateShortsCacheByChannel', { channelId, ...writtenFeed(videos, written), timestamp })
      scheduleStartupSnapshotSave(state)
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  async updateSubscriptionShortsCacheWithChannelPageShorts({ commit, dispatch, state }, { channelId, videos }) {
    if (state.subscriptionCachePartial) await dispatch('ensureFullSubscriptionCacheLoaded')
    try {
      await DBSubscriptionCacheHandlers.updateShortsWithChannelPageShortsByChannelId(channelId, videos)
      commit('updateShortsCacheWithChannelPageShorts', { channelId, entries: videos })
      scheduleStartupSnapshotSave(state)
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  async updateSubscriptionLiveCacheByChannel({ commit, dispatch, state, rootGetters }, { channelId, videos, timestamp = new Date(), indexed = true }) {
    if (state.subscriptionCachePartial) await dispatch('ensureFullSubscriptionCacheLoaded')
    const previousCache = state.liveCache[channelId]
    videos = toCachedFeedEntries(ensureSubscriptionFeedEntryState(
      videos,
      entriesInActiveScope(previousCache?.videos, rootGetters),
      'videoId',
      previousCache?.timestamp,
      rootGetters.getHistoryCacheById
    ))
    const save = indexed && rootGetters.getSaveChannelData

    try {
      const written = await DBSubscriptionCacheHandlers.updateLiveStreamsByChannelId(channelId, videos, timestamp)
      if (written === false) return false
      if (save) saveIndexedFeedEntries(channelId, 'live', videos)
      commit('updateLiveCacheByChannel', { channelId, ...writtenFeed(videos, written), timestamp })
      scheduleStartupSnapshotSave(state)
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  async updateSubscriptionPostsCacheByChannel({ commit, dispatch, state, rootGetters }, { channelId, posts, timestamp = new Date(), indexed = true }) {
    if (state.subscriptionCachePartial) await dispatch('ensureFullSubscriptionCacheLoaded')
    const previousCache = state.postsCache[channelId]
    posts = toCachedFeedEntries(ensureSubscriptionFeedEntryState(
      posts,
      entriesInActiveScope(previousCache?.posts, rootGetters),
      'postId',
      previousCache?.timestamp
    ))
    const save = indexed && rootGetters.getSaveChannelData

    try {
      if (await DBSubscriptionCacheHandlers.updateCommunityPostsByChannelId(channelId, posts, timestamp) === false) return false
      if (save) saveIndexedFeedEntries(channelId, 'community', posts)
      commit('updatePostsCacheByChannel', { channelId, entries: posts, timestamp })
      scheduleStartupSnapshotSave(state)
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  async markSubscriptionEntriesAsSeen({ commit, dispatch, state, rootGetters }, {
    tab,
    tabs = [tab],
    channelIds = [],
    channelIdsByTab = {},
    entriesByTab
  }) {
    // Separate profiles mark entries seen in their own feeds. Read the profile
    // before waiting for the cache, as a profile switch can complete meanwhile.
    const scope = rootGetters?.getActiveDataScope ?? null
    const seenVideosState = rootGetters?.getSubscriptionSeenVideos
    const seenPostsState = rootGetters?.getSubscriptionSeenPosts
    if (state.subscriptionCachePartial) await dispatch('ensureFullSubscriptionCacheLoaded')
    const cacheConfigs = {
      videos: {
        cache: applySubscriptionSeenVideosToCache(state.videoCache, seenVideosState, scope),
        entriesKey: 'videos'
      },
      shorts: {
        cache: applySubscriptionSeenVideosToCache(state.shortsCache, seenVideosState, scope),
        entriesKey: 'videos'
      },
      live: {
        cache: applySubscriptionSeenVideosToCache(state.liveCache, seenVideosState, scope),
        entriesKey: 'videos'
      },
      posts: {
        cache: applySubscriptionSeenPostsToCache(state.postsCache, seenPostsState, scope),
        entriesKey: 'posts'
      }
    }

    const marks = []
    const seenVideos = []
    const seenPosts = []

    for (const feedTab of tabs) {
      const channelIdSet = new Set(channelIdsByTab[feedTab] ?? channelIds)
      const capturedMembership = entriesByTab == null
        ? null
        : new Map((entriesByTab[feedTab] ?? [])
            .map(entry => [feedTab === 'posts' ? entry.postId : entry.videoId, entry.isMembersOnly === true]))
      const config = cacheConfigs[feedTab]
      if (config == null) {
        continue
      }

      for (const [channelId, cacheEntry] of Object.entries(config.cache)) {
        if (!channelIdSet.has(channelId)) {
          continue
        }

        const entries = cacheEntry?.[config.entriesKey]
        if (!entries?.some(entry => entry.isNewInSubscriptionFeed === true)) {
          continue
        }

        const seenEntries = entries.filter(entry => entry.isNewInSubscriptionFeed === true &&
          (capturedMembership === null || (feedTab === 'posts'
            ? capturedMembership.has(entry.postId)
            : capturedMembership.get(entry.videoId) === (entry.isMembersOnly === true)))).map(entry => seenFeedEntryMark(
          feedTab === 'posts' ? { postId: entry.postId } : { videoId: entry.videoId, isMembersOnly: entry.isMembersOnly === true },
          scope
        ))
        if (seenEntries.length === 0) continue

        marks.push({ tab: feedTab, channelId, entries: seenEntries })
        if (feedTab !== 'posts') {
          seenVideos.push(...seenEntries.map(({ videoId, isMembersOnly }) => ({ videoId, isMembersOnly })))
        } else {
          seenPosts.push(...seenEntries.map(({ postId }) => ({ postId })))
        }
      }
    }

    if (marks.length === 0) return
    // One write stores every channel in one transaction, and one mutation
    // gives Vue one render, so all cards leave together regardless of feed size.
    try {
      await DBSubscriptionCacheHandlers.markEntriesAsSeenMany(marks)
    } catch (errMessage) {
      console.error(errMessage)
      return
    }
    commit('markSubscriptionEntriesAsSeenInCache', marks)
    scheduleStartupSnapshotSave(state)
    markFeedNotificationsRead({ videoIds: seenVideos.map(video => video.videoId), postIds: seenPosts.map(post => post.postId) })
    if (seenVideos.length > 0) {
      await withDataScope(scope, () => dispatch('mergeSubscriptionSeenVideos', { videos: seenVideos })).catch(error => console.error(error))
    }
    if (seenPosts.length > 0) {
      await withDataScope(scope, () => dispatch('mergeSubscriptionSeenPosts', { posts: seenPosts })).catch(error => console.error(error))
    }
  },

  /**
   * @param {string | { videoId: string, channelIds?: string[], isMembersOnly?: boolean }} payload
   * The video's channels, once known, also mark a video the feeds don't list yet.
   */
  async markSubscriptionVideoAsSeen({ commit, dispatch, state, rootGetters }, payload) {
    const { videoId, channelIds = [], isMembersOnly = false } = typeof payload === 'string' ? { videoId: payload } : payload
    // Read the profile before waiting for the cache, see markSubscriptionEntriesAsSeen.
    const scope = rootGetters?.getActiveDataScope ?? null
    const seenVideosState = rootGetters?.getSubscriptionSeenVideos
    const subscribedChannelIds = rootGetters?.getSubscribedChannelIdSet
    if (state.subscriptionCachePartial) await dispatch('ensureFullSubscriptionCacheLoaded')
    const listed = findVideoChannels(state, videoId)
    if (listed.length === 0) {
      // A later refresh would list a video of a subscribed channel that was opened
      // before the feeds had it, such as one sent from another device, as new.
      // Its seen mark keeps it seen then, like one synced from another device.
      // A seen mark needs no update unless it was made while the video was members-only.
      const mark = isSeenMarksState(seenVideosState) ? seenVideosState.byId.get(videoId) : undefined
      if (channelIds.some(channelId => subscribedChannelIds?.has(channelId)) &&
          !(mark && mark.seenAt > (mark.unseenAt ?? 0) && (mark.isMembersOnly !== true || isMembersOnly))) {
        await withDataScope(scope, () => dispatch('mergeSubscriptionSeenVideos', { videos: [{ videoId, isMembersOnly }] }))
          .catch(error => console.error(error))
      }
      return
    }
    const marks = []
    const seenVideos = []
    for (const { cacheKey, tab, channelId } of listed) {
      const effectiveCache = applySubscriptionSeenVideosToCache(state[cacheKey], seenVideosState, scope)
      const entry = effectiveCache[channelId]?.videos?.find(video => video.videoId === videoId)
      if (entry?.isNewInSubscriptionFeed !== true) {
        continue
      }

      const seenEntries = [seenFeedEntryMark({ videoId, isMembersOnly: entry.isMembersOnly === true }, scope)]
      marks.push({ tab, channelId, entries: seenEntries })
      seenVideos.push({ videoId, isMembersOnly: seenEntries[0].isMembersOnly })
    }
    if (marks.length === 0) return
    try {
      await DBSubscriptionCacheHandlers.markEntriesAsSeenMany(marks)
    } catch (errMessage) {
      console.error(errMessage)
      return
    }
    commit('markSubscriptionEntriesAsSeenInCache', marks)
    scheduleStartupSnapshotSave(state)
    markFeedNotificationsRead({ videoIds: [videoId] })
    await withDataScope(scope, () => dispatch('mergeSubscriptionSeenVideos', { videos: seenVideos })).catch(error => console.error(error))
  },

  async markSubscriptionVideoAsUnseen({ dispatch, state, rootGetters }, videoId) {
    // The mark belongs to the profile shown when it was made.
    const scope = rootGetters?.getActiveDataScope ?? null
    if (state.subscriptionCachePartial) await dispatch('ensureFullSubscriptionCacheLoaded')
    if ((rootGetters?.getActiveDataScope ?? null) !== scope) return
    const listed = findVideoChannels(state, videoId)[0]
    const video = listed && toRaw(toRaw(state[listed.cacheKey])[listed.channelId]?.videos)?.find(video => video.videoId === videoId)
    if (!video) return

    await dispatch('updateSubscriptionHistory', {
      unseenVideo: { videoId, isMembersOnly: video.isMembersOnly === true }
    }).catch(error => console.error(error))
  },

  /**
   * @param {string | { postId: string, channelIds?: string[] }} payload see
   * {@link markSubscriptionVideoAsSeen}
   */
  async markSubscriptionPostAsSeen({ commit, dispatch, state, rootGetters }, payload) {
    const { postId, channelIds = [] } = typeof payload === 'string' ? { postId: payload } : payload
    // Read the profile before waiting for the cache, see markSubscriptionEntriesAsSeen.
    const scope = rootGetters?.getActiveDataScope ?? null
    const seenPostsState = rootGetters?.getSubscriptionSeenPosts
    const subscribedChannelIds = rootGetters?.getSubscribedChannelIdSet
    if (state.subscriptionCachePartial) await dispatch('ensureFullSubscriptionCacheLoaded')
    // Search the raw lists once. Seen marks apply only to the channels listing the post.
    const listed = Object.entries(toRaw(state.postsCache))
      .filter(([, cacheEntry]) => toRaw(cacheEntry?.posts)?.some(post => post.postId === postId))
      .map(([channelId]) => channelId)
    if (listed.length === 0) {
      // See markSubscriptionVideoAsSeen
      const mark = isSeenMarksState(seenPostsState) ? seenPostsState.byId.get(postId) : undefined
      if (channelIds.some(channelId => subscribedChannelIds?.has(channelId)) &&
          !(mark && mark.seenAt > (mark.unseenAt ?? 0))) {
        await withDataScope(scope, () => dispatch('mergeSubscriptionSeenPosts', { posts: [{ postId }] }))
          .catch(error => console.error(error))
      }
      return
    }
    const marks = []
    const cache = applySubscriptionSeenPostsToCache(state.postsCache, seenPostsState, scope)
    for (const channelId of listed) {
      const entry = cache[channelId]?.posts?.find(post => post.postId === postId)
      if (entry?.isNewInSubscriptionFeed !== true) {
        continue
      }

      marks.push({ tab: 'posts', channelId, entries: [seenFeedEntryMark({ postId }, scope)] })
    }
    if (marks.length === 0) return
    try {
      await DBSubscriptionCacheHandlers.markEntriesAsSeenMany(marks)
    } catch (errMessage) {
      console.error(errMessage)
      return
    }
    commit('markSubscriptionEntriesAsSeenInCache', marks)
    scheduleStartupSnapshotSave(state)
    markFeedNotificationsRead({ postIds: [postId] })
    await withDataScope(scope, () => dispatch('mergeSubscriptionSeenPosts', { posts: [{ postId }] })).catch(error => console.error(error))
  },

  async clearSubscriptionsCacheForManyChannels({ commit, state }, channelIds) {
    try {
      // Forget first: a failure keeps the cache rows, so the cleanup is retried.
      await forgetAndroidSubscriptionRefreshFingerprints(channelIds)
      await DBSubscriptionCacheHandlers.deleteMultipleChannels(channelIds)
      commit('clearCachesForManyChannels', channelIds)
      scheduleStartupSnapshotSave(state)
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  async clearSubscriptionsCache({ commit }) {
    cancelPendingSnapshotSave()
    snapshotSavePending = false
    snapshotSavesHeld++
    try {
      await forgetAndroidSubscriptionRefreshFingerprints()
      await DBSubscriptionCacheHandlers.deleteAll()
      commit('clearCaches')
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    } finally {
      snapshotSavesHeld--
    }
  },
}

const mutations = {
  invalidateSubscriptionVideosFeed(state) {
    state.subscriptionVideosFeedVersion++
  },
  markSubscriptionEntriesAsSeenInCache(state, cacheEntries) {
    for (const { tab, channelId, entries: marked } of cacheEntries) {
      const cache = tab === 'videos'
        ? state.videoCache
        : tab === 'shorts'
          ? state.shortsCache
          : tab === 'live'
            ? state.liveCache
            : state.postsCache
      const cacheEntry = cache[channelId]
      if (!cacheEntry) continue
      const key = tab === 'posts' ? 'posts' : 'videos'
      const entries = toRaw(cacheEntry[key]) ?? []
      // Existing feed panels retain entry references wrapped in reactive().
      // Update them through reactive() so rendered cards update live, then
      // replace the raw array reference so channel/feed computeds invalidate.
      let changed = false
      preserveSubscriptionSeenEntries(entries, marked, tab === 'posts' ? 'postId' : 'videoId')
        .forEach((entry, index) => {
          if (entry !== entries[index]) {
            const target = typeof reactive === 'function' ? reactive(entries[index]) : entries[index]
            Object.assign(target, entry)
            changed = true
          }
        })
      if (changed) cacheEntry[key] = entries.slice()
    }
  },

  updateVideoCacheByChannel(state, { channelId, entries, timestamp = new Date(), collaborationsCheckedAt, stored = false }) {
    const existingObject = state.videoCache[channelId]
    if (toDate(existingObject?.timestamp).getTime() > toDate(timestamp).getTime()) return
    const newObject = existingObject ?? { videos: null }
    if (entries != null) {
      newObject.videos = feedUploadsAsStored(existingObject, entries, stored)
    }
    newObject.timestamp = toDate(timestamp)
    if (collaborationsCheckedAt !== undefined) newObject.collaborationsCheckedAt = collaborationsCheckedAt
    state.videoCache[channelId] = newObject
  },
  updateShortsCacheByChannel(state, { channelId, entries, timestamp = new Date(), stored = false }) {
    const existingObject = state.shortsCache[channelId]
    if (toDate(existingObject?.timestamp).getTime() > toDate(timestamp).getTime()) return
    const newObject = existingObject ?? { videos: null }
    if (entries != null) {
      newObject.videos = feedUploadsAsStored(existingObject, entries, stored)
    }
    newObject.timestamp = toDate(timestamp)
    state.shortsCache[channelId] = newObject
  },
  updateShortsCacheWithChannelPageShorts(state, { channelId, entries }) {
    const cachedObject = state.shortsCache[channelId]

    if (cachedObject?.videos?.length > 0 && entries?.length > 0) {
      // The first entry for a video wins, as with the search this replaces
      const entriesById = new Map()
      for (const short of entries) {
        if (!entriesById.has(short.videoId)) entriesById.set(short.videoId, short)
      }
      const rawVideos = toRaw(cachedObject.videos)
      let changed = false
      for (let i = 0; i < rawVideos.length; i++) {
        const rawVideo = rawVideos[i]
        const channelVideo = entriesById.get(rawVideo.videoId)

        if (channelVideo) {
          const cachedVideo = typeof reactive === 'function' ? reactive(rawVideo) : rawVideo
          // authorId probably never changes, so we don't need to update that

          cachedVideo.title = channelVideo.title
          cachedVideo.author = channelVideo.author
          cachedVideo.thumbnailUrl = channelVideo.thumbnailUrl ?? cachedVideo.thumbnailUrl

          // as the channel shorts page only has compact view counts for numbers above 1000 e.g. 12k
          // and the RSS feeds include an exact value, we only want to overwrite it when the number is larger than the cached value
          // 12345 vs 12000 => 12345
          // 12345 vs 15000 => 15000

          if (channelVideo.viewCount > cachedVideo.viewCount) {
            cachedVideo.viewCount = channelVideo.viewCount
          }
          changed = true
        }
      }
      // Feed cards hold the raw entries of the raw array, so publish a new one
      // as markSubscriptionEntriesAsSeenInCache does.
      if (changed) {
        cachedObject.videos = rawVideos.slice()
        state.channelMetadataVersion++
      }
    }
  },
  updateLiveCacheByChannel(state, { channelId, entries, timestamp = new Date(), stored = false }) {
    const existingObject = state.liveCache[channelId]
    if (toDate(existingObject?.timestamp).getTime() > toDate(timestamp).getTime()) return
    const newObject = existingObject ?? { videos: null }
    if (entries != null) {
      newObject.videos = feedUploadsAsStored(existingObject, entries, stored)
    }
    newObject.timestamp = toDate(timestamp)
    state.liveCache[channelId] = newObject
  },
  updatePostsCacheByChannel(state, { channelId, entries, timestamp = new Date() }) {
    const existingObject = state.postsCache[channelId]
    if (toDate(existingObject?.timestamp).getTime() > toDate(timestamp).getTime()) return
    const newObject = existingObject ?? { posts: null }
    if (entries != null) { newObject.posts = preserveSubscriptionSeenEntries(entries, existingObject?.posts, 'postId') }
    newObject.timestamp = toDate(timestamp)
    state.postsCache[channelId] = newObject
  },

  clearCaches(state) {
    state.videoCache = {}
    state.shortsCache = {}
    state.liveCache = {}
    state.postsCache = {}
  },

  clearCachesForManyChannels(state, channelIds) {
    channelIds.forEach((channelId) => {
      // Readers expect an entry to be an object, so remove it entirely
      delete state.videoCache[channelId]
      delete state.liveCache[channelId]
      delete state.shortsCache[channelId]
      delete state.postsCache[channelId]
    })
  },

  setCaches(state, { videos, liveStreams, shorts, communityPosts }) {
    state.videoCache = videos
    state.liveCache = liveStreams
    state.shortsCache = shorts
    state.postsCache = communityPosts
  },

  setSubscriptionCacheReady(state, payload) {
    state.subscriptionCacheReady = payload
  },
  setSubscriptionCachePartial(state, payload) {
    state.subscriptionCachePartial = payload
  },
  setSubscriptionCacheLoadFailed(state, payload) {
    state.subscriptionCacheLoadFailed = payload
  },
  setSubscriptionFeedRefreshInProgress(state, payload) {
    state.subscriptionFeedRefreshInProgress = payload
    if (!payload && snapshotSavePending && !isSubscriptionRefreshOrImportActive(state)) {
      scheduleStartupSnapshotSave(state)
    }
  },
  setSubscriptionFeedRefreshTab(state, payload) {
    state.subscriptionFeedRefreshTab = payload
  },
  setSubscriptionFeedRefreshProgress(state, payload) {
    state.subscriptionFeedRefreshProgress = payload
  },
  setSubscriptionFeedImportTab(state, payload) {
    state.subscriptionFeedImportTab = payload
    if (payload === null && snapshotSavePending && !isSubscriptionRefreshOrImportActive(state)) {
      scheduleStartupSnapshotSave(state)
    }
  },
  setSubscriptionFeedLastRefreshTimestamp(state, payload) {
    state.subscriptionFeedLastRefreshTimestamp = payload
  },
  setSubscriptionFeedNextAutoRefreshTimestamp(state, payload) {
    state.subscriptionFeedNextAutoRefreshTimestamp = payload
  },
  setSubscriptionShortsLastRefreshTimestamp(state, payload) {
    state.subscriptionShortsLastRefreshTimestamp = payload
  },
  setSubscriptionShortsNextAutoRefreshTimestamp(state, payload) {
    state.subscriptionShortsNextAutoRefreshTimestamp = payload
  },
  setSubscriptionLiveLastRefreshTimestamp(state, payload) {
    state.subscriptionLiveLastRefreshTimestamp = payload
  },
  setSubscriptionLiveNextAutoRefreshTimestamp(state, payload) {
    state.subscriptionLiveNextAutoRefreshTimestamp = payload
  },
  setSubscriptionPostsLastRefreshTimestamp(state, payload) {
    state.subscriptionPostsLastRefreshTimestamp = payload
  },
  setSubscriptionPostsNextAutoRefreshTimestamp(state, payload) {
    state.subscriptionPostsNextAutoRefreshTimestamp = payload
  },
}

export default {
  state,
  getters,
  actions,
  mutations: Object.fromEntries(Object.entries(mutations).map(([name, mutation]) => {
    if (VIDEO_LIST_RESET_MUTATIONS.has(name)) {
      return [name, (state, payload) => {
        videoChannelsIndex = null
        mutation(state, payload)
      }]
    }
    const tabIndex = VIDEO_LIST_CHANNEL_MUTATIONS.get(name)
    if (tabIndex !== undefined) {
      const cacheKey = VIDEO_CACHE_TABS[tabIndex][0]
      return [name, (state, payload) => {
        if (!videoChannelsIndex || videoChannelsIndex.caches[tabIndex] !== toRaw(state[cacheKey])) {
          mutation(state, payload)
          return
        }
        const channelId = payload?.channelId
        const previousVideos = channelId ? toRaw(toRaw(state[cacheKey])[channelId]?.videos) : null
        mutation(state, payload)
        if (channelId) {
          const nextVideos = toRaw(toRaw(state[cacheKey])[channelId]?.videos)
          if (nextVideos !== previousVideos) {
            const map = videoChannelsIndex.byTab[tabIndex]
            removeChannelFromIndexMap(map, channelId, previousVideos)
            addChannelToIndexMap(map, channelId, nextVideos)
          }
        }
      }]
    }
    return [name, mutation]
  })),
}
