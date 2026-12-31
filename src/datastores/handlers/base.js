import { uid } from '@seald-io/nedb/lib/customUtils.js'
import { playlistRepairPatch } from '../../playlistRepair'
import { applyEntryOrder } from '../../orderedItems'
import * as db from '../index'
import { isValidSeparateProfileId } from '../profileDatastoreNames.js'
import { SCOPED_SEEN_MARK_SETTINGS, seenMarksSettingId } from '../../subscriptionSeenMarkSettings.js'
import { canHaveOwnSettings, profileSettingsId } from '../../profileSettings.js'
import { updateSettingIfUnchanged } from '../settingRepair'
import { migrateStoredSettings } from '../settingsMigrations'
import { getSecretCipher } from '../secretCipher'
import { decodeSettings, encodeSetting, migrateSecretSettings } from '../secretSettings'
import { MAIN_PROFILE_ID, PlaylistVideoAddResult } from '../../constants'
import { capHistoryDescription, hasReachedWatchedThreshold, mergeUndatedHistoryRecord, mergeTakeoutHistoryRecord, migrateLegacyHistoryRecord, newestUniqueHistoryRecords } from '../../history'
import { getSearchHistoryEntryKeyFromEntry, mergeSearchHistoryEntries, normalizeSearchHistoryEntry, resolveSearchHistoryEntry, sortSearchHistoryByLastUpdatedAt } from '../../search-history'
import { changedCommentPinRecords, commentPinKeyOwner, nextPinUpdatedAt, normalizeCommentPinRecord } from '../../commentPins.js'
import { createRecommendationStore } from '../recommendations'
import { createSyncSnapshotStore } from '../syncSnapshotStore.js'
import { WATCH_STATS_MIGRATION_ID, findHistoricalAdjustment, findSearchHistory, findWatchStatsDays } from '../backupReaders.js'
import { createSerialQueue } from '../../serialQueue.js'
import { SEEN_VIDEO_MARKS, keepsSeenVideoMark } from '../../subscriptionSeenVideos'
import { applySeenMarkChanges, hasSeenMarkChanges, indexSeenMarks, latestSeenMarkTimestamp, planSeenMarkChanges } from '../../seenMarks'
import { OLDER_UPLOADS_FEED_FIELDS, isOlderCollaborationCheck, keepOlderSubscriptionUploads, keepStoredSubscriptionCollaborations, preserveSubscriptionSeenEntries, subscriptionFeedField } from '../../subscriptionFeedState'
import { SEEN_POST_MARKS } from '../../subscriptionSeenPosts'
import { RSS_FEED_SEEN_ITEM_MARKS, createRssFeedSeenMarks } from '../../renderer/helpers/rssFeedSeenItems'
import { addChannelWatchTime, normalizeChannelWatchTimes, normalizeWatchTimeSource } from '../../renderer/helpers/watchStatsChannels'
import { recordWatchStatsImport, adjustWatchStatsImports } from '../../renderer/helpers/watchStatsImports'
import { mergeBackupHistoryRecord, mergeBackupPlaylist, mergeBackupProfile, mergeImportedProfile, mergeBackupWatchStatsAdjustment, mergeBackupWatchStatsRecord, validateBackupWatchStats, withProfileSeparation } from '../../renderer/helpers/unifiedBackup'
import { processToBeAddedPlaylistVideo } from '../../renderer/helpers/playlists'
import { DEFAULT_PROFILE_ICON } from '../../renderer/helpers/profileIcons'
import { copySubscriptionChannelSettings, getChannelWithUpdatedSettings } from '../../renderer/helpers/subscription-channels'
import { getProfileWithUpdatedSubscriptionDetails } from '../../renderer/helpers/subscription-profile-details'
import { profileSyncSnapshot } from '../../renderer/helpers/profileSyncSnapshot'
import { areJsonValuesEqual } from '../../renderer/helpers/jsonValues.js'
import { MAX_ACCOUNT_RATINGS } from '../../accountRatings.js'
import { assignChannelIndexRanks, renumberChannelIndexRanks, channelDocumentId, channelIndexItemId, channelIndexItemPublished, channelIndexItemTitle, channelIndexLiveState, channelIndexPlaylistVideos, CHANNEL_INDEX_VIDEO_TABS, countChannelIndexPlaylist, findUnlistedVideos, hasCompleteChannelIndexVideos, itemDocumentId, latestChannelIndexUpload, playlistDocumentId } from '../../channelIndex'

const recommendations = createRecommendationStore(db.recommendations)

const HISTORY_WATCHED_STATUS_MIGRATION_ID = 'historyWatchedStatusMigrated'

/** The setting that says when each other one was edited, by setting ID, for sync. */
const SETTING_EDIT_TIMES = 'syncServerSettingUpdatedAt'

// The sync server snapshot is a setting with a datastore of its own, see
// syncSnapshotStore.js. Earlier versions saved it in the settings datastore.
const syncSnapshot = createSyncSnapshotStore(() => db.syncSnapshot, {
  read: async () => (await db.settings.findOneAsync({ _id: 'syncServerSnapshot' }))?.value,
  async remove() {
    await db.settings.removeAsync({ _id: 'syncServerSnapshot' })
    // Returns the pages the setting took to the file system, and empties
    // the write-ahead logs that taking it over filled.
    const compacted = await Promise.allSettled([db.settings.compactDatafileAsync(), db.syncSnapshot.compactDatafileAsync()])
    for (const result of compacted) {
      if (result.status === 'rejected') console.error('Unable to compact the library after moving the sync snapshot', result.reason)
    }
  },
})

class Settings {
  /**
   * Share one queue for complete history-status and subscription-mark edits
   * across Electron windows, so another action cannot split their writes.
   */
  static runSeenStateUpdate = createSerialQueue()
  static migrationPromise = null
  static startupSettingsExcludedIds = ['bounds', 'syncServerSnapshot', 'subscriptionSeenVideos', 'subscriptionSeenPosts']
  static seenMarksQuery = { _id: { $in: ['subscriptionSeenVideos', 'subscriptionSeenPosts'] } }
  // Long enough for startup to reach the read, short enough not to keep an
  // unused copy of the seen marks in memory.
  static prefetchLifetimeMs = 30_000
  static prefetchedStartupSettings = null
  static prefetchedSeenMarks = null
  static seenMarksWriteVersion = 0
  /**
   * The parsed marks of each seen-marks setting, see {@link _savedSeenMarks}
   * @type {Map<string, { value: unknown, byId: Map<string, any>, latest: number }>}
   */
  static seenMarksCache = new Map()

  /**
   * @param {unknown} update
   * @param {string | null} [scope] The separate profile whose marks these are, or null for the shared ones
   */
  static mergeSeenVideos(update, scope = null) {
    return this.runSeenStateUpdate(async () => {
      await this._assertSeenMarksScope(scope)
      return this._mergeSeenVideos(update, scope)
    })
  }

  /**
   * @param {unknown} update
   * @param {string | null} [scope] The separate profile whose marks these are, or null for the shared ones
   */
  static mergeSeenPosts(update, scope = null) {
    return this.runSeenStateUpdate(async () => {
      await this._assertSeenMarksScope(scope)
      return this._mergeSeenMarks(SEEN_POST_MARKS, seenMarksSettingId('subscriptionSeenPosts', scope), (saved) => {
        if (!Array.isArray(update?.posts)) return update
        const seenAt = Math.max(Date.now(), saved.latest + 1)
        return update.posts.map(post => ({ postId: post?.postId, seenAt }))
      })
    })
  }

  /**
   * @param {{ keys: string[], seen: boolean } | unknown} update items marked
   * now, or marks to merge, such as synced ones
   */
  static mergeSeenRssItems(update) {
    return this.runSeenStateUpdate(() => this._mergeSeenMarks(RSS_FEED_SEEN_ITEM_MARKS, 'rssFeedSeenItems', (saved) => {
      if (!Array.isArray(update?.keys)) return update
      const marked = update.keys.map(key => saved.byId.get(key)).filter(entry => entry !== undefined)
      return createRssFeedSeenMarks(marked, update.keys, update.seen === true)
    }))
  }

  /**
   * Seen marks are saved for the shared data or a separate profile that
   * exists. Its data is deleted in the seen-state queue too, so a merge that
   * waited behind the deletion can't open its history again.
   * @param {string | null} scope
   */
  static async _assertSeenMarksScope(scope) {
    if (scope !== null && !await Profiles.isSeparate(scope)) throw new Error('The separate profile is gone')
  }

  /**
   * The parsed marks saved in a seen-marks setting, kept while its saved
   * value stays the same, so a merge doesn't parse the whole list again.
   * @param {import('../../seenMarks').SeenMarkKind<any>} kind
   * @param {string} _id
   */
  static async _savedSeenMarks(kind, _id) {
    const saved = await db.settings.findOneAsync({ _id })
    const cached = this.seenMarksCache.get(_id)
    if (cached && cached.value === saved?.value) return cached
    const byId = indexSeenMarks(kind, saved?.value)
    const marks = { value: saved?.value, byId, latest: latestSeenMarkTimestamp(kind, byId.values()) }
    this.seenMarksCache.set(_id, marks)
    return marks
  }

  /**
   * Merges marks into a seen-marks setting. Runs in the seen-state queue.
   * @param {import('../../seenMarks').SeenMarkKind<any>} kind
   * @param {string} _id
   * @param {(saved: { byId: Map<string, any>, latest: number }) => unknown} incoming the marks to merge
   * @param {(ids: string[]) => Promise<(entry: any) => boolean>} [keepFor] see `planSeenMarkChanges`
   * @returns {Promise<import('../../seenMarks').SeenMarkChanges<any>>}
   */
  static async _mergeSeenMarks(kind, _id, incoming, keepFor) {
    const saved = await this._savedSeenMarks(kind, _id)
    const changes = await planSeenMarkChanges(kind, saved.byId, incoming(saved), keepFor)
    if (!hasSeenMarkChanges(changes)) return changes

    // The list stays one setting, which older versions read, so it is saved
    // whole. Windows only receive the changes.
    const upserts = new Map(changes.upserts.map(entry => [entry[kind.idKey], entry]))
    const removed = new Set(changes.removals.map(entry => entry[kind.idKey]))
    const entries = []
    for (const [id, entry] of saved.byId) {
      if (removed.has(id)) continue
      entries.push(upserts.get(id) ?? entry)
      upserts.delete(id)
    }
    entries.push(...upserts.values())
    const value = JSON.stringify(entries)
    // The cache keeps the previous value if this fails, so the next merge
    // parses the list again in case the write was saved.
    await this.upsert(_id, value)
    applySeenMarkChanges(kind, saved.byId, changes)
    saved.value = value
    saved.latest = Math.max(saved.latest, latestSeenMarkTimestamp(kind, changes.upserts))
    return changes
  }

  /** Runs in the seen-state queue, for a scope that {@link _assertSeenMarksScope} accepted. */
  static _mergeSeenVideos(update, scope = null) {
    // Watched videos leave the list of the profile whose history has them.
    const history = scope === null ? db.history : scopedHandlers(scope).history.db.history
    return this._mergeSeenMarks(SEEN_VIDEO_MARKS, seenMarksSettingId('subscriptionSeenVideos', scope), (saved) => {
      if (!Array.isArray(update?.videos)) return update
      // Allocate local action timestamps inside the shared queue. Renderers
      // may still have identical stale getters while another write is pending.
      const timestamp = Math.max(Date.now(), saved.latest + 1)
      return update.videos.map(video => ({
        videoId: video.videoId,
        isMembersOnly: video.isMembersOnly,
        seenAt: timestamp,
        ...(update.isUnseen === true ? { unseenAt: timestamp } : {})
      }))
    }, async (videoIds) => {
      // Checking every saved mark reads a history record per mark, so that
      // only happens once the list evicts marks, which would otherwise drop
      // recent ones; saved marks were checked when they arrived.
      const historyById = {}
      const records = await history.findAsync({ videoId: { $in: videoIds } }, {
        videoId: 1,
        isWatched: 1,
        isLive: 1,
        isUpcoming: 1,
        premiereTimestamp: 1,
        watchProgress: 1,
        lengthSeconds: 1,
      })
      for (const entry of records) historyById[entry.videoId] = entry
      return keepsSeenVideoMark(historyById)
    })
  }

  /** Keeps a prefetched read in `this[key]` until it is taken or expires. */
  static _holdPrefetch(key, entry) {
    this[key] = entry
    entry.expiry = setTimeout(() => {
      if (this[key] === entry) this[key] = null
    }, this.prefetchLifetimeMs)
    entry.expiry.unref?.()
  }

  static _takePrefetch(key) {
    const entry = this[key]
    this[key] = null
    if (entry) clearTimeout(entry.expiry)
    return entry
  }

  /**
   * Every setting except the listed IDs. On the first read, passes the fetched
   * documents into `migrate()` so cold startup avoids redundant queries when no
   * migrations need to write.
   * @param {string[]} excludedIds
   */
  static async _findExcluding(excludedIds, { useStartupPrefetch = false } = {}) {
    const query = { _id: { $nin: excludedIds } }
    const prefetched = useStartupPrefetch ? this._takePrefetch('prefetchedStartupSettings') : null
    // Documents are stale once a write was queued after their read, which
    // includes the migration's own writes and a write that started it meanwhile.
    let docs = null
    let docsWrites
    if (prefetched) {
      docs = await prefetched.promise.catch(() => null)
      docsWrites = prefetched.writes
    }
    if (!this.migrationPromise) {
      if (docs === null || db.settings.writes !== docsWrites) {
        docsWrites = db.settings.writes
        docs = await db.settings.findAsync(query)
      }
      await this.migrate(db.settings.writes === docsWrites ? docs : null)
    } else {
      await this.migrate()
    }
    if (docs === null || db.settings.writes !== docsWrites) docs = await db.settings.findAsync(query)
    if (docs.some(doc => doc._id === HISTORY_WATCHED_STATUS_MIGRATION_ID && doc.value === true)) {
      History.markWatchedStatusMigrated()
    }
    return decodeSettings(docs, db.settings, this.cipher())
  }

  /**
   * Every setting except the window bounds and the sync server snapshot. The
   * snapshot can take megabytes, and only the sync reads it, with `_findOne`.
   * It has a datastore of its own, but earlier versions saved it here.
   */
  static find() {
    return this._findExcluding(['bounds', 'syncServerSnapshot'])
  }

