import assert from 'node:assert/strict'
import test from 'node:test'

import { getProfileWithUpdatedSubscriptionDetails } from '../../src/renderer/helpers/subscription-profile-details.js'
import { applySubscriptionSettingsSync, getSubscriptionSettingsForSync } from '../../src/renderer/helpers/subscription-settings-sync.js'
import { mergeSettingItemsEntry } from '../../src/renderer/helpers/sync-settings-conflict.js'
import { loadDatastoreHandlers } from '../helpers/datastore-handlers.mjs'
import { loadModule } from '../helpers/load-module.mjs'

async function profileStore(t, subscriptions = [{ id: 'channel', name: 'Old name', thumbnail: '', showMembersOnly: true }]) {
  const { db, Profiles: DBProfileHandlers } = await loadDatastoreHandlers(t)
  const profiles = ['allChannels', 'custom'].map(_id => ({
    _id,
    name: _id,
    subscriptions
  }))
  await db.profiles.insertAsync(profiles)
  const stores = []
  async function createStore() {
    const handlers = Object.create(DBProfileHandlers)
    const broadcast = (mutation, payload) => {
      for (const other of stores) {
        if (other !== store) other.commit(mutation, structuredClone(payload))
      }
    }
    handlers.upsert = async profile => {
      const result = await DBProfileHandlers.upsert(profile)
      broadcast('upsertProfileToList', profile)
      return result
    }
    handlers.updateChannelSettings = async (channel, requestedProfileIds) => {
      const profileIds = await DBProfileHandlers.updateChannelSettings(channel, requestedProfileIds)
      broadcast('updateChannelSettings', { channel, profileIds })
      return profileIds
    }
    handlers.batchUpdateChannelSettings = async (updates, requestedProfileIds) => {
      const profileIds = await DBProfileHandlers.batchUpdateChannelSettings(updates, requestedProfileIds)
      broadcast('updateChannelSettings', { updates, profileIds })
      return profileIds
    }
    handlers.updateSubscriptionDetails = async channels => {
      const result = await DBProfileHandlers.updateSubscriptionDetails(channels)
      const { profileIds } = result
      broadcast('updateSubscriptionDetails', { channels, profileIds })
      return result
    }
    const module = (await loadModule('src/renderer/store/modules/profiles.js', { DBProfileHandlers: handlers, console }, { modules: { 'src/renderer/store/modules/settings.js': {} } })).default
    module.state.profileList = structuredClone(profiles)
    module.state.profilesLoaded = true
    const getters = new Proxy({}, { get: (_, name) => module.getters[name](module.state, getters, {}, getters) })
    const store = {
      state: module.state,
      getters,
      commit: (mutation, payload) => module.mutations[mutation](module.state, payload),
      dispatch: (action, payload) => module.actions[action](store, payload)
    }
    stores.push(store)
    return store
  }
  return { db, store: await createStore(), createStore, DBProfileHandlers }
}

test('subscription writes fail after bounded contention instead of retrying indefinitely', async t => {
  const { db, DBProfileHandlers } = await profileStore(t)
  const errors = t.mock.method(console, 'error', () => {})
  let attempts = 0
  db.profiles.updateAsync = async () => {
    attempts++
    // Prevent the old implementation from hanging the regression run.
    if (attempts > 10) throw new Error('Test stopped an unbounded retry')
    return { numAffected: 0 }
  }

  const result = await DBProfileHandlers.updateSubscriptionDetails([
    { channelId: 'channel', channelName: 'New name' }
  ])
  assert.equal(result.success, false)
  assert.equal(result.profileIds.length, 0)
  assert.match(errors.mock.calls[0].arguments[0].message, /Unable to update subscriptions.*concurrent changes/)
  assert.equal(attempts, 5)
})

for (const action of ['updateSubscriptionDetails', 'batchUpdateSubscriptionDetails']) {
  test(`${action} reports failed persistence without changing renderer metadata`, async t => {
    const { db, store } = await profileStore(t)
    t.mock.method(console, 'error', () => {})
    db.profiles.updateAsync = async () => { throw new Error('Save failed') }
    const channel = { channelId: 'channel', channelName: 'New name' }
    assert.equal(await store.dispatch(action, action === 'batchUpdateSubscriptionDetails' ? [channel] : channel), false)
    for (const profile of store.state.profileList) {
      assert.equal(profile.subscriptions[0].name, 'Old name')
    }
  })
}

