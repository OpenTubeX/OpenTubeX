import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import * as channelIndex from '../../src/channelIndex.js'
import * as localSearch from '../../src/renderer/helpers/localSearch.js'
import { DATASTORE_OPTIONS } from '../../src/datastores/datastoreOptions.js'
import { SqliteDatastore } from '../../src/datastores/sqlite.js'
import { createNodeSqliteDriver } from '../../src/datastores/sqliteNode.js'
import { createSerialQueue } from '../../src/serialQueue.js'

const { assignChannelIndexRanks } = channelIndex

// The handlers module imports the platform datastore through a bundler alias.
// Run the actual class on an in-memory SQLite datastore.
const source = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')
const start = source.indexOf('class ChannelIndex {')
const classSource = source.slice(start, source.indexOf('\nclass ', start + 1))

function createIndex(t) {
  const store = new SqliteDatastore({ driver: createNodeSqliteDriver(':memory:'), ...DATASTORE_OPTIONS['channel-index'] })
  t.after(() => store.driver.close())
  return vm.runInNewContext(`${classSource}\nChannelIndex`, { db: { channelIndex: store }, Promise, createSerialQueue, ...channelIndex })
}

const video = (videoId, published = null, extra = {}) => ({ type: 'video', videoId, title: `Title ${videoId}`, authorId: 'UCchannel', ...(published === null ? {} : { published }), ...extra })

async function tabOrder(Index, tab = 'videos') {
  const { items } = await Index.getChannel('UCchannel')
  return items.filter(doc => doc.tab === tab).sort(channelIndex.compareChannelIndexItems).map(doc => doc.itemId)
}

test('ranks keep a tab in order across feed refreshes, later pages and lists from the oldest end', () => {
  const top = assignChannelIndexRanks(['c', 'b', 'a'], new Map(), 'top')
  assert.deepEqual(top, [3, 2, 1])
  const stored = new Map([['c', 3], ['b', 2], ['a', 1]])
  // A refresh with new uploads above the known ones
  assert.deepEqual(assignChannelIndexRanks(['e', 'd', 'c', 'b'], stored, 'top').slice(0, 2), [5, 4])
  // A later page continues below the last saved item, before older stored ones
  const page = assignChannelIndexRanks(['b', 'x', 'y'], new Map([['b', 2], ['a', 1]]), 'top')
  assert.ok(page[1] < 2 && page[1] > 1 && page[2] < page[1] && page[2] > 1)
  // A list from the oldest end goes below everything stored
  assert.deepEqual(assignChannelIndexRanks(['n', 'o'], stored, 'bottom'), [0, -1])
  // A list in another order, such as by popularity, ranks nothing new
  assert.deepEqual(assignChannelIndexRanks(['p', 'c'], stored, null), [null, 3])
})

test('pages placed again and again above the same saved item keep their order', async t => {
  const Index = createIndex(t)
  const ids = Array.from({ length: 31 * 30 }, (_, index) => `v${String(1000 - index).padStart(4, '0')}`)
  // The oldest page, then the newest pages one after another down to it
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('oldest')], anchor: 'bottom', complete: false })
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: ids.slice(0, 30).map(id => video(id)), anchor: 'top', complete: false })
  for (let end = 60; end <= ids.length; end += 30) {
    await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: ids.slice(end - 31, end).map(id => video(id)), anchor: 'top', complete: false })
  }
  assert.deepEqual(await tabOrder(Index), [...ids, 'oldest'])
})

test('search results of several tabs have one order, whatever order they come in', () => {
  const undated = { tab: 'videos', rank: 2, published: null, itemId: 'undated' }
  const ranked = { tab: 'videos', rank: 1, published: 30, itemId: 'ranked' }
  const live = { tab: 'live', rank: 5, published: 20, itemId: 'live' }
  for (const input of [[undated, ranked, live], [live, undated, ranked], [ranked, live, undated]]) {
    assert.deepEqual(input.toSorted(channelIndex.compareChannelIndexSearchResults).map(doc => doc.itemId), ['ranked', 'live', 'undated'])
  }
})

test('a tab\'s items have one order, including those that popularity-sorted lists leave unplaced', () => {
  const undated = { tab: 'videos', rank: 2, published: null, itemId: 'undated' }
  const ranked = { tab: 'videos', rank: 1, published: 30, itemId: 'ranked' }
  const unplaced = { tab: 'videos', rank: null, published: 20, itemId: 'unplaced' }
  for (const input of [[undated, ranked, unplaced], [unplaced, undated, ranked], [ranked, unplaced, undated]]) {
    assert.deepEqual(input.toSorted(channelIndex.compareChannelIndexItems).map(doc => doc.itemId), ['undated', 'ranked', 'unplaced'])
  }
})

