import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { connectNativeCore, until } from '../helpers/native-core.mjs'

const { DBHistoryHandlers, DBPlaylistHandlers, DBProfileHandlers, DBSettingHandlers, DBWatchStatsHandlers } = await import('../../src/datastores/handlers/index.js')
const { default: store } = await import('../../src/renderer/store/index.js')

const NOW = Date.now()
const CHANNEL = { id: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'A channel', thumbnail: null }
const video = (videoId, title) => ({
  type: 'video',
  videoId,
  title,
  author: CHANNEL.name,
  authorId: CHANNEL.id,
  lengthSeconds: 600,
  viewCount: 5,
  published: NOW - 1000,
  isLive: false,
  isUpcoming: false,
})

globalThis.fetch = window.fetch = async url => {
  const { pathname } = new URL(url, 'https://localhost')
  if (pathname.startsWith('/static/')) return new Response(readFileSync(new URL(`../..${pathname}`, import.meta.url)))
  return Response.json(pathname.startsWith('/api/v1/search') ? [{ ...video('foundvideo1', 'A found video'), published: NOW / 1000, videoThumbnails: [] }] : [])
}
// Node has no locks, which keep the windows of the desktop app apart.
navigator.locks ??= { request: async (name, options, run) => (run ?? options)({ name }), query: async () => ({ held: [], pending: [] }) }

/** What each main page shows with a small library: the IDs or names in it. */
const PAGES = [
  ['home.page', { page: 'home' }, state => state.sections?.some(section => section.id === 'continueWatching' && section.list?.count > 0)],
  ['feeds.header', {}, state => state.followsAnything && state.tabs.length > 3],
  ...['videos', 'shorts', 'live', 'posts'].map(feed => ['feeds.youTube', { feed }, state => state.hasSources && state.list.count === 1]),
  ['feeds.new', {}, state => state.hasSources && ['videos', 'shorts', 'live', 'posts'].every(id => state.sections.find(section => section.id === id).list.count === 1)],
  ['feeds.platforms', {}, state => state.sections.length === 3 && state.empty !== null],
  ['feeds.rss', {}, state => state.empty !== null],
  ['history.page', { page: 'history' }, state => state.list?.count === 1],
  ['playlists.overview', { page: 'playlists' }, state => JSON.stringify(state).includes('"count":1')],
  ['playlists.page', { page: 'playlist', id: 'saved', own: true }, state => state.title === 'A playlist' && state.list?.count === 1],
  ['channels.page', { page: 'channels' }, state => state.list?.count === 1],
  ['search.page', { page: 'search', route: '/search/video', tab: 'tab' }, state => state.list?.count === 1],
  ['stats.page', { page: 'stats' }, state => JSON.stringify(state).match(/"seconds":[1-9]/)],
  ['notes.page', { page: 'notes' }, state => state !== null],
  ['downloads.page', { page: 'downloads' }, state => state !== null],
  ['profiles.list', {}, state => state.profiles.length > 0],
  ['shell.navigation', {}, state => JSON.stringify(state).includes('/subscriptions')],
  ['shell.profiles', {}, state => state.profiles.length > 0],
  ['shell.searchField', { tabId: 'tab' }, state => state.placeholder !== ''],
  ['shell.quickSettings', { path: '/home' }, state => state.length > 0 && state.every(section => section.settings.length > 0)],
  // The parts of the settings that the app does not know by itself
  ['settings.states', {}, state => state.hidden.length > 0],
  ...['texts', 'presets', 'marks', 'accounts', 'themes', 'invidious', 'downloadTemplates', 'externalTools', 'playerControls', 'quickSettings', 'captions', 'quickSpeeds', 'shortcuts', 'sync', 'syncDevices']
    .map(name => [`settings.${name}`, {}, state => Object.keys(state).length > 0]),
]

test('the main pages show a small library', async t => {
  for (const [id, value] of Object.entries({
    currentLocale: 'en-US',
    defaultProfile: 'allChannels',
    defaultInvidiousInstance: 'https://invidious.example',
    backendPreference: 'invidious',
    fetchSubscriptionsAutomatically: false,
    enableWatchStats: true,
    showNewSubscriptionFeed: true,
    enableRssFeeds: true,
  })) await DBSettingHandlers.upsert(id, value)
  await DBProfileHandlers.create({ _id: 'allChannels', name: 'All Channels', bgColor: '#000000', textColor: '#ffffff', subscriptions: [CHANNEL] })
  await DBHistoryHandlers.upsert({ ...video('watched0001', 'A watched video'), watchProgress: 60, timeWatched: NOW, isWatched: false })
  await DBPlaylistHandlers.create({
    _id: 'saved',
    playlistName: 'A playlist',
    protected: false,
    description: '',
    createdAt: NOW,
    lastUpdatedAt: NOW,
    videos: [{ ...video('playlist001', 'A saved video'), timeAdded: NOW, playlistItemId: 'item' }],
  })
  await DBWatchStatsHandlers.addWatchTime(new Date(NOW).toLocaleDateString('sv'), 600, null)
  const core = await connectNativeCore()
  await core.call('start')
  await core.call('loadLibrary')
  // Node has no IndexedDB, which keeps the feeds of the app
  const feedOf = entries => ({ [CHANNEL.id]: { timestamp: new Date(NOW), ...entries } })
  store.commit('setCaches', {
    videos: feedOf({ videos: [{ ...video('feedvideo01', 'A new video'), isNewInSubscriptionFeed: true }] }),
    shorts: feedOf({ videos: [{ ...video('feedshort01', 'A new Short'), isNewInSubscriptionFeed: true }] }),
    liveStreams: feedOf({ videos: [{ ...video('feedlive001', 'A new stream'), isLive: true, isNewInSubscriptionFeed: true }] }),
    communityPosts: feedOf({ posts: [{ postId: 'post', postText: 'A new post', author: CHANNEL.name, authorId: CHANNEL.id, authorThumbnails: [], publishedTime: NOW, voteCount: 1, commentCount: 0, postContent: null, isNewInSubscriptionFeed: true }] }),
  })
  store.commit('setSubscriptionCacheReady', true)
  store.commit('setSubscriptionCacheLoadFailed', false)

  for (const [index, [name, input, isFilled]] of PAGES.entries()) {
    await t.test(`${name} ${JSON.stringify(input)}`, async () => {
      const id = `slice${index}`
      const latest = () => core.events.findLast(event => event.event === 'slice' && event.data.id === id)?.data.value
      await core.call('slice.open', { id, name, input })
      await until(() => latest() !== undefined && isFilled(latest())).catch(() => assert.fail(`${name} shows ${JSON.stringify(latest())}`))
      await core.call('slice.close', { id })
    })
  }
})
