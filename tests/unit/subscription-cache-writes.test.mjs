import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { toRaw } from 'vue'
import { ensureSubscriptionFeedEntryState, keepCachedSubscriptionCollaborations } from '../../src/renderer/helpers/subscription-entries.js'
import { mergeSubscriptionCollaborations, selectSubscriptionCollaborationChecks } from '../../src/renderer/helpers/subscriptionCollaborationChecks.js'
import * as seenData from '../../src/subscriptionSeenVideos.js'
import * as feedState from '../../src/subscriptionFeedState.js'
import { applySubscriptionSeenVideosToCache, applySubscriptionSeenPostsToCache } from '../../src/renderer/helpers/subscription-seen-videos.js'
import { DBActions } from '../../src/constants.js'
import { memoryDatastore } from '../helpers/memory-datastore.mjs'
import { loadElectronDatastoreHandlers } from '../helpers/electron-datastore-handlers.mjs'

// The handlers module imports the platform datastore singleton through a bundler alias.
// Run the actual cache class with an isolated datastore for each interleaving.
const source = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')
const start = source.indexOf('class SubscriptionCache {')
const cacheSource = source.slice(start, source.indexOf('\nclass ', start + 1))
const storeSource = await readFile(new URL('../../src/renderer/store/modules/subscription-cache.js', import.meta.url), 'utf8')
const moduleSource = storeSource.slice(storeSource.indexOf('/**\n * Electron datastore payloads'))
  .replace('export default', 'globalThis.cacheModule =')

for (const [tab, field, cacheKey, update, mark] of [
  ['videos', 'videos', 'videoCache', 'updateVideosByChannelId', 'markSubscriptionVideoAsSeen'],
  ['shorts', 'shorts', 'shortsCache', 'updateShortsByChannelId', 'markSubscriptionVideoAsSeen'],
  ['live', 'liveStreams', 'liveCache', 'updateLiveStreamsByChannelId', 'markSubscriptionVideoAsSeen'],
  ['posts', 'communityPosts', 'postsCache', 'updateCommunityPostsByChannelId', 'markSubscriptionPostAsSeen'],
]) {
  test(`marking ${tab} seen tolerates a malformed persisted feed`, async () => {
    const db = { subscriptionCache: memoryDatastore('subscription-cache') }
    const Cache = vm.runInNewContext(`${cacheSource}\nSubscriptionCache`, { db, ...feedState })
    const idKey = tab === 'posts' ? 'postId' : 'videoId'
    for (const malformed of [{}, 'invalid', 1, true]) {
      await db.subscriptionCache.updateAsync({ _id: 'channel' }, {
        _id: 'channel', [field]: malformed, [`${field}Timestamp`]: new Date(1000),
      }, { upsert: true })
      await Cache.markEntriesAsSeen('channel', tab, [{ [idKey]: 'displayed', isNewInSubscriptionFeed: false }])
      const saved = (await Cache.find())[0]
      assert.deepEqual(saved[field], [])
      assert.equal(new Date(saved[`${field}Timestamp`]).getTime(), 1000)
    }
  })
  for (const bulk of [false, true]) {
    test(`${bulk ? 'bulk' : 'individual'} seen action survives a concurrent ${tab} refresh and sync`, async () => {
      const db = { subscriptionCache: memoryDatastore('subscription-cache') }
      const Cache = vm.runInNewContext(`${cacheSource}\nSubscriptionCache`, { db, ...seenData, ...feedState })
      const idKey = tab === 'posts' ? 'postId' : 'videoId'
      const entriesKey = tab === 'posts' ? 'posts' : 'videos'
      const old = { [idKey]: 'displayed', title: 'Old metadata', isNewInSubscriptionFeed: true }
      const fresh = [
        { ...old, title: 'Fresh metadata' },
        { [idKey]: 'arrived-during-mark', isNewInSubscriptionFeed: true },
      ]
      await Cache[update]('channel', [old], new Date(1000))
      const readNotifications = []
      const context = vm.createContext({
        saveIndexedFeedEntries() {},
        console,
        toRaw,
        ...seenData,
        ...feedState,
        applySubscriptionSeenVideosToCache,
        applySubscriptionSeenPostsToCache,
        withDataScope: (_scope, operation) => operation(),
        markFeedNotificationsRead: seen => { readNotifications.push(seen) },
        DBSubscriptionCacheHandlers: Cache,
      })
      vm.runInContext(moduleSource, context)
      const { actions, mutations, state } = context.cacheModule
      state[cacheKey].channel = { [entriesKey]: [old], timestamp: new Date(1000) }
      let marks = []
      const actionContext = {
        state,
        rootGetters: { getSubscriptionSeenVideos: [] },
        commit: (type, payload) => mutations[type](state, payload),
        dispatch: async (type, payload) => {
          if (type === 'mergeSubscriptionSeenPosts') {
            assert.deepEqual(structuredClone(payload), { posts: [{ postId: 'displayed' }] })
            return
          }
          assert.equal(type, 'mergeSubscriptionSeenVideos')
          marks = seenData.mergeSubscriptionSeenVideos(marks,
            payload.videos.map(video => ({ ...video, seenAt: 3000 })))
        },
      }
      // The database receives the refresh before its acknowledgement reaches
      // the renderer. The clicked card still carries the earlier timestamp.
      await Cache[update]('channel', fresh, new Date(2000))
      await (bulk
        ? actions.markSubscriptionEntriesAsSeen(actionContext, { tab, channelIds: ['channel'] })
        : actions[mark](actionContext, 'displayed'))
      assert.equal(old.isNewInSubscriptionFeed, false, 'feed cards retaining the original object must update too')
      // Its notification is news the user has seen now.
      assert.deepEqual(readNotifications.map(seen => [...seen.videoIds ?? [], ...seen.postIds ?? []]), [['displayed']])
      // A delayed refresh reply must not restore the dismissed card.
      const mutation = {
        videos: 'updateVideoCacheByChannel',
        shorts: 'updateShortsCacheByChannel',
        live: 'updateLiveCacheByChannel',
        posts: 'updatePostsCacheByChannel'
      }[tab]
      mutations[mutation](state, { channelId: 'channel', entries: fresh, timestamp: new Date(2000) })
      const saved = (await Cache.find())[0]
      assert.deepEqual(saved[field].map(entry => entry.isNewInSubscriptionFeed), [false, true])
      assert.equal(saved[field][0].title, 'Fresh metadata')
      assert.equal(new Date(saved[`${field}Timestamp`]).getTime(), 2000)
      assert.deepEqual(state[cacheKey].channel[entriesKey].map(entry => entry.isNewInSubscriptionFeed), [false, true])
      if (tab !== 'posts') {
        // Replay the uploaded marks on another device with its own stale feed.
        const remote = applySubscriptionSeenVideosToCache({ channel: { videos: fresh } }, marks)
        assert.deepEqual(remote.channel.videos.map(entry => entry.isNewInSubscriptionFeed), [false, true])
      }
      // A response already computed before the click can arrive after it too.
      await Cache[update]('channel', fresh, new Date(4000))
      assert.deepEqual((await Cache.find())[0][field].map(entry => entry.isNewInSubscriptionFeed), [false, true])
    })
  }
}

