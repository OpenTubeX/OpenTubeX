import assert from 'node:assert/strict'
import test from 'node:test'
import { createSubscriptionBackgroundScheduler } from '../../src/main/subscriptionBackgroundScheduler.js'
import { createBackgroundSubscriptionRequests, fetchBackgroundSubscriptionChannel, parseBackgroundSubscriptionResponse, resolveBackgroundSubscriptionRequest } from '../../src/subscriptionBackgroundRequests.js'
import { createAndroidSubscriptionRefreshConfiguration } from '../../src/renderer/helpers/androidSubscriptionRefreshData.js'

for (const backend of ['local', 'invidious']) {
  for (const useRss of [true, false]) {
    test(`native configuration honors ${backend}, RSS=${useRss}, without backend fallback`, () => {
      const configuration = createAndroidSubscriptionRefreshConfiguration({ backend, useRss, fallback: false, profiles: [], intervals: {}, hiddenFeedTypes: [], instanceUrl: 'https://instance.example', authorization: 'Basic private' })
      for (const [feed, plans] of Object.entries(configuration.requests)) {
        for (const plan of plans) {
          const request = resolveBackgroundSubscriptionRequest(plan, feed, 'UCtest')
          assert.equal(new URL(request.url).hostname, backend === 'local' ? 'www.youtube.com' : 'instance.example')
          assert.equal(request.authorization, backend === 'local' ? undefined : 'Basic private')
          assert.ok(!request.url.includes('%CHANNEL%'))
        }
        // Shorts tabs and APIs omit dates, which would cost a watch page per Short on every refresh
        assert.equal(plans[0].format, feed === 'posts' ? backend : (useRss || feed === 'shorts' ? 'rss' : backend))
      }
    })
  }
}

test('fallback tries the other backend only when enabled and does not leak authorization', async () => {
  const requests = createBackgroundSubscriptionRequests({ backend: 'invidious', useRss: false, fallback: true, instanceUrl: 'https://instance.example', authorization: 'secret' })
  const urls = []
  const result = await fetchBackgroundSubscriptionChannel({ requests }, 'videos', 'UCtest', new AbortController().signal, async request => {
    urls.push(request.url)
    if (new URL(request.url).hostname === 'instance.example') throw new Error('Offline instance')
    assert.equal(request.authorization, undefined)
    return JSON.stringify({ contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { selected: true, content: {} } }] } } })
  })
  assert.equal(result.backgroundFormat, 'local')
  assert.equal(urls.length, 3)
})

test('Yattee servers are only asked for API feeds, never RSS or posts', () => {
  const plan = feeds => Object.fromEntries(Object.entries(feeds).map(([feed, requests]) => [feed, requests.map(request => request.format)]))
  const options = { backend: 'yattee', useRss: true, instanceUrl: 'https://yattee.example/', authorization: 'Basic secret' }

  const requests = createBackgroundSubscriptionRequests(options)
  assert.deepEqual(plan(requests), { videos: ['invidious'], shorts: ['invidious'], live: ['invidious'], posts: [] })
  assert.deepEqual(requests.live[0], { format: 'invidious', url: 'https://yattee.example/api/v1/channels/%CHANNEL%/streams', authorization: 'Basic secret' })

  const withFallback = createBackgroundSubscriptionRequests({ ...options, fallback: true })
  assert.deepEqual(plan(withFallback), {
    videos: ['invidious', 'rss', 'local', 'localPlaylist'],
    shorts: ['invidious', 'rss', 'localPlaylist', 'local'],
    live: ['invidious', 'rss', 'local'],
    posts: ['local']
  })
  // The RSS fallbacks are YouTube's own feeds
  assert.ok(Object.values(withFallback).flat().every(request => request.format !== 'rss' || request.url.startsWith('https://www.youtube.com/')))
})

test('malformed responses try the next source instead of saving an empty successful feed', async () => {
  const requests = createBackgroundSubscriptionRequests({ backend: 'local' })
  await assert.rejects(fetchBackgroundSubscriptionChannel({ requests }, 'videos', 'UCtest', new AbortController().signal, async () => '<html>error</html>'))
})

function channelPage(id, urls, layout = 'twoColumnBrowseResultsRenderer') {
  return {
    metadata: { channelMetadataRenderer: { externalId: id } },
    contents: {
      [layout]: {
        tabs: urls.map((url, index) => ({
          tabRenderer: {
            selected: index === 0,
            ...(index === 0 ? { content: { videoRenderer: { videoId: 'regular-video' } } } : {}),
            endpoint: { commandMetadata: { webCommandMetadata: { url } } }
          }
        }))
      }
    }
  }
}

