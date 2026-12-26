// @ts-check
// How YouTube sync compares the account with the saved data, without the
// store or network requests.

import { historyRecord } from './import/records.js'

/**
 * @typedef {import('./api/youtube-account-parsers.js').YouTubePlaylistVideo} YouTubePlaylistVideo
 * @typedef {{ videoId: string, playlistItemId: string, youTubeSetVideoId?: string | null, [key: string]: unknown }} SavedPlaylistVideo
 */

/**
 * Changes to an account's channels since the last sync, such as the
 * subscriptions on YouTube or the follows on Twitch. Channels subscribed to or
 * unsubscribed from only in OpenTubeX stay as they are; the first sync only
 * adds. From YouTube, an empty list is more likely a page that was misread
 * than an unsubscribe from every channel, so it removes nothing and the next
 * sync compares with the last list that had channels.
 * @template {{ id: string }} T
 * @param {string[] | null} previousIds the channels the account had at the last sync, null before the first
 * @param {T[]} remoteChannels the channels the account has now
 * @param {Set<string>} localIds the channels saved in OpenTubeX now
 * @param {Set<string>} [localIdsAtRead] the ones saved when the account's list was read. A channel
 *   removed or added here since is a change made here, which the account's list does not show yet.
 * @param {object} [options]
 * @param {boolean} [options.emptyMeansNone] an empty list means the account has no channels
 * @param {PendingChannelChange[]} [options.pending] changes made here that have not reached the
 *   account yet. The comparison neither adds
 *   back a channel still to be unsubscribed from, nor removes one still to be subscribed to, which
 *   would also look like the user undid the pending change.
 * @returns {{ added: T[], removedIds: string[], nextIds: string[] }} the channels to add, the saved ones
 *   to remove, and the channels the next sync compares with
 */
export function diffAccountChannels(previousIds, remoteChannels, localIds, localIdsAtRead = localIds, { emptyMeansNone = false, pending = [] } = {}) {
  const previous = previousIds === null ? null : new Set(previousIds)
  const pendingById = new Map(pending)
  const remoteIds = new Set(remoteChannels.map(channel => channel.id))
  const misread = !emptyMeansNone && previousIds !== null && previousIds.length > 0 && remoteChannels.length === 0
  return {
    added: remoteChannels.filter(channel => !localIds.has(channel.id) && !localIdsAtRead.has(channel.id) &&
      !previous?.has(channel.id) && pendingById.get(channel.id) !== false),
    removedIds: previous === null || misread
      ? []
      : [...previous].filter(id => !remoteIds.has(id) && localIds.has(id) && localIdsAtRead.has(id) && pendingById.get(id) !== true),
    nextIds: misread ? previousIds : [...remoteIds]
  }
}

/**
 * A subscription change made here that has not reached the account yet: the
 * channel ID, and true to subscribe or false to unsubscribe. A list of them
 * keeps the order to send them in, which an object keyed by channel ID can't
 * for numeric IDs such as Twitch's.
 * @typedef {[string, boolean]} PendingChannelChange
 */

/**
 * The subscription changes made here that never reached the account, such as
 * the rest of a bulk unsubscribe after a failed request, and that are still
 * wanted. A channel subscribed to again here since an unsubscribe that failed,
 * or the other way round, needs nothing sent.
 * @param {PendingChannelChange[] | undefined} pending
 * @param {Set<string>} localIds the channels saved in OpenTubeX now
 * @returns {PendingChannelChange[]}
 */
export function pendingAccountChannelChanges(pending, localIds) {
  return (pending ?? []).filter(([id, subscribed]) => localIds.has(id) === subscribed)
}

/**
 * The pending changes after some channels were sent to the account or failed
 * to reach it. The latest change made here to a channel wins, and failed ones
 * go last, so a change the account keeps refusing can't hold up the others.
 * @param {PendingChannelChange[] | undefined} pending
 * @param {{ sent?: string[], failed?: string[], subscribed?: boolean }} changes
 * @returns {PendingChannelChange[]}
 */
export function updatePendingAccountChannelChanges(pending, { sent = [], failed = [], subscribed = true }) {
  const settled = new Set([...sent, ...failed])
  return [
    ...(pending ?? []).filter(([id]) => !settled.has(id)),
    ...failed.map(id => /** @type {PendingChannelChange} */ ([id, subscribed])),
  ]
}

/**
 * The playlist's videos in YouTube's order. Saved entries keep their IDs and
 * added times, matched by their YouTube entry, or by video for entries added
 * here since the last sync.
 * @param {SavedPlaylistVideo[]} saved
 * @param {YouTubePlaylistVideo[]} remote
 * @param {{ now: number, newestFirst: boolean, createId: () => string }} options
 *   `newestFirst` lists new entries from the newest, as Liked videos does
 * @returns {SavedPlaylistVideo[]}
 */
