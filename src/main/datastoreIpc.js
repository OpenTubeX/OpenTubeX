import { BrowserWindow } from 'electron'

import { DBActions, IpcChannels, PlaylistVideoAddResult, SyncEvents } from '../constants'
import * as baseHandlers from '../datastores/handlers/base'
import { isFeedCacheChange } from '../feedCache'
import { isChannelIndexChannelWrite, isChannelIndexId, isChannelIndexIdList, isChannelIndexPlaylistWrite, isChannelIndexTabWrite } from '../channelIndex'
import { handleTrusted, sendToOtherAppWindows } from './ipc'
import { numberSyncMessage, readSynced, settingSyncMessage, writeSynced } from './datastoreSync'
import { canRendererWriteSetting } from './settingWriteGuard'
import { TabManager } from './tabs/TabManager'
import { recordSubscriptionFeedTitles } from './videoMetadataCache'
import { observeSubscriptionFeedReplacements } from './removedVideos'
import { seenMarksSettingId } from '../subscriptionSeenMarkSettings.js'
import { hasSeenMarkChanges } from '../seenMarks.js'
import { normalizeWatchTimeSource } from '../renderer/helpers/watchStatsChannels.js'

/**
 * Whether a datastore request reads the whole datastore.
 * @param {{ action: number, data?: unknown }} request
 */
function isFullRead({ action, data }) {
  return action === DBActions.GENERAL.FIND && data === undefined
}

/**
 * The handlers for a request's data scope: the shared data, or the data of
 * the separate profile with that ID. A window may only reach a separate
 * profile that exists, so requests can't create stray datastores.
 * @param {unknown} scope
 */
export async function resolveScope(scope) {
  if (scope == null) return { scope: null, handlers: baseHandlers.scopedHandlers(null) }
  if (typeof scope !== 'string' || !await baseHandlers.profiles.isSeparate(scope)) {
    throw new Error('Unknown separate profile')
  }
  return { scope, handlers: baseHandlers.scopedHandlers(scope) }
}

/**
 * Registers the handlers through which windows read and write the datastores.
 * Changes are forwarded to the other windows.
 * @param {{
 *   datastoreRequests: ReturnType<typeof import('./datastoreRequests').createDatastoreRequestTracker>,
 *   onSettingUpserted: (setting: { _id: string, value: any }) => Promise<void>,
 *   onSettingDeleted: (id: string) => void
 * }} options
 */
