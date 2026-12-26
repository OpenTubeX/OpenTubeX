import { shallowReactive, toRaw } from 'vue'
import { applyPlaylistRepairUpdate } from '../../../playlistRepair'
import { PlaylistVideoAddResult } from '../../../constants'
import { DBPlaylistHandlers, getDataScope, withDataScope } from '../../../datastores/handlers/index'
import {
  decrementPlaylistVideoCounts,
  incrementPlaylistVideoCounts,
  resetPlaylistVideoCounts
} from '../../helpers/playlist-video-counts'
import { generateRandomUniqueId, processToBeAddedPlaylistVideo } from '../../helpers/playlists'
import { getQuickBookmarkGlyph, getQuickBookmarkIconValue } from '../../helpers/quickBookmarkIcons'
import { stampPlaylistPreferenceEdits } from '../../helpers/playlist-preferences-sync'
import { deepCopy } from '../../helpers/utils'
import { reportYouTubePlaylistChange } from '../../helpers/youtube-playlist-changes'
import { playlistTakesVideo } from '../../helpers/externalMediaHistory'

function generateRandomPlaylistId() {
  return `ft-playlist--${generateRandomUniqueId()}`
}

/**
 * In-flight `addVideo` writes, keyed by `playlistId:videoId`.
 *
 * The toggle style controls (add to playlist popover, quick bookmark button) all
 * derive their state from the store, which only updates once the write commits.
 * A second activation during that window - including from a different control
 * for the same video - would otherwise append a duplicate entry.
 *
 * Callers share the pending promise rather than getting an early result, so they
 * all report the outcome the write actually had.
 *
 * This only saves a redundant write within one window. Two windows racing is
 * caught by `upsertVideoByPlaylistId`, which refuses to add a video the playlist
 * already has and reports back whether it wrote anything.
 *
 * Bulk adds go through `addVideos`, which intentionally still allows duplicates.
 */
const pendingVideoAdds = new Map()
let playlistsLoadPromise = null
let playlistsLoadScope

/**
 * Waits until startup's deferred playlist load replaced the state, see
 * `ensurePlaylistsLoaded`, so the load can't replace a write's commit with
 * playlists read before it, and writes see the existing playlists.
 * @param {{ dispatch: Function, state: { playlistsDeferred: boolean } }} context
 */
async function whenPlaylistsWritable({ dispatch, state }) {
  if (state.playlistsDeferred) await dispatch('ensurePlaylistsLoaded')
}

/**
 * Removes the history's references to playlists or their videos before they
 * are deleted, and stops the deletion when that fails, as the history would
 * keep opening the deleted playlist.
 * @param {Function} dispatch
 * @param {'unsetLastViewedPlaylists' | 'unsetLastViewedPlaylistForVideos'} action
 * @param {any} payload
 */
async function clearLastViewedPlaylist(dispatch, action, payload) {
  if (await dispatch(action, payload) !== true) throw new Error('Could not remove the playlist from the history')
}

/**
 * Also waits for the history, which knows the copy of a video that was last played.
 * @param {{ dispatch: Function, state: { playlistsDeferred: boolean } }} context
 */
async function whenPlaylistVideosRemovable(context) {
  await whenPlaylistsWritable(context)
  try {
    await context.dispatch('ensureHistoryLoaded')
  } catch {
    // `clearLastViewedPlaylist` loads it again, and stops the removal if that fails too
  }
}

/**
 * The removed videos whose history entries have to forget the playlist: those
 * it has no other copy of, and those last played from a removed copy.
 * @param {{ videos: any[] } | undefined} playlist
 * @param {(video: any) => boolean} isRemoved
 * @param {Record<string, any>} historyById
 * @returns {string[]}
 */
function getVideoIdsToUnset(playlist, isRemoved, historyById) {
  const videos = raw(playlist)?.videos ?? []
  const removed = videos.filter(isRemoved)
  const removedItemIds = new Set(removed.map(video => video.playlistItemId))
  const keptVideoIds = new Set(videos.filter(video => !isRemoved(video)).map(video => video.videoId))
  return [...new Set(removed.map(video => video.videoId))].filter(videoId =>
    !keptVideoIds.has(videoId) || removedItemIds.has(historyById[videoId]?.lastViewedPlaylistItemId))
}

function generateRandomPlaylistName() {
  return `Playlist ${new Date().toISOString()}-${Math.floor(Math.random() * 10000)}`
}

/** Attributes playlist entries are not meant to carry, even with `null` values */
const UNDESIRED_VIDEO_ATTRIBUTES = [
  'authorUrl',
  'description',
  'index',
  'liveNow',
  'videoThumbnails',
  // Identifies an entry in the YouTube playlist it was synced from, not in the one it is added to.
  'youTubeSetVideoId',
]

/**
 * A copy of a playlist synced from YouTube, for reporting an edit after the
 * state changed again. Other playlists are not reported, so they need none.
 * @param {any} playlist
 */
function youTubeSnapshot(playlist) {
  return playlist?.youTube ? deepCopy(toRaw(playlist)) : null
}

/**
 * Mutates the given video, so it must be a copy the caller owns.
 * @param {any} videoData
 */
function removeUndesiredVideoAttributes(videoData) {
  for (const attrName of UNDESIRED_VIDEO_ATTRIBUTES) {
    if (typeof videoData[attrName] !== 'undefined') {
      delete videoData[attrName]
    }
  }
}