export function mergeYouTubePlaylistVideos(saved, remote, { now, newestFirst, createId }) {
  /** @type {Map<string, SavedPlaylistVideo>} */
  const bySetVideoId = new Map()
  /** @type {Map<string, SavedPlaylistVideo[]>} */
  const unconfirmed = new Map()
  for (const video of saved) {
    if (video.youTubeSetVideoId) {
      bySetVideoId.set(video.youTubeSetVideoId, video)
    } else {
      unconfirmed.set(video.videoId, [...unconfirmed.get(video.videoId) ?? [], video])
    }
  }

  return remote.map((video, index) => {
    const match = (video.setVideoId ? bySetVideoId.get(video.setVideoId) : undefined) ??
      unconfirmed.get(video.videoId)?.shift()
    return {
      ...match,
      type: 'video',
      videoId: video.videoId,
      title: video.title,
      author: video.author || /** @type {string | undefined} */ (match?.author) || '',
      authorId: video.authorId || /** @type {string | undefined} */ (match?.authorId) || '',
      lengthSeconds: video.lengthSeconds,
      // The TV app only shows a rough age, so keep a more exact date.
      published: /** @type {number | undefined} */ (match?.published) ?? video.published ?? undefined,
      ...(video.viewCount !== null ? { viewCount: video.viewCount } : {}),
      timeAdded: /** @type {number | undefined} */ (match?.timeAdded) ?? (newestFirst ? now - index : now - remote.length + index),
      playlistItemId: match?.playlistItemId ?? createId(),
      youTubeSetVideoId: video.setVideoId
    }
  })
}

/**
 * What to take back from YouTube after it refused an edit: only what the edit
 * changed, so a refused rename keeps a description that is only here.
 * @param {import('./youtube-playlist-changes.js').YouTubePlaylistChange} change
 * @returns {{ name: boolean, description: boolean }}
 */
export function restoreAfterRefusedEdit(change) {
  return change.type === 'details'
    ? { name: change.playlistName !== null, description: change.description !== null }
    : { name: false, description: false }
}

/**
 * The description to save after reading a playlist. One changed here stays
 * until it changes on YouTube.
 * @param {string | undefined} saved the description here
 * @param {string | undefined} lastSynced YouTube's at the last sync, if known
 * @param {string | null} remote YouTube's now, or null when the page did not show it
 * @param {boolean} restore takes YouTube's, after YouTube refused an edit
 * @returns {string | undefined}
 */
export function mergeYouTubePlaylistDescription(saved, lastSynced, remote, restore) {
  if (remote === null) return restore && lastSynced !== undefined ? lastSynced : saved
  return restore || remote !== lastSynced ? remote : saved
}

/**
 * Fills in the YouTube entries of videos added here since the last sync,
 * from the playlist as YouTube has it.
 * @template {SavedPlaylistVideo} T
 * @param {T[]} saved
 * @param {YouTubePlaylistVideo[]} remote
 * @returns {T[]}
 */
export function resolveYouTubeSetVideoIds(saved, remote) {
  const claimed = new Set(saved.map(video => video.youTubeSetVideoId).filter(Boolean))
  /** @type {Map<string, string[]>} */
  const unclaimed = new Map()
  for (const video of remote) {
    if (video.setVideoId && !claimed.has(video.setVideoId)) {
      unclaimed.set(video.videoId, [...unclaimed.get(video.videoId) ?? [], video.setVideoId])
    }
  }
  return saved.map(video => video.youTubeSetVideoId
    ? video
    : { ...video, youTubeSetVideoId: unclaimed.get(video.videoId)?.shift() ?? null })
}

/**
 * Finishes a playlist read early once its last page continues the saved
 * entries in order and the counts add up, as when videos were only added to
 * the start, which is where Liked videos adds them.
 * @param {YouTubePlaylistVideo[]} read the videos read so far
 * @param {SavedPlaylistVideo[]} saved
 * @param {number | null} videoCount the count the playlist list shows
 * @returns {YouTubePlaylistVideo[] | null} all videos, or null to keep reading
 */
