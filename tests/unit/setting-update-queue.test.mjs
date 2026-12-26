import assert from 'node:assert/strict'
import test from 'node:test'

import { createOptimisticSettingUpdater, createSavedSettingEditor, createSettingUpdateQueue, createSettingWriteTracker } from '../../src/renderer/helpers/settingUpdateQueue.js'
import { loadModule } from '../helpers/load-module.mjs'
import { loadSyncServer } from '../helpers/sync-server.mjs'

// The sync options that merge the settings collection
const SYNC_OPTIONS = { syncServerSyncSettings: true, syncServerSyncSubscriptions: true, syncServerSyncPlaylists: true }

const loadSettings = stand => loadModule('src/renderer/store/modules/settings.js', stand)

test('optimistic list edits compose before persistence and survive delayed earlier writes', async () => {
  const update = createOptimisticSettingUpdater()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  let value = ['first', 'second', 'third']
  let persisted = value
  const options = {
    read: () => value,
    commit: next => { value = next },
    persist: async next => {
      if (next.includes('second')) {
        started.resolve()
        await release.promise
      }
      persisted = next
    },
  }
  const first = update('items', value.filter(id => id !== 'first'), options)
  await started.promise
  const second = update('items', value.filter(id => id !== 'second'), options)
  assert.deepEqual(value, ['third'])
  release.resolve()
  await Promise.all([first, second])
  assert.deepEqual(value, ['third'])
  assert.deepEqual(persisted, ['third'])
})

test('a failed latest list edit restores the last successful write, not an obsolete optimistic value', async () => {
  const update = createOptimisticSettingUpdater()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  let value = ['first', 'second', 'third']
  const options = {
    read: () => value,
    commit: next => { value = next },
    persist: async next => {
      if (next.length === 2) {
        started.resolve()
        await release.promise
      } else {
        throw new Error('Disk write failed')
      }
    },
  }
  const first = update('items', ['second', 'third'], options)
  await started.promise
  const second = update('items', ['third'], options)
  const failure = assert.rejects(second, /Disk write failed/)
  release.resolve()
  await Promise.all([first, failure])
  assert.deepEqual(value, ['second', 'third'])
})

test('a failed optimistic write cannot roll back a newer synchronized value', async () => {
  const update = createOptimisticSettingUpdater()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  let value = ['original']
  const pending = update('items', ['local'], {
    read: () => value,
    commit: next => { value = next },
    persist: async () => {
      started.resolve()
      await release.promise
      throw new Error('Disk write failed')
    },
  })
  const failure = assert.rejects(pending, /Disk write failed/)
  await started.promise
  value = ['synchronized']
  release.resolve()
  await failure
  assert.deepEqual(value, ['synchronized'])
})

test('edits after synchronization use the synchronized rollback baseline', async () => {
  const update = createOptimisticSettingUpdater()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  let value = ['original']
  const options = {
    read: () => value,
    commit: next => { value = next },
    persist: async () => {
      started.resolve()
      await release.promise
      throw new Error('Disk write failed')
    },
  }
  const first = assert.rejects(update('items', ['first'], options), /Disk write failed/)
  await started.promise
  value = ['synchronized']
  const second = assert.rejects(update('items', ['second'], options), /Disk write failed/)
  release.resolve()
  await Promise.all([first, second])
  assert.deepEqual(value, ['synchronized'])
})

test('keeps an in-flight setting write from applying after a newer update', async () => {
  const runUpdate = createSettingUpdateQueue()
  const firstStarted = Promise.withResolvers()
  const releaseFirst = Promise.withResolvers()
  const appliedValues = []

  const first = runUpdate('scrollbarThumbWidth', async isLatest => {
    firstStarted.resolve()
    await releaseFirst.promise
    if (isLatest()) appliedValues.push(7)
  })
  await firstStarted.promise

  const second = runUpdate('scrollbarThumbWidth', async isLatest => {
    if (isLatest()) appliedValues.push(8)
  })
  const third = runUpdate('scrollbarThumbWidth', async isLatest => {
    if (isLatest()) appliedValues.push(9)
  })

  releaseFirst.resolve()
  await Promise.all([first, second, third])

  assert.deepEqual(appliedValues, [9])
})

