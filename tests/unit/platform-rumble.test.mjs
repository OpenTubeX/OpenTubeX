import assert from 'node:assert/strict'
import test from 'node:test'

import { isBrowserCheckResponse, PlatformBrowserCheckError } from '../../src/platforms/browserCheck.js'
import rumble from '../../src/platforms/rumble.js'

const CDN = 'https://cdn.rumble.cloud'

/** @param {Record<string, unknown>} overrides */
function listedVideo(overrides) {
  return {
    object_type: 'video',
    url: 'https://rumble.com/v1abc11-example-video.html',
    relative_url: '/v1abc11-example-video.html',
    by: { type: 'channel', url: 'https://rumble.com/c/ExampleChannel', relative_url: '/c/ExampleChannel', name: 'Example Channel' },
    title: 'Example video',
    duration: 486,
    thumb: `${CDN}/video.jpg`,
    upload_date: '2026-11-12T00:30:00+00:00',
    live: false,
    live_datetime: null,
    livestream_status: null,
    watching_now: null,
    views: 2997,
    ...overrides
  }
}

/** @param {unknown[]} items */
function grid(items) {
  return `<rum-videos-grid>\n    <script type="application/json">\n        ${JSON.stringify({ items, analytics: {} })}\n    </script>\n</rum-videos-grid>`
}

// Trimmed from a channel's main page, which lists live streams first
const CHANNEL_PAGE = `<!DOCTYPE html><html><head><title>Example Channel</title>
<link rel=canonical href=https://rumble.com/c/ExampleChannel><link rel=next href="https://rumble.com/c/ExampleChannel?page=2">
<style>.channel-header--backsplash-img{width:100%}</style></head><body>
<h3 class="main-menu-heading"><span class="main-menu-item-label">Featured Channels</span></h3>
<div class="channel-header--container"><div class="channel-header--backsplash"><img class="channel-header--backsplash-img"
  src="${CDN}/banner.jpeg" alt="" width="1430" height="291" aria-hidden="true"
></div><div class="channel-header--content"><div class="channel-header--content-inner"><div class="constrained"><div
  class="channel-header--thumb"><img
    class="channel-header--img"
    src="${CDN}/avatar.jpeg"
    alt="Example Channel"
  ></div><div class="channel-header--title"><div class="flex items-center mb-1"><h1>Example &amp; Friends</h1><svg class="channel-header--verified verification-badge-icon" role=img><title>Verified</title><path d="M0 0"/></svg></div><span class="text-fjord"><span>1.2K Followers</span></span></div><div
  class="flex items-center shrink-0" hx-get="/-htmx/channel/update-action-buttons"><button class="btn-grey btn btn-medium">Join</button></div></div></div></div></div>
<section class="channel-listing__container border-box padded-content constrained">
${grid([
  listedVideo({ url: 'https://rumble.com/v1live1-example-radio.html?e9s=src_v1_ucp_a', title: 'Example radio', duration: 0, upload_date: '2022-08-26T13:09:59+00:00', live: true, livestream_status: 2, watching_now: 40, views: 23494073 }),
  listedVideo({ url: 'https://rumble.com/v1next1-example-premiere.html', title: 'Example premiere', duration: 0, live_datetime: '2099-01-01T18:00:00+00:00', livestream_status: 1, views: 0 }),
  listedVideo({}),
  { object_type: 'ad', url: 'https://ads.example.test/' }
])}
<rum-videos-grid><script type="application/json">{"items":[</script></rum-videos-grid>
${grid([
  listedVideo({ url: 'https://rumble.com/v1past1--example-broadcast.html', title: 'Example broadcast', duration: 7930, upload_date: '2026-11-11T03:39:32+00:00', livestream_status: 0, views: 4932 }),
  listedVideo({ url: 'https://rumble.com/v1repo1-example-repost.html', title: 'Example repost', upload_date: '2026-11-10T10:00:00+00:00', by: { url: 'https://rumble.com/user/OtherUser', name: 'Other User' } }),
  listedVideo({ url: 'https://evil.example.test/v1abc22-example.html', relative_url: null, title: 'Elsewhere' }),
  listedVideo({ url: 'javascript:alert(1)', relative_url: '/v1abc33-relative.html', title: 'Relative', thumb: 'http://cdn.example.test/insecure.jpg' })
])}
<a href="/c/ExampleChannel?page=2&amp;e9s=src_v1_ucp">2</a><a href="/c/ExampleChannel?page=17">17</a>
</section></body></html>`

