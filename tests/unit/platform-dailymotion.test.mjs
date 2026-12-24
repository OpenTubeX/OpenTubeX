import assert from 'node:assert/strict'
import test from 'node:test'

import dailymotion from '../../src/platforms/dailymotion.js'
import { findPlatformChannel } from '../../src/platforms/index.js'

const API = 'https://api.dailymotion.com'

function user(overrides = {}) {
  return {
    id: 'xuser1',
    username: 'example-user',
    screenname: 'Example User',
    url: 'https://www.dailymotion.com/example-user',
    avatar_360_url: 'https://images.example.test/avatar.jpg',
    cover_url: 'https://images.example.test/cover.jpg',
    description: 'First line<br /><br />Tom &amp; Jerry &#38; <b>friends</b>',
    followers_total: 42,
    status: 'active',
    ...overrides
  }
}

function video(index, overrides = {}) {
  return {
    id: `xvideo${index}`,
    title: ` Video ${index} `,
    owner: 'xuser1',
    'owner.screenname': 'Example User',
    'owner.username': 'example-user',
    'owner.avatar_80_url': 'https://images.example.test/avatar-80.jpg',
    thumbnail_360_url: `https://images.example.test/${index}.jpg`,
    created_time: 1_700_000_000 + index,
    start_time: null,
    duration: 60 + index,
    views_total: 10 * index,
    mode: 'vod',
    onair: false,
    private: false,
    published: true,
    ...overrides
  }
}

/**
 * Answers requests with the response the handler returns for them.
 * @param {(url: URL) => Response} handler
 */
function fakeFetch(handler) {
  const requests = []
  const fetch = async (url, init) => {
    requests.push({ url: new URL(url), init })
    return handler(new URL(url))
  }
  return { fetch, requests }
}

test('reads usernames from user pages only', () => {
  const { parseChannelUrl } = dailymotion
  assert.equal(parseChannelUrl('https://www.dailymotion.com/example-user'), 'example-user')
  assert.equal(parseChannelUrl('dailymotion.com/example-user/videos'), 'example-user')
  assert.equal(parseChannelUrl('https://www.dailymotion.com/user/example-user'), 'example-user')
  assert.equal(parseChannelUrl('https://www.dailymotion.com/video/xvideo1'), null)
  assert.equal(parseChannelUrl('https://www.dailymotion.com/playlist/xlist1'), null)
  assert.equal(parseChannelUrl('https://www.dailymotion.com/example-user/other'), null)
  assert.equal(parseChannelUrl('https://www.dailymotion.com/..'), null)
  assert.equal(parseChannelUrl('https://www.dailymotion.com/a%2Fb'), null)
  assert.equal(parseChannelUrl('https://www.dailymotion.com.example.test/example-user'), null)
  assert.equal(parseChannelUrl('https://user@www.dailymotion.com/example-user'), null)
  assert.deepEqual(findPlatformChannel('https://www.dailymotion.com/example-user'), { platform: 'dailymotion', id: 'example-user' })
})

test('loads users by username with their xid, and finds no unknown ones', async () => {
  const { fetch, requests } = fakeFetch(url => url.pathname === '/user/example-user'
    ? Response.json(user())
    : Response.json({ error: { code: 404 } }, { status: 404 }))

  assert.deepEqual(await dailymotion.getChannel(fetch, 'example-user'), {
    platform: 'dailymotion',
    id: 'xuser1',
    name: 'Example User',
    url: 'https://www.dailymotion.com/example-user',
    avatar: 'https://images.example.test/avatar.jpg',
    banner: 'https://images.example.test/cover.jpg',
    description: 'First line\n\nTom & Jerry & friends',
    followerCount: 42
  })
  assert.equal(requests[0].init.credentials, 'omit')
  assert.equal(await dailymotion.getChannel(fetch, 'missing'), null)
  const requestCount = requests.length
  assert.equal(await dailymotion.getChannel(fetch, '..'), null)
  assert.equal(await dailymotion.getChannel(fetch, 'video'), null)
  assert.equal(requests.length, requestCount)
})

