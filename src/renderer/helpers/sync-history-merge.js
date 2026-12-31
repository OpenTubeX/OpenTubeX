import { SyncServerDataLossError } from './sync-server-errors.js'
import { syncDeletionKey } from './sync-deletions.js'
import { SAME_LIVE_STREAM_TOLERANCE_MS, isExternalMediaHistoryId, isLiveChannelHistoryId } from './externalMediaHistory.js'
import { knowsPublishDate } from '../../historyRepair.js'
import { getLocalFileId } from '../../localFiles.js'

export const DEFAULT_CHANNEL_AVATAR = 'https://yt3.googleusercontent.com/ytc/default'
// Released clients require a truthy uploader ID to preserve video membership.
export const UNKNOWN_SYNC_UPLOADER_ID = 'opentubex:unknown-uploader'
const YOUTUBE_VIDEO_THUMBNAIL_REGEX = /^https?:\/\/i\.ytimg\.com\/vi(?:_webp)?\//
const knownText = (value, placeholder) => typeof value === 'string' && value.trim().length > 0 && value !== placeholder

export function mapBy(items, getId) {
  return new Map(items.map(item => [getId(item), item]))
}

// Lists inside a playlist or profile that exists on both sides. A server reset
// removes the whole parent, so emptying one of these lists is an ordinary edit.
const NESTED_COLLECTIONS = new Set(['playlistVideos', 'profileChannels'])
// Emptying a list of fewer items, like unsubscribing from the only channel, is
// an ordinary edit. A server reset usually loses more than that.
const MIN_EMPTIED_DELETIONS = 3

/**
 * @param {Iterable<string>} localIds
 * @param {Iterable<string>} remoteIds
 * @param {Iterable<string>} [previousIds] The IDs both sides had after the last sync
 * @param {object} [options]
 * @param {boolean} [options.allowDataLoss] Applies every deletion without asking
 * @param {boolean} [options.restored] The list's parent is being restored on one side.
 *   Missing items are additions there, except deletions the user confirmed.
 * @param {string} [options.collection]
 * @param {string | null} [options.scope] The playlist or profile ID of a nested list
 * @param {string | null} [options.scopeName]
 * @param {Record<string, import('./sync-deletions.js').SyncDeletionDecision>} [options.deletions]
 *   Deletions to apply or undo without asking, by {@link syncDeletionKey}
 * @param {(id: string) => string | null | undefined} [options.getItemName]
 */
export function mergeIds(
  localIds,
  remoteIds,
  previousIds = [],
  { allowDataLoss = false, restored = false, collection = 'data', scope = null, scopeName = null, deletions, getItemName = () => null } = {}
) {
  const decision = deletions?.[syncDeletionKey(collection, scope)]
  const kept = new Set(decision?.kept)
  const local = new Set(localIds)
  const remote = new Set(remoteIds)
  // Another device's deletion only covers items the server no longer has. A
  // restored list keeps them, because its other side was removed as a whole.
  const confirmed = new Set([
    ...(decision?.confirmed ?? []),
    ...(restored ? [] : decision?.remote ?? []).filter(id => !remote.has(id)),
  ])
  const previous = new Set(restored ? Array.from(previousIds).filter(id => confirmed.has(id)) : previousIds)
  const allIds = new Set([...local, ...remote, ...previous])

  const merged = new Set(Array.from(allIds).filter(id => {
    if (!previous.has(id) || kept.has(id)) {
      return local.has(id) || remote.has(id)
    }

    // Once both sides have seen an item, a deletion on either side wins.
    return local.has(id) && remote.has(id)
  }))
  // Items already missing on both sides lose nothing.
  const deletedIds = Array.from(previous).filter(id => !merged.has(id) && (local.has(id) || remote.has(id)) &&
    !confirmed.has(id))
  const deleted = deletedIds.length
  const oneSideWasEmptied = deleted >= MIN_EMPTIED_DELETIONS && !NESTED_COLLECTIONS.has(collection) && (
    (local.size === 0 && remote.size > 0) ||
    (remote.size === 0 && local.size > 0)
  )
  const isMassDeletion = deleted >= 10 && deleted / previous.size >= 0.5

  if (!allowDataLoss && deleted > 0 && (oneSideWasEmptied || isMassDeletion)) {
    throw new SyncServerDataLossError({
      collection,
      scope,
      scopeName,
      deleted,
      previous: previous.size,
      items: deletedIds.map(id => ({ id, name: getItemName(id) || id })),
    })
  }

  return merged
}