test('subscription details refreshed before profiles load still reach the datastore', async t => {
  const { db, store } = await profileStore(t)
  store.state.profilesLoaded = false
  store.state.profileList = [{ _id: 'allChannels', subscriptions: [] }]
  assert.equal(await store.dispatch('batchUpdateSubscriptionDetails', [{ channelId: 'channel', channelName: 'New name' }]), true)
  for (const profile of await db.profiles.findAsync({})) assert.equal(profile.subscriptions[0].name, 'New name')
})

test('bulk disables 939 subscriptions with one write per profile and synchronizes other windows', async t => {
  const subscriptions = Array.from({ length: 939 }, (_, index) => ({
    id: `channel-${index}`,
    name: `Channel ${index}`,
    thumbnail: '',
    showMembersOnly: true,
    feedTypes: index % 2 ? ['videos'] : ['shorts', 'live'],
    dailyVideoLimit: index % 3 + 1
  }))
  const { db, store, createStore } = await profileStore(t, subscriptions)
  const other = await createStore()
  const write = t.mock.method(db.profiles, 'updateAsync')
  assert.equal(await store.dispatch('batchUpdateChannelSettings', subscriptions.map(channel => ({
    channelId: channel.id, settings: { showMembersOnly: false }
  }))), true)
  assert.equal(write.mock.callCount(), 2)
  for (const profiles of [store.state.profileList, other.state.profileList, await db.profiles.findAsync({})]) {
    for (const profile of profiles) {
      assert.equal(profile.subscriptions.length, 939)
      for (const [index, channel] of profile.subscriptions.entries()) {
        assert.equal(channel.showMembersOnly, false)
        assert.equal(channel.name, subscriptions[index].name)
        assert.deepEqual([...channel.feedTypes], subscriptions[index].feedTypes)
        assert.equal(channel.dailyVideoLimit, subscriptions[index].dailyVideoLimit)
        assert.ok(channel.subscriptionSettingsUpdatedAt > 0)
      }
    }
  }
  assert.equal(await store.dispatch('batchUpdateChannelSettings', []), true)
  assert.equal(await store.dispatch('batchUpdateChannelSettings', [{ channelId: 'missing', settings: {} }]), false)
  assert.equal(write.mock.callCount(), 2)
})

test('bulk edits keep one channel’s future timestamp out of other channels’ sync records', async t => {
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const future = now + 86400000
  const subscriptions = ['first', 'second'].map(id => ({
    id, showMembersOnly: true, subscriptionSettingsUpdatedAt: now - 1000
  }))
  const { db, store, createStore } = await profileStore(t, subscriptions)
  const other = await createStore()
  const profile = store.state.profileList[1]
  profile.subscriptions = structuredClone(profile.subscriptions)
  profile.subscriptions[0].subscriptionSettingsUpdatedAtByField = { showMembersOnly: future }
  await db.profiles.updateAsync({ _id: profile._id }, profile)
  other.state.profileList[1] = structuredClone(profile)
  const old = { value: getSubscriptionSettingsForSync(store.state.profileList[0]) }
  const write = t.mock.method(db.profiles, 'updateAsync')

  assert.equal(await store.dispatch('batchUpdateChannelSettings', subscriptions.map(channel => ({
    channelId: channel.id, settings: { showMembersOnly: false }
  }))), true)
  assert.equal(write.mock.callCount(), 2)
  for (const profiles of [store.state.profileList, other.state.profileList, await db.profiles.findAsync({})]) {
    for (const profile of profiles) {
      assert.equal(profile.subscriptions[0].subscriptionSettingsUpdatedAt, future + 1)
      assert.equal(profile.subscriptions[1].subscriptionSettingsUpdatedAt, now)
      assert.equal(profile.subscriptions[0].showMembersOnly, false)
      assert.equal(profile.subscriptions[1].showMembersOnly, false)
    }
  }
  const value = getSubscriptionSettingsForSync(store.state.profileList[0])
  const remoteEntry = {
    value: {
      ...value,
      second: { value: { ...value.second.value, showMembersOnly: true }, updatedAt: now + 1000 }
    }
  }
  const merged = mergeSettingItemsEntry({ old, value, remoteEntry, now: now + 1000 })
  assert.equal(merged.value.first.value.showMembersOnly, false)
  assert.equal(merged.value.second.value.showMembersOnly, true)
  assert.equal(merged.value.second.updatedAt, now + 1000)
})