test('open channel lists hear of a changed last upload even when a later part of its save fails', async () => {
  const helperSource = (await readFile(new URL('../../src/renderer/helpers/channelIndex.js', import.meta.url), 'utf8'))
    .replace(/^import[\s\S]*?from '[^']+'\n/gm, '')
    .replaceAll('export function', 'function')
    .replaceAll('export async function', 'async function')
  const announced = []
  const { saveIndexedTab } = vm.runInNewContext(`${helperSource}\n({ saveIndexedTab })`, {
    ...channelIndex,
    ...localSearch,
    console: { error() {} },
    DBChannelIndexHandlers: {
      async saveTab({ part }) {
        if (part > 0) throw new Error('Disk full')
        return { latestUploadChanged: true, completeChanged: false }
      },
    },
    BroadcastChannel: class {
      postMessage(message) { announced.push(message) }
      close() {}
    },
  })
  const ids = Array.from({ length: 20_001 }, (_, index) => `v${index}`)
  assert.equal(await saveIndexedTab('UCchannel', 'videos', ids.map(id => video(id)), { order: 'newest', complete: true }), false)
  assert.deepEqual(announced, ['UCchannel'])
})

test('saved tabs merge refreshes and pages, and a complete list removes deleted items but not hidden members-only ones', async t => {
  const Index = createIndex(t)
  const now = Date.now()
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('v3', now - 3000), video('v2', now - 2000)], anchor: 'top', complete: false })
  // A channel page's later page, saved after the last item it saved before
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('v2'), video('v1'), video('members', null, { isMembersOnly: true })], anchor: 'top', complete: false })
  // A refresh with a new upload
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('v4', now - 1000), video('v3')], anchor: 'top', complete: false })
  assert.deepEqual(await tabOrder(Index), ['v4', 'v3', 'v2', 'v1', 'members'])

  // The whole tab, without a deleted video and the members-only one the page hides
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('v4'), video('v3'), video('v1')], anchor: 'top', complete: true })
  assert.deepEqual(await tabOrder(Index), ['v4', 'v3', 'v1', 'members'])
  const { channel } = await Index.getChannel('UCchannel')
  assert.equal(typeof channel.complete.videos, 'number')
  assert.equal(channel.latestUploads.videos, now - 1000)

  // A refresh that shares no item with the saved ones leaves a gap, so the tab is no longer complete
  const gap = await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('v9', now)], anchor: 'top', complete: false })
  assert.equal(gap.completeChanged, true)
  assert.equal((await Index.getChannel('UCchannel')).channel.complete.videos, null)
})

test('a tab too large for one write is saved in parts, in order, and removes only what no part saved again', async t => {
  const Index = createIndex(t)
  const ids = Array.from({ length: 20_005 }, (_, index) => `v${String(20_005 - index).padStart(5, '0')}`)
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('gone')], anchor: 'top', complete: false })

  for (const [tab, anchor] of [['videos', 'top'], ['shorts', 'bottom']]) {
    const parts = channelIndex.splitChannelIndexTabWrite(ids.map(id => video(id)), anchor, true, `first-${tab}`)
    // The later save also has a newer item
    const overlapping = channelIndex.splitChannelIndexTabWrite(['newest', ...ids].map(id => video(id)), anchor, true, `second-${tab}`)
    assert.equal(parts.length, 2)
    // Two saves of the tab whose parts interleave keep each other's items,
    // whichever finishes first
    for (const part of [parts[0], overlapping[0], parts[1], overlapping[1]]) await Index.saveTab({ channelId: 'UCchannel', tab, ...part })
    assert.deepEqual(await tabOrder(Index, tab), ['newest', ...ids])
    assert.deepEqual(parts.map(part => part.complete), [false, true])
    assert.equal(typeof (await Index.getChannel('UCchannel')).channel.complete[tab], 'number')
    const again = channelIndex.splitChannelIndexTabWrite(ids.map(id => video(id)), anchor, true, `third-${tab}`)
    const newer = channelIndex.splitChannelIndexTabWrite(['newer', 'newest', ...ids].map(id => video(id)), anchor, true, `fourth-${tab}`)
    for (const part of [again[0], newer[0], newer[1], again[1]]) await Index.saveTab({ channelId: 'UCchannel', tab, ...part })
    assert.deepEqual(await tabOrder(Index, tab), ['newer', 'newest', ...ids])

    // Parts after ones that expired, as after sleep, can't tell what those saved and remove nothing
    const late = channelIndex.splitChannelIndexTabWrite(ids.slice(0, 20_001).map(id => video(id)), anchor, true, `late-${tab}`)
    await Index.saveTab({ channelId: 'UCchannel', tab, ...late[0] })
    Index.batches.clear()
    await Index.saveTab({ channelId: 'UCchannel', tab, ...late[1] })
    assert.equal((await tabOrder(Index, tab)).length, ids.length + 2)
  }
})

