import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'
import { loadWatch } from '../helpers/watch.mjs'

const VIDEO = 'aaaaaaaaaaa'

/** @param {object[]} playlists */
async function createView(playlists, view = {}) {
  const { default: { getters } } = await loadModule('src/renderer/store/modules/playlists.js')
  const removed = []
  const toasts = []
  const store = {
    getters: { getPlaylistsReady: true, getPlaylistsRemovingWatchedElsewhere: getters.getPlaylistsRemovingWatchedElsewhere({ playlists }) },
    dispatch: async (_action, { _id, videoId, playlistItemId }) => {
      removed.push([_id, playlistItemId ?? 'all'])
      const playlist = playlists.find(entry => entry._id === _id)
      playlist.videos = playlist.videos.filter(video => playlistItemId ? video.playlistItemId !== playlistItemId : video.videoId !== videoId)
      return true
    },
  }
  const { normalizeRemoveWatchedVideosThreshold } = await loadModule('src/renderer/helpers/playlist-preferences-sync.js')
  const { createWatchedElsewhereRemovals, removeVideoFromPlaylists } = await loadModule('src/renderer/helpers/playlistVideos.js', {
    getDataScope: () => null,
    i18n: { global: { t: (_key, { playlistName }) => playlistName, locale: { value: 'en-US' } } },
    normalizeRemoveWatchedVideosThreshold,
    showToast: toast => toasts.push(toast.message),
    store,
    toRaw: value => value,
  }, { shallow: true })
  const { methods } = await loadWatch({ normalizeRemoveWatchedVideosThreshold, removeVideoFromPlaylists })
  return {
    removed,
    toasts,
    view: {
      removeFromPlaylistIfWatched: methods.removeFromPlaylistIfWatched,
      takeWatchedPlaylistEntry: methods.takeWatchedPlaylistEntry,
      isRemovedPlaylistEntry: methods.isRemovedPlaylistEntry,
      hasWatchedEnough: (seconds, isFinished, threshold = 90) => isFinished || seconds >= threshold,
      historyEngaged: true,
      historyPlaybackSeconds: 5,
      selectedUserPlaylist: null,
      playlistId: '',
      playlistItemId: null,
      videoId: VIDEO,
      takeWatchedElsewhereRemovals: createWatchedElsewhereRemovals(),
      watchedPlaylistVideoRemoval: null,
      ...view,
    },
  }
}

const settle = () => new Promise(setImmediate)

function playlist(id, options = {}) {
  return {
    _id: id,
    playlistName: id,
    removeWatchedVideos: true,
    removeWatchedVideosElsewhere: true,
    videos: ['1', '2'].map(copy => ({ videoId: VIDEO, playlistItemId: `${id}-${copy}` })),
    ...options,
  }
}

test('a watched video leaves the playlists that also remove videos watched elsewhere', async () => {
  const playing = playlist('playing')
  const { view, removed, toasts } = await createView([
    playing,
    playlist('global'),
    playlist('early', { removeWatchedVideosThreshold: 50 }),
    playlist('only when played', { removeWatchedVideosElsewhere: false }),
    playlist('off', { removeWatchedVideos: false }),
  ], { selectedUserPlaylist: playing, playlistId: 'playing', playlistItemId: 'playing-2' })

  view.removeFromPlaylistIfWatched(60, false)
  await settle()
  assert.deepEqual(removed.splice(0), [['early', 'all']], 'Each playlist uses its own threshold')

  view.removeFromPlaylistIfWatched(95, false)
  view.removeFromPlaylistIfWatched(96, false)
  await settle()
  assert.deepEqual(removed, [['playing', 'playing-2'], ['global', 'all']], 'The playing playlist only loses the playing entry')
  assert.deepEqual(toasts, ['early', 'playing and global'])
})

test('a video saved after it was watched stays in the playlist until it plays again', async () => {
  const watchLater = playlist('watch later', { videos: [] })
  const { view, removed } = await createView([watchLater])
  view.removeFromPlaylistIfWatched(95, false)
  watchLater.videos = [{ videoId: VIDEO, playlistItemId: 'saved' }]
  view.removeFromPlaylistIfWatched(96, false)
  view.removeFromPlaylistIfWatched(100, true)
  await settle()
  assert.deepEqual(removed, [])

  // Going back a bit isn't a replay, unlike going back to the start, which Repeat does without an end
  view.removeFromPlaylistIfWatched(50, false)
  view.removeFromPlaylistIfWatched(96, false)
  await settle()
  assert.deepEqual(removed, [])
  // Opening it again reloads it, and it has to play for a few seconds again
  view.historyEngaged = false
  view.removeFromPlaylistIfWatched(0.3, false)
  view.historyEngaged = true
  await settle()
  assert.deepEqual(removed, [])
  view.removeFromPlaylistIfWatched(95, false)
  await settle()
  assert.deepEqual(removed, [['watch later', 'all']])
})

test('other playlists keep a video that has not really played, and everything in incognito tabs', async () => {
  const glance = await createView([playlist('p', { removeWatchedVideosThreshold: 0 })], { historyEngaged: false, historyPlaybackSeconds: 0 })
  glance.view.removeFromPlaylistIfWatched(1, false)
  // The outgoing player of the previous video reports its end
  glance.view.removeFromPlaylistIfWatched(100, true)
  await settle()
  assert.deepEqual(glance.removed, [])

  const incognito = await createView([playlist('p')], { isIncognitoTab: true })
  incognito.view.removeFromPlaylistIfWatched(100, true)
  await settle()
  assert.deepEqual(incognito.removed, [])
})
