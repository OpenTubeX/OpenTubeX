import assert from 'node:assert/strict'
import test from 'node:test'
import { connectNativeCore, until } from '../helpers/native-core.mjs'
import { PLAYLIST, PLAYLIST_ID } from '../helpers/native-watch-page.mjs'

const { default: store } = await import('../../src/renderer/store/index.js')
const { playlistsApi, playlistSlices } = await import('../../src/nativeCore/api/playlists.js')
const core = await connectNativeCore(playlistsApi)

const saved = name => store.getters.getAllPlaylists.find(playlist => playlist.playlistName === name)
const videoIds = name => saved(name).videos.map(video => video.videoId)

/** Opens the page of a playlist, and returns its name. */
function show(name) {
  const page = `test/${name}`
  playlistSlices['playlists.page'].open({ page, id: saved(name)._id, own: true }).read()
  return page
}

test('a copied playlist adds new videos of its source once the user turns that on, and removed ones stay removed', async () => {
  await store.dispatch('grabAllProfiles', 'All Channels')
  await store.dispatch('grabAllPlaylists')
  assert.equal((await core.call('playlists.createOptions', {})).copiesSource, false)
  assert.equal((await core.call('playlists.createOptions', { sourcePlaylistId: PLAYLIST_ID })).copiesSource, true)

  assert.equal(await core.call('playlists.create', { name: 'Copy', sourcePlaylistId: PLAYLIST_ID, addNewSourceVideos: false }), true)
  assert.equal(await core.call('playlists.create', { name: 'Followed', sourcePlaylistId: PLAYLIST_ID, addNewSourceVideos: true }), true)
  assert.equal(await core.call('playlists.create', { name: 'Own', addNewSourceVideos: true }), true)
  assert.equal(saved('Own').addNewSourceVideos, undefined, 'only copies have a source')

  // Opening the page checks the source.
  show('Followed')
  await until(() => videoIds('Followed').length === PLAYLIST.length)
  assert.deepEqual(videoIds('Followed'), PLAYLIST)

  const page = show('Copy')
  assert.equal((await core.call('playlist.editable', { page })).addNewSourceVideos, false)
  assert.equal((await core.call('playlist.editable', { page: show('Own') })).addNewSourceVideos, null)
  assert.deepEqual(videoIds('Copy'), [])
  assert.equal(await core.call('playlist.edit', { page, changed: { addNewSourceVideos: true } }), true)
  await until(() => videoIds('Copy').length === PLAYLIST.length)

  await until(() => saved('Copy').sourceRead)
  await store.dispatch('removeVideos', { _id: saved('Copy')._id, playlistItemIds: [saved('Copy').videos[0].playlistItemId], videoIds: [] })
  PLAYLIST.push('playlistv05')
  await core.call('playlist.edit', { page, changed: { description: 'Checks the source again' } })
  await until(() => videoIds('Copy').includes('playlistv05'))
  assert.deepEqual(videoIds('Copy'), PLAYLIST.slice(1))
})