  /**
   * Starts reading startup settings before App mounts so the SQLite query
   * overlaps with Vue initialization.
   */
  static prefetchStartupSettings() {
    if (this.prefetchedStartupSettings || this.migrationPromise) return
    const writes = db.settings.writes
    // Wrap the cursor thenable in a real Promise so awaiting it later reuses
    // this single read instead of running the query again.
    const promise = Promise.resolve(db.settings.findAsync({ _id: { $nin: this.startupSettingsExcludedIds } }))
    promise.catch(() => {})
    this._holdPrefetch('prefetchedStartupSettings', { writes, promise })
  }

  /**
   * Startup settings without the large seen-mark blobs, which load in parallel
   * with subscriptions instead of delaying settingsReady and tabsReady.
   */
  static findStartupSettings() {
    return this._findExcluding(this.startupSettingsExcludedIds, { useStartupPrefetch: true })
  }

  static prefetchSeenMarks() {
    if (this.prefetchedSeenMarks) return
    const version = this.seenMarksWriteVersion
    const promise = Promise.resolve(db.settings.findAsync(this.seenMarksQuery))
    promise.catch(() => {})
    this._holdPrefetch('prefetchedSeenMarks', { version, promise })
  }

  static async findSeenMarks() {
    const prefetched = this._takePrefetch('prefetchedSeenMarks')
    // A migration that wrote anything may have changed the seen marks too.
    const migrated = await this.migrate()
    if (prefetched && !migrated) {
      const docs = await prefetched.promise.catch(() => null)
      if (docs && prefetched.version === this.seenMarksWriteVersion) return docs
    }
    return db.settings.findAsync(this.seenMarksQuery)
  }

  /** Where secret settings are encrypted, the system's cipher for them. */
  static cipher() {
    return getSecretCipher()
  }

  static migrate(prefetchedDocs = null) {
    this.migrationPromise ??= (async () => {
      const storedMutated = await migrateStoredSettings(db.settings, prefetchedDocs)
      let secretsMutated = false
      try {
        secretsMutated = await migrateSecretSettings(
          db.settings,
          this.cipher(),
          storedMutated ? null : prefetchedDocs
        )
      } catch (error) {
        // Secrets left as they are keep working, and the next start tries again.
        console.error('Unable to migrate saved credentials', error)
      }
      return storedMutated || secretsMutated
    })().catch(error => {
      this.migrationPromise = null
      throw error
    })
    return this.migrationPromise
  }

  static _invalidateSeenMarksPrefetch(_id) {
    if (_id === 'subscriptionSeenVideos' || _id === 'subscriptionSeenPosts') {
      this.seenMarksWriteVersion++
      this._takePrefetch('prefetchedSeenMarks')
    }
  }

  /**
   * What {@link saveTogether} saves at its end, by setting ID, and the settings that it holds.
   * @type {{ ids: Set<string>, values: Map<string, unknown>, editTimes: Record<string, unknown>, writes: Promise<void>[] } | null}
   */
  static held = null
  static lastSaveTogether = Promise.resolve()

  /**
   * Saves the settings `ids` that `run` writes, with their edit times, in one
   * transaction once it ends, so that a stop of the app leaves all or none of
   * them saved, and hundreds of them take one disk sync. If `run` fails, none
   * is saved. Until then, `_findOne` answers with them. Other settings that the
   * user changes meanwhile, and their edit times, are saved right away as usual.
   * @template T
   * @param {string[]} ids
   * @param {() => Promise<T>} run
   * @returns {Promise<T>}
   */
  static saveTogether(ids, run) {
    const saving = this.lastSaveTogether.then(async () => {
      await this.migrate()
      const editTimes = (await this._findOne(SETTING_EDIT_TIMES))?.value ?? {}
      const held = this.held = { ids: new Set(ids), values: new Map(), editTimes, writes: [] }
      try {
        const result = await run()
        await this._saveHeld(held)
        return result
      } finally {
        this.held = null
      }
    })
    this.lastSaveTogether = saving.catch(() => {})
    return saving
  }

  static async _saveHeld({ values, writes }) {
    const saved = new Map()
    let writeCount
    do {
      writeCount = writes.length
      await Promise.allSettled(writes)
      const unsaved = [...values].filter(([_id, value]) => !saved.has(_id) || saved.get(_id) !== value)
      if (unsaved.length > 0) {
        await db.settings.replaceManyAsync(await Promise.all(unsaved.map(([_id, value]) => encodeSetting(_id, value, this.cipher()))))
        for (const [_id, value] of unsaved) saved.set(_id, value)
      }
      // The user can change a setting during the transaction.
    } while (writes.length > writeCount)
  }

  static async _hold(held, _id, value) {
    if (_id === SETTING_EDIT_TIMES) {
      const others = {
        ...Object.fromEntries(Object.entries(held.editTimes).filter(([settingId]) => held.ids.has(settingId))),
        ...Object.fromEntries(Object.entries(value).filter(([settingId]) => !held.ids.has(settingId))),
      }
      if (!areJsonValuesEqual(others, held.editTimes)) {
        await this._save(_id, others)
        held.editTimes = others
      }
    }
    held.values.set(_id, value)
  }

  static async upsert(_id, value) {
    if (_id === 'syncServerSnapshot') return syncSnapshot.write(value)
    const held = this.held
    if (held !== null && (held.ids.has(_id) || _id === SETTING_EDIT_TIMES)) {
      const write = this._hold(held, _id, value)
      held.writes.push(write)
      return write
    }
    return this._save(_id, value)
  }

  static async _save(_id, value) {
    this._invalidateSeenMarksPrefetch(_id)
    await this.migrate()
    const encoded = await encodeSetting(_id, value, this.cipher())
    // A prefetch started while this waited read the marks before this write.
    this._invalidateSeenMarksPrefetch(_id)
    return db.settings.updateAsync({ _id }, encoded, { upsert: true })
  }

  static _updateIfUnchanged(_id, expectedValue, value) {
    this._invalidateSeenMarksPrefetch(_id)
    return updateSettingIfUnchanged(db.settings, _id, expectedValue, value)
  }

  // ******************** //
  // Unique Electron main process handlers
  static _findAppReadyRelatedSettings() {
    return db.settings.findAsync({
      _id: {
        $in: [
          'disableSmoothScrolling',
          'useProxy',
          'proxyProtocol',
          'proxyHostname',
          'proxyPort',
          'backendFallback',
          'backendPreference',
          'useTrayIcon',
          'hideToTrayOnClose',
          'hideToTrayOnMinimize',
          'iconPack',
          'showTaskbarMediaButtons',
          'notificationMode',
          'thumbnailPreference',
          'blurThumbnails',
          'baseTheme',
          'systemDarkTheme',
          'systemLightTheme',
          'materialSeedColor',
          'bounds',
          'hideStartupSplash',
          'customTitleBar',
          'startupBehavior'
        ]
      }
    })
  }

  static async _findOne(_id) {
    if (_id === 'syncServerSnapshot') return { _id, value: await syncSnapshot.read() }
    if (this.held?.values.has(_id)) return { _id, value: this.held.values.get(_id) }
    const doc = await db.settings.findOneAsync({ _id })
    if (!doc) return null
    return (await decodeSettings([doc], db.settings, this.cipher()))[0] ?? null
  }

  static _updateBounds(value) {
    return db.settings.updateAsync({ _id: 'bounds' }, { _id: 'bounds', value }, { upsert: true })
  }
  // ******************** //
}

// Records are replaced by video ID. A cached or duplicate record can carry
// another document's `_id`, which the datastore refuses to change, so keep the stored one.
function historyReplacement(record) {
  const { _id, ...fields } = migrateLegacyHistoryRecord(record)
  return fields
}

// Bounds each transaction and, on mobile, each bridge message.
const HISTORY_UPDATE_BATCH_SIZE = 100
// Imports write whole records without reading them back, so more fit in one.
const HISTORY_IMPORT_BATCH_SIZE = 1000

/** Whether two records hold the same fields, in any order. */
function isSameRecord(record, other) {
  if (other === undefined) return false
  const keys = Object.keys(record)
  return keys.length === Object.keys(other).length &&
    keys.every(key => Object.hasOwn(other, key) && JSON.stringify(record[key]) === JSON.stringify(other[key]))
}

/**
 * Applies history updates in batches, each committed in one transaction.
 * @param {import('../sqlite.js').SqliteDatastore} store
 * @param {{ query: object, update: object, options?: object }[]} updates
 * @returns {Promise<({ numAffected: number, affectedDocuments: unknown } | { error: Error })[]>}
 *   each update's result, or its error, which is also every update's in a batch that could not be saved
 */
async function updateHistoryRecords(store, updates) {
  const results = []
  for (let index = 0; index < updates.length; index += HISTORY_UPDATE_BATCH_SIZE) {
    const batch = updates.slice(index, index + HISTORY_UPDATE_BATCH_SIZE)
    try {
      results.push(...await store.updateManyAsync(batch))
    } catch (error) {
      results.push(...batch.map(() => ({ error })))
    }
  }
  return results
}

function throwHistoryUpdateError(results) {
  const failed = results.find(result => result.error)
  if (failed) throw failed.error
}

// History, watch stats, playlists and search history are kept per data scope:
// the shared one, or a separate profile's (see `scopedHandlers`). Their methods
// reach the datastores through `this.db`, which each scope's subclass replaces.

class History {
  static db = db
  static get recommendations() { return recommendations }
  /** The separate profile whose data this is, or null for the shared data */
  static scope = null
  static migrationPromise = null

  static async find() {
    await this.migrateWatchedStatus()
    // Queue the read with the writes, so none can land on a duplicate that is
    // about to be removed.
    return Settings.runSeenStateUpdate(async () => {
      // Keep the newest record of each video so updates by video ID and the
      // cache agree on one document.
      const { records, duplicateIds } = newestUniqueHistoryRecords(await this.db.history.findAsync({}))
      if (duplicateIds.length > 0) await this.db.history.removeAsync({ _id: { $in: duplicateIds } }, { multi: true })
      return records
    })
  }

  static async findByVideoIds(videoIds) {
    if (!Array.isArray(videoIds) || videoIds.length === 0) return []
    const uniqueIds = [...new Set(videoIds.filter(id => typeof id === 'string' && id.length > 0))]
    if (uniqueIds.length === 0) return []
    await this.migrateWatchedStatus()
    const { records } = newestUniqueHistoryRecords(await this.db.history.findAsync({ videoId: { $in: uniqueIds } }))
    return records
  }

  // ******************** //
  // Unique Electron main process handlers
  /**
   * Every record as its stored JSON text, unsorted. The renderer parses and
   * sorts them with `newestUniqueHistoryRecords` and asks for `find` to
   * remove duplicates, so this process never builds the records.
   */
  static async _findSerialized() {
    await this.migrateWatchedStatus()
    return Settings.runSeenStateUpdate(() => this.db.history.findSerializedAsync())
  }

  /**
   * Whether any profile's history holds the video, for leaving out its upload
   * notification. Notifications cover the channels of every profile.
   */
  static _includesInAnyScope(videoId) {
    return everyScopeHistory(async datastore => (await datastore.countAsync({ videoId })) > 0)
      .then(results => results.includes(true))
  }
  // ******************** //

  /**
   * The videos watched since `since` in every profile's history, for leaving
   * out their upload notifications and automatic downloads. Each history gives
   * its newest `limit`.
   * @param {number} since
   * @param {number} limit
   * @param {string | null} [skippedScope] a data scope whose history the caller
   *   already has, which then is not read: reading a whole history takes seconds
   * @returns {Promise<object[]>} the fields that tell whether each counts as watched
   */
  static async findRecentlyWatchedInEveryScope(since, limit, skippedScope = undefined) {
    return (await everyScopeHistory(datastore => datastore
      .findAsync({ timeWatched: { $gte: since } }, {
        _id: 0,
        videoId: 1,
        timeWatched: 1,
        isWatched: 1,
        watchProgress: 1,
        lengthSeconds: 1,
        isLive: 1,
        isUpcoming: 1,
        premiereTimestamp: 1,
      })
      .sort({ timeWatched: -1 })
      .limit(limit),
    skippedScope)).flat()
  }

  static updateSubscriptionState({ records = [], unseenVideo, metadata, acknowledgedRepairs }) {
    return Settings.runSeenStateUpdate(async () => {
      // The deletion of a separate profile may have run first in this queue.
      await Settings._assertSeenMarksScope(this.scope)
      const updatedRecords = []
      if (acknowledgedRepairs || metadata) {
        const updates = acknowledgedRepairs
          // Only clear the repair that reached the server. Another repair or
          // deletion while an upload was pending must remain untouched.
          ? acknowledgedRepairs.map(repair => ({
              query: { videoId: repair.videoId, lengthSeconds: repair.lengthSeconds, pendingDurationRepair: repair.pendingDurationRepair },
              update: { $unset: { pendingDurationRepair: true } },
            }))
          : metadata.flatMap(patch => {
              const fields = {}
              for (const key of ['title', 'author', 'authorId', 'authorThumbnail', 'description', 'published', 'lengthSeconds', 'isLive', 'liveNow', 'isUpcoming', 'pendingDurationRepair']) {
                if (patch[key] !== undefined) fields[key] = patch[key]
              }
              if (fields.description !== undefined) fields.description = capHistoryDescription(fields.description)
              return Object.keys(fields).length === 0 ? [] : [{ query: { videoId: patch.videoId }, update: { $set: fields } }]
            })
        let failedCount = 0
        const results = await updateHistoryRecords(this.db.history, updates.map(update => ({ ...update, options: { returnUpdatedDocs: true } })))
        for (const { error, affectedDocuments } of results) {
          if (error) {
            console.error(error)
            failedCount++
          } else if (affectedDocuments) {
            updatedRecords.push(affectedDocuments)
          }
        }
        return { records: updatedRecords, seenVideos: null, failedCount }
      }
      if (unseenVideo) {
        const { affectedDocuments } = await this.db.history.updateAsync(
          { videoId: unseenVideo.videoId },
          { $set: { isWatched: false } },
          { returnUpdatedDocs: true }
        )
        if (affectedDocuments) updatedRecords.push(affectedDocuments)
      } else {
        const results = await updateHistoryRecords(this.db.history, records.map(record => {
          const migratedRecord = historyReplacement(record)
          return { query: { videoId: migratedRecord.videoId }, update: migratedRecord, options: { upsert: true, returnUpdatedDocs: true } }
        }))
        throwHistoryUpdateError(results)
        // One by one, as spreading a very large history into a call throws
        for (const result of results) updatedRecords.push(result.affectedDocuments)
      }

      let seenVideos = null
      try {
        if (unseenVideo) {
          seenVideos = await Settings._mergeSeenVideos({ videos: [unseenVideo], isUnseen: true }, this.scope)
        } else {
          const watchedById = new Map(updatedRecords.filter(record => record.isWatched === true)
            .map(record => [record.videoId, record]))
          if (watchedById.size > 0) {
            const { byId } = await Settings._savedSeenMarks(SEEN_VIDEO_MARKS, seenMarksSettingId('subscriptionSeenVideos', this.scope))
            const videos = [...watchedById.keys()].map(videoId => byId.get(videoId))
              .filter(mark => mark?.unseenAt >= mark?.seenAt)
              .map(mark => ({
                videoId: mark.videoId,
                isMembersOnly: watchedById.get(mark.videoId).isMembersOnly === true
              }))
            if (videos.length > 0) seenVideos = await Settings._mergeSeenVideos({ videos }, this.scope)
          }
        }
      } catch (error) {
        // History already persisted. Return it even if the subscription mark
        // fails, so caches and bulk-action results still reflect the write.
        console.error(error)
      }
      return { records: updatedRecords, seenVideos }
    })
  }

