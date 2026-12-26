import assert from 'node:assert/strict'
import test from 'node:test'
import { reactive } from 'vue'

import { setUpComponent } from '../helpers/mount-component.mjs'

/** youtubei.js keeps a channel's tabs in the page's memo */
function pageWithFirstTab(url) {
  return { contents_memo: { getType: () => [{ endpoint: { metadata: { url } } }] } }
}

const LOADERS = [
  'getChannelHomeLocal', 'getChannelAboutLocal', 'getChannelVideosLocal', 'getChannelShortsLocal', 'getChannelLiveLocal', 'getChannelPodcastsLocal',
  'getChannelReleasesLocal', 'getChannelCoursesLocal', 'getChannelShowsLocal', 'getChannelPlaylistsLocal', 'getCommunityPostsLocal',
  'channelInvidiousVideos', 'channelInvidiousShorts', 'channelInvidiousLive', 'channelInvidiousPodcasts', 'channelInvidiousReleases',
  'channelInvidiousCourses', 'channelInvidiousShows', 'getPlaylistsInvidious', 'getCommunityPostsInvidious',
]

/** A channel page with these tabs. `fetched` lists the tab loaders it calls. */
async function channelView({ routeTab, tabs = ['videos', 'shorts', 'live', 'playlists', 'community'], stand } = {}) {
  const fetched = []
  const dispatched = []
  const channel = await setUpComponent('src/renderer/views/Channel/Channel.vue', {
    stand: {
      ...Object.fromEntries(LOADERS.map(name => [name, () => { fetched.push(name) }])),
      process: { env: { SUPPORTS_LOCAL_API: true } },
      setTimeout() {},
      document: { getElementById: () => null },
      useRoute: () => ({ params: { currentTab: routeTab }, query: {} }),
      store: {
        getters: { getActiveProfile: { subscriptions: [] }, getSubscribedChannelsById: new Map() },
        dispatch: (action) => { dispatched.push(action) },
      },
      requestLocalWithFallback: (_backends, signal, request) => request(signal),
      getLocalChannel: async () => ({
        memo: new Map(),
        metadata: {},
        tabs: ['Videos'],
        page: pageWithFirstTab('/@channel/videos'),
        has_about: true,
        has_search: true,
        has_videos: tabs.includes('videos'),
        has_shorts: tabs.includes('shorts'),
        has_live_streams: tabs.includes('live'),
        has_playlists: tabs.includes('playlists'),
        has_shows: tabs.includes('shows'),
        has_community: tabs.includes('community'),
      }),
      parseLocalChannelHeader: () => ({ id: 'UCchannel', name: 'Channel', tags: [] }),
      invidiousGetChannelInfo: async () => ({
        author: 'Channel',
        authorId: 'UCchannel',
        authorThumbnails: [],
        relatedChannels: [],
        tabs: [...tabs, 'about'],
      }),
      setErrorMessage: (message) => { throw new Error(`unexpected error: ${message}`) },
      showApiErrorToast: (message, error) => { throw error },
      ...stand,
    },
  })
  channel.id.value = 'UCchannel'
  channel.latestVideos.value = [{ videoId: 'video' }]
  channel.latestCommunityPosts.value = [{ postId: 'post' }]
  return { channel, fetched, dispatched }
}