// Trimmed from a channel search page, which shows avatars as background images,
// some of them on other sites
const CHANNEL_SEARCH_PAGE = `<html><head><style>.user-image--img--id-0 {
\tbackground-image: url(${CDN}/channel-avatar.jpeg);
}
.user-image--img--id-1 {
\tbackground-image: url(https://social.example.test/picture?type=small);
}</style></head><body>
<article class="flex items-center justify-between space-x-4">
  <a href="/c/ExampleChannel?e9s=src_v1_cmd%2Csrc_v1_s&sci=00000000" class="flex-none hover:no-underline">
    <i class='user-image user-image--img user-image--img--id-0 user-image--72 user-image--no-border' data-js=user-image></i></a>
  <a href="/c/ExampleChannel?e9s=src_v1_cmd" class="flex flex-grow flex-col min-w-0 hover:no-underline">
    <h3 class="flex items-center space-x-1 font-semibold text-sm">
      <span class="block truncate">Example O&#39;Channel</span>
      <span><svg class="w-3 h-3 verification-badge-icon" role=img><title>Verified</title><path d="M0 0"/></svg></span>
    </h3>
    <span class="text-sm text-fjord dark:text-bone">
      1,308,083&nbsp;
      Follower\t\t\t\t</span>
    <p class="mt-2 text-sm text-fjord">
      Example description.

Second line</p>
  </a>
  <div class="flex-none"><button>Follow</button></div>
</article>
<article class="flex items-center justify-between space-x-4">
  <a href="/user/example_user.2?e9s=src_v1_cmd" class="flex-none"><i class='user-image user-image--img user-image--img--id-1 user-image--72' data-js=user-image></i></a>
  <a href="/user/example_user.2?e9s=src_v1_cmd" class="flex flex-grow flex-col"><h3 class="flex"><span class="block truncate">example_user.2</span></h3>
    <span class="text-sm">15&nbsp; Follower </span></a>
</article>
<article class="flex items-center justify-between space-x-4">
  <a href="/category/example-news" class="flex-none"><i class='user-image user-image--letter'></i></a>
  <a href="/category/example-news"><h3><span class="block truncate">Example News</span></h3><span>20,330&nbsp; Follower</span></a>
</article>
<a class="leading-none px-2" href="/search/channel?page=2&q=example">2</a>
</body></html>`

function htmlFetch(pages) {
  const requests = []
  const fetcher = async (url, init) => {
    requests.push({ url, init })
    const html = pages[url]
    return html === undefined ? new Response('Not found', { status: 404 }) : new Response(html, { headers: { 'Content-Type': 'text/html' } })
  }
  return { fetcher, requests }
}

test('reads channel IDs from channel addresses only', () => {
  assert.equal(rumble.parseChannelUrl('https://rumble.com/c/ExampleChannel'), 'c/ExampleChannel')
  assert.equal(rumble.parseChannelUrl('https://www.rumble.com/c/ExampleChannel/videos?e9s=src_v1_cmd'), 'c/ExampleChannel')
  assert.equal(rumble.parseChannelUrl('https://rumble.com/c/c-6675109/livestreams'), 'c/c-6675109')
  assert.equal(rumble.parseChannelUrl(' https://rumble.com/user/Example_User.2 '), 'user/Example_User.2')
  assert.equal(rumble.parseChannelUrl('https://rumble.com/v1abc11-example-video.html'), null)
  assert.equal(rumble.parseChannelUrl('https://rumble.com/category/example-news'), null)
  assert.equal(rumble.parseChannelUrl('https://rumble.com/c/'), null)
  assert.equal(rumble.parseChannelUrl('https://rumble.com/c/Example%20Channel'), null)
  assert.equal(rumble.parseChannelUrl('https://rumble.com.example.test/c/ExampleChannel'), null)
  assert.equal(rumble.parseChannelUrl('https://user:pass@rumble.com/c/ExampleChannel'), null)
  assert.equal(rumble.parseChannelUrl('https://rumble.com:8443/c/ExampleChannel'), null)
  assert.equal(rumble.parseChannelUrl('ftp://rumble.com/c/ExampleChannel'), null)
  assert.equal(rumble.parseChannelUrl('not a channel'), null)
})