test('background Shorts refresh asks a channel without Shorts for its tab first, and keeps the missing feeds as fallbacks', async () => {
  const requests = createBackgroundSubscriptionRequests({ useRss: true })
  const formats = []
  const fetchShorts = (tab) => fetchBackgroundSubscriptionChannel({ requests }, 'shorts', 'UCtest', new AbortController().signal, async request => {
    formats.push(request.format)
    if (request.format !== 'local') throw new Error('HTTP 404')
    return tab()
  }, undefined, { withoutShorts: true })

  // Its first Short is found on the tab, without asking the missing feed and playlist.
  const result = await fetchShorts(() => JSON.stringify(channelPage('UCtest', ['/@channel/shorts', '/@channel/videos'])))
  assert.equal(result.backgroundFormat, 'local')
  assert.deepEqual(formats, ['local'])

  formats.length = 0
  await assert.rejects(fetchShorts(() => { throw new Error('HTTP 500') }))
  assert.deepEqual(formats, ['local', 'rss', 'localPlaylist'])

  // The preferred backend's feed is still asked before the fallback backend.
  const fallbackRequests = createBackgroundSubscriptionRequests({ backend: 'invidious', fallback: true, instanceUrl: 'https://instance.example' })
  const asked = []
  await assert.rejects(fetchBackgroundSubscriptionChannel({ requests: fallbackRequests }, 'shorts', 'UCtest', new AbortController().signal, async request => {
    asked.push(`${new URL(request.url).hostname} ${request.format}`)
    throw new Error('HTTP 500')
  }, undefined, { withoutShorts: true }))
  assert.deepEqual(asked, ['instance.example invidious', 'instance.example rss', 'www.youtube.com local', 'www.youtube.com rss', 'www.youtube.com localPlaylist'])
})

for (const [feed, path] of Object.entries({ shorts: 'shorts', live: 'streams', posts: 'posts' })) {
  for (const useRss of [true, false]) {
    test(`background ${feed} refresh accepts a confirmed missing tab, RSS=${useRss}`, async () => {
      const requests = createBackgroundSubscriptionRequests({ useRss })
      const page = channelPage('UCtest', ['/@channel/videos'])
      const result = await fetchBackgroundSubscriptionChannel({ requests }, feed, 'UCtest', new AbortController().signal, async request => {
        if (request.format !== 'local') throw new Error('HTTP 404')
        return JSON.stringify(page)
      })
      assert.deepEqual(result, feed === 'posts' ? { comments: [] } : { videos: [] })
    })
  }

  test(`background ${feed} refresh accepts a channel without any content`, async () => {
    const requests = createBackgroundSubscriptionRequests({ useRss: false })
    // YouTube answers every tab of such a channel with an endpoint-less Home tab.
    const page = {
      metadata: { channelMetadataRenderer: { externalId: 'UCtest' } },
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [{
            tabRenderer: {
              title: 'Home',
              selected: true,
              content: {
                sectionListRenderer: { contents: [{ channelOwnerEmptyStateRenderer: { description: { simpleText: "This channel doesn't have any content" } } }] }
              }
            }
          }]
        }
      }
    }
    const result = await fetchBackgroundSubscriptionChannel({ requests }, feed, 'UCtest', new AbortController().signal, async request => {
      if (request.format !== 'local') throw new Error('HTTP 404')
      return JSON.stringify(page)
    })
    assert.deepEqual(result, feed === 'posts' ? { comments: [] } : { videos: [] })
    await assert.rejects(fetchBackgroundSubscriptionChannel({ requests }, feed, 'UCtest', new AbortController().signal, async request => {
      if (request.format !== 'local') throw new Error('HTTP 404')
      return JSON.stringify({ ...page, metadata: { channelMetadataRenderer: { externalId: 'UCother' } } })
    }))
  })

  test(`background ${feed} HTTP 404 verifies the channel before treating its tab as absent`, async () => {
    const requests = createBackgroundSubscriptionRequests({ useRss: false })
    const calls = []
    const result = await fetchBackgroundSubscriptionChannel({ requests }, feed, 'UCtest', new AbortController().signal, async request => {
      if (request.format !== 'local') throw new Error('HTTP 404')
      calls.push(request)
      if (JSON.parse(request.body).params) throw new Error('HTTP 404')
      return JSON.stringify(channelPage('UCtest', ['/@channel/videos']))
    })
    assert.deepEqual(result, feed === 'posts' ? { comments: [] } : { videos: [] })
    assert.equal(calls.length, 2)
    assert.equal(JSON.parse(calls[1].body).browseId, 'UCtest')
  })

  test(`background ${feed} errors stay errors for present tabs and unverified channels`, async () => {
    const requests = createBackgroundSubscriptionRequests({ useRss: false })
    const valid = channelPage('UCtest', ['/@channel/videos'])
    for (const page of [
      channelPage('UCtest', [`/@channel/${path}`]),
      channelPage('UCother', ['/@channel/videos']),
      { ...valid, alerts: [{ alertRenderer: { type: 'ERROR' } }] },
      { error: { code: 404 } },
      {},
      { ...valid, contents: { twoColumnBrowseResultsRenderer: { tabs: [] } } }
    ]) {
      await assert.rejects(fetchBackgroundSubscriptionChannel({ requests }, feed, 'UCtest', new AbortController().signal, async request => {
        if (request.format !== 'local' || JSON.parse(request.body).params) throw new Error('HTTP 404')
        return JSON.stringify(page)
      }))
    }
    for (const page of [channelPage('UCother', ['/@channel/videos']), { ...valid, metadata: undefined }]) {
      await assert.rejects(fetchBackgroundSubscriptionChannel({ requests }, feed, 'UCtest', new AbortController().signal, async request => {
        if (request.format !== 'local') throw new Error('HTTP 404')
        return JSON.stringify(page)
      }))
    }
  })
}