for (const api of ['local', 'invidious']) {
  const load = api === 'local' ? 'getChannelLocal' : 'getChannelInfoInvidious'
  const videos = api === 'local' ? 'getChannelVideosLocal' : 'channelInvidiousVideos'
  const playlists = api === 'local' ? 'getChannelPlaylistsLocal' : 'getPlaylistsInvidious'

  test(`opening a channel fetches only its current tab (${api})`, async () => {
    const view = await channelView()
    await view.channel[load]()
    assert.equal(view.channel.currentTab.value, 'videos')
    assert.deepEqual(view.fetched.filter(name => name !== 'getChannelHomeLocal'), [videos])
    assert.deepEqual(view.channel.channelTabs.value, ['videos', 'shorts', 'live', 'playlists', 'community', 'about'],
      'tab visibility still comes from the channel')

    view.channel.changeTab('playlists')
    view.channel.changeTab('videos')
    view.channel.changeTab('playlists')
    assert.deepEqual(view.fetched.filter(name => name !== 'getChannelHomeLocal'), [videos, playlists],
      'switching fetches a tab once')

    view.channel.changeTab('search')
    assert.equal(view.fetched.length, 2, 'the search tab loads through its own search')
  })

  test(`a tab from the route loads first, and a switch during the base load gives way to it (${api})`, async () => {
    const view = await channelView({ routeTab: 'playlists' })
    const loading = view.channel[load]()
    view.channel.changeTab('live')
    assert.deepEqual(view.fetched, [], 'nothing can load before the channel is known')
    await loading
    // As before lazy tabs, the finished load shows the tab from the route.
    assert.equal(view.channel.currentTab.value, 'playlists')
    assert.deepEqual(view.fetched.filter(name => name !== 'getChannelHomeLocal'), [playlists])
  })

  test(`the shows tab is listed and fetched when opened (${api})`, async () => {
    const shows = api === 'local' ? 'getChannelShowsLocal' : 'channelInvidiousShows'
    const view = await channelView({ tabs: ['videos', 'shows', 'playlists'] })
    await view.channel[load]()
    assert.deepEqual(view.channel.channelTabs.value, ['videos', 'shows', 'playlists', 'about'])
    view.channel.changeTab('shows')
    assert.deepEqual(view.fetched.filter(name => name !== 'getChannelHomeLocal'), [videos, shows])
  })

  test(`reloading a channel fetches its tabs again (${api})`, async () => {
    const view = await channelView()
    await view.channel[load]()
    view.channel.id.value = 'UCother'
    view.channel.channelInstance = null
    await view.channel[load]()
    assert.deepEqual(view.fetched.filter(name => name !== 'getChannelHomeLocal'), [videos, videos])
  })
}

test('the local home tab is parsed once at load for related channels, not refetched on switch', async () => {
  const view = await channelView({
    stand: {
      getLocalChannel: async () => ({
        memo: new Map(), metadata: {}, tabs: ['Home'], page: pageWithFirstTab('/@channel/featured'), has_home: true, has_about: true, has_videos: true,
      }),
    },
  })
  await view.channel.getChannelLocal()
  view.channel.changeTab('home')
  assert.equal(view.channel.currentTab.value, 'home')
  assert.deepEqual(view.fetched, ['getChannelHomeLocal'])
  view.channel.changeTab('videos')
  assert.deepEqual(view.fetched, ['getChannelHomeLocal', 'getChannelVideosLocal'])
})

test('subscribing caches only the tabs that were fetched', async () => {
  const view = await channelView()
  await view.channel.getChannelInfoInvidious()
  view.dispatched.length = 0
  view.channel.handleSubscription()
  assert.deepEqual(view.dispatched, ['updateSubscriptionVideosCacheByChannel'])

  view.dispatched.length = 0
  view.channel.changeTab('community')
  // The community tab is still loading and caches its own posts when it finishes.
  view.channel.handleSubscription()
  assert.deepEqual(view.dispatched, ['updateSubscriptionVideosCacheByChannel'])

  await new Promise(resolve => setImmediate(resolve))
  view.dispatched.length = 0
  view.channel.handleSubscription()
  assert.deepEqual(view.dispatched, ['updateSubscriptionVideosCacheByChannel', 'updateSubscriptionPostsCacheByChannel'])

  // A sort change reloads the videos without fetchTab, and a failed load leaves
  // an empty list. Neither replaces the cached feed.
  view.dispatched.length = 0
  view.channel.elementListLoadingTabs.value.videos = true
  view.channel.latestCommunityPosts.value = []
  view.channel.handleSubscription()
  assert.deepEqual(view.dispatched, [])
})