test('continues with the latest setting write after an earlier write fails', async () => {
  const runUpdate = createSettingUpdateQueue()
  const firstStarted = Promise.withResolvers()
  const releaseFirst = Promise.withResolvers()
  const appliedValues = []

  const first = runUpdate('scrollbarThumbWidth', async () => {
    firstStarted.resolve()
    await releaseFirst.promise
    throw new Error('write failed')
  })
  await firstStarted.promise

  const second = runUpdate('scrollbarThumbWidth', async isLatest => {
    if (isLatest()) appliedValues.push(8)
  })

  releaseFirst.resolve()
  await assert.rejects(first, /write failed/)
  await second

  assert.deepEqual(appliedValues, [8])
})

test('generated setting updaters report whether the write was saved and save every value they timestamp', async () => {
  let failWrites = false
  let editTimeSaved = Promise.resolve()
  const writes = []
  const { default: { actions } } = await loadSettings({
    saveSettingEdit: async (commit, id, save) => {
      await editTimeSaved
      return save()
    },
    DBSettingHandlers: {
      upsert: async (id, value) => {
        if (failWrites) throw new Error('disk full')
        writes.push(value)
      },
    },
    console: { error () {} },
  })
  const context = { commit () {}, dispatch () {}, state: {} }

  assert.equal(await actions.updateListType(context, 'list'), true)
  assert.equal(await actions.updateMaxVideoPlaybackRate(context, 4), true)
  failWrites = true
  assert.equal(await actions.updateListType(context, 'grid'), false)
  assert.equal(await actions.updateMaxVideoPlaybackRate(context, 5), false)

  // A newer update replaces the older one while the older one saves its edit
  // time. Otherwise the unchanged value would keep the newer edit time.
  failWrites = false
  for (const [update, values] of [[actions.updateListType, ['list', 'grid']], [actions.updateMaxVideoPlaybackRate, [6, 7]]]) {
    const release = Promise.withResolvers()
    editTimeSaved = release.promise
    writes.length = 0
    const older = update(context, values[0])
    await new Promise(resolve => setImmediate(resolve))
    const newer = update(context, values[1])
    release.resolve()
    await Promise.all([older, newer])
    assert.deepEqual(writes, values)
  }
})

test('a setting shows the saved value after its newest change failed to save', async () => {
  const saved = new Map()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const { default: { actions, mutations }, state } = await loadSettings({
    saveSettingEdit: (commit, id, save) => save(),
    DBSettingHandlers: {
      findValue: async id => saved.get(id),
      upsert: async (id, value) => {
        started.resolve()
        await release.promise
        if (value === 'compact') throw new Error('disk full')
        saved.set(id, value)
      },
    },
    console: { error () {} },
  })
  const context = { commit: (mutation, value) => mutations[mutation](state, value), dispatch () {}, state }
  state.listType = 'grid'
  const older = actions.updateListType(context, 'list')
  await started.promise
  const newer = actions.updateListType(context, 'compact')
  release.resolve()

  assert.deepEqual(await Promise.all([older, newer]), [true, false])
  assert.equal(state.listType, 'list')
})

