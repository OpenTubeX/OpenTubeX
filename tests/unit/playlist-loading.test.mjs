import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { toRaw } from 'vue'
import * as videoCounts from '../../src/renderer/helpers/playlist-video-counts.js'
import * as playlistPreferences from '../../src/renderer/helpers/playlist-preferences-sync.js'
import { applyEntryOrder } from '../../src/orderedItems.js'
import { memoryDatastore } from '../helpers/memory-datastore.mjs'

const source = await readFile(new URL('../../src/renderer/store/modules/playlists.js', import.meta.url), 'utf8')
const handlers = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')

function playlist(_id, playlistName, protectedValue = false) {
  return {
    _id,
    playlistName,
    protected: protectedValue,
    createdAt: 1,
    lastUpdatedAt: 1,
    videos: [{ videoId: `${_id}-video`, playlistItemId: `${_id}-item`, timeAdded: 1, type: 'video' }],
  }
}

async function fixture(records, { settingsDelay = false, settingsError = null, scope, storage = new Map() } = {}) {
  const db = { playlists: memoryDatastore('playlists') }
  await db.playlists.insertAsync(records)
  const DBPlaylistHandlers = vm.runInNewContext(
    handlers.slice(handlers.indexOf('class Playlists {'), handlers.indexOf('class SearchHistory {')) + '\nPlaylists', { db, applyEntryOrder }
  )
  const errors = []
  // Observe detached writes too, so the test reports their errors as assertions.
  const pending = []
  for (const method of ['create', 'upsert', 'update', 'delete']) {
    const original = DBPlaylistHandlers[method].bind(DBPlaylistHandlers)
    DBPlaylistHandlers[method] = (...args) => {
      const result = original(...args).catch(error => { errors.push(error) })
      pending.push(result)
      return result
    }
  }
  const module = vm.runInNewContext(
    source.slice(source.indexOf('function generateRandomPlaylistId()')).replace('export default', 'globalThis.playlistsModule =') + '\nplaylistsModule',
    {
      DBPlaylistHandlers,
      ...videoCounts,
      ...playlistPreferences,
      toRaw,
      deepCopy: value => structuredClone(value),
      processToBeAddedPlaylistVideo: () => {},
      console: { error: error => errors.push(error) },
      getDataScope: () => scope?.current ?? null,
      localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
      withDataScope: (requested, operation) => {
        const previous = scope?.current ?? null
        if (scope) scope.current = requested
        try { return operation() } finally { if (scope) scope.current = previous }
      },
    }
  )
  const context = {
    state: module.state,
    rootState: { settings: { quickBookmarkTargetPlaylistId: records[0]?._id ?? '' } },
    rootGetters: {
      getActiveDataScope: null,
      get getQuickBookmarkTargetPlaylistId() { return context.rootState.settings.quickBookmarkTargetPlaylistId },
    },
    getters: {
      get getActiveQuickBookmarkTargetPlaylistId() {
        return module.getters.getActiveQuickBookmarkTargetPlaylistId(module.state, context.getters, context.rootState, context.rootGetters)
      },
    },
    commit: (name, value) => module.mutations[name](module.state, value),
    dispatch: async (name, value) => {
      if (name !== 'updateQuickBookmarkTargetPlaylistId') return module.actions[name]?.(context, value)
      // Like the generated settings updater, commit only after persisting.
      if (settingsDelay) await new Promise(resolve => setTimeout(resolve, 5))
      if (settingsError) throw settingsError
      context.rootState.settings.quickBookmarkTargetPlaylistId = value
    },
  }
  return {
    db,
    module,
    errors,
    context,
    handlers: DBPlaylistHandlers,
    rootState: context.rootState,
    dispatch: context.dispatch,
    async load() {
      await module.actions.grabAllPlaylists(context)
      for (let i = 0; i < pending.length; i++) await pending[i]
    },
  }
}

test('first launch keeps the first default playlist as the quick bookmark target despite slow settings writes', async () => {
  const { module, rootState, errors, load } = await fixture([], { settingsDelay: true })
  await load()
  assert.equal(module.state.playlists.map(item => item._id).join(), 'favorites,watchLater')
  // Let any settings write still in flight land before checking the final target.
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(rootState.settings.quickBookmarkTargetPlaylistId, 'favorites')
  assert.deepEqual(errors, [])
})

test('a failed quick bookmark update still adds the saved playlist', async () => {
  const failure = new Error('Settings write failed')
  const { module, errors, dispatch, load } = await fixture([playlist('favorites', 'Favorites')], { settingsError: failure })
  await load()
  module.state.playlists = []
  const result = await dispatch('addPlaylist', { _id: 'new-empty', playlistName: 'New empty', videos: [] })
  assert.equal(result, true)
  assert.equal(module.state.playlists.some(item => item._id === 'new-empty'), true)
  assert.equal(errors.length, 1)
  assert.equal(errors[0], failure)
})

