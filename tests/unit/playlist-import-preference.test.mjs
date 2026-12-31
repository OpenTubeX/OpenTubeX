import assert from 'node:assert/strict'
import test from 'node:test'

import { normalizeRemoveWatchedVideosThreshold, stampPlaylistPreferenceEdits } from '../../src/renderer/helpers/playlist-preferences-sync.js'
import { mergeSourceRead } from '../../src/renderer/helpers/playlist-source.js'
import { isRecord } from '../../src/sharedUtils.js'
import { normalizeImportedPlaylistVideos } from '../../src/renderer/helpers/externalMediaHistory.js'
import { getQuickBookmarkIconValue } from '../../src/renderer/helpers/quickBookmarkIcons.js'
import { setUpComposable } from '../helpers/mount-component.mjs'

/**
 * The data settings, which import playlist databases that `pickFiles` picks.
 * Imports stop after a profile switch, which most of these tests do not make.
 */
const setUpImports = ({ dispatch, ...stand }) => setUpComposable('src/renderer/composables/useDataTransfer.js', {
  stand: {
    detectImportFormat: () => null,
    isRecord,
    normalizeImportedPlaylistVideos,
    normalizeRemoveWatchedVideosThreshold,
    stampPlaylistPreferenceEdits,
    mergeSourceRead,
    getQuickBookmarkIconValue,
    getDataScope: () => null,
    dataScopeLoading: () => null,
    store: { getters: { getActiveDataScope: null }, dispatch },
    parseImportedLineDelimitedJson: data => [JSON.parse(data)],
    normalizeImportedPlaylistThumbnail: async () => {},
    deepCopy: structuredClone,
    ...stand,
  },
})

for (const [preference, existing] of [[undefined, true], [false, true], [true, false]]) {
  test(`playlist import retains preference ${preference} with an existing playlist ${existing}`, async () => {
    const quickBookmarkIcon = { type: 'emoji', value: '🎵' }
    const imported = { _id: 'custom', playlistName: 'My playlist', quickBookmarkIcon, videos: [{ videoId: 'new-a', title: 'A', lengthSeconds: 60, timeAdded: 1 }, { videoId: 'new-b', title: 'B', lengthSeconds: 60, timeAdded: 1 }], ...(preference === undefined ? {} : { addVideosToTop: preference }) }
    const current = { _id: 'custom', playlistName: 'My playlist', videos: [{ videoId: 'existing', title: 'Existing', lengthSeconds: 60, timeAdded: 1 }], addVideosToTop: true }
    const toasts = []
    const writes = []
    const { importPlaylists } = await setUpImports({
      allPlaylists: { value: existing ? [current] : [] },
      platformFiles: { pickFiles: async () => [{ name: 'playlist.db', text: async () => JSON.stringify(imported) }] },
      dispatch: (action, payload) => writes.push({ action, payload }),
      showToast: value => toasts.push(value),
      createImportWarnings: () => message => toasts.push({ message }),
    })
    await importPlaylists()
    assert.equal(writes.length, 1)
    const playlist = existing ? { ...current, ...writes[0].payload } : writes[0].payload[0]
    assert.equal(playlist.addVideosToTop, preference === undefined && existing ? true : preference)
    assert.deepEqual(playlist.quickBookmarkIcon, quickBookmarkIcon)
    assert.ok(toasts.every(toast => !toast.message.includes('Unknown data key')))
    const expected = !existing ? ['new-a', 'new-b'] : playlist.addVideosToTop ? ['new-a', 'new-b', 'existing'] : ['existing', 'new-a', 'new-b']
    assert.deepEqual(Array.from(playlist.videos, video => video.videoId), expected)
  })
}