  static upsert(record) {
    const migratedRecord = historyReplacement(record)
    return Settings.runSeenStateUpdate(() => this.db.history.updateAsync({ videoId: migratedRecord.videoId }, migratedRecord, { upsert: true }))
  }

  /**
   * Merges restored history records with the saved ones. Reading and writing in
   * the history queue keeps playback, sync and other windows from saving a change
   * in between that the merge would then overwrite.
   * @param {object[]} records
   * @returns {Promise<object[]>} the merged records as saved
   */
  static mergeBackup(records) {
    return this._mergeRecords(records, mergeBackupHistoryRecord)
  }

  /**
   * Merges imported records with the saved ones when they are written, so a
   * watch another window records during the import is kept.
   * @param {object[]} records
   * @param {'replace' | 'takeout' | 'undated'} rule whether imported records replace saved ones or only fill what they lack
   * @returns {Promise<object[]>} the saved records
   */
  static importRecords(records, rule) {
    const merge = { takeout: mergeTakeoutHistoryRecord, undated: mergeUndatedHistoryRecord }[rule] ?? ((_current, imported) => imported)
    return this._mergeRecords(records, merge)
  }

  static _mergeRecords(records, merge) {
    return Settings.runSeenStateUpdate(() => this._mergeRecordsNow(records, merge))
  }

  static async _mergeRecordsNow(records, merge) {
    // Of a video stored twice, only the record that `find` keeps may be written.
    const stored = await this.db.history.findAsync({ videoId: { $in: records.map(record => record.videoId) } })
    const saved = new Map(newestUniqueHistoryRecords(stored).records.map(record => [record.videoId, record]))
    const merged = new Map()
    for (const record of records) {
      merged.set(record.videoId, merge(merged.get(record.videoId) ?? saved.get(record.videoId), record))
    }
    const replacements = [...merged.values()].map(historyReplacement)
    // Importing a backup again, or finishing an interrupted import, changes few records.
    const changed = replacements
      .map(record => ({ ...record, _id: saved.get(record.videoId)?._id ?? uid(16) }))
      .filter(record => !isSameRecord(record, saved.get(record.videoId)))
      // Rows are stored by ID, so writing them in that order fills one page after the other.
      .sort((a, b) => a._id < b._id ? -1 : 1)
    const results = []
    for (let index = 0; index < changed.length; index += HISTORY_IMPORT_BATCH_SIZE) {
      const batch = changed.slice(index, index + HISTORY_IMPORT_BATCH_SIZE)
      try {
        await this.db.history.replaceManyAsync(batch)
      } catch {
        // A record that cannot be stored must not keep the others out.
        results.push(...await updateHistoryRecords(this.db.history, batch.map(record => ({
          query: { _id: record._id }, update: record, options: { upsert: true },
        }))))
      }
    }
    throwHistoryUpdateError(results)
    return replacements
  }

  static overwrite(records) {
    // A queued sync must not insert a record between the removal and insertion.
    return Settings.runSeenStateUpdate(async () => {
      const migratedRecords = records.map(migrateLegacyHistoryRecord)
      const retained = new Set(migratedRecords.map(record => record.videoId))
      const removed = (await this.db.history.findAsync({}, { videoId: 1 })).map(record => record.videoId).filter(id => !retained.has(id))

      // One transaction, so an invalid imported record keeps the saved history
      await this.db.history.replaceAllAsync(migratedRecords)
      if (removed.length) await this.recommendations.remove(removed)
    })
  }

  static applySyncChanges(changes) {
    // Writes that can create a record share this queue, so none can store a
    // video between the lookup below and the insertion.
    return Settings.runSeenStateUpdate(() => this._applySyncChanges(changes))
  }

  static async _applySyncChanges({ insertions, updates, deletions }) {
    if (deletions.length > 0) {
      await this.recommendations.remove(deletions)
      await this.db.history.removeAsync({ videoId: { $in: deletions } }, { multi: true })
    }
    // Playback can store a video while the merge waits on the server. Update
    // it instead of inserting a duplicate, unless it was watched more recently.
    const insertionIds = insertions.map(record => record.videoId)
    const stored = insertionIds.length > 0
      ? new Map((await this.db.history.findAsync({ videoId: { $in: insertionIds } }, { videoId: 1, timeWatched: 1 }))
          .map(record => [record.videoId, record.timeWatched]))
      : new Map()
    // Progress-only records have no watch time, so a synced record replaces them.
    const skipped = new Set(insertions
      .filter(record => Number.isFinite(stored.get(record.videoId)) && !(record.timeWatched > stored.get(record.videoId)))
      .map(record => record.videoId))
    const migratedInsertions = insertions.filter(record => !stored.has(record.videoId)).map(historyReplacement)
    const migratedUpdates = [
      ...updates,
      ...insertions.filter(record => stored.has(record.videoId) && !skipped.has(record.videoId)),
    ].map(historyReplacement)
    throwHistoryUpdateError(await updateHistoryRecords(this.db.history, migratedUpdates.map(record => ({
      query: { videoId: record.videoId }, update: record, options: { upsert: true },
    }))))
    if (migratedInsertions.length > 0) {
      await this.db.history.insertAsync(migratedInsertions)
    }
    // Caches must keep the newer stored records too.
    return [...skipped]
  }

  static markWatchedStatusMigrated() {
    this.migrationPromise ??= Promise.resolve()
  }

  static migrateWatchedStatus() {
    // A separate profile's history only ever holds migrated records.
    if (this.scope !== null) return Promise.resolve()
    this.migrationPromise ??= this._migrateWatchedStatus().catch(error => {
      this.migrationPromise = null
      throw error
    })
    return this.migrationPromise
  }

  static async _migrateWatchedStatus() {
    // `isWatched` isn't indexed, so the lookup below is a full collection scan
    // that history loading blocks on. Once every record has been migrated the
    // answer can never change, so record that and skip the scan on later runs.
    //
    // Skipping it later is safe even though `updateLastViewedPlaylist` can upsert a
    // record without the field: such a record has no `lengthSeconds`, so the
    // migration would only ever have derived `isWatched: false` for it, and
    // `isHistoryEntryWatched` falls back to the same threshold when the field
    // is absent. Every path that writes a full record (`upsert`, `overwrite`,
    // `applySyncChanges`) migrates it inline, so a legacy-shaped record can no
    // longer appear after this point either.
    const migrationMarker = await db.settings.findOneAsync({ _id: HISTORY_WATCHED_STATUS_MIGRATION_ID })
    if (migrationMarker?.value === true) {
      return
    }

    const records = await this.db.history.findAsync({ isWatched: { $exists: false } })
    throwHistoryUpdateError(await updateHistoryRecords(this.db.history, records.map(record => {
      const migratedRecord = migrateLegacyHistoryRecord(record)
      const updates = { isWatched: migratedRecord.isWatched }

      if (migratedRecord.watchProgress !== record.watchProgress) {
        updates.watchProgress = migratedRecord.watchProgress
      }

      if (migratedRecord.isLive !== record.isLive) {
        updates.isLive = migratedRecord.isLive
      }

      return { query: { _id: record._id }, update: { $set: updates } }
    })))

    if (records.length > 0) {
      await this.db.history.compactDatafileAsync()
    }

    await db.settings.updateAsync(
      { _id: HISTORY_WATCHED_STATUS_MIGRATION_ID },
      { _id: HISTORY_WATCHED_STATUS_MIGRATION_ID, value: true },
      { upsert: true }
    )
  }

  static updateWatchProgress(videoId, watchProgress) {
    return Settings.runSeenStateUpdate(() => this.db.history.updateAsync({ videoId }, { $set: { watchProgress } }))
  }

  static updateLastViewedPlaylist(videoId, lastViewedPlaylistId, lastViewedPlaylistType, lastViewedPlaylistItemId) {
    return Settings.runSeenStateUpdate(() => this.db.history.updateAsync({ videoId }, { $set: { lastViewedPlaylistId, lastViewedPlaylistType, lastViewedPlaylistItemId } }, { upsert: true }))
  }

  static unsetLastViewedPlaylistForVideos(videoIds, lastViewedPlaylistId) {
    return this.db.history.updateAsync(
      {
        videoId: { $in: videoIds },
        lastViewedPlaylistId: lastViewedPlaylistId
      },
      { $unset: { lastViewedPlaylistId: '', lastViewedPlaylistType: '', lastViewedPlaylistItemId: '' } },
      { multi: true }
    )
  }

  static unsetLastViewedPlaylists(lastViewedPlaylistIds) {
    return this.db.history.updateAsync(
      {
        lastViewedPlaylistId: { $in: lastViewedPlaylistIds }
      },
      { $unset: { lastViewedPlaylistId: '', lastViewedPlaylistType: '', lastViewedPlaylistItemId: '' } },
      { multi: true }
    )
  }

  static delete(videoId) {
    // Queue with the history writes, so an earlier pending upsert cannot recreate the record.
    return Settings.runSeenStateUpdate(async () => {
      await this.recommendations.remove([videoId])
      return this.db.history.removeAsync({ videoId })
    })
  }

  /**
   * Saves the recording of a live stream that ended and removes the stream's
   * record. Nothing happens once the record was removed, watched again, or
   * played on since it was read, as the recording would get an older position.
   * @param {{ videoId: string, timeWatched: number, watchProgress?: number }} stream the record as it was read
   * @param {object | null} recording the record to save, merged with a saved one
   * @param {number} [nextTimeWatched] the watch time of the channel's next stream, when that took over the
   *   record, which then stays
   * @returns {Promise<{ insertions: [], updates: object[], deletions: string[] }>} what changed
   */
  static moveLiveStream({ videoId, timeWatched, watchProgress }, recording, nextTimeWatched) {
    return Settings.runSeenStateUpdate(async () => {
      const [stored] = await this.db.history.findAsync({ videoId })
      const isCurrent = nextTimeWatched === undefined
        ? stored?.timeWatched === timeWatched && stored.watchProgress === watchProgress
        : stored?.timeWatched === nextTimeWatched
      if (!isCurrent) return { insertions: [], updates: [], deletions: [] }
      const updates = recording ? await this._mergeRecordsNow([recording], mergeBackupHistoryRecord) : []
      const deletions = nextTimeWatched === undefined ? [videoId] : []
      if (deletions.length > 0) {
        try {
          await this.recommendations.remove(deletions)
          await this.db.history.removeAsync({ videoId })
        } catch (error) {
          // The recording is saved, which the windows have to know. The next check removes the record.
          console.error(error)
          return { insertions: [], updates, deletions: [] }
        }
      }
      return { insertions: [], updates, deletions }
    })
  }

  static deleteOlderThan(cutoff, excludedVideoIds = []) {
    // Queue with the history writes, so a video watched again meanwhile isn't removed.
    return Settings.runSeenStateUpdate(async () => {
      const excluded = new Set(excludedVideoIds)
      const matched = (await this.db.history.findFieldsAsync({ timeWatched: { $lt: cutoff } }, ['_id', 'videoId']))
        .filter(([, videoId]) => !excluded.has(videoId))
      const recordIds = matched.map(([id]) => id)
      const videoIds = matched.map(([, videoId]) => videoId)
      if (videoIds.length === 0) return videoIds
      // A video with a newer record than the removed ones stays in history.
      // Found before removing anything, so a failed step can be retried.
      const removedRecords = new Set(recordIds)
      const surviving = new Set((await this.db.history.findAsync({ videoId: { $in: videoIds } }, { _id: 1, videoId: 1 }))
        .filter(record => !removedRecords.has(record._id))
        .map(record => record.videoId))
      const listed = new Set()
      const removedVideoIds = videoIds.filter(videoId => !surviving.has(videoId) && !listed.has(videoId) && listed.add(videoId))
      if (removedVideoIds.length > 0) await this.recommendations.remove(removedVideoIds)
      await this.db.history.removeAsync({ _id: { $in: recordIds } }, { multi: true })
      return removedVideoIds
    })
  }

  static deleteAll() {
    return Settings.runSeenStateUpdate(async () => {
      await this.recommendations.reset()
      return this.db.history.removeAsync({}, { multi: true })
    })
  }
}

class WatchStats {
  static db = db
  static get History() { return History }
  static migrationId = WATCH_STATS_MIGRATION_ID
  static defaultChannelKey = '__default__'
  static runWrite = createSerialQueue()

  static find() {
    return findWatchStatsDays(this.db.watchStats)
  }