export function normalizeChannelAvatar(avatar) {
  if (!avatar || avatar === DEFAULT_CHANNEL_AVATAR || YOUTUBE_VIDEO_THUMBNAIL_REGEX.test(avatar)) {
    return null
  }

  return avatar
}

export function videoToRemote(video, { allowMissingUploader = false } = {}) {
  const videoId = video.videoId
  const uploaderId = video.authorId === UNKNOWN_SYNC_UPLOADER_ID ? '' : video.authorId || ''

  if (!videoId || (!uploaderId && !allowMissingUploader)) {
    return null
  }

  return {
    id: videoId,
    title: video.title || videoId,
    upload_date: Number.isFinite(video.published) ? video.published : 0,
    uploader: {
      id: uploaderId || UNKNOWN_SYNC_UPLOADER_ID,
      name: video.authorId === UNKNOWN_SYNC_UPLOADER_ID && video.author === UNKNOWN_SYNC_UPLOADER_ID
        ? ''
        : video.author || uploaderId,
      avatar: normalizeChannelAvatar(video.authorThumbnail) || DEFAULT_CHANNEL_AVATAR,
      verified: false,
    },
    thumbnail_url: video.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    duration: Number.isFinite(video.lengthSeconds) ? Math.round(video.lengthSeconds) : 0,
  }
}

export function uploaderToLocal(uploader) {
  const unknownUploader = uploader.id === UNKNOWN_SYNC_UPLOADER_ID
  return {
    author: unknownUploader && uploader.name === UNKNOWN_SYNC_UPLOADER_ID ? undefined : uploader.name || undefined,
    authorId: unknownUploader ? undefined : uploader.id || undefined,
  }
}

function historyToRemote(record, options) {
  // Servers without encryption share the history with apps that only know YouTube videos.
  if (!options.allowExternalMedia && isExternalMediaHistoryId(record.videoId)) return null
  // Files of this device never leave it, even if one got into the history
  if (getLocalFileId(record.videoId) !== null) return null
  const video = videoToRemote(record, options)
  if (!video) return null
  if (!knowsPublishDate(record)) video.upload_date = 0

  const watchProgress = Number.isFinite(record.watchProgress) ? record.watchProgress : 0
  return {
    video,
    metadata: {
      added_date: Number.isFinite(record.timeWatched) ? record.timeWatched : Date.now(),
      watched_state: record.isWatched ? 'completed' : watchProgress > 0 ? 'watching' : 'planned',
      position_millis: Math.max(0, Math.round(watchProgress * 1000)),
    },
  }
}

function historyToLocal(entry, local) {
  const avatar = normalizeChannelAvatar(entry.video.uploader.avatar)
  const thumbnail = entry.video.thumbnail_url
  const uploader = uploaderToLocal(entry.video.uploader)
  if (uploader.author === uploader.authorId) uploader.author = undefined
  const record = {
    ...local,
    videoId: entry.video.id,
    title: entry.video.title === entry.video.id ? local?.title ?? entry.video.title : entry.video.title,
    ...uploader,
    published: entry.video.upload_date,
    ...(thumbnail && thumbnail !== `https://i.ytimg.com/vi/${entry.video.id}/hqdefault.jpg` ? { thumbnail } : {}),
    ...(avatar ? { authorThumbnail: avatar } : {}),
    description: local?.description ?? '',
    lengthSeconds: entry.video.duration > 0 ? entry.video.duration : (local?.lengthSeconds ?? 0),
    watchProgress: (entry.metadata.position_millis ?? 0) / 1000,
    isWatched: entry.metadata.watched_state === 'completed',
    timeWatched: entry.metadata.added_date,
    // Sync stores unknown durations as zero and does not carry live status,
    // which only the address of a channel tells.
    isLive: entry.video.duration > 0 ? false : local?.isLive === true || isLiveChannelHistoryId(entry.video.id),
    ...(entry.video.duration > 0 && local?.liveNow === true ? { liveNow: false } : {}),
    isUpcoming: entry.video.duration > 0 ? false : local?.isUpcoming === true,
    type: 'video',
  }
  return local ? fillMissingVideoMetadata(record, local) : record
}