for (const idKey of ['videoId', 'postId']) {
  test(`malformed persisted ${idKey} feed does not prevent refresh`, () => {
    const incoming = [{ [idKey]: 'new', isNewInSubscriptionFeed: true }]
    for (const previous of [{}, 'invalid', 1, true, null, undefined]) {
      assert.equal(feedState.preserveSubscriptionSeenEntries(incoming, previous, idKey), incoming)
    }
  })
  test(`missing ${idKey} cannot dismiss an unrelated feed entry`, () => {
    const incoming = [{ isNewInSubscriptionFeed: true }, { [idKey]: '', isNewInSubscriptionFeed: true }]
    const old = incoming.map(entry => ({ ...entry, isNewInSubscriptionFeed: false }))
    assert.equal(feedState.preserveSubscriptionSeenEntries(incoming, old, idKey), incoming)
  })
}

test('duplicate and absent seen marks do not rewrite the persisted feed', async () => {
  const db = { subscriptionCache: memoryDatastore('subscription-cache') }
  const Cache = vm.runInNewContext(`${cacheSource}\nSubscriptionCache`, { db, ...feedState })
  const entry = { videoId: 'seen', isNewInSubscriptionFeed: false }
  await Cache.updateVideosByChannelId('channel', [entry], new Date(1000))
  let writes = 0
  // Seen marks write the changed documents through replaceManyAsync
  const replaceMany = db.subscriptionCache.replaceManyAsync.bind(db.subscriptionCache)
  db.subscriptionCache.replaceManyAsync = (docs, ...args) => { writes += docs.length; return replaceMany(docs, ...args) }
  await Cache.markEntriesAsSeen('channel', 'videos', [entry])
  await Cache.markEntriesAsSeen('channel', 'videos', [{ ...entry, videoId: 'absent' }])
  assert.equal(writes, 0)
})

test('a stale members-only seen action leaves a newly public upload new', async () => {
  const db = { subscriptionCache: memoryDatastore('subscription-cache') }
  const Cache = vm.runInNewContext(`${cacheSource}\nSubscriptionCache`, { db, ...feedState })
  const privateVideo = { videoId: 'video', isMembersOnly: true, isNewInSubscriptionFeed: false }
  await Cache.updateVideosByChannelId('channel', [privateVideo], new Date(1000))
  const publicVideo = { ...privateVideo, isMembersOnly: false, isNewInSubscriptionFeed: true }
  await Cache.updateVideosByChannelId('channel', [publicVideo], new Date(2000))
  await Cache.markEntriesAsSeen('channel', 'videos', [privateVideo])
  assert.equal((await Cache.find())[0].videos[0].isNewInSubscriptionFeed, true)
  await Cache.markEntriesAsSeen('channel', 'videos', [{ ...publicVideo, isNewInSubscriptionFeed: false }])
  assert.equal((await Cache.find())[0].videos[0].isNewInSubscriptionFeed, false)
})

for (const enrichmentFirst of [false, true]) {
  test(`Shorts refresh preserves new entries when enrichment starts ${enrichmentFirst ? 'first' : 'second'}`, async () => {
    const db = { subscriptionCache: memoryDatastore('subscription-cache') }
    const Cache = vm.runInNewContext(`${cacheSource}\nSubscriptionCache`, { db, ...feedState })
    await Cache.updateShortsByChannelId('channel', [{ videoId: 'old', title: 'Old title' }], new Date(1000))

    const refresh = () => Cache.updateShortsByChannelId('channel', [
      { videoId: 'old', title: 'Refreshed title' },
      { videoId: 'new', title: 'New title' },
    ], new Date(2000))
    const enrich = () => Cache.updateShortsWithChannelPageShortsByChannelId('channel', [
      { videoId: 'old', title: 'Enriched title', viewCount: 2000 },
    ])
    const first = enrichmentFirst ? enrich() : refresh()
    // Let the first read enter the datastore's queue before starting the other writer.
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.all([first, enrichmentFirst ? refresh() : enrich()])

    const result = await db.subscriptionCache.findOneAsync({ _id: 'channel' })
    assert.deepEqual(result.shorts.map(video => video.videoId), ['old', 'new'])
    assert.equal(new Date(result.shortsTimestamp).getTime(), 2000)
    assert.equal(result.shorts[0].title, enrichmentFirst ? 'Refreshed title' : 'Enriched title')
  })
}