test('a save in three parts whose first part expired removes nothing', async t => {
  const Index = createIndex(t)
  const ids = Array.from({ length: 40_000 }, (_, index) => `v${String(40_000 - index).padStart(5, '0')}`)
  const parts = channelIndex.splitChannelIndexTabWrite(ids.map(id => video(id)), 'top', true, 'batch')
  assert.equal(parts.length, 3)
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', ...parts[0] })
  Index.batches.clear()
  for (const part of parts.slice(1)) await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', ...part })
  assert.deepEqual(await tabOrder(Index), ids)

  // Clearing the storage during a save leaves the rest of it incomplete
  const cleared = channelIndex.splitChannelIndexTabWrite(ids.slice(0, 20_001).map(id => video(id)), 'top', true, 'cleared')
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', ...cleared[0] })
  await Index.deleteAll()
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', ...cleared[1] })
  assert.equal((await Index.getChannel('UCchannel')).channel?.complete?.videos ?? null, null)
})

test('the videos of a channel include those only its playlists list, and partial playlists keep complete ones', async t => {
  const Index = createIndex(t)
  await Index.saveChannel({ channelId: 'UCchannel', name: 'Channel', tabs: ['videos', 'playlists'] })
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('listed')], anchor: 'top', complete: false })
  const playlistVideos = [video('listed'), video('unlisted', null, { liveNow: true }), { ...video('other'), authorId: 'UCother' }]
  await Index.savePlaylist({ playlistId: 'PLplaylist', channelId: 'UCchannel', videos: playlistVideos, complete: true, listedCount: 3 })
  // Until the videos tab is complete, a video only the playlist lists may just not be saved yet
  assert.deepEqual(Array.from(await Index.findVideos(['UCchannel']), found => found.videoId), ['listed'])
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('listed')], anchor: 'top', complete: true })
  // The first page of a later visit updates its videos and keeps the rest
  await Index.savePlaylist({ playlistId: 'PLplaylist', channelId: 'UCchannel', videos: [{ ...playlistVideos[0], title: 'Renamed' }], complete: false })

  const [counts] = await Index.getPlaylistCounts(['PLplaylist'])
  assert.deepEqual({ ...counts, savedAt: 0 }, { playlistId: 'PLplaylist', complete: true, savedAt: 0, listedCount: 3, total: 3, membersOnly: 0 })
  const videos = await Index.findVideos(['UCchannel'])
  assert.deepEqual(Array.from(videos, found => `${found.videoId}:${found.unlisted === true}`), ['listed:false', 'unlisted:true'])
  // Opened externally, a live video must not be marked watched
  assert.equal(videos[1].isLive, true)
  assert.equal((await Index.getChannel('UCchannel')).playlists[0].videos[0].title, 'Renamed')

  // Videos the playlist lists more than once stay
  await Index.savePlaylist({ playlistId: 'PLrepeats', channelId: 'UCchannel', videos: ['a', 'b', 'a', 'c'].map(id => video(id)), complete: true })
  await Index.savePlaylist({ playlistId: 'PLrepeats', channelId: 'UCchannel', videos: [video('a')], complete: false })
  const [repeats] = await Index.getPlaylistCounts(['PLrepeats'])
  assert.equal(repeats.total, 4)
  assert.equal(repeats.complete, true)

  // A first page with new videos keeps them and the saved rest, until the whole playlist loads again
  await Index.savePlaylist({ playlistId: 'PLplaylist', channelId: 'UCchannel', videos: [video('added'), video('new'), video('listed')], complete: false })
  const { playlists } = await Index.getChannel('UCchannel')
  assert.deepEqual(Array.from(playlists.find(playlist => playlist.playlistId === 'PLplaylist').videos, saved => saved.videoId), ['added', 'new', 'listed', 'unlisted', 'other'])
  assert.equal(playlists.find(playlist => playlist.playlistId === 'PLplaylist').complete, false)
})