function fillMissingVideoMetadata(record, fallback) {
  const metadata = {}
  // Watch-state timestamps do not tell us which side has richer video details.
  if (!knownText(record.title, record.videoId) && knownText(fallback.title, fallback.videoId)) {
    metadata.title = fallback.title
  }
  if (!knowsPublishDate(record) && knowsPublishDate(fallback)) {
    metadata.published = fallback.published
  }
  const placeholderThumbnail = `https://i.ytimg.com/vi/${record.videoId}/hqdefault.jpg`
  if ((!record.thumbnail || record.thumbnail === placeholderThumbnail) && fallback.thumbnail && fallback.thumbnail !== placeholderThumbnail) {
    metadata.thumbnail = fallback.thumbnail
  }
  const uploader = uploaderToLocal({ id: fallback.authorId, name: fallback.author })
  if (uploader.author === uploader.authorId) uploader.author = undefined
  if (!knownText(record.authorId, UNKNOWN_SYNC_UPLOADER_ID) || record.authorId === uploader.authorId) {
    if (!knownText(record.authorId, UNKNOWN_SYNC_UPLOADER_ID) && knownText(uploader.authorId, UNKNOWN_SYNC_UPLOADER_ID)) metadata.authorId = uploader.authorId
    if (!knownText(record.author, record.authorId) && knownText(uploader.author, uploader.authorId)) metadata.author = uploader.author
    const avatar = normalizeChannelAvatar(fallback.authorThumbnail)
    if (!normalizeChannelAvatar(record.authorThumbnail) && avatar) metadata.authorThumbnail = avatar
  }
  return Object.keys(metadata).length > 0 ? { ...record, ...metadata } : record
}

// Repairs fill missing shared fields while keeping populated values and
// server-only metadata on their side of the merge.
export function enrichSyncVideo(video, source) {
  const fields = {}
  const uploader = { ...video.uploader }
  if (!knownText(video.title, video.id) && knownText(source.title, source.id)) fields.title = source.title
  for (const key of ['upload_date', 'duration']) {
    if ((!Number.isFinite(video[key]) || video[key] <= 0) && Number.isFinite(source[key]) && source[key] > 0) {
      fields[key] = source[key]
    }
  }
  if (!knownText(uploader.id, UNKNOWN_SYNC_UPLOADER_ID) && knownText(source.uploader.id, UNKNOWN_SYNC_UPLOADER_ID)) {
    uploader.id = source.uploader.id
  }
  if ((!knownText(video.uploader.name, video.uploader.id) || video.uploader.name === uploader.id) && knownText(source.uploader.name, source.uploader.id) && uploader.id === source.uploader.id) {
    uploader.name = source.uploader.name
  }
  return Object.keys(fields).length || ['id', 'name'].some(key => uploader[key] !== video.uploader[key])
    ? { ...video, ...fields, uploader }
    : video
}

function enrichHistoryVideo(video, source) {
  const enriched = enrichSyncVideo(video, source)
  const fields = {}
  const uploader = { ...enriched.uploader }
  if (uploader.id === source.uploader.id && !normalizeChannelAvatar(uploader.avatar) && normalizeChannelAvatar(source.uploader.avatar)) uploader.avatar = source.uploader.avatar
  const placeholder = `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`
  if ((!video.thumbnail_url || video.thumbnail_url === placeholder) && source.thumbnail_url !== placeholder) fields.thumbnail_url = source.thumbnail_url
  // Only improvements cause uploads. Conflicting populated fields, server-only
  // fields, and harmless serialization differences cannot bounce between devices.
  return Object.keys(fields).length || uploader.avatar !== enriched.uploader.avatar
    ? { ...enriched, ...fields, uploader }
    : enriched
}

function historyStateEquals(localPayload, remote) {
  return localPayload.metadata.added_date === remote.metadata.added_date &&
    localPayload.metadata.watched_state === remote.metadata.watched_state &&
    localPayload.metadata.position_millis === remote.metadata.position_millis
}

function historyBaseline(previous, acknowledged) {
  // Older snapshots contain only IDs, without a baseline for watch-state edits.
  const previousStates = new Map(Array.isArray(previous)
    ? previous.map(id => [id, null])
    : Object.entries(previous))
  // A retry must distinguish our completed writes from new remote edits.
  // Remote-only arrivals remain outside the baseline until applied locally.
  for (const id of acknowledged.deletions ?? []) previousStates.delete(id)
  for (const [id, metadata] of acknowledged.upserts ?? []) previousStates.set(id, metadata)
  return previousStates
}

export function updateHistorySnapshot({ snapshot, previous, acknowledged, next }) {
  let saved
  try { saved = JSON.parse(snapshot) } catch { saved = {} }
  return JSON.stringify({ ...saved, history: next ?? Object.fromEntries(historyBaseline(previous, acknowledged)) })
}