test('a channel that YouTube reports as gone fails as unavailable without asking other sources', async () => {
  const requests = createBackgroundSubscriptionRequests({ useRss: false, fallback: true, instanceUrl: 'https://invidious.example' })
  // The reason is shown above the feeds
  const gone = { alerts: [{ alertRenderer: { type: 'ERROR', text: { runs: [{ text: 'This channel was ' }, { text: 'removed.' }] } } }] }
  // A failed Live tab request is checked with the channel's page, which tells why
  for (const [feed, tabFails] of [['videos', false], ['live', true]]) {
    const formats = []
    await assert.rejects(fetchBackgroundSubscriptionChannel({ requests }, feed, 'UCtest', new AbortController().signal, async request => {
      formats.push(request.format)
      if (request.format !== 'local') throw new TypeError('Failed to fetch')
      if (tabFails && JSON.parse(request.body).params) throw new Error('HTTP 404')
      return JSON.stringify(gone)
    }), { message: 'This channel was removed.', channelUnavailable: true })
    assert.deepEqual(formats, tabFails ? ['local', 'local'] : ['local'])
  }
})

function configuration(interval = 100) {
  return {
    intervals: { videos: interval },
    profiles: [
      { id: 'all', channels: { videos: ['UC1', 'UC2'] } },
      { id: 'custom', channels: { videos: ['UC1'] } }
    ]
  }
}

test('background scheduling respects deadlines, deduplicates channels, and excludes foreground work', async () => {
  let now = 0
  const fetched = []
  const saved = []
  const scheduler = createSubscriptionBackgroundScheduler({ now: () => now, fetchChannel: async (_, feed, id) => { fetched.push(id); return { videos: [] } }, saveResult: async result => saved.push(result) })
  scheduler.configure(configuration())
  now = 100
  await scheduler.tick()
  assert.equal(fetched.length, 0)
  await scheduler.setBackground(true)
  await scheduler.tick()
  assert.deepEqual(fetched, ['UC1', 'UC2'])
  assert.equal(saved.filter(result => result.kind === 'channel').length, 3)
  assert.equal(saved.filter(result => result.kind === 'completion').length, 2)
  await scheduler.tick()
  assert.equal(fetched.length, 2)
  scheduler.completed('all', 'videos', 1000)
  now = 200
  await scheduler.tick()
  assert.equal(fetched.length, 3)
})

test('a channel that fails once is fetched again after the others and not listed', async () => {
  let now = 0
  const fetched = []
  const saved = []
  const scheduler = createSubscriptionBackgroundScheduler({
    now: () => now,
    fetchChannel: async (_, feed, id) => {
      fetched.push(id)
      if (id === 'UC1' && fetched.filter(fetchedId => fetchedId === 'UC1').length === 1) throw new Error('HTTP 500')
      return { videos: [] }
    },
    saveResult: async result => saved.push(result)
  })
  scheduler.configure(configuration())
  await scheduler.setBackground(true)
  now = 100
  await scheduler.tick()
  assert.deepEqual(fetched, ['UC1', 'UC2', 'UC1'])
  // The app imports results oldest first, so the loaded retry clears the saved failure
  const failure = saved.findIndex(result => result.kind === 'channelFailure' && result.channelId === 'UC1')
  const loaded = saved.findLastIndex(result => result.kind === 'channel' && result.channelId === 'UC1')
  assert.ok(failure !== -1 && failure < loaded)
  assert.ok(saved[failure].timestamp <= saved[loaded].timestamp)
  assert.deepEqual(saved.filter(result => result.kind === 'channel' && result.channelId === 'UC1').map(result => result.profileId).sort(), ['all', 'custom'])
  assert.deepEqual(saved.filter(result => result.kind === 'completion').map(result => result.profileId).sort(), ['all', 'custom'])
})

test('a channel whose retry is stopped by reopening keeps its first failure', async () => {
  let now = 0
  let attempts = 0
  let retryStarted
  const retrying = new Promise(resolve => { retryStarted = resolve })
  const saved = []
  const scheduler = createSubscriptionBackgroundScheduler({
    now: () => now,
    fetchChannel: (_, feed, id, signal) => {
      if (id !== 'UC1') return Promise.resolve({ videos: [] })
      if (++attempts === 1) return Promise.reject(new Error('HTTP 500'))
      retryStarted()
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
    },
    saveResult: async result => saved.push(result)
  })
  scheduler.configure(configuration())
  await scheduler.setBackground(true)
  now = 100
  const running = scheduler.tick()
  await retrying
  await scheduler.setBackground(false)
  await running
  assert.deepEqual(saved.filter(result => result.kind === 'channelFailure').map(result => [result.profileId, result.diagnostic.message]).sort(), [['all', 'HTTP 500'], ['custom', 'HTTP 500']])
  assert.equal(saved.some(result => result.kind === 'completion'), false)
})