test('lists uploads newest first, with lives on air first in the feed and without private videos', async () => {
  let livesFail = false
  let liveEnded = false
  const { fetch, requests } = fakeFetch(url => {
    if (url.searchParams.get('flags') === 'live_onair') {
      return livesFail
        ? Response.json({ error: { code: 503 } }, { status: 503 })
        : Response.json({ list: [video(9, { mode: 'live', onair: true, duration: 0 })], has_more: false })
    }
    if (livesFail) {
      return Response.json({ list: [video(3), video(8, { mode: 'live', onair: true, duration: 0 })], has_more: false })
    }
    return Response.json({
      list: [
        video(3),
        video(2, { private: true }),
        video(1, { mode: 'live', onair: false, start_time: 4_000_000_000, duration: 0 }),
        ...liveEnded ? [video(9, { mode: 'live', onair: false })] : []
      ],
      has_more: url.searchParams.get('page') === '1'
    })
  })
  const channel = { platform: 'dailymotion', id: 'xuser1', name: 'Example User', url: 'https://www.dailymotion.com/example-user' }

  const page = await dailymotion.getChannelPage(fetch, channel, 'videos', null)
  assert.equal(requests[0].url.pathname, '/user/xuser1/videos')
  assert.equal(requests[0].url.searchParams.get('sort'), 'recent')
  assert.equal(page.continuation, '2')
  assert.deepEqual(page.results[0], {
    kind: 'item',
    item: {
      platform: 'dailymotion',
      id: 'xvideo3',
      url: 'https://www.dailymotion.com/video/xvideo3',
      title: 'Video 3',
      author: 'Example User',
      channelId: 'xuser1',
      authorAvatar: 'https://images.example.test/avatar-80.jpg',
      thumbnail: 'https://images.example.test/3.jpg',
      published: 1_700_000_003_000,
      duration: 63,
      viewCount: 30
    }
  })
  const upcoming = page.results[1].kind === 'item' && page.results[1].item
  assert.equal(upcoming.isUpcoming, true)
  assert.equal(upcoming.published, 4_000_000_000_000)
  assert.equal(upcoming.duration, undefined)
  assert.equal((await dailymotion.getChannelPage(fetch, channel, 'videos', '2')).continuation, null)

  const latest = await dailymotion.getLatestItems(fetch, channel)
  assert.deepEqual(latest.map(item => item.id), ['xvideo9', 'xvideo3', 'xvideo1'])
  assert.equal(latest[0].isLive, true)

  // The stream ended between both requests
  liveEnded = true
  const ended = await dailymotion.getLatestItems(fetch, channel)
  assert.deepEqual(ended.map(item => item.id), ['xvideo9', 'xvideo3', 'xvideo1'])
  assert.equal(ended[0].isLive, undefined)

  livesFail = true
  assert.deepEqual((await dailymotion.getLatestItems(fetch, channel)).map(item => item.id), ['xvideo8', 'xvideo3'])
})

test('searches videos and users page by page, but not playlists', async () => {
  const { fetch, requests } = fakeFetch(url => url.pathname === '/users'
    ? Response.json({ list: [user(), user({ id: 'xgone', status: 'deleted' })], has_more: false })
    : Response.json({ list: [video(1)], has_more: true }))

  const videos = await dailymotion.search(fetch, ' news ', 'videos', null)
  assert.equal(requests[0].url.origin, API)
  assert.equal(requests[0].url.searchParams.get('search'), 'news')
  assert.equal(videos.continuation, '2')
  await dailymotion.search(fetch, 'news', 'videos', videos.continuation)
  assert.equal(requests[1].url.searchParams.get('page'), '2')

  const users = await dailymotion.search(fetch, 'news', 'channels', null)
  assert.deepEqual(users.results.map(result => result.kind === 'channel' && result.channel.id), ['xuser1'])

  assert.deepEqual(await dailymotion.search(fetch, 'news', 'playlists', null), { results: [], continuation: null })
  assert.deepEqual(await dailymotion.search(fetch, 'news', 'videos', '0'), { results: [], continuation: null })
  assert.deepEqual(await dailymotion.search(fetch, 'n'.repeat(151), 'videos', null), { results: [], continuation: null })
  assert.equal(requests.length, 3)
})

test('loads a playlist with a page of its videos, and finds no unknown ones', async () => {
  const { fetch } = fakeFetch(url => {
    if (url.pathname === '/playlist/xlist1') {
      return Response.json({
        id: 'xlist1',
        name: 'Example Playlist',
        owner: 'xuser1',
        'owner.screenname': 'Example User',
        thumbnail_360_url: 'https://images.example.test/list.jpg',
        videos_total: 2,
        private: false
      })
    }
    if (url.pathname === '/playlist/xlist1/videos') return Response.json({ list: [video(1), video(2)], has_more: false })
    return Response.json({ error: { code: 404 } }, { status: 404 })
  })

  const { playlist, page } = await dailymotion.getPlaylist(fetch, 'xlist1', null)
  assert.deepEqual(playlist, {
    platform: 'dailymotion',
    id: 'xlist1',
    url: 'https://www.dailymotion.com/playlist/xlist1',
    title: 'Example Playlist',
    author: 'Example User',
    channelId: 'xuser1',
    thumbnail: 'https://images.example.test/list.jpg',
    itemCount: 2
  })
  assert.deepEqual(page.results.map(result => result.kind === 'item' && result.item.id), ['xvideo1', 'xvideo2'])
  assert.deepEqual(await dailymotion.getPlaylist(fetch, 'xmissing', null), { playlist: null, page: { results: [], continuation: null } })
  assert.deepEqual(await dailymotion.getPlaylist(fetch, '../user', null), { playlist: null, page: { results: [], continuation: null } })
})

test('sends the search filters that Dailymotion takes for videos, and none for users', async () => {
  const { fetch, requests } = fakeFetch(() => Response.json({ list: [], has_more: false }))
  const options = { sort: 'date', time: 'week', duration: 'three_to_twenty_mins' }
  await dailymotion.search(fetch, 'news', 'videos', null, undefined, options)
  const params = requests[0].url.searchParams
  assert.deepEqual([params.get('sort'), params.get('longer_than'), params.get('shorter_than')], ['recent', '3', '20'])
  assert.ok(Math.abs(Number(params.get('created_after')) - (Date.now() / 1000 - 7 * 86400)) < 60)
  await dailymotion.search(fetch, 'news', 'channels', null, undefined, options)
  await dailymotion.search(fetch, 'news', 'videos', null, undefined, { sort: 'relevance', time: '', duration: '' })
  for (const { url } of requests.slice(1)) assert.deepEqual([...url.searchParams.keys()].sort(), ['fields', 'limit', 'page', 'search'])
})