test('a setting saved by another window during this window\'s write shows the last saved value', async () => {
  const saved = new Map([['listType', 'grid']])
  const editTimes = new Map()
  let valueSavedWithoutEditTime = false
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const { default: { actions, mutations }, settingWrites, state } = await loadSettings({
    saveSettingEdit: (commit, id, save) => {
      editTimes.set(id, Date.now())
      return save()
    },
    DBSettingHandlers: {
      findValue: async id => saved.get(id),
      upsert: async (id, value) => {
        valueSavedWithoutEditTime ||= !editTimes.has(id)
        saved.set(id, value)
        started.resolve()
        await release.promise
      },
    },
  })
  const commit = (mutation, value) => mutations[mutation](state, value)
  const update = actions.updateListType({ commit, dispatch () {}, state }, 'list')
  await started.promise

  // Another window saves its edit after this one, and its broadcast arrives before this write finishes.
  saved.set('listType', 'compact')
  settingWrites.savedElsewhere('listType', value => { state.listType = value })
  state.listType = 'compact'
  release.resolve()

  assert.equal(await update, true)
  assert.equal(state.listType, 'compact')
  // Another window must not receive the new value with the previous edit time.
  assert.equal(valueSavedWithoutEditTime, false)
})

test('the last locale change wins when an earlier locale finishes loading later', async () => {
  const loads = new Map()
  const i18n = { global: { locale: { value: 'en-US' } } }
  const remembered = []
  const nativeLocales = []
  const { sideEffectHandlers: handlers } = await loadSettings({
    i18n,
    rememberStartupLocale: locale => remembered.push(locale),
    setNativeAppLocale: async locale => { nativeLocales.push(locale) },
    loadLocale: locale => {
      if (locale === 'en-US') return Promise.resolve()
      const load = Promise.withResolvers()
      loads.set(locale, load)
      return load.promise
    },
  })
  const dispatch = async () => {}
  const tick = () => new Promise(resolve => setImmediate(resolve))

  // Another window's change applies, then this window's own write shows its value.
  const first = handlers.currentLocale({ dispatch }, 'de-DE')
  await tick()
  const second = handlers.currentLocale({ dispatch }, 'fr-FR')
  await tick()
  loads.get('fr-FR')?.resolve()
  await tick()
  loads.get('de-DE').resolve()
  await tick()
  loads.get('fr-FR')?.resolve()
  await Promise.all([first, second])

  assert.equal(i18n.global.locale.value, 'fr-FR')
  // The next launch preloads the locale that won, and native strings use it.
  assert.deepEqual(remembered, ['fr-FR'])
  assert.deepEqual(nativeLocales, ['fr-FR'])
})

test('an ordered setting saved by another window before this window\'s write shows this window\'s value', async () => {
  const saved = new Map([['navigationItems', ['first']]])
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const { settingWrites, updateOrderedSetting } = await loadSettings({
    saveSettingEdit: (commit, id, save) => save(),
    DBSettingHandlers: {
      findValue: async id => saved.get(id),
      upsert: async (id, value) => {
        started.resolve()
        await release.promise
        saved.set(id, value)
      },
    },
  })
  const settings = { navigationItems: ['first'] }
  const commit = (mutation, value) => { settings[mutation.charAt(3).toLowerCase() + mutation.slice(4)] = value }
  const update = updateOrderedSetting(commit, settings, 'navigationItems', ['first', 'local'])
  await started.promise

  // Another window saved its edit first, but its broadcast arrives after this window showed its own.
  saved.set('navigationItems', ['first', 'other'])
  settingWrites.savedElsewhere('navigationItems', value => { settings.navigationItems = value })
  settings.navigationItems = ['first', 'other']
  release.resolve()

  assert.equal(await update, true)
  assert.deepEqual(settings.navigationItems, ['first', 'local'])
})