test('a premiere or stream takes its release date once it is out', async t => {
  const Index = createIndex(t)
  const now = Date.now()
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('old', now - 5000), video('premiere', now + 60_000, { isUpcoming: true })], anchor: 'top', complete: false })
  const released = { channelId: 'UCchannel', tab: 'videos', items: [video('premiere', now - 1000), video('old', now - 4000)], anchor: 'top', complete: false }
  // Saves report a changed last upload, which lists of channels show
  assert.equal((await Index.saveTab(released)).latestUploadChanged, true)
  assert.equal((await Index.saveTab(released)).latestUploadChanged, false)
  const { channel, items } = await Index.getChannel('UCchannel')
  assert.equal(items.find(doc => doc.itemId === 'premiere').published, now - 1000)
  // Other dates stay as first saved, since relative ones move with each save
  assert.equal(items.find(doc => doc.itemId === 'old').published, now - 5000)
  assert.equal(channel.latestUploads.videos, now - 1000)
})

test('a playlist shows its real video count and hides when all its videos are hidden members-only ones', () => {
  const counts = { complete: true, total: 4, membersOnly: 1 }
  assert.deepEqual(channelIndex.channelIndexPlaylistSummary(counts, true), { videoCount: 3, onlyMembersOnly: false })
  assert.deepEqual(channelIndex.channelIndexPlaylistSummary({ complete: true, total: 2, membersOnly: 2 }, true), { videoCount: 0, onlyMembersOnly: true })
  assert.equal(channelIndex.channelIndexPlaylistSummary({ ...counts, complete: false }, true), null)
})

test('writes from windows are checked before the main process stores them', () => {
  assert.equal(channelIndex.isChannelIndexTabWrite({ channelId: 'UCchannel', tab: 'videos', items: [{}], anchor: 'top', complete: false }), true)
  assert.equal(channelIndex.isChannelIndexTabWrite({ channelId: '../x', tab: 'videos', items: [], anchor: 'top', complete: false }), false)
  assert.equal(channelIndex.isChannelIndexTabWrite({ channelId: 'UCchannel', tab: 'home', items: [], anchor: 'top', complete: false }), false)
  assert.equal(channelIndex.isChannelIndexTabWrite({ channelId: 'UCchannel', tab: 'videos', items: [], anchor: 'top', complete: true, batch: '../x' }), false)
  assert.equal(channelIndex.isChannelIndexPlaylistWrite({ playlistId: 'PL1', channelId: null, videos: [null], complete: true }), false)
})

async function loadModule(path, names, context) {
  const moduleSource = (await readFile(new URL(path, import.meta.url), 'utf8'))
    .replace(/^import[\s\S]*?from '[^']+'\n/gm, '')
    .replaceAll(/^export (async function|function|const|class)/gm, '$1')
  return vm.runInNewContext(`${moduleSource}\n({ ${names.join(', ')} })`, context)
}

const crawler = () => loadModule('../../src/renderer/helpers/channelIndexCrawler.js', ['walkChannelIndexTab', 'channelRequests', 'nextChannelToIndex'], {
  ...channelIndex,
  AbortController,
  setTimeout: (...args) => setTimeout(...args),
  clearTimeout: (...args) => clearTimeout(...args),
})

test('the background indexer saves a tab while it loads it, so an interrupted walk keeps its pages', async t => {
  const Index = createIndex(t)
  const { createIndexedTabWriter } = await loadModule('../../src/renderer/helpers/channelIndex.js', ['createIndexedTabWriter'], {
    ...channelIndex,
    ...localSearch,
    DBChannelIndexHandlers: Index,
    console: { error() {} },
  })
  const { walkChannelIndexTab } = await crawler()
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('gone')], anchor: 'top', complete: false })
  const ids = Array.from({ length: 700 }, (_, index) => `v${String(700 - index).padStart(3, '0')}`)
  const page = (start, failAt = null) => ({
    items: ids.slice(start, start + 30).map(id => video(id)),
    next: start + 30 >= ids.length
      ? null
      : async () => {
        if (start + 30 === failAt) throw new Error('No response within 60 seconds')
        return page(start + 30, failAt)
      },
  })
  const walk = (failAt) => {
    const save = createIndexedTabWriter('UCchannel', 'videos')
    return walkChannelIndexTab({
      first: async () => page(0, failAt),
      known: new Set(),
      wasComplete: false,
      wait: async () => {},
      save: async (items, complete) => assert.equal(await save(items, complete), true),
    })
  }

  // The request for the 22nd page fails after 630 videos loaded, 30 of them since the last save
  await assert.rejects(walk(630), /No response/)
  assert.deepEqual(await tabOrder(Index), [...ids.slice(0, 630), 'gone'])
  assert.equal((await Index.getChannel('UCchannel')).channel.complete.videos ?? null, null)

  // The next walk saves the rest, and its last part removes the deleted video
  assert.equal((await walk(null)).complete, true)
  assert.deepEqual(await tabOrder(Index), ids)
  assert.equal(typeof (await Index.getChannel('UCchannel')).channel.complete.videos, 'number')
})