for (const delayDatabaseReply of [false, true]) {
  test(`a premiere update cannot overwrite a full refresh when its database ${delayDatabaseReply ? 'reply' : 'write'} arrives late`, async () => {
    const db = { subscriptionCache: memoryDatastore('subscription-cache') }
    const Cache = vm.runInNewContext(`${cacheSource}\nSubscriptionCache`, { db, ...feedState })
    const cachedVideos = [{ videoId: 'premiere', viewCount: 1000, isNewInSubscriptionFeed: false }]
    await Cache.updateVideosByChannelId('channel', cachedVideos, new Date(1000))

    let releasePremiere
    let signalWaiting
    const waiting = new Promise(resolve => { signalWaiting = resolve })
    const resume = new Promise(resolve => { releasePremiere = resolve })
    const context = vm.createContext({
      saveIndexedFeedEntries() {},
      console,
      toRaw,
      ...feedState,
      ensureSubscriptionFeedEntryState,
      keepCachedSubscriptionCollaborations,
      DBSubscriptionCacheHandlers: {
        async updateVideosByChannelId(channelId, videos, timestamp) {
          if (timestamp.getTime() !== 1000) {
            return Cache.updateVideosByChannelId(channelId, videos, timestamp)
          }
          // Model an IPC acknowledgement delayed until after a newer refresh,
          // and the inverse order where the old write itself reaches the datastore late.
          if (delayDatabaseReply) {
            const result = await Cache.updateVideosByChannelId(channelId, videos, timestamp)
            signalWaiting()
            await resume
            return result
          }
          signalWaiting()
          await resume
          return Cache.updateVideosByChannelId(channelId, videos, timestamp)
        }
      }
    })
    vm.runInContext(moduleSource, context)
    const { actions, mutations, state } = context.cacheModule
    state.videoCache.channel = { videos: cachedVideos, timestamp: new Date(1000) }
    const actionContext = {
      state,
      rootGetters: { getHistoryCacheById: {} },
      commit(type, payload) { mutations[type](state, payload) }
    }
    const premiereUpdate = actions.updateSubscriptionVideosCacheByChannel(actionContext, {
      channelId: 'channel',
      videos: [{ ...cachedVideos[0], viewCount: 2500 }],
      timestamp: new Date(1000)
    })
    await waiting

    const refreshedVideos = [
      { videoId: 'premiere', viewCount: 3000, isNewInSubscriptionFeed: false },
      { videoId: 'new-video', isNewInSubscriptionFeed: true }
    ]
    const refresh = actions.updateSubscriptionVideosCacheByChannel(actionContext, {
      channelId: 'channel', videos: refreshedVideos, timestamp: new Date(2000)
    })
    releasePremiere()
    await Promise.all([premiereUpdate, refresh])

    assert.equal(state.videoCache.channel.videos, refreshedVideos)
    assert.equal(state.videoCache.channel.timestamp.getTime(), 2000)
    const persisted = await db.subscriptionCache.findOneAsync({ _id: 'channel' })
    assert.deepEqual(persisted.videos, refreshedVideos)
    assert.equal(new Date(persisted.videosTimestamp).getTime(), 2000)
  })
}

test('a collaboration check is stored with its time, survives uploads writes from this and other windows, and stays scheduled after a reload', async () => {
  const db = { subscriptionCache: memoryDatastore('subscription-cache') }
  const Cache = vm.runInNewContext(`${cacheSource}\nSubscriptionCache`, { db, ...feedState })
  const upload = { videoId: 'upload', isNewInSubscriptionFeed: false }
  await Cache.updateVideosByChannelId('channel', [upload], new Date(1000))
  const checkWrite = Promise.withResolvers()
  let checkWriting
  const checkWaiting = new Promise(resolve => { checkWriting = resolve })
  const context = vm.createContext({
    saveIndexedFeedEntries() {},
    console,
    toRaw,
    ...feedState,
    ensureSubscriptionFeedEntryState,
    keepCachedSubscriptionCollaborations,
    mergeSubscriptionCollaborations,
    DBSubscriptionCacheHandlers: {
      find: () => Cache.find(),
      async updateVideosByChannelId(...args) {
        // The check's write is slow to cross IPC
        if (args[3] !== undefined) {
          checkWriting()
          await checkWrite.promise
        }
        return Cache.updateVideosByChannelId(...args)
      },
    },
  })
  vm.runInContext(moduleSource, context)
  const { actions, mutations, state } = context.cacheModule
  state.videoCache.channel = { videos: [upload], timestamp: new Date(1000) }
  // Cached entries exist only once the cache loaded
  state.subscriptionCacheReady = true
  const rootGetters = { getHistoryCacheById: {}, getIncludeSubscriptionCollaborations: true }
  const actionContext = { state, rootGetters, commit: (type, payload) => mutations[type](state, payload) }

  const check = actions.updateSubscriptionCollaborationsByChannel(actionContext, {
    channelId: 'channel',
    collaborations: [{ videoId: 'collaboration', isCollaboration: true }],
  })
  await checkWaiting
  const refresh = actions.updateSubscriptionVideosCacheByChannel(actionContext, {
    channelId: 'channel',
    videos: [{ videoId: 'new-upload', isNewInSubscriptionFeed: true }, upload],
    timestamp: new Date(2000),
  })
  checkWrite.resolve()
  const [stored] = await Promise.all([check, refresh])

  assert.deepEqual(stored.map(video => video.videoId), ['upload', 'collaboration'])
  const ids = ['new-upload', 'upload', 'collaboration']
  assert.deepEqual(state.videoCache.channel.videos.map(video => video.videoId), ids)
  const persisted = await db.subscriptionCache.findOneAsync({ _id: 'channel' })
  assert.deepEqual(persisted.videos.map(video => video.videoId), ids)
  assert.equal(new Date(persisted.videosTimestamp).getTime(), 2000)
  const checkedAt = state.videoCache.channel.collaborationsCheckedAt
  assert.equal(typeof checkedAt, 'number')
  assert.equal(persisted.collaborationsCheckedAt, checkedAt)

  // Another window that has not received the check yet stores its uploads
  const otherWindow = { channelId: 'channel', field: 'videos', entries: [{ videoId: 'other-upload' }, upload], timestamp: new Date(2500) }
  await Cache.updateFeeds([otherWindow])
  const kept = ['other-upload', 'upload', 'collaboration']
  assert.deepEqual((await db.subscriptionCache.findOneAsync({ _id: 'channel' })).videos.map(video => video.videoId), kept)
  assert.deepEqual(otherWindow.entries.map(video => video.videoId), kept, 'the other windows are sent the stored collaborations')
  // A premiere poll updates the state of a stored collaboration
  const live = { videoId: 'collaboration', isCollaboration: true, liveNow: true }
  await Cache.updateFeeds([{ ...otherWindow, entries: [...otherWindow.entries.slice(0, 2), live, { videoId: 'unknown', isCollaboration: true }] }])
  assert.deepEqual((await db.subscriptionCache.findOneAsync({ _id: 'channel' })).videos.map(video => [video.videoId, video.liveNow]),
    [['other-upload', undefined], ['upload', undefined], ['collaboration', true]])
  // Another window's earlier check arrives late
  assert.deepEqual(structuredClone(await Cache.updateFeeds([{ ...otherWindow, entries: [], collaborationsCheckedAt: checkedAt - 1 }])), [false])
  assert.equal((await db.subscriptionCache.findOneAsync({ _id: 'channel' })).collaborationsCheckedAt, checkedAt)

  state.videoCache = {}
  await actions.grabAllSubscriptions({
    state,
    rootState: { profiles: { profilesLoaded: true } },
    rootGetters: { getAllRootSubscriptions: [{ id: 'channel' }] },
    commit: (type, payload) => mutations[type](state, payload),
  })
  assert.equal(state.videoCache.channel.collaborationsCheckedAt, checkedAt)
  assert.deepEqual(selectSubscriptionCollaborationChecks([{ id: 'channel' }], state.videoCache, checkedAt + 60_000), [])

  // Without the setting, the collaborations are dropped and checked again once it is back on
  rootGetters.getIncludeSubscriptionCollaborations = false
  await actions.updateSubscriptionVideosCacheByChannel(actionContext, { channelId: 'channel', videos: [upload], timestamp: new Date(3000) })
  assert.equal((await db.subscriptionCache.findOneAsync({ _id: 'channel' })).collaborationsCheckedAt, null)
  assert.deepEqual(selectSubscriptionCollaborationChecks([{ id: 'channel' }], state.videoCache, checkedAt + 60_000), [{ id: 'channel' }])
  assert.equal(await actions.updateSubscriptionCollaborationsByChannel(actionContext, { channelId: 'channel', collaborations: [] }), null)
})

