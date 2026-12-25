// @ts-check
import { DBActions, SyncEvents } from '../../constants.js'
import { isChannelIndexChannelWrite, isChannelIndexId, isChannelIndexIdList, isChannelIndexPlaylistWrite, isChannelIndexTabWrite } from '../../channelIndex.js'
import { isAccountRating, isAccountRatingIdList } from '../../accountRatings.js'
import { isFeedCacheChange } from '../../feedCache.js'
import { normalizeWatchTimeSource } from '../../renderer/helpers/watchStatsChannels.js'
import { normalizeCommentPinRecord } from '../../commentPins.js'
import { seenMarksSettingId, shownSeenMarksSetting } from '../../subscriptionSeenMarkSettings.js'
import { getDataScope } from '../handlers/dataScope.js'
import { check, defineDatastoreApi, parseStoredDocument, SEEN_MARKS_SYNC_EVENT } from './protocol.js'

// The datastore methods OpenTubeX added, one table per collection, see
// `./protocol.js`. Each method's arguments are sent as they are, and it runs
// the base handler's method of the same name unless it has its own `run`.
// Events that upstream's `SyncEvents` lack are named by strings.

/** @typedef {import('./protocol.js').DatastoreMethod} DatastoreMethod */

// Copying more videos than this across the context bridge blocks the window
// noticeably, so they are serialized in a worker first.
export const LARGE_PLAYLIST_VIDEO_COUNT = 1000

/** @param {unknown} data */
const upsert = data => ({ event: SyncEvents.GENERAL.UPSERT, data })
/** @param {unknown} data */
const overwrite = data => ({ event: SyncEvents.GENERAL.OVERWRITE, data })
/** Requests whose reply holds nothing, whatever the base handler returns */
const nothing = () => null
/** Strings cross IPC and the context bridge far faster than records. */
const stringify = (/** @type {unknown} */ result) => JSON.stringify(result)
const parse = (/** @type {string} */ reply) => JSON.parse(reply)

/**
 * @param {unknown} cutoff
 * @param {string} name
 */
function checkCutoff(cutoff, name) {
  check(typeof cutoff === 'number' && Number.isFinite(cutoff) && cutoff >= 0 && cutoff <= Date.now(), `invalid ${name} cutoff`)
}

/** @param {object[]} updates the updated records */
const historyUpdates = updates => ({ event: 'applySyncChanges', data: { insertions: [], updates, deletions: [] } })

export const settings = defineDatastoreApi('settings', {
  // The marks of the data scope active at the request, see `seenMarksSettingId`
  mergeSeenVideos: {
    options: () => ({ scoped: true }),
    run: (store, [update], { scope }) => store.mergeSeenVideos(update, scope),
    seenMarks: (_args, changes, { scope }) => [seenMarksSettingId('subscriptionSeenVideos', scope), changes],
  },
  mergeSeenPosts: {
    options: () => ({ scoped: true }),
    run: (store, [update], { scope }) => store.mergeSeenPosts(update, scope),
    seenMarks: (_args, changes, { scope }) => [seenMarksSettingId('subscriptionSeenPosts', scope), changes],
  },
  mergeSeenRssItems: {
    seenMarks: (_args, changes) => ['rssFeedSeenItems', changes],
  },
  /** Reads one setting's value without transferring the whole settings store */
  findValue: {
    run: async (store, [_id]) => typeof _id === 'string' ? (await store._findOne(_id))?.value : undefined,
  },
  /**
   * Reads one setting with the revision of its latest save, or null if that
   * is not newer than `knownRevision`. Windows use it to catch up with saves
   * whose broadcast hasn't reached them yet.
   */
  findValueIfNewer: {
    internal: true,
    run: async (store, [_id, knownRevision], { settingRevision }) => {
      check(typeof _id === 'string' && typeof knownRevision === 'number', 'invalid setting revision request')
      // Read the revision first, so a save that finishes during the read is caught up with by the next request.
      const revision = settingRevision(_id)
      if (revision <= knownRevision) return null
      return { revision, value: (await store._findOne(_id))?.value }
    },
  },
  delete: {
    run: async (store, [_id], { canRendererWriteSetting, onSettingDeleted }) => {
      // Deleting resets a setting to its default, which the guard treats like an empty value
      if (!canRendererWriteSetting(_id, '')) {
        console.warn(`Refused a renderer delete of the ${String(_id)} setting`)
        return null
      }
      await store.delete(_id)
      onSettingDeleted(_id)
      return null
    },
  },
}, {
  [SEEN_MARKS_SYNC_EVENT]: (commit, data) => {
    // Other windows can show another profile's seen marks. RSS feeds are the
    // same in every profile, so their marks are shared.
    const setting = data._id === 'rssFeedSeenItems' ? data._id : shownSeenMarksSetting(data._id, getDataScope())
    if (setting) commit('applySeenMarkChanges', { setting, changes: data.changes })
  },
})

