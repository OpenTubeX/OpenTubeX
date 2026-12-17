import assert from 'node:assert/strict'
import test from 'node:test'

import {
  completeYouTubePlaylistVideos,
  diffAccountChannels,
  mergeYouTubePlaylistDescription,
  mergeYouTubePlaylistVideos,
  pendingAccountChannelChanges,
  planYouTubePlaylistMoves,
  resolveYouTubeSetVideoIds,
  restoreAfterRefusedEdit,
  unlinkYouTubePlaylist,
  updatePendingAccountChannelChanges,
  youTubeHistoryRecords
} from '../../src/renderer/helpers/youtube-sync-merge.js'

const channel = id => ({ id, name: `Channel ${id}`, thumbnail: null })
const remoteVideo = (videoId, setVideoId) => ({
  videoId,
  setVideoId,
  title: `Video ${videoId}`,
  author: 'Example Channel',
  authorId: 'UCcccccccccccccccccccccc',
  lengthSeconds: 60,
  published: null,
  viewCount: null
})
const savedVideo = (videoId, setVideoId, playlistItemId = `item-${videoId}`) => ({
  type: 'video',
  videoId,
  title: `Video ${videoId}`,
  playlistItemId,
  timeAdded: 1000,
  youTubeSetVideoId: setVideoId
})

test('subscription sync applies only the changes made on YouTube since the last sync', () => {
  // The first sync adds what is missing and removes nothing.
  assert.deepEqual(
    diffAccountChannels(null, [channel('A'), channel('B')], new Set(['B', 'local'])),
    { added: [channel('A')], removedIds: [], nextIds: ['A', 'B'] }
  )

  // Later, channels new on YouTube are added, and channels gone from YouTube
  // are removed. A channel unsubscribed from here (C) stays unsubscribed, and
  // one subscribed to only here (local) stays.
  assert.deepEqual(
    diffAccountChannels(['A', 'B', 'C'], [channel('A'), channel('C'), channel('D')], new Set(['A', 'B', 'local'])),
    { added: [channel('D')], removedIds: ['B'], nextIds: ['A', 'C', 'D'] }
  )

  // An empty list removes nothing, as a misread page would otherwise empty
  // every profile, and the next sync still finds what changed since the last
  // list it could read.
  const misread = diffAccountChannels(['A', 'B'], [], new Set(['A', 'B']))
  assert.deepEqual(misread, { added: [], removedIds: [], nextIds: ['A', 'B'] })
  assert.deepEqual(
    diffAccountChannels(misread.nextIds, [channel('A')], new Set(['A', 'B'])),
    { added: [], removedIds: ['B'], nextIds: ['A'] }
  )
  // Twitch lists every follow, so its empty list unfollows the last channels.
  assert.deepEqual(
    diffAccountChannels(['A', 'B'], [], new Set(['A', 'B']), undefined, { emptyMeansNone: true }),
    { added: [], removedIds: ['A', 'B'], nextIds: [] }
  )

  // Changes made here while the account's list loaded are not undone: A was
  // unsubscribed from and B subscribed to here, and neither has reached the
  // account yet.
  assert.deepEqual(
    diffAccountChannels(null, [channel('A')], new Set(['B']), new Set(['A'])),
    { added: [], removedIds: [], nextIds: ['A'] }
  )
  assert.deepEqual(
    diffAccountChannels(['B'], [channel('A')], new Set(['B']), new Set(['A'])),
    { added: [], removedIds: [], nextIds: ['A'] }
  )
})

