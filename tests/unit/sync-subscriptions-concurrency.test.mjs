import assert from 'node:assert/strict'
import test from 'node:test'

import { MAIN_PROFILE_ID } from '../../src/constants.js'
import { DEFAULT_CHANNEL_AVATAR } from '../../src/renderer/helpers/sync-history-merge.js'
import { loadDatastoreHandlers } from '../helpers/datastore-handlers.mjs'
import { loadModule } from '../helpers/load-module.mjs'

const sync = await loadModule('src/renderer/helpers/sync-server.js')

const channel = id => ({ id, name: `Channel ${id}`, thumbnail: `https://yt3.googleusercontent.com/${id}` })

// Runs the real profile store module on the real profile datastore handlers.
async function fixture(t, subscriptions, secondSubscriptions = []) {
  const { db, Profiles } = await loadDatastoreHandlers(t)
  await db.profiles.insertAsync([
    { _id: MAIN_PROFILE_ID, name: 'All Channels', subscriptions },
    { _id: 'second', name: 'Second', subscriptions: secondSubscriptions },
  ])
  const { state, actions, mutations } = (await loadModule('src/renderer/store/modules/profiles.js', { DBProfileHandlers: Profiles }, { modules: { 'src/renderer/store/modules/settings.js': {} } })).default
  const commit = (type, payload) => mutations[type](state, payload)
  const store = {
    state: { profiles: state, settings: {} },
    commit,
    dispatch: (type, payload) => actions[type]({ state, commit, dispatch: store.dispatch, rootState: store.state }, payload),
  }
  await store.dispatch('grabAllProfiles')

  const remote = new Map()
  const client = {
    getSubscriptions: async () => [...remote.values()],
    supportsBulkSync: async () => true,
    subscribeBulk: async channels => channels.forEach(channel => remote.set(channel.id, channel)),
    unsubscribe: async id => remote.delete(id),
  }
  const ids = async () => structuredClone((await db.profiles.findOneAsync({ _id: MAIN_PROFILE_ID })).subscriptions.map(channel => channel.id))
  return { db, Profiles, store, client, remote, ids, mainIds: () => structuredClone(state.profileList[0].subscriptions.map(channel => channel.id)) }
}

for (const remoteIds of [[], ['C']]) {
  test(`subscription sync keeps a subscription made in this window while the server responds with ${JSON.stringify(remoteIds)}`, async t => {
    const { store, client, remote, ids, mainIds } = await fixture(t, [channel('A')])
    for (const id of remoteIds) remote.set(id, { id, name: `Channel ${id}`, avatar: DEFAULT_CHANNEL_AVATAR, verified: false })
    const getSubscriptions = client.getSubscriptions
    let subscribed = false
    client.getSubscriptions = async () => {
      if (!subscribed) {
        subscribed = true
        await store.dispatch('addChannelToProfiles', { channel: channel('B'), profileIds: [MAIN_PROFILE_ID, 'second'] })
      }
      return getSubscriptions()
    }

    const synced = await sync.syncSubscriptions(client, store, [])

    // Without a remote change nothing is saved; the next sync uploads B.
    const expected = remoteIds.length === 0 ? ['A'] : ['A', 'B', 'C']
    assert.deepEqual([...synced].sort(), expected)
    assert.deepEqual([...remote.keys()].sort(), expected)
    assert.deepEqual(mainIds().sort(), ['A', 'B', ...remoteIds])
    assert.deepEqual(await ids(), mainIds())
    assert.deepEqual(structuredClone(store.state.profiles.profileList[1].subscriptions.map(channel => channel.id)), ['B'])
  })
}

test('subscription sync does not overwrite a subscription another window saved first', async t => {
  const { db, store, client, remote, ids, mainIds } = await fixture(t, [channel('A')])
  remote.set('C', { id: 'C', name: 'Channel C', avatar: DEFAULT_CHANNEL_AVATAR, verified: false })
  const getSubscriptions = client.getSubscriptions
  let calls = 0
  client.getSubscriptions = async () => {
    // Another window's change reaches this window's store before the retry.
    if (++calls === 2) store.commit('addChannelToProfiles', { channel: channel('B'), profileIds: [MAIN_PROFILE_ID] })
    return getSubscriptions()
  }
  const subscribeBulk = client.subscribeBulk
  client.subscribeBulk = async channels => {
    if (calls === 1) await db.profiles.updateAsync({ _id: MAIN_PROFILE_ID }, { $push: { subscriptions: channel('B') } })
    return subscribeBulk(channels)
  }

  await sync.syncSubscriptions(client, store, [])

  assert.deepEqual((await ids()).sort(), ['A', 'B', 'C'])
  assert.deepEqual(mainIds().sort(), ['A', 'B', 'C'])
  assert.deepEqual([...remote.keys()].sort(), ['A', 'B', 'C'])
})