test('a failed channel is saved for each profile, so the app lists it above the feed', async () => {
  let now = 0
  const fetched = []
  const saved = []
  const scheduler = createSubscriptionBackgroundScheduler({
    now: () => now,
    fetchChannel: async (_, feed, id) => {
      fetched.push(id)
      if (id === 'UC1') throw Object.assign(new Error('HTTP 404'), { channelUnavailable: true })
      if (id === 'UC2') throw Object.assign(new Error('HTTP 429'), { status: 429 })
      return { videos: [] }
    },
    saveResult: async result => saved.push(result)
  })
  scheduler.configure(configuration())
  await scheduler.setBackground(true)
  now = 100
  await scheduler.tick()
  // Channels that YouTube reports as gone or rate limits aren't fetched again after the others
  assert.deepEqual(fetched, ['UC1', 'UC2'])
  const failures = saved.filter(result => result.kind === 'channelFailure' && result.channelId === 'UC1')
  assert.deepEqual(failures.map(result => result.profileId).sort(), ['all', 'custom'])
  assert.deepEqual(failures[0], {
    kind: 'channelFailure',
    profileId: failures[0].profileId,
    feedType: 'videos',
    channelId: 'UC1',
    timestamp: 100,
    diagnostic: { category: 'subscription videos', backend: 'Subscription backend', lifecycle: 'background', failure: 'http', message: 'HTTP 404' },
    unavailable: true
  })
})

test('a loaded channel whose result could not be saved is not listed as failed', async () => {
  let now = 0
  const saved = []
  const scheduler = createSubscriptionBackgroundScheduler({
    now: () => now,
    fetchChannel: async () => ({ videos: [] }),
    saveResult: async result => {
      if (result.kind === 'channel' && result.profileId === 'all' && result.channelId === 'UC1') throw new Error('ENOSPC')
      saved.push(result)
    }
  })
  scheduler.configure(configuration())
  await scheduler.setBackground(true)
  now = 100
  await scheduler.tick()
  assert.equal(saved.some(result => result.kind === 'channelFailure'), false)
  assert.ok(saved.some(result => result.kind === 'channel' && result.profileId === 'custom' && result.channelId === 'UC1'))
  // Only the profile whose result is missing is retried sooner
  assert.deepEqual(saved.filter(result => result.kind === 'completion').map(result => result.profileId), ['custom'])
})

test('profiles sharing a channel get one fetch time, so the app imports it once', async () => {
  let now = 100
  const saved = []
  const scheduler = createSubscriptionBackgroundScheduler({ now: () => now++, fetchChannel: async () => ({ videos: [] }), saveResult: async result => saved.push(result) })
  scheduler.configure(configuration())
  await scheduler.setBackground(true)
  now = 1000
  await scheduler.tick()
  const shared = saved.filter(result => result.kind === 'channel' && result.channelId === 'UC1')
  assert.deepEqual(shared.map(result => result.profileId).sort(), ['all', 'custom'])
  assert.equal(shared[0].timestamp, shared[1].timestamp)
})

test('reopening waits for cancellation and does not save an aborted response or completion', async () => {
  let now = 0
  const resolveFetches = []
  const saved = []
  let calls = 0
  const scheduler = createSubscriptionBackgroundScheduler({ now: () => now, fetchChannel: () => { calls++; return new Promise(resolve => { resolveFetches.push(resolve) }) }, saveResult: async result => saved.push(result) })
  scheduler.configure(configuration())
  await scheduler.setBackground(true)
  now = 100
  const running = scheduler.tick()
  await scheduler.tick()
  assert.equal(calls, 2)
  let stopped = false
  const stopping = scheduler.setBackground(false).then(() => { stopped = true })
  await Promise.resolve()
  assert.equal(stopped, false)
  resolveFetches.forEach(resolve => resolve({ videos: [] }))
  await Promise.all([running, stopping])
  assert.deepEqual(saved, [])
})

test('disabling all intervals cancels current work and prevents future scheduled fetches', async () => {
  let now = 0
  let calls = 0
  const scheduler = createSubscriptionBackgroundScheduler({ now: () => now, fetchChannel: async () => { calls++; return {} }, saveResult: async () => {} })
  scheduler.configure(configuration())
  await scheduler.setBackground(true)
  scheduler.configure(configuration(0))
  now = 1000
  await scheduler.tick()
  assert.equal(calls, 0)
})