test('adding a playlist reports a failed database write without updating the store', async () => {
  const { db, module, errors, handlers, dispatch, load } = await fixture([playlist('favorites', 'Favorites')])
  await load()
  const failure = new Error('Playlist write failed')
  handlers.create = async () => { throw failure }
  const result = await dispatch('addPlaylist', { _id: 'new-empty', playlistName: 'New empty', videos: [] })
  assert.equal(result, false)
  assert.equal(module.state.playlists.some(item => item._id === 'new-empty'), false)
  assert.equal(await db.playlists.findOneAsync({ _id: 'new-empty' }), null)
  assert.deepEqual(errors, [failure])
})

for (const existingDefault of [false, true]) {
  test(`loading preserves a custom Watch Later playlist, default present: ${existingDefault}`, async () => {
    const records = [playlist('custom', 'Watch Later'), playlist('other', 'Other')]
    if (existingDefault) records.push(playlist('watchLater', 'Renamed Watch Later'))
    const { db, module, errors, load } = await fixture(records)
    for (let restart = 0; restart < 2; restart++) {
      await load()
      const saved = await db.playlists.findAsync({})
      assert.deepEqual(saved.sort((a, b) => a._id.localeCompare(b._id)), records.toSorted((a, b) => a._id.localeCompare(b._id)))
      assert.deepEqual(Array.from(module.state.playlists, p => p._id).sort(), records.map(p => p._id).sort())
      assert.equal(module.state.playlistsReady, true)
      assert.equal(errors.length, 0)
    }
  })
}

test('loading still unlocks the renamed built-in Watch Later playlist', async () => {
  const { db, load } = await fixture([playlist('watchLater', 'Renamed', true)])
  await load()
  assert.equal((await db.playlists.findOneAsync({ _id: 'watchLater' })).protected, false)
})

test('a failed protection repair does not hide loaded playlists', async () => {
  const records = [playlist('watchLater', 'Watch Later', true), playlist('custom', 'My playlist')]
  const { module, errors, handlers, load } = await fixture(records)
  const failure = new Error('Storage temporarily unavailable')
  handlers.update = async () => { throw failure }

  await load()

  assert.equal(module.state.playlistsReady, true)
  assert.deepEqual(Array.from(module.state.playlists, p => p._id).sort(), ['custom', 'watchLater'])
  assert.deepEqual(errors, [failure])
})

test('bulk playlist deletion removes every requested editable record and preserves other records exactly', async () => {
  const first = playlist('first', 'First')
  const second = playlist('second', 'Second')
  const protectedPlaylist = { ...playlist('protected', 'Protected', true), unknown: { future: new Date(12) } }
  const retained = { ...playlist('retained', 'Retained'), unknown: [false, new Date(34)] }
  const { db, handlers } = await fixture([first, second, protectedPlaylist, retained])
  assert.equal(await handlers.deleteMultiple(['first', 'second', 'protected', 'missing']), 2)
  assert.deepEqual(await db.playlists.findAsync({}).sort({ _id: 1 }), [protectedPlaylist, retained])
  assert.equal(await handlers.deleteMultiple(['first', 'second']), 0)
  assert.deepEqual(await db.playlists.findAsync({}).sort({ _id: 1 }), [protectedPlaylist, retained])
})

test('metadata and last-played updates never recreate a playlist deleted in another window', async () => {
  const { db, dispatch, module, load } = await fixture([playlist('custom', 'Custom')])
  await load()
  await db.playlists.removeAsync({ _id: 'custom' })

  assert.equal(await dispatch('updatePlaylist', { _id: 'custom', playlistName: 'Renamed' }), false)
  await dispatch('updatePlaylistLastPlayedAt', { _id: 'custom' })

  assert.equal(await db.playlists.findOneAsync({ _id: 'custom' }), null)
  assert.equal(module.state.playlists.find(item => item._id === 'custom').playlistName, 'Custom')
})

test('only preference edits record the edit time that sync merges them by', async () => {
  const { db, dispatch, module, load } = await fixture([{ ...playlist('custom', 'Custom'), preferencesUpdatedAt: Date.now() + 60_000 }])
  await load()
  const saved = async () => (await db.playlists.findOneAsync({ _id: 'custom' })).preferencesUpdatedAt
  const initial = await saved()

  await dispatch('updatePlaylist', { _id: 'custom', playlistName: 'Renamed', shuffleByDefault: false })
  assert.equal(await saved(), initial)
  await dispatch('updatePlaylist', { _id: 'custom', shuffleByDefault: true })
  // Later than the last synced edit, even when that came from a clock ahead of this one.
  assert.equal(await saved(), initial + 1)
  assert.equal(module.state.playlists.find(item => item._id === 'custom').preferencesUpdatedAt, initial + 1)
})