  static mergeBackup(backup) {
    validateBackupWatchStats(backup)
    return this.runWrite(async () => {
      const currentRecords = await this.find()
      const currentAdjustment = await this.getHistoricalAdjustment()
      const byDate = new Map(currentRecords.map(record => [record.date, record]))
      for (const imported of backup.records) {
        byDate.set(imported.date, mergeBackupWatchStatsRecord(byDate.get(imported.date), imported))
      }
      const retainedCurrent = currentRecords.filter(record => byDate.get(record.date) === record)
      const retainedImported = backup.records.filter(record => byDate.get(record.date) === record)
      const adjustment = mergeBackupWatchStatsAdjustment(
        retainedCurrent, currentAdjustment, retainedImported, backup.adjustment
      )
      const currentByDate = new Map(currentRecords.map(record => [record.date, record]))
      // Importing the same backup again adds no time, and nothing to remember.
      const addsTime = backup.records.some(({ date }) => byDate.get(date).seconds > (currentByDate.get(date)?.seconds ?? 0))
      const importId = uid(16)
      for (const imported of backup.records) {
        const { date } = imported
        const current = currentByDate.get(date)
        const merged = byDate.get(date)
        if (addsTime) byDate.set(date, recordWatchStatsImport(merged, current, imported, importId, backup.device))
        else if (merged === imported) byDate.set(date, { ...imported, imports: current?.imports })
      }
      const records = [...byDate.values()]
      // Imported ids could match another stored document, so days keep their
      // stored id and new ones get their own.
      const changed = records
        .filter(record => record !== currentByDate.get(record.date))
        .map(record => ({ ...record, _id: currentByDate.get(record.date)?._id ?? uid(16) }))
      await this.db.watchStats.replaceManyAsync([
        ...changed,
        { _id: this.migrationId, completedAt: Date.now(), hadEstimates: records.some(record => record.historyEstimateApplied === true), adjustment },
      ])
      this.migrationPromise = null
      return { records, adjustment }
    })
  }

  /**
   * @param {string} date
   * @param {number} seconds zero only marks the source's video as completed
   * @param {unknown} [source] the channel and video that were playing
   */
  static addWatchTime(date, seconds, source = null) {
    const attribution = normalizeWatchTimeSource(source)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(seconds) || seconds < 0) {
      return Promise.reject(new Error('watch stats: invalid watch time'))
    }
    if (!attribution) {
      return seconds > 0
        ? this.runWrite(() => this.db.watchStats.updateAsync({ date }, { $inc: { seconds }, $set: { date } }, { upsert: true }))
        : Promise.resolve()
    }
    // Writes run one at a time, so the channels read here stay current.
    return this.runWrite(async () => {
      const record = await this.db.watchStats.findOneAsync({ date })
      // Completing a video does not start a day without watch time.
      if (!record && seconds === 0) return
      const channels = addChannelWatchTime(normalizeChannelWatchTimes(record?.channels), seconds, attribution)
      await this.db.watchStats.updateAsync({ date }, { $inc: { seconds }, $set: { date, channels } }, { upsert: true })
    })
  }

  static async _addHistoricalWatchTime(date, secondsByChannel) {
    const existingRecord = await this.db.watchStats.findOneAsync({ date })
    if (existingRecord?.historyEstimateApplied) { return true }

    const historyEstimateSeconds = Object.values(secondsByChannel)
      .reduce((total, seconds) => total + seconds, 0)

    await this.db.watchStats.updateAsync(
      { date },
      {
        $inc: { seconds: historyEstimateSeconds },
        $set: {
          date,
          historyEstimateApplied: true,
          historyEstimateSeconds,
          historyAdjustedSeconds: historyEstimateSeconds,
          historyEstimateByChannel: secondsByChannel,
        }
      },
      { upsert: true }
    )
    return true
  }

  static getHistoricalAdjustment() {
    return findHistoricalAdjustment(this.db.watchStats)
  }

  static _getEstimatedSeconds(record) {
    const lengthSeconds = Number(record.lengthSeconds)
    const watchProgress = Number(record.watchProgress)

    let seconds = Number.isFinite(watchProgress) ? watchProgress : 0
    const reachedLegacyWatchedThreshold = hasReachedWatchedThreshold(watchProgress, lengthSeconds)

    if ((record.isWatched === true || reachedLegacyWatchedThreshold) && lengthSeconds > 0) {
      seconds = lengthSeconds
    } else if (Number.isFinite(lengthSeconds)) {
      seconds = Math.min(seconds, lengthSeconds)
    }

    return seconds > 0 ? seconds : 0
  }

  static async _getHistoryEstimates() {
    const history = await this.db.history.findAsync({})
    const estimatesByDate = new Map()

    for (const record of history) {
      const timestamp = Number(record.timeWatched)
      if (!Number.isFinite(timestamp)) { continue }

      const seconds = this._getEstimatedSeconds(record)
      if (seconds === 0) { continue }

      const watchedAt = new Date(timestamp)
      const date = [
        watchedAt.getFullYear(),
        String(watchedAt.getMonth() + 1).padStart(2, '0'),
        String(watchedAt.getDate()).padStart(2, '0'),
      ].join('-')
      const channelId = record.authorId || this.defaultChannelKey
      const secondsByChannel = estimatesByDate.get(date) ?? {}
      secondsByChannel[channelId] = (secondsByChannel[channelId] ?? 0) + seconds
      estimatesByDate.set(date, secondsByChannel)
    }

    return estimatesByDate
  }

  static adjustHistoricalWatchTime(defaultSpeed, channelPlaybackSpeeds = {}) {
    return this.runWrite(() => this._adjustHistoricalWatchTime(defaultSpeed, channelPlaybackSpeeds))
  }

  static async _adjustHistoricalWatchTime(defaultSpeed, channelPlaybackSpeeds = {}) {
    const normalizedDefaultSpeed = Number(defaultSpeed)
    if (!Number.isFinite(normalizedDefaultSpeed) || normalizedDefaultSpeed <= 0) {
      throw new Error('watch stats: invalid historical playback speed')
    }

    const migration = await this.db.watchStats.findOneAsync({ _id: this.migrationId })
    if (!migration?.hadEstimates) {
      throw new Error('watch stats: no historical estimate to adjust')
    }

    const normalizedChannelSpeeds = Object.fromEntries(
      Object.entries(channelPlaybackSpeeds)
        .map(([channelId, speed]) => [channelId, Number(speed)])
        .filter(([, speed]) => Number.isFinite(speed) && speed > 0)
    )
    const records = await this.db.watchStats.findAsync({ historyEstimateApplied: true })
    const adjusted = []

    for (const record of records) {
      const secondsByChannel = record.historyEstimateByChannel ?? {}
      const reconstructedSeconds = Object.values(secondsByChannel)
        .reduce((total, seconds) => total + seconds, 0)
      const baselineSeconds = Number(record.historyEstimateSeconds) || reconstructedSeconds
      // Every release saved the imported time with the record. An edited backup can lack
      // it, and then nothing tells it from the time recorded while watching.
      if (!baselineSeconds) continue
      const previousAdjustedSeconds = Number(record.historyAdjustedSeconds) || baselineSeconds

      if (reconstructedSeconds < baselineSeconds) {
        secondsByChannel[this.defaultChannelKey] = (secondsByChannel[this.defaultChannelKey] ?? 0) +
          baselineSeconds - reconstructedSeconds
      }

      const adjustedSeconds = Object.entries(secondsByChannel).reduce((total, [channelId, seconds]) => {
        const speed = normalizedChannelSpeeds[channelId] ?? normalizedDefaultSpeed
        return total + seconds / speed
      }, 0)
      const seconds = Math.max(0, Number(record.seconds) - previousAdjustedSeconds + adjustedSeconds)

      adjusted.push({
        ...adjustWatchStatsImports(record, (adjustedSeconds - previousAdjustedSeconds) / baselineSeconds),
        seconds,
        historyEstimateSeconds: baselineSeconds,
        historyAdjustedSeconds: adjustedSeconds,
        historyEstimateByChannel: secondsByChannel,
      })
    }

    const adjustment = { defaultSpeed: normalizedDefaultSpeed, updatedAt: Date.now() }
    await this.db.watchStats.replaceManyAsync([...adjusted, { ...migration, adjustment }])

    return { records: await this.find(), ...adjustment }
  }

  static deleteAll() {
    return this.runWrite(() => this._deleteAll())
  }

  static async _deleteAll() {
    await this.db.watchStats.removeAsync({ date: { $exists: true } }, { multi: true })
    await this.db.watchStats.updateAsync(
      { _id: this.migrationId },
      { $set: { hadEstimates: false, adjustment: null } },
      { upsert: true }
    )
    this.migrationPromise = null
  }

  static migrateHistory() {
    this.migrationPromise ??= this.runWrite(() => this._migrateHistory()).catch(error => {
      this.migrationPromise = null
      throw error
    })
    return this.migrationPromise
  }

  static async _migrateHistory() {
    const alreadyMigrated = await this.db.watchStats.findOneAsync({ _id: this.migrationId })
    if (alreadyMigrated) { return alreadyMigrated.hadEstimates === true }

    await this.History.migrateWatchedStatus()

    const secondsByDate = await this._getHistoryEstimates()

    let hadEstimates = false
    for (const [date, secondsByChannel] of secondsByDate) {
      const imported = await this._addHistoricalWatchTime(date, secondsByChannel)
      hadEstimates ||= imported
    }

    await this.db.watchStats.insertAsync({
      _id: this.migrationId,
      completedAt: Date.now(),
      hadEstimates,
      adjustment: null,
    })
    return hadEstimates
  }
}

/**
 * Saves a record merged with the stored one, retrying when another window
 * changes or creates it between reading and writing.
 * @param {object} datastore
 * @param {string} _id
 * @param {(current: object | null) => { record: object, unchanged: () => boolean }} merge
 *   `unchanged` is a `$where` test that the stored record still equals `current`
 * @returns {Promise<object>} the saved record
 */
async function saveRestoredRecord(datastore, _id, merge) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await datastore.findOneAsync({ _id })
    const { record, unchanged } = merge(current)
    if (current === null) {
      try {
        await datastore.insertAsync(record)
        return record
      } catch (error) {
        if (error?.errorType !== 'uniqueViolated') throw error
        continue
      }
    }
    const { numAffected } = await datastore.updateAsync({ _id, $where: unchanged }, record)
    if (numAffected > 0) return record
  }
  throw new Error(`Unable to restore ${_id}: repeated concurrent changes`)
}

class Profiles {
  /**
   * Starts reading every profile for the next `find()`. The datastore drops
   * the read when a write is queued after it or it goes unused for a while.
   */
  static prefetchAll() {
    db.profiles.prefetchAll?.()
  }

  static create(profile) {
    return db.profiles.insertAsync(withProfileSeparation(profile))
  }

  static async find() {
    await loadProfilesDatastore()
    const profiles = await db.profiles.findAsync({})
    const main = profiles.find(profile => profile._id === MAIN_PROFILE_ID)
    if (main && main.icon == null) {
      try {
        await db.profiles.updateAsync(
          { _id: MAIN_PROFILE_ID, $or: [{ icon: null }, { icon: { $exists: false } }] },
          { $set: { icon: { ...DEFAULT_PROFILE_ICON } } }
        )
        return db.profiles.findAsync({})
      } catch (error) {
        console.error(error)
      }
    }
    return profiles
  }

  static async upsert(profile) {
    const current = await db.profiles.findOneAsync({ _id: profile._id }, { separate: 1 })
    return db.profiles.updateAsync({ _id: profile._id }, withProfileSeparation(profile, current), { upsert: true })
  }

  /**
   * Saves the YouTube playlists a separate profile saved, which it keeps
   * instead of the shared bookmarks.
   * @returns {Promise<object | null>} the saved profile, or null if it is gone
   */
  static async updatePlaylistBookmarks(profileId, playlistBookmarks) {
    const { affectedDocuments } = await db.profiles.updateAsync(
      { _id: profileId, separate: true },
      { $set: { playlistBookmarks } },
      { returnUpdatedDocs: true }
    )
    return affectedDocuments ?? null
  }

  /** Whether a profile with this ID exists and keeps its own data */
  static async isSeparate(profileId) {
    return await db.profiles.findOneAsync({ _id: profileId, separate: true }, { _id: 1 }) !== null
  }

  static addChannelToProfiles(channel, profileIds) {
    // Another window can subscribe to the same channel first
    const notSubscribed = { $not: { subscriptions: { $elemMatch: { id: channel.id } } } }
    if (profileIds.length === 1) {
      return db.profiles.updateAsync(
        { _id: profileIds[0], ...notSubscribed },
        { $push: { subscriptions: channel } }
      )
    } else {
      return db.profiles.updateAsync(
        { _id: { $in: profileIds }, ...notSubscribed },
        { $push: { subscriptions: channel } },
        { multi: true }
      )
    }
  }

  static removeChannelFromProfiles(channelIds, profileIds) {
    // $in would compare each removed channel with each subscription
    const removedIds = new Set(channelIds)
    const update = { $pull: { subscriptions: { $where() { return removedIds.has(this.id) } } } }
    if (profileIds.length === 1) {
      return db.profiles.updateAsync({ _id: profileIds[0] }, update)
    } else {
      return db.profiles.updateAsync({ _id: { $in: profileIds } }, update, { multi: true })
    }
  }

  /** Saves the name, colors, and icon without rewriting subscriptions other windows or sync may have changed */
  static updateDetails(profileId, { name, bgColor, textColor, icon }) {
    return db.profiles.updateAsync({ _id: profileId }, { $set: { name, bgColor, textColor, icon } })
  }

  static async updateChannelSettings(channel, profileIds) {
    const profiles = await db.profiles.findAsync({
      _id: { $in: profileIds },
      subscriptions: { $elemMatch: { id: channel.id } }
    })
    const { profileIds: updatedProfileIds } = await this.updateSubscriptions(profiles, profile => {
      if (!profile.subscriptions.some(subscription => subscription.id === channel.id)) return null
      return profile.subscriptions.map(subscription => subscription.id === channel.id
        ? copySubscriptionChannelSettings(subscription, channel)
        : subscription)
    })
    return updatedProfileIds
  }

  static async batchUpdateChannelSettings(updates, profileIds) {
    const updatesById = new Map(updates.map(update => [update.channelId, update]))
    const profiles = await db.profiles.findAsync({
      _id: { $in: profileIds },
      subscriptions: { $elemMatch: { id: { $in: [...updatesById.keys()] } } }
    })
    const { profileIds: updatedProfileIds } = await this.updateSubscriptions(profiles, profile => {
      if (!profile.subscriptions.some(subscription => updatesById.has(subscription.id))) return null
      return profile.subscriptions.map(subscription => {
        const update = updatesById.get(subscription.id)
        if (!update) return subscription
        return getChannelWithUpdatedSettings(subscription, update.settings, update.updatedAt, update.fromSync !== true)
      })
    })
    return updatedProfileIds
  }

  static async updateSubscriptionDetails(channels) {
    const profiles = await db.profiles.findAsync({})
    return this.updateSubscriptions(profiles, profile => (
      getProfileWithUpdatedSubscriptionDetails(profile, channels)?.subscriptions ?? null
    ))
  }