test('saved results survive restart and stale acknowledgements cannot remove a newer refresh', async () => {
  const { mkdtemp, rm, readdir } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createSubscriptionBackgroundResults } = await import('../../src/main/subscriptionBackgroundResults.js')
  const directory = await mkdtemp(join(tmpdir(), 'background-results-test-'))
  try {
    const store = createSubscriptionBackgroundResults(directory)
    const first = { kind: 'channel', profileId: 'all', feedType: 'videos', channelId: 'UC1', timestamp: 100, payload: { entries: [{ videoId: 'old' }] } }
    await store.save(first)
    const previous = await store.next()
    await store.save({ ...first, timestamp: 200, payload: { entries: [{ videoId: 'new' }] } })
    await store.acknowledge(previous.id)
    assert.equal((await readdir(directory)).length, 1)
    const reopened = createSubscriptionBackgroundResults(directory)
    const next = await reopened.next()
    assert.equal(next.payload.entries[0].videoId, 'new')
    await reopened.acknowledge(next.id)
    assert.equal(await reopened.next(), null)

    // A failure does not replace a fetched feed the app has not imported yet
    await reopened.save({ ...first, timestamp: 300 })
    await reopened.save({ kind: 'channelFailure', profileId: 'all', feedType: 'videos', channelId: 'UC1', timestamp: 400, diagnostic: {} })
    await reopened.retain(configuration())
    assert.equal((await readdir(directory)).length, 2)
    assert.equal((await reopened.next()).kind, 'channel')

    // The feed imported last continues before older results of other feeds,
    // so the app imports one feed after another
    await reopened.save({ ...first, feedType: 'shorts', timestamp: 100 })
    await reopened.save({ kind: 'completion', profileId: 'all', feedType: 'videos', timestamp: 400 })
    assert.equal((await reopened.next()).feedType, 'shorts')
    const videos = await reopened.next('videos')
    assert.deepEqual([videos.feedType, videos.kind], ['videos', 'channel'])
    await reopened.acknowledge(videos.id)
    assert.equal((await reopened.next('videos')).kind, 'channelFailure')
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('RSS parsing handles namespaces, escaped titles and CDATA, and rejects malformed feeds', async () => {
  const { parseBackgroundFeed } = await import('../../src/renderer/helpers/api/background-feed-parser.js')
  const text = '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/"><author><name>Channel &amp; friends</name></author><entry><yt:videoId>test</yt:videoId><title><![CDATA[A < B]]></title><published>2026-09-14T08:00:00Z</published><media:statistics views="42"/></entry></feed>'
  const [video] = parseBackgroundFeed({ backgroundFormat: 'rss', text }, 'shorts', 'UCtest', '')
  assert.equal(video.title, 'A < B')
  assert.equal(video.author, 'Channel & friends')
  assert.equal(video.authorId, 'UCtest')
  assert.equal(video.viewCount, 42)
  assert.equal(video.isShort, true)
  assert.equal(video.published, Date.parse('2026-09-14T08:00:00Z'))
  assert.throws(() => parseBackgroundFeed({ backgroundFormat: 'rss', text: '<feed><entry></feed>' }, 'videos', 'UCtest', ''))
})

test('the process parser normalizes a recorded Local API channel response without a DOM or store', async () => {
  const { readFile } = await import('node:fs/promises')
  const { gunzipSync } = await import('node:zlib')
  const { parseBackgroundFeed } = await import('../../src/renderer/helpers/api/background-feed-parser.js')
  const data = JSON.parse(gunzipSync(await readFile(new URL('../../e2e/fixtures/innertube/channel/shows-channel-info-and-videos/browse-43cf009333cb.0.json.gz', import.meta.url))))
  const videos = parseBackgroundFeed({ backgroundFormat: 'local', data }, 'videos', 'UCtest', '')
  assert.equal(videos.length, 30)
  assert.ok(videos.every(video => typeof video.videoId === 'string' && video.author === 'Blender'))
  assert.ok(videos.some(video => Number.isFinite(video.published)))
})

test('empty Live pages follow continuations before saving a result', async () => {
  const requests = createBackgroundSubscriptionRequests({ backend: 'local', useRss: false })
  const bodies = []
  const payload = await fetchBackgroundSubscriptionChannel({ requests }, 'live', 'UCtest', new AbortController().signal, async request => {
    const body = JSON.parse(request.body)
    bodies.push(body)
    return JSON.stringify(body.continuation
      ? { onResponseReceivedActions: [{ videoRenderer: { videoId: 'live' } }] }
      : { contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { ...channelPage('UCtest', ['/@channel/streams']).contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer, content: { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'next' } } } } } }] } } })
  })
  assert.equal(bodies.length, 2)
  assert.equal(bodies[1].continuation, 'next')
  assert.equal(bodies[1].browseId, undefined)
  assert.ok(payload.continuation)
})

test('closing the last window leaves process shutdown to Quit, including macOS reactivation', async () => {
  const { readFile } = await import('node:fs/promises')
  const vm = await import('node:vm')
  const source = await readFile(new URL('../../src/main/index.js', import.meta.url), 'utf8')
  const marker = "app.on('window-all-closed', "
  const markerIndex = source.indexOf(marker)
  assert.notEqual(markerIndex, -1, 'window-all-closed handler must exist')
  const start = markerIndex + marker.length
  const closingIndex = source.indexOf('\n  })', start)
  assert.ok(closingIndex > start, 'window-all-closed handler must have a closing boundary')
  const end = closingIndex + '\n  }'.length
  for (const [platform, enabled, quitting, expected] of [
    ['linux', false, false, ['cleanup']], ['linux', true, false, ['tray', 'background']], ['linux', true, true, ['cleanup']],
    ['darwin', false, false, []], ['darwin', true, false, ['tray', 'background']], ['darwin', true, true, ['cleanup']]
  ]) {
    const calls = []
    const closed = vm.runInNewContext(`(${source.slice(start, end)})`, {
      process: { platform },
      mainWindow: {},
      keepRefreshingInBackground: enabled,
      isQuitting: quitting,
      backgroundSubscriptions: {
        stop: () => calls.push('stop'),
        setBackground: async value => { assert.equal(value, true); calls.push('background') }
      },
      tray: { forgetHiddenWindows() {}, ensure: () => calls.push('tray') },
      handleQuit: () => calls.push('cleanup'),
    })
    closed()
    assert.deepEqual(calls, expected)
  }
})