/** Imports used to upload the watch time as the date, which a repaired date replaces. */
function withoutCopiedDate(entry, local) {
  const date = entry?.video.upload_date
  return date > 0 && (date === entry.metadata.added_date || date === local?.timeWatched)
    ? { ...entry, video: { ...entry.video, upload_date: 0 } }
    : entry
}

/**
 * What the baseline saves of a synced entry. Channels reuse the address of
 * their live streams, so those also save when they started.
 */
export function toHistoryBaseline({ video, metadata }) {
  return isLiveChannelHistoryId(video.id) && !(video.duration > 0) && video.upload_date > 0
    ? { ...metadata, published: video.upload_date }
    : { ...metadata }
}

/**
 * Whether an entry that one side deleted is a later live stream on the other,
 * which the deletion wasn't for. Baselines of earlier versions don't tell when
 * the stream started, and a deletion applies then.
 */
function isLaterLiveStream(baseline, entry) {
  return baseline?.published > 0 && toHistoryBaseline(entry).published > baseline.published + SAME_LIVE_STREAM_TOLERANCE_MS
}

export function mergeHistory({ localHistory, remoteHistory, previous = {}, acknowledged = {}, options = {} }) {
  const previousStates = historyBaseline(previous, acknowledged)
  const next = {}
  const syncableLocalHistory = localHistory.filter(record => historyToRemote(record, options) !== null)
  const localById = mapBy(syncableLocalHistory, record => record.videoId)
  const remoteById = mapBy(remoteHistory, entry => entry.video.id)
  const previousIds = Array.from(previousStates.keys()).filter(id => {
    const local = localById.get(id)
    const remote = remoteById.get(id)
    if (Boolean(local) === Boolean(remote)) return true
    return !isLaterLiveStream(previousStates.get(id), remote ?? historyToRemote(local, options))
  })
  const mergedIds = mergeIds(localById.keys(), remoteById.keys(), previousIds, {
    ...options,
    collection: 'history',
    getItemName: id => localById.get(id)?.title || remoteById.get(id)?.video.title,
  })
  const historyToUpload = []
  const localInsertions = []
  const localUpdates = []
  const localDeletions = []

  const remoteDeletions = []
  for (const id of remoteById.keys()) {
    if (!mergedIds.has(id)) {
      remoteDeletions.push(id)
    }
  }

  for (const id of localById.keys()) {
    if (!mergedIds.has(id)) {
      localDeletions.push(id)
    }
  }

  for (const id of mergedIds) {
    const local = localById.get(id)
    const stored = remoteById.get(id)
    const remote = withoutCopiedDate(stored, local)
    // After a newer watch, only this device can still tell the copied date apart.
    const clearsDate = remote !== stored && stored.video.upload_date !== stored.metadata.added_date
    const baseline = previousStates.get(id)
    const localState = local && historyToRemote(local, options)
    const localDuration = localState?.video.duration
    // Explicit corrections upload once; ordinary stale metadata does not. Both
    // devices may have a pending repair, but each stops uploading when accepted.
    const repairedDuration = local?.pendingDurationRepair === true && localDuration > 0 && localDuration !== remote?.video.duration
    let useLocal = local && (!remote || local.timeWatched > remote.metadata.added_date)
    if (local && remote && local.timeWatched === remote.metadata.added_date) {
      const localChanged = !baseline || !historyStateEquals(localState, { metadata: baseline })
      const remoteChanged = !baseline || !historyStateEquals(remote, { metadata: baseline })
      // A sole local edit can move progress backwards or clear watched status.
      // Concurrent/unknown edits need a stable tie-break, never local-wins on
      // both devices. Prefer farther progress, then completed watch state.
      useLocal = localChanged && (!remoteChanged ||
        localState.metadata.position_millis > remote.metadata.position_millis ||
        (localState.metadata.position_millis === remote.metadata.position_millis &&
          localState.metadata.watched_state === 'completed'))
      if (historyStateEquals(localState, remote)) useLocal = true
    }
    let merged = useLocal ? local : historyToLocal(remote, local)
    if (useLocal && local.authorId === UNKNOWN_SYNC_UPLOADER_ID) {
      merged = { ...local, ...uploaderToLocal({ id: local.authorId, name: local.author }) }
    }
    if (useLocal && remote) merged = fillMissingVideoMetadata(merged, historyToLocal(remote))
    // Watch time orders progress, not metadata completeness. Fill an unknown
    // local duration before uploading so it cannot erase a known server value.
    // Equal timestamps also refresh metadata without replacing local progress.
    if (repairedDuration && merged.lengthSeconds !== local.lengthSeconds) {
      merged = { ...merged, lengthSeconds: local.lengthSeconds, isLive: false, isUpcoming: false }
    }
    if (useLocal && remote && !repairedDuration &&
        (local.timeWatched === remote.metadata.added_date ||
          !Number.isFinite(local.lengthSeconds) || local.lengthSeconds <= 0) &&
        Number.isFinite(remote.video.duration) && remote.video.duration > 0 &&
        // Sync rounds lengths, so a fractional one, like media from other sites
        // reports, matches its rounded copy instead of being replaced on every merge.
        (localDuration !== remote.video.duration || local.isLive === true || local.liveNow === true || local.isUpcoming === true)) {
      merged = { ...merged, lengthSeconds: remote.video.duration, isLive: false, isUpcoming: false }
      if (local.liveNow === true) merged.liveNow = false
    }
    if (local?.pendingDurationRepair === true && !options.deferRepairAcknowledgement) {
      // syncHistory persists these updates only after successful uploads. Clear
      // accepted repairs; failed writes keep the marker. Encrypted staging waits
      // until the store confirms the collection upload.
      merged = { ...merged }
      delete merged.pendingDurationRepair
    }
    if (useLocal && merged !== local) localUpdates.push(merged)
    const localPayload = merged === local ? localState : local && historyToRemote(merged, options)
    const watchStateChanged = useLocal && (
      !remote ||
      local.timeWatched > remote.metadata.added_date ||
      !historyStateEquals(localPayload, remote)
    )
    let enrichedVideo = remote && local ? enrichHistoryVideo(remote.video, localPayload.video) : remote?.video
    if (repairedDuration) enrichedVideo = { ...enrichedVideo, duration: localDuration }
    const payload = watchStateChanged ? localPayload : { ...remote, video: enrichedVideo }
    next[id] = toHistoryBaseline(payload)
    if (watchStateChanged || clearsDate || (remote && enrichedVideo !== remote.video)) historyToUpload.push(payload)
    if (!useLocal) {
      if (local) localUpdates.push(merged)
      else localInsertions.push(merged)
    }
  }

  // Saving the baseline rewrites the whole sync snapshot, so callers skip it
  // when the merge confirmed the saved one.
  const baselineChanged = Array.isArray(previous) || previousStates.size !== mergedIds.size ||
    Object.entries(next).some(([id, metadata]) => {
      const saved = previousStates.get(id)
      return !saved || saved.published !== metadata.published || !historyStateEquals({ metadata }, { metadata: saved })
    })

  return { next, baselineChanged, historyToUpload, remoteDeletions, insertions: localInsertions, updates: localUpdates, deletions: localDeletions }
}