test('list edits keep the entries other windows saved meanwhile', async () => {
  const saved = new Map([['followedRssFeeds', ['first', 'other']]])
  let lock = Promise.resolve()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const { updateSharedSetting } = await loadSettings({
    saveSettingEdit: (commit, id, save) => save(),
    withLock: (name, run) => (lock = lock.catch(() => {}).then(run)),
    DBSettingHandlers: {
      findValue: async id => saved.get(id),
      upsert: async (id, value) => {
        if (value.includes('removed')) {
          started.resolve()
          await release.promise
        }
        saved.set(id, value)
      },
    },
  })
  // This window hasn't received the other window's save yet.
  const settings = { followedRssFeeds: ['first'] }
  const commit = (mutation, value) => { settings[mutation.charAt(3).toLowerCase() + mutation.slice(4)] = value }
  const add = id => updateSharedSetting(commit, settings, 'followedRssFeeds', ids => [...ids, id])
  const first = add('removed')
  await started.promise
  // A quick removal builds on the edit before it, which is still saving.
  const second = updateSharedSetting(commit, settings, 'followedRssFeeds', ids => ids.filter(id => id !== 'removed'))
  const third = add('local')
  assert.deepEqual(settings.followedRssFeeds, ['first', 'local'])
  release.resolve()

  assert.deepEqual(await Promise.all([first, second, third]), [true, true, true])
  assert.deepEqual(saved.get('followedRssFeeds'), ['first', 'other', 'local'])
  assert.deepEqual(settings.followedRssFeeds, ['first', 'other', 'local'])
})

test('a failed list edit shows the saved list without dropping the edits after it', async () => {
  const edit = createSavedSettingEditor()
  let lock = Promise.resolve()
  let saved = ['first']
  let value = saved
  let unavailable = false
  const options = {
    read: () => value,
    commit: next => { value = next },
    readSaved: async () => {
      if (unavailable) throw new Error('Disk read failed')
      return saved
    },
    write: async next => {
      if (next.includes('failed')) throw new Error('Disk write failed')
      saved = next
    },
    lock: run => (lock = lock.catch(() => {}).then(run)),
  }
  const failed = assert.rejects(edit('items', ids => [...ids, 'failed'], options), /Disk write failed/)
  const next = edit('items', ids => [...ids, 'next'], options)
  assert.deepEqual(value, ['first', 'failed', 'next'])
  await Promise.all([failed, next])
  assert.deepEqual(value, ['first', 'next'])

  await assert.rejects(edit('items', ids => [...ids, 'failed'], options), /Disk write failed/)
  assert.deepEqual(value, ['first', 'next'])

  unavailable = true
  await assert.rejects(edit('items', ids => [...ids, 'unread'], options), /Disk read failed/)
  assert.deepEqual(value, ['first', 'next'])

  // Overlapping edits fall back to the last confirmed list, not to each other's unsaved one.
  await Promise.all([
    assert.rejects(edit('items', ids => [...ids, 'unread'], options), /Disk read failed/),
    assert.rejects(edit('items', ids => [...ids, 'later'], options), /Disk read failed/),
  ])
  assert.deepEqual(value, ['first', 'next'])
})

test('an edit that leaves the saved value unchanged writes nothing', async () => {
  const edit = createSavedSettingEditor()
  const saved = '{"other":1}'
  let value = saved
  let writes = 0
  await edit('values', current => current, {
    read: () => value,
    commit: next => { value = next },
    readSaved: async () => saved,
    write: async () => { writes++ },
    lock: run => run(),
  })
  assert.equal(writes, 0)
  assert.equal(value, saved)
})