test('loading repairs a playlist stored without videos', async () => {
  const { db, errors, module, load } = await fixture([playlist('custom', 'Custom'), { _id: 'partial', lastPlayedAt: 5 }])
  await load()
  assert.deepEqual(errors, [])
  assert.deepEqual(Array.from(module.state.playlists.find(item => item._id === 'partial').videos), [])
  assert.deepEqual(Array.from((await db.playlists.findOneAsync({ _id: 'partial' })).videos), [])
})

test('reordering keeps entries another window added or removed meanwhile', async () => {
  const video = id => ({ videoId: id, playlistItemId: `item-${id}`, timeAdded: 1, type: 'video' })
  const { db, handlers } = await fixture([{ ...playlist('custom', 'Custom'), videos: ['a', 'b', 'c', 'd'].map(video) }])
  // The drag started from a, b, c, d. Meanwhile b was removed and e added.
  await db.playlists.updateAsync({ _id: 'custom' }, { $pull: { videos: { playlistItemId: 'item-b' } } })
  await db.playlists.updateAsync({ _id: 'custom' }, { $push: { videos: video('e') } })

  const saved = await handlers.reorderVideos('custom', 5, ['item-c', 'item-a', 'item-b', 'item-d'])
  const expected = ['c', 'a', 'd', 'e']
  assert.deepEqual(Array.from(saved, item => item.videoId), expected)
  const stored = await db.playlists.findOneAsync({ _id: 'custom' })
  assert.deepEqual(Array.from(stored.videos, item => item.videoId), expected)
  assert.equal(stored.lastUpdatedAt, 5)

  await db.playlists.removeAsync({ _id: 'custom' })
  assert.equal(await handlers.reorderVideos('custom', 6, ['item-a']), null)
  assert.equal(await db.playlists.findOneAsync({ _id: 'custom' }), null)
})

test('switching to another profile while its playlists load keeps the other profile’s playlists untouched', async () => {
  const scope = { current: 'first', writes: [] }
  const { module, handlers, load } = await fixture([{ _id: 'mine', playlistName: 'Mine', videos: [] }], { scope })
  const { find, update } = handlers
  let release
  handlers.find = (...args) => new Promise(resolve => { release = () => resolve(find.call(handlers, ...args)) })
  handlers.update = playlist => {
    scope.writes.push([scope.current, playlist._id])
    return update.call(handlers, playlist)
  }
  module.state.playlists = [{ _id: 'other', playlistName: 'Other', videos: [] }]
  const loading = load()
  await new Promise(resolve => setImmediate(resolve))
  scope.current = 'second'
  release()
  await loading
  // The stored playlist needs repairs, which must neither reach the second
  // profile's data nor replace its playlists.
  assert.deepEqual(scope.writes, [])
  assert.deepEqual(module.state.playlists.map(playlist => playlist._id), ['other'])
})

test('a playlist created while a profile switch waits sets the quick bookmark target of its own profile', async () => {
  const scope = { current: null }
  const storage = new Map()
  const { module, rootState, context, load } = await fixture([{ _id: 'shared', playlistName: 'Shared', videos: [] }], { scope, storage })
  await load()
  rootState.settings.quickBookmarkTargetPlaylistId = 'deleted'
  // The separate profile is selected, but the switch waits for this write first.
  context.rootGetters.getActiveDataScope = 'separate'

  assert.equal(await module.actions.addPlaylist(context, { _id: 'created', playlistName: 'Created', videos: [] }), true)
  assert.equal(rootState.settings.quickBookmarkTargetPlaylistId, 'created')
  assert.deepEqual([...storage.values()], [])
})

test('removing a copy of a video keeps the history entry of the copy that stays', async () => {
  const copies = ['a', 'b', 'c'].map(playlistItemId => ({ videoId: 'copied', playlistItemId, timeAdded: 1, type: 'video' }))
  const { context, db, dispatch, load } = await fixture([{ ...playlist('custom', 'Custom'), videos: copies }])
  await load()
  const forgotten = []
  // Startup defers the history, which has to load before it tells the played copy
  context.rootGetters.getHistoryCacheById = {}
  context.dispatch = async (name, payload) => {
    if (name === 'ensureHistoryLoaded') {
      context.rootGetters.getHistoryCacheById = { copied: { lastViewedPlaylistItemId: 'b' } }
      return true
    }
    assert.equal(name, 'unsetLastViewedPlaylistForVideos')
    forgotten.push(...payload.videoIds)
    return true
  }

  await dispatch('removeVideo', { _id: 'custom', videoId: 'copied', playlistItemId: 'a' })
  assert.deepEqual(forgotten, [])
  await dispatch('removeVideos', { _id: 'custom', playlistItemIds: ['b'] })
  assert.deepEqual(forgotten, ['copied'], 'the copy that was played is gone')
  assert.deepEqual((await db.playlists.findOneAsync({ _id: 'custom' })).videos.map(video => video.playlistItemId), ['c'])
})