test('background RSS enrichment distinguishes ordinary low-view uploads from scheduled premieres', async () => {
  const { parseAndEnrichBackgroundFeed } = await import('../../src/renderer/helpers/api/background-feed-parser.js')
  const text = '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/"><author><name>Channel</name></author>' + ['ordinary', 'premiere', 'live'].map(id => `<entry><yt:videoId>${id}</yt:videoId><title>${id}</title><published>2026-09-14T08:00:00Z</published><media:statistics views="1"/></entry>`).join('') + '</feed>'
  const requested = []
  const entries = await parseAndEnrichBackgroundFeed({ backgroundFormat: 'rss', text }, 'videos', 'UCtest', '', async request => {
    requested.push(request)
    if (request.url.endsWith('ordinary')) return 'var ytInitialPlayerResponse = {"videoDetails":{"isLive":false}};'
    if (request.url.endsWith('live')) return 'var ytInitialPlayerResponse = {"videoDetails":{"isLive":true},"microformat":{"playerMicroformatRenderer":{"liveBroadcastDetails":{"isLiveNow":true}}}};'
    return 'var ytInitialPlayerResponse = {"videoDetails":{"isLive":true,"isLiveContent":false},"isUpcoming":true,"scheduledStartTime":"1800000000"};'
  }, new AbortController().signal)
  assert.equal(entries[0].isUpcoming, false)
  assert.equal(entries[0].liveNow, undefined)
  assert.equal(entries[2].isUpcoming, false)
  assert.equal(entries[2].liveNow, true)
  assert.equal(entries[1].isUpcoming, true)
  assert.equal(entries[1].isPremiere, true)
  assert.equal(entries[1].published, 1800000000000)
  assert.equal(requested.length, 3)
  assert.ok(requested.every(request => request.authorization === undefined))
})

test('failed RSS enrichment remains retryable and cancellation prevents a completed result', async () => {
  const { isUnresolvedRssEntry, parseAndEnrichBackgroundFeed } = await import('../../src/renderer/helpers/api/background-feed-parser.js')
  const text = '<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/"><author><name>Channel</name></author><entry><yt:videoId>upload</yt:videoId><title>Upload</title><published>2026-09-14T08:00:00Z</published><media:statistics views="0"/></entry></feed>'
  const payload = { backgroundFormat: 'rss', text }
  const controller = new AbortController()
  const [entry] = await parseAndEnrichBackgroundFeed(payload, 'videos', 'UCtest', '', async () => { throw new Error('offline') }, controller.signal)
  assert.equal(entry.isUpcoming, undefined)
  // Closed-app refreshes don't save its thumbnail until a lookup tells what it is.
  assert.equal(isUnresolvedRssEntry(entry), true)
  await assert.rejects(parseAndEnrichBackgroundFeed(payload, 'videos', 'UCtest', '', async () => {
    controller.abort()
    throw controller.signal.reason
  }, controller.signal), { name: 'AbortError' })
})

test('Shorts date enrichment preserves known dates and validates fetched video identity', async () => {
  const { enrichShortPublicationDates } = await import('../../src/renderer/helpers/api/short-publication.js')
  const requested = []
  const entries = await enrichShortPublicationDates([
    { videoId: 'known', published: 123 }, { videoId: 'cached' }, { videoId: 'fresh' }
  ], async id => {
    requested.push(id)
    return `var ytInitialPlayerResponse = ${JSON.stringify({ videoDetails: { videoId: id }, microformat: { playerMicroformatRenderer: { publishDate: '2026-09-14T08:00:00Z' } } })};`
  }, [{ videoId: 'cached', published: 456 }])
  assert.deepEqual(requested, ['fresh'])
  assert.deepEqual(entries.map(entry => entry.published), [123, 456, Date.parse('2026-09-14T08:00:00Z')])
  await assert.rejects(enrichShortPublicationDates([{ videoId: 'fresh' }], async () => 'var ytInitialPlayerResponse = {"videoDetails":{"videoId":"other"},"microformat":{"playerMicroformatRenderer":{"publishDate":"2026-09-14"}}}'), /publication date/)
})

test('Shorts playlist dating loads only Shorts that can be new and pauses on a rate limit', async () => {
  // A fresh module, as the rate limit pause is shared by later lookups
  const { enrichShortPublicationDates } = await import('../../src/renderer/helpers/api/short-publication.js?rate-limit')
  const playerHtml = id => `var ytInitialPlayerResponse = ${JSON.stringify({ videoDetails: { videoId: id }, microformat: { playerMicroformatRenderer: { publishDate: '2026-09-14T08:00:00Z' } } })};`
  const playlist = Array.from({ length: 100 }, (_, index) => ({ videoId: `short${index}` }))
  let requested = []
  const fetchHtml = async id => { requested.push(id); return playerHtml(id) }

  // Without cached dates, only the RSS feed's window is loaded
  let entries = await enrichShortPublicationDates(playlist, fetchHtml, [], { newOnly: true })
  assert.equal(requested.length, 15)
  assert.deepEqual(entries.map(entry => entry.videoId), playlist.slice(0, 15).map(entry => entry.videoId))

  // With cached dates, only the Shorts ahead of the first cached one
  requested = []
  entries = await enrichShortPublicationDates(playlist, fetchHtml, [{ videoId: 'short2', published: 1 }, { videoId: 'short3', published: 1 }], { newOnly: true })
  assert.deepEqual(requested.sort(), ['short0', 'short1'])
  assert.deepEqual(entries.map(entry => entry.videoId), ['short0', 'short1', 'short2', 'short3'])

  // A rate limit stops the lookups in flight and the ones that follow
  requested = []
  const aborted = []
  await assert.rejects(enrichShortPublicationDates(playlist, async (id, signal) => {
    requested.push(id)
    if (id === 'short0') throw Object.assign(new Error('Watch page returned HTTP 429'), { status: 429 })
    await new Promise((resolve, reject) => signal.addEventListener('abort', () => { aborted.push(id); reject(signal.reason) }))
  }), { status: 429 })
  assert.deepEqual(aborted.sort(), ['short1', 'short2'])
  assert.equal(requested.length, 3)
  requested = []
  await assert.rejects(enrichShortPublicationDates(playlist, fetchHtml, [], { newOnly: true }), { status: 429 })
  assert.deepEqual(requested, [])

  // Lookups rejected by the pause do not extend it, so they resume once it ends
  const realNow = Date.now
  try {
    Date.now = () => realNow() + 10 * 60 * 1000
    await assert.rejects(enrichShortPublicationDates(playlist, fetchHtml, [], { newOnly: true }), { status: 429 })
    Date.now = () => realNow() + 16 * 60 * 1000
    await enrichShortPublicationDates(playlist, fetchHtml, [], { newOnly: true })
    assert.equal(requested.length, 15)
  } finally {
    Date.now = realNow
  }
})