  /**
   * Saves a profile from sync only while the saved one still matches
   * `previous`, or `null` for a new profile, so a sync neither undoes an edit
   * made meanwhile nor recreates a deleted profile.
   * @returns {Promise<object | null>} the saved profile, or null if it changed
   */
  static async saveFromSyncIfUnchanged(profile, previous) {
    if (previous === null) {
      try {
        return await db.profiles.insertAsync(withProfileSeparation(profile))
      } catch (error) {
        if (error?.errorType === 'uniqueViolated') return null
        throw error
      }
    }
    const snapshot = profileSyncSnapshot(previous)
    const { name, bgColor, textColor, subscriptions } = profile
    // Sync saves the icon of a profile that has one.
    const syncsIcon = Object.hasOwn(profile, 'icon')
    const icon = JSON.stringify(previous.icon ?? null)
    const { affectedDocuments } = await db.profiles.updateAsync(
      {
        _id: profile._id,
        $where() { return profileSyncSnapshot(this) === snapshot && (!syncsIcon || JSON.stringify(this.icon ?? null) === icon) }
      },
      { $set: { name, bgColor, textColor, subscriptions, ...(syncsIcon ? { icon: profile.icon } : {}) } },
      { returnUpdatedDocs: true }
    )
    return affectedDocuments ?? null
  }

  /** Saves `subscriptions` only while the saved ones still equal `previous`, returning the updated profile or null */
  static async updateSubscriptionsIfUnchanged(profileId, subscriptions, previous) {
    const snapshot = JSON.stringify(previous)
    const { affectedDocuments } = await db.profiles.updateAsync(
      { _id: profileId, $where() { return JSON.stringify(this.subscriptions) === snapshot } },
      { $set: { subscriptions } },
      { returnUpdatedDocs: true }
    )
    return affectedDocuments ?? null
  }

  /**
   * Retry against current subscriptions when another window changes them
   * between reading and saving, up to five attempts per profile.
   * Never write a stale whole-profile snapshot.
   * Retain completed writes if a later profile fails so windows can sync them.
   * @param {object[]} profiles
   * @param {(profile: object) => object[] | null} update
   * @returns {Promise<{profileIds: string[], success: boolean}>}
   */
  static async updateSubscriptions(profiles, update) {
    const updatedProfileIds = []
    try {
      for (let profile of profiles) {
        let attempts = 0
        while (profile != null) {
          const subscriptions = update(profile)
          if (subscriptions === null) break
          if (++attempts > 5) {
            throw new Error(`Unable to update subscriptions for profile ${profile._id}: repeated concurrent changes`)
          }
          const { numAffected } = await db.profiles.updateAsync(
            { _id: profile._id, subscriptions: profile.subscriptions },
            { $set: { subscriptions } }
          )
          if (numAffected > 0) {
            updatedProfileIds.push(profile._id)
            break
          }
          profile = await db.profiles.findOneAsync({ _id: profile._id })
        }
      }
    } catch (error) {
      console.error(error)
      return { profileIds: updatedProfileIds, success: false }
    }
    return { profileIds: updatedProfileIds, success: true }
  }

  /**
   * Merges a restored profile with the saved one when it is written, so a
   * subscription another window adds during the restore is kept.
   * @param {object} imported
   * @returns {Promise<object>} the merged profile as saved
   */
  static mergeBackup(imported) {
    return this._saveMerged(imported, mergeBackupProfile)
  }

  /** Merges an imported profile when it is written, so subscriptions added meanwhile stay */
  static mergeImported(imported) {
    return this._saveMerged(imported, (current, imported) => {
      // Without a name, it only adds channels to a profile, which can be deleted meanwhile
      if (!current && imported.name === undefined) throw new Error('The profile no longer exists')
      return mergeImportedProfile(current, imported)
    })
  }

  static _saveMerged(imported, merge) {
    return saveRestoredRecord(db.profiles, imported._id, current => {
      const snapshot = JSON.stringify(current)
      return {
        record: merge(current, imported),
        unchanged() { return JSON.stringify(this) === snapshot },
      }
    })
  }

  static async delete(id) {
    const profile = await db.profiles.findOneAsync({ _id: id }, { separate: 1 })
    const removed = await db.profiles.removeAsync({ _id: id })
    // The profile stays in the app until this succeeds. Deleting it again
    // after its data failed to delete no longer finds it, so it deletes the
    // data such a profile could have left.
    const separate = profile === null
      ? id !== MAIN_PROFILE_ID && isValidSeparateProfileId(id)
      : profile.separate === true
    if (separate) await deleteScopeData(id)
    // Its own settings, see `profileSettingsId`
    if (canHaveOwnSettings(id)) await db.settings.removeAsync({ _id: profileSettingsId(id) })
    return removed
  }
}

class Playlists {
  static db = db
  // Keep insertions from exhausting each other's concurrent-edit retries.
  static pendingVideoInsertions = new Map()

  static create(playlists) {
    return this.db.playlists.insertAsync(playlists)
  }

  static find() {
    return this.db.playlists.findAsync({})
  }

  static async findSerialized() {
    return this.db.playlists.findSerializedWithChildrenAsync()
  }

  static upsert(playlist) {
    return this.db.playlists.updateAsync({ _id: playlist._id }, { $set: playlist }, { upsert: true })
  }

  /**
   * Unlike `upsert`, this never recreates a playlist that was deleted, which
   * a partial update would leave without its videos.
   * @returns {Promise<boolean>} whether the playlist still existed
   */
  static async update(playlist) {
    const { numAffected } = await this.db.playlists.updateAsync({ _id: playlist._id }, { $set: playlist })
    return numAffected > 0
  }

  /** The saved `sourceRead` of a playlist, see `PlaylistSourceRead`, without reading its videos */
  static async findSourceRead(_id) {
    return (await this.db.playlists.findOneAsync({ _id }, { sourceRead: 1 }))?.sourceRead ?? null
  }

  static async upsertIfUnchanged(playlist, previous) {
    const snapshot = JSON.stringify(previous)
    const { numAffected } = await this.db.playlists.updateAsync(
      { _id: playlist._id, $where() { return JSON.stringify(this) === snapshot } },
      { $set: playlist },
      { upsert: false }
    )
    return numAffected > 0
  }

  static async repairMetadata({ playlistIds, metadata }, onUpdate = () => {}) {
    const updates = []
    const repaired = new Set()
    const failed = new Set()
    const byId = new Map(metadata.map(info => [info.videoId, info]))
    const selectedIds = [...new Set(playlistIds)]
    for (const _id of selectedIds) await this._repairMembers(_id, byId, { updates, repaired, failed }, onUpdate)
    // Progress counts unique videos. A video is failed if any selected occurrence
    // could not be saved, even when its other occurrences were repaired.
    for (const id of failed) repaired.delete(id)
    return { updates, repaired: repaired.size, failed: failed.size }
  }

  /**
   * Repairs the entries of a playlist's videos with `byId`, reading and
   * rewriting only those entries. Nothing else writes in between, so edits
   * made in another window are neither overwritten nor undone.
   * @param {string} _id
   * @param {Map<string, object>} byId
   * @param {{ updates: object[], repaired: Set<string>, failed: Set<string> }} result
   * @param {(update: object) => void} onUpdate
   */
  static async _repairMembers(_id, byId, { updates, repaired, failed }, onUpdate) {
    const changes = []
    try {
      await this.db.playlists.patchMembersAsync(_id, 'videoId', [...byId.keys()], video => {
        const patch = playlistRepairPatch(video, byId.get(video.videoId))
        if (!patch) return null
        const fields = { ...patch }
        delete fields.videoId
        const previous = Object.fromEntries(Object.keys(fields).map(key => [key, video[key]]))
        changes.push({ videoId: video.videoId, playlistItemId: video.playlistItemId, fields, previous })
        return { ...video, ...fields }
      })
    } catch (error) {
      console.error(error)
      // Count only the videos this playlist could change. If even reading them
      // fails, any of the videos may be in the playlist.
      let pendingIds = changes.map(change => change.videoId)
      if (pendingIds.length === 0) {
        try {
          const members = await this.db.playlists.findMembersAsync(_id, 'videoId', [...byId.keys()])
          pendingIds = members
            .filter(video => playlistRepairPatch(video, byId.get(video.videoId)))
            .map(video => video.videoId)
        } catch {
          pendingIds = [...byId.keys()]
        }
      }
      for (const videoId of pendingIds) failed.add(videoId)
      return
    }
    if (changes.length === 0) return
    // Return conditional metadata changes, never a full playlist snapshot
    const update = { _id, changes }
    updates.push(update)
    onUpdate(update)
    for (const { videoId } of changes) repaired.add(videoId)
  }

  /**
   * Adds a single video to a playlist, unless an entry with the same video id
   * is already there.
   *
   * Every window writes through this one datastore, so it is the only place
   * that can order two of them adding the same video at the same time.
   * `upsertVideosByPlaylistId` is the bulk path and still allows duplicates.
   *
   * @returns {Promise<{status: 'added' | 'already-present' | 'playlist-missing', videos?: object[], addVideosToTop?: boolean, lastUpdatedAt?: number}>}
   */
  static upsertVideoByPlaylistId(_id, lastUpdatedAt, videoData) {
    return this.upsertVideosByPlaylistId(_id, lastUpdatedAt, [videoData], true)
  }

  static upsertVideosByPlaylistId(_id, lastUpdatedAt, videos, deduplicate = false) {
    const previous = this.pendingVideoInsertions.get(_id) ?? Promise.resolve()
    const operation = previous.catch(() => {}).then(() => this._insertVideos(_id, lastUpdatedAt, videos, deduplicate))
    this.pendingVideoInsertions.set(_id, operation)
    return operation.finally(() => {
      if (this.pendingVideoInsertions.get(_id) === operation) this.pendingVideoInsertions.delete(_id)
    })
  }

  /**
   * Whether two video lists hold the same entries in the same order. Compares
   * the flat entry fields directly, so a concurrent edit is detected without
   * serializing every video, even one stamped in the same millisecond.
   * @param {object[]} videos
   * @param {object[]} others
   */
  static _sameVideoEntries(videos, others) {
    if (videos.length !== others.length) return false
    for (let index = 0; index < videos.length; index++) {
      const video = videos[index]
      const other = others[index]
      const keys = Object.keys(video)
      if (keys.length !== Object.keys(other).length) return false
      for (const key of keys) {
        const value = video[key]
        const otherValue = other[key]
        if (value === otherValue) continue
        if (typeof value !== 'object' || value === null || typeof otherValue !== 'object' || otherValue === null) return false
        if (JSON.stringify(value) !== JSON.stringify(otherValue)) return false
      }
    }
    return true
  }

  static async _insertVideos(_id, lastUpdatedAt, videos, deduplicate) {
    // Retry if another window changes the playlist between reading and saving it.
    for (let attempt = 0; attempt < 5; attempt++) {
      // Adding needs neither the stored entries nor more than the matching ones
      // for the duplicate check.
      const playlist = await this.db.playlists.findOneAsync({ _id }, { videos: 0 })
      if (!playlist) return { status: PlaylistVideoAddResult.PLAYLIST_MISSING }
      let inserted = videos
      if (deduplicate) {
        const stored = await this.db.playlists.findMembersAsync(_id, 'videoId', [...new Set(videos.map(video => video.videoId))])
        const present = new Set(stored.map(video => video.videoId))
        inserted = videos.filter(video => {
          if (present.has(video.videoId)) return false
          present.add(video.videoId)
          return true
        })
        if (inserted.length === 0) return { status: PlaylistVideoAddResult.ALREADY_PRESENT }
      }

      const addVideosToTop = playlist.addVideosToTop === true
      const updatedAt = Math.max(playlist.lastUpdatedAt || 0, lastUpdatedAt)
      if (!addVideosToTop) {
        // Appending neither reads nor rewrites the stored entries, so it cannot
        // restore removed videos or undo metadata repairs. Anything else that
        // adds entries also changes lastUpdatedAt, which keeps the duplicate
        // check valid.
        const { numAffected } = await this.db.playlists.updateAsync(
          { _id, addVideosToTop: { $ne: true }, lastUpdatedAt: playlist.lastUpdatedAt === undefined ? { $exists: false } : playlist.lastUpdatedAt },
          { $push: { videos: { $each: inserted } }, $set: { lastUpdatedAt: updatedAt } }
        )
        if (numAffected > 0) return { status: PlaylistVideoAddResult.ADDED, videos: inserted, addVideosToTop, lastUpdatedAt: updatedAt }
        continue
      }

      const expectedLastUpdatedAt = playlist.lastUpdatedAt
      const { numAffected } = await this.db.playlists.prependMembersAsync(
        _id,
        inserted,
        doc => doc.addVideosToTop === true && doc.lastUpdatedAt === expectedLastUpdatedAt,
        { lastUpdatedAt: updatedAt },
        // The retry checks the duplicates again
        deduplicate ? { uniqueField: 'videoId' } : undefined
      )
      if (numAffected > 0) return { status: PlaylistVideoAddResult.ADDED, videos: inserted, addVideosToTop, lastUpdatedAt: updatedAt }
    }
    throw new Error(`Unable to add videos to playlist ${_id}: repeated concurrent changes`)
  }

  /**
   * Puts the given entries into the given order, in the positions they hold
   * now. Entries added since the order was taken keep their positions, and
   * removed ones stay removed.
   * @param {string} _id
   * @param {number} lastUpdatedAt
   * @param {string[]} playlistItemIds
   * @returns {Promise<object[] | null>} the saved videos, or null when the playlist is gone
   */
  static async reorderVideos(_id, lastUpdatedAt, playlistItemIds) {
    // Retry if another window changes the playlist between reading and saving it.
    for (let attempt = 0; attempt < 5; attempt++) {
      const playlist = await this.db.playlists.findOneAsync({ _id })
      if (!playlist) return null
      const videos = applyEntryOrder(playlist.videos, playlistItemIds)
      const { numAffected } = await this.db.playlists.updateAsync(
        { _id, $where() { return Playlists._sameVideoEntries(this.videos, playlist.videos) } },
        { $set: { videos, lastUpdatedAt } }
      )
      if (numAffected > 0) return videos
    }
    throw new Error(`Unable to reorder playlist ${_id}: repeated concurrent changes`)
  }