export const history = defineDatastoreApi('history', {
  updateSubscriptionState: {
    broadcast: (_args, { records }) => {
      if (records.length === 0) return null
      return records.length === 1 ? upsert(records[0]) : historyUpdates(records)
    },
    seenMarks: (_args, { seenVideos }, { scope }) => seenVideos != null
      ? [seenMarksSettingId('subscriptionSeenVideos', scope), seenVideos]
      : null,
  },
  // Selects and removes duplicates in one queued step, see History.find
  removeDuplicates: {
    run: store => store.find(),
  },
  mergeBackup: {
    options: () => ({ inWorker: true }),
    broadcast: (_args, updates) => historyUpdates(updates),
    reply: stringify,
    parse,
  },
  importRecords: {
    options: () => ({ inWorker: true }),
    broadcast: (_args, updates) => historyUpdates(updates),
    reply: stringify,
    parse,
  },
  applySyncChanges: {
    send: changes => [changes],
    // Large object graphs also block while crossing Electron's context bridge.
    options: (_changes, assertActive) => ({ inWorker: true, beforeSend: assertActive }),
    broadcast: ([changes], skipped) => {
      // Other windows must keep stored records that were newer than the sync.
      const skippedIds = new Set(skipped)
      return {
        event: 'applySyncChanges',
        data: skippedIds.size > 0 ? { ...changes, insertions: changes.insertions.filter(record => !skippedIds.has(record.videoId)) } : changes,
      }
    },
    reply: skipped => [...new Set(skipped)],
  },
  deleteOlderThan: {
    validate: ([cutoff]) => checkCutoff(cutoff, 'history'),
    run: (store, [cutoff], { getPlayingVideoIds }) => store.deleteOlderThan(cutoff, getPlayingVideoIds()),
    broadcast: (_args, videoIds) => videoIds.length > 0 ? { event: SyncEvents.GENERAL.DELETE_MULTIPLE, data: videoIds } : null,
  },
}, {
  applySyncChanges: 'applyHistorySyncChanges',
  [SyncEvents.HISTORY.UNSET_PLAYLIST_FOR_VIDEOS]: 'unsetRecordsLastViewedPlaylistIdInHistoryCache',
  [SyncEvents.HISTORY.UNSET_PLAYLISTS]: 'unsetRecordsLastViewedPlaylistIdsInHistoryCache',
  [SyncEvents.GENERAL.DELETE_MULTIPLE]: 'removeMultipleFromHistoryCache',
})

export const watchStats = defineDatastoreApi('watch stats', {
  find: {},
  mergeBackup: {
    broadcast: (_args, merged) => overwrite(merged),
  },
  addWatchTime: {
    run: async (store, [date, seconds, source]) => {
      await store.addWatchTime(date, seconds, normalizeWatchTimeSource(source))
      return null
    },
    broadcast: ([date, seconds, source]) => ({
      event: 'addWatchTime',
      data: { date, seconds, source: normalizeWatchTimeSource(source) },
    }),
  },
  migrateHistory: {},
  getHistoricalAdjustment: {},
  adjustHistoricalWatchTime: {
    broadcast: (_args, result) => ({ event: 'adjustHistoricalWatchTime', data: result }),
  },
  /** Takes when the statistics were cleared, for the other windows */
  deleteAll: {
    run: async store => {
      await store.deleteAll()
      return null
    },
    broadcast: ([resetAt]) => ({ event: SyncEvents.GENERAL.DELETE_ALL, data: resetAt }),
  },
}, {
  [SyncEvents.GENERAL.OVERWRITE]: (commit, data) => {
    commit('setWatchStats', data.records)
    commit('setHasHistoricalWatchTimeEstimate', data.records.some(record => record.historyEstimateApplied === true))
    commit('setHistoricalWatchTimePlaybackSpeed', data.adjustment?.defaultSpeed ?? null)
  },
  addWatchTime: 'addWatchTime',
  adjustHistoricalWatchTime: (commit, data) => {
    commit('setWatchStats', data.records)
    commit('setHistoricalWatchTimePlaybackSpeed', data.defaultSpeed)
  },
  [SyncEvents.GENERAL.DELETE_ALL]: 'resetWatchStats',
})