test('reads the channel header, with the canonical case of its ID', async () => {
  const { fetcher, requests } = htmlFetch({ 'https://rumble.com/c/examplechannel': CHANNEL_PAGE })

  assert.deepEqual(await rumble.getChannel(fetcher, 'c/examplechannel'), {
    platform: 'rumble',
    id: 'c/ExampleChannel',
    name: 'Example & Friends',
    url: 'https://rumble.com/c/ExampleChannel',
    avatar: `${CDN}/avatar.jpeg`,
    banner: `${CDN}/banner.jpeg`,
    followerCount: 1200
  })
  assert.equal(requests[0].init.credentials, 'include')
  assert.ok(requests[0].init.signal instanceof AbortSignal)

  // Channels without a banner or picture, with larger counts
  const plain = '<div class="channel-header--container"><div class="channel-header--content"><div class="channel-header--letter">E</div><h1>Example</h1><span><span>3.4M Followers</span></span></div></div>'
  assert.deepEqual(await rumble.getChannel(htmlFetch({ 'https://rumble.com/user/Example': plain }).fetcher, 'user/Example'), {
    platform: 'rumble', id: 'user/Example', name: 'Example', url: 'https://rumble.com/user/Example', followerCount: 3_400_000
  })

  assert.equal(await rumble.getChannel(fetcher, 'c/Missing'), null)
  assert.equal(await rumble.getChannel(fetcher, '../search'), null)
  assert.equal(requests.length, 2)

  // The channel page also has its first videos
  const { channel, page } = await rumble.getChannelWithPage(fetcher, 'c/examplechannel', 'videos')
  assert.deepEqual(channel, await rumble.getChannel(fetcher, 'c/examplechannel'))
  const { results, continuation } = await page
  assert.equal(continuation, '2')
  assert.deepEqual(results.map(result => [result.item.id, result.item.channelId]).slice(0, 2), [['v1live1', 'c/ExampleChannel'], ['v1next1', 'c/ExampleChannel']])
  assert.equal(results.length, 6)
  assert.equal(await rumble.getChannelWithPage(fetcher, 'c/Missing', 'videos'), null)
  assert.equal(requests.length, 5)
  await assert.rejects(rumble.getChannel(async () => new Response('', { status: 503 }), 'c/ExampleChannel'), /HTTP 503/)
})