test('edit times stay with their values when windows edit settings at once or a save fails', async () => {
  const saved = new Map()
  const locks = new Map()
  let failEditTimes = false
  const createWindow = async () => {
    const settings = { syncServerSettingUpdatedAt: {} }
    const { saveSettingEdit } = await loadSettings({
      // Every window shares the database and its locks.
      withLock: (name, callback) => {
        const run = (locks.get(name) ?? Promise.resolve()).then(() => callback())
        locks.set(name, run.catch(() => {}))
        return run
      },
      DBSettingHandlers: {
        findValue: async id => structuredClone(saved.get(id)),
        upsert: async (id, value) => {
          await new Promise(resolve => setImmediate(resolve))
          if (failEditTimes) throw new Error('disk full')
          saved.set(id, structuredClone(value))
        },
      },
      console: { error () {} },
    })
    return {
      settings,
      save: (id, save, editedAt, parts) => saveSettingEdit((mutation, value) => { settings.syncServerSettingUpdatedAt = value }, id, save, editedAt, parts),
    }
  }
  const first = await createWindow()
  const second = await createWindow()

  await Promise.all([first.save('baseTheme', async () => {}, 1), second.save('listType', async () => {}, 2)])

  assert.deepEqual(saved.get('syncServerSettingUpdatedAt'), { baseTheme: 1, listType: 2 })
  assert.deepEqual(second.settings.syncServerSettingUpdatedAt, { baseTheme: 1, listType: 2 })

  // Sync must not count the unchanged value as a newer edit, even when both windows fail to save it.
  const fail = async () => { throw new Error('disk full') }
  await Promise.all([first.save('baseTheme', fail, 3), second.save('baseTheme', fail, 4)]
    .map(edit => assert.rejects(edit, /disk full/)))
  assert.deepEqual(saved.get('syncServerSettingUpdatedAt'), { baseTheme: 1, listType: 2 })
  assert.deepEqual(first.settings.syncServerSettingUpdatedAt, { baseTheme: 1, listType: 2 })

  // A profile's own settings save when each setting was edited with them.
  const car = 'profileSettings-636172'
  await first.save(car, async () => {}, 6, [`${car}/hideComments`])
  await assert.rejects(second.save(car, fail, 7, [`${car}/hideComments`, `${car}/hideLiveChat`]), /disk full/)
  assert.deepEqual(saved.get('syncServerSettingUpdatedAt'), { baseTheme: 1, listType: 2, [car]: 6, [`${car}/hideComments`]: 6 })

  // Sync must not pair the new value with the previous edit time.
  failEditTimes = true
  let valueSaved = false
  await assert.rejects(first.save('baseTheme', async () => { valueSaved = true }, 5))
  assert.equal(valueSaved, false)
})

/**
 * Loads `syncSettings` for the given synced settings.
 * @param {string[]} keys
 * @param {Record<string, unknown>} [defaults]
 * @param {ReturnType<typeof createSettingWriteTracker>} [settingWrites]
 */
async function loadSyncSettings(keys, defaults = {}, settingWrites = createSettingWriteTracker(async () => undefined)) {
  return (await loadSyncServer({
    DEFAULT_SETTINGS: defaults,
    getSyncableSettingKeys: () => keys,
    settingWritesSettled: () => settingWrites.settled(),
  })).syncSettings
}

test('settings sync waits for an optimistic edit to save its edit time', async () => {
  // A setting that syncs as one value, which the later edit time decides
  const key = 'userPlaylistsSortBy'
  const settingWrites = createSettingWriteTracker(async () => undefined)
  const syncSettings = await loadSyncSettings([key], {}, settingWrites)

  const now = Date.now()
  const previous = { [key]: { key, value: 'first', updatedAt: now - 2000 } }
  const settings = { [key]: 'first', syncServerSettingUpdatedAt: { [key]: now - 2000 }, syncServerSettingsExcluded: [], ...SYNC_OPTIONS }
  const dispatched = []
  const store = {
    state: { settings, profiles: { profileList: [{ subscriptions: [] }] }, utils: { customThemes: [] } },
    dispatch: async (action, value) => { dispatched.push([action, value]) },
  }
  // Another device edited the list after the last sync but before this window's edit.
  const client = {
    entries: [{ key, value: 'remote', updatedAt: now - 1000 }],
    async getSettings() { return this.entries },
    async putSettings(value) { this.entries = value },
  }
  const release = Promise.withResolvers()
  const update = createOptimisticSettingUpdater()
  const edit = settingWrites.track(key, () => update(key, 'local', {
    read: () => settings[key],
    commit: value => { settings[key] = value },
    persist: async () => {
      await release.promise
      settings.syncServerSettingUpdatedAt = { [key]: Date.now() }
    },
  }))

  const syncing = syncSettings(client, store, previous)
  setImmediate(release.resolve)
  await Promise.all([edit, syncing])

  assert.deepEqual(dispatched, [])
  assert.deepEqual(client.entries.find(entry => entry.key === key).value, 'local')
})