/** @type {DatastoreMethod} Saves a profile and sends it, unless it changed meanwhile */
const savedProfile = { broadcast: (_args, profile) => profile !== null ? upsert(profile) : null }
/** @type {DatastoreMethod} */
const mergedProfile = { broadcast: (_args, profile) => upsert(profile) }

export const profiles = defineDatastoreApi('profile', {
  /** Saves the name, colors, and icon without rewriting subscriptions other windows or sync may have changed */
  updateDetails: {
    run: async (store, [profileId, details]) => (await store.updateDetails(profileId, details)).numAffected,
    broadcast: ([profileId, details], numAffected) => numAffected > 0 ? { event: 'updateDetails', data: { profileId, details } } : null,
    reply: nothing,
  },
  updateChannelSettings: {
    broadcast: ([channel], profileIds) => profileIds.length > 0 ? { event: 'updateChannelSettings', data: { channel, profileIds } } : null,
  },
  batchUpdateChannelSettings: {
    // Explicit undefined overrides reset a setting, which JSON would drop.
    send: (updates, profileIds) => [
      updates.map(({ channelId, settings, updatedAt }) => ({
        channelId,
        updatedAt,
        settings: Object.fromEntries(Object.entries(settings).map(([key, value]) => [
          key, Array.isArray(value) ? [...value] : value
        ]))
      })),
      [...profileIds],
    ],
    options: () => ({ raw: true }),
    broadcast: ([updates], profileIds) => profileIds.length > 0 ? { event: 'updateChannelSettings', data: { updates, profileIds } } : null,
  },
  updateSubscriptionDetails: {
    broadcast: ([channels], { profileIds }) => profileIds.length > 0 ? { event: 'updateSubscriptionDetails', data: { channels, profileIds } } : null,
  },
  saveFromSyncIfUnchanged: savedProfile,
  updateSubscriptionsIfUnchanged: savedProfile,
  updatePlaylistBookmarks: savedProfile,
  mergeBackup: mergedProfile,
  mergeImported: mergedProfile,
}, {
  updateChannelSettings: 'updateChannelSettings',
  updateSubscriptionDetails: 'updateSubscriptionDetails',
  updateDetails: 'updateProfileDetails',
})

/** @param {{ videos?: unknown[] }} playlist */
const largePlaylist = playlist => ({ inWorker: (playlist.videos?.length ?? 0) > LARGE_PLAYLIST_VIDEO_COUNT })

export const playlists = defineDatastoreApi('playlist', {
  upsertIfUnchanged: {
    broadcast: ([playlist], saved) => saved ? upsert(playlist) : null,
  },
  /**
   * Reads what a playlist remembers of its source, so that a window catches up
   * with a save whose broadcast hasn't reached it yet.
   */
  findSourceRead: {},
  updateSortOrder: {
    broadcast: ([_id, sortOrder], saved) => saved ? upsert({ _id, sortOrder }) : null,
  },
  repairMetadata: {
    run: (store, [payload], { broadcast }) => store.repairMetadata(payload, update => {
      broadcast({ event: 'repairMetadata', data: update })
    }),
  },
  update: {
    options: largePlaylist,
    broadcast: ([playlist], saved) => saved ? upsert(playlist) : null,
  },
  reorderVideos: {
    broadcast: ([_id, lastUpdatedAt], videos) => videos ? upsert({ _id, lastUpdatedAt, videos }) : null,
  },
  mergeBackup: {
    options: largePlaylist,
    broadcast: (_args, playlist) => upsert(playlist),
    reply: stringify,
    parse,
  },
}, {
  repairMetadata: 'applyPlaylistMetadataRepairs',
  [SyncEvents.PLAYLISTS.DELETE_ALL_VIDEOS]: 'removeAllVideos',
  [SyncEvents.GENERAL.DELETE_MULTIPLE]: 'removePlaylists',
  [SyncEvents.GENERAL.DELETE_ALL]: 'removeAllPlaylists',
})