  /**
   * Merges a restored playlist with the saved one when it is written, so a
   * video another window adds during the restore is kept.
   * @param {object} imported
   * @returns {Promise<object>} the merged playlist as saved
   */
  static mergeBackup(imported) {
    return saveRestoredRecord(this.db.playlists, imported._id, current => {
      const merged = mergeBackupPlaylist(current, imported)
      // Reordering finds entries by playlistItemId, so restored entries need
      // one. Copies keep the backup unchanged for a retry's duplicate check.
      const now = Date.now()
      const videos = merged.videos.map(video => {
        const copy = { ...video }
        processToBeAddedPlaylistVideo(copy, now)
        return copy
      })
      // The restore stamps the time it started, so keep a later edit's time. Added
      // videos still change it, so that an addition checks its duplicates again.
      const addsVideos = current !== null && videos.length > (current.videos?.length ?? 0)
      const record = { ...merged, videos, lastUpdatedAt: Math.max((current?.lastUpdatedAt ?? 0) + Number(addsVideos), merged.lastUpdatedAt ?? 0) }
      if (!Number.isFinite(record.createdAt)) record.createdAt = record.lastUpdatedAt
      const { videos: currentVideos = [], ...currentFields } = current ?? {}
      const fieldSnapshot = JSON.stringify(currentFields)
      return {
        record,
        unchanged() {
          const { videos = [], ...fields } = this
          return JSON.stringify(fields) === fieldSnapshot && Playlists._sameVideoEntries(videos, currentVideos)
        },
      }
    })
  }

  static delete(_id) {
    return this.db.playlists.removeAsync({ _id, protected: { $ne: true } })
  }

  static deleteVideoIdByPlaylistId(_id, lastUpdatedAt, videoId, playlistItemId) {
    if (playlistItemId != null) {
      return this.db.playlists.removeMembersAsync(_id, 'playlistItemId', [playlistItemId], { lastUpdatedAt })
    } else if (videoId != null) {
      return this.db.playlists.removeMembersAsync(_id, 'videoId', [videoId], { lastUpdatedAt })
    } else {
      throw new Error(`Both videoId & playlistItemId are absent, _id: ${_id}`)
    }
  }

  static deleteVideoIdsByPlaylistId(_id, lastUpdatedAt, playlistItemIds) {
    return this.db.playlists.removeMembersAsync(_id, 'playlistItemId', playlistItemIds, { lastUpdatedAt })
  }

  static deleteAllVideosByPlaylistId(_id) {
    return this.db.playlists.updateAsync({ _id }, { $set: { videos: [] } })
  }

  static deleteMultiple(ids) {
    return this.db.playlists.removeAsync({ _id: { $in: ids }, protected: { $ne: true } }, { multi: true })
  }

  static deleteAll() {
    return this.db.playlists.removeAsync({}, { multi: true })
  }
}

class SearchHistory {
  static db = db
  /** When the history was last cleared, so a search made before it, such as a link that waited for its title, is not saved. */
  static clearedAt = -Infinity
  /**
   * When each search was last removed, by its key, for the same reason and
   * for sync merges that read the history before.
   */
  static removedKeyAt = new Map()

  /**
   * Writes read the saved searches first, so they run one at a time and an
   * import cannot replace a search saved between its read and its write.
   */
  static runWrite = createSerialQueue()

  static find() {
    return findSearchHistory(this.db.searchHistory)
  }

  static upsert(searchHistoryEntry) {
    return this.runWrite(() => this._upsert(searchHistoryEntry))
  }

  /** @returns {Promise<object | null>} the saved entry, or null when the history was cleared or the entry removed after the search */
  static async _upsert(searchHistoryEntry) {
    const removedAt = Math.max(this.clearedAt, this.removedKeyAt.get(getSearchHistoryEntryKeyFromEntry(normalizeSearchHistoryEntry(searchHistoryEntry))) ?? -Infinity)
    if (searchHistoryEntry.lastUpdatedAt < removedAt) return null

    // Separate queries, as SQLite looks up neither part of an $or by index
    const ids = [...new Set([searchHistoryEntry._id, searchHistoryEntry.query])].filter(id => id != null)
    const [byId, byQuery] = await Promise.all([
      ids.length > 0 ? this.db.searchHistory.findAsync({ _id: { $in: ids } }) : [],
      searchHistoryEntry.query != null ? this.db.searchHistory.findAsync({ query: searchHistoryEntry.query }) : [],
    ])
    const candidateIds = new Set()
    const matchingCandidates = [...byId, ...byQuery].filter(candidate => !candidateIds.has(candidate._id) && candidateIds.add(candidate._id))
    const resolvedEntry = resolveSearchHistoryEntry(searchHistoryEntry, matchingCandidates)

    await this.db.searchHistory.updateAsync({ _id: resolvedEntry._id }, resolvedEntry, { upsert: true })
    return resolvedEntry
  }

  /**
   * Merges imported searches with the saved ones when they are written.
   * @returns {Promise<object[]>} every saved search, newest first
   */
  static mergeImported(entries) {
    return this.runWrite(async () => {
      const merged = mergeSearchHistoryEntries(await this.db.searchHistory.findAsync({}), entries)
      sortSearchHistoryByLastUpdatedAt(merged)
      // One transaction, so a failed import keeps the saved history
      await this.db.searchHistory.replaceAllAsync(merged)
      return merged
    })
  }

  /**
   * Applies a sync's merge: removes the searches that its removals, its clear
   * or the retention period hide, and adds or updates its newer searches.
   * Searches saved since the sync read them are newer than its removals and stay.
   * @param {{ entries: object[], removals: { key: string, at: number }[], clearedAt: number, cutoff: number | null }} merge
   * @returns {Promise<object[] | null>} every saved search, newest first, or null when nothing changed
   */
  static mergeSynced({ entries, removals, clearedAt, cutoff }) {
    return this.runWrite(async () => {
      const removedAt = new Map(removals.map(({ key, at }) => [key, at]))
      // Link saves still waiting for their title must not bring removed searches back.
      this.clearedAt = Math.max(this.clearedAt, clearedAt)
      for (const { key, at } of removals) this.removedKeyAt.set(key, Math.max(this.removedKeyAt.get(key) ?? -Infinity, at))
      const current = await this.db.searchHistory.findAsync({})
      const kept = current.filter(entry => {
        const lastUpdatedAt = entry.lastUpdatedAt
        return lastUpdatedAt > clearedAt && (cutoff === null || lastUpdatedAt >= cutoff) &&
          lastUpdatedAt > (removedAt.get(getSearchHistoryEntryKeyFromEntry(entry)) ?? -Infinity)
      })
      // Removals and clears made in any window after the sync read the marks
      const added = entries.filter(entry => entry.lastUpdatedAt > Math.max(this.clearedAt, this.removedKeyAt.get(getSearchHistoryEntryKeyFromEntry(entry)) ?? -Infinity))
      // The sync merge already chose between equal copies, the same way on every device.
      const merged = mergeSearchHistoryEntries(kept, added, { preferImported: true })
      const byId = new Map(current.map(entry => [entry._id, entry]))
      const changed = merged.length !== current.length || merged.some(entry => {
        const saved = byId.get(entry._id)
        return saved === undefined || saved.lastUpdatedAt !== entry.lastUpdatedAt || saved.title !== entry.title
      })
      if (!changed) return null
      sortSearchHistoryByLastUpdatedAt(merged)
      await this.db.searchHistory.replaceAllAsync(merged)
      return merged
    })
  }

  static delete(_id) {
    const removedAt = Date.now()
    return this.runWrite(async () => {
      const [entry] = await this.db.searchHistory.findAsync({ _id })
      if (entry != null) this.removedKeyAt.set(getSearchHistoryEntryKeyFromEntry(entry), removedAt)
      return this.db.searchHistory.removeAsync({ _id: _id })
    })
  }

  /**
   * @param {number} cutoff Searches last used before this timestamp are removed
   * @returns {Promise<object[] | null>} The remaining searches, or null when none were removed
   */
  static deleteOlderThan(cutoff) {
    return this.runWrite(async () => {
      const removed = await this.db.searchHistory.removeAsync({ lastUpdatedAt: { $lt: cutoff } }, { multi: true })
      return removed > 0 ? this.find() : null
    })
  }

  static deleteAll() {
    this.clearedAt = Date.now()
    this.removedKeyAt.clear()
    return this.runWrite(() => this.db.searchHistory.removeAsync({}, { multi: true }))
  }
}

/**
 * Personal comment pins, one record per video or post, see `src/commentPins.js`.
 * A video whose last pin was removed keeps a record without pins, which sync
 * shares so other devices remove them too.
 */
class CommentPins {
  static db = db
  /** Merges read the saved pins first, so writes run one at a time. */
  static runWrite = createSerialQueue()

  static find() {
    return this.db.commentPins.findAsync({})
  }

  /** @param {string} _id */
  static async findOne(_id) {
    const [record] = await this.db.commentPins.findAsync({ _id })
    return record ?? null
  }

  /**
   * Replaces one video's or post's pins.
   * @returns {Promise<object>} the saved record
   */
  static upsert(record) {
    return this.runWrite(async () => {
      const saved = await this.findOne(record._id)
      // Sync keeps the newest change, so times grow even when the clock went back.
      const updatedAt = nextPinUpdatedAt(record.updatedAt, saved?.updatedAt ?? 0)
      const normalized = normalizeCommentPinRecord({ ...record, updatedAt })
      await this.db.commentPins.updateAsync({ _id: normalized._id }, normalized, { upsert: true })
      return normalized
    })
  }

  /**
   * Merges pins from sync, a backup or an older version's storage: the newest
   * change of each video's pins wins.
   * @returns {Promise<object[]>} the records that changed
   */
  static mergeImported(records) {
    return this.runWrite(async () => {
      const changed = changedCommentPinRecords(await this.find(), records)
      if (changed.length > 0) await this.db.commentPins.replaceManyAsync(changed)
      return changed
    })
  }

  /**
   * Unpins the comments of a removed profile, also on the devices it syncs
   * with, as a record without pins that is newer than each saved one.
   * @param {string} profileId
   * @param {string[]} profileIds The other profiles, whose IDs can start like this one's
   * @returns {Promise<object[]>} the records that changed
   */
  static removeProfile(profileId, profileIds = []) {
    return this.runWrite(async () => {
      const now = Date.now()
      const ids = [profileId, ...profileIds]
      const removed = (await this.find())
        .filter(record => commentPinKeyOwner(record._id, ids) === profileId && record.commentIds?.length > 0)
        .map(({ _id, updatedAt }) => ({ _id, commentIds: [], commentSnapshots: [], updatedAt: nextPinUpdatedAt(now, updatedAt ?? 0) }))
      if (removed.length > 0) await this.db.commentPins.replaceManyAsync(removed)
      return removed
    })
  }

  static deleteAll() {
    return this.runWrite(() => this.db.commentPins.removeAsync({}, { multi: true }))
  }
}

class SubscriptionCache {
  static pendingUpdates = new Map()
  // Clearing the cache waits for every pending update, and later updates wait
  // for it, so no update can write back a channel it read before the clear.
  static clearing = Promise.resolve()
  static FEED_FIELDS = new Set(['videos', 'shorts', 'liveStreams', 'communityPosts'])

  /**
   * Runs `operation` after the pending updates of the given channels and
   * before later ones. Updates replace whole channel documents, so every
   * feed of a channel shares its queue.
   * @template T
   * @param {string[]} channelIds
   * @param {() => Promise<T>} operation
   * @returns {Promise<T>}
   */
  static queueUpdates(channelIds, operation) {
    const previous = channelIds.map(channelId => this.pendingUpdates.get(channelId) ?? Promise.resolve())
    const update = Promise.allSettled([this.clearing, ...previous]).then(operation)
    for (const channelId of channelIds) this.pendingUpdates.set(channelId, update)
    return update.finally(() => {
      for (const channelId of channelIds) {
        if (this.pendingUpdates.get(channelId) === update) this.pendingUpdates.delete(channelId)
      }
    })
  }

  /**
   * Stores fetched feeds for many channels in one SQLite transaction. A feed whose
   * stored timestamp is newer than the fetched one stays as it is. Video feeds
   * can also store when their collaborations were last checked.
   * @param {{ channelId: string, field: string, entries: object[], timestamp: Date | string, collaborationsCheckedAt?: number | null }[]} updates
   * @param {(replacement: { channelId: string, field: string, previous: object[] | undefined, previousTimestamp: unknown, entries: object[], stored: object[] }) => void} [onReplaced]
   *   called for each feed the write replaced, once it is stored, with the fetched and the stored entries
   * @returns {Promise<boolean[]>} whether each update was applied
   */
  static updateFeeds(updates, onReplaced) {
    for (const { field } of updates) {
      if (!this.FEED_FIELDS.has(field)) throw new Error(`Unknown subscription feed: ${field}`)
    }
    const channelIds = [...new Set(updates.map(({ channelId }) => channelId))]
    return this.queueUpdates(channelIds, async () => {
      const documents = await this._loadDocuments(channelIds)
      const changed = new Set()
      const applied = []
      const replacements = []
      for (const update of updates) {
        const { channelId, field, timestamp, collaborationsCheckedAt } = update
        const current = documents.get(channelId)
        const timestampField = `${field}Timestamp`
        if (new Date(current?.[timestampField]).getTime() > new Date(timestamp).getTime() ||
          isOlderCollaborationCheck(collaborationsCheckedAt, current?.collaborationsCheckedAt)) {
          applied.push(false)
          continue
        }
        // Without a check time, the write keeps the stored collaborations.
        // The update is changed too, so other windows receive them.
        if (field === 'videos' && collaborationsCheckedAt === undefined) {
          update.entries = keepStoredSubscriptionCollaborations(update.entries, current?.videos)
        }
        const entries = preserveSubscriptionSeenEntries(update.entries, current?.[field], field === 'communityPosts' ? 'postId' : 'videoId')
        const stored = OLDER_UPLOADS_FEED_FIELDS.has(field)
          ? keepOlderSubscriptionUploads(entries, current?.[field], current?.[timestampField])
          : entries
        replacements.push({ channelId, field, previous: current?.[field], previousTimestamp: current?.[timestampField], entries: update.entries, stored })
        documents.set(channelId, {
          ...current,
          _id: channelId,
          [field]: stored,
          [timestampField]: timestamp,
          ...(collaborationsCheckedAt !== undefined ? { collaborationsCheckedAt } : {}),
        })
        changed.add(channelId)
        applied.push(true)
      }
      await db.subscriptionCache.replaceManyAsync([...changed].map(channelId => documents.get(channelId)))
      if (onReplaced) replacements.forEach(onReplaced)
      return applied
    })
  }