/**
 * Limits a merge to the entries changed locally since the last merge, while
 * the remote history is still the one that merge produced. Every other entry
 * would merge to its saved baseline again. Returns null when the merge must
 * see the whole history, such as for a deletion large enough to need the
 * data-loss confirmation.
 */
export function selectChangedHistory({ localHistory, remoteHistory, previous, changedIds }) {
  if (Array.isArray(previous)) return null
  let deleted = 0
  const local = localHistory.filter(record => changedIds.has(record.videoId))
  const localIds = new Set(local.map(record => record.videoId))
  for (const id of changedIds) {
    if (Object.hasOwn(previous, id) && !localIds.has(id)) deleted++
  }
  // Matches the smallest deletion mergeIds asks to confirm.
  if (deleted >= 10 || (localHistory.length === 0 && Object.keys(previous).length > 0)) return null
  return {
    localHistory: local,
    remoteHistory: remoteHistory.filter(entry => changedIds.has(entry.video.id)),
    previous: Object.fromEntries([...changedIds].filter(id => Object.hasOwn(previous, id)).map(id => [id, previous[id]])),
  }
}

/** Combines a merge of the changed entries with the unchanged baseline. */
export function mergeChangedHistoryBaseline(previous, changedIds, next) {
  const merged = { ...previous }
  for (const id of changedIds) delete merged[id]
  return Object.assign(merged, next)
}

export function applyRemoteHistoryChanges({ history, upserts, deletions }) {
  const byId = new Map()
  for (const entry of upserts) {
    byId.delete(entry.video.id)
    byId.set(entry.video.id, entry)
  }
  const deleted = new Set(deletions)
  return history.filter(entry => !deleted.has(entry.video.id) && !byId.has(entry.video.id)).concat([...byId.values()])
}