for (const action of ['batchUpdateChannelSettings', 'updateChannelSettings']) {
  test(`${action} reports timestamps that cannot safely advance without writing settings`, async t => {
    const errors = t.mock.method(console, 'error', () => {})
    const subscriptions = [Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER, 1e300, Infinity].map(timestamp => ({
      id: 'channel', showMembersOnly: true, subscriptionSettingsUpdatedAt: timestamp
    }))
    subscriptions.push({
      id: 'channel',
      showMembersOnly: true,
      subscriptionSettingsUpdatedAt: 100,
      subscriptionSettingsUpdatedAtByField: { showMembersOnly: 1e300 }
    })
    for (const subscription of subscriptions) {
      const { db, store } = await profileStore(t, [subscription])
      const write = t.mock.method(db.profiles, 'updateAsync')
      const update = { channelId: 'channel', settings: { showMembersOnly: false } }
      assert.equal(await store.dispatch(action, action === 'batchUpdateChannelSettings' ? [update] : update), false)
      assert.equal(write.mock.callCount(), 0)
      // The datastore saves JSON, which has no Infinity
      const saved = JSON.parse(JSON.stringify(subscription))
      for (const [profiles, expected] of [[store.state.profileList, subscription], [await db.profiles.findAsync({}), saved]]) {
        for (const profile of profiles) {
          assert.equal(profile.subscriptions[0].showMembersOnly, true)
          assert.equal(profile.subscriptions[0].subscriptionSettingsUpdatedAt, expected.subscriptionSettingsUpdatedAt)
          assert.deepEqual(profile.subscriptions[0].subscriptionSettingsUpdatedAtByField, expected.subscriptionSettingsUpdatedAtByField)
        }
      }
    }
    assert.equal(errors.mock.callCount(), subscriptions.length)
    assert.ok(errors.mock.calls.every(call => /Invalid subscription settings timestamp/.test(call.arguments[0].message)))
  })

  test(`${action} saves an edit queued before a switch to a separate profile in the profiles it was made in`, async t => {
    const { db, store } = await profileStore(t)
    const separate = { _id: 'separate', name: 'separate', separate: true, subscriptions: [{ id: 'channel', showMembersOnly: true }] }
    await db.profiles.insertAsync(structuredClone(separate))
    store.state.profileList.push(structuredClone(separate))
    const profileId = store.getters.getSubscriptionRootProfile._id
    store.commit('setActiveProfile', 'separate')
    const update = { channelId: 'channel', settings: { showMembersOnly: false } }
    assert.equal(await store.dispatch(action, action === 'batchUpdateChannelSettings' ? { updates: [update], profileId } : { ...update, profileId }), true)
    for (const profiles of [store.state.profileList, await db.profiles.findAsync({})]) {
      assert.deepEqual(Object.fromEntries(profiles.map(profile => [profile._id, profile.subscriptions[0].showMembersOnly])),
        { allChannels: false, custom: false, separate: true })
    }
  })

  test(`${action} applies repeated explicit edits despite future saved timestamps`, async t => {
    const future = Date.now() + 86400000
    const subscriptions = ['first', 'second'].map(id => ({
      id, showMembersOnly: true, dailyVideoLimit: 7, subscriptionSettingsUpdatedAt: future
    }))
    const { db, store, createStore } = await profileStore(t, subscriptions)
    const other = await createStore()
    // A custom profile can have a newer observed field time than the primary copy.
    const profile = store.state.profileList[1]
    profile.subscriptions = structuredClone(profile.subscriptions)
    profile.subscriptions[0].subscriptionSettingsUpdatedAtByField = {
      feedTypes: future + 1000, dailyVideoLimit: future, showMembersOnly: future
    }
    await db.profiles.updateAsync({ _id: profile._id }, profile)
    assert.equal(store.state.profileList[0].subscriptions[0].subscriptionSettingsUpdatedAtByField, undefined)
    other.state.profileList[1] = structuredClone(profile)
    let previousTimestamp = future + 1000
    for (const showMembersOnly of [false, true, false]) {
      const updates = subscriptions.map(channel => ({ channelId: channel.id, settings: { showMembersOnly } }))
      assert.equal(await store.dispatch(action, action === 'batchUpdateChannelSettings' ? updates : updates[0]), true)
      for (const profiles of [store.state.profileList, other.state.profileList, await db.profiles.findAsync({})]) {
        for (const profile of profiles) {
          const channel = profile.subscriptions[0]
          assert.equal(channel.showMembersOnly, showMembersOnly)
          assert.equal(channel.dailyVideoLimit, 7)
          assert.ok(channel.subscriptionSettingsUpdatedAt > previousTimestamp)
          if (action === 'batchUpdateChannelSettings') assert.equal(profile.subscriptions[1].showMembersOnly, showMembersOnly)
        }
      }
      previousTimestamp = store.state.profileList[0].subscriptions[0].subscriptionSettingsUpdatedAt
    }
  })
}

