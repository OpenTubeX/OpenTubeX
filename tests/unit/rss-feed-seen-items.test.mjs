import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'
import { migrateStoredSettings } from '../../src/datastores/settingsMigrations.js'
import * as secretSettings from '../../src/datastores/secretSettings.js'
import { getSecretCipher } from '../../src/datastores/secretCipher.js'
import * as rssSeenItems from '../../src/renderer/helpers/rssFeedSeenItems.js'
import * as seenMarks from '../../src/seenMarks.js'
import { seenMarksState, withSeenMarkChanges } from '../../src/renderer/helpers/seenMarksState.js'
import { memoryDatastore } from '../helpers/memory-datastore.mjs'
import { createSerialQueue } from '../../src/serialQueue.js'

const {
  MAX_RSS_FEED_SEEN_ITEMS,
  RSS_FEED_SEEN_ITEM_MARKS,
  createRssFeedSeenMarks,
  mergeRssFeedSeenItems,
  onRssFeedSeenItemsSynced,
  parseRssFeedSeenItems,
  syncRssFeedSeenItems,
  toRssFeedSeenMarks,
} = rssSeenItems

/** The settings database handlers of the main process, shared by all windows */
async function settingsDatabase() {
  const source = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')
  const db = { settings: memoryDatastore('settings') }
  const Settings = vm.runInNewContext(source.slice(source.indexOf('class Settings {'), source.indexOf('\nclass History {')) +
    '\nSettings', { db, createSerialQueue, ...rssSeenItems, ...seenMarks, ...secretSettings, getSecretCipher, migrateStoredSettings })
  return { db, Settings }
}

/** A window's store, whose marks the database replies update */
async function windowStore(Settings) {
  const source = await readFile(new URL('../../src/renderer/store/modules/settings.js', import.meta.url), 'utf8')
  const context = vm.createContext({ ...rssSeenItems, ...seenMarks, DBSettingHandlers: Settings, ANDROID_PROXY_SETTING_KEYS: [] })
  vm.runInContext(source.slice(source.indexOf('const customActions ='), source.indexOf('  saveSyncSettingEdit:')) +
    '\n}\nglobalThis.actions = customActions', context)
  const state = { rssFeedSeenItems: seenMarksState(RSS_FEED_SEEN_ITEM_MARKS, '[]') }
  const module = {
    state,
    commit: (type, { setting, changes }) => {
      assert.equal(type, 'applySeenMarkChanges')
      assert.equal(setting, 'rssFeedSeenItems')
      state.rssFeedSeenItems = withSeenMarkChanges(RSS_FEED_SEEN_ITEM_MARKS, state.rssFeedSeenItems, changes)
    },
    dispatch: (type, payload) => context.actions[type](module, payload),
  }
  return { state: { settings: state }, dispatch: module.dispatch }
}

test('parsing drops malformed marks and extra fields', () => {
  assert.deepEqual(parseRssFeedSeenItems(JSON.stringify([
    { key: 'feed\na', seenAt: 1, extra: true },
    { key: 'feed\nb', unseenAt: 2, seenAt: 0 },
    { key: '', seenAt: 1 },
    { key: 'feed\nc', seenAt: 0 },
    { key: 'feed\nd', seenAt: 'soon' },
    null,
  ])), [{ key: 'feed\na', seenAt: 1 }, { key: 'feed\nb', unseenAt: 2 }])
  assert.deepEqual(parseRssFeedSeenItems('not json'), [])
  assert.deepEqual(parseRssFeedSeenItems({ key: 'feed\na', seenAt: 1 }), [])
})

test('merging keeps the latest seen and unseen times of each item and the most recent marks', () => {
  assert.deepEqual(mergeRssFeedSeenItems(
    [{ key: 'feed\nb', seenAt: 3 }, { key: 'feed\na', seenAt: 1 }],
    [{ key: 'feed\na', seenAt: 2, unseenAt: 4 }]
  ), [{ key: 'feed\na', seenAt: 2, unseenAt: 4 }, { key: 'feed\nb', seenAt: 3 }])

  const marks = Array.from({ length: MAX_RSS_FEED_SEEN_ITEMS + 1 }, (_, index) => ({ key: `feed\n${index}`, seenAt: index + 1 }))
  // Marking an old item as unseen keeps its mark
  marks[1] = { key: 'feed\n1', seenAt: 2, unseenAt: MAX_RSS_FEED_SEEN_ITEMS + 2 }
  const merged = mergeRssFeedSeenItems(marks, [])
  assert.equal(merged.length, MAX_RSS_FEED_SEEN_ITEMS)
  assert.equal(merged.some(entry => entry.key === 'feed\n0'), false)
  assert.equal(merged.some(entry => entry.key === 'feed\n1'), true)
})

