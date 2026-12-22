import { DEFAULT_CHANNEL_AVATAR, UNKNOWN_SYNC_UPLOADER_ID, uploaderToLocal, normalizeChannelAvatar, enrichSyncVideo, mergeIds as mergeSyncIds, videoToRemote as syncVideoToRemote } from '../../src/renderer/helpers/sync-history-merge.js'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { reactive } from 'vue'
import { babelParse } from 'vue/compiler-sfc'

import * as bookmarks from '../../src/renderer/helpers/playlist-bookmarks.js'
import { createEmptySyncDocument, EncryptedSyncAdapter } from '../../src/renderer/helpers/sync-server-privacy.js'
import { SyncServerDataLossError } from '../../src/renderer/helpers/sync-server-errors.js'
import { withLock } from '../../src/renderer/helpers/locks.js'

const source = await readFile(new URL('../../src/renderer/helpers/sync-server.js', import.meta.url), 'utf8')
const context = vm.createContext({ DEFAULT_CHANNEL_AVATAR, UNKNOWN_SYNC_UPLOADER_ID, uploaderToLocal, normalizeChannelAvatar, enrichSyncVideo, mergeSyncIds, syncVideoToRemote, ...bookmarks, SyncServerDataLossError })
vm.runInContext(source
  .replace(/^import[\s\S]*? from ['"][^'"]+['"]\n/gm, '')
  .replace(/^export \{[\s\S]*?\}\n/gm, '')
  .replace(/^export (?=(async )?(function|class|const))/gm, ''), context)

function createStore(playlistBookmarks = []) {
  const state = reactive({ settings: { playlistBookmarks } })
  const unpinned = []
  return {
    state,
    unpinned,
    getters: { get getPlaylistBookmarks() { return state.settings.playlistBookmarks } },
    dispatch: async (action, value) => {
      if (action === 'unpinRemovedPlaylistBookmarks') return unpinned.push(...value)
      assert.equal(action, 'updateActivePlaylistBookmarks')
      state.settings.playlistBookmarks = value(state.settings.playlistBookmarks)
      return true
    },
  }
}

test('syncs saved playlists from reactive state to another device with enhanced privacy', async () => {
  const saved = bookmarks.createPlaylistBookmark({
    id: 'saved-playlist',
    title: 'Saved playlist',
    description: 'Playlist description',
    thumbnailUrl: 'https://i.ytimg.com/vi/video/hqdefault.jpg',
    videoCount: 7,
    uploaderId: 'saved-channel',
    uploaderName: 'Saved channel',
    uploaderAvatar: 'https://yt3.googleusercontent.com/avatar',
    uploaderVerified: true,
    savedAt: 123,
  })
  const firstDevice = createStore([saved])
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())

  const firstSnapshot = await context.syncPlaylistBookmarks(adapter, firstDevice)
  assert.deepEqual(Array.from(firstSnapshot), [saved.playlist.id])
  assert.deepEqual(await adapter.getPlaylistBookmarks(), [{ playlist: saved.playlist, uploader: saved.uploader }])

  const secondDevice = createStore()
  const secondSnapshot = await context.syncPlaylistBookmarks(adapter, secondDevice)
  const imported = secondDevice.state.settings.playlistBookmarks[0]
  assert.deepEqual(imported.playlist, saved.playlist)
  assert.deepEqual(imported.uploader, saved.uploader)
  assert.ok(imported.savedAt > 0)

  // Local metadata changes must not mutate the downloaded sync document.
  firstDevice.state.settings.playlistBookmarks[0].playlist.title = 'Refreshed locally'
  assert.equal((await adapter.getPlaylistBookmarks())[0].playlist.title, 'Saved playlist')
  await context.syncPlaylistBookmarks(adapter, secondDevice, secondSnapshot)

  firstDevice.state.settings.playlistBookmarks = []
  await context.syncPlaylistBookmarks(adapter, firstDevice, firstSnapshot, { allowDataLoss: true })
  await context.syncPlaylistBookmarks(adapter, secondDevice, secondSnapshot, { allowDataLoss: true })
  assert.deepEqual(await adapter.getPlaylistBookmarks(), [])
  assert.equal(secondDevice.state.settings.playlistBookmarks.length, 0)
  // The removal also leaves the pins on the device that synced it
  assert.deepEqual(secondDevice.unpinned, [saved.playlist.id])
})

test('keeps playlist bookmarks saved while the sync waits for the server', async () => {
  const synced = bookmarks.createPlaylistBookmark({ id: 'synced-playlist', title: 'Synced', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 1 })
  const added = bookmarks.createPlaylistBookmark({ id: 'added-playlist', title: 'Added meanwhile', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 2 })
  const remote = bookmarks.createPlaylistBookmark({ id: 'remote-playlist', title: 'Remote', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 3 })
  const store = createStore([synced])
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  await adapter.createPlaylistBookmark(bookmarks.playlistBookmarkForSync(remote))
  const createPlaylistBookmark = adapter.createPlaylistBookmark.bind(adapter)
  adapter.createPlaylistBookmark = async bookmark => {
    // Saving a bookmark replaces the whole list, as `savePlaylistBookmark` does.
    store.state.settings.playlistBookmarks = [...store.state.settings.playlistBookmarks, added]
    return createPlaylistBookmark(bookmark)
  }

  await context.syncPlaylistBookmarks(adapter, store, [])
  assert.deepEqual(
    Array.from(store.state.settings.playlistBookmarks, bookmark => bookmark.playlist.id),
    ['synced-playlist', 'added-playlist', 'remote-playlist']
  )
})