for (const dailyVideoLimit of [7, undefined]) {
  test(`a bulk members-only save preserves another window's concurrent daily limit: ${dailyVideoLimit}`, async t => {
    const subscriptions = ['first', 'second'].map(id => ({
      id, name: id, showMembersOnly: true, dailyVideoLimit: 3, feedTypes: ['shorts']
    }))
    const { db, store, createStore } = await profileStore(t, subscriptions)
    const other = await createStore()
    const old = { value: getSubscriptionSettingsForSync(store.state.profileList[0]) }
    const laterUpdatedAt = Date.now() + 1000
    let remoteEntry
    const update = db.profiles.updateAsync.bind(db.profiles)
    let changed = false
    const write = t.mock.method(db.profiles, 'updateAsync', async (...args) => {
      if (!changed) {
        changed = true
        assert.equal(await other.dispatch('batchUpdateChannelSettings', {
          updates: [{ channelId: 'first', settings: { dailyVideoLimit }, updatedAt: laterUpdatedAt }], fromSync: true
        }), true)
        remoteEntry = { value: getSubscriptionSettingsForSync(other.state.profileList[0]) }
      }
      return update(...args)
    })
    assert.equal(await store.dispatch('batchUpdateChannelSettings', subscriptions.map(channel => ({
      channelId: channel.id, settings: { showMembersOnly: false }
    }))), true)
    // Two writes by the other window, one failed CAS and one batch write per profile.
    assert.equal(write.mock.callCount(), 6)
    for (const profiles of [store.state.profileList, other.state.profileList, await db.profiles.findAsync({})]) {
      for (const profile of profiles) {
        assert.equal(profile.subscriptions[0].dailyVideoLimit, dailyVideoLimit)
        assert.equal(profile.subscriptions[0].subscriptionSettingsUpdatedAt, laterUpdatedAt)
        assert.equal(Object.hasOwn(profile.subscriptions[0], 'dailyVideoLimit'), dailyVideoLimit !== undefined)
        assert.equal(profile.subscriptions[1].dailyVideoLimit, 3)
        for (const channel of profile.subscriptions) {
          assert.equal(channel.showMembersOnly, false)
          assert.deepEqual([...channel.feedTypes], ['shorts'])
          assert.equal(channel.name, channel.id)
        }
      }
    }
    const merged = mergeSettingItemsEntry({
      old,
      remoteEntry,
      now: Date.now(),
      value: getSubscriptionSettingsForSync(store.state.profileList[0])
    })
    assert.equal(merged.value.first.value.showMembersOnly, false)
    assert.equal(merged.value.first.value.dailyVideoLimit, dailyVideoLimit)
  })
}