test('a superseded Invidious channel load does not update the page', async () => {
  let respond
  const view = await channelView({ stand: { invidiousGetChannelInfo: () => new Promise(resolve => { respond = resolve }) } })
  const stale = view.channel.getChannelInfoInvidious()
  // The user navigates away and back to the same channel before it answers.
  view.channel.channelRouteGeneration++
  respond({ author: 'Stale', authorId: 'UCchannel', authorThumbnails: [], authorBanners: [], relatedChannels: [], tabs: ['videos'] })
  await stale
  assert.equal(view.channel.channelLoaded, false)
  assert.deepEqual(view.fetched, [])
})

test('switching backends invalidates tab requests from the earlier load', async () => {
  const view = await channelView()
  await view.channel.getChannelLocal()
  const localGeneration = view.channel.channelRouteGeneration
  // A local tab request falls back to Invidious while About is pending. The
  // invalidated request stops without clearing its loading state.
  view.channel.elementListLoadingTabs.value.about = true
  const isCurrentLocalRequest = view.channel.startElementListRequest('community')
  await view.channel.getChannelInfoInvidious()
  assert.ok(view.channel.channelRouteGeneration > localGeneration)
  assert.equal(isCurrentLocalRequest(), false, 'a late local response is ignored')
  assert.equal(view.channel.elementListLoadingTabs.value.about, undefined)
})

test('a failed page pauses automatic loading only while its tab is selected', async () => {
  let finishVideos
  const { channel } = await channelView({
    stand: {
      // Fails: the continuation stays unchanged once the request settles.
      channelInvidiousVideos: () => new Promise(resolve => { finishVideos = resolve }),
      getPlaylistsInvidiousMore: async () => { channel.playlistContinuationData.value = 'playlists-3' },
    },
  })
  channel.videoContinuationData.value = 'videos-2'
  channel.playlistContinuationData.value = 'playlists-2'

  const videos = channel.handleFetchMore()
  channel.currentTab.value = 'playlists'
  finishVideos()
  await videos
  assert.equal(channel.autoLoadPaused.value, false, 'the selected tab keeps loading automatically')

  channel.currentTab.value = 'videos'
  const retry = channel.handleFetchMore()
  finishVideos()
  await retry
  assert.equal(channel.autoLoadPaused.value, true, 'the failed tab waits for a click')

  channel.currentTab.value = 'playlists'
  await channel.handleFetchMore()
  assert.equal(channel.autoLoadPaused.value, false, 'a page that loads resumes automatic loading')
})

test('a superseded search page cannot pause the next search, and a new list loads automatically again', async () => {
  const pending = []
  const getters = reactive({ getBackendPreference: 'invidious' })
  const { channel } = await channelView({
    stand: {
      store: { getters },
      searchInvidiousChannel: () => new Promise(resolve => { pending.push(resolve) }),
    },
  })
  channel.currentTab.value = 'search'
  const video = { type: 'video', videoId: 'video' }

  channel.startElementListRequest('search')
  const firstSearch = channel.searchChannelInvidious()
  pending.shift()([video])
  await firstSearch
  const oldPageTwo = channel.handleFetchMore()

  // A new search starts while page 2 of the old one is still loading.
  channel.searchContinuationData.value = null
  channel.startElementListRequest('search')
  const newSearch = channel.searchChannelInvidious()
  pending.pop()([video])
  await newSearch
  pending.shift()([video])
  await oldPageTwo
  assert.equal(channel.autoLoadPaused.value, false, 'the new search keeps loading automatically')

  // Yattee servers ignore the page number, so their results end after the first page.
  getters.getBackendPreference = 'yattee'
  channel.searchContinuationData.value = null
  channel.startElementListRequest('search')
  const yatteeSearch = channel.searchChannelInvidious()
  pending.pop()([video])
  await yatteeSearch
  assert.equal(channel.searchContinuationData.value, null, 'a Yattee search has no next page')

  channel.autoLoadPaused.value = true
  channel.startElementListRequest('videos')
  assert.equal(channel.autoLoadPaused.value, true, 'a list loading in a hidden tab keeps the selected tab paused')
  channel.startElementListRequest('search')
  assert.equal(channel.autoLoadPaused.value, false, 'reloading a list, for example after sorting, resumes automatic loading')
})