export function completeYouTubePlaylistVideos(read, saved, videoCount) {
  const lastSetVideoId = read.at(-1)?.setVideoId
  if (videoCount === null || !lastSetVideoId) return null
  const index = saved.findIndex(video => video.youTubeSetVideoId === lastSetVideoId)
  if (index === -1) return null

  const rest = saved.slice(index + 1)
  if (read.length + rest.length !== videoCount || rest.some(video => !video.youTubeSetVideoId)) return null
  // A single matching entry could be a video moved from further down.
  const overlap = Math.min(read.length, index + 1)
  for (let offset = 1; offset <= overlap; offset++) {
    if (read.at(-offset)?.setVideoId !== saved[index - offset + 1].youTubeSetVideoId) return null
  }

  return [...read, ...rest.map(video => ({
    videoId: video.videoId,
    setVideoId: /** @type {string} */ (video.youTubeSetVideoId),
    title: String(video.title ?? ''),
    author: String(video.author ?? ''),
    authorId: String(video.authorId ?? ''),
    lengthSeconds: /** @type {number | ''} */ (video.lengthSeconds ?? ''),
    published: /** @type {number | null} */ (video.published ?? null),
    viewCount: /** @type {number | null} */ (video.viewCount ?? null)
  }))]
}

/**
 * Indexes into `sequence` of a longest increasing subsequence.
 * @param {number[]} sequence
 * @returns {Set<number>}
 */
function longestIncreasingSubsequence(sequence) {
  /** @type {number[]} */
  const tails = []
  /** @type {number[]} */
  const previous = []
  sequence.forEach((value, index) => {
    let low = 0
    let high = tails.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (sequence[tails[middle]] < value) low = middle + 1
      else high = middle
    }
    previous[index] = low > 0 ? tails[low - 1] : -1
    tails[low] = index
  })

  const kept = new Set()
  for (let index = tails.at(-1) ?? -1; index !== -1; index = previous[index]) kept.add(index)
  return kept
}

/**
 * The fewest moves that put YouTube's entries in the new order. The entries
 * that are already in order stay, and each other one moves behind the entry
 * before it. Entries only one side has keep their places.
 * @param {string[]} current entry IDs in YouTube's order
 * @param {string[]} desired entry IDs in the new order
 * @returns {{ action: 'ACTION_MOVE_VIDEO_AFTER', setVideoId: string, movedSetVideoIdPredecessor?: string }[]}
 */
export function planYouTubePlaylistMoves(current, desired) {
  const positions = new Map(current.map((id, index) => [id, index]))
  const target = desired.filter(id => positions.has(id))
  const kept = longestIncreasingSubsequence(target.map(id => /** @type {number} */ (positions.get(id))))

  /** @type {{ action: 'ACTION_MOVE_VIDEO_AFTER', setVideoId: string, movedSetVideoIdPredecessor?: string }[]} */
  const moves = []
  target.forEach((id, index) => {
    if (kept.has(index)) return
    // Without a predecessor, the entry moves to the start.
    moves.push(index === 0
      ? { action: 'ACTION_MOVE_VIDEO_AFTER', setVideoId: id }
      : { action: 'ACTION_MOVE_VIDEO_AFTER', setVideoId: id, movedSetVideoIdPredecessor: target[index - 1] })
  })
  return moves
}

/**
 * History records for the account's watch history, read newest first. Each
 * video counts once, at its latest watch. YouTube shows no watch times, so
 * the records keep the history's order, counting down from `now`. Like
 * Takeout entries, they count as watched.
 * @param {import('./api/youtube-account-parsers.js').YouTubeHistoryVideo[]} videos
 * @param {number} now
 * @returns {object[]}
 */
export function youTubeHistoryRecords(videos, now) {
  const seen = new Set()
  return videos.filter(video => !seen.has(video.videoId) && seen.add(video.videoId)).map((video, index) => {
    const timeWatched = now - index
    return historyRecord({
      videoId: video.videoId,
      title: video.title,
      timeWatched,
      author: video.author,
      authorId: video.authorId,
      published: timeWatched,
      lengthSeconds: video.lengthSeconds === '' ? null : video.lengthSeconds,
      watchProgress: 1,
      isLive: video.liveNow,
      // Only marks music, so an import fills it in for saved videos without
      // turning known music back into other videos.
      ...(video.isMusic ? { isMusic: true } : {})
    })
  })
}

/**
 * A playlist synced from YouTube as a regular playlist, which stays when the
 * sync ends. `youTube` becomes null rather than missing, as other windows
 * merge the saved fields into theirs. Like a copied playlist, it links to the
 * playlist on YouTube, except for Watch later and Liked videos, which only
 * the account can open.
 * @template {{ youTube: { playlistId: string }, videos: SavedPlaylistVideo[], sourcePlaylistId?: string }} T
 * @param {T} playlist
 */
export function unlinkYouTubePlaylist(playlist) {
  const { playlistId } = playlist.youTube
  const linkable = playlistId !== 'WL' && playlistId !== 'LL'
  return {
    ...playlist,
    ...(linkable && !playlist.sourcePlaylistId ? { sourcePlaylistId: playlistId } : {}),
    videos: playlist.videos.map(({ youTubeSetVideoId: _setVideoId, ...video }) => video),
    youTube: null
  }
}