/*
*  Function to find the first playlist with 0 videos, or otherwise the most recently accessed.
*  This is a good default quick bookmark target if one needs to be set.
*/
function findEmptyOrLatestPlayedPlaylist(playlists) {
  const emptyPlaylist = playlists.find((playlist) => playlist.videos.length === 0)
  if (emptyPlaylist) return emptyPlaylist

  let max = -1
  let maxIndex = 0
  for (let i = 0; i < playlists.length; i++) {
    if (playlists[i].lastPlayedAt != null && playlists[i].lastPlayedAt > max) {
      maxIndex = i
      max = playlists[i].lastPlayedAt
    }
  }

  return playlists[maxIndex]
}

/**
 * @param {any} playlist
 */
function processNewPlayist(playlist) {
  // In case internal id is forgotten, generate one (instead of relying on caller and there being a chance of data corruption)
  if (playlist._id == null) {
    // {Time now in unix time}-{0-9999}
    playlist._id = generateRandomPlaylistId()
  }

  // Ensure playlist name trimmed
  if (typeof playlist.playlistName === 'string') {
    playlist.playlistName = playlist.playlistName.trim()
  }

  // Ensure playlist description trimmed
  if (typeof playlist.description === 'string') {
    playlist.description = playlist.description.trim()
  }

  const now = Date.now()
  if (!Number.isFinite(playlist.createdAt)) { playlist.createdAt = now }
  if (!Number.isFinite(playlist.lastUpdatedAt)) { playlist.lastUpdatedAt = now }

  // Ensure all videos have required attributes
  if (Array.isArray(playlist.videos)) {
    playlist.videos.forEach(video => processToBeAddedPlaylistVideo(video, now))
  }
}

// A separate profile's quick bookmark target is a choice of this device, as
// the synced setting names a playlist of the shared data.
const QUICK_BOOKMARK_TARGET_STORAGE_PREFIX = 'quickBookmarkTarget/'

/** @param {string} scope */
function readScopedQuickBookmarkTarget(scope) {
  try {
    return localStorage.getItem(QUICK_BOOKMARK_TARGET_STORAGE_PREFIX + scope)
  } catch (error) {
    console.error('Failed to read the quick bookmark playlist', error)
    return null
  }
}

/**
 * @param {string} scope
 * @param {string} playlistId
 */
function saveScopedQuickBookmarkTarget(scope, playlistId) {
  try {
    localStorage.setItem(QUICK_BOOKMARK_TARGET_STORAGE_PREFIX + scope, playlistId)
  } catch (error) {
    console.error('Failed to save the quick bookmark playlist', error)
  }
}

const state = {
  /** The quick bookmark target while a separate profile is active */
  scopedQuickBookmarkTarget: null,
  // The separate profile whose playlists the state holds, or null for the shared ones
  playlistsScope: null,
  // Playlist loading takes time on app load (new windows)
  // This is necessary to let components to know when to start data loading
  // which depends on playlist data being ready
  playlistsReady: false,
  // Startup loads the playlists after the first paint unless its page needs them
  playlistsDeferred: false,
  playlists: [],
  /** @type {import('../../helpers/playlist-video-counts').PlaylistVideoCounts} */
  playlistVideoCounts: new Map(),
  // Monotonic counter bumped whenever any playlist's video membership changes,
  // letting watchers avoid `{ deep: 2 }` scans over large `playlistVideoCounts` Maps.
  playlistMembershipVersion: 0,
  // Bumped when metadata repairs edit saved videos in place, for readers of the raw video lists
  playlistMetadataVersion: 0,
  defaultPlaylists: [
    {
      playlistName: 'Favorites',
      protected: false,
      description: 'Your favorite videos',
      videos: [],
      _id: 'favorites',
    },
    {
      playlistName: 'Watch Later',
      protected: false,
      description: 'Videos to watch later',
      quickBookmarkIcon: 'clock',
      videos: [],
      _id: 'watchLater',
    },
  ],
}

const raw = value => typeof toRaw === 'function' ? toRaw(value) : value

/**
 * Per-store lazy incremental index of the active quick-bookmark playlist.
 * Rebuilt when the target playlist changes and otherwise updated in O(1) by
 * playlist mutations so bookmarking 1 video never rescans a 10,000-
 * video playlist or invalidates every mounted video card.
 * @type {WeakMap<object, { playlist: object | null, playlistId: string | null, counts: Map<string, number> }>}
 */
const quickBookmarkIndices = new WeakMap()

function updateQuickBookmarkCountsForPlaylist(state, playlistId, deltaFn, videos) {
  const entry = quickBookmarkIndices.get(raw(state))
  if (entry && entry.playlistId === playlistId) {
    deltaFn(entry.counts, videos)
  }
}