test('utility completes missing Local Shorts dates without forwarding backend credentials', async () => {
  const { readFile } = await import('node:fs/promises')
  const vm = await import('node:vm')
  const { enrichShortPublicationDates } = await import('../../src/renderer/helpers/api/short-publication.js')
  const { mapConcurrently } = await import('../../src/renderer/helpers/concurrent-map.js')
  const source = await readFile(new URL('../../src/renderer/helpers/api/background-feed-parser.js', import.meta.url), 'utf8')
  const context = vm.createContext({
    AbortSignal,
    enrichShortPublicationDates,
    mapConcurrently,
    parseBackgroundFeed: payload => payload.entries ?? [{ videoId: 'short', isShort: true }]
  })
  vm.runInContext(source.slice(source.indexOf('export async function parseAndEnrichBackgroundFeed')).replace('export ', ''), context)
  const requests = []
  const [entry] = await context.parseAndEnrichBackgroundFeed({ backgroundFormat: 'local' }, 'shorts', 'UCtest', 'https://instance.example', async request => {
    requests.push(request)
    return 'var ytInitialPlayerResponse = {"videoDetails":{"videoId":"short"},"microformat":{"playerMicroformatRenderer":{"publishDate":"2026-09-14"}}};'
  }, new AbortController().signal)
  assert.equal(entry.published, Date.parse('2026-09-14'))
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'https://www.youtube.com/watch?v=short')
  assert.equal(requests[0].authorization, undefined)
  // Dates from an earlier run spare the watch page
  const [cached] = await context.parseAndEnrichBackgroundFeed({ backgroundFormat: 'local' }, 'shorts', 'UCtest', '', async request => {
    requests.push(request)
    return ''
  }, new AbortController().signal, [{ videoId: 'short', published: 123 }])
  assert.equal(cached.published, 123)
  assert.equal(requests.length, 1)
  // The app replaces its saved Shorts with the worker's, so a whole playlist is dated
  const playlist = Array.from({ length: 20 }, (_, index) => ({ videoId: `short${index}`, isShort: true }))
  const dated = await context.parseAndEnrichBackgroundFeed({ backgroundFormat: 'localPlaylist', entries: playlist }, 'shorts', 'UCtest', '', async ({ url }) => {
    const videoId = new URL(url).searchParams.get('v')
    return `var ytInitialPlayerResponse = {"videoDetails":{"videoId":"${videoId}"},"microformat":{"playerMicroformatRenderer":{"publishDate":"2026-09-14"}}};`
  }, new AbortController().signal)
  assert.equal(dated.length, 20)
  assert.ok(dated.every(entry => entry.published === Date.parse('2026-09-14')))
})

test('a disabled configuration stops due work before its persistence finishes', async () => {
  let now = 0
  let calls = 0
  const scheduler = createSubscriptionBackgroundScheduler({ now: () => now, fetchChannel: async () => { calls++; return {} }, saveResult: async () => {} })
  scheduler.configure(configuration())
  await scheduler.setBackground(true)
  now = 100
  scheduler.configure({ ...configuration(), enabled: false })
  await scheduler.tick()
  assert.equal(calls, 0)
})

test('a failed retention is retried for an identical worker configuration', async () => {
  const { readFile } = await import('node:fs/promises')
  const vm = await import('node:vm')
  const source = await readFile(new URL('../../src/main/subscriptionBackgroundWorker.js', import.meta.url), 'utf8')
  let attempts = 0
  const context = vm.createContext({
    scheduler: { configure() {} },
    processSubscriptionFeed: () => {},
    results: { async retain() { if (++attempts === 1) throw new Error('temporary disk failure') } }
  })
  vm.runInContext('let configurationJson = null;\n' + source.slice(source.indexOf('const methods = {'), source.indexOf('\nfunction tick()')) + '\nglobalThis.configure = methods.configure', context)
  await assert.rejects(context.configure(configuration()), /temporary disk failure/)
  await context.configure(configuration())
  assert.equal(attempts, 2)
})

