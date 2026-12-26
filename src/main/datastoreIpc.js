import { BrowserWindow } from 'electron'

import { DBActions, IpcChannels, PlaylistVideoAddResult, SyncEvents } from '../constants'
import * as baseHandlers from '../datastores/handlers/base'
import * as datastoreApi from '../datastores/opentubex/api.js'
import { dispatchDatastoreAction, SEEN_MARKS_SYNC_EVENT, serializeDatastoreError } from '../datastores/opentubex/protocol.js'
import { handleTrusted, sendToOtherAppWindows } from './ipc'
import { numberSyncMessage, readSynced, settingRevision, settingSyncMessage, writeSynced } from './datastoreSync'
import { canRendererWriteSetting } from './settingWriteGuard'
import { TabManager } from './tabs/TabManager'
import { recordSubscriptionFeedTitles } from './videoMetadataCache'
import { observeSubscriptionFeedReplacements } from './removedVideos'
import { hasSeenMarkChanges } from '../seenMarks.js'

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
 * Changes the other windows receive as they were requested: the event they get
 * and the write, by action.
 * @typedef {Record<number | string, [syncEvent: number | string, write: (store: any, data: any) => Promise<unknown>]>} MirroredChanges
 */

/** @type {MirroredChanges} */
const HISTORY_CHANGES = {
  [DBActions.GENERAL.OVERWRITE]: [SyncEvents.GENERAL.OVERWRITE, (store, data) => store.overwrite(data)],
  [DBActions.HISTORY.UPDATE_WATCH_PROGRESS]: [SyncEvents.HISTORY.UPDATE_WATCH_PROGRESS, (store, data) => store.updateWatchProgress(data.videoId, data.watchProgress)],
  [DBActions.HISTORY.UPDATE_PLAYLIST]: [SyncEvents.HISTORY.UPDATE_PLAYLIST, (store, data) => store.updateLastViewedPlaylist(data.videoId, data.lastViewedPlaylistId, data.lastViewedPlaylistType, data.lastViewedPlaylistItemId)],
  [DBActions.HISTORY.UNSET_PLAYLIST_FOR_VIDEOS]: [SyncEvents.HISTORY.UNSET_PLAYLIST_FOR_VIDEOS, (store, data) => store.unsetLastViewedPlaylistForVideos(data.videoIds, data.lastViewedPlaylistId)],
  [DBActions.HISTORY.UNSET_PLAYLISTS]: [SyncEvents.HISTORY.UNSET_PLAYLISTS, (store, data) => store.unsetLastViewedPlaylists(data)],
  [DBActions.GENERAL.DELETE]: [SyncEvents.GENERAL.DELETE, (store, data) => store.delete(data)],
  [DBActions.GENERAL.DELETE_ALL]: [SyncEvents.GENERAL.DELETE_ALL, (store) => store.deleteAll()],
}

/** @type {MirroredChanges} */
const PROFILE_CHANGES = {
  [DBActions.GENERAL.UPSERT]: [SyncEvents.GENERAL.UPSERT, (store, data) => store.upsert(data)],
  [DBActions.PROFILES.ADD_CHANNEL]: [SyncEvents.PROFILES.ADD_CHANNEL, (store, data) => store.addChannelToProfiles(data.channel, data.profileIds)],
  [DBActions.PROFILES.REMOVE_CHANNEL]: [SyncEvents.PROFILES.REMOVE_CHANNEL, (store, data) => store.removeChannelFromProfiles(data.channelIds, data.profileIds)],
  [DBActions.GENERAL.DELETE]: [SyncEvents.GENERAL.DELETE, (store, data) => store.delete(data)],
}