test('subscription changes that did not reach the account are sent again until they do', () => {
  // A bulk unsubscribe of A, B, and C failed at B, so C was never sent.
  let pending = updatePendingAccountChannelChanges([], { failed: ['B', 'C'], subscribed: false })
  assert.deepEqual(pending, [['B', false], ['C', false]])
  // Without the pending changes, the account still has B and C, and the
  // comparison with the last sync would neither remove nor add them.
  assert.deepEqual(
    diffAccountChannels(['A', 'B', 'C'], [channel('B'), channel('C')], new Set()),
    { added: [], removedIds: [], nextIds: ['B', 'C'] }
  )

  // Subscribing to C here again since then undoes its pending unsubscribe,
  // and a failed subscribe to D comes next.
  pending = updatePendingAccountChannelChanges(pending, { failed: ['D'], subscribed: true })
  assert.deepEqual(pendingAccountChannelChanges(pending, new Set(['C', 'D'])), [['B', false], ['D', true]])

  // A change that failed again goes after the others, so it cannot hold them
  // up, also for numeric channel IDs such as Twitch's.
  assert.deepEqual(updatePendingAccountChannelChanges(pending, { failed: ['B'], subscribed: false }), [['C', false], ['D', true], ['B', false]])
  assert.deepEqual(updatePendingAccountChannelChanges([['100', true], ['200', true]], { failed: ['100'] }), [['200', true], ['100', true]])

  // A change that reached the account, or a later one sent for the channel, is no longer pending.
  assert.deepEqual(updatePendingAccountChannelChanges(pending, { sent: ['B', 'C'] }), [['D', true]])
  // States saved before pending changes existed have none.
  assert.deepEqual(pendingAccountChannelChanges(undefined, new Set(['A'])), [])

  // The account's list neither adds back a channel still to be unsubscribed
  // from (B, before the first sync completed), nor removes one still to be
  // subscribed to again (D, also unsubscribed from on YouTube meanwhile).
  assert.deepEqual(
    diffAccountChannels(null, [channel('A'), channel('B')], new Set(), undefined, { pending: [['B', false]] }),
    { added: [channel('A')], removedIds: [], nextIds: ['A', 'B'] }
  )
  assert.deepEqual(
    diffAccountChannels(['A', 'D'], [channel('A')], new Set(['A', 'D']), undefined, { pending: [['D', true]] }),
    { added: [], removedIds: [], nextIds: ['A'] }
  )
})

test('playlist sync keeps saved entries and confirms the ones added here', () => {
  const saved = [
    savedVideo('kept', 'SET1'),
    savedVideo('addedHere', null),
    savedVideo('removedOnYouTube', 'SET2')
  ]
  let nextId = 0
  const merged = mergeYouTubePlaylistVideos(saved, [
    remoteVideo('new', 'SET4'),
    remoteVideo('addedHere', 'SET3'),
    remoteVideo('kept', 'SET1')
  ], { now: 5000, newestFirst: true, createId: () => `new-${nextId++}` })

  assert.deepEqual(merged.map(video => [video.videoId, video.playlistItemId, video.youTubeSetVideoId, video.timeAdded]), [
    ['new', 'new-0', 'SET4', 5000],
    ['addedHere', 'item-addedHere', 'SET3', 1000],
    ['kept', 'item-kept', 'SET1', 1000]
  ])
})

test('playlist sync takes descriptions changed on YouTube and keeps the ones changed here', () => {
  // Read for the first time
  assert.equal(mergeYouTubePlaylistDescription('', undefined, 'From YouTube', false), 'From YouTube')
  // Changed on YouTube since the last sync
  assert.equal(mergeYouTubePlaylistDescription('Old', 'Old', 'New on YouTube', false), 'New on YouTube')
  // Changed here and not yet on YouTube
  assert.equal(mergeYouTubePlaylistDescription('Edited here', 'Old', 'Old', false), 'Edited here')
  // A page that does not show the description changes nothing, except that a refused edit goes back to YouTube's last one.
  assert.equal(mergeYouTubePlaylistDescription('Edited here', 'Old', null, false), 'Edited here')
  assert.equal(mergeYouTubePlaylistDescription('Edited here', 'Old', null, true), 'Old')
  // YouTube refused the edit made here.
  assert.equal(mergeYouTubePlaylistDescription('Edited here', 'Old', 'Old', true), 'Old')
})

test('a refused playlist edit takes back only what it changed', () => {
  const playlist = { _id: 'local', playlistName: 'Name', videos: [] }
  // A refused rename keeps a description that is only here.
  assert.deepEqual(restoreAfterRefusedEdit({ type: 'details', playlist, playlistName: 'New', description: null }), { name: true, description: false })
  assert.deepEqual(restoreAfterRefusedEdit({ type: 'details', playlist, playlistName: null, description: 'New' }), { name: false, description: true })
  assert.deepEqual(restoreAfterRefusedEdit({ type: 'reorder', playlist, previous: [] }), { name: false, description: false })
})

test('a playlist read stops early only where the saved entries continue unchanged', () => {
  const saved = [savedVideo('a', 'SET1'), savedVideo('b', 'SET2'), savedVideo('c', 'SET3')]
  // A like added to the start of Liked videos
  const read = [remoteVideo('new', 'SET9'), remoteVideo('a', 'SET1')]
  assert.deepEqual(completeYouTubePlaylistVideos(read, saved, 4)?.map(video => video.setVideoId), ['SET9', 'SET1', 'SET2', 'SET3'])

  // A video removed further down changes the count.
  assert.equal(completeYouTubePlaylistVideos(read, saved, 3), null)
  // A video moved up from further down only looks like the saved order at its own entry.
  assert.equal(completeYouTubePlaylistVideos([remoteVideo('new', 'SET9'), remoteVideo('c', 'SET3')], saved, 2), null)
  // An entry added here and not confirmed yet is not known to be there.
  assert.equal(completeYouTubePlaylistVideos(read, [...saved, savedVideo('d', null)], 5), null)
})