test('lists the videos of a channel page, with live streams first in the feed', async () => {
  const lastPage = CHANNEL_PAGE.replace(/<link rel=next[^>]*>/, '').replace(/<a href="\/c\/ExampleChannel\?page=[^>]*>\d+<\/a>/g, '')
  const { fetcher, requests } = htmlFetch({
    'https://rumble.com/c/ExampleChannel': CHANNEL_PAGE,
    'https://rumble.com/c/ExampleChannel?page=2': lastPage
  })
  const channel = { platform: 'rumble', id: 'c/ExampleChannel', name: 'Example Channel', url: 'https://rumble.com/c/ExampleChannel' }

  const page = await rumble.getChannelPage(fetcher, channel, 'videos', null)
  assert.equal(page.continuation, '2')
  const items = page.results.map(result => result.item)
  assert.deepEqual(items.map(item => [item.url, item.title, item.channelId, item.author]), [
    ['https://rumble.com/v1live1-example-radio.html', 'Example radio', 'c/ExampleChannel', 'Example Channel'],
    ['https://rumble.com/v1next1-example-premiere.html', 'Example premiere', 'c/ExampleChannel', 'Example Channel'],
    ['https://rumble.com/v1abc11-example-video.html', 'Example video', 'c/ExampleChannel', 'Example Channel'],
    ['https://rumble.com/v1past1--example-broadcast.html', 'Example broadcast', 'c/ExampleChannel', 'Example Channel'],
    ['https://rumble.com/v1repo1-example-repost.html', 'Example repost', 'user/OtherUser', 'Other User'],
    ['https://rumble.com/v1abc33-relative.html', 'Relative', 'c/ExampleChannel', 'Example Channel']
  ])
  assert.ok(page.results.every(result => result.kind === 'item' && result.item.platform === 'rumble'))
  assert.deepEqual(items[0], {
    platform: 'rumble',
    id: 'v1live1',
    url: 'https://rumble.com/v1live1-example-radio.html',
    title: 'Example radio',
    author: 'Example Channel',
    channelId: 'c/ExampleChannel',
    thumbnail: `${CDN}/video.jpg`,
    published: Date.parse('2022-08-26T13:09:59+00:00'),
    viewCount: 40,
    isLive: true
  })
  assert.equal(items[1].isUpcoming, true)
  assert.equal(items[1].published, Date.parse('2099-01-01T18:00:00+00:00'))
  assert.equal(items[1].duration, undefined)
  assert.equal(items[2].duration, 486)
  assert.equal(items[2].viewCount, 2997)
  assert.equal(items[2].published, Date.parse('2026-11-12T00:30:00+00:00'))
  assert.equal(items[3].isLive, undefined)
  assert.equal(items[5].thumbnail, '')

  const next = await rumble.getChannelPage(fetcher, channel, 'videos', page.continuation)
  assert.equal(next.continuation, null)
  // Pages after the last one are missing
  assert.deepEqual(await rumble.getChannelPage(fetcher, channel, 'videos', '3'), { results: [], continuation: null })
  assert.deepEqual(requests.map(request => request.url), [
    'https://rumble.com/c/ExampleChannel',
    'https://rumble.com/c/ExampleChannel?page=2',
    'https://rumble.com/c/ExampleChannel?page=3'
  ])
  assert.deepEqual(await rumble.getChannelPage(fetcher, channel, 'playlists', null), { results: [], continuation: null })
  assert.deepEqual(await rumble.getChannelPage(fetcher, channel, 'videos', 'invalid'), { results: [], continuation: null })
  assert.equal(requests.length, 3)

  const latest = await rumble.getLatestItems(fetcher, channel)
  assert.deepEqual(latest.map(item => item.id), ['v1live1', 'v1next1', 'v1abc11', 'v1abc33', 'v1past1', 'v1repo1'])

  // A channel without videos has none, in each language Rumble has, but a
  // page without a listing it can read fails, so the feed keeps the channel's
  // earlier items
  const other = htmlFetch({
    'https://rumble.com/c/EmptyChannel': '<main><section class="channel-listing__container border-box">\n\t\t\tKeine Videos gefunden\t\t</section></main>',
    'https://rumble.com/c/LoadingChannel': '<main><section class="channel-listing__container">Loading videos...</section></main>',
    'https://rumble.com/c/ChangedChannel': '<main><section class="channel-listing__container"><div class="videos-grid"><a href="/v1abc11-example.html">Video</a></div></section></main>'
  })
  assert.deepEqual(await rumble.getChannelPage(other.fetcher, { ...channel, id: 'c/EmptyChannel' }, 'videos', null), { results: [], continuation: null })
  for (const id of ['c/ChangedChannel', 'c/LoadingChannel']) {
    await assert.rejects(rumble.getLatestItems(other.fetcher, { ...channel, id }), /no videos it can read/)
  }
})

test('searches videos, with the avatars of their channels', async () => {
  const requests = []
  const fetcher = async (url, init) => {
    requests.push({ url, init })
    return Response.json({
      user: { logged_in: false },
      data: {
        has_more: !url.includes('offset='),
        items: [
          listedVideo({ by: { url: 'https://rumble.com/user/ExampleUser', name: 'Example User', thumb: `${CDN}/avatar.jpeg` } }),
          listedVideo({ url: 'https://rumble.com/v1live1-example-live.html', title: 'Example live', duration: 0, livestream_status: 2, watching_now: 21, by: { url: 'https://rumble.com/c/ExampleChannel', name: 'Example Channel', thumb: null } }),
          listedVideo({ url: 'https://rumble.com/v1ext11-example.html', by: { url: 'https://rumble.com/c/Other', name: 'Other', thumb: 'https://social.example.test/picture' } }),
          listedVideo({ url: 'https://rumble.com/v1nobody-example.html', by: null }),
          listedVideo({}),
          { object_type: 'ad', url: 'https://ads.example.test/' }
        ]
      }
    })
  }

  const page = await rumble.search(fetcher, ' example query ', 'videos', null)
  assert.equal(requests[0].url, 'https://rumble.com/service.php?name=media.search&api=7&query=example+query')
  assert.equal(requests[0].init.credentials, 'include')
  assert.equal(page.continuation, '2')
  assert.deepEqual(page.results[0], {
    kind: 'item',
    item: {
      platform: 'rumble',
      id: 'v1abc11',
      url: 'https://rumble.com/v1abc11-example-video.html',
      title: 'Example video',
      author: 'Example User',
      channelId: 'user/ExampleUser',
      authorAvatar: `${CDN}/avatar.jpeg`,
      thumbnail: `${CDN}/video.jpg`,
      published: Date.parse('2026-11-12T00:30:00+00:00'),
      duration: 486,
      viewCount: 2997
    }
  })
  // Avatars on other sites aren't loaded
  assert.deepEqual(page.results.slice(1).map(({ item }) => [item.id, item.author, item.channelId, item.authorAvatar, item.isLive, item.viewCount]), [
    ['v1live1', 'Example Channel', 'c/ExampleChannel', undefined, true, 21],
    ['v1ext11', 'Other', 'c/Other', undefined, undefined, 2997],
    ['v1nobody', '', '', undefined, undefined, 2997]
  ])

  const next = await rumble.search(fetcher, 'example', 'videos', '3', undefined, { sort: 'date', time: 'week', duration: '20-' })
  assert.equal(requests[1].url, 'https://rumble.com/service.php?name=media.search&api=7&query=example&sort=date&date=this-week&duration=long&offset=100')
  assert.equal(next.continuation, null)
  assert.deepEqual(await rumble.search(fetcher, '  ', 'videos', null), { results: [], continuation: null })
  assert.deepEqual(await rumble.search(fetcher, 'example', 'playlists', null), { results: [], continuation: null })
  assert.equal(requests.length, 2)

  // Searches without results differ from errors and formats it can't read
  const respond = data => rumble.search(async () => Response.json({ data }), 'example', 'videos', null)
  assert.deepEqual(await respond({ items: [], has_more: false }), { results: [], continuation: null })
  await assert.rejects(respond({ success: false, error: 'Failed' }), /no search results/)
  await assert.rejects(respond({ items: [{ link: 'https://rumble.com/v1abc11-example.html' }], has_more: true }), /no search results it can read/)
})

test('searches channels', async () => {
  const { fetcher } = htmlFetch({ 'https://rumble.com/search/channel?q=example': CHANNEL_SEARCH_PAGE })

  const page = await rumble.search(fetcher, 'example', 'channels', null)
  assert.equal(page.continuation, '2')
  assert.deepEqual(page.results, [
    {
      kind: 'channel',
      channel: {
        platform: 'rumble',
        id: 'c/ExampleChannel',
        name: 'Example O\'Channel',
        url: 'https://rumble.com/c/ExampleChannel',
        avatar: `${CDN}/channel-avatar.jpeg`,
        description: 'Example description. Second line',
        followerCount: 1_308_083
      }
    },
    {
      kind: 'channel',
      channel: {
        platform: 'rumble',
        id: 'user/example_user.2',
        name: 'example_user.2',
        url: 'https://rumble.com/user/example_user.2',
        followerCount: 15
      }
    }
  ])
})

test('reports when Cloudflare wants a browser to pass its check', async () => {
  const url = 'https://rumble.com/service.php?name=media.search&api=7&query=example'
  const fetcher = async () => new Response('Just a moment...', { status: 403, headers: { 'Content-Type': 'text/html', 'cf-mitigated': 'challenge' } })
  await assert.rejects(rumble.search(fetcher, 'example', 'videos', null), (error) => {
    assert.ok(error instanceof PlatformBrowserCheckError)
    assert.equal(error.platform, 'rumble')
    assert.equal(error.url, url)
    return true
  })
})

test('finds challenge pages without their header by the start of the page, and reads no more of other errors', async () => {
  const html = { 'Content-Type': 'text/html' }
  const challenge = `<!DOCTYPE html><html><head><title>Just a moment...</title><script>window._cf_chl_opt = {}</script></head><body>${'x'.repeat(200_000)}</body></html>`
  assert.equal(await isBrowserCheckResponse(new Response(challenge, { status: 403, headers: html })), true)
  let chunks = 0
  const endless = new ReadableStream({ pull: controller => { chunks++; controller.enqueue(new TextEncoder().encode('<p>Server error</p>'.repeat(1000))) } })
  assert.equal(await isBrowserCheckResponse(new Response(endless, { status: 500, headers: html })), false)
  assert.ok(chunks < 10, `read ${chunks} chunks`)
})
