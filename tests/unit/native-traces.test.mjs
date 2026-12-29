import assert from 'node:assert/strict'
import test from 'node:test'
import { connectNativeCore, until } from '../helpers/native-core.mjs'

const { default: store } = await import('../../src/renderer/store/index.js')
const { itemsApi } = await import('../../src/nativeCore/api/items.js')
const { respondToCore } = await import('../../src/nativeCore/shell/app.js')
const { openInternalPath } = await import('../../src/renderer/helpers/utils.js')
const { createList } = await import('../../src/nativeCore/lists.js')
const { searchApi } = await import('../../src/nativeCore/shell/search.js')
const { tabApi } = await import('../../src/nativeCore/shell/tabs.js')
const core = await connectNativeCore(itemsApi, searchApi, tabApi, { 'shell.respond': respondToCore })

const tab = (id, isIncognito) => ({
  id,
  title: 'Home',
  isPinned: false,
  isIncognito,
  isPlaying: false,
  isUnloaded: false,
  isLoading: false,
  loadState: 'loaded',
  mountRevision: 1,
  history: [{ route: '/home', title: 'Home', titlePending: false }],
  historyIndex: 0,
})
await core.call('shell.setTabs', {
  tabs: [tab('normal', false), tab('private', true)], closedTabs: [], activeTabId: 'private', presentedTabId: 'private', selectionRevision: 1, syncSessions: [],
})

test('a link that is searched in an incognito tab does not reach the search history', async () => {
  // The app opens the page once the core has done everything else.
  const opened = () => core.events.filter(({ event, data }) => event === 'appRequest' && data.kind === 'tabs.open').length
  const search = async (videoId, tabId) => {
    const before = opened()
    core.call('shell.search', { query: `https://www.youtube.com/watch?v=${videoId}`, tabId, previewTitle: `Video ${videoId}` })
    await until(() => opened() > before)
  }
  await search('private1234', 'private')
  // Neither from the tab on screen, nor from one that the core does not know yet.
  await search('private5678', undefined)
  await search('private9012', 'unknown')
  await search('normal12345', 'normal')
  await until(() => store.getters.getSearchHistoryEntries.length > 0)
  assert.deepEqual(store.getters.getSearchHistoryEntries.map(({ title }) => title), ['Video normal12345'])
})

test('opening an entry of a shared feed in an incognito tab leaves it new', async t => {
  /** @type {string[]} */
  const seen = []
  const media = { url: 'https://example.com/article', title: 'Article', isNew: true, platform: 'rss' }
  const list = createList('feed/test', {
    items: () => [{ type: 'media', ...media }],
    key: item => item.url,
    context: { page: 'subscriptions', setSeen: items => seen.push(...items.map(({ url }) => url)) },
  })
  t.after(() => list?.close?.())
  const target = { list: 'feed/test', key: 'https://example.com/article' }
  const openInNewTab = async incognito => {
    const menu = await core.call('menu.open', { ...target, incognito })
    await core.call('menu.run', { menu: menu.id, item: menu.items.find(({ label }) => label === 'Open in a New Tab').id })
  }
  await core.call('item.opened', { ...target, incognito: true })
  await openInNewTab(true)
  assert.deepEqual(seen, [])
  await core.call('item.opened', target)
  await openInNewTab(false)
  assert.deepEqual(seen, [media.url, media.url])
})

test('links opened from an incognito tab in new tabs leave their videos new', async t => {
  /** @type {string[]} */
  const seen = []
  t.after(store.subscribeAction(({ type, payload }) => { if (type === 'markSubscriptionVideoAsSeen') seen.push(payload) }))
  const openInTab = async (videoId, presentedTabId) => {
    await core.call('shell.setTabs', {
      tabs: [tab('normal', false), tab('private', true)], closedTabs: [], activeTabId: presentedTabId, presentedTabId, selectionRevision: 1, syncSessions: [],
    })
    const before = core.events.length
    const opened = openInternalPath({ path: `/watch/${videoId}`, title: 'Video', doCreateNewTab: true, makeActive: false, lazyLoad: true })
    const request = await until(() => core.events.slice(before).find(({ event, data }) => event === 'appRequest' && data.kind === 'tabs.create'))
    // The core gets to know the tab a moment after the app opened it.
    await core.call('shell.respond', { id: request.data.id, result: `new-${videoId}` })
    await opened
  }
  await openInTab('private1234', 'private')
  await openInTab('normal12345', 'normal')
  await until(() => seen.length > 0)
  assert.deepEqual(seen, ['normal12345'])
})

test('Open Link in the menu of a YouTube address stays in the tab that shows it', async () => {
  const menu = await core.call('menu.link', { url: 'https://www.youtube.com/playlist?list=PLaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', text: 'A playlist', isTitle: true })
  const before = core.events.length
  core.call('menu.run', { menu: menu.id, item: menu.items.find(({ label }) => label === 'Open Link').id })
  const request = await until(() => core.events.slice(before).find(({ event }) => event === 'appRequest'))
  assert.equal(request.data.kind, 'tabs.open')
  assert.match(JSON.stringify(request.data), /\/playlist\/PLa/)
})