test('an untouched default stays off the server, so another device\'s edit before its first sync survives', async () => {
  const key = 'playlistGroups'
  const syncSettings = await loadSyncSettings([key], { [key]: [] })
  const client = {
    entries: [],
    async getSettings() { return this.entries },
    async putSettings(value) { this.entries = value },
  }
  const device = (value, editedAt) => {
    const dispatched = []
    const settings = { [key]: value, syncServerSettingUpdatedAt: editedAt === undefined ? {} : { [key]: editedAt }, syncServerSettingsExcluded: [], ...SYNC_OPTIONS }
    return {
      dispatched,
      store: {
        state: { settings, profiles: { profileList: [{ subscriptions: [] }] }, utils: { customThemes: [] }, playlists: { playlists: [] } },
        dispatch: async (action, update) => {
          settings[key] = typeof update === 'function' ? update(settings[key]) : update
          dispatched.push([action, settings[key]])
        },
      },
    }
  }

  // A device that never edited the setting syncs first.
  const untouched = device([], undefined)
  const untouchedSnapshot = await syncSettings(client, untouched.store, {})
  assert.equal(client.entries.some(entry => entry.key === key), false)

  // A device that created a group before it first synced the setting keeps it.
  const now = Date.now()
  const groups = [{ id: 'music', name: 'Music', playlistIds: ['a'] }]
  const edited = device(groups, now - 1000)
  await syncSettings(client, edited.store, {})
  assert.deepEqual(edited.dispatched, [])
  assert.deepEqual(client.entries.find(entry => entry.key === key)?.value, groups)

  // The first device still adopts it while untouched, and a group it adds later joins it.
  await syncSettings(client, untouched.store, untouchedSnapshot)
  assert.deepEqual(untouched.dispatched.map(([, value]) => value), [groups])
  const later = [{ id: 'courses', name: 'Courses', playlistIds: ['b'] }]
  const laterEdit = device(later, client.entries.find(entry => entry.key === key).updatedAt + 1)
  await syncSettings(client, laterEdit.store, untouchedSnapshot)
  assert.deepEqual(client.entries.find(entry => entry.key === key)?.value, [...groups, ...later])
  assert.deepEqual(laterEdit.dispatched.map(([, value]) => value), [[...groups, ...later]])
})

test('an untouched default that older versions derive from a shared setting is shared with it', async () => {
  // Older versions only have Auto Load Next Page, which controlled comments too.
  const syncSettings = await loadSyncSettings(
    ['generalAutoLoadMorePaginatedItemsEnabled', 'autoLoadComments'],
    { generalAutoLoadMorePaginatedItemsEnabled: true, autoLoadComments: true }
  )
  const uploads = []
  const client = {
    entries: [],
    async getSettings() { return structuredClone(this.entries) },
    async putSettings(value) {
      if (JSON.stringify(value) !== JSON.stringify(this.entries)) uploads.push(structuredClone(value))
      this.entries = value
    },
  }
  const dispatched = []
  const settings = {
    generalAutoLoadMorePaginatedItemsEnabled: false,
    autoLoadComments: true,
    syncServerSettingUpdatedAt: { generalAutoLoadMorePaginatedItemsEnabled: Date.now() - 1000 },
    syncServerSettingsExcluded: [],
    ...SYNC_OPTIONS,
  }
  const store = {
    state: { settings, profiles: { profileList: [{ subscriptions: [] }] }, utils: { customThemes: [] } },
    dispatch: async (action, update) => { dispatched.push([action, update]) },
  }

  let snapshot = await syncSettings(client, store, {})
  // Without its own entry, devices would read the comments setting from Auto Load Next Page.
  assert.deepEqual(client.entries.find(entry => entry.key === 'autoLoadComments')?.value, true)
  snapshot = await syncSettings(client, store, snapshot)
  await syncSettings(client, store, snapshot)
  assert.deepEqual(dispatched, [])
  assert.equal(uploads.length, 1)
})