for (const timestampOffset of [0, 1000]) {
  for (const [key, olderValue, newerValue] of [
    ['showMembersOnly', false, true],
    ['dailyVideoLimit', undefined, 7],
    ['feedTypes', ['videos'], ['shorts']]
  ]) {
    test(`a bulk save preserves a newer same-value edit to ${key} in another window, timestamp offset: ${timestampOffset}`, async t => {
      const now = Date.now()
      t.mock.method(Date, 'now', () => now)
      const subscriptions = ['first', 'second'].map(id => ({
        id, showMembersOnly: true, dailyVideoLimit: 7, feedTypes: ['shorts']
      }))
      const { db, store, createStore } = await profileStore(t, subscriptions)
      const other = await createStore()
      const laterUpdatedAt = now + timestampOffset
      const update = db.profiles.updateAsync.bind(db.profiles)
      let changed = false
      t.mock.method(db.profiles, 'updateAsync', async (...args) => {
        if (!changed) {
          changed = true
          assert.equal(await other.dispatch('batchUpdateChannelSettings', {
            updates: [{ channelId: 'first', settings: { [key]: newerValue }, updatedAt: laterUpdatedAt }], fromSync: timestampOffset > 0
          }), true)
        }
        return update(...args)
      })
      assert.equal(await store.dispatch('batchUpdateChannelSettings', subscriptions.map(channel => ({
        channelId: channel.id, settings: { [key]: olderValue }
      }))), true)
      for (const profiles of [store.state.profileList, other.state.profileList, await db.profiles.findAsync({})]) {
        for (const profile of profiles) {
          assert.equal(JSON.stringify(profile.subscriptions[0][key]), JSON.stringify(newerValue))
          assert.equal(profile.subscriptions[0].subscriptionSettingsUpdatedAt, laterUpdatedAt)
          assert.equal(JSON.stringify(profile.subscriptions[1][key]), JSON.stringify(olderValue))
        }
      }
    })
  }
}

test('synced channel settings replace the saved ones of every profile in one write each, also those with later edit times', async t => {
  const subscriptions = ['first', 'second'].map(id => ({
    id, name: id, dailyVideoLimit: 3, showMembersOnly: true, subscriptionSettingsUpdatedAt: 500, subscriptionSettingsUpdatedAtByField: { dailyVideoLimit: 900 }
  }))
  const { db, store, createStore } = await profileStore(t, subscriptions)
  const other = await createStore()
  const write = t.mock.method(db.profiles, 'updateAsync')
  const [profile] = store.state.profileList
  const value = Object.fromEntries(subscriptions.map(({ id }) => [id, {
    value: { feedTypes: ['shorts'], notificationFeedTypes: [], showMembersOnly: false, showRefreshErrors: true, trackRemovedVideos: true }, updatedAt: 400
  }]))
  await applySubscriptionSettingsSync(store, value, profile)
  assert.equal(write.mock.callCount(), 2)
  for (const profiles of [store.state.profileList, other.state.profileList, await db.profiles.findAsync({})]) {
    for (const profile of profiles) {
      assert.deepEqual(JSON.parse(JSON.stringify(getSubscriptionSettingsForSync(profile))), value)
      assert.deepEqual(profile.subscriptions.map(channel => channel.name), ['first', 'second'])
    }
  }
})