/** @type {MirroredChanges} */
const PLAYLIST_CHANGES = {
  [DBActions.GENERAL.CREATE]: [SyncEvents.GENERAL.CREATE, (store, data) => store.create(data)],
  [DBActions.GENERAL.UPSERT]: [SyncEvents.GENERAL.UPSERT, (store, data) => store.upsert(data)],
  [DBActions.GENERAL.DELETE]: [SyncEvents.GENERAL.DELETE, (store, data) => store.delete(data)],
  [DBActions.PLAYLISTS.DELETE_VIDEO_ID]: [SyncEvents.PLAYLISTS.DELETE_VIDEO, (store, data) => store.deleteVideoIdByPlaylistId(data._id, data.lastUpdatedAt, data.videoId, data.playlistItemId)],
  [DBActions.PLAYLISTS.DELETE_VIDEO_IDS]: [SyncEvents.PLAYLISTS.DELETE_VIDEOS, (store, data) => store.deleteVideoIdsByPlaylistId(data._id, data.lastUpdatedAt, data.playlistItemIds)],
  [DBActions.PLAYLISTS.DELETE_ALL_VIDEOS]: [SyncEvents.PLAYLISTS.DELETE_ALL_VIDEOS, (store, data) => store.deleteAllVideosByPlaylistId(data)],
  [DBActions.GENERAL.DELETE_MULTIPLE]: [SyncEvents.GENERAL.DELETE_MULTIPLE, (store, data) => store.deleteMultiple(data)],
  [DBActions.GENERAL.DELETE_ALL]: [SyncEvents.GENERAL.DELETE_ALL, (store) => store.deleteAll()],
}

/** @type {MirroredChanges} */
const SEARCH_HISTORY_CHANGES = {
  [DBActions.GENERAL.DELETE]: [SyncEvents.GENERAL.DELETE, (store, data) => store.delete(data)],
  [DBActions.GENERAL.DELETE_ALL]: [SyncEvents.GENERAL.DELETE_ALL, (store) => store.deleteAll()],
}

/** @type {MirroredChanges} */
const SUBSCRIPTION_CACHE_CHANGES = {
  [DBActions.SUBSCRIPTION_CACHE.UPDATE_SHORTS_WITH_CHANNEL_PAGE_SHORTS_BY_CHANNEL]: [SyncEvents.SUBSCRIPTION_CACHE.UPDATE_SHORTS_WITH_CHANNEL_PAGE_SHORTS_BY_CHANNEL, (store, data) => store.updateShortsWithChannelPageShortsByChannelId(data.channelId, data.entries)],
  [DBActions.GENERAL.DELETE_MULTIPLE]: [SyncEvents.GENERAL.DELETE_MULTIPLE, (store, data) => store.deleteMultipleChannels(data)],
  [DBActions.GENERAL.DELETE_ALL]: [SyncEvents.GENERAL.DELETE_ALL, (store) => store.deleteAll()],
}

/**
 * Registers the handlers through which windows read and write the datastores.
 * Changes are forwarded to the other windows.
 * @param {{
 *   datastoreRequests: ReturnType<typeof import('./datastoreRequests').createDatastoreRequestTracker>,
 *   onSettingUpserted: (setting: { _id: string, value: any }) => Promise<void>
 * }} options
 */