test('the sync server snapshot loads on first use, and a value committed meanwhile wins', async () => {
  const reads = []
  const settings = await loadSettings({
    DBSettingHandlers: {
      findValue: id => {
        const read = Promise.withResolvers()
        reads.push({ id, ...read })
        return read.promise
      },
    },
  })
  const { state, whenSyncServerSnapshotLoaded: load } = settings
  const commit = value => settings.default.mutations.setSyncServerSnapshot(state, value)

  await load()
  assert.equal(reads.length, 0, 'nothing loads before the settings did')
  settings.commitLoadedSyncServerSnapshot = commit

  const first = load()
  const second = load()
  assert.equal(reads.length, 1, 'concurrent syncs share one read')
  assert.equal(reads[0].id, 'syncServerSnapshot')
  reads[0].resolve('{"saved":true}')
  await Promise.all([first, second])
  assert.equal(state.syncServerSnapshot, '{"saved":true}')
  await load()
  assert.equal(reads.length, 1, 'later syncs use the loaded value')

  // A fresh start, where a disconnect saves an empty snapshot before the read returns.
  settings.syncServerSnapshotLoaded = false
  const pending = load()
  commit('{}')
  reads[1].resolve('{"stale":true}')
  await pending
  assert.equal(state.syncServerSnapshot, '{}')
})