for (const removeAll of [false, true]) {
  test(`a queued bulk edit keeps surviving updates after unsubscribe, all removed: ${removeAll}`, async t => {
    const subscriptions = ['removed', 'remaining'].map(id => ({ id, showMembersOnly: true }))
    const { db, store, createStore, DBProfileHandlers } = await profileStore(t, subscriptions)
    const other = await createStore()
    const updates = subscriptions.map(channel => ({ channelId: channel.id, settings: { showMembersOnly: false } }))
    const profileIds = ['allChannels', 'custom']
    // Another window's unsubscribe reaches the store before the queued edit starts.
    for (const channelId of removeAll ? ['removed', 'remaining'] : ['removed']) {
      await DBProfileHandlers.removeChannelFromProfiles([channelId], profileIds)
      for (const window of [store, other]) window.commit('removeChannelFromProfiles', { channelIds: [channelId], profileIds })
    }
    const write = t.mock.method(db.profiles, 'updateAsync')
    assert.equal(await store.dispatch('batchUpdateChannelSettings', updates), false)
    for (const profiles of [store.state.profileList, other.state.profileList, await db.profiles.findAsync({})]) {
      for (const profile of profiles) {
        assert.deepEqual(profile.subscriptions.map(channel => channel.id), removeAll ? [] : ['remaining'])
        assert.ok(profile.subscriptions.every(channel => channel.showMembersOnly === false))
      }
    }
    assert.equal(write.mock.callCount(), removeAll ? 0 : 2)
  })
}

for (const action of ['updateSubscriptionDetails', 'batchUpdateSubscriptionDetails', 'updateChannelSettings', 'batchUpdateChannelSettings']) {
  for (const failure of ['write error', 'retry exhaustion']) {
    test(`${action} synchronizes saved profiles after a later ${failure}`, async t => {
      const { db, store, createStore } = await profileStore(t)
      const other = await createStore()
      t.mock.method(console, 'error', () => {})
      const update = db.profiles.updateAsync.bind(db.profiles)
      let savedProfileId
      db.profiles.updateAsync = async (...args) => {
        if (savedProfileId === undefined) {
          const result = await update(...args)
          savedProfileId = args[0]._id
          return result
        }
        if (failure === 'write error') throw new Error('Later profile write failed')
        return { numAffected: 0 }
      }

      const channel = { channelId: 'channel', channelName: 'New name' }
      const settingsUpdate = { channelId: 'channel', settings: { showMembersOnly: false } }
      assert.equal(await store.dispatch(action, action === 'batchUpdateChannelSettings'
        ? [settingsUpdate]
        : action === 'updateChannelSettings'
          ? settingsUpdate
          : action === 'batchUpdateSubscriptionDetails' ? [channel] : channel), false)
      assert.ok(savedProfileId)
      for (const profiles of [store.state.profileList, other.state.profileList, await db.profiles.findAsync({})]) {
        for (const profile of profiles) {
          const saved = profile._id === savedProfileId
          if (action === 'updateChannelSettings' || action === 'batchUpdateChannelSettings') {
            assert.equal(profile.subscriptions[0].showMembersOnly, !saved)
          } else {
            assert.equal(profile.subscriptions[0].name, saved ? 'New name' : 'Old name')
          }
        }
      }
    })
  }
}

for (const settingsFirst of [true, false]) {
  test(`a metadata refresh in another window preserves a members-only disable with settings first: ${settingsFirst}`, async t => {
    const { db, store, createStore } = await profileStore(t)
    const other = await createStore()
    const disable = () => store.dispatch('updateChannelSettings', { channelId: 'channel', settings: { showMembersOnly: false } })
    const refresh = () => other.dispatch('batchUpdateSubscriptionDetails', [{ channelId: 'channel', channelName: 'New name' }])
    await Promise.all(settingsFirst ? [disable(), refresh()] : [refresh(), disable()])

    for (const profiles of [store.state.profileList, other.state.profileList, await db.profiles.findAsync({})]) {
      for (const profile of profiles) {
        assert.equal(profile.subscriptions[0].showMembersOnly, false)
        assert.equal(profile.subscriptions[0].name, 'New name')
      }
    }
  })
}

for (const action of ['updateSubscriptionDetails', 'batchUpdateSubscriptionDetails']) {
  for (const settingsFirst of [true, false]) {
    test(`${action} preserves a concurrent members-only disable with settings first: ${settingsFirst}`, async t => {
      const { db, store } = await profileStore(t)
      const update = { channelId: 'channel', channelName: 'New name', channelThumbnailUrl: 'https://yt3.googleusercontent.com/avatar=s88' }
      const disable = () => store.dispatch('updateChannelSettings', { channelId: 'channel', settings: { showMembersOnly: false } })
      const refresh = () => store.dispatch(action, action === 'batchUpdateSubscriptionDetails' ? [update] : update)
      await Promise.all(settingsFirst ? [disable(), refresh()] : [refresh(), disable()])

      for (const profiles of [store.state.profileList, await db.profiles.findAsync({})]) {
        for (const profile of profiles) {
          assert.equal(profile.subscriptions[0].showMembersOnly, false)
          assert.equal(profile.subscriptions[0].name, 'New name')
          assert.equal(profile.subscriptions[0].thumbnail, 'https://yt3.googleusercontent.com/avatar=s176')
        }
      }
    })
  }
}