test('subscription sync gives up after repeated concurrent changes', async t => {
  const { store, client, remote } = await fixture(t, [channel('A')])
  remote.set('C', { id: 'C', name: 'Channel C', avatar: DEFAULT_CHANNEL_AVATAR, verified: false })
  const getSubscriptions = client.getSubscriptions
  let calls = 0
  client.getSubscriptions = async () => {
    await store.dispatch('addChannelToProfiles', { channel: channel(`new-${++calls}`), profileIds: [MAIN_PROFILE_ID] })
    return getSubscriptions()
  }

  await assert.rejects(sync.syncSubscriptions(client, store, []), /Subscriptions changed during sync/)
  assert.equal(calls, 3)
})

const remoteChannel = id => ({ id, name: `Channel ${id}`, avatar: DEFAULT_CHANNEL_AVATAR, verified: false })

test('a subscription sync retry keeps an unsubscribe made after the first attempt uploaded the channel', async t => {
  const { store, client, remote, mainIds } = await fixture(t, [channel('X'), channel('A')])
  remote.set('X', remoteChannel('X'))
  remote.set('B', remoteChannel('B'))
  const subscribeBulk = client.subscribeBulk
  let removed = false
  client.subscribeBulk = async channels => {
    await subscribeBulk(channels)
    if (!removed) {
      removed = true
      await store.dispatch('removeChannelFromProfiles', { channelIds: ['A'], profileIds: [MAIN_PROFILE_ID] })
    }
  }

  const synced = await sync.syncSubscriptions(client, store, ['X'])

  assert.deepEqual([...synced].sort(), ['B', 'X'])
  assert.deepEqual([...remote.keys()].sort(), ['B', 'X'])
  assert.deepEqual(mainIds().sort(), ['B', 'X'])
})

test('a subscription sync retry keeps a resubscribe made after the first attempt removed the channel remotely', async t => {
  const { store, client, remote, mainIds } = await fixture(t, [channel('C')])
  for (const id of ['A', 'B', 'C']) remote.set(id, remoteChannel(id))
  const unsubscribe = client.unsubscribe
  let resubscribed = false
  client.unsubscribe = async id => {
    await unsubscribe(id)
    if (!resubscribed) {
      resubscribed = true
      await store.dispatch('addChannelToProfiles', { channel: channel('A'), profileIds: [MAIN_PROFILE_ID] })
    }
  }

  const synced = await sync.syncSubscriptions(client, store, ['A', 'C', 'D'])

  assert.deepEqual([...synced].sort(), ['A', 'B', 'C'])
  assert.deepEqual([...remote.keys()].sort(), ['A', 'B', 'C'])
  assert.deepEqual(mainIds().sort(), ['A', 'B', 'C'])
})

test('a subscription sync retry keeps a resubscribe to a channel both sides had removed', async t => {
  const { store, client, remote, mainIds } = await fixture(t, [channel('C')])
  for (const id of ['B', 'C']) remote.set(id, remoteChannel(id))
  const getSubscriptions = client.getSubscriptions
  let resubscribed = false
  client.getSubscriptions = async () => {
    const subscriptions = await getSubscriptions()
    if (!resubscribed) {
      resubscribed = true
      await store.dispatch('addChannelToProfiles', { channel: channel('A'), profileIds: [MAIN_PROFILE_ID] })
    }
    return subscriptions
  }

  const synced = await sync.syncSubscriptions(client, store, ['A', 'C', 'D'])

  assert.deepEqual([...synced].sort(), ['A', 'B', 'C'])
  assert.deepEqual([...remote.keys()].sort(), ['A', 'B', 'C'])
  assert.deepEqual(mainIds().sort(), ['A', 'B', 'C'])
})