  /** @returns {Promise<Map<string, object>>} the stored channel documents by ID */
  static async _loadDocuments(channelIds) {
    const docs = await db.subscriptionCache.findAsync({ _id: { $in: channelIds } })
    return new Map(docs.map(doc => [doc._id, doc]))
  }

  static find() {
    return db.subscriptionCache.findAsync({})
  }

  // ******************** //
  // Unique Electron main process handlers
  /**
   * Every channel's document as its stored JSON text, which the renderer
   * parses, see `History._findSerialized`.
   */
  static _findSerialized() {
    return db.subscriptionCache.findSerializedAsync()
  }
  // ******************** //

  /**
   * Marks entries of many channel feeds as seen in one SQLite transaction.
   * @param {{ channelId: string, tab: string, entries: object[] }[]} marks
   */
  static markEntriesAsSeenMany(marks) {
    const channelIds = [...new Set(marks.map(({ channelId }) => channelId))]
    return this.queueUpdates(channelIds, async () => {
      const documents = await this._loadDocuments(channelIds)
      const changed = new Set()
      for (const { channelId, tab, entries } of marks) {
        const field = subscriptionFeedField(tab)
        const current = documents.get(channelId)
        if (!current?.[field]) continue
        const marked = preserveSubscriptionSeenEntries(current[field], entries, tab === 'posts' ? 'postId' : 'videoId')
        if (marked === current[field]) continue
        documents.set(channelId, { ...current, [field]: marked })
        changed.add(channelId)
      }
      await db.subscriptionCache.replaceManyAsync([...changed].map(channelId => documents.get(channelId)))
    })
  }

  static updateShortsWithChannelPageShortsByChannelId(channelId, entries) {
    return SubscriptionCache.queueUpdates([channelId], async () => {
      const doc = await db.subscriptionCache.findOneAsync({ _id: channelId }, { shorts: 1 })

      if (!Array.isArray(doc?.shorts)) {
        return
      }

      let hasUpdates = false
      const entriesByVideoId = new Map()
      for (let i = 0; i < entries.length; i++) {
        const short = entries[i]
        if (!entriesByVideoId.has(short.videoId)) entriesByVideoId.set(short.videoId, short)
      }

      doc.shorts.forEach(cachedVideo => {
        const channelVideo = entriesByVideoId.get(cachedVideo.videoId)
        if (!channelVideo) { return }

        hasUpdates = true

        // authorId probably never changes, so we don't need to update that
        cachedVideo.title = channelVideo.title
        cachedVideo.author = channelVideo.author

        // as the channel shorts page only has compact view counts for numbers above 1000 e.g. 12k
        // and the RSS feeds include an exact value, we only want to overwrite it when the number is larger than the cached value
        // 12345 vs 12000 => 12345
        // 12345 vs 15000 => 15000
        if (channelVideo.viewCount > cachedVideo.viewCount) {
          cachedVideo.viewCount = channelVideo.viewCount
        }
      })

      if (hasUpdates) {
        await db.subscriptionCache.updateAsync(
          { _id: channelId },
          { $set: { shorts: doc.shorts } }
        )
      }
    })
  }

  static deleteMultipleChannels(channelIds) {
    // Updates replace whole documents, so a deletion between their read and
    // write would be undone. Queue it with the channels' updates.
    return this.queueUpdates(channelIds, () => db.subscriptionCache.removeAsync({ _id: { $in: channelIds } }, { multi: true }))
  }

  static deleteAll() {
    this.clearing = Promise.allSettled([this.clearing, ...this.pendingUpdates.values()])
      .then(() => db.subscriptionCache.removeAsync({}, { multi: true }))
    return this.clearing
  }
}

/**
 * The items of the followed RSS feeds and channels on other platforms, one
 * document per feed or channel, with the IDs that tell which items are new.
 * Windows keep them in memory and write the documents that changed.
 */
class FeedCache {
  static find() {
    return db.feedCache.findAsync({})
  }

  // ******************** //
  // Unique Electron main process handlers
  /** Every document as its stored JSON text, see `SubscriptionCache._findSerialized` */
  static _findSerialized() {
    return db.feedCache.findSerializedAsync()
  }
  // ******************** //

  /**
   * @param {{ docs: object[], removed: string[] }} change documents to replace
   * or insert, and the IDs of documents to remove
   */
  static async write({ docs, removed }) {
    if (docs.length > 0) await db.feedCache.replaceManyAsync(docs)
    if (removed.length > 0) await db.feedCache.removeAsync({ _id: { $in: removed } }, { multi: true })
  }

  static deleteAll() {
    return db.feedCache.removeAsync({}, { multi: true })
  }
}

/**
 * The local index of channel pages, see `src/channelIndex.js`. A write reads
 * the documents it changes first, so writes run one at a time.
 */
class ChannelIndex {
  static queue = createSerialQueue()
  /**
   * The items each unfinished split save wrote, by batch ID, so that saves of
   * the same tab that overlap remove only what none of their own parts saved
   * @type {Map<string, { ids: Set<string>, startedAt: number, updatedAt: number, nextPart: number, expired: boolean }>}
   */
  static batches = new Map()

  /**
   * Saves a channel's details, keeping the stored ones it does not include.
   * @param {{ channelId: string } & Record<string, any>} details
   */
  static saveChannel(details) {
    return this.queue(async () => {
      const _id = channelDocumentId(details.channelId)
      const stored = await db.channelIndex.findOneAsync({ _id })
      const { _id: _ignored, kind: _kind, complete: _complete, crawledAt: _crawledAt, ...changes } = details
      await db.channelIndex.replaceManyAsync([{ complete: {}, ...stored, ...changes, _id, kind: 'channel', savedAt: Date.now() }])
    })
  }

  /**
   * What saving a tab needs of each stored item of it, without the item's
   * payload, which can be large and which a tab can hold thousands of
   * @param {string} channelId
   * @param {string} tab
   * @returns {Promise<{ _id: string, itemId: string, rank: number | null, savedAt: number, published: number | null, author: string | null, item: { isUpcoming: boolean, isMembersOnly: boolean } }[]>}
   */
  static async _storedTabItems(channelId, tab) {
    const query = { channelId, kind: 'item', tab }
    const rows = await db.channelIndex.findFieldsAsync(query, ['_id', 'itemId', 'rank', 'savedAt', 'published', 'author', 'item.isUpcoming', 'item.isMembersOnly'])
    return rows.map(([_id, itemId, rank, savedAt, published, author, isUpcoming, isMembersOnly]) => ({
      _id, itemId, rank, savedAt, published, author, item: { isUpcoming: isUpcoming === true, isMembersOnly: isMembersOnly === true },
    }))
  }

  /**
   * Saves a newest-first list of a channel tab's items.
   * @param {{ channelId: string, tab: string, items: Record<string, any>[], anchor: import('../../channelIndex').RankAnchor, complete: boolean, batch?: string, part?: number }} write
   *   with `complete`, the list holds every item of the tab, and stored items it lacks are removed;
   *   with `batch`, the list is part number `part` of one saved in parts, and the complete last part removes only stored items no part saved
   * @returns {Promise<{ latestUploadChanged: boolean, completeChanged: boolean }>} whether the channel's
   *   last upload in the tab changed, and whether the tab became complete or incomplete
   */
  static saveTab({ channelId, tab, items, anchor, complete, batch, part = 0 }) {
    return this.queue(async () => {
      // Parts of a save that never finished, such as from a closed window.
      // Saves of tabs that load page by page can take longer than this.
      for (const [id, { updatedAt }] of this.batches) {
        if (Date.now() - updatedAt > 60 * 60 * 1000) this.batches.delete(id)
      }
      const stored = await this._storedTabItems(channelId, tab)
      const storedById = new Map(stored.map(doc => [doc.itemId, doc]))
      const entries = new Map()
      for (const item of items) {
        const itemId = channelIndexItemId(item)
        if (itemId !== null && !entries.has(itemId)) entries.set(itemId, item)
      }
      const ids = [...entries.keys()]
      const batchKey = batch === undefined ? null : `${channelId}:${tab}:${batch}`
      const batchIds = batchKey === null ? null : (this.batches.get(batchKey)?.ids ?? new Set())
      const record = batchKey === null ? undefined : this.batches.get(batchKey)
      // Parts after ones that expired, such as after the computer slept, can't
      // tell what those saved, so they remove nothing and leave the tab incomplete
      const expired = batchKey !== null && part > 0 && (record === undefined || record.expired || record.nextPart !== part)
      if (expired) complete = false
      const batchStartedAt = batchKey === null ? null : (record?.startedAt ?? Date.now())
      if (batchKey !== null) {
        for (const itemId of ids) batchIds.add(itemId)
        this.batches.set(batchKey, { ids: batchIds, startedAt: batchStartedAt, updatedAt: Date.now(), nextPart: part + 1, expired })
        // An expired one stays marked until its record expires too
        if (complete) this.batches.delete(batchKey)
      }
      let storedRanks = new Map(stored.map(doc => [doc.itemId, doc.rank]))
      let ranks = assignChannelIndexRanks(ids, storedRanks, anchor)
      if (ranks === null) {
        storedRanks = renumberChannelIndexRanks(storedRanks)
        ranks = assignChannelIndexRanks(ids, storedRanks, anchor) ?? ids.map(id => storedRanks.get(id) ?? null)
      }
      const savedAt = Date.now()
      const docs = ids.map((itemId, index) => {
        const item = entries.get(itemId)
        const previous = storedById.get(itemId)
        return {
          _id: itemDocumentId(tab, channelId, itemId),
          kind: 'item',
          channelId,
          tab,
          itemId,
          title: channelIndexItemTitle(item),
          author: typeof item.author === 'string' ? item.author : (previous?.author ?? null),
          isShort: item.isShort === true || tab === 'shorts',
          // Dates from relative text like "3 years ago" move with each save,
          // but a released stream or premiere no longer has its scheduled date
          published: (previous?.item?.isUpcoming === true ? null : previous?.published) ?? channelIndexItemPublished(item),
          rank: ranks[index],
          savedAt,
          item,
        }
      })

      // Items that other unfinished saves of the tab wrote are theirs to keep or
      // remove, and ones saved since this split save began are newer than its list
      const otherBatchIds = new Set()
      if (complete) {
        for (const [key, { ids: saved }] of this.batches) {
          if (key.startsWith(`${channelId}:${tab}:`)) for (const itemId of saved) otherBatchIds.add(itemId)
        }
      }
      const removed = complete
        // The channel page leaves out members-only videos the user can't watch
        ? stored.filter(doc => !entries.has(doc.itemId) && doc.item?.isMembersOnly !== true && !batchIds?.has(doc.itemId) && !otherBatchIds.has(doc.itemId) &&
          !(batchStartedAt !== null && doc.savedAt >= batchStartedAt)).map(doc => doc._id)
        : []
      const removedIds = new Set(removed)
      const kept = stored.filter(doc => !entries.has(doc.itemId) && !removedIds.has(doc._id))
      // Renumbered ranks of the items the list leaves as they are
      const renumberedIds = kept.flatMap(doc => storedRanks.get(doc.itemId) === doc.rank ? [] : [doc._id])
      const renumbered = renumberedIds.length === 0
        ? []
        : (await db.channelIndex.findAsync({ _id: { $in: renumberedIds } })).map(doc => ({ ...doc, rank: storedRanks.get(doc.itemId) }))

      // A list from the top that shares no item with the stored ones leaves a gap below it
      const leavesGap = anchor === 'top' && stored.length > 0 && !ids.some(itemId => storedById.has(itemId))
      const latestUpload = CHANNEL_INDEX_VIDEO_TABS.includes(tab)
        ? latestChannelIndexUpload([...docs, ...kept], savedAt)
        : undefined
      const _id = channelDocumentId(channelId)
      const channel = complete || leavesGap || latestUpload !== undefined ? await db.channelIndex.findOneAsync({ _id }) : null
      const latestUploadChanged = latestUpload !== undefined && channel?.latestUploads?.[tab] !== latestUpload
      const wasComplete = !!channel?.complete?.[tab]
      const completeChanged = wasComplete !== (complete || (!leavesGap && wasComplete))
      const channelDocs = complete || leavesGap || latestUploadChanged
        ? [{
            savedAt,
            ...channel,
            _id,
            kind: 'channel',
            channelId,
            complete: complete || leavesGap ? { ...channel?.complete, [tab]: complete ? savedAt : null } : { ...channel?.complete },
            ...(latestUpload !== undefined ? { latestUploads: { ...channel?.latestUploads, [tab]: latestUpload } } : {}),
          }]
        : []
      // One transaction, so the tab is never marked complete without its items, or the other way around
      await db.channelIndex.replaceManyAsync([...docs, ...renumbered, ...channelDocs], removed)
      return { latestUploadChanged, completeChanged }
    })
  }

  /**
   * Saves the videos of a playlist, from its first one.
   * @param {{ playlistId: string, channelId: string | null, videos: Record<string, any>[], complete: boolean, listedCount?: number | null }} write
   */
  static savePlaylist({ playlistId, channelId, videos, complete, listedCount }) {
    return this.queue(async () => {
      const _id = playlistDocumentId(playlistId)
      const stored = await db.channelIndex.findOneAsync({ _id })
      let parsed = channelIndexPlaylistVideos(videos)
      let keepsComplete = false
      // The first pages of a later visit keep the saved videos after them
      if (!complete && stored) {
        // Videos in the same places only update their details, and the playlist
        // stays complete, with the time it was last loaded in full
        keepsComplete = stored.complete && parsed.every((video, index) => stored.videos[index]?.videoId === video.videoId)
        // Otherwise the rest stays until it loads again, as it may have changed too
        const seen = new Set(parsed.map(video => video.videoId))
        parsed = keepsComplete
          // Including videos the playlist lists again later
          ? [...parsed, ...stored.videos.slice(parsed.length)]
          : [...parsed, ...stored.videos.filter(video => !seen.has(video.videoId))]
      }
      await db.channelIndex.replaceManyAsync([{
        _id,
        kind: 'playlist',
        playlistId,
        channelId: channelId ?? stored?.channelId ?? null,
        complete: complete || keepsComplete,
        listedCount: listedCount ?? stored?.listedCount ?? null,
        savedAt: keepsComplete ? stored.savedAt : Date.now(),
        videos: parsed,
      }])
    })
  }