for (const action of ['updateSubscriptionDetails', 'updateChannelSettings']) {
  test(`${action} does not restore a subscription removed during the save`, async t => {
    const { db, store } = await profileStore(t)
    const update = db.profiles.updateAsync.bind(db.profiles)
    let removed = false
    db.profiles.updateAsync = async (...args) => {
      if (!removed && args[0].subscriptions) {
        removed = true
        await update({}, { $pull: { subscriptions: { id: 'channel' } } }, { multi: true })
      }
      return update(...args)
    }

    await store.dispatch(action, action === 'updateChannelSettings'
      ? { channelId: 'channel', settings: { showMembersOnly: false } }
      : { channelId: 'channel', channelName: 'New name' })
    assert.equal(removed, true)
    for (const profile of await db.profiles.findAsync({})) {
      assert.deepEqual(profile.subscriptions, [])
    }
  })
}

test('updates channel details without changing the source profile', () => {
  const profile = {
    _id: 'allChannels',
    subscriptions: [
      { id: 'first', name: 'Old name', thumbnail: 'old-thumbnail' },
      { id: 'second', name: 'Unchanged', thumbnail: '' }
    ]
  }
  const updated = getProfileWithUpdatedSubscriptionDetails(profile, [
    {
      channelId: 'first',
      channelName: 'New name',
      channelThumbnailUrl: 'https://invidious.example/ggpht/avatar=s88',
      channelHandle: '@newname'
    }
  ])

  assert.deepEqual(updated, {
    _id: 'allChannels',
    subscriptions: [
      {
        id: 'first',
        name: 'New name',
        thumbnail: 'https://yt3.googleusercontent.com/avatar=s176',
        handle: '@newname'
      },
      { id: 'second', name: 'Unchanged', thumbnail: '' }
    ]
  })
  assert.equal(profile.subscriptions[0].name, 'Old name')
  assert.equal(profile.subscriptions[0].thumbnail, 'old-thumbnail')
})

test('preserves ordered duplicate updates and skips an unchanged profile', () => {
  const profile = {
    _id: 'allChannels',
    subscriptions: [{ id: 'channel', name: 'Original', thumbnail: '', handle: '@channel' }]
  }

  const updated = getProfileWithUpdatedSubscriptionDetails(profile, [
    { channelId: 'channel', channelName: 'First' },
    // Server handle fields can hold other text
    { channelId: 'channel', channelName: null, channelThumbnailUrl: '', channelHandle: '12K subscribers' },
    { channelId: 'channel', channelName: 'Final' }
  ])

  assert.equal(updated.subscriptions[0].name, 'Final')
  assert.equal(updated.subscriptions[0].thumbnail, '')
  assert.equal(updated.subscriptions[0].handle, '@channel')
  assert.equal(getProfileWithUpdatedSubscriptionDetails(updated, [
    { channelId: 'channel', channelName: 'Final' }
  ]), null)
})

test('checks each profile subscription once for a large no-op refresh', () => {
  const channelCount = 933
  let idReads = 0
  const subscriptions = Array.from({ length: channelCount }, (_, index) => ({
    get id () {
      idReads++
      return `channel-${index}`
    },
    name: `Channel ${index}`,
    thumbnail: ''
  }))
  const channels = Array.from({ length: channelCount }, (_, index) => ({
    channelId: `channel-${index}`,
    channelName: `Channel ${index}`
  }))

  assert.equal(getProfileWithUpdatedSubscriptionDetails({ subscriptions }, channels), null)
  assert.equal(idReads, channelCount)
})
