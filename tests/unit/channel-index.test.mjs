import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import * as channelIndex from '../../src/channelIndex.js'
import { DATASTORE_OPTIONS } from '../../src/datastores/datastoreOptions.js'
import { SqliteDatastore } from '../../src/datastores/sqlite.js'
import { createNodeSqliteDriver } from '../../src/datastores/sqliteNode.js'

const { assignChannelIndexRanks, channelIndexSearchTerms, matchesChannelIndexSearch } = channelIndex

// The handlers module imports the platform datastore through a bundler alias.
// Run the actual class on an in-memory SQLite datastore.
const source = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')
const start = source.indexOf('class ChannelIndex {')
const classSource = source.slice(start, source.indexOf('\nclass ', start + 1))

function createIndex(t) {
  const store = new SqliteDatastore({ driver: createNodeSqliteDriver(':memory:'), ...DATASTORE_OPTIONS['channel-index'] })
  t.after(() => store.driver.close())
  return vm.runInNewContext(`${classSource}\nChannelIndex`, { db: { channelIndex: store }, Promise, ...channelIndex })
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

test('searches need every word and quoted phrase', () => {
  const normalize = text => text.toLowerCase()
  const terms = channelIndexSearchTerms('Film "director\'s cut"', normalize)
  assert.deepEqual(terms, ['film', 'director\'s cut'])
  assert.equal(matchesChannelIndexSearch(terms, normalize('The Film: Director\'s Cut review')), true)
  assert.equal(matchesChannelIndexSearch(terms, normalize('Film cut by the director')), false)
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
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('v9', now)], anchor: 'top', complete: false })
  assert.equal((await Index.getChannel('UCchannel')).channel.complete.videos, null)
})

test('a tab too large for one write is saved in parts, in order, and removes only what no part saved again', async t => {
  const Index = createIndex(t)
  const ids = Array.from({ length: 20_005 }, (_, index) => `v${String(20_005 - index).padStart(5, '0')}`)
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('gone')], anchor: 'top', complete: false })
  const saved = Date.now()
  while (Date.now() === saved) await new Promise(resolve => setImmediate(resolve))

  for (const [tab, anchor] of [['videos', 'top'], ['shorts', 'bottom']]) {
    const parts = channelIndex.splitChannelIndexTabWrite(ids.map(id => video(id)), anchor, true, Date.now())
    assert.equal(parts.length, 2)
    for (const part of parts) await Index.saveTab({ channelId: 'UCchannel', tab, ...part })
    assert.deepEqual(await tabOrder(Index, tab), ids)
    assert.equal(typeof (await Index.getChannel('UCchannel')).channel.complete[tab], 'number')
  }
})

test('the videos of a channel include those only its playlists list, and partial playlists keep complete ones', async t => {
  const Index = createIndex(t)
  await Index.saveChannel({ channelId: 'UCchannel', name: 'Channel', tabs: ['videos', 'playlists'] })
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('listed')], anchor: 'top', complete: false })
  const playlistVideos = [video('listed'), video('unlisted'), { ...video('other'), authorId: 'UCother' }]
  await Index.savePlaylist({ playlistId: 'PLplaylist', channelId: 'UCchannel', videos: playlistVideos, complete: true, listedCount: 3 })
  // Until the videos tab is complete, a video only the playlist lists may just not be saved yet
  assert.deepEqual(Array.from(await Index.findVideos(['UCchannel']), found => found.videoId), ['listed'])
  await Index.saveTab({ channelId: 'UCchannel', tab: 'videos', items: [video('listed')], anchor: 'top', complete: true })
  await Index.savePlaylist({ playlistId: 'PLplaylist', channelId: 'UCchannel', videos: playlistVideos.slice(0, 1), complete: false })

  const [counts] = await Index.getPlaylistCounts(['PLplaylist'])
  assert.deepEqual({ ...counts }, { playlistId: 'PLplaylist', complete: true, listedCount: 3, total: 3, membersOnly: 0 })
  const videos = await Index.findVideos(['UCchannel'])
  assert.deepEqual(Array.from(videos, found => `${found.videoId}:${found.unlisted === true}`), ['listed:false', 'unlisted:true'])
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
  assert.equal(channelIndex.isChannelIndexTabWrite({ channelId: 'UCchannel', tab: 'videos', items: [], anchor: 'top', complete: true, since: '0' }), false)
  assert.equal(channelIndex.isChannelIndexPlaylistWrite({ playlistId: 'PL1', channelId: null, videos: [null], complete: true }), false)
})