  /**
   * Records when the background indexer last went through a channel.
   * @param {string} channelId
   * @param {boolean} failed
   * @param {boolean} videosOnly whether it only went through the video tabs
   */
  static setCrawled(channelId, failed, videosOnly) {
    return this.queue(async () => {
      const _id = channelDocumentId(channelId)
      const channel = await db.channelIndex.findOneAsync({ _id })
      await db.channelIndex.replaceManyAsync([{ complete: {}, savedAt: Date.now(), ...channel, _id, kind: 'channel', channelId, crawledAt: Date.now(), crawlFailed: failed, crawledVideosOnly: videosOnly }])
    })
  }

  /**
   * Everything the index holds about a channel
   * @param {string} channelId
   */
  static async getChannel(channelId) {
    const docs = await db.channelIndex.findAsync({ channelId })
    return {
      channel: docs.find(doc => doc.kind === 'channel') ?? null,
      items: docs.filter(doc => doc.kind === 'item'),
      playlists: docs.filter(doc => doc.kind === 'playlist'),
    }
  }

  /**
   * The video counts of playlists whose videos the index holds
   * @param {string[]} playlistIds
   */
  static async getPlaylistCounts(playlistIds) {
    const docs = await db.channelIndex.findAsync({ _id: { $in: playlistIds.map(playlistDocumentId) } })
    return docs.map(countChannelIndexPlaylist)
  }

  /**
   * The details of channels, without their items
   * @param {string[]} channelIds
   */
  static getChannels(channelIds) {
    return db.channelIndex.findAsync({ _id: { $in: channelIds.map(channelDocumentId) } })
  }

  /**
   * The videos of channels, to search them, including those found only in
   * the channels' playlists.
   * @param {string[]} channelIds
   */
  static async findVideos(channelIds) {
    const videos = []
    const listed = new Map()
    for (const doc of await this._videoItems(channelIds)) {
      if (!CHANNEL_INDEX_VIDEO_TABS.includes(doc.tab)) continue
      let ids = listed.get(doc.channelId)
      if (!ids) listed.set(doc.channelId, ids = new Set())
      if (ids.has(doc.itemId)) continue
      ids.add(doc.itemId)
      videos.push({ channelId: doc.channelId, videoId: doc.itemId, title: doc.title, author: doc.author, isShort: doc.isShort, published: doc.published, ...channelIndexLiveState(doc.item ?? {}) })
    }
    // Only channels whose video tabs hold every video have unlisted ones
    const channels = await db.channelIndex.findAsync({ channelId: { $in: channelIds }, kind: 'channel' })
    const complete = channels.filter(hasCompleteChannelIndexVideos).map(doc => doc.channelId)
    const playlistsByChannel = new Map()
    const playlists = complete.length === 0 ? [] : await db.channelIndex.findAsync({ channelId: { $in: complete }, kind: 'playlist' })
    for (const doc of playlists) {
      if (!playlistsByChannel.has(doc.channelId)) playlistsByChannel.set(doc.channelId, [])
      playlistsByChannel.get(doc.channelId).push(doc)
    }
    for (const [channelId, playlists] of playlistsByChannel) {
      for (const video of findUnlistedVideos(channelId, playlists, listed.get(channelId) ?? new Set())) {
        videos.push({ channelId, videoId: video.videoId, title: video.title ?? '', author: video.author ?? null, isShort: video.isShort === true, published: channelIndexItemPublished(video), ...channelIndexLiveState(video), unlisted: true })
      }
    }
    return videos
  }

  /**
   * What searching needs of the saved items of channels, without their
   * payloads, which large libraries hold hundreds of thousands of
   * @param {string[]} channelIds
   */
  static async _videoItems(channelIds) {
    const query = { channelId: { $in: channelIds }, kind: 'item' }
    const rows = await db.channelIndex.findFieldsAsync(query, ['channelId', 'tab', 'itemId', 'title', 'author', 'isShort', 'published', 'item.isLive', 'item.liveNow', 'item.isUpcoming', 'item.premiereTimestamp'])
    return rows.map(([channelId, tab, itemId, title, author, isShort, published, isLive, liveNow, isUpcoming, premiereTimestamp]) => ({
      channelId, tab, itemId, title, author, isShort, published, item: { isLive, liveNow, isUpcoming, premiereTimestamp },
    }))
  }

  static async getStats() {
    const [channels, documents] = await Promise.all([
      db.channelIndex.countAsync({ kind: 'channel' }),
      db.channelIndex.countAsync({}),
    ])
    return { channels, documents }
  }

  static deleteAll() {
    return this.queue(() => {
      // Later parts of saves begun before then can't tell what earlier ones saved
      this.batches.clear()
      return db.channelIndex.removeAsync({}, { multi: true })
    })
  }
}

/**
 * The ratings YouTube confirmed for the signed-in account, see
 * `src/accountRatings.js`. A save reads what it may drop first, so writes run
 * one at a time.
 */
class AccountRatings {
  static runWrite = createSerialQueue()

  static find() {
    return db.accountRatings.findAsync({})
  }

  /**
   * Saves a rating, dropping the oldest ones beyond the limit.
   * @param {import('../../accountRatings.js').AccountRating} rating
   * @returns {Promise<string[]>} the IDs of the dropped ratings
   */
  static save(rating) {
    return this.runWrite(async () => {
      /** @type {string[]} */
      let removed = []
      // Most saves are below the limit, which counting finds without reading.
      if (await db.accountRatings.countAsync({}) >= MAX_ACCOUNT_RATINGS) {
        const others = (await db.accountRatings.findFieldsAsync({}, ['_id', 'ratedAt'])).filter(([id]) => id !== rating._id)
        removed = others.sort(([, a], [, b]) => a - b)
          .slice(0, Math.max(0, others.length + 1 - MAX_ACCOUNT_RATINGS))
          .map(([id]) => id)
      }
      await db.accountRatings.replaceManyAsync([rating], removed)
      return removed
    })
  }

  /** @param {string[]} ids */
  static delete(ids) {
    return this.runWrite(() => db.accountRatings.removeAsync({ _id: { $in: ids } }, { multi: true }))
  }

  /**
   * Deletes the ratings of a sign-in that ended, keeping those of a later one.
   * @param {string} signInId
   */
  static deleteSignIn(signInId) {
    return this.runWrite(() => db.accountRatings.removeAsync({ signInId }, { multi: true }))
  }
}

class TabSession {
  static async loadAll() {
    const docs = await db.tabSession.findAsync({})
    return docs
      .filter(doc => doc && doc.value)
      .map(doc => ({ sessionId: doc._id, ...doc.value }))
  }

  static async save(sessionId, sessionData) {
    return db.tabSession.updateAsync(
      { _id: sessionId },
      { _id: sessionId, value: sessionData },
      { upsert: true }
    )
  }

  static async clear(sessionId = 'session') {
    return db.tabSession.removeAsync({ _id: sessionId })
  }

  /** Replaces every session in one transaction, so a failed write keeps the saved ones. */
  static replaceAll(sessions) {
    return db.tabSession.replaceAllAsync(sessions.map(({ sessionId, ...value }) => ({ _id: sessionId, value })))
  }

  static async clearAll() {
    return db.tabSession.removeAsync({}, { multi: true })
  }
}

let profilesLoadPromise

function loadProfilesDatastore() {
  // A failed load is retried by the next caller, like the other datastores
  profilesLoadPromise ??= db.profiles.loadDatabaseAsync().catch(error => {
    profilesLoadPromise = null
    throw error
  })
  return profilesLoadPromise
}

/** @type {Map<string, ReturnType<typeof createScopedHandlers>>} */
const profileScopes = new Map()

function createScopedHandlers(scope) {
  const scopedDb = { ...db, ...db.profileDatastores(scope) }
  const scopedRecommendations = createRecommendationStore(scopedDb.recommendations)
  const ScopedHistory = class extends History {
    static db = scopedDb
    static recommendations = scopedRecommendations
    static scope = scope
    static migrationPromise = null
  }
  return {
    history: ScopedHistory,
    watchStats: class extends WatchStats {
      static db = scopedDb
      static History = ScopedHistory
      static runWrite = createSerialQueue()
      static migrationPromise = null
    },
    recommendations: scopedRecommendations,
    playlists: class extends Playlists {
      static db = scopedDb
      static pendingVideoInsertions = new Map()
    },
    searchHistory: class extends SearchHistory {
      static db = scopedDb
      static runWrite = createSerialQueue()
      static clearedAt = -Infinity
      static removedKeyAt = new Map()
    },
    commentPins: class extends CommentPins {
      static db = scopedDb
      static runWrite = createSerialQueue()
    },
  }
}

const sharedScope = {
  history: History,
  watchStats: WatchStats,
  recommendations,
  playlists: Playlists,
  searchHistory: SearchHistory,
  commentPins: CommentPins,
}

/**
 * The handlers of a data scope's history, watch stats, recommendations,
 * playlists and search history.
 * @param {string | null | undefined} scope a separate profile's ID, or null for the shared data
 */
function scopedHandlers(scope) {
  if (scope == null) return sharedScope
  let handlers = profileScopes.get(scope)
  if (!handlers) {
    handlers = createScopedHandlers(scope)
    profileScopes.set(scope, handlers)
  }
  return handlers
}

/**
 * Reads the shared history and that of every separate profile. Runs in the
 * seen-state queue, which also deletes a profile's data after its profile, so
 * no read opens the datastore of a deleted profile again.
 * @template T
 * @param {(datastore: any) => Promise<T>} read
 * @param {string | null} [skippedScope] a scope not to read
 * @returns {Promise<T[]>}
 */
function everyScopeHistory(read, skippedScope = undefined) {
  return Settings.runSeenStateUpdate(async () => {
    await loadProfilesDatastore()
    const separate = await db.profiles.findAsync({ separate: true }, { _id: 1 })
    const scopes = [null, ...separate.map(profile => profile._id).filter(isValidSeparateProfileId)]
      .filter(scope => scope !== skippedScope)
    return Promise.all(scopes.map(scope => read(scopedHandlers(scope).history.db.history)))
  })
}

/** @type {Set<(scope: string) => Promise<void> | void>} */
const scopeDeletionListeners = new Set()

/**
 * Called when a separate profile's data is deleted, for data kept outside
 * these datastores.
 * @param {(scope: string) => Promise<void> | void} listener
 */
function onScopeDataDeleted(listener) {
  scopeDeletionListeners.add(listener)
}

/**
 * Deletes a separate profile's data. Requests that are still queued for it
 * finish first, and the handlers are recreated on its next use.
 * @param {string} scope
 */
async function deleteScopeData(scope) {
  const handlers = profileScopes.get(scope)
  profileScopes.delete(scope)
  await Promise.all([
    // Queued writes would reopen the datastores they write to: seen-state
    // updates write history, and the handlers queue their own writes.
    Settings.runSeenStateUpdate(async () => {
      if (handlers) {
        await Promise.allSettled([
          handlers.watchStats.runWrite(() => {}),
          handlers.searchHistory.runWrite(() => {}),
          handlers.commentPins.runWrite(() => {}),
          ...handlers.playlists.pendingVideoInsertions.values(),
        ])
      }
      await db.dropProfileDatastores(scope)
      await db.settings.removeAsync(
        { _id: { $in: SCOPED_SEEN_MARK_SETTINGS.map(setting => seenMarksSettingId(setting, scope)) } },
        { multi: true }
      )
      for (const setting of SCOPED_SEEN_MARK_SETTINGS) Settings.seenMarksCache.delete(seenMarksSettingId(setting, scope))
    }),
    ...[...scopeDeletionListeners].map(listener => listener(scope)),
  ])
}

function loadDatastores() {
  return Promise.allSettled([
    db.settings.loadDatabaseAsync(),
    db.tabSession.loadDatabaseAsync(),
  ])
}

function loadDeferredDatastores() {
  return Promise.allSettled([
    db.history.loadDatabaseAsync(),
    db.watchStats.loadDatabaseAsync(),
    db.recommendations.loadDatabaseAsync(),
    loadProfilesDatastore(),
    db.playlists.loadDatabaseAsync(),
    db.searchHistory.loadDatabaseAsync(),
    db.commentPins.loadDatabaseAsync(),
    db.subscriptionCache.loadDatabaseAsync(),
    db.liveReminders.loadDatabaseAsync(),
    db.videoMetadataCache.loadDatabaseAsync(),
    db.feedCache.loadDatabaseAsync(),
  ])
}

/** @returns {Promise<boolean>} whether every datastore was compacted */
function compactAllDatastores() {
  return Promise.allSettled([
    db.settings.compactDatafileAsync(),
    db.history.compactDatafileAsync(),
    db.watchStats.compactDatafileAsync(),
    db.recommendations.compactDatafileAsync(),
    db.profiles.compactDatafileAsync(),
    db.playlists.compactDatafileAsync(),
    db.searchHistory.compactDatafileAsync(),
    db.commentPins.compactDatafileAsync(),
    // IndexedDB stores each browser cache record directly and needs no compaction.
    ...(db.subscriptionCache ? [db.subscriptionCache.compactDatafileAsync()] : []),
    db.tabSession.compactDatafileAsync(),
    db.liveReminders.compactDatafileAsync(),
    db.videoMetadataCache.compactDatafileAsync(),
    db.feedCache.compactDatafileAsync(),
    db.channelIndex.compactDatafileAsync(),
    db.syncSnapshot.compactDatafileAsync(),
    db.accountRatings.compactDatafileAsync(),
  ]).then(results => results.every(result => result.status === 'fulfilled'))
}

/**
 * The datastores and profiles that web and mobile backups read, see
 * `readBackupData`. Electron reads them in the main process's backup worker.
 * @type {Omit<import('../backupReaders.js').BackupLibrary, 'readSettings'>}
 */
const backupLibrary = {
  openDatastore: (scope, collection) => scopedHandlers(scope)[collection].db[collection],
  findProfiles: () => Profiles.find(),
  findSetting: async id => (await db.settings.findOneAsync({ _id: id }))?.value,
}

export {
  Settings as settings,
  History as history,
  WatchStats as watchStats,
  recommendations,
  Profiles as profiles,
  Playlists as playlists,
  SearchHistory as searchHistory,
  CommentPins as commentPins,
  SubscriptionCache as subscriptionCache,
  FeedCache as feedCache,
  ChannelIndex as channelIndex,
  AccountRatings as accountRatings,
  TabSession as tabSession,

  scopedHandlers,
  backupLibrary,
  onScopeDataDeleted,
  loadDatastores,
  loadDeferredDatastores,
  compactAllDatastores,
}