test('a bookmark removed while the sync uploads it stays removed', async () => {
  const removed = bookmarks.createPlaylistBookmark({ id: 'removed-playlist', title: 'Removed meanwhile', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 1 })
  const remote = bookmarks.createPlaylistBookmark({ id: 'remote-playlist', title: 'Remote', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 2 })
  const store = createStore([removed])
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  await adapter.createPlaylistBookmark(bookmarks.playlistBookmarkForSync(remote))
  const createPlaylistBookmark = adapter.createPlaylistBookmark.bind(adapter)
  adapter.createPlaylistBookmark = async bookmark => {
    store.state.settings.playlistBookmarks = []
    return createPlaylistBookmark(bookmark)
  }

  let previousIds = []
  try {
    previousIds = await context.syncPlaylistBookmarks(adapter, store, previousIds)
  } catch {}
  adapter.createPlaylistBookmark = createPlaylistBookmark
  await context.syncPlaylistBookmarks(adapter, store, previousIds)
  assert.deepEqual(Array.from(store.state.settings.playlistBookmarks, bookmark => bookmark.playlist.id), ['remote-playlist'])
  assert.deepEqual((await adapter.getPlaylistBookmarks()).map(bookmark => bookmark.playlist.id), ['remote-playlist'])
})

const settingsSource = await readFile(new URL('../../src/renderer/store/modules/settings.js', import.meta.url), 'utf8')
const settingsProgram = babelParse(settingsSource, { sourceType: 'module' }).program.body
const bookmarkActions = settingsProgram
  .find(node => node.type === 'VariableDeclaration' && node.declarations[0].id.name === 'customActions')
  .declarations[0].init.properties
  .filter(node => /PlaylistBookmark/.test(node.key?.name))
const bookmarkHelpers = settingsProgram
  .filter(node => /PlaylistBookmark|LockedSetting/.test(node.type === 'VariableDeclaration' ? node.declarations[0].id.name : node.id?.name))

// The real settings actions, against a datastore whose first write waits for `releaseWrite`.
const PIN_ACTIONS = new Set(['updateUserPlaylistsPinnedIds', 'updatePinnedPlaylistIds'])

function createSettingsStore(playlistBookmarks, savedBookmarks = playlistBookmarks, DBProfileHandlers = undefined) {
  let saved = structuredClone(savedBookmarks)
  let releaseWrite
  const heldWrite = new Promise(resolve => { releaseWrite = resolve })
  let writes = 0
  const state = { settings: { playlistBookmarks } }
  const pinEdits = []
  const settingsContext = vm.createContext({
    navigator,
    withLock,
    console,
    DBProfileHandlers,
    DBSettingHandlers: {
      async findValue(_id) {
        assert.equal(_id, 'playlistBookmarks')
        return structuredClone(saved)
      },
      async upsert(_id, value) {
        if (writes++ === 0) await heldWrite
        saved = structuredClone(value)
      },
    },
  })
  const actions = vm.runInContext(`${bookmarkHelpers.map(node => settingsSource.slice(node.start, node.end)).join('\n')}
    ({ ${bookmarkActions.map(node => settingsSource.slice(node.start, node.end)).join(',\n')} })`, settingsContext)
  const store = {
    state,
    getters: { get getPlaylistBookmarks() { return state.settings.playlistBookmarks } },
    rootGetters: { getActiveDataScope: null },
    commit: (mutation, value) => {
      if (mutation === 'setProfilePlaylistBookmarks') return
      assert.equal(mutation, 'setPlaylistBookmarks')
      state.settings.playlistBookmarks = value
    },
    // Removing a bookmark also unpins it from the top of the Playlists page and from the navigation
    dispatch: (action, value) => PIN_ACTIONS.has(action) ? pinEdits.push({ action, edit: value }) > 0 : actions[action](store, value),
  }
  return { store, releaseWrite, saved: () => saved, pinEdits }
}

test('a bookmark saved while sync applies its merge survives', async () => {
  const synced = bookmarks.createPlaylistBookmark({ id: 'synced-playlist', title: 'Synced', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 1 })
  const added = bookmarks.createPlaylistBookmark({ id: 'added-playlist', title: 'Added meanwhile', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 2 })
  const remote = bookmarks.createPlaylistBookmark({ id: 'remote-playlist', title: 'Remote', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 3 })
  const { store, releaseWrite, saved } = createSettingsStore([synced])
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  await adapter.createPlaylistBookmark(bookmarks.playlistBookmarkForSync(synced))
  await adapter.createPlaylistBookmark(bookmarks.playlistBookmarkForSync(remote))

  // The save's datastore write is still in flight when sync applies its merge.
  const saving = store.dispatch('savePlaylistBookmark', added)
  const dispatch = store.dispatch
  store.dispatch = (action, value) => {
    setImmediate(releaseWrite)
    return dispatch(action, value)
  }
  await context.syncPlaylistBookmarks(adapter, store, ['synced-playlist'])
  await saving

  const ids = ['synced-playlist', 'added-playlist', 'remote-playlist']
  assert.deepEqual(Array.from(store.state.settings.playlistBookmarks, bookmark => bookmark.playlist.id), ids)
  assert.deepEqual(Array.from(saved(), bookmark => bookmark.playlist.id), ids)
})