test('the later of the seen and unseen marks decides', () => {
  let saved = mergeRssFeedSeenItems([], createRssFeedSeenMarks([], ['feed\na', 'feed\nb'], true, 1))
  saved = mergeRssFeedSeenItems(saved, createRssFeedSeenMarks(saved, ['feed\nb', 'feed\nc'], false, 2))
  assert.deepEqual(createRssFeedSeenMarks(saved, [], true, 3), [])
  assert.deepEqual(saved, [
    { key: 'feed\na', seenAt: 1 },
    { key: 'feed\nb', seenAt: 1, unseenAt: 2 },
    { key: 'feed\nc', unseenAt: 2 },
  ])
  assert.deepEqual(toRssFeedSeenMarks(saved), new Map([['feed\na', true], ['feed\nb', false], ['feed\nc', false]]))

  saved = mergeRssFeedSeenItems(saved, createRssFeedSeenMarks(saved, ['feed\nb'], true, 3))
  assert.equal(toRssFeedSeenMarks(saved).get('feed\nb'), true)
})

test('a new mark stays ahead of earlier marks from a device whose clock is ahead', () => {
  let saved = [{ key: 'feed\na', unseenAt: 5000 }]
  saved = mergeRssFeedSeenItems(saved, createRssFeedSeenMarks(saved, ['feed\na', 'feed\nb'], true, 1000))
  assert.deepEqual(saved, [
    { key: 'feed\na', seenAt: 5001, unseenAt: 5000 },
    { key: 'feed\nb', seenAt: 1000 },
  ])
  assert.equal(toRssFeedSeenMarks(saved).get('feed\na'), true)

  // Marks in the same millisecond keep their order
  saved = mergeRssFeedSeenItems(saved, createRssFeedSeenMarks(saved, ['feed\nb'], false, 1000))
  assert.equal(toRssFeedSeenMarks(saved).get('feed\nb'), false)
})

test('the marks are saved in the settings database and ignore malformed keys', async () => {
  const { db, Settings } = await settingsDatabase()
  const changes = await Settings.mergeSeenRssItems({ keys: ['feed\na', '', null], seen: true })
  assert.deepEqual(changes.upserts.map(entry => entry.key), ['feed\na'])
  assert.deepEqual(JSON.parse((await db.settings.findOneAsync({ _id: 'rssFeedSeenItems' })).value), changes.upserts)
  await Settings.mergeSeenRssItems({ keys: ['feed\na'], seen: false })
  assert.equal(toRssFeedSeenMarks((await db.settings.findOneAsync({ _id: 'rssFeedSeenItems' })).value).get('feed\na'), false)
})

test('syncing merges both sides, reports the marks and uploads them', async () => {
  const { Settings } = await settingsDatabase()
  const store = await windowStore(Settings)
  await store.dispatch('mergeRssFeedSeenItems', [{ key: 'feed\nlocal', seenAt: 2 }])
  const reported = []
  onRssFeedSeenItemsSynced(entries => reported.push(entries))
  let uploaded
  const count = await syncRssFeedSeenItems({
    getSeenRssItems: async () => {
      // A mark recorded while the download runs is kept
      await store.dispatch('mergeRssFeedSeenItems', [{ key: 'feed\nduring', seenAt: 3 }])
      return [{ key: 'feed\nremote', seenAt: 1 }, { key: 'feed\nlocal', unseenAt: 4 }]
    },
    putSeenRssItems: async entries => { uploaded = entries },
  }, store)
  const expected = [
    { key: 'feed\nduring', seenAt: 3 },
    { key: 'feed\nlocal', seenAt: 2, unseenAt: 4 },
    { key: 'feed\nremote', seenAt: 1 },
  ]
  assert.equal(count, 3)
  assert.deepEqual(uploaded, expected)
  assert.deepEqual(mergeRssFeedSeenItems(store.state.settings.rssFeedSeenItems, []), expected)
  assert.deepEqual(reported, [expected])
})

test('a mark saved in another window while a sync writes is kept', async () => {
  const { db, Settings } = await settingsDatabase()
  const syncing = await windowStore(Settings)
  const marking = await windowStore(Settings)
  await syncRssFeedSeenItems({
    getSeenRssItems: async () => {
      // Neither window waits for the other's write
      marking.dispatch('mergeRssFeedSeenItems', { keys: ['feed\nmarked'], seen: true })
      return [{ key: 'feed\nremote', seenAt: 1 }]
    },
    putSeenRssItems: async () => {},
  }, syncing)
  await Settings.runSeenStateUpdate(() => {})
  const saved = (await db.settings.findOneAsync({ _id: 'rssFeedSeenItems' })).value
  assert.deepEqual(toRssFeedSeenMarks(saved), new Map([['feed\nmarked', true], ['feed\nremote', true]]))
})

test('a delayed database reply keeps newer marks of the window', async () => {
  const { db, Settings } = await settingsDatabase()
  const store = await windowStore(Settings)
  const older = await Settings.mergeSeenRssItems({ keys: ['feed\na'], seen: true })
  const newer = await Settings.mergeSeenRssItems({ keys: ['feed\na', 'feed\nb'], seen: false })
  await store.dispatch('applySeenMarkChanges', { setting: 'rssFeedSeenItems', changes: newer })
  await store.dispatch('applySeenMarkChanges', { setting: 'rssFeedSeenItems', changes: older })
  assert.deepEqual(mergeRssFeedSeenItems(store.state.settings.rssFeedSeenItems, []),
    mergeRssFeedSeenItems((await db.settings.findOneAsync({ _id: 'rssFeedSeenItems' })).value, []))
  assert.equal(toRssFeedSeenMarks(store.state.settings.rssFeedSeenItems).get('feed\na'), false)
})