const getters = {
  getPlaylistsReady: (state) => state.playlistsReady,
  getAllPlaylists: (state) => state.playlists,
  // `has(videoId)` answers "is this video in any playlist". Kept incrementally
  // by the mutations below rather than derived, because every list item reads
  // it: deriving it made one playlist edit rescan every saved video and
  // invalidate the answer for all of them at once.
  getPlaylistVideoCounts: (state) => state.playlistVideoCounts,
  getPlaylistMembershipVersion: (state) => state.playlistMembershipVersion,
  getPlaylistMetadataVersion: (state) => state.playlistMetadataVersion,
  getPlaylistsById: (state) => {
    const map = new Map()
    for (const playlist of state.playlists) map.set(playlist._id, playlist)
    return map
  },
  getPlaylist: (_state, getters) => (playlistId) => {
    return getters.getPlaylistsById.get(playlistId)
  },
  /** @returns {string | null} */
  getActiveQuickBookmarkTargetPlaylistId(state, _getters, _rootState, rootGetters) {
    // The target of the playlists shown, also while a profile switch waits for their writes
    return state.playlistsScope === null
      ? rootGetters.getQuickBookmarkTargetPlaylistId
      : state.scopedQuickBookmarkTarget
  },
  getQuickBookmarkPlaylist(_state, getters) {
    const playlistId = getters.getActiveQuickBookmarkTargetPlaylistId

    if (!playlistId) {
      return undefined
    }

    return getters.getPlaylistsById.get(playlistId)
  },
  // Share one incrementally maintained per-key reactive Map across all mounted
  // cards and watch tabs. Populated lazily on first read of the target playlist,
  // then mutated in O(1) by playlist mutations so toggling 1 bookmark only
  // updates the single matching card.
  getQuickBookmarkVideoIds(state, getters) {
    const playlist = getters.getQuickBookmarkPlaylist ?? null
    const rawState = raw(state)
    let entry = quickBookmarkIndices.get(rawState)
    if (!entry) {
      entry = { playlist: null, playlistId: null, counts: shallowReactive(new Map()) }
      quickBookmarkIndices.set(rawState, entry)
    }
    if (entry.playlist !== playlist) {
      entry.playlist = playlist
      entry.playlistId = playlist?._id ?? null
      entry.counts.clear()
      const videos = playlist ? raw(playlist.videos) : null
      if (videos?.length) {
        incrementPlaylistVideoCounts(entry.counts, videos)
      }
    }
    return entry.counts
  },
  getQuickBookmarkIcon(state, getters) {
    return getQuickBookmarkGlyph(getQuickBookmarkIconValue(getters.getQuickBookmarkPlaylist))
  },
  /** The icon for videos that are in the quick bookmark playlist */
  getQuickBookmarkSavedIcon(state, getters) {
    return getQuickBookmarkGlyph(getQuickBookmarkIconValue(getters.getQuickBookmarkPlaylist), true)
  }
}

/**
 * Leaves out the videos a playlist synced with a YouTube account doesn't take,
 * see `playlistTakesVideo`, so no write can save them there.
 * @param {{ videos?: { videoId: string }[] }} playlist changed in place
 * @param {{ youTube?: unknown } | null | undefined} linkedTo the saved playlist, or the new one
 */
function keepVideosPlaylistTakes(playlist, linkedTo) {
  if (!linkedTo?.youTube || !Array.isArray(playlist.videos)) return
  if (playlist.videos.every(video => playlistTakesVideo(linkedTo, video.videoId))) return
  playlist.videos = playlist.videos.filter(video => playlistTakesVideo(linkedTo, video.videoId))
}

/** Adds a playlist, see the `addPlaylist` action, which first waits for the deferred load */
async function addPlaylistNow({ state, commit, getters, dispatch }, payload) {
  processNewPlayist(payload)
  keepVideosPlaylistTakes(payload, payload)

  try {
    const scope = getDataScope()
    await DBPlaylistHandlers.create([payload])
    // Saved in a profile whose playlists are no longer shown
    if (scope !== getDataScope()) return true

    const noQuickBookmarkSet = !getters.getActiveQuickBookmarkTargetPlaylistId || !state.playlists.some((playlist) => playlist._id === getters.getActiveQuickBookmarkTargetPlaylistId)
    commit('addPlaylist', payload)
    if (noQuickBookmarkSet) {
      // Settings persist asynchronously; wait so a playlist added right after
      // this one sees the new target instead of replacing it. The playlist is
      // already saved, so a failed settings write must not report it as lost.
      try {
        await dispatch('updateActiveQuickBookmarkTarget', payload._id)
      } catch (error) {
        console.error(error)
      }
    }
    return true
  } catch (errMessage) {
    console.error(errMessage)
    return false
  }
}