test('the background indexer saves the videos of every channel before it goes through any in full', async () => {
  const { nextChannelToIndex } = await crawler()
  const HOUR = 60 * 60 * 1000
  const now = 1000 * HOUR
  const states = new Map()
  const next = (ids) => {
    const { channelId, videosOnly, waitMs } = nextChannelToIndex(ids, states, now)
    return [channelId, videosOnly, waitMs]
  }
  const saved = { tabs: ['videos', 'playlists'], complete: { videos: 1 } }
  const unsaved = { tabs: ['videos', 'playlists'], complete: {} }

  states.set('videosDone', { ...saved, crawledAt: now - 1, crawlFailed: false, crawledVideosOnly: true })
  assert.deepEqual(next(['videosDone', 'new']), ['new', true, 0])
  // Interrupted ones retry their videos before others continue with the rest,
  // also when an older version, which didn't separate the two, started them
  states.set('failed', { ...unsaved, crawledAt: now - 7 * HOUR, crawlFailed: true, crawledVideosOnly: true })
  states.set('failedBefore', { ...unsaved, crawledAt: now - 8 * HOUR, crawlFailed: true })
  assert.deepEqual(next(['videosDone', 'failed', 'failedBefore']), ['failedBefore', true, 0])
  assert.deepEqual(next(['videosDone', 'failed']), ['failed', true, 0])
  states.set('failed', { ...unsaved, crawledAt: now - HOUR, crawlFailed: true, crawledVideosOnly: true })
  assert.deepEqual(next(['videosDone', 'failed']), ['videosDone', false, 0])
  // Even when a tab can't be saved completely, the rest follows
  states.set('videosDone', { ...unsaved, crawledAt: now - 1, crawlFailed: false, crawledVideosOnly: true })
  assert.deepEqual(next(['videosDone']), ['videosDone', false, 0])
  // Indexed in full, a channel waits for its daily check
  states.set('videosDone', { ...saved, crawledAt: now - 23.5 * HOUR, crawlFailed: false, crawledVideosOnly: false })
  assert.deepEqual(next(['videosDone']), [null, false, HOUR / 2])
  states.set('videosDone', { ...saved, crawledAt: now - 25 * HOUR, crawlFailed: false })
  assert.deepEqual(next(['videosDone']), ['videosDone', false, 0])
})

test('a background indexer request that never answers fails the channel, and pages that only repeat end a tab', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { walkChannelIndexTab, channelRequests } = await crawler()
  const requests = channelRequests(new AbortController().signal)
  const stalled = requests.run(() => new Promise(() => {}))
  t.mock.timers.tick(60_000)
  await assert.rejects(stalled, /No response/)
  // The channel's other requests stop too
  assert.equal(requests.signal.aborted, true)

  const saved = []
  let requested = 0
  const repeating = { items: [video('a'), video('b')], next: async () => { requested++; return repeating } }
  const result = await walkChannelIndexTab({
    first: async () => repeating,
    known: new Set(),
    wasComplete: false,
    wait: async () => {},
    save: async (items, complete) => { saved.push([Array.from(items, item => item.videoId), complete]) },
  })
  assert.equal(result.complete, false)
  assert.equal(requested, 3)
  assert.deepEqual(saved, [[['a', 'b'], false]])

  // A tab that was complete saves its new items with the first saved ones,
  // which places them without a gap
  const known = Array.from({ length: 30 }, (_, index) => video(`known${index}`))
  const fresh = Array.from({ length: 400 }, (_, index) => video(`new${index}`))
  const pages = [...Array.from({ length: 14 }, (_, index) => fresh.slice(index * 30, index * 30 + 30)), known]
  const page = index => ({ items: pages[index], next: async () => page(index + 1) })
  const parts = []
  await walkChannelIndexTab({
    first: async () => page(0),
    known: new Set(known.map(item => item.videoId)),
    wasComplete: true,
    wait: async () => {},
    save: async (items, complete) => { parts.push([items.length, complete]) },
  })
  assert.deepEqual(parts, [[430, false]])
})