test('settings that name playlists name them the same way on every device', async () => {
  const keys = ['userPlaylistsPinnedIds', 'quickBookmarkTargetPlaylistId', 'playlistGroups']
  const syncSettings = await loadSyncSettings(keys, { userPlaylistsPinnedIds: [], quickBookmarkTargetPlaylistId: 'favorites', playlistGroups: [] })
  const client = {
    entries: [],
    async getSettings() { return structuredClone(this.entries) },
    async putSettings(value) { this.entries = structuredClone(value) },
  }
  const youTube = { accountKey: 'account', playlistId: 'PL-youtube' }
  const device = (settings, playlists) => {
    const dispatched = []
    const state = { ...settings, syncServerSettingUpdatedAt: {}, syncServerSettingsExcluded: [], ...SYNC_OPTIONS }
    return {
      dispatched,
      state,
      store: {
        state: { settings: state, profiles: { profileList: [{ subscriptions: [] }] }, utils: { customThemes: [] }, playlists: { playlists } },
        dispatch: async (action, update) => {
          const key = action.charAt(6).toLowerCase() + action.slice(7)
          state[key] = typeof update === 'function' ? update(state[key]) : update
          dispatched.push(key)
        },
      },
    }
  }
  const serverValue = key => client.entries.find(entry => entry.key === key)?.value

  // A legacy server gave the playlist this device created another ID, and
  // each device imports the YouTube playlist with an ID of its own.
  const first = device({
    userPlaylistsPinnedIds: ['created', 'youtube-first'],
    quickBookmarkTargetPlaylistId: 'created',
    playlistGroups: [{ id: 'music', name: 'Music', playlistIds: ['created', 'youtube:account:PL-youtube'] }],
  }, [{ _id: 'created' }, { _id: 'youtube-first', youTube }])
  const firstPlaylists = { created: { remoteId: 'server-created' } }
  first.state.syncServerSettingUpdatedAt = { userPlaylistsPinnedIds: 1, quickBookmarkTargetPlaylistId: 1, playlistGroups: 1 }
  let firstSnapshot = await syncSettings(client, first.store, {}, firstPlaylists)
  assert.deepEqual(serverValue('userPlaylistsPinnedIds'), ['server-created', 'youtube:account:PL-youtube'])
  assert.equal(serverValue('quickBookmarkTargetPlaylistId'), 'server-created')
  assert.deepEqual(serverValue('playlistGroups')[0].playlistIds, ['server-created', 'youtube:account:PL-youtube'])

  // Another device knows the created playlist by the server's ID.
  const second = device({ userPlaylistsPinnedIds: [], quickBookmarkTargetPlaylistId: 'favorites', playlistGroups: [] },
    [{ _id: 'server-created' }, { _id: 'youtube-second', youTube }])
  await syncSettings(client, second.store, {}, { 'server-created': {} })
  assert.deepEqual(second.state.userPlaylistsPinnedIds, ['server-created', 'youtube-second'])
  assert.equal(second.state.quickBookmarkTargetPlaylistId, 'server-created')
  // Groups name YouTube playlists by their key on each device.
  assert.deepEqual(second.state.playlistGroups[0].playlistIds, ['server-created', 'youtube:account:PL-youtube'])

  // The device that created the playlist keeps its own IDs, also while
  // playlists don't sync, from the playlist baselines it keeps.
  const uploaded = structuredClone(client.entries)
  firstSnapshot = await syncSettings(client, first.store, firstSnapshot, firstPlaylists)
  firstSnapshot = await syncSettings(client, first.store, firstSnapshot, null, { playlistIdSnapshot: firstPlaylists })
  assert.deepEqual(first.dispatched, [])
  assert.deepEqual(client.entries, uploaded)

  // A separate profile's playlists can't translate them, so they wait for a
  // sync of the main profile, also with an edit.
  first.state.quickBookmarkTargetPlaylistId = 'youtube-first'
  first.state.syncServerSettingUpdatedAt = { ...first.state.syncServerSettingUpdatedAt, quickBookmarkTargetPlaylistId: Date.now() }
  first.store.state.playlists.playlists = [{ _id: 'separate' }]
  assert.deepEqual(await syncSettings(client, first.store, firstSnapshot, null, { playlistIdSnapshot: null }), firstSnapshot)
  assert.deepEqual(client.entries, uploaded)
  first.store.state.playlists.playlists = [{ _id: 'created' }, { _id: 'youtube-first', youTube }]
  await syncSettings(client, first.store, firstSnapshot, firstPlaylists)
  assert.equal(serverValue('quickBookmarkTargetPlaylistId'), 'youtube:account:PL-youtube')
  assert.deepEqual(first.dispatched, [])

  // Older versions synced the local IDs. The device that has the playlists
  // shares their keys, and the other device then finds them.
  const legacyPins = { key: 'userPlaylistsPinnedIds', value: ['created', 'youtube-first'], updatedAt: 1 }
  client.entries = [legacyPins]
  first.state.syncServerSettingUpdatedAt = { userPlaylistsPinnedIds: 1 }
  await syncSettings(client, first.store, { userPlaylistsPinnedIds: legacyPins }, firstPlaylists)
  assert.deepEqual(serverValue('userPlaylistsPinnedIds'), ['server-created', 'youtube:account:PL-youtube'])
  second.state.userPlaylistsPinnedIds = ['created', 'youtube-first']
  await syncSettings(client, second.store, { userPlaylistsPinnedIds: legacyPins }, { 'server-created': {} })
  assert.deepEqual(second.state.userPlaylistsPinnedIds, ['server-created', 'youtube-second'])
  assert.deepEqual(first.dispatched, [])

  // A legacy pin that an older version removed stays removed.
  client.entries = [{ ...legacyPins, value: ['youtube-first'], updatedAt: 2 }]
  await syncSettings(client, first.store, { userPlaylistsPinnedIds: legacyPins }, firstPlaylists)
  assert.deepEqual(serverValue('userPlaylistsPinnedIds'), ['youtube:account:PL-youtube'])
  assert.deepEqual(first.dispatched, ['userPlaylistsPinnedIds'])
  assert.deepEqual(first.state.userPlaylistsPinnedIds, ['youtube-first'])
})