const actions = {
  async repairPlaylistMetadata({ commit, dispatch, state }, payload) {
    await whenPlaylistsWritable({ dispatch, state })
    const result = await DBPlaylistHandlers.repairMetadata(payload)
    for (const update of result.updates) commit('applyPlaylistMetadataRepairs', update)
    return { repaired: result.repaired, failed: result.failed }
  },

  async importPlaylist({ commit, dispatch, state }, playlist) {
    await whenPlaylistsWritable({ dispatch, state })
    processNewPlayist(playlist)
    keepVideosPlaylistTakes(playlist, playlist.youTube ? playlist : state.playlists.find(item => item._id === playlist._id))
    await DBPlaylistHandlers.upsert(playlist)
    commit('upsertPlaylistToList', playlist)
  },

  /**
   * Sets the quick bookmark target of the active profile's playlists, or of
   * the data scope an earlier change was made in, for undoing it.
   * @param {string | { playlistId: string, scope: string | null }} payload
   */
  async updateActiveQuickBookmarkTarget({ commit, dispatch }, payload) {
    // The selected profile changes before writes in its predecessor's playlists finish.
    const { playlistId, scope = getDataScope() } = typeof payload === 'string' ? { playlistId: payload } : payload
    if (scope === null) {
      await dispatch('updateQuickBookmarkTargetPlaylistId', playlistId, { root: true })
    } else {
      saveScopedQuickBookmarkTarget(scope, playlistId)
      if (scope === getDataScope()) commit('setScopedQuickBookmarkTarget', playlistId)
    }
  },

  async addPlaylist(context, payload) {
    await whenPlaylistsWritable(context)
    return addPlaylistNow(context, payload)
  },

  async addPlaylists({ state, commit, getters, dispatch }, payload) {
    payload.forEach(processNewPlayist)
    payload.forEach(playlist => keepVideosPlaylistTakes(playlist, playlist))

    // Read the scope before waiting, which ends any `withDataScope` call.
    const scope = getDataScope()
    try {
      await whenPlaylistsWritable({ dispatch, state })
      await withDataScope(scope, () => DBPlaylistHandlers.create(payload))
      // Saved in a profile whose playlists are no longer shown
      if (scope !== getDataScope()) return true

      const noQuickBookmarkSet = !getters.getActiveQuickBookmarkTargetPlaylistId || !state.playlists.some((playlist) => playlist._id === getters.getActiveQuickBookmarkTargetPlaylistId)
      if (noQuickBookmarkSet) {
        const chosenPlaylist = findEmptyOrLatestPlayedPlaylist(payload)
        dispatch('updateActiveQuickBookmarkTarget', chosenPlaylist._id)
      }

      commit('addPlaylists', payload)
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  async updatePlaylist({ commit, dispatch, state }, playlist) {
    await whenPlaylistsWritable({ dispatch, state })
    const current = state.playlists.find(item => item._id === playlist._id)
    const previousDetails = current?.youTube ? { playlistName: current.playlistName, description: current.description ?? '' } : null
    keepVideosPlaylistTakes(playlist, playlist.youTube ? playlist : current)
    // Sync merges these per playlist by their edit time
    if (current) stampPlaylistPreferenceEdits(playlist, current)
    // Ensure playlist name trimmed
    if (typeof playlist.playlistName === 'string') {
      playlist.playlistName = playlist.playlistName.trim()
    }
    // Ensure playlist description trimmed
    if (typeof playlist.description === 'string') {
      playlist.description = playlist.description.trim()
    }
    // Caller no need to assign last updated time
    playlist.lastUpdatedAt = Date.now()

    try {
      // Another window may have deleted the playlist, which must stay deleted
      if (!await DBPlaylistHandlers.update(playlist)) return false
      commit('upsertPlaylistToList', playlist)
      if (previousDetails) {
        const playlistName = typeof playlist.playlistName === 'string' && playlist.playlistName !== previousDetails.playlistName ? playlist.playlistName : null
        const description = typeof playlist.description === 'string' && playlist.description !== previousDetails.description ? playlist.description : null
        if (playlistName !== null || description !== null) {
          const snapshot = youTubeSnapshot(state.playlists.find(item => item._id === playlist._id))
          if (snapshot) reportYouTubePlaylistChange({ type: 'details', playlist: snapshot, playlistName, description })
        }
      }
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  /**
   * Merges playlists restored from a backup with the saved ones. Each is shown
   * once saved, so a stale copy cannot replace edits other windows sync later.
   * @param {any} param0
   * @param {object[]} playlists
   * @returns {Promise<boolean>} whether every playlist was saved
   */
  // Restores into the data scope active when it is dispatched, see `withDataScope`.
  async mergePlaylistBackup({ commit, dispatch, rootGetters, state }, playlists) {
    // Read the scope before waiting, which ends the caller's `withDataScope`.
    const scope = getDataScope()
    // Only the shown playlists wait for their deferred read. Another profile's
    // are merged in its datastore directly.
    if (scope === (rootGetters?.getActiveDataScope ?? null)) await whenPlaylistsWritable({ dispatch, state })
    const lastUpdatedAt = Date.now()
    try {
      for (const playlist of playlists) {
        const saved = await withDataScope(scope, () => DBPlaylistHandlers.mergeBackup({
          ...playlist,
          playlistName: playlist.playlistName.trim(),
          ...(typeof playlist.description === 'string' ? { description: playlist.description.trim() } : {}),
          lastUpdatedAt,
        }))
        if (scope === (rootGetters?.getActiveDataScope ?? null)) commit('upsertPlaylistToList', saved)
      }
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  async updatePlaylistFromSync({ state, commit, dispatch }, { playlist, previous, keepLastUpdatedAt = false }) {
    await whenPlaylistsWritable({ dispatch, state })
    if (!keepLastUpdatedAt) playlist.lastUpdatedAt = Date.now()
    keepVideosPlaylistTakes(playlist, playlist)
    const saved = await DBPlaylistHandlers.upsertIfUnchanged(playlist, previous)
    if (!saved) return false
    const current = state.playlists.find(item => item._id === playlist._id)
    if (JSON.stringify(current) !== JSON.stringify(previous)) return false
    commit('upsertPlaylistToList', playlist)
    return true
  },

  /**
   * Saves a new order of the given entries. Entries added or removed by
   * another window meanwhile are kept as they are.
   * @returns {Promise<boolean>} whether the playlist still existed
   */
  async reorderPlaylistVideos({ commit, dispatch, state }, { _id, playlistItemIds }) {
    await whenPlaylistsWritable({ dispatch, state })
    const previous = youTubeSnapshot(state.playlists.find(playlist => playlist._id === _id))?.videos
    const lastUpdatedAt = Date.now()
    const videos = await DBPlaylistHandlers.reorderVideos(_id, lastUpdatedAt, playlistItemIds)
    if (videos === null) return false
    commit('upsertPlaylistToList', { _id, lastUpdatedAt, videos })
    const snapshot = previous && youTubeSnapshot(state.playlists.find(playlist => playlist._id === _id))
    if (snapshot) reportYouTubePlaylistChange({ type: 'reorder', playlist: snapshot, previous })
    return true
  },

  async updatePlaylistLastPlayedAt({ commit, dispatch, state }, playlist) {
    await whenPlaylistsWritable({ dispatch, state })
    // This action does NOT update `lastUpdatedAt` on purpose
    // Only `lastPlayedAt` should be updated
    playlist.lastPlayedAt = Date.now()

    try {
      if (await DBPlaylistHandlers.update(playlist)) commit('upsertPlaylistToList', playlist)
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  /**
   * Remembers which videos the playlist's source had. This leaves
   * `lastUpdatedAt` alone and isn't synced, as only this device reads the source.
   */
  async updatePlaylistSourceRead({ commit, dispatch, state }, { _id, sourceRead }) {
    await whenPlaylistsWritable({ dispatch, state })
    try {
      // Another window may have deleted the playlist, which must stay deleted
      if (await DBPlaylistHandlers.update({ _id, sourceRead })) commit('upsertPlaylistToList', { _id, sourceRead })
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  async updatePlaylistSortOrder({ commit, dispatch, state }, { _id, sortOrder }) {
    await whenPlaylistsWritable({ dispatch, state })
    // Sorting is a view preference, so it leaves `lastUpdatedAt` alone
    try {
      // Another window may have deleted the playlist, which must stay deleted
      if (await DBPlaylistHandlers.updateSortOrder(_id, sortOrder)) {
        commit('upsertPlaylistToList', { _id, sortOrder })
        const snapshot = youTubeSnapshot(state.playlists.find(playlist => playlist._id === _id))
        if (snapshot) reportYouTubePlaylistChange({ type: 'order', playlist: snapshot, sortOrder })
      }
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  addVideo({ commit, dispatch, state }, payload) {
    const { _id, videoData } = payload
    const pendingKey = `${_id}:${videoData.videoId}`

    // Another activation is already adding this video, wait on that write
    // instead of issuing a second one
    const pending = pendingVideoAdds.get(pendingKey)
    if (pending != null) {
      return pending
    }

    const promise = (async () => {
      try {
        await whenPlaylistsWritable({ dispatch, state })
        // Playlists synced with YouTube only take YouTube videos.
        if (!playlistTakesVideo(state.playlists.find(playlist => playlist._id === _id), videoData.videoId)) return false
        processToBeAddedPlaylistVideo(videoData)
        removeUndesiredVideoAttributes(videoData)

        const lastUpdatedAt = Date.now()

        const result = await DBPlaylistHandlers.upsertVideoByPlaylistId(_id, lastUpdatedAt, videoData)

        if (result.status === PlaylistVideoAddResult.ADDED) {
          payload.lastUpdatedAt = result.lastUpdatedAt
          payload.addVideosToTop = result.addVideosToTop
          commit('addVideo', payload)
          reportYouTubePlaylistChange({ type: 'add', localId: _id, videoIds: [videoData.videoId] })
        }

        // ALREADY_PRESENT means another window got there first, so the video is
        // in the playlist and its sync event brings it into our state. Committing
        // as well would show it twice. PLAYLIST_MISSING is a genuine failure:
        // the playlist is gone, so the caller must not report a saved video.
        return result.status !== PlaylistVideoAddResult.PLAYLIST_MISSING
      } catch (errMessage) {
        console.error(errMessage)

        return false
      } finally {
        pendingVideoAdds.delete(pendingKey)
      }
    })()

    pendingVideoAdds.set(pendingKey, promise)

    return promise
  },

  async addVideos({ commit, dispatch, state }, payload) {
    // Assumes videos are added NOT from export
    // Since this action will ensure uniqueness of `playlistItemId` of added video entries
    try {
      await whenPlaylistsWritable({ dispatch, state })
      const { _id, deduplicate = false } = payload
      // Playlists synced with YouTube only take YouTube videos.
      const playlist = state.playlists.find(item => item._id === _id)
      const videos = payload.videos.filter(video => playlistTakesVideo(playlist, video.videoId))
      if (videos.length === 0 && payload.videos.length > 0) return false

      const currentTime = Date.now()

      const newVideoObjects = videos.map((video) => {
        // Create a new object to prevent changing existing values outside
        const videoData = deepCopy(video)
        if (videoData.timeAdded == null) {
          videoData.timeAdded = currentTime
        }
        videoData.playlistItemId = generateRandomUniqueId()
        // For backward compatibility
        if (videoData.type == null) {
          videoData.type = 'video'
        }
        removeUndesiredVideoAttributes(videoData)

        return videoData
      })

      const lastUpdatedAt = Date.now()

      const result = await DBPlaylistHandlers.upsertVideosByPlaylistId(_id, lastUpdatedAt, newVideoObjects, deduplicate)
      if (result.status === PlaylistVideoAddResult.ADDED) {
        commit('addVideos', { _id, lastUpdatedAt: result.lastUpdatedAt, addVideosToTop: result.addVideosToTop, videos: result.videos })
        reportYouTubePlaylistChange({ type: 'add', localId: _id, videoIds: result.videos.map(video => video.videoId) })
      }
      return result.status !== PlaylistVideoAddResult.PLAYLIST_MISSING
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  /**
   * Reads all playlists. A load already running may have read them before a
   * write its caller waits for, so this one reads them again after it.
   */
  async grabAllPlaylists(context) {
    const { commit, dispatch, getters, state } = context
    const scope = getDataScope()
    const previous = playlistsLoadPromise
    const load = (async () => {
      await previous?.catch(() => {})
      try {
        // Writes stay in this scope, and a switch to another profile's data
        // meanwhile leaves the state to that profile's load.
        const inScope = operation => withDataScope(scope, operation)
        const payload = (await DBPlaylistHandlers.find(true)).filter((e) => e != null)
        if (scope !== getDataScope()) return
        commit('setScopedQuickBookmarkTarget', scope === null ? null : readScopedQuickBookmarkTarget(scope))
        commit('setPlaylistsScope', scope)
        if (payload.length === 0) {
          // Another profile's playlists may be shown until now.
          commit('setAllPlaylists', [])
          // Not using `addPlaylists` to ensure required attributes with dynamic values added.
          // Create them in order and wait, so the first default becomes the quick
          // bookmark target and the playlists exist before `playlistsReady` is set.
          for (const playlist of state.defaultPlaylists) {
            if (scope !== getDataScope()) return
            // Deep copy so `addPlaylist` doesn't mutate the defaults template in state.
            // The action would wait for this load.
            await inScope(() => addPlaylistNow(context, deepCopy(playlist)))
          }
        } else {
          const dateNow = Date.now()
          const currentTime = Date.now()

          const repairs = []
          payload.forEach((playlist) => {
            let anythingUpdated = false
            // Assign generated playlist ID in case DB data corrupted
            if (playlist._id == null) {
              // {Time now in unix time}-{0-9999}
              playlist._id = generateRandomPlaylistId()
              anythingUpdated = true
            }
            // Ensure all videos has `playlistName` property
            if (playlist.playlistName == null) {
              // Time now in unix time, in ms
              playlist.playlistName = generateRandomPlaylistName()
              anythingUpdated = true
            }
            // Assign current time as created time in case DB data corrupted
            if (playlist.createdAt == null) {
              // Time now in unix time, in ms
              playlist.createdAt = dateNow
              anythingUpdated = true
            }
            // Assign current time as last updated time in case DB data corrupted
            if (playlist.lastUpdatedAt == null) {
              // Time now in unix time, in ms
              playlist.lastUpdatedAt = dateNow
              anythingUpdated = true
            }
            // Older versions could recreate a deleted playlist without videos
            if (!Array.isArray(playlist.videos)) {
              playlist.videos = []
              anythingUpdated = true
            }
            playlist.videos.forEach((v) => {
              // Ensure all videos has `timeAdded` property
              if (v.timeAdded == null) {
                v.timeAdded = currentTime
                anythingUpdated = true
              }

              // Ensure all videos has `playlistItemId` property
              if (v.playlistItemId == null) {
                v.playlistItemId = generateRandomUniqueId()
                anythingUpdated = true
              }

              // For backward compatibility
              if (v.type == null) {
                v.type = 'video'
                anythingUpdated = true
              }

              // Undesired attributes, even with `null` values
              [
                'description',
              ].forEach(attrName => {
                if (typeof v[attrName] !== 'undefined') {
                  delete v[attrName]
                  anythingUpdated = true
                }
              })
            })
            // Save updated playlist object
            if (anythingUpdated) {
              repairs.push(inScope(() => DBPlaylistHandlers.update(playlist)))
            }
          })
          // A failed repair write must be logged, not left as an unhandled rejection.
          for (const result of await Promise.allSettled(repairs)) {
            if (result.status === 'rejected') console.error(result.reason)
          }

          // Names are editable and non-unique. Only the stable ID identifies a
          // built-in playlist; replacing a namesake can delete user data.
          for (const defaultPlaylist of state.defaultPlaylists) {
            const playlist = payload.find((entry) => entry._id === defaultPlaylist._id)
            if (playlist != null && playlist.protected !== defaultPlaylist.protected) {
              playlist.protected = defaultPlaylist.protected
              try {
                await inScope(() => DBPlaylistHandlers.update(playlist))
              } catch (errMessage) {
                console.error(errMessage)
              }
            }
          }

          if (scope !== getDataScope()) return

          // if no quick bookmark is set, try to find another playlist
          const noQuickBookmarkSet = !getters.getActiveQuickBookmarkTargetPlaylistId || !payload.some((playlist) => playlist._id === getters.getActiveQuickBookmarkTargetPlaylistId)
          if (noQuickBookmarkSet && payload.length > 0) {
            const chosenPlaylist = findEmptyOrLatestPlayedPlaylist(payload)
            dispatch('updateActiveQuickBookmarkTarget', chosenPlaylist._id)
          }

          commit('setAllPlaylists', payload)
        }
        // The last default playlist can finish saving after a profile switch.
        if (scope !== getDataScope()) return
        commit('setPlaylistsReady', true)
        commit('setPlaylistsDeferred', false)
      } catch (errMessage) {
        console.error(errMessage)
        return false
      } finally {
        if (playlistsLoadPromise === load) playlistsLoadPromise = null
      }
    })()
    playlistsLoadScope = scope
    playlistsLoadPromise = load
    return load
  },

  async removeAllPlaylists({ commit, dispatch, getters, state }) {
    try {
      await whenPlaylistsWritable({ dispatch, state })
      const playlistIds = getters.getAllPlaylists.map(playlist => playlist._id)
      await clearLastViewedPlaylist(dispatch, 'unsetLastViewedPlaylists', playlistIds)

      await DBPlaylistHandlers.deleteAll()
      commit('removeAllPlaylists')
      await dispatch('unpinPlaylists', playlistIds)
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  async unpinPlaylists({ dispatch, getters }, playlistIds) {
    // Protected playlists survive deletion requests, so only unpin removed ones.
    const remainingIds = new Set(getters.getAllPlaylists.map(playlist => playlist._id))
    const removedIds = new Set(playlistIds.filter(id => !remainingIds.has(id)))
    if (removedIds.size === 0) return
    // Checks the saved pins, which can have one from another window that this one hasn't received yet.
    // Leaving a list as it is skips its write.
    const unpin = ids => ids.some(id => removedIds.has(id)) ? ids.filter(id => !removedIds.has(id)) : ids
    await dispatch('updatePinnedPlaylistIds', unpin)
    await dispatch('updateUserPlaylistsPinnedIds', unpin)
  },

  async removeAllVideos({ commit, dispatch, state }, _id) {
    try {
      await whenPlaylistsWritable({ dispatch, state })
      await clearLastViewedPlaylist(dispatch, 'unsetLastViewedPlaylists', [_id])

      await DBPlaylistHandlers.deleteAllVideosByPlaylistId(_id)
      commit('removeAllVideos', _id)
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  async removePlaylist({ commit, dispatch, state }, playlistId) {
    try {
      await whenPlaylistsWritable({ dispatch, state })
      const snapshot = youTubeSnapshot(state.playlists.find(playlist => playlist._id === playlistId))
      await clearLastViewedPlaylist(dispatch, 'unsetLastViewedPlaylists', [playlistId])

      await DBPlaylistHandlers.delete(playlistId)
      commit('removePlaylist', playlistId)
      if (snapshot) reportYouTubePlaylistChange({ type: 'delete', playlist: snapshot })
      await dispatch('unpinPlaylists', [playlistId])
      return true
    } catch (errMessage) {
      console.error(errMessage)
      return false
    }
  },

  async removePlaylists({ commit, dispatch, state }, playlistIds) {
    try {
      await whenPlaylistsWritable({ dispatch, state })
      await clearLastViewedPlaylist(dispatch, 'unsetLastViewedPlaylists', playlistIds)

      await DBPlaylistHandlers.deleteMultiple(playlistIds)
      commit('removePlaylists', playlistIds)
      await dispatch('unpinPlaylists', playlistIds)
    } catch (errMessage) {
      console.error(errMessage)
    }
  },

  async removeVideo({ commit, dispatch, rootGetters, state }, payload) {
    try {
      await whenPlaylistVideosRemovable({ dispatch, state })
      const { _id, videoId, playlistItemId } = payload
      const playlist = state.playlists.find(playlist => playlist._id === _id)
      const snapshot = youTubeSnapshot(playlist)
      const isRemoved = video => playlistItemId != null ? video.playlistItemId === playlistItemId : video.videoId === videoId
      const videoIds = getVideoIdsToUnset(playlist, isRemoved, rootGetters.getHistoryCacheById)

      await clearLastViewedPlaylist(dispatch, 'unsetLastViewedPlaylistForVideos', { videoIds, lastViewedPlaylistId: _id })

      const lastUpdatedAt = Date.now()

      await DBPlaylistHandlers.deleteVideoIdByPlaylistId(_id, lastUpdatedAt, videoId, playlistItemId)

      payload.lastUpdatedAt = lastUpdatedAt

      commit('removeVideo', payload)
      if (snapshot) {
        const videos = snapshot.videos.filter(isRemoved)
        if (videos.length > 0) reportYouTubePlaylistChange({ type: 'remove', playlist: snapshot, videos })
      }

      return true
    } catch (errMessage) {
      console.error(errMessage)

      return false
    }
  },

  async removeVideos({ commit, dispatch, rootGetters, state }, payload) {
    await whenPlaylistVideosRemovable({ dispatch, state })
    const { _id, playlistItemIds } = payload
    const playlist = state.playlists.find(playlist => playlist._id === _id)
    const snapshot = youTubeSnapshot(playlist)
    const removedIds = new Set(playlistItemIds)
    const isRemoved = video => removedIds.has(video.playlistItemId)
    const videoIds = getVideoIdsToUnset(playlist, isRemoved, rootGetters.getHistoryCacheById)

    await clearLastViewedPlaylist(dispatch, 'unsetLastViewedPlaylistForVideos', { videoIds, lastViewedPlaylistId: _id })

    const lastUpdatedAt = Date.now()

    await DBPlaylistHandlers.deleteVideoIdsByPlaylistId(_id, lastUpdatedAt, playlistItemIds)

    payload.lastUpdatedAt = lastUpdatedAt

    commit('removeVideos', payload)
    if (snapshot) {
      const videos = snapshot.videos.filter(isRemoved)
      if (videos.length > 0) reportYouTubePlaylistChange({ type: 'remove', playlist: snapshot, videos })
    }
  },

  /**
   * Loads the playlists when startup deferred them. Every write waits for this.
   */
  async ensurePlaylistsLoaded({ dispatch, state }) {
    if (!state.playlistsDeferred) return
    await (playlistsLoadPromise && playlistsLoadScope === getDataScope() ? playlistsLoadPromise : dispatch('grabAllPlaylists'))
    // Writes and syncs would treat the unread playlists as missing or deleted.
    // The next call reads them again.
    if (state.playlistsDeferred) throw new Error('The playlists could not be loaded')
  },
}

/**
 * Removes the matching videos from a playlist and stops counting them, in one
 * pass over the playlist.
 *
 * @param {object} state
 * @param {{ videos: object[] }} playlist
 * @param {(video: object) => boolean} matches
 */
function dropPlaylistVideos(state, playlist, matches) {
  const removed = []
  const kept = []

  // Iterating the proxy would store reactive proxies in the new raw array.
  for (const video of toRaw(playlist.videos)) {
    (matches(video) ? removed : kept).push(video)
  }

  decrementPlaylistVideoCounts(state.playlistVideoCounts, removed)
  updateQuickBookmarkCountsForPlaylist(state, playlist._id, decrementPlaylistVideoCounts, removed)
  if (removed.length > 0) state.playlistMembershipVersion++
  playlist.videos = kept
}

const mutations = {
  applyPlaylistMetadataRepairs(state, update) {
    applyPlaylistRepairUpdate(state.playlists, update)
    state.playlistMetadataVersion++
  },

  addPlaylist(state, payload) {
    state.playlists.push(payload)
    incrementPlaylistVideoCounts(state.playlistVideoCounts, payload.videos)
    if (payload.videos?.length) state.playlistMembershipVersion++
  },

  addPlaylists(state, payload) {
    state.playlists.push(...payload)
    for (const playlist of payload) {
      incrementPlaylistVideoCounts(state.playlistVideoCounts, playlist.videos)
    }
    if (payload.length > 0) state.playlistMembershipVersion++
  },

  upsertPlaylistToList(state, updatedPlaylist) {
    const i = state.playlists.findIndex((p) => {
      return p._id === updatedPlaylist._id
    })

    if (i === -1) {
      state.playlists.push(updatedPlaylist)
      incrementPlaylistVideoCounts(state.playlistVideoCounts, updatedPlaylist.videos)
      if (updatedPlaylist.videos?.length) state.playlistMembershipVersion++
    } else {
      const foundPlaylist = state.playlists[i]
      // Playback timestamps and metadata edits leave membership unchanged.
      // Recount only when the update actually replaces the video list, and
      // mutate in place so array-level watchers do not rebuild for metadata edits.
      const replacesVideos = Object.hasOwn(updatedPlaylist, 'videos')
      if (replacesVideos) {
        decrementPlaylistVideoCounts(state.playlistVideoCounts, foundPlaylist.videos)
        updateQuickBookmarkCountsForPlaylist(state, foundPlaylist._id, decrementPlaylistVideoCounts, foundPlaylist.videos)
      }
      Object.assign(foundPlaylist, updatedPlaylist)
      if (replacesVideos) {
        incrementPlaylistVideoCounts(state.playlistVideoCounts, foundPlaylist.videos)
        updateQuickBookmarkCountsForPlaylist(state, foundPlaylist._id, incrementPlaylistVideoCounts, foundPlaylist.videos)
        state.playlistMembershipVersion++
      }
    }
  },

  addVideo(state, payload) {
    const playlist = state.playlists.find(playlist => playlist._id === payload._id)
    if (playlist) {
      // Video lists are always replaced, never changed in place, so readers
      // can iterate the raw arrays of large playlists and still update.
      const videos = toRaw(playlist.videos)
      playlist.videos = payload.addVideosToTop === true
        ? [payload.videoData, ...videos]
        : [...videos, payload.videoData]
      playlist.lastUpdatedAt = payload.lastUpdatedAt
      incrementPlaylistVideoCounts(state.playlistVideoCounts, [payload.videoData])
      updateQuickBookmarkCountsForPlaylist(state, playlist._id, incrementPlaylistVideoCounts, [payload.videoData])
      state.playlistMembershipVersion++
    }
  },

  addVideos(state, payload) {
    const playlist = state.playlists.find(playlist => playlist._id === payload._id)
    if (playlist) {
      const videos = toRaw(playlist.videos)
      playlist.videos = payload.addVideosToTop === true
        ? payload.videos.concat(videos)
        : videos.concat(payload.videos)
      playlist.lastUpdatedAt = payload.lastUpdatedAt
      incrementPlaylistVideoCounts(state.playlistVideoCounts, payload.videos)
      updateQuickBookmarkCountsForPlaylist(state, playlist._id, incrementPlaylistVideoCounts, payload.videos)
      if (payload.videos?.length) state.playlistMembershipVersion++
    }
  },

  removeAllPlaylists(state) {
    state.playlists = []
    state.playlistVideoCounts.clear()
    state.playlistMembershipVersion++
  },

  removeAllVideos(state, playlistId) {
    const playlist = state.playlists.find(playlist => playlist._id === playlistId)
    if (playlist) {
      decrementPlaylistVideoCounts(state.playlistVideoCounts, playlist.videos)
      updateQuickBookmarkCountsForPlaylist(state, playlist._id, decrementPlaylistVideoCounts, playlist.videos)
      playlist.videos = []
      state.playlistMembershipVersion++
    }
  },

  removeVideo(state, { _id, lastUpdatedAt, videoId, playlistItemId }) {
    const playlist = state.playlists.find(playlist => playlist._id === _id)
    if (!playlist) {
      return
    }

    if (playlistItemId != null) {
      dropPlaylistVideos(state, playlist, video => video.playlistItemId === playlistItemId)
      playlist.lastUpdatedAt = lastUpdatedAt
    } else if (videoId != null) {
      dropPlaylistVideos(state, playlist, video => video.videoId === videoId)
      playlist.lastUpdatedAt = lastUpdatedAt
    }
  },

  removeVideos(state, { _id, lastUpdatedAt, playlistItemIds }) {
    const playlist = state.playlists.find(playlist => playlist._id === _id)
    if (playlist) {
      const removedIds = new Set(playlistItemIds)
      dropPlaylistVideos(state, playlist, video => removedIds.has(video.playlistItemId))
      playlist.lastUpdatedAt = lastUpdatedAt
    }
  },

  removePlaylist(state, playlistId) {
    mutations.removePlaylists(state, [playlistId])
  },

  removePlaylists(state, playlistIds) {
    const removedIds = new Set(playlistIds)
    const isKept = playlist => !removedIds.has(playlist._id) || playlist.protected
    let removedAny = false

    for (const playlist of state.playlists) {
      if (!isKept(playlist)) {
        decrementPlaylistVideoCounts(state.playlistVideoCounts, playlist.videos)
        removedAny = true
      }
    }

    state.playlists = toRaw(state.playlists).filter(isKept)
    if (removedAny) state.playlistMembershipVersion++
  },

  setAllPlaylists(state, payload) {
    state.playlists = payload
    resetPlaylistVideoCounts(state.playlistVideoCounts, payload)
    state.playlistMembershipVersion++
  },

  setPlaylistsReady(state, payload) {
    state.playlistsReady = payload
  },

  setPlaylistsDeferred(state, deferred) {
    state.playlistsDeferred = deferred
  },

  setPlaylistsScope(state, scope) {
    state.playlistsScope = scope
  },

  setScopedQuickBookmarkTarget(state, playlistId) {
    state.scopedQuickBookmarkTarget = playlistId
  },
}

export default {
  state,
  getters,
  actions,
  mutations
}