export const searchHistory = defineDatastoreApi('search history', {
  mergeImported: {
    broadcast: (_args, entries) => overwrite(entries),
  },
  mergeSynced: {
    validate: ([merge]) => {
      check(merge !== null && typeof merge === 'object' && Array.isArray(merge.entries) && Array.isArray(merge.removals) &&
        merge.removals.every((/** @type {any} */ removal) => typeof removal?.key === 'string' && Number.isFinite(removal?.at)) &&
        Number.isFinite(merge.clearedAt), 'invalid synced search history')
      if (merge.cutoff !== null) checkCutoff(merge.cutoff, 'search history')
    },
    broadcast: (_args, merged) => merged !== null ? overwrite(merged) : null,
  },
  deleteOlderThan: {
    validate: ([cutoff]) => checkCutoff(cutoff, 'search history'),
    // find() sorts the list, as OVERWRITE expects.
    broadcast: (_args, remaining) => remaining !== null ? overwrite(remaining) : null,
  },
})

/** @param {unknown} record */
const isCommentPinRecord = record => normalizeCommentPinRecord(record) !== null

// Personal comment pins, see src/commentPins.js. Other windows reload the pins
// of the videos they show, so the changes need no store mutations.
export const commentPins = defineDatastoreApi('comment pins', {
  find: { reply: stringify, parse },
  findOne: { validate: ([_id]) => check(typeof _id === 'string' && _id !== '', 'invalid comment pins key') },
  upsert: {
    validate: ([record]) => check(isCommentPinRecord(record), 'invalid comment pins'),
    broadcast: (_args, record) => upsert([record]),
  },
  mergeImported: {
    validate: ([records]) => check(Array.isArray(records), 'invalid comment pins'),
    broadcast: (_args, changed) => changed.length > 0 ? upsert(changed) : null,
  },
  removeProfile: {
    validate: ([profileId, profileIds = []]) => check(typeof profileId === 'string' && profileId !== '' &&
      Array.isArray(profileIds) && profileIds.every((/** @type {unknown} */ id) => typeof id === 'string'), 'invalid profile ID'),
    broadcast: (_args, changed) => changed.length > 0 ? upsert(changed) : null,
  },
  deleteAll: {
    broadcast: () => ({ event: SyncEvents.GENERAL.DELETE_ALL }),
    reply: nothing,
  },
})

const SUBSCRIPTION_FEED_CACHE_MUTATIONS = /** @type {Record<string, string>} */ ({
  videos: 'updateVideoCacheByChannel',
  shorts: 'updateShortsCacheByChannel',
  liveStreams: 'updateLiveCacheByChannel',
  communityPosts: 'updatePostsCacheByChannel',
})