test('a subscription sync retry keeps a resubscribe made after the main profile saved the merge', async t => {
  // The sync removes C and D, and D from the second profile after the main one
  const { store, client, remote, mainIds } = await fixture(t, [channel('A'), channel('C'), channel('D')], [channel('D')])
  for (const id of ['A', 'B']) remote.set(id, remoteChannel(id))
  const dispatch = store.dispatch
  let resubscribed = false
  store.dispatch = async (type, payload) => {
    if (type === 'updateProfileSubscriptionsFromSync' && payload.profileId === 'second' && !resubscribed) {
      resubscribed = true
      await dispatch('addChannelToProfiles', { channel: channel('C'), profileIds: [MAIN_PROFILE_ID, 'second'] })
    }
    return dispatch(type, payload)
  }

  const synced = await sync.syncSubscriptions(client, store, ['A', 'C', 'D'])

  assert.deepEqual([...synced].sort(), ['A', 'B', 'C'])
  assert.deepEqual([...remote.keys()].sort(), ['A', 'B', 'C'])
  assert.deepEqual(mainIds().sort(), ['A', 'B', 'C'])
})

test('editing profile details keeps a channel another window or sync added after the page loaded', async t => {
  const { db, store } = await fixture(t, [channel('A')], [channel('A')])
  const loaded = structuredClone(store.state.profiles.profileList.find(profile => profile._id === 'second'))
  await db.profiles.updateAsync({ _id: 'second' }, { $push: { subscriptions: channel('B') } })

  assert.equal(await store.dispatch('updateProfileDetails', {
    profileId: 'second',
    details: { ...loaded, name: 'Renamed', bgColor: '#123456', textColor: '#abcdef', icon: { type: 'emoji', value: '🎵' } },
  }), true)

  const saved = await db.profiles.findOneAsync({ _id: 'second' })
  assert.deepEqual(saved.subscriptions.map(channel => channel.id), ['A', 'B'])
  assert.deepEqual([saved.name, saved.bgColor, saved.textColor, saved.icon], ['Renamed', '#123456', '#abcdef', { type: 'emoji', value: '🎵' }])
  assert.equal(store.state.profiles.profileList.find(profile => profile._id === 'second').name, 'Renamed')
})

test('removing channels from the primary profile keeps a concurrently added channel and cleans up their download rules', async t => {
  const { db, store, ids, mainIds } = await fixture(t, [channel('A'), channel('B')], [channel('A')])
  await db.profiles.updateAsync({ _id: { $in: [MAIN_PROFILE_ID, 'second'] } }, { $push: { subscriptions: channel('C') } }, { multi: true })
  let rules = JSON.stringify({ A: {}, B: {}, C: {} })
  const dispatch = store.dispatch
  store.dispatch = async (type, payload) => {
    if (type !== 'updateYtDlpAutomaticDownloadRules') return dispatch(type, payload)
    rules = payload(rules)
  }

  await store.dispatch('removeChannelFromProfiles', { channelIds: ['A', 'B'], profileIds: [MAIN_PROFILE_ID, 'second'] })

  assert.deepEqual(await ids(), ['C'])
  assert.deepEqual((await db.profiles.findOneAsync({ _id: 'second' })).subscriptions.map(channel => channel.id), ['C'])
  assert.deepEqual(mainIds(), [])
  assert.deepEqual(JSON.parse(rules), { C: {} })
})

test('adding a channel without a thumbnail to a profile saves it', async t => {
  const { db, store } = await fixture(t, [channel('A')], [])

  await store.dispatch('addChannelToProfiles', { channel: { ...channel('A'), thumbnail: null }, profileIds: ['second'] })

  assert.deepEqual((await db.profiles.findOneAsync({ _id: 'second' })).subscriptions.map(channel => channel.id), ['A'])
})

test('subscribing to a channel another window already saved does not store it twice', async t => {
  const { db, Profiles, ids } = await fixture(t, [], [channel('A')])
  // Both windows' stores lacked the channel, so both save it
  await Profiles.addChannelToProfiles(channel('A'), [MAIN_PROFILE_ID])
  await Profiles.addChannelToProfiles(channel('A'), [MAIN_PROFILE_ID])
  await Profiles.addChannelToProfiles(channel('A'), [MAIN_PROFILE_ID, 'second'])

  assert.deepEqual(await ids(), ['A'])
  assert.deepEqual((await db.profiles.findOneAsync({ _id: 'second' })).subscriptions.map(channel => channel.id), ['A'])
})