export function setupDatastoreIpc({ datastoreRequests, onSettingUpserted, onSettingDeleted }) {
  /**
   * @param {string} channel
   * @param {(event: import('electron').IpcMainInvokeEvent, request: { action: number, data: any }) => Promise<unknown>} handler
   */
  function handleDatastoreRequests(channel, handler) {
    handleTrusted(channel, (event, request) => datastoreRequests.track(handler(event, request)))
  }

  /**
   * @param {string} channel
   * @param {import('electron').IpcMainInvokeEvent} event
   * @param {string | null} scope the data scope a change belongs to, see `resolveScope`
   * @param {object} payload
   */
  function syncOtherWindows(channel, event, scope, payload) {
    sendToOtherAppWindows(event.sender, channel, numberSyncMessage(scope === null ? payload : { ...payload, scope }))
  }

  /**
   * Like `handleDatastoreRequests` for datastores whose changes are sent to the
   * other windows on `syncChannel`. Replies are `{ result, revision }` for full
   * reads, which a starting window uses to skip the messages they contain, and
   * `{ result }` otherwise. Other requests can change the datastore, so they
   * hold back full reads until their messages are sent, along with those on
   * `otherSyncChannels`.
   * @param {string} channel
   * @param {string} syncChannel
   * @param {(event: import('electron').IpcMainInvokeEvent, request: { action: number, data: any }) => Promise<unknown>} handler
   * @param {string[]} [otherSyncChannels]
   */
  function handleSyncedDatastoreRequests(channel, syncChannel, handler, otherSyncChannels = []) {
    handleDatastoreRequests(channel, async (event, request) => {
      if (isFullRead(request)) return readSynced(syncChannel, () => handler(event, request))
      return { result: await writeSynced([syncChannel, ...otherSyncChannels], () => handler(event, request)) }
    })
  }

  /**
   * Sends the changes a merge made to a seen-marks setting to the other windows.
   * @typedef {(_id: string, changes: import('../seenMarks.js').SeenMarkChanges<unknown>) => void} SyncSeenMarkChanges
   */

  /**
   * Like `handleSyncedDatastoreRequests` for requests that can save settings.
   * Their replies also hold `savedSetting`, the revision of the setting the
   * request saved, so the window can drop older broadcasts that arrive after
   * the reply. `afterSave` runs when full reads may run again, as it can save
   * settings itself.
   * @param {string} channel
   * @param {string} syncChannel
   * @param {(
   *   event: import('electron').IpcMainInvokeEvent,
   *   request: { action: number, data: any },
   *   syncSetting: (_id: string, value: unknown) => void,
   *   syncSeenMarkChanges: SyncSeenMarkChanges
   * ) => Promise<unknown>} handler
   * @param {(request: { action: number, data: any }) => Promise<void> | void} [afterSave]
   */
  function handleRequestsSavingSettings(channel, syncChannel, handler, afterSave = () => {}) {
    handleDatastoreRequests(channel, async (event, request) => {
      /** @type {{ _id: string, revision: number } | null} */
      let savedSetting = null
      /** @type {(_id: string, value: unknown) => void} */
      const syncSetting = (_id, value) => {
        const message = settingSyncMessage(_id, value)
        sendToOtherAppWindows(event.sender, IpcChannels.SYNC_SETTINGS, message)
        savedSetting = { _id, revision: message.revision }
      }
      /** @type {SyncSeenMarkChanges} */
      const syncSeenMarkChanges = (_id, changes) => {
        if (!hasSeenMarkChanges(changes)) return
        // Changes apply in any order, so they need no revision of the setting.
        sendToOtherAppWindows(event.sender, IpcChannels.SYNC_SETTINGS, numberSyncMessage({
          event: SyncEvents.SETTINGS.MERGE_SEEN_MARKS,
          data: { _id, changes },
        }))
      }
      if (isFullRead(request)) return readSynced(syncChannel, () => handler(event, request, syncSetting, syncSeenMarkChanges))

      const result = await writeSynced([syncChannel, IpcChannels.SYNC_SETTINGS], () => handler(event, request, syncSetting, syncSeenMarkChanges))
      if (savedSetting) {
        try {
          await afterSave(request)
        } catch (err) {
          throw typeof err === 'string' ? err : err.toString()
        }
      }
      return { result, savedSetting }
    })
  }

  // Settings
  handleRequestsSavingSettings(IpcChannels.DB_SETTINGS, IpcChannels.SYNC_SETTINGS, async (event, { action, data }, syncSetting, syncSeenMarkChanges) => {
    try {
      switch (action) {
        case DBActions.SETTINGS.MERGE_SEEN_VIDEOS: {
          const { scope } = await resolveScope(data?.scope)
          const changes = await baseHandlers.settings.mergeSeenVideos(data?.update, scope)
          syncSeenMarkChanges(seenMarksSettingId('subscriptionSeenVideos', scope), changes)
          return changes
        }

        case DBActions.SETTINGS.MERGE_SEEN_POSTS: {
          const { scope } = await resolveScope(data?.scope)
          const changes = await baseHandlers.settings.mergeSeenPosts(data?.update, scope)
          syncSeenMarkChanges(seenMarksSettingId('subscriptionSeenPosts', scope), changes)
          return changes
        }

        case DBActions.SETTINGS.MERGE_SEEN_RSS_ITEMS: {
          const changes = await baseHandlers.settings.mergeSeenRssItems(data)
          syncSeenMarkChanges('rssFeedSeenItems', changes)
          return changes
        }

        case DBActions.GENERAL.FIND:
          return await baseHandlers.settings.find()

        case DBActions.SETTINGS.FIND_ONE:
          return typeof data === 'string' ? (await baseHandlers.settings._findOne(data))?.value : undefined

        case DBActions.GENERAL.UPSERT:
          // Destinations and executables require a native picker. Backup status is written by the scheduler.
          if (!canRendererWriteSetting(data._id, data.value)) {
            console.warn(`Refused a renderer write to the ${String(data._id)} setting`)
            return null
          }

          await baseHandlers.settings.upsert(data._id, data.value)
          syncSetting(data._id, data.value)
          return null

        case DBActions.GENERAL.DELETE:
          // Deleting resets a setting to its default, which the guard treats like an empty value
          if (!canRendererWriteSetting(data, '')) {
            console.warn(`Refused a renderer delete of the ${String(data)} setting`)
            return null
          }
          await baseHandlers.settings.delete(data)
          onSettingDeleted(data)
          return null

        default:
          // eslint-disable-next-line no-throw-literal
          throw 'invalid settings db action'
      }
    } catch (err) {
      if (typeof err === 'string') throw err
      else throw err.toString()
    }
  }, ({ action, data }) => action === DBActions.GENERAL.UPSERT ? onSettingUpserted(data) : undefined)

  // History
  handleRequestsSavingSettings(IpcChannels.DB_HISTORY, IpcChannels.SYNC_HISTORY, async (event, { action, data, scope: requestedScope }, syncSetting, syncSeenMarkChanges) => {
    const { scope, handlers } = await resolveScope(requestedScope)
    try {
      switch (action) {
        case DBActions.HISTORY.UPDATE_SUBSCRIPTION_STATE: {
          const result = await handlers.history.updateSubscriptionState(data)
          if (result.records.length > 0) {
            syncOtherWindows(IpcChannels.SYNC_HISTORY, event, scope, result.records.length === 1
              ? { event: SyncEvents.GENERAL.UPSERT, data: result.records[0] }
              : {
                  event: SyncEvents.HISTORY.APPLY_SYNC_CHANGES,
                  data: { insertions: [], updates: result.records, deletions: [] }
                })
          }
          if (result.seenVideos != null) syncSeenMarkChanges(seenMarksSettingId('subscriptionSeenVideos', scope), result.seenVideos)
          return result
        }

        case DBActions.GENERAL.FIND:
          // Strings cross IPC and the context bridge far faster than records.
          return await handlers.history._findSerialized()

        case DBActions.HISTORY.REMOVE_DUPLICATES:
          return await handlers.history.find()

        case DBActions.GENERAL.UPSERT:
          await handlers.history.upsert(data)
          syncOtherWindows(IpcChannels.SYNC_HISTORY, event, scope, { event: SyncEvents.GENERAL.UPSERT, data })
          return null

        case DBActions.GENERAL.OVERWRITE:
          if (typeof data === 'string') data = JSON.parse(data)
          await handlers.history.overwrite(data)
          syncOtherWindows(IpcChannels.SYNC_HISTORY, event, scope, { event: SyncEvents.GENERAL.OVERWRITE, data })
          return null

        case DBActions.HISTORY.MERGE_BACKUP:
        case DBActions.HISTORY.IMPORT: {
          if (typeof data === 'string') data = JSON.parse(data)
          const updates = action === DBActions.HISTORY.IMPORT
            ? await handlers.history.importRecords(data.records, data.rule)
            : await handlers.history.mergeBackup(data)
          const changes = { insertions: [], updates, deletions: [] }
          syncOtherWindows(IpcChannels.SYNC_HISTORY, event, scope, { event: SyncEvents.HISTORY.APPLY_SYNC_CHANGES, data: changes })
          // Strings cross IPC and the context bridge far faster than records.
          return JSON.stringify(updates)
        }

        case DBActions.HISTORY.APPLY_SYNC_CHANGES: {
          if (typeof data === 'string') data = JSON.parse(data)
          // Other windows must keep stored records that were newer than the sync.
          const skipped = new Set(await handlers.history.applySyncChanges(data))
          if (skipped.size > 0) data.insertions = data.insertions.filter(record => !skipped.has(record.videoId))
          syncOtherWindows(IpcChannels.SYNC_HISTORY, event, scope, { event: SyncEvents.HISTORY.APPLY_SYNC_CHANGES, data })
          return [...skipped]
        }

        case DBActions.HISTORY.UPDATE_WATCH_PROGRESS:
          await handlers.history.updateWatchProgress(data.videoId, data.watchProgress)
          syncOtherWindows(IpcChannels.SYNC_HISTORY, event, scope, { event: SyncEvents.HISTORY.UPDATE_WATCH_PROGRESS, data })
          return null

        case DBActions.HISTORY.UPDATE_PLAYLIST:
          await handlers.history.updateLastViewedPlaylist(data.videoId, data.lastViewedPlaylistId, data.lastViewedPlaylistType, data.lastViewedPlaylistItemId)
          syncOtherWindows(IpcChannels.SYNC_HISTORY, event, scope, { event: SyncEvents.HISTORY.UPDATE_PLAYLIST, data })
          return null

        case DBActions.HISTORY.UNSET_PLAYLIST_FOR_VIDEOS:
          await handlers.history.unsetLastViewedPlaylistForVideos(data.videoIds, data.lastViewedPlaylistId)
          syncOtherWindows(IpcChannels.SYNC_HISTORY, event, scope, { event: SyncEvents.HISTORY.UNSET_PLAYLIST_FOR_VIDEOS, data })
          return null

        case DBActions.HISTORY.UNSET_PLAYLISTS:
          await handlers.history.unsetLastViewedPlaylists(data)
          syncOtherWindows(IpcChannels.SYNC_HISTORY, event, scope, { event: SyncEvents.HISTORY.UNSET_PLAYLISTS, data })
          return null

        case DBActions.GENERAL.DELETE:
          await handlers.history.delete(data)
          syncOtherWindows(IpcChannels.SYNC_HISTORY, event, scope, { event: SyncEvents.GENERAL.DELETE, data })
          return null

        case DBActions.HISTORY.DELETE_OLDER_THAN: {
          if (
            typeof data !== 'number' ||
            !Number.isFinite(data) ||
            data < 0 ||
            data > Date.now()
          ) {
            throw new TypeError('invalid history cutoff')
          }

          const videoIds = await handlers.history.deleteOlderThan(data, getPlayingVideoIds())
          if (videoIds.length > 0) {
            syncOtherWindows(IpcChannels.SYNC_HISTORY, event, scope, { event: SyncEvents.GENERAL.DELETE_MULTIPLE, data: videoIds })
          }
          return videoIds
        }

        case DBActions.GENERAL.DELETE_ALL:
          await handlers.history.deleteAll()
          syncOtherWindows(IpcChannels.SYNC_HISTORY, event, scope, { event: SyncEvents.GENERAL.DELETE_ALL })
          return null

        default:
          // eslint-disable-next-line no-throw-literal
          throw 'invalid history db action'
      }
    } catch (err) {
      if (typeof err === 'string') throw err
      else throw err.toString()
    }
  })

  // Recommendation learning
  /** Data scopes whose expired records other windows have not heard about */
  const unsentRecommendationExpiries = new Set()
  handleDatastoreRequests(IpcChannels.DB_RECOMMENDATIONS, async (event, { action, data, scope: requestedScope }) => {
    const { scope, handlers } = await resolveScope(requestedScope)
    let result
    const scopeKey = scope ?? ''
    if (action === DBActions.GENERAL.FIND) {
      result = await handlers.recommendations.find({ onExpired: () => unsentRecommendationExpiries.add(scopeKey) })
    } else if (action === DBActions.GENERAL.UPSERT) result = await handlers.recommendations.record(data)
    else if (action === DBActions.GENERAL.DELETE_MULTIPLE) result = await handlers.recommendations.remove(data)
    else if (action === DBActions.GENERAL.DELETE_ALL) result = await handlers.recommendations.reset()
    else throw new Error('Invalid recommendation action')
    // The result carries its own revision. Reads only change what other
    // windows show when they removed expired records, which a read that failed
    // afterwards leaves to a later one. Every result but a recorded event's
    // holds every record, so it also brings those removals along.
    if (action !== DBActions.GENERAL.FIND || unsentRecommendationExpiries.has(scopeKey)) {
      if (action !== DBActions.GENERAL.UPSERT) unsentRecommendationExpiries.delete(scopeKey)
      sendToOtherAppWindows(event.sender, IpcChannels.SYNC_RECOMMENDATIONS, scope === null ? result : { ...result, scope })
    }
    return result
  })

  // Watch Stats
  handleDatastoreRequests(IpcChannels.DB_WATCH_STATS, async (event, { action, data, scope: requestedScope }) => {
    const { scope, handlers } = await resolveScope(requestedScope)
    try {
      switch (action) {
        case DBActions.GENERAL.FIND:
          return await handlers.watchStats.find()

        case DBActions.WATCH_STATS.MERGE_BACKUP: {
          const merged = await handlers.watchStats.mergeBackup(data)
          syncOtherWindows(IpcChannels.SYNC_WATCH_STATS, event, scope, { event: SyncEvents.GENERAL.OVERWRITE, data: merged })
          return merged
        }

        case DBActions.WATCH_STATS.ADD_WATCH_TIME: {
          const source = normalizeWatchTimeSource(data.source)
          await handlers.watchStats.addWatchTime(data.date, data.seconds, source)
          syncOtherWindows(IpcChannels.SYNC_WATCH_STATS, event, scope, {
            event: SyncEvents.WATCH_STATS.ADD_WATCH_TIME,
            data: { date: data.date, seconds: data.seconds, source },
          })
          return null
        }

        case DBActions.WATCH_STATS.MIGRATE_HISTORY:
          return await handlers.watchStats.migrateHistory()

        case DBActions.WATCH_STATS.GET_HISTORICAL_ADJUSTMENT:
          return await handlers.watchStats.getHistoricalAdjustment()

        case DBActions.WATCH_STATS.ADJUST_HISTORICAL_WATCH_TIME: {
          const result = await handlers.watchStats.adjustHistoricalWatchTime(
            data.defaultSpeed,
            data.channelPlaybackSpeeds
          )
          syncOtherWindows(IpcChannels.SYNC_WATCH_STATS, event, scope, { event: SyncEvents.WATCH_STATS.ADJUST_HISTORICAL_WATCH_TIME, data: result })
          return result
        }

        case DBActions.GENERAL.DELETE_ALL:
          await handlers.watchStats.deleteAll()
          syncOtherWindows(IpcChannels.SYNC_WATCH_STATS, event, scope, { event: SyncEvents.GENERAL.DELETE_ALL, data })
          return null

        default:
          // eslint-disable-next-line no-throw-literal
          throw 'invalid watch stats db action'
      }
    } catch (err) {
      if (typeof err === 'string') throw err
      else throw err.toString()
    }
  })

  // Profiles
  handleSyncedDatastoreRequests(IpcChannels.DB_PROFILES, IpcChannels.SYNC_PROFILES, async (event, { action, data }) => {
    try {
      switch (action) {
        case DBActions.GENERAL.CREATE: {
          const newProfile = await baseHandlers.profiles.create(data)
          syncOtherWindows(IpcChannels.SYNC_PROFILES, event, null, { event: SyncEvents.GENERAL.CREATE, data: newProfile })
          return newProfile
        }

        case DBActions.GENERAL.FIND:
          return await baseHandlers.profiles.find()

        case DBActions.GENERAL.UPSERT:
          await baseHandlers.profiles.upsert(data)
          syncOtherWindows(IpcChannels.SYNC_PROFILES, event, null, { event: SyncEvents.GENERAL.UPSERT, data })
          return null

        case DBActions.PROFILES.ADD_CHANNEL:
          await baseHandlers.profiles.addChannelToProfiles(data.channel, data.profileIds)
          syncOtherWindows(IpcChannels.SYNC_PROFILES, event, null, { event: SyncEvents.PROFILES.ADD_CHANNEL, data })
          return null

        case DBActions.PROFILES.REMOVE_CHANNEL:
          await baseHandlers.profiles.removeChannelFromProfiles(data.channelIds, data.profileIds)
          syncOtherWindows(IpcChannels.SYNC_PROFILES, event, null, { event: SyncEvents.PROFILES.REMOVE_CHANNEL, data })
          return null

        case DBActions.PROFILES.UPDATE_DETAILS: {
          const { numAffected } = await baseHandlers.profiles.updateDetails(data.profileId, data.details)
          if (numAffected > 0) {
            syncOtherWindows(IpcChannels.SYNC_PROFILES, event, null, { event: SyncEvents.PROFILES.UPDATE_DETAILS, data })
          }
          return null
        }

        case DBActions.PROFILES.UPDATE_CHANNEL_SETTINGS:
        case DBActions.PROFILES.BATCH_UPDATE_CHANNEL_SETTINGS: {
          const profileIds = data.updates
            ? await baseHandlers.profiles.batchUpdateChannelSettings(data.updates, data.profileIds)
            : await baseHandlers.profiles.updateChannelSettings(data.channel, data.profileIds)
          if (profileIds.length > 0) {
            syncOtherWindows(IpcChannels.SYNC_PROFILES, event, null, {
              event: SyncEvents.PROFILES.UPDATE_CHANNEL_SETTINGS,
              data: { ...data, profileIds }
            })
          }
          return profileIds
        }

        case DBActions.PROFILES.UPDATE_SUBSCRIPTION_DETAILS: {
          const result = await baseHandlers.profiles.updateSubscriptionDetails(data)
          const { profileIds } = result
          if (profileIds.length > 0) {
            syncOtherWindows(IpcChannels.SYNC_PROFILES, event, null, { event: SyncEvents.PROFILES.UPDATE_SUBSCRIPTION_DETAILS, data: { channels: data, profileIds } })
          }
          return result
        }

        case DBActions.PROFILES.SAVE_FROM_SYNC_IF_UNCHANGED: {
          const profile = await baseHandlers.profiles.saveFromSyncIfUnchanged(data.profile, data.previous)
          if (profile !== null) {
            syncOtherWindows(IpcChannels.SYNC_PROFILES, event, null, { event: SyncEvents.GENERAL.UPSERT, data: profile })
          }
          return profile
        }

        case DBActions.PROFILES.UPDATE_SUBSCRIPTIONS_IF_UNCHANGED: {
          const profile = await baseHandlers.profiles.updateSubscriptionsIfUnchanged(data.profileId, data.subscriptions, data.previous)
          if (profile !== null) {
            syncOtherWindows(IpcChannels.SYNC_PROFILES, event, null, { event: SyncEvents.GENERAL.UPSERT, data: profile })
          }
          return profile
        }

        case DBActions.PROFILES.UPDATE_PLAYLIST_BOOKMARKS: {
          const profile = await baseHandlers.profiles.updatePlaylistBookmarks(data.profileId, data.playlistBookmarks)
          if (profile !== null) {
            syncOtherWindows(IpcChannels.SYNC_PROFILES, event, null, { event: SyncEvents.GENERAL.UPSERT, data: profile })
          }
          return profile
        }

        case DBActions.PROFILES.MERGE_BACKUP:
        case DBActions.PROFILES.MERGE_IMPORTED: {
          const profile = action === DBActions.PROFILES.MERGE_IMPORTED
            ? await baseHandlers.profiles.mergeImported(data)
            : await baseHandlers.profiles.mergeBackup(data)
          syncOtherWindows(IpcChannels.SYNC_PROFILES, event, null, { event: SyncEvents.GENERAL.UPSERT, data: profile })
          return profile
        }

        case DBActions.GENERAL.DELETE:
          await baseHandlers.profiles.delete(data)
          syncOtherWindows(IpcChannels.SYNC_PROFILES, event, null, { event: SyncEvents.GENERAL.DELETE, data })
          return null

        default:
          // eslint-disable-next-line no-throw-literal
          throw 'invalid profile db action'
      }
    } catch (err) {
      if (typeof err === 'string') throw err
      else throw err.toString()
    }
  })

  // Playlists
  // ! NOTE: A lot of these actions are currently not used for anything
  // As such, only the currently used actions have synchronization implemented
  // The remaining should have it implemented only when playlists
  // get fully implemented into the app
  handleSyncedDatastoreRequests(IpcChannels.DB_PLAYLISTS, IpcChannels.SYNC_PLAYLISTS, async (event, { action, data, scope: requestedScope }) => {
    const { scope, handlers } = await resolveScope(requestedScope)
    try {
      switch (action) {
        case DBActions.GENERAL.CREATE:
          await handlers.playlists.create(data)
          syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.GENERAL.CREATE, data })
          return null

        case DBActions.GENERAL.FIND:
          // Strings cross IPC and the context bridge far faster than large
          // playlists' object graphs, as with history.
          return (await handlers.playlists.find()).map(playlist => JSON.stringify(playlist))

        case DBActions.GENERAL.UPSERT:
          if (typeof data === 'string') data = JSON.parse(data)
          await handlers.playlists.upsert(data)
          syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.GENERAL.UPSERT, data })
          return null

        case DBActions.PLAYLISTS.UPDATE: {
          if (typeof data === 'string') data = JSON.parse(data)
          const saved = await handlers.playlists.update(data)
          if (saved) {
            syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.GENERAL.UPSERT, data })
          }
          return saved
        }

        case DBActions.PLAYLISTS.REORDER_VIDEOS: {
          const videos = await handlers.playlists.reorderVideos(data._id, data.lastUpdatedAt, data.playlistItemIds)
          if (videos) {
            syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.GENERAL.UPSERT, data: { _id: data._id, lastUpdatedAt: data.lastUpdatedAt, videos } })
          }
          return videos
        }

        case DBActions.PLAYLISTS.MERGE_BACKUP: {
          if (typeof data === 'string') data = JSON.parse(data)
          const playlist = await handlers.playlists.mergeBackup(data)
          syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.GENERAL.UPSERT, data: playlist })
          // Strings cross IPC and the context bridge far faster than records.
          return JSON.stringify(playlist)
        }

        case DBActions.PLAYLISTS.UPSERT_IF_UNCHANGED: {
          const saved = await handlers.playlists.upsertIfUnchanged(data.playlist, data.previous)
          if (saved) {
            syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.GENERAL.UPSERT, data: data.playlist })
          }
          return saved
        }

        case DBActions.PLAYLISTS.UPDATE_SORT_ORDER: {
          const saved = await handlers.playlists.updateSortOrder(data._id, data.sortOrder)
          if (saved) {
            syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.GENERAL.UPSERT, data })
          }
          return saved
        }

        case DBActions.PLAYLISTS.REPAIR_METADATA:
          return await handlers.playlists.repairMetadata(data, update => {
            syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.PLAYLISTS.REPAIR_METADATA, data: update })
          })

        case DBActions.PLAYLISTS.UPSERT_VIDEO: {
          const result = await handlers.playlists.upsertVideoByPlaylistId(data._id, data.lastUpdatedAt, data.videoData)

          // Nothing was written when the video is already in the playlist or the
          // playlist is gone, so the other windows have nothing to apply
          if (result.status === PlaylistVideoAddResult.ADDED) {
            data.addVideosToTop = result.addVideosToTop
            data.lastUpdatedAt = result.lastUpdatedAt
            syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.PLAYLISTS.UPSERT_VIDEO, data })
          }

          return result
        }

        case DBActions.PLAYLISTS.UPSERT_VIDEOS: {
          const result = await handlers.playlists.upsertVideosByPlaylistId(data._id, data.lastUpdatedAt, data.videos, data.deduplicate)
          if (result.status === PlaylistVideoAddResult.ADDED) {
            data.videos = result.videos
            data.addVideosToTop = result.addVideosToTop
            data.lastUpdatedAt = result.lastUpdatedAt
            syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.PLAYLISTS.UPSERT_VIDEOS, data })
          }
          return result
        }

        case DBActions.GENERAL.DELETE:
          await handlers.playlists.delete(data)
          syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.GENERAL.DELETE, data })
          return null

        case DBActions.PLAYLISTS.DELETE_VIDEO_ID:
          await handlers.playlists.deleteVideoIdByPlaylistId(data._id, data.lastUpdatedAt, data.videoId, data.playlistItemId)
          syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.PLAYLISTS.DELETE_VIDEO, data })
          return null

        case DBActions.PLAYLISTS.DELETE_VIDEO_IDS:
          await handlers.playlists.deleteVideoIdsByPlaylistId(data._id, data.lastUpdatedAt, data.playlistItemIds)
          syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.PLAYLISTS.DELETE_VIDEOS, data })
          return null

        case DBActions.PLAYLISTS.DELETE_ALL_VIDEOS:
          await handlers.playlists.deleteAllVideosByPlaylistId(data)
          syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.PLAYLISTS.DELETE_ALL_VIDEOS, data })
          return null

        case DBActions.GENERAL.DELETE_MULTIPLE:
          await handlers.playlists.deleteMultiple(data)
          syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.GENERAL.DELETE_MULTIPLE, data })
          return null

        case DBActions.GENERAL.DELETE_ALL:
          await handlers.playlists.deleteAll()
          syncOtherWindows(IpcChannels.SYNC_PLAYLISTS, event, scope, { event: SyncEvents.GENERAL.DELETE_ALL })
          return null

        default:
          // eslint-disable-next-line no-throw-literal
          throw 'invalid playlist db action'
      }
    } catch (err) {
      if (typeof err === 'string') throw err
      else throw err.toString()
    }
  })

  // ************** //
  // Search History
  handleSyncedDatastoreRequests(IpcChannels.DB_SEARCH_HISTORY, IpcChannels.SYNC_SEARCH_HISTORY, async (event, { action, data, scope: requestedScope }) => {
    const { scope, handlers } = await resolveScope(requestedScope)
    try {
      switch (action) {
        case DBActions.GENERAL.FIND:
          return await handlers.searchHistory.find()

        case DBActions.GENERAL.UPSERT: {
          const updatedEntry = await handlers.searchHistory.upsert(data)
          // null means the history was cleared or the entry removed after the search, so nothing was saved.
          if (updatedEntry !== null) {
            syncOtherWindows(IpcChannels.SYNC_SEARCH_HISTORY, event, scope, { event: SyncEvents.GENERAL.UPSERT, data: updatedEntry })
          }
          return updatedEntry
        }

        case DBActions.SEARCH_HISTORY.MERGE_IMPORTED: {
          const entries = await handlers.searchHistory.mergeImported(data)
          syncOtherWindows(IpcChannels.SYNC_SEARCH_HISTORY, event, scope, { event: SyncEvents.GENERAL.OVERWRITE, data: entries })
          return entries
        }

        case DBActions.GENERAL.DELETE:
          await handlers.searchHistory.delete(data)
          syncOtherWindows(IpcChannels.SYNC_SEARCH_HISTORY, event, scope, { event: SyncEvents.GENERAL.DELETE, data })
          return null

        case DBActions.SEARCH_HISTORY.DELETE_OLDER_THAN: {
          if (
            typeof data !== 'number' ||
            !Number.isFinite(data) ||
            data < 0 ||
            data > Date.now()
          ) {
            throw new TypeError('invalid search history cutoff')
          }

          const remaining = await handlers.searchHistory.deleteOlderThan(data)
          if (remaining !== null) {
            // find() sorts the list, as OVERWRITE expects.
            syncOtherWindows(IpcChannels.SYNC_SEARCH_HISTORY, event, scope, { event: SyncEvents.GENERAL.OVERWRITE, data: remaining })
          }
          return remaining
        }

        case DBActions.GENERAL.DELETE_ALL:
          await handlers.searchHistory.deleteAll()
          syncOtherWindows(IpcChannels.SYNC_SEARCH_HISTORY, event, scope, { event: SyncEvents.GENERAL.DELETE_ALL })
          return null

        default:
          // eslint-disable-next-line no-throw-literal
          throw 'invalid search history db action'
      }
    } catch (err) {
      if (typeof err === 'string') throw err
      else throw err.toString()
    }
  })

  // Subscription cache
  handleSyncedDatastoreRequests(IpcChannels.DB_SUBSCRIPTION_CACHE, IpcChannels.SYNC_SUBSCRIPTION_CACHE, async (event, { action, data }) => {
    try {
      switch (action) {
        case DBActions.GENERAL.FIND:
          // Strings cross IPC and the context bridge far faster than records.
          return await baseHandlers.subscriptionCache._findSerialized()

        case DBActions.SUBSCRIPTION_CACHE.UPDATE_VIDEOS_BY_CHANNEL:
          if (!await baseHandlers.subscriptionCache.updateVideosByChannelId(data.channelId, data.entries, data.timestamp)) return false
          syncOtherWindows(IpcChannels.SYNC_SUBSCRIPTION_CACHE, event, null, { event: SyncEvents.SUBSCRIPTION_CACHE.UPDATE_VIDEOS_BY_CHANNEL, data })
          return null

        case DBActions.SUBSCRIPTION_CACHE.MARK_ENTRIES_AS_SEEN:
          await baseHandlers.subscriptionCache.markEntriesAsSeen(data.channelId, data.tab, data.entries)
          syncOtherWindows(IpcChannels.SYNC_SUBSCRIPTION_CACHE, event, null, { event: SyncEvents.SUBSCRIPTION_CACHE.MARK_ENTRIES_AS_SEEN, data })
          return null

        case DBActions.SUBSCRIPTION_CACHE.MARK_ENTRIES_AS_SEEN_MANY:
          await baseHandlers.subscriptionCache.markEntriesAsSeenMany(data)
          syncOtherWindows(IpcChannels.SYNC_SUBSCRIPTION_CACHE, event, null, { event: SyncEvents.SUBSCRIPTION_CACHE.MARK_ENTRIES_AS_SEEN_MANY, data })
          return null

        case DBActions.SUBSCRIPTION_CACHE.UPDATE_FEEDS: {
          const replacements = []
          const applied = await baseHandlers.subscriptionCache.updateFeeds(data, replacement => replacements.push(replacement))
          const updates = data.filter((_, index) => applied[index])
          recordSubscriptionFeedTitles(updates)
          observeSubscriptionFeedReplacements(replacements)
          if (updates.length > 0) {
            syncOtherWindows(IpcChannels.SYNC_SUBSCRIPTION_CACHE, event, null, { event: SyncEvents.SUBSCRIPTION_CACHE.UPDATE_FEEDS, data: updates })
          }
          return applied
        }

        case DBActions.SUBSCRIPTION_CACHE.UPDATE_LIVE_STREAMS_BY_CHANNEL:
          if (!await baseHandlers.subscriptionCache.updateLiveStreamsByChannelId(data.channelId, data.entries, data.timestamp)) return false
          syncOtherWindows(IpcChannels.SYNC_SUBSCRIPTION_CACHE, event, null, { event: SyncEvents.SUBSCRIPTION_CACHE.UPDATE_LIVE_STREAMS_BY_CHANNEL, data })
          return null

        case DBActions.SUBSCRIPTION_CACHE.UPDATE_SHORTS_BY_CHANNEL:
          if (!await baseHandlers.subscriptionCache.updateShortsByChannelId(data.channelId, data.entries, data.timestamp)) return false
          syncOtherWindows(IpcChannels.SYNC_SUBSCRIPTION_CACHE, event, null, { event: SyncEvents.SUBSCRIPTION_CACHE.UPDATE_SHORTS_BY_CHANNEL, data })
          return null

        case DBActions.SUBSCRIPTION_CACHE.UPDATE_SHORTS_WITH_CHANNEL_PAGE_SHORTS_BY_CHANNEL:
          await baseHandlers.subscriptionCache.updateShortsWithChannelPageShortsByChannelId(data.channelId, data.entries)
          syncOtherWindows(IpcChannels.SYNC_SUBSCRIPTION_CACHE, event, null, { event: SyncEvents.SUBSCRIPTION_CACHE.UPDATE_SHORTS_WITH_CHANNEL_PAGE_SHORTS_BY_CHANNEL, data })
          return null

        case DBActions.SUBSCRIPTION_CACHE.UPDATE_COMMUNITY_POSTS_BY_CHANNEL:
          if (!await baseHandlers.subscriptionCache.updateCommunityPostsByChannelId(data.channelId, data.entries, data.timestamp)) return false
          syncOtherWindows(IpcChannels.SYNC_SUBSCRIPTION_CACHE, event, null, { event: SyncEvents.SUBSCRIPTION_CACHE.UPDATE_COMMUNITY_POSTS_BY_CHANNEL, data })
          return null

        case DBActions.GENERAL.DELETE_MULTIPLE:
          await baseHandlers.subscriptionCache.deleteMultipleChannels(data)
          syncOtherWindows(IpcChannels.SYNC_SUBSCRIPTION_CACHE, event, null, { event: SyncEvents.GENERAL.DELETE_MULTIPLE, data })
          return null

        case DBActions.GENERAL.DELETE_ALL:
          await baseHandlers.subscriptionCache.deleteAll()
          syncOtherWindows(IpcChannels.SYNC_SUBSCRIPTION_CACHE, event, null, { event: SyncEvents.GENERAL.DELETE_ALL, data })
          return null

        default:
          // eslint-disable-next-line no-throw-literal
          throw 'invalid subscriptionCache db action'
      }
    } catch (err) {
      if (typeof err === 'string') throw err
      else throw err.toString()
    }
  })

  // RSS and other platforms' feed cache
  handleSyncedDatastoreRequests(IpcChannels.DB_FEED_CACHE, IpcChannels.SYNC_FEED_CACHE, async (event, { action, data }) => {
    try {
      switch (action) {
        case DBActions.GENERAL.FIND:
          // Strings cross IPC and the context bridge far faster than records.
          return await baseHandlers.feedCache._findSerialized()

        case DBActions.FEED_CACHE.WRITE:
          if (!isFeedCacheChange(data)) throw new TypeError('invalid feed cache change')
          await baseHandlers.feedCache.write(data)
          syncOtherWindows(IpcChannels.SYNC_FEED_CACHE, event, null, { event: SyncEvents.GENERAL.UPSERT, data })
          return null

        case DBActions.GENERAL.DELETE_ALL:
          await baseHandlers.feedCache.deleteAll()
          syncOtherWindows(IpcChannels.SYNC_FEED_CACHE, event, null, { event: SyncEvents.GENERAL.DELETE_ALL })
          return null

        default:
          // eslint-disable-next-line no-throw-literal
          throw 'invalid feed cache db action'
      }
    } catch (err) {
      if (typeof err === 'string') throw err
      else throw err.toString()
    }
  })

  // Channel pages saved for offline use and searches, see src/channelIndex.js.
  // Windows read it for each page, so it needs no syncing between them.
  handleDatastoreRequests(IpcChannels.DB_CHANNEL_INDEX, async (_event, { action, data }) => {
    try {
      switch (action) {
        case DBActions.CHANNEL_INDEX.SAVE_CHANNEL:
          if (!isChannelIndexChannelWrite(data)) throw new TypeError('invalid channel index channel')
          return await baseHandlers.channelIndex.saveChannel(data)

        case DBActions.CHANNEL_INDEX.SAVE_TAB:
          if (!isChannelIndexTabWrite(data)) throw new TypeError('invalid channel index tab')
          return await baseHandlers.channelIndex.saveTab(data)

        case DBActions.CHANNEL_INDEX.SAVE_PLAYLIST:
          if (!isChannelIndexPlaylistWrite(data)) throw new TypeError('invalid channel index playlist')
          return await baseHandlers.channelIndex.savePlaylist(data)

        case DBActions.CHANNEL_INDEX.SET_CRAWLED:
          if (!isChannelIndexId(data?.channelId) || typeof data.failed !== 'boolean') throw new TypeError('invalid channel index channel')
          return await baseHandlers.channelIndex.setCrawled(data.channelId, data.failed)

        case DBActions.CHANNEL_INDEX.GET_CHANNEL:
          if (!isChannelIndexId(data)) throw new TypeError('invalid channel ID')
          return await baseHandlers.channelIndex.getChannel(data)

        case DBActions.CHANNEL_INDEX.GET_CHANNELS:
          if (!isChannelIndexIdList(data)) throw new TypeError('invalid channel IDs')
          return await baseHandlers.channelIndex.getChannels(data)

        case DBActions.CHANNEL_INDEX.GET_PLAYLIST_COUNTS:
          if (!isChannelIndexIdList(data)) throw new TypeError('invalid playlist IDs')
          return await baseHandlers.channelIndex.getPlaylistCounts(data)

        case DBActions.CHANNEL_INDEX.FIND_VIDEOS:
          if (!isChannelIndexIdList(data)) throw new TypeError('invalid channel IDs')
          return await baseHandlers.channelIndex.findVideos(data)

        case DBActions.CHANNEL_INDEX.GET_STATS:
          return await baseHandlers.channelIndex.getStats()

        case DBActions.GENERAL.DELETE_ALL:
          return await baseHandlers.channelIndex.deleteAll()

        default:
          // eslint-disable-next-line no-throw-literal
          throw 'invalid channel index db action'
      }
    } catch (err) {
      if (typeof err === 'string') throw err
      else throw err.toString()
    }
  })

  function getPlayingVideoIds() {
    const videoIds = []

    for (const window of BrowserWindow.getAllWindows()) {
      const tabManager = TabManager.getForWindow(window.id)
      if (!tabManager) { continue }

      for (const tab of tabManager.tabs.values()) {
        if (!tab.isPlaying) { continue }

        const videoId = URL.parse(tab.url)?.hash.match(/^#\/watch\/(?<videoId>[^/?]+)/)?.groups?.videoId
        if (videoId) {
          videoIds.push(decodeURIComponent(videoId))
        }
      }
    }

    return videoIds
  }
}