export const subscriptionCache = defineDatastoreApi('subscriptionCache', {
  markEntriesAsSeen: {
    broadcast: ([channelId, tab, entries]) => ({ event: 'markEntriesAsSeen', data: { channelId, tab, entries } }),
    reply: nothing,
  },
  markEntriesAsSeenMany: {
    broadcast: ([marks]) => ({ event: 'markEntriesAsSeenMany', data: marks }),
    reply: nothing,
  },
  // Sent in batches by the Electron handlers
  updateFeeds: {
    internal: true,
    run: async (store, [updates], { recordSubscriptionFeedTitles, observeSubscriptionFeedReplacements }) => {
      const replacements = []
      const applied = await store.updateFeeds(updates, replacement => replacements.push(replacement))
      recordSubscriptionFeedTitles(updates.filter((_, index) => applied[index]))
      observeSubscriptionFeedReplacements(replacements)
      return { applied, replacements }
    },
    // The other windows store the entries as the datastore did, which keeps
    // older uploads they may not have, see `keepOlderSubscriptionUploads`.
    broadcast: ([updates], { applied, replacements }) => {
      const saved = updates.filter((_, index) => applied[index])
        .map((update, index) => ({ ...update, entries: replacements[index].stored, stored: true }))
      return saved.length > 0 ? { event: 'updateFeeds', data: saved } : null
    },
    reply: ({ applied }) => applied,
  },
}, {
  markEntriesAsSeen: (commit, data) => commit('markSubscriptionEntriesAsSeenInCache', [data]),
  markEntriesAsSeenMany: 'markSubscriptionEntriesAsSeenInCache',
  updateFeeds: (commit, updates) => {
    for (const update of updates) commit(SUBSCRIPTION_FEED_CACHE_MUTATIONS[update.field], update)
  },
})

// RSS and other platforms' feeds. Writes reach the main process in call order,
// see `createFeedCacheMirror`.
export const feedCache = defineDatastoreApi('feed cache', {
  find: {
    action: DBActions.GENERAL.FIND,
    send: () => undefined,
    // The main process sends each document's stored JSON text, see History.find.
    run: store => store._findSerialized(),
    parse: documents => documents.map(parseStoredDocument),
  },
  write: {
    validate: ([change]) => check(isFeedCacheChange(change), 'invalid feed cache change'),
    broadcast: ([change]) => upsert(change),
    reply: nothing,
  },
  deleteAll: {
    broadcast: () => ({ event: SyncEvents.GENERAL.DELETE_ALL }),
    reply: nothing,
  },
})

/** @param {string} message */
const idList = message => (/** @type {any[]} */ [ids]) => check(isChannelIndexIdList(ids), message)

// Channel pages saved for offline use and searches, see src/channelIndex.js.
// Windows read it for each page, so it needs no syncing between them.
export const channelIndex = defineDatastoreApi('channel index', {
  saveChannel: { validate: ([details]) => check(isChannelIndexChannelWrite(details), 'invalid channel index channel') },
  saveTab: { validate: ([write]) => check(isChannelIndexTabWrite(write), 'invalid channel index tab') },
  savePlaylist: { validate: ([write]) => check(isChannelIndexPlaylistWrite(write), 'invalid channel index playlist') },
  setCrawled: {
    validate: ([channelId, failed, videosOnly]) => check(isChannelIndexId(channelId) && typeof failed === 'boolean' && typeof videosOnly === 'boolean', 'invalid channel index channel'),
  },
  // Large libraries read hundreds of thousands of items at once, which cross
  // IPC and the context bridge far faster as text
  getChannel: { validate: ([channelId]) => check(isChannelIndexId(channelId), 'invalid channel ID'), reply: stringify, parse },
  getChannels: { validate: idList('invalid channel IDs'), reply: stringify, parse },
  getPlaylistCounts: { validate: idList('invalid playlist IDs') },
  findVideos: { validate: idList('invalid channel IDs'), reply: stringify, parse },
  getStats: {},
  deleteAll: {},
})

// The ratings of the YouTube account, see src/accountRatings.js
export const accountRatings = defineDatastoreApi('account ratings', {
  find: { action: DBActions.GENERAL.FIND, send: () => undefined },
  save: {
    validate: ([rating]) => check(isAccountRating(rating), 'invalid account rating'),
    broadcast: ([rating], removed) => upsert({ rating, removed }),
  },
  delete: {
    validate: ([ids]) => check(isAccountRatingIdList(ids), 'invalid account rating IDs'),
    broadcast: ([ids]) => ({ event: SyncEvents.GENERAL.DELETE_MULTIPLE, data: ids }),
    reply: nothing,
  },
  deleteSignIn: {
    validate: ([signInId]) => check(typeof signInId === 'string' && signInId.length > 0 && signInId.length <= 256, 'invalid sign-in ID'),
    broadcast: ([signInId]) => ({ event: SyncEvents.GENERAL.DELETE_ALL, data: signInId }),
    reply: nothing,
  },
})