test('loading persisted video caches supplies feed markers without changing known seen state or embedded videos', async () => {
  const entries = [
    { videoId: 'unmarked' },
    { videoId: 'seen', isNewInSubscriptionFeed: false },
    { videoId: 'new', isNewInSubscriptionFeed: true },
  ]
  const embedded = { videoId: 'embedded' }
  const context = vm.createContext({
    saveIndexedFeedEntries() {},
    console,
    DBSubscriptionCacheHandlers: {
      find: async () => [{
        _id: 'channel',
        videos: entries,
        shorts: entries,
        liveStreams: entries,
        communityPosts: [{ postId: 'post', postContent: { type: 'video', content: embedded } }],
      }],
    },
  })
  vm.runInContext(moduleSource, context)
  const { actions, mutations, state } = context.cacheModule
  await actions.grabAllSubscriptions({
    rootState: { profiles: { profilesLoaded: true } },
    rootGetters: { getAllRootSubscriptions: [{ id: 'channel' }] },
    commit: (type, payload) => mutations[type](state, payload),
  })
  for (const key of ['videoCache', 'shortsCache', 'liveCache']) {
    assert.deepEqual(structuredClone(state[key].channel.videos), [
      { videoId: 'unmarked', isNewInSubscriptionFeed: false }, entries[1], entries[2],
    ])
  }
  assert.equal(state.postsCache.channel.posts[0].postContent.content.isNewInSubscriptionFeed, undefined)
})

test('clearing cached channels lets closed-app refreshes queue their unchanged feeds again', async () => {
  const forgotten = []
  const context = vm.createContext({
    saveIndexedFeedEntries() {},
    console,
    toRaw,
    ...seenData,
    ...feedState,
    applySubscriptionSeenVideosToCache,
    applySubscriptionSeenPostsToCache,
    DBSubscriptionCacheHandlers: { deleteMultipleChannels: async () => {}, deleteAll: async () => {} },
    forgetAndroidSubscriptionRefreshFingerprints: async channelIds => { forgotten.push(channelIds) },
  })
  vm.runInContext(moduleSource, context)
  const { actions } = context.cacheModule
  await actions.clearSubscriptionsCacheForManyChannels({ commit() {} }, ['UCremoved'])
  await actions.clearSubscriptionsCache({ commit() {} })
  assert.deepEqual(forgotten, [['UCremoved'], undefined])
})

test('a failed closed-app fingerprint reset keeps the cache so clearing it can be retried', async () => {
  const deleted = []
  const commits = []
  const context = vm.createContext({
    saveIndexedFeedEntries() {},
    console: { ...console, error() {} },
    toRaw,
    ...seenData,
    ...feedState,
    applySubscriptionSeenVideosToCache,
    applySubscriptionSeenPostsToCache,
    DBSubscriptionCacheHandlers: {
      deleteMultipleChannels: async channelIds => { deleted.push(channelIds) },
      deleteAll: async () => { deleted.push('all') },
    },
    forgetAndroidSubscriptionRefreshFingerprints: async () => { throw new Error('Unable to reset fingerprints') },
  })
  vm.runInContext(moduleSource, context)
  const commit = name => { commits.push(name) }
  await context.cacheModule.actions.clearSubscriptionsCacheForManyChannels({ commit }, ['UCremoved'])
  assert.equal(await context.cacheModule.actions.clearSubscriptionsCache({ commit }), false)
  assert.deepEqual(deleted, [])
  assert.deepEqual(commits, [])
})