export function setupDatastoreIpc({ datastoreRequests, onSettingUpserted }) {
  /**
   * Replies are objects, `{ error }` when the request failed, so the window
   * can rebuild the error, see `throwDatastoreError`. Requests whose data a
   * window serialized in a worker arrive as JSON text.
   * @param {string} channel
   * @param {(event: import('electron').IpcMainInvokeEvent, request: { action: number | string, data: any, scope?: unknown }) => Promise<object>} handler
   */
  function handleDatastoreReplies(channel, handler) {
    handleTrusted(channel, (event, request) => datastoreRequests.track((async () => {
      try {
        const { serialized, ...parsed } = request
        if (serialized === true && typeof parsed.data === 'string') parsed.data = JSON.parse(parsed.data)
        return await handler(event, parsed)
      } catch (error) {
        return { error: serializeDatastoreError(error) }
      }
    })()))
  }

  /**
   * Like `handleDatastoreReplies` for datastores that other windows don't
   * mirror. Replies are `{ result }`.
   * @param {string} channel
   * @param {(event: import('electron').IpcMainInvokeEvent, request: { action: number | string, data: any, scope?: unknown }) => Promise<unknown>} handler
   */
  function handleDatastoreRequests(channel, handler) {
    handleDatastoreReplies(channel, async (event, request) => ({ result: await handler(event, request) }))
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
   * Runs a request for one of `changes`, or for one of the methods OpenTubeX
   * added, see `src/datastores/opentubex/api.js`.
   * @param {import('../datastores/opentubex/protocol.js').DatastoreApi} api
   * @param {{ action: number | string, data: unknown }} request
   * @param {{ event: import('electron').IpcMainInvokeEvent, syncChannel: string, scope: string | null, store: unknown, changes?: MirroredChanges } & Record<string, unknown>} context
   */
  async function dispatch(api, { action, data }, { event, syncChannel, scope, changes = {}, ...context }) {
    if (Object.hasOwn(changes, action)) {
      const [syncEvent, write] = changes[action]
      await write(context.store, data)
      syncOtherWindows(syncChannel, event, scope, { event: syncEvent, data })
      return null
    }
    return dispatchDatastoreAction(api, action, data, {
      ...context,
      scope,
      broadcast: message => syncOtherWindows(syncChannel, event, scope, message),
      getPlayingVideoIds,
    })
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
   * @param {(event: import('electron').IpcMainInvokeEvent, request: { action: number | string, data: any, scope?: unknown }) => Promise<unknown>} handler
   * @param {string[]} [otherSyncChannels]
   */
  function handleSyncedDatastoreRequests(channel, syncChannel, handler, otherSyncChannels = []) {
    handleDatastoreReplies(channel, async (event, request) => {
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
   *   request: { action: number | string, data: any, scope?: unknown },
   *   syncSetting: (_id: string, value: unknown) => void,
   *   syncSeenMarkChanges: SyncSeenMarkChanges
   * ) => Promise<unknown>} handler
   * @param {(request: { action: number | string, data: any }) => Promise<void> | void} [afterSave]
   */
  function handleRequestsSavingSettings(channel, syncChannel, handler, afterSave = () => {}) {
    handleDatastoreReplies(channel, async (event, request) => {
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
          event: SEEN_MARKS_SYNC_EVENT,
          data: { _id, changes },
        }))
      }
      if (isFullRead(request)) return readSynced(syncChannel, () => handler(event, request, syncSetting, syncSeenMarkChanges))

      const result = await writeSynced([syncChannel, IpcChannels.SYNC_SETTINGS], () => handler(event, request, syncSetting, syncSeenMarkChanges))
      if (savedSetting) await afterSave(request)
      return { result, savedSetting }
    })
  }

  // Settings
  handleRequestsSavingSettings(IpcChannels.DB_SETTINGS, IpcChannels.SYNC_SETTINGS, async (event, request, syncSetting, syncSeenMarkChanges) => {
    const { action, data } = request
    switch (action) {
      case DBActions.GENERAL.FIND:
        return await baseHandlers.settings.find()

      case DBActions.GENERAL.UPSERT:
        // Destinations and executables require a native picker. Backup status is written by the scheduler.
        if (!canRendererWriteSetting(data._id, data.value)) {
          console.warn(`Refused a renderer write to the ${String(data._id)} setting`)
          return null
        }

        await baseHandlers.settings.upsert(data._id, data.value)
        syncSetting(data._id, data.value)
        return null

      default:
        return dispatch(datastoreApi.settings, request, {
          event,
          syncChannel: IpcChannels.SYNC_SETTINGS,
          // The seen marks of the window's data scope
          scope: (await resolveScope(request.scope)).scope,
          store: baseHandlers.settings,
          syncSeenMarkChanges,
          settingRevision,
        })
    }
  }, ({ action, data }) => action === DBActions.GENERAL.UPSERT ? onSettingUpserted(data) : undefined)

  // History
  handleRequestsSavingSettings(IpcChannels.DB_HISTORY, IpcChannels.SYNC_HISTORY, async (event, request, _syncSetting, syncSeenMarkChanges) => {
    const { scope, handlers } = await resolveScope(request.scope)
    // Strings cross IPC and the context bridge far faster than records.
    if (request.action === DBActions.GENERAL.FIND) return await handlers.history._findSerialized()
    return dispatch(datastoreApi.history, request, { event, syncChannel: IpcChannels.SYNC_HISTORY, scope, store: handlers.history, syncSeenMarkChanges, changes: HISTORY_CHANGES })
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
  handleDatastoreRequests(IpcChannels.DB_WATCH_STATS, async (event, request) => {
    const { scope, handlers } = await resolveScope(request.scope)
    return dispatch(datastoreApi.watchStats, request, { event, syncChannel: IpcChannels.SYNC_WATCH_STATS, scope, store: handlers.watchStats })
  })

  // Profiles
  handleSyncedDatastoreRequests(IpcChannels.DB_PROFILES, IpcChannels.SYNC_PROFILES, async (event, request) => {
    const { action, data } = request
    switch (action) {
      case DBActions.GENERAL.CREATE: {
        const newProfile = await baseHandlers.profiles.create(data)
        syncOtherWindows(IpcChannels.SYNC_PROFILES, event, null, { event: SyncEvents.GENERAL.CREATE, data: newProfile })
        return newProfile
      }

      case DBActions.GENERAL.FIND:
        return await baseHandlers.profiles.find()

      default:
        return dispatch(datastoreApi.profiles, request, { event, syncChannel: IpcChannels.SYNC_PROFILES, scope: null, store: baseHandlers.profiles, changes: PROFILE_CHANGES })
    }
  })

  // Playlists
  handleSyncedDatastoreRequests(IpcChannels.DB_PLAYLISTS, IpcChannels.SYNC_PLAYLISTS, async (event, request) => {
    const { action, data } = request
    const { scope, handlers } = await resolveScope(request.scope)
    switch (action) {
      case DBActions.GENERAL.FIND:
        // Strings cross IPC and the context bridge far faster than large
        // playlists' object graphs, as with history.
        return await handlers.playlists.findSerialized()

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

      default:
        return dispatch(datastoreApi.playlists, request, { event, syncChannel: IpcChannels.SYNC_PLAYLISTS, scope, store: handlers.playlists, changes: PLAYLIST_CHANGES })
    }
  })

  // ************** //
  // Search History
  handleSyncedDatastoreRequests(IpcChannels.DB_SEARCH_HISTORY, IpcChannels.SYNC_SEARCH_HISTORY, async (event, request) => {
    const { action, data } = request
    const { scope, handlers } = await resolveScope(request.scope)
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

      default:
        return dispatch(datastoreApi.searchHistory, request, { event, syncChannel: IpcChannels.SYNC_SEARCH_HISTORY, scope, store: handlers.searchHistory, changes: SEARCH_HISTORY_CHANGES })
    }
  })

  // Subscription cache
  handleSyncedDatastoreRequests(IpcChannels.DB_SUBSCRIPTION_CACHE, IpcChannels.SYNC_SUBSCRIPTION_CACHE, async (event, request) => {
    // Strings cross IPC and the context bridge far faster than records.
    if (request.action === DBActions.GENERAL.FIND) return await baseHandlers.subscriptionCache._findSerialized()
    return dispatch(datastoreApi.subscriptionCache, request, {
      event,
      syncChannel: IpcChannels.SYNC_SUBSCRIPTION_CACHE,
      scope: null,
      store: baseHandlers.subscriptionCache,
      changes: SUBSCRIPTION_CACHE_CHANGES,
      recordSubscriptionFeedTitles,
      observeSubscriptionFeedReplacements,
    })
  })

  // RSS and other platforms' feed cache
  handleSyncedDatastoreRequests(IpcChannels.DB_FEED_CACHE, IpcChannels.SYNC_FEED_CACHE, (event, request) => (
    dispatch(datastoreApi.feedCache, request, { event, syncChannel: IpcChannels.SYNC_FEED_CACHE, scope: null, store: baseHandlers.feedCache })
  ))

  // Personal comment pins. Windows read the pins of each video they show, and
  // reload them when another window changes them.
  handleDatastoreRequests(IpcChannels.DB_COMMENT_PINS, async (event, request) => {
    const { scope, handlers } = await resolveScope(request.scope)
    return dispatch(datastoreApi.commentPins, request, { event, syncChannel: IpcChannels.SYNC_COMMENT_PINS, scope, store: handlers.commentPins })
  })

  // The ratings of the YouTube account, see src/accountRatings.js
  handleSyncedDatastoreRequests(IpcChannels.DB_ACCOUNT_RATINGS, IpcChannels.SYNC_ACCOUNT_RATINGS, (event, request) => (
    dispatch(datastoreApi.accountRatings, request, { event, syncChannel: IpcChannels.SYNC_ACCOUNT_RATINGS, scope: null, store: baseHandlers.accountRatings })
  ))

  // Channel pages saved for offline use and searches, see src/channelIndex.js.
  // Windows read it for each page, so it needs no syncing between them.
  handleDatastoreRequests(IpcChannels.DB_CHANNEL_INDEX, (event, request) => (
    dispatch(datastoreApi.channelIndex, request, { event, syncChannel: '', scope: null, store: baseHandlers.channelIndex })
  ))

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
