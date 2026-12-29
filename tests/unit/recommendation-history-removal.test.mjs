import assert from 'node:assert/strict'
import test from 'node:test'

import { buildRecommendationProfileAsync } from '../../src/renderer/helpers/recommendations.js'
import { loadDatastoreHandlers } from '../helpers/datastore-handlers.mjs'
import { loadModules } from '../helpers/load-module.mjs'

const MODULES = [
  'aiSlopList', 'downloads', 'invidious', 'profiles', 'searchHistory', 'subscriptionCache', 'subscriptionGroups', 'playlistGroups',
  'utils', 'player', 'tabs', 'watchStats', 'wellbeing', 'syncServer',
]

async function fixture (t) {
  const { History, recommendations } = await loadDatastoreHandlers(t)
  const handlers = { history: History, recommendations }
  const [{ default: store }] = await loadModules(['src/renderer/store/index.js'], {
    ...Object.fromEntries(MODULES.map(name => [name, {}])),
    DBHistoryHandlers: History,
    DBRecommendationHandlers: recommendations,
    playlists: { mutations: {} },
    settings: {
      state: {},
      actions: {
        applySeenMarkChanges({ state }, { setting, changes }) { state[setting] = changes },
      },
      getters: {
        getEnableHomeRecommendations: () => true,
        getRememberHistory: () => true,
        getHistoryRetentionDays: () => 0,
      },
    },
    isSettingSyncable: () => false,
    isSettingSyncEnabled: () => false,
    profileSettingsPlugin: () => {},
    sharedSettingValue: (settings, key) => settings[key],
    shareWellbeingAcrossWindows: () => {},
  })
  const reloads = []
  const dispatch = store.dispatch
  store.dispatch = (type, payload) => {
    const result = dispatch(type, payload)
    if (type === 'loadRecommendations') reloads.push(result)
    return result
  }
  return {
    store,
    handlers,
    reloads,
    async settle () {
      await Promise.all(reloads.splice(0))
    },
  }
}

const video = (videoId, timeWatched = Date.now()) => ({
  videoId,
  title: 'Linux desktop customization',
  authorId: videoId,
  lengthSeconds: 600,
  watchProgress: 500,
  timeWatched,
  isWatched: true,
})
const evidenceIds = records => records.map(record => record.videoId).sort()
const seeds = async store => (await buildRecommendationProfileAsync(store.getters.getHistoryCacheSorted, {
  records: store.getters.getRecommendationRecords,
})).seeds.map(seed => seed.videoId)

async function learn (store, record) {
  await store.dispatch('recordRecommendationEvent', { type: 'positive', video: record })
}

const removals = {
  single: store => store.dispatch('removeFromHistory', 'removed'),
  bulk: store => store.dispatch('removeHistoryOlderThan', 1),
  sync: store => store.dispatch('applyHistorySyncChanges', { insertions: [], updates: [], deletions: ['removed'] }),
  overwrite: store => store.dispatch('overwriteHistory', new Map([['retained', video('retained')]])),
}

for (const origin of ['same-session', 'loaded']) {
  for (const [name, remove] of Object.entries(removals)) {
    test(`${name} removal refreshes ${origin} evidence and epoch without retaining a discovery seed`, async t => {
      const f = await fixture(t)
      const removed = video('removed', Date.now() - 3 * 86400000)
      const retained = video('retained')
      if (origin === 'loaded') {
        await f.handlers.history.upsert(removed)
        await f.handlers.history.upsert(retained)
      }
      await f.store.dispatch('grabHistory')
      await f.store.dispatch('loadRecommendations')
      if (origin === 'same-session') {
        await f.store.dispatch('updateHistory', removed)
        await f.store.dispatch('updateHistory', retained)
      }
      await learn(f.store, removed)
      await learn(f.store, retained)
      await f.settle()
      const epoch = f.store.getters.getRecommendationEpoch
      assert.ok((await seeds(f.store)).includes('removed'))

      await remove(f.store)
      await f.settle()

      const persisted = await f.handlers.recommendations.find()
      assert.deepEqual(evidenceIds(persisted.records), ['retained'])
      assert.notEqual(persisted.epoch, epoch)
      assert.deepEqual(evidenceIds(f.store.getters.getHistoryCacheSorted), ['retained'])
      assert.deepEqual(evidenceIds(f.store.getters.getRecommendationRecords), ['retained'])
      assert.equal(f.store.getters.getRecommendationEpoch, persisted.epoch)
      assert.deepEqual(await seeds(f.store), ['retained'])
    })
  }
}

test('clearing empty history also clears cold-start feedback and refreshes the epoch', async t => {
  const f = await fixture(t)
  await f.store.dispatch('grabHistory')
  await learn(f.store, video('cold-start'))
  await f.settle()
  const epoch = f.store.getters.getRecommendationEpoch
  assert.deepEqual(f.store.getters.getHistoryCacheSorted, [])
  assert.deepEqual(await seeds(f.store), ['cold-start'])

  assert.equal(await f.store.dispatch('removeAllHistory'), true)
  await f.settle()

  const persisted = await f.handlers.recommendations.find()
  assert.deepEqual(persisted.records, [])
  assert.notEqual(persisted.epoch, epoch)
  assert.deepEqual(f.store.getters.getRecommendationRecords, [])
  assert.equal(f.store.getters.getRecommendationEpoch, persisted.epoch)
  assert.deepEqual(await seeds(f.store), [])
})

test('a sync deletion refreshes feedback even when its video is absent from renderer history', async t => {
  const f = await fixture(t)
  await learn(f.store, video('removed'))
  await f.settle()

  // Other Electron windows receive the cache mutation after persistence.
  const changes = { insertions: [video('inserted')], updates: [], deletions: ['removed'] }
  await f.handlers.history.applySyncChanges(changes)
  f.store.commit('applyHistorySyncChanges', changes)
  await f.settle()

  assert.deepEqual(f.store.getters.getRecommendationRecords, [])
  assert.equal(f.store.getters.getRecommendationEpoch, (await f.handlers.recommendations.find()).epoch)
  assert.deepEqual(evidenceIds(f.store.getters.getHistoryCacheSorted), ['inserted'])
  assert.ok(!(await seeds(f.store)).includes('removed'))
})

test('playback upserts, progress and sync additions preserve evidence without reloading', async t => {
  const f = await fixture(t)
  await learn(f.store, video('retained'))
  await f.settle()
  const epoch = f.store.getters.getRecommendationEpoch

  await f.store.dispatch('updateHistory', video('retained'))
  await f.store.dispatch('updateWatchProgress', { videoId: 'retained', watchProgress: 550 })
  await f.store.dispatch('applyHistorySyncChanges', {
    insertions: [video('inserted')], updates: [video('retained')], deletions: [],
  })
  await f.store.dispatch('removeHistoryOlderThan', 30)

  assert.equal(f.reloads.length, 0)
  assert.equal(f.store.getters.getRecommendationEpoch, epoch)
  assert.deepEqual(evidenceIds(f.store.getters.getRecommendationRecords), ['retained'])
})

test('sync insertions keep newer local history in the cache', async t => {
  const f = await fixture(t)
  await f.store.dispatch('updateHistory', video('watched', 3))

  await f.store.dispatch('applyHistorySyncChanges', { insertions: [video('watched', 2)], updates: [], deletions: [] })

  assert.equal(f.store.getters.getHistoryCacheById.watched.timeWatched, 3)
  assert.deepEqual(f.store.getters.getHistoryCacheSorted.map(record => record.timeWatched), [3])
})