test('a bookmark saved in another window survives a save here before its broadcast arrives', async () => {
  const otherWindow = bookmarks.createPlaylistBookmark({ id: 'other-window', title: 'Other window', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 1 })
  const added = bookmarks.createPlaylistBookmark({ id: 'added-playlist', title: 'Added here', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 2 })
  const { store, releaseWrite, saved } = createSettingsStore([], [otherWindow])
  releaseWrite()

  assert.equal(await store.dispatch('savePlaylistBookmark', added), true)
  const ids = ['other-window', 'added-playlist']
  assert.deepEqual(Array.from(store.state.settings.playlistBookmarks, bookmark => bookmark.playlist.id), ids)
  assert.deepEqual(Array.from(saved(), bookmark => bookmark.playlist.id), ids)
})

test('a separate profile saves and removes YouTube playlists in its own list, never in the shared one', async () => {
  const shared = [{ playlist: { id: 'PLshared' } }]
  let profile = { _id: 'kids', separate: true, playlistBookmarks: [{ playlist: { id: 'PLkids' } }] }
  // The read after this many more reads fails
  let readsUntilFailure = Infinity
  const { store, saved, pinEdits } = createSettingsStore(shared, shared, {
    async find() {
      if (readsUntilFailure-- === 0) throw new Error('unreadable')
      return [structuredClone(profile)]
    },
    // A slow write, so edits from two windows would overlap without the lock
    async updatePlaylistBookmarks(id, playlistBookmarks) {
      await new Promise(resolve => setTimeout(resolve, 5))
      profile = { ...profile, playlistBookmarks: structuredClone(playlistBookmarks) }
      return profile
    },
  })
  store.rootGetters = { getActiveDataScope: 'kids' }
  await Promise.all([
    store.dispatch('savePlaylistBookmark', { playlist: { id: 'PLfirst' } }),
    store.dispatch('savePlaylistBookmark', { playlist: { id: 'PLsecond' } }),
  ])
  await store.dispatch('removePlaylistBookmark', 'PLkids')
  assert.deepEqual(profile.playlistBookmarks.map(bookmark => bookmark.playlist.id), ['PLfirst', 'PLsecond'])
  assert.deepEqual(saved(), shared)
  assert.deepEqual(store.state.settings.playlistBookmarks, shared)
  // No profile saves it anymore, so it leaves the shared pins
  assert.deepEqual(pinEdits.map(({ action, edit }) => [action, edit(['PLkids', 'PLshared'])]), [
    ['updateUserPlaylistsPinnedIds', ['PLshared']],
    ['updatePinnedPlaylistIds', ['PLshared']],
  ])
  // The shared bookmarks still save this one, so its pin stays
  await store.dispatch('savePlaylistBookmark', { playlist: { id: 'PLshared' } })
  await store.dispatch('removePlaylistBookmark', 'PLshared')
  assert.equal(pinEdits.length, 2)
  // A removal whose other bookmarks can't be read still succeeds, and keeps the pin
  await store.dispatch('savePlaylistBookmark', { playlist: { id: 'PLunread' } })
  readsUntilFailure = 1
  assert.equal(await store.dispatch('removePlaylistBookmark', 'PLunread'), true)
  readsUntilFailure = Infinity
  assert.equal(pinEdits.length, 2)
  assert.deepEqual(profile.playlistBookmarks.map(bookmark => bookmark.playlist.id), ['PLfirst', 'PLsecond'])

  // Sync merges the profile's own list with its collection on the server.
  store.getters = { get getPlaylistBookmarks() { return profile.playlistBookmarks } }
  const local = bookmarks.createPlaylistBookmark({ id: 'PLlocal', title: 'Local', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 2 })
  await store.dispatch('savePlaylistBookmark', local)
  const remote = bookmarks.createPlaylistBookmark({ id: 'PLremote', title: 'Remote', uploaderId: 'channel', uploaderName: 'Channel', savedAt: 3 })
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  await adapter.createPlaylistBookmark(bookmarks.playlistBookmarkForSync(remote))
  await context.syncPlaylistBookmarks(adapter, store, [])
  assert.deepEqual(profile.playlistBookmarks.map(bookmark => bookmark.playlist.id), ['PLlocal', 'PLremote'])
  assert.deepEqual((await adapter.getPlaylistBookmarks()).map(bookmark => bookmark.playlist.id).sort(), ['PLlocal', 'PLremote'])
  assert.deepEqual(saved(), shared)
})
