import assert from 'node:assert/strict'
import test from 'node:test'
import { connectNativeCore, until } from '../helpers/native-core.mjs'
import { PLAYLIST, PLAYLIST_ID } from '../helpers/native-watch-page.mjs'

const { default: store } = await import('../../src/renderer/store/index.js')
const { playlistsApi, playlistSlices } = await import('../../src/nativeCore/api/playlists.js')
const { listSlices } = await import('../../src/nativeCore/lists.js')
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

test('the user\'s playlists stay uncovered when a block list matches them', async () => {
  const channel = { id: 'UCblockedchannel00000000', name: 'Hidden channel' }
  const bookmark = (id, title, uploader) => ({ savedAt: 1, playlist: { id, title, description: '', thumbnail_url: null, video_count: 1 }, uploader })
  store.commit('setPlaylistBookmarks', [
    bookmark('PLbytitle', 'Blocked list', { id: 'UCother', name: 'Other' }),
    bookmark('PLbychannel', 'Fine list', channel),
  ])
  store.commit('setForbiddenTitles', JSON.stringify(['blocked']))
  store.commit('setChannelsHidden', JSON.stringify([channel]))
  store.commit('setBlockedItemsMode', 'blur')

  const { list } = playlistSlices['playlists.overview'].open({ page: 'test/overview' }).read()
  const { items } = listSlices['list.items'].open({ list: list.id }).read()
  const shown = Object.fromEntries(items.map(({ title, blocked }) => [title, blocked === true]))
  assert.equal(shown['Blocked list'], false)
  assert.equal(shown['Fine list'], false)
})

test('a copy that finishes loading after a profile switch leaves the playlists of the other profile alone', async t => {
  let answer
  const { fetch } = globalThis
  t.after(() => { globalThis.fetch = fetch })
  globalThis.fetch = async (...args) => {
    await new Promise(resolve => { answer = resolve })
    return fetch(...args)
  }
  const page = 'test/add'
  const prompt = playlistSlices['playlists.add'].open({ page, remotePlaylistId: 'PLotherplaylist000000000', videoCount: 12 })
  await until(() => answer)
  assert.equal(prompt.read().loading, true)
  await core.call('playlists.add.toggle', { page, id: 'favorites' })
  assert.equal(await core.call('playlists.add.save', { page }), true)

  await store.dispatch('createProfile', { _id: 'separate', name: 'Separate', bgColor: '#000000', textColor: '#ffffff', separate: true, subscriptions: [] })
  await store.dispatch('updateActiveProfile', 'separate')
  await store.dispatch('loadDataScope')
  assert.deepEqual(videoIds('Favorites'), [])
  globalThis.fetch = fetch
  answer()
  await until(() => !prompt.read().loading)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(videoIds('Favorites'), [])
})