test('merges parse the saved list once, report only their changes and evict like the saved list', async () => {
  const { db, Settings } = await settingsDatabase()
  const margin = seenMarks.SEEN_MARKS_EVICTION_MARGIN
  const stored = Array.from({ length: MAX_RSS_FEED_SEEN_ITEMS + margin }, (_, index) => ({ key: `feed\n${String(index).padStart(5, '0')}`, seenAt: 1000 + index }))
  await db.settings.insertAsync({ _id: 'rssFeedSeenItems', value: JSON.stringify(stored) })
  let indexed = 0
  const index = Settings._savedSeenMarks
  Settings._savedSeenMarks = async function (kind, _id) {
    const before = this.seenMarksCache.get(_id)
    const marks = await index.call(this, kind, _id)
    if (marks !== before) indexed++
    return marks
  }
  const shown = seenMarks.indexSeenMarks(RSS_FEED_SEEN_ITEM_MARKS, stored)
  // Marking a saved item unseen changes only its mark, and a new item evicts the oldest ones.
  const unseen = await Settings.mergeSeenRssItems({ keys: ['feed\n00005'], seen: false })
  assert.deepEqual(unseen.upserts.map(entry => entry.key), ['feed\n00005'])
  assert.deepEqual(unseen.removals, [])
  const seen = await Settings.mergeSeenRssItems({ keys: ['feed\nnew'], seen: true })
  assert.deepEqual(seen.upserts.map(entry => entry.key), ['feed\nnew'])
  assert.deepEqual(seen.removals.map(entry => entry.key), stored.slice(0, margin + 2).map(entry => entry.key).filter(key => key !== 'feed\n00005'))
  for (const changes of [seen, unseen]) seenMarks.applySeenMarkChanges(RSS_FEED_SEEN_ITEM_MARKS, shown, changes)
  assert.equal(indexed, 1)
  const saved = mergeRssFeedSeenItems((await db.settings.findOneAsync({ _id: 'rssFeedSeenItems' })).value, [])
  assert.equal(saved.length, MAX_RSS_FEED_SEEN_ITEMS)
  assert.deepEqual(mergeRssFeedSeenItems(shown, []), saved)
  assert.equal(toRssFeedSeenMarks(seenMarksState(RSS_FEED_SEEN_ITEM_MARKS, saved)).get('feed\n00005'), false)
})

test('the marks make items new or not new, and leave the feed as it is without changes', () => {
  const { applySeenMarks } = rssSeenItems
  const keyOf = item => `feed\n${item.id}`
  const items = [{ id: 'seen', isNew: true }, { id: 'unseen' }, { id: 'unmarked', isNew: true }, { id: 'old', isNew: false }]
  const marks = toRssFeedSeenMarks(seenMarksState(RSS_FEED_SEEN_ITEM_MARKS, [
    { key: 'feed\nseen', seenAt: 2 },
    { key: 'feed\nunseen', seenAt: 1, unseenAt: 2 },
    { key: 'feed\nold', seenAt: 2 },
  ]))
  const marked = applySeenMarks(items, marks, keyOf)
  assert.deepEqual(marked, [{ id: 'seen' }, { id: 'unseen', isNew: true }, { id: 'unmarked', isNew: true }, { id: 'old', isNew: false }])
  assert.equal(marked[2], items[2])
  assert.equal(marked[3], items[3])
  // Marks that are applied already change nothing, so the feed isn't saved again
  assert.equal(applySeenMarks(marked, marks, keyOf), marked)
  assert.equal(applySeenMarks(items, new Map(), keyOf), items)
})

test('marking items changes only the shown ones whose state differs', () => {
  const { getChangedSeenKeys } = rssSeenItems
  const keyOf = item => item.id
  const shown = [{ id: 'a', isNew: true }, { id: 'b' }, { id: 'c', isNew: true }]
  const marked = [{ id: 'a' }, { id: 'b' }, { id: 'gone' }]
  assert.deepEqual(getChangedSeenKeys(marked, shown, true, keyOf), ['a'])
  // An unseen mark also outlasts an older seen mark from another device
  assert.deepEqual(getChangedSeenKeys(marked, shown, false, keyOf), ['a', 'b'])
})

test('an unseen mark unwatches the items it is later than', () => {
  const { unwatchMarkedUnseen } = rssSeenItems
  const unwatched = []
  unwatchMarkedUnseen(
    [{ id: 'a', url: 'https://a.example.test/' }, { id: 'b', url: 'https://b.example.test/' }, { id: 'c', url: 'https://c.example.test/' }],
    parseRssFeedSeenItems([{ key: 'a', seenAt: 1, unseenAt: 5 }, { key: 'b', seenAt: 5, unseenAt: 1 }]),
    item => item.id,
    (url, unseenAt) => unwatched.push([url, unseenAt])
  )
  assert.deepEqual(unwatched, [['https://a.example.test/', 5]])
})