test('invalid Local browse shapes fall back without treating malformed responses as empty feeds', async () => {
  const valid = { contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { selected: true, content: {} } }] } } }
  for (const contents of [{}, [], '', { unrecognizedRenderer: {} }, { twoColumnBrowseResultsRenderer: { tabs: [] } }]) {
    assert.throws(() => parseBackgroundSubscriptionResponse('local', JSON.stringify({ contents }), 'videos'))
  }
  assert.equal(parseBackgroundSubscriptionResponse('local', JSON.stringify(valid), 'videos').backgroundFormat, 'local')
  const requests = createBackgroundSubscriptionRequests({ backend: 'local', useRss: false, fallback: true, instanceUrl: 'https://instance.example' })
  const urls = []
  const result = await fetchBackgroundSubscriptionChannel({ requests }, 'videos', 'UCtest', new AbortController().signal, async request => {
    urls.push(request.url)
    return new URL(request.url).hostname === 'www.youtube.com' ? '{"contents":{}}' : '{"videos":[]}'
  })
  assert.deepEqual(result, { videos: [] })
  assert.ok(urls.some(url => new URL(url).hostname === 'instance.example'))
})

test('delayed playlist imports anchor relative dates to fetch time while preserving upcoming dates', async () => {
  const { readFile } = await import('node:fs/promises')
  const vm = await import('node:vm')
  const source = await readFile(new URL('../../src/renderer/helpers/api/local-feed-parsers.js', import.meta.url), 'utf8')
  const start = source.indexOf('  function normalizeLocalSubscriptionFeed(')
  const end = source.indexOf('\n  return {\n    normalizeLocalSubscriptionFeed,', start)
  assert.ok(start >= 0 && end > start)
  const now = Date.now()
  const context = vm.createContext({
    Date: { now: () => now },
    YT: { Playlist: class { constructor(client, { data }) { this.items = data } } },
    parseLocalPlaylistVideos: entries => entries
  })
  vm.runInContext(source.slice(start, end), context)
  const entries = context.normalizeLocalSubscriptionFeed('shorts', {
    backgroundFormat: 'localPlaylist',
    data: [{ published: now - 3600000 }, { published: now + 3600000, isUpcoming: true }]
  }, 'UCtest', now - 86400000)
  assert.equal(entries[0].published, now - 3600000 - 86400000)
  assert.equal(entries[1].published, now + 3600000)
})

test('a failed completion write retries after five minutes instead of the normal interval', async () => {
  let now = 0
  let fetches = 0
  let fail = true
  const scheduler = createSubscriptionBackgroundScheduler({
    now: () => now,
    fetchChannel: async () => { fetches++; return {} },
    saveResult: async result => { if (result.kind === 'completion' && fail) throw new Error('disk full') }
  })
  scheduler.configure({ intervals: { videos: 3600000 }, profiles: [{ id: 'all', channels: { videos: ['UC1'] } }] })
  await scheduler.setBackground(true)
  now = 3600000
  await scheduler.tick().catch(() => {})
  fail = false
  now += 150000
  await scheduler.tick()
  assert.equal(fetches, 1)
  now += 150000
  await scheduler.tick()
  assert.equal(fetches, 2)
})

for (const kind of ['channel', 'completion']) {
  test(`configuration cancellation stops remaining ${kind} writes`, async () => {
    let now = 0
    const saved = []
    const scheduler = createSubscriptionBackgroundScheduler({
      now: () => now,
      fetchChannel: async () => ({}),
      saveResult: async result => {
        saved.push(result)
        if (result.kind === kind) scheduler.configure({ profiles: [], intervals: {} })
      }
    })
    scheduler.configure({ intervals: { videos: 100 }, profiles: ['all', 'custom'].map(id => ({ id, channels: { videos: ['UC1'] } })) })
    await scheduler.setBackground(true)
    now = 100
    await scheduler.tick()
    assert.equal(saved.filter(result => result.kind === kind).length, 1)
  })
}

test('background videos refresh accepts a Topic channel without uploads', async () => {
  const requests = createBackgroundSubscriptionRequests({ useRss: false })
  const missingPlaylist = { alerts: [{ alertRenderer: { type: 'ERROR', text: { simpleText: 'The playlist does not exist.' } } }] }
  for (const id of ['UCtest', 'UCother']) {
    const page = channelPage(id, ['/channel/UCtest/featured'])
    page.metadata.channelMetadataRenderer.musicArtistName = 'Artist'
    const fetchChannel = () => fetchBackgroundSubscriptionChannel({ requests }, 'videos', 'UCtest', new AbortController().signal, async request => {
      if (request.format === 'rss') throw new Error('HTTP 404')
      return JSON.stringify(request.format === 'local' ? page : missingPlaylist)
    })
    // Only the subscribed channel's page proves that the missing playlist means no uploads.
    if (id === 'UCtest') assert.deepEqual(await fetchChannel(), { videos: [] })
    else await assert.rejects(fetchChannel())
  }
})

test('topic channels accept the selected videos tab in either browse layout', () => {
  for (const layout of ['singleColumnBrowseResultsRenderer', 'twoColumnBrowseResultsRenderer']) {
    const data = {
      metadata: { channelMetadataRenderer: { musicArtistName: 'Artist' } },
      contents: {
        [layout]: {
          tabs: [{
            tabRenderer: {
              selected: true, content: {}, endpoint: { commandMetadata: { webCommandMetadata: { url: '/channel/UCtest/videos' } } }
            }
          }]
        }
      }
    }
    assert.equal(parseBackgroundSubscriptionResponse('local', JSON.stringify(data), 'videos').backgroundFormat, 'local')
  }
})
