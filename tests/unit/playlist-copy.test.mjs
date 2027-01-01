import assert from 'node:assert/strict'
import test from 'node:test'

import { mountComponent } from '../helpers/mount-component.mjs'

/**
 * Copies the playlist that `props` describes, and returns what the prompt gets.
 */
async function copy(props, { userPlaylist, loadPlaylistVideos }) {
  let copied
  const { bindings } = await mountComponent('src/renderer/components/PlaylistInfo/PlaylistInfo.vue', {
    props: { infoSource: userPlaylist ? 'user' : 'local', channelName: '', description: '', ...props },
    stand: {
      loadPlaylistVideos,
      store: {
        getters: { getPlaylist: () => userPlaylist },
        dispatch: (_action, payload) => { copied = payload },
      },
    },
  })
  bindings.copyPlaylist()
  return copied
}

test('copying a remote playlist opens the prompt right away while its videos load', async () => {
  const loading = { promise: Promise.resolve([]), cancel: () => {} }
  const loadedIds = []
  const copied = await copy({
    id: 'source', videos: ['a', 'b', 'c', 'd'].map(videoId => ({ videoId })), videoCount: 102, title: 'Source',
  }, {
    loadPlaylistVideos: (id) => { loadedIds.push(id); return loading },
  })
  assert.deepEqual(loadedIds, ['source'])
  assert.equal(copied.videos, undefined)
  assert.equal(copied.pendingVideos.promise, loading.promise)
  assert.equal(copied.pendingVideos.cancel, loading.cancel)
  assert.equal(copied.pendingVideos.videoCount, 102)
  assert.deepEqual(copied.pendingVideos.previewVideos.map(video => video.videoId), ['a', 'b', 'c'])
  assert.equal(copied.newPlaylistDefaultProperties.sourcePlaylistId, 'source')
})

test('copying a user playlist hands over its videos without loading anything', async () => {
  const videos = [{ videoId: 'a' }]
  const copied = await copy({ id: 'local', videos, title: 'Local' }, {
    userPlaylist: { sourcePlaylistId: 'source' },
    loadPlaylistVideos: () => assert.fail('User playlists are already loaded'),
  })
  assert.deepEqual(copied.videos, videos)
  assert.equal(copied.newPlaylistDefaultProperties.sourcePlaylistId, 'source')
})

test('copying a mix hands over the videos the page lists, without the hidden ones or loading it again', async () => {
  const listed = [{ videoId: 'b' }, { videoId: 'a' }]
  const copied = await copy({ id: 'RDTMAKmix', videos: [{ videoId: 'a' }, { videoId: 'hidden' }, { videoId: 'b' }], sortedVideos: listed, title: 'Mix' }, {
    loadPlaylistVideos: () => assert.fail('A mix has no last page'),
  })
  assert.deepEqual(copied.videos, listed)
  assert.equal(copied.newPlaylistDefaultProperties.sourcePlaylistId, 'RDTMAKmix')
})