for (const addVideosToTop of [false, true]) {
  test(`Takeout merges retain existing duplicates and insert only new entries with top insertion ${addVideosToTop}`, async () => {
    const current = {
      _id: 'custom',
      playlistName: 'My playlist',
      addVideosToTop,
      videos: [{ videoId: 'existing', timeAdded: 1, playlistItemId: 'first' }, { videoId: 'existing', timeAdded: 1, playlistItemId: 'duplicate' }],
    }
    let saved
    const { importExternalPlaylist } = await setUpImports({
      allPlaylists: { value: [current] },
      dispatch: async (action, payload) => { assert.equal(action, 'importPlaylist'); saved = payload },
    })
    await importExternalPlaylist({ playlistName: 'My playlist', videos: [{ videoId: 'existing', timeAdded: 1 }, { videoId: 'new-a', timeAdded: 2 }, { videoId: 'new-b', timeAdded: 3 }, { videoId: 'new-a', timeAdded: 2 }] })
    const expected = addVideosToTop ? ['new-a', 'new-b', 'existing', 'existing'] : ['existing', 'existing', 'new-a', 'new-b']
    assert.deepEqual(Array.from(saved.videos, video => video.videoId), expected)
    assert.deepEqual(Array.from(saved.videos.filter(video => video.videoId === 'existing'), video => video.playlistItemId), ['first', 'duplicate'])
    assert.deepEqual(current.videos.map(video => video.playlistItemId), ['first', 'duplicate'])
  })
}

test('playlist import applies each picked database file to the previous file\'s result', async () => {
  const playlists = { value: [{ _id: 'custom', playlistName: 'My playlist', videos: [] }] }
  const file = videoId => ({
    name: `${videoId}.db`,
    text: async () => JSON.stringify({ _id: 'custom', playlistName: 'My playlist', videos: [{ videoId, title: videoId, lengthSeconds: 60, timeAdded: 1 }] }),
  })
  const { importPlaylists } = await setUpImports({
    allPlaylists: playlists,
    platformFiles: { pickFiles: async () => [file('first'), file('second')] },
    // Saves finish after the dispatch returns, like the datastore round trip
    dispatch: async (action, payload) => {
      await new Promise(resolve => setImmediate(resolve))
      playlists.value = playlists.value.map(playlist => playlist._id === payload._id ? { ...playlist, ...payload } : playlist)
    },
    createImportWarnings: () => () => {},
  })
  await importPlaylists()
  assert.deepEqual(playlists.value[0].videos.map(video => video.videoId), ['first', 'second'])
})

test('playlist import reports a malformed database file and continues with the next one', async () => {
  const toasts = []
  const writes = []
  const { importPlaylists } = await setUpImports({
    allPlaylists: { value: [] },
    platformFiles: {
      pickFiles: async () => [
        { name: 'broken.db', text: async () => '[not json]' },
        { name: 'valid.db', text: async () => JSON.stringify({ playlistName: 'Valid', videos: [] }) },
      ]
    },
    dispatch: async (action, payload) => writes.push({ action, payload }),
    showToast: value => toasts.push(value.message),
    createImportWarnings: () => message => toasts.push(message),
    console: { error: () => {} },
  })
  await importPlaylists()
  assert.deepEqual(writes.map(({ payload }) => Array.from(payload, playlist => playlist.playlistName)), [['Valid']])
  assert.ok(toasts.includes('Settings.Data Settings.Unable to read file: broken.db'))
})

test('playlist import stops without writing when the profile changes while thumbnails decode', async () => {
  const toasts = []
  const writes = []
  let profileChanged = false
  const { importPlaylists } = await setUpImports({
    getDataScope: () => profileChanged ? 'other' : null,
    dispatch: async (action, payload) => writes.push({ action, payload }),
    allPlaylists: { value: [] },
    platformFiles: { pickFiles: async () => [{ name: 'playlist.db', text: async () => JSON.stringify({ playlistName: 'New', videos: [], customThumbnail: 'data:' }) }] },
    normalizeImportedPlaylistThumbnail: async () => { profileChanged = true },
    showToast: value => toasts.push(value.message),
    createImportWarnings: () => message => toasts.push(message),
    console: { error: () => {} },
  })
  await importPlaylists()
  assert.deepEqual(writes, [])
  assert.deepEqual(toasts, ['Settings.Data Settings.Unable to read file: The profile changed during the import'])
})