test('a refresh stores many channel feeds in one transaction and keeps their other feeds', async () => {
  const db = { subscriptionCache: memoryDatastore('subscription-cache') }
  const Cache = vm.runInNewContext(`${cacheSource}\nSubscriptionCache`, { db, ...feedState })
  await Cache.updateShortsByChannelId('a', [{ videoId: 'short' }], new Date(1000))
  await Cache.updateVideosByChannelId('b', [{ videoId: 'newer' }], new Date(3000))
  const replaced = []
  const replaceMany = db.subscriptionCache.replaceManyAsync.bind(db.subscriptionCache)
  db.subscriptionCache.replaceManyAsync = docs => {
    replaced.push(docs.map(doc => doc._id))
    return replaceMany(docs)
  }
  const applied = await Cache.updateFeeds([
    { channelId: 'a', field: 'videos', entries: [{ videoId: 'a1' }], timestamp: new Date(2000) },
    { channelId: 'b', field: 'videos', entries: [{ videoId: 'stale' }], timestamp: new Date(2000) },
    { channelId: 'c', field: 'liveStreams', entries: [{ videoId: 'live' }], timestamp: new Date(2000) },
  ])
  assert.deepEqual(structuredClone(applied), [true, false, true])
  assert.deepEqual(structuredClone(replaced), [['a', 'c']])
  const docs = Object.fromEntries((await Cache.find()).map(doc => [doc._id, doc]))
  assert.deepEqual(structuredClone(docs.a.shorts.map(video => video.videoId)), ['short'])
  assert.deepEqual(structuredClone(docs.a.videos.map(video => video.videoId)), ['a1'])
  assert.equal(new Date(docs.a.videosTimestamp).getTime(), 2000)
  assert.deepEqual(structuredClone(docs.b.videos.map(video => video.videoId)), ['newer'])
  assert.deepEqual(structuredClone(docs.c.liveStreams.map(video => video.videoId)), ['live'])
  assert.throws(() => Cache.updateFeeds([{ channelId: 'a', field: 'posts', entries: [], timestamp: new Date() }]), /Unknown subscription feed/)
})

