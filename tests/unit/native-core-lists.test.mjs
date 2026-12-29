import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope, reactive, shallowRef } from 'vue'

import { loadModules } from '../helpers/load-module.mjs'

const wanted = []
const formatted = []
const [{ createList, findEntry, getList, listApi, listInfo, listSlices, PAGE_SIZE }] = await loadModules(['src/nativeCore/lists.js'], {
  formatEntry(data, _context, { key }) {
    formatted.push(data.videoId)
    return { key, title: data.title }
  },
  isHiddenEntry: data => data.hidden === true,
  isBlockedEntry: data => data.blocked === true,
  wantDetails: (data, context) => wanted.push(context.incognito ? `${data.videoId} without a trace` : data.videoId),
})

const read = input => {
  const slice = listSlices['list.items'].open(input)
  try {
    return slice.read()
  } finally {
    slice.close()
  }
}
const video = (videoId, extra = {}) => ({ type: 'video', videoId, title: videoId, ...extra })

test('a list crosses in parts of at most 100 entries that name what the user acts on', t => {
  const scope = effectScope(true)
  t.after(() => scope.stop())
  const items = shallowRef(Array.from({ length: 250 }, (_, index) => video(`v${index}`)))
  scope.run(() => createList('feed', { items: () => items.value }))

  assert.equal(read({ list: 'feed', offset: 0, limit: 5000 }).items.length, PAGE_SIZE)
  const last = read({ list: 'feed', offset: 200 })
  assert.deepEqual([last.count, last.items.length, last.items[0].key], [250, 50, 'video:v200'])
  assert.equal(findEntry({ list: 'feed', key: last.items[3].key }).data.videoId, 'v203')

  // An entry keeps its key when others before it go.
  items.value = items.value.slice(100)
  assert.equal(findEntry({ list: 'feed', key: 'video:v203' }).index, 103)
  assert.equal(findEntry({ list: 'feed', key: 'video:v3' }), null)
})

test('a change to one entry formats only that one, and what changed in place shows once it is listed again', t => {
  const scope = effectScope(true)
  t.after(() => scope.stop())
  const playing = reactive(video('playing'))
  const stored = video('stored')
  const items = shallowRef([playing, stored])
  scope.run(() => createList('history', { items: () => items.value }))
  const slice = listSlices['list.items'].open({ list: 'history' })
  t.after(() => slice.close())
  const titles = () => slice.read().items.map(item => item.title)
  titles()

  formatted.length = 0
  playing.title = 'Renamed'
  assert.deepEqual(titles(), ['Renamed', 'stored'])
  assert.deepEqual(formatted, ['playing'])

  // Stores change their entries without a proxy, and then only the array is new.
  stored.title = 'Renamed too'
  items.value = [stored, playing]
  assert.deepEqual(titles(), ['Renamed too', 'Renamed'])
})

test('entries that repeat get keys of their own, and hidden ones leave the list', t => {
  const scope = effectScope(true)
  t.after(() => scope.stop())
  scope.run(() => createList('mixed', { items: () => [video('a'), video('a'), video('b', { hidden: true }), video('c', { blocked: true })] }))
  const { items } = read({ list: 'mixed' })
  assert.deepEqual(items.map(item => item.key), ['video:a', 'video:a#1', 'video:c'])
  assert.equal(items[2].blocked, true)

  // IDs of articles are addresses, which can end like the key of a repeated entry.
  for (const ids of [['a', 'a', 'a#1', 'a'], ['a#1', 'a', 'a', 'a']]) {
    scope.run(() => createList('articles', { items: () => ids.map(id => video(id)) }))
    assert.equal(new Set(read({ list: 'articles' }).items.map(item => item.key)).size, ids.length)
  }

  listApi['list.visible']({ list: 'mixed', keys: ['video:c'] })
  assert.deepEqual(wanted.splice(0), ['c'])
  // A list that several tabs share, such as the queue, only learns this from the tab that shows it.
  listApi['list.visible']({ list: 'mixed', keys: ['video:c'], incognito: true })
  assert.deepEqual(wanted.splice(0), ['c without a trace'])
})