test('reordering on YouTube moves the fewest entries into the new order', () => {
  /**
   * @param {string[]} order
   * @param {{ setVideoId: string, movedSetVideoIdPredecessor?: string }[]} moves
   */
  const applyMoves = (order, moves) => {
    const result = [...order]
    for (const move of moves) {
      result.splice(result.indexOf(move.setVideoId), 1)
      const index = move.movedSetVideoIdPredecessor === undefined ? 0 : result.indexOf(move.movedSetVideoIdPredecessor) + 1
      result.splice(index, 0, move.setVideoId)
    }
    return result
  }

  const current = ['a', 'b', 'c', 'd', 'e', 'f']
  // Dragging the first entry to the end is one move.
  assert.deepEqual(planYouTubePlaylistMoves(current, ['b', 'c', 'd', 'e', 'f', 'a']), [
    { action: 'ACTION_MOVE_VIDEO_AFTER', setVideoId: 'a', movedSetVideoIdPredecessor: 'f' }
  ])

  let seed = 1
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let run = 0; run < 200; run++) {
    const desired = [...current].sort(() => random() - 0.5)
    assert.deepEqual(applyMoves(current, planYouTubePlaylistMoves(current, desired)), desired)
  }

  // Entries only YouTube has keep their places.
  assert.deepEqual(applyMoves(['a', 'x', 'b'], planYouTubePlaylistMoves(['a', 'x', 'b'], ['b', 'a'])), ['b', 'a', 'x'])
})

test('entries added here get the YouTube entries of their videos before moving', () => {
  const resolved = resolveYouTubeSetVideoIds(
    [savedVideo('a', 'SET1'), savedVideo('b', null), savedVideo('a', null)],
    [remoteVideo('a', 'SET1'), remoteVideo('b', 'SET2'), remoteVideo('a', 'SET3')]
  )
  assert.deepEqual(resolved.map(video => video.youTubeSetVideoId), ['SET1', 'SET2', 'SET3'])
})

test('the YouTube watch history imports each video once, in its order, as watched', () => {
  const watched = (videoId, lengthSeconds = 60, isMusic = false) => ({ videoId, title: `Video ${videoId}`, author: 'Example Channel', authorId: 'UCcccccccccccccccccccccc', lengthSeconds, liveNow: false, isMusic })
  // The history lists a video again for each time it was watched, the latest first.
  const records = youTubeHistoryRecords([watched('a'), watched('b', '', true), watched('a')], 1000)
  assert.deepEqual(records.map(({ videoId, timeWatched, lengthSeconds, isWatched, isMusic }) => ({ videoId, timeWatched, lengthSeconds, isWatched, isMusic })), [
    { videoId: 'a', timeWatched: 1000, lengthSeconds: 60, isWatched: true, isMusic: undefined },
    // Only music is marked, so importing again fills the mark into saved videos without clearing one
    { videoId: 'b', timeWatched: 999, lengthSeconds: null, isWatched: true, isMusic: true }
  ])
})

test('a playlist kept after the YouTube sync ends keeps its videos without their YouTube entries', () => {
  const synced = playlistId => ({
    _id: `ft-playlist--${playlistId}`,
    playlistName: 'Example',
    videos: [savedVideo('a', 'SET1'), savedVideo('b', null)],
    youTube: { playlistId, accountKey: 'key', title: 'Example', signature: null }
  })
  const kept = unlinkYouTubePlaylist(synced('PLexample'))
  // Null, not missing, so other windows drop the link when they merge the saved fields.
  assert.equal(kept.youTube, null)
  assert.equal(kept.sourcePlaylistId, 'PLexample')
  assert.deepEqual(kept.videos, [savedVideo('a', 'SET1'), savedVideo('b', null)].map(({ youTubeSetVideoId: _id, ...video }) => video))

  // Only the account can open Watch later and Liked videos.
  assert.equal(unlinkYouTubePlaylist(synced('WL')).sourcePlaylistId, undefined)
  assert.equal(unlinkYouTubePlaylist(synced('LL')).sourcePlaylistId, undefined)
})