test('feed writes queued while one crosses IPC go together in the next request', async () => {
  const requests = []
  let release
  const { subscriptionCache: Cache } = loadElectronDatastoreHandlers({
    window: {
      ftElectron: {
        dbSubscriptionCache: (action, [data]) => new Promise(resolve => {
          requests.push({ action, data })
          release = () => resolve(data.map(() => true))
        }),
      },
    },
  })
  const first = Cache.updateVideosByChannelId('a', [{ videoId: 'a1' }], new Date(1000))
  await Promise.resolve()
  assert.equal(requests.length, 1)
  const later = [
    Cache.updateShortsByChannelId('b', [], new Date(1000)),
    Cache.updateLiveStreamsByChannelId('c', [], new Date(1000)),
    Cache.updateCommunityPostsByChannelId('d', [], new Date(1000)),
  ]
  release()
  assert.equal(await first, true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(requests.length, 2)
  assert.ok(requests.every(({ action }) => action === 'updateFeeds'))
  assert.deepEqual(structuredClone(requests[0].data.map(({ channelId, field }) => [channelId, field])), [['a', 'videos']])
  assert.deepEqual(structuredClone(requests[1].data.map(({ channelId, field }) => [channelId, field])),
    [['b', 'shorts'], ['c', 'liveStreams'], ['d', 'communityPosts']])
  release()
  assert.deepEqual(structuredClone(await Promise.all(later)), [true, true, true])
})

test('cache requests keep their order around batched feed writes', async () => {
  const requests = []
  const pending = []
  const { subscriptionCache: Cache } = loadElectronDatastoreHandlers({
    window: {
      ftElectron: {
        dbSubscriptionCache: (action, data) => new Promise(resolve => {
          requests.push(action === 'updateFeeds' ? data[0].map(({ channelId }) => channelId) : action)
          pending.push(() => resolve(action === 'updateFeeds' ? data[0].map(() => true) : null))
        }),
      },
    },
  })
  const settle = () => new Promise(resolve => setImmediate(resolve))

  const writes = [Cache.updateVideosByChannelId('a', [], new Date(1000))]
  await settle()
  // While the first write crosses IPC: a write, a deletion, then another write.
  writes.push(Cache.updateVideosByChannelId('b', [], new Date(1000)))
  const deletion = Cache.deleteAll()
  writes.push(Cache.updateVideosByChannelId('c', [], new Date(1000)))
  while (pending.length > 0) {
    pending.shift()()
    await settle()
  }
  await Promise.all([...writes, deletion])

  assert.deepEqual(structuredClone(requests), [['a'], ['b'], DBActions.GENERAL.DELETE_ALL, ['c']])
})

test('the cache loads from each channel\'s stored JSON text, including dates saved by older versions', async t => {
  const store = memoryDatastore('subscription-cache')
  t.after(() => store.driver.close())
  await store.insertAsync([
    { _id: 'legacy', videos: [{ videoId: 'a', title: 'Mentions "$$date" in text' }], videosTimestamp: new Date(1000) },
    { _id: 'current', shorts: [], shortsTimestamp: new Date(2000).toISOString() },
  ])
  const Cache = vm.runInNewContext(`${cacheSource}\nSubscriptionCache`, { db: { subscriptionCache: store }, ...feedState })

  const { subscriptionCache: Bridge } = loadElectronDatastoreHandlers({
    // The copy across IPC.
    window: { ftElectron: { dbSubscriptionCache: async () => structuredClone(await Cache._findSerialized()) } },
  })

  const loaded = await Bridge.find()
  assert.deepEqual(JSON.parse(JSON.stringify(loaded)), JSON.parse(JSON.stringify(await Cache.find())))
  assert.equal(new Date(loaded.find(({ _id }) => _id === 'legacy').videosTimestamp).getTime(), 1000)
  assert.equal(typeof loaded.find(({ _id }) => _id === 'legacy').videosTimestamp.getTime, 'function')
})

test('marking many channel feeds seen is one write', async () => {
  const db = { subscriptionCache: memoryDatastore('subscription-cache') }
  const Cache = vm.runInNewContext(`${cacheSource}\nSubscriptionCache`, { db, ...feedState })
  for (const channelId of ['a', 'b', 'c']) {
    await Cache.updateVideosByChannelId(channelId, [{ videoId: `${channelId}-video`, isNewInSubscriptionFeed: true }], new Date(1000))
  }
  const replaced = []
  const replaceMany = db.subscriptionCache.replaceManyAsync.bind(db.subscriptionCache)
  db.subscriptionCache.replaceManyAsync = docs => {
    replaced.push(docs.map(doc => doc._id))
    return replaceMany(docs)
  }
  await Cache.markEntriesAsSeenMany([
    { channelId: 'a', tab: 'videos', entries: [{ videoId: 'a-video', isNewInSubscriptionFeed: false }] },
    { channelId: 'b', tab: 'videos', entries: [{ videoId: 'absent', isNewInSubscriptionFeed: false }] },
    { channelId: 'c', tab: 'videos', entries: [{ videoId: 'c-video', isNewInSubscriptionFeed: false }] },
  ])
  assert.deepEqual(structuredClone(replaced), [['a', 'c']])
  const docs = Object.fromEntries((await Cache.find()).map(doc => [doc._id, doc.videos[0].isNewInSubscriptionFeed]))
  assert.deepEqual(docs, { a: false, b: true, c: false })
})

for (const deletion of ['deleteAll', 'deleteMultipleChannels']) {
  test(`${deletion} during a refresh is not undone by the refresh write`, async () => {
    const db = { subscriptionCache: memoryDatastore('subscription-cache') }
    const Cache = vm.runInNewContext(`${cacheSource}\nSubscriptionCache`, { db, ...feedState })
    await Cache.updateFeeds([
      { channelId: 'channel', field: 'videos', entries: [{ videoId: 'old' }], timestamp: new Date(1000) },
      { channelId: 'channel', field: 'shorts', entries: [{ videoId: 'short' }], timestamp: new Date(1000) },
    ])

    // Hold the refresh between reading the channel and writing it back.
    let releaseRead
    const read = new Promise(resolve => { releaseRead = resolve })
    const findAsync = db.subscriptionCache.findAsync.bind(db.subscriptionCache)
    db.subscriptionCache.findAsync = async (...args) => {
      const docs = await findAsync(...args)
      await read
      return docs
    }
    const refresh = Cache.updateFeeds([{ channelId: 'channel', field: 'videos', entries: [{ videoId: 'new' }], timestamp: new Date(2000) }])
    await new Promise(resolve => setImmediate(resolve))
    const removal = deletion === 'deleteAll' ? Cache.deleteAll() : Cache.deleteMultipleChannels(['channel'])
    releaseRead()
    db.subscriptionCache.findAsync = findAsync
    await Promise.all([refresh, removal])

    assert.deepEqual(await Cache.find(), [])
  })
}

for (const [description, profilesLoaded, storedSubscriptions, removed] of [
  ['removes unsubscribed channels when profiles loaded', true, [], ['channel']],
  ['keeps unsubscribed channels when profiles failed to load', false, [], []],
  // Another window subscribed and cached the feed before this window received the profile change.
  ['keeps channels that another window just subscribed to', true, [{ id: 'channel' }], []],
]) {
  test(`loading the cache ${description}`, async () => {
    const entry = { _id: 'channel', videos: [{ videoId: 'video' }], videosTimestamp: new Date(1000) }
    const context = vm.createContext({
      saveIndexedFeedEntries() {},
      console: { error() {} },
      toRaw,
      ...seenData,
      ...feedState,
      applySubscriptionSeenVideosToCache,
      applySubscriptionSeenPostsToCache,
      MAIN_PROFILE_ID: 'allChannels',
      DBProfileHandlers: { find: async () => [{ _id: 'allChannels', subscriptions: storedSubscriptions }] },
      DBSubscriptionCacheHandlers: { find: async () => [entry] },
    })
    vm.runInContext(moduleSource, context)
    const dispatched = []
    const committed = []
    await context.cacheModule.actions.grabAllSubscriptions({
      commit: (type, payload) => committed.push([type, payload]),
      dispatch: (...args) => dispatched.push(args),
      // A failed profile load leaves only the default main profile, without subscriptions.
      rootState: { profiles: { profilesLoaded } },
      rootGetters: { getAllRootSubscriptions: [] },
    })
    assert.deepEqual(structuredClone(dispatched), removed.length > 0 ? [['clearSubscriptionsCacheForManyChannels', removed]] : [])
    if (storedSubscriptions.length > 0) {
      const caches = committed.find(([type]) => type === 'setCaches')[1]
      assert.equal(caches.videos.channel.videos[0].videoId, 'video', 'the new subscription feed loads')
    }
  })
}

test('a failed startup cache load can be retried, and a failed reload keeps the loaded cache', async () => {
  let failure = new Error('Database unavailable')
  const context = vm.createContext({
    saveIndexedFeedEntries() {},
    console: { error() {} },
    DBSubscriptionCacheHandlers: {
      find: async () => {
        if (failure) throw failure
        return [{ _id: 'channel', videos: [{ videoId: 'video' }], videosTimestamp: new Date(1000) }]
      },
      findStartupSnapshot: async () => [{ _id: 'channel', videos: [{ videoId: 'newest' }], videosTimestamp: new Date(1000) }],
    },
  })
  vm.runInContext(moduleSource, context)
  const { actions, mutations, state } = context.cacheModule
  const actionContext = {
    state,
    rootState: { profiles: { profilesLoaded: true } },
    rootGetters: { getAllRootSubscriptions: [{ id: 'channel' }] },
    commit: (type, payload) => mutations[type](state, payload),
  }

  await actions.grabAllSubscriptions(actionContext)
  assert.equal(state.subscriptionCacheReady, false)
  assert.equal(state.subscriptionCacheLoadFailed, true)

  failure = null
  const retry = actions.grabAllSubscriptions(actionContext)
  // The error stays until the retry succeeds
  assert.equal(state.subscriptionCacheLoadFailed, true)
  await retry
  assert.equal(state.subscriptionCacheReady, true)
  assert.equal(state.subscriptionCacheLoadFailed, false)
  assert.equal(state.videoCache.channel.videos[0].videoId, 'video')

  failure = new Error('Database unavailable')
  await actions.grabAllSubscriptions(actionContext)
  assert.equal(state.subscriptionCacheReady, true)
  assert.equal(state.subscriptionCacheLoadFailed, false)
  assert.equal(state.videoCache.channel.videos[0].videoId, 'video')

  // A failed full read after the startup snapshot offers the retry and keeps showing the snapshot
  await actions.grabAllSubscriptions(actionContext, { useStartupSnapshot: true })
  assert.equal(state.subscriptionCachePartial, true)
  await actions.grabAllSubscriptions(actionContext)
  assert.equal(state.subscriptionCacheLoadFailed, true)
  assert.equal(state.videoCache.channel.videos[0].videoId, 'newest')
  failure = null
  await actions.grabAllSubscriptions(actionContext)
  assert.equal(state.subscriptionCachePartial, false)
  assert.equal(state.subscriptionCacheLoadFailed, false)
  assert.equal(state.videoCache.channel.videos[0].videoId, 'video')
})

test('a channel page write in a separate profile keeps the shared feed state of a video only that profile watched', async () => {
  const written = []
  const context = vm.createContext({
    saveIndexedFeedEntries() {},
    console,
    toRaw,
    ...feedState,
    ensureSubscriptionFeedEntryState,
    keepCachedSubscriptionCollaborations,
    DBSubscriptionCacheHandlers: { async updateVideosByChannelId(_channelId, videos) { written.push(videos) } },
  })
  vm.runInContext(moduleSource, context)
  const { actions, mutations, state } = context.cacheModule
  state.videoCache.channel = { videos: [{ videoId: 'video', isNewInSubscriptionFeed: true, arrivedNewInSubscriptionFeed: true }], timestamp: new Date(1000) }
  await actions.updateSubscriptionVideosCacheByChannel({
    state,
    rootGetters: { getActiveDataScope: 'separate', getHistoryCacheById: { video: { isWatched: true } }, getIncludeSubscriptionCollaborations: false },
    commit: (type, payload) => mutations[type](state, payload),
  }, { channelId: 'channel', videos: [{ videoId: 'video' }], timestamp: new Date(1000) })

  const [cached] = state.videoCache.channel.videos
  assert.deepEqual([feedState.isNewInFeedScope(cached, null), feedState.isNewInFeedScope(cached, 'separate')], [true, false])
  assert.ok(!('subscriptionFeedScope' in written[0][0]))
})

for (const [name, partialCache] of [
  ['leaves the startup snapshot', true],
  ['leaves no cache after the startup read failed too', false],
]) {
  test(`a collaboration check stores nothing while a failed full cache read ${name}`, async () => {
    const writes = []
    const context = vm.createContext({
      saveIndexedFeedEntries() {},
      console: { ...console, error() {} },
      toRaw,
      ...feedState,
      ensureSubscriptionFeedEntryState,
      keepCachedSubscriptionCollaborations,
      mergeSubscriptionCollaborations,
      DBSubscriptionCacheHandlers: {
        async updateVideosByChannelId(...args) { writes.push(args) },
      },
    })
    vm.runInContext(moduleSource, context)
    const { actions, mutations, state } = context.cacheModule
    // The snapshot holds only the channel's newest upload of many.
    if (partialCache) {
      state.videoCache.channel = { videos: [{ videoId: 'newest', isNewInSubscriptionFeed: false }], timestamp: new Date(1000) }
    }
    state.subscriptionCacheReady = partialCache
    state.subscriptionCachePartial = partialCache
    const rootGetters = { getHistoryCacheById: {}, getIncludeSubscriptionCollaborations: true }
    const actionContext = { state, rootGetters, commit: (type, payload) => mutations[type](state, payload) }
    // The full read fails and leaves the snapshot.
    actionContext.dispatch = (type, payload) => type === 'grabAllSubscriptions'
      ? Promise.resolve()
      : actions[type](actionContext, payload)

    await assert.rejects(actions.updateSubscriptionCollaborationsByChannel(actionContext, {
      channelId: 'channel',
      collaborations: [{ videoId: 'collaboration', isCollaboration: true }],
    }))
    assert.deepEqual(writes, [])
  })
}

test('a feed refresh keeps the cached uploads older than the ones it returns, as the store and other windows do', async () => {
  const db = { subscriptionCache: memoryDatastore('subscription-cache') }
  const Cache = vm.runInNewContext(`${cacheSource}\nSubscriptionCache`, { db, ...feedState })
  const windowStore = () => {
    const context = vm.createContext({ console, toRaw, ...feedState })
    vm.runInContext(moduleSource, context)
    return context.cacheModule
  }
  const writer = windowStore()
  const other = windowStore()
  const write = async (field, mutation, cacheKey, entries, timestamp, extra = {}) => {
    const update = { channelId: 'channel', field, entries, timestamp: new Date(timestamp), ...extra }
    const replacements = []
    await Cache.updateFeeds([update], replacement => replacements.push(replacement))
    // The window that wrote the feed keeps the same older uploads, and the
    // others store the entries that the datastore broadcasts
    writer.mutations[mutation](writer.state, update)
    other.mutations[mutation](other.state, { ...update, entries: replacements[0].stored, stored: true })
    const stored = (await db.subscriptionCache.findOneAsync({ _id: 'channel' }))[field]
    assert.deepEqual(writer.state[cacheKey].channel.videos, stored, 'the window that wrote the feed keeps what the datastore stored')
    assert.deepEqual(other.state[cacheKey].channel.videos, stored, 'other windows keep what the datastore stored')
    return stored
  }
  const video = (videoId, extra = {}) => ({ videoId, title: `${videoId} title`, isNewInSubscriptionFeed: false, ...extra })

  await write('videos', 'updateVideoCacheByChannel', 'videoCache', [
    video('upcoming', { isUpcoming: true }),
    video('newer'),
    video('deleted'),
    video('middle'),
    video('kept', { viewCount: 10, isNewInSubscriptionFeed: true }),
    video('older'),
    video('ended-stream', { liveNow: true }),
    video('collaboration', { isCollaboration: true }),
  ], 1000, { collaborationsCheckedAt: 1000 })

  // The next refresh returns only the newest uploads, with updated details
  const stored = await write('videos', 'updateVideoCacheByChannel', 'videoCache', [
    video('newest', { isNewInSubscriptionFeed: true }),
    video('newer', { title: 'Renamed', viewCount: 50, published: 2000 }),
    video('middle'),
    video('collaboration', { isCollaboration: true }),
  ], 2000, { collaborationsCheckedAt: 2000 })
  assert.deepEqual(stored.map(entry => entry.videoId), ['newest', 'newer', 'middle', 'kept', 'older', 'collaboration'],
    'the deleted upload between returned ones, the upcoming one and the stream are dropped, and collaborations follow the uploads')
  assert.equal(stored[1].title, 'Renamed', 'a returned upload replaces its cached details')
  assert.equal(stored[1].viewCount, 50)
  assert.equal(stored[3].isNewInSubscriptionFeed, true, 'a kept upload keeps its state')
  assert.deepEqual(stored.map(entry => entry.lastListedAt), [undefined, undefined, undefined, 1000, 1000, undefined],
    'kept uploads record when a refresh last listed them')

  // A window that missed a write still ends up with what the datastore stored
  other.state.videoCache.channel.videos.push(video('missed'))
  const shorter = await write('videos', 'updateVideoCacheByChannel', 'videoCache', [video('newest')], 2500, { collaborationsCheckedAt: 2500 })
  assert.deepEqual(shorter.map(entry => [entry.videoId, entry.lastListedAt]),
    [['newest', undefined], ['newer', 2000], ['middle', 2000], ['kept', 1000], ['older', 1000]])

  // A refresh that no longer reaches back to the cached uploads keeps them all, up to the cap
  const many = Array.from({ length: feedState.MAX_CACHED_FEED_UPLOADS }, (_, index) => video(`short-${index}`, { published: 1000 - index }))
  await write('shorts', 'updateShortsCacheByChannel', 'shortsCache', many.slice(10), 3000)
  const capped = await write('shorts', 'updateShortsCacheByChannel', 'shortsCache', [video('new-short', { published: 2000 }), ...many.slice(0, 10)], 4000)
  assert.equal(capped.length, feedState.MAX_CACHED_FEED_UPLOADS)
  assert.deepEqual(capped.slice(0, 2).map(entry => entry.videoId), ['new-short', 'short-0'])
  assert.equal(capped.at(-1).videoId, `short-${feedState.MAX_CACHED_FEED_UPLOADS - 2}`, 'the oldest uploads past the cap are dropped')
  // Without a common upload, those published after the ones it lists are gone, as the channel removed them
  assert.deepEqual((await write('shorts', 'updateShortsCacheByChannel', 'shortsCache', [video('older-short', { published: 960 })], 4500))
    .map(entry => entry.videoId), ['older-short', ...many.slice(40, feedState.MAX_CACHED_FEED_UPLOADS - 1).map(entry => entry.videoId)])

  // A channel without uploads keeps none, and posts are replaced
  assert.deepEqual(await write('liveStreams', 'updateLiveCacheByChannel', 'liveCache', [video('past-stream')], 5000), [video('past-stream')])
  assert.deepEqual(await write('liveStreams', 'updateLiveCacheByChannel', 'liveCache', [], 6000), [])
  await Cache.updateFeeds([{ channelId: 'channel', field: 'communityPosts', entries: [{ postId: 'old' }], timestamp: new Date(1000) }])
  await Cache.updateFeeds([{ channelId: 'channel', field: 'communityPosts', entries: [{ postId: 'new' }], timestamp: new Date(2000) }])
  assert.deepEqual((await db.subscriptionCache.findOneAsync({ _id: 'channel' })).communityPosts, [{ postId: 'new' }])

  // A removed channel's uploads don't come back with its next write
  await Cache.deleteMultipleChannels(['channel'])
  for (const { mutations, state } of [writer, other]) mutations.clearCachesForManyChannels(state, ['channel'])
  assert.deepEqual((await write('videos', 'updateVideoCacheByChannel', 'videoCache', [video('newest')], 7000)).map(entry => entry.videoId), ['newest'])

  // Browser tabs share no state, so the tab that wrote a feed takes over what
  // the browser cache stored, which another tab can have changed
  const tabStored = [video('tab-short'), video('kept-by-other-tab', { lastListedAt: 1000 })]
  const tab = vm.createContext({
    console, toRaw, ...feedState, saveIndexedFeedEntries() {}, DBSubscriptionCacheHandlers: { updateShortsByChannelId: async () => tabStored },
  })
  vm.runInContext(moduleSource, tab)
  tab.cacheModule.state.shortsCache.channel = { videos: [video('tab-short'), video('dropped-by-other-tab')], timestamp: new Date(1000) }
  await tab.cacheModule.actions.updateSubscriptionShortsCacheByChannel({
    state: tab.cacheModule.state,
    rootGetters: {},
    commit: (type, payload) => tab.cacheModule.mutations[type](tab.cacheModule.state, payload),
    dispatch: async () => {},
  }, { channelId: 'channel', videos: [video('tab-short')], timestamp: new Date(2000) })
  assert.deepEqual(structuredClone(tab.cacheModule.state.shortsCache.channel.videos), tabStored)
})
