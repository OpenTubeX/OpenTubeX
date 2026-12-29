import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { connectNativeCore, until } from '../helpers/native-core.mjs'

const { DBChannelIndexHandlers, DBHistoryHandlers, DBPlaylistHandlers, DBProfileHandlers, DBSettingHandlers, DBWatchStatsHandlers } = await import('../../src/datastores/handlers/index.js')
const { default: store } = await import('../../src/renderer/store/index.js')
const { getPlatform } = await import('../../src/platforms/index.js')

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

/** A request that waits for the connection. @type {Promise<void> | undefined} */
let connected
globalThis.fetch = window.fetch = async url => {
  const { pathname } = new URL(url, 'https://localhost')
  if (pathname.startsWith('/static/')) return new Response(readFileSync(new URL(`../..${pathname}`, import.meta.url)))
  if (pathname === `/api/v1/channels/${CHANNEL.id}`) {
    await connected
    return Response.json({ author: 'A renamed channel', authorId: CHANNEL.id, authorThumbnails: [], relatedChannels: [], tabs: ['videos'], isFamilyFriendly: true })
  }
  if (pathname === `/api/v1/channels/${CHANNEL.id}/videos`) return Response.json({ videos: [{ ...video('livevideo01', 'A loaded video'), published: NOW / 1000, videoThumbnails: [] }] })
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
  ...['texts', 'presets', 'marks', 'accounts', 'themes', 'invidious', 'downloadTemplates', 'externalTools', 'playerControls', 'quickSettings', 'watchPageLayout', 'captions', 'quickSpeeds', 'shortcuts', 'sync', 'syncDevices']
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

test('a channel replaces its saved copy, also in the shown tab, once the connection returns', async t => {
  await DBChannelIndexHandlers.saveChannel({ channelId: CHANNEL.id, name: CHANNEL.name, tabs: ['videos'] })
  await DBChannelIndexHandlers.saveTab({ channelId: CHANNEL.id, tab: 'videos', items: [video('savedvideo1', 'A saved video')], anchor: 'top', complete: true })
  const core = await connectNativeCore()
  await core.call('start')
  /** @type {() => void} */
  let connect = () => {}
  connected = new Promise(resolve => { connect = resolve })
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
  window.dispatchEvent(new window.Event('offline'))
  t.after(() => { Reflect.deleteProperty(navigator, 'onLine') })
  const latest = id => core.events.findLast(({ event, data }) => event === 'slice' && data.id === id)?.data.value
  const shows = (name, videoId) => until(() => latest('channel')?.name === name && latest('videos')?.items[0]?.id === videoId)
    .catch(() => assert.fail(JSON.stringify([latest('channel'), latest('videos')])))

  await core.call('slice.open', { id: 'channel', name: 'channel.page', input: { page: 'channel', id: CHANNEL.id } })
  await core.call('slice.open', { id: 'videos', name: 'list.items', input: { list: 'channel/videos' } })
  await shows(CHANNEL.name, 'savedvideo1')
  assert.notEqual(latest('channel').savedCopy, null)
  connect()
  await shows('A renamed channel', 'livevideo01')
  assert.equal(latest('channel').savedCopy, null)
})

test('the tab of a platform channel that loads with it keeps its videos when the user chooses another one meanwhile', async t => {
  const twitch = /** @type {any} */ (getPlatform('twitch'))
  const pageOf = id => ({ results: [{ kind: 'item', item: { platform: 'twitch', type: 'video', id, title: id, url: `https://www.twitch.tv/videos/${id}` } }], continuation: null })
  /** @type {() => void} */
  let answer = () => {}
  t.mock.method(twitch, 'getChannelWithPage', (request, id, tab) => new Promise(resolve => {
    answer = () => resolve({ channel: { platform: 'twitch', id, name: 'A streamer', url: 'https://www.twitch.tv/streamer' }, page: Promise.resolve(pageOf(tab)) })
  }))
  t.mock.method(twitch, 'getChannelPage', async (request, channel, tab) => pageOf(tab))
  const core = await connectNativeCore()
  const latest = id => core.events.findLast(({ event, data }) => event === 'slice' && data.id === id)?.data.value
  await core.call('slice.open', { id: 'streamer', name: 'platform.channel', input: { page: 'streamer', platform: 'twitch', id: '1' } })
  const [first, second] = twitch.channelTabs
  await core.call('platform.channel.selectTab', { page: 'streamer', tab: second })
  answer()
  for (const tab of [first, second]) {
    await core.call('slice.open', { id: tab, name: 'list.items', input: { list: `streamer/${tab}` } })
    await until(() => latest(tab)?.items.length > 0)
    assert.match(JSON.stringify(latest(tab).items), new RegExp(`videos/${tab}"`))
  }
})