test('the next page loads once for several requests, and again after it failed', async t => {
  const scope = effectScope(true)
  t.after(() => scope.stop())
  t.mock.method(console, 'error', () => {})
  let calls = 0
  let fail = true
  scope.run(() => createList('paged', {
    items: () => [video('a')],
    hasMore: () => true,
    async more() {
      calls++
      await Promise.resolve()
      if (fail) throw new Error('No connection')
    },
  }))
  await Promise.all([listApi['list.more']({ list: 'paged' }), listApi['list.more']({ list: 'paged' })])
  assert.equal(calls, 1)
  assert.equal(listInfo(getList('paged')).error, 'No connection')
  fail = false
  await listApi['list.more']({ list: 'paged' })
  assert.deepEqual([calls, listInfo(getList('paged')).error], [2, null])
})

test('other items load their next page while one of the previous items is still on its way', async t => {
  const scope = effectScope(true)
  t.after(() => scope.stop())
  t.mock.method(console, 'error', () => {})
  const requests = []
  const list = scope.run(() => createList('sorted', {
    items: () => [video('a')],
    hasMore: () => true,
    more: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
  }))
  const previous = list.more()
  list.restart()
  assert.equal(listInfo(list).loadingMore, false)
  const next = list.more()
  assert.equal(requests.length, 2)
  requests[0].reject(new Error('Too late'))
  await previous
  assert.deepEqual([listInfo(list).loadingMore, listInfo(list).error], [true, null])
  requests[1].resolve()
  await next
  assert.equal(listInfo(list).loadingMore, false)
})

test('a list ends with its page, but not one that replaced it', () => {
  const first = effectScope(true)
  const second = effectScope(true)
  first.run(() => createList('page/videos', { items: () => [video('old')] }))
  second.run(() => createList('page/videos', { items: () => [video('new')] }))
  first.stop()
  assert.equal(read({ list: 'page/videos' }).items[0].title, 'new')
  second.stop()
  assert.equal(getList('page/videos'), undefined)
  assert.deepEqual(read({ list: 'page/videos' }).items, [])
})

test('details that failed to load are asked for again with the next look at their entry, and found ones are not', async t => {
  t.mock.method(console, 'warn', () => {})
  let online = false
  const asked = []
  const answer = (name, found, failed) => async () => {
    asked.push(name)
    return online ? found : failed()
  }
  const missing = () => null
  const getters = {
    getUseDeArrowTitles: true,
    getDeArrowCache: {},
    getUseSponsorBlock: true,
    getAvoidTranslation: 'entire_app',
    getChannelThumbnail: missing,
  }
  const [{ wantDetails: want }] = await loadModules(['src/nativeCore/format/details.js'], {
    store: { getters },
    usesDeArrowThumbnails: () => false,
    loadDeArrowDetails: answer('branding', true, () => false),
    getSponsorBlockVideoLabel: answer('label', null, () => { throw new Error('No connection') }),
    getOembedInfo: answer('title', { title: 'Original', author: null }, missing),
    fetchChannelInfo: answer('avatar', { name: 'Channel', thumbnail: 'https://example.com/avatar.jpg' }, missing),
    getCachedOembedInfo: missing,
    getCachedChannelInfo: missing,
    getResultAuthorThumbnailUrl: missing,
    unwrapEntry: entry => ({ type: entry.type, entry }),
  }, { shallow: true })
  const look = async () => {
    asked.length = 0
    want(video('abcdefghijk', { author: 'Channel', authorId: 'UC1' }), {})
    await new Promise(resolve => setImmediate(resolve))
    return asked.toSorted()
  }
  const all = ['avatar', 'branding', 'label', 'title']
  assert.deepEqual([await look(), await look()], [all, all])
  online = true
  assert.deepEqual([await look(), await look()], [all, []])
})
