import assert from 'node:assert/strict'
import test from 'node:test'

import { createLibraryVideoIndex, createSubscriptionVideoIndex, hasDownloadSearchChanged, searchLocalVideosAsync } from '../../src/renderer/helpers/commandPaletteVideos.js'
import { filterCommandPaletteCommands } from '../../src/renderer/helpers/commandPalette.js'

const context = overrides => ({
  history: [],
  playlists: [],
  downloads: {},
  queue: [],
  group: 'Local videos',
  sources: { history: 'History', playlists: 'Playlists', downloads: 'Downloads', queue: 'Queue' },
  ...overrides,
})

async function registry(overrides = {}) {
  const navigations = []
  const removedItems = []
  const playedDownloads = []
  const index = createLibraryVideoIndex({
    history: [],
    playlists: [],
    downloads: {},
    queue: [],
    group: 'Local videos',
    sources: { history: 'History', playlists: 'Playlists', downloads: 'Downloads', queue: 'Queue' },
    playLibraryVideo: (video, route) => navigations.push(route),
    playDownloadedVideo: (id, file) => playedDownloads.push({ id, file }),
    playQueuedVideo: route => navigations.push(route),
    removeQueuedVideo: id => removedItems.push(id),
    ...overrides,
  })
  const search = query => searchLocalVideosAsync([index], query, 'en-US')
  // Every video matches the group
  return { commands: await search('local videos'), search, navigations, removedItems, playedDownloads }
}

test('finds stored video titles, authors, IDs, and sources with fuzzy matching', async () => {
  const { commands, search } = await registry({
    history: [{ videoId: 'local123456', title: 'Résumé of a journey', author: 'North Channel' }],
  })
  for (const query of ['resume journey', 'nrth chanel', 'local123456', 'journey history']) {
    assert.equal((await search(query)).length, 1, query)
  }
  assert.deepEqual(await search('unrelated'), [])
  assert.equal(commands[0].detail, 'History · North Channel')
  assert.equal(commands[0].searchOnly, true)
})

test('keeps duplicate videos in each source and preserves the selected playlist item', async () => {
  const video = { videoId: 'local123456', title: 'Journey', isShort: false }
  const { commands, navigations } = await registry({
    history: [video],
    playlists: [{
      _id: 'playlist-1',
      playlistName: 'Travel',
      videos: [
        { ...video, playlistItemId: 'first' }, { ...video, playlistItemId: 'second' },
      ]
    }],
  })
  assert.equal(commands.length, 3)
  assert.equal(new Set(commands.map(command => command.id)).size, 3)
  assert.equal(commands[2].detail, 'Playlists: Travel')
  commands[2].run()
  assert.deepEqual(navigations[0], {
    path: '/watch/local123456',
    query: { playlistId: 'playlist-1', playlistType: 'user', playlistItemId: 'second', short: 'false' },
  })
  commands[0].run()
  assert.deepEqual(navigations[1], { path: '/watch/local123456', query: { short: 'false' } })
})

test('history playback respects the saved-playlist setting and reads current context', async () => {
  const video = {
    videoId: 'local123456',
    title: 'Journey',
    isShort: false,
    lastViewedPlaylistId: 'playlist-1',
    lastViewedPlaylistType: 'user',
    lastViewedPlaylistItemId: 'first',
  }
  for (const enabled of [true, false]) {
    const { commands, navigations } = await registry({ history: [video], saveVideoHistoryWithLastViewedPlaylist: enabled })
    commands[0].run()
    assert.deepEqual(navigations[0], {
      path: '/watch/local123456',
      query: {
        short: 'false',
        ...(enabled
          ? {
              playlistId: 'playlist-1', playlistType: 'user', playlistItemId: 'first',
            }
          : {})
      },
    })
    video.lastViewedPlaylistItemId = 'second'
    commands[0].run()
    assert.equal(navigations[1].query.playlistItemId, enabled ? 'second' : undefined)
    video.lastViewedPlaylistItemId = 'first'
  }
})

test('searches available download files and delegates playback of the selected file', async () => {
  const { commands, playedDownloads } = await registry({
    downloads: {
      42: {
        id: 42,
        title: 'Downloaded playlist',
        status: 'completed',
        mode: 'video',
        playlistKey: 'saved-playlist',
        files: [
          { videoId: 'first', title: 'First journey', author: 'North Channel' },
          { videoId: 'second', title: 'Second journey' },
          { videoId: 'deleted', title: 'Deleted journey', available: false },
        ]
      },
      43: { id: 43, videoId: 'audio', title: 'Audio journey', author: 'South Channel', status: 'completed', mode: 'audio', files: [{ videoId: 'audio' }] },
      44: { id: 44, title: 'Metadata journey', mode: 'info', files: [{ videoId: 'info' }] },
      45: { id: 45, title: 'Pending journey', mode: 'video', files: [] },
    },
  })
  assert.deepEqual(commands.map(command => command.label), ['First journey', 'Second journey', 'Audio journey'])
  assert.equal(commands[0].detail, 'Downloads · North Channel')
  assert.equal(commands[2].detail, 'Downloads · South Channel')
  commands[1].run()
  assert.deepEqual(playedDownloads[0], { id: 42, file: { videoId: 'second', title: 'Second journey' } })
})

test('normalized-empty streaming queries never read library metadata', async () => {
  let reads = 0
  const index = createLibraryVideoIndex(context({
    history: [{ videoId: 'local123456', get title() { reads++; return 'Journey' } }],
  }))
  assert.deepEqual(await searchLocalVideosAsync([index], '\u0301', 'en-US', () => false), [])
  assert.equal(reads, 0)
})

test('removes only the selected queue entry and retains its saved route', async () => {
  const route = { path: '/watch/queued', query: { downloadId: '42', short: 'true' } }
  const { commands, navigations, removedItems } = await registry({
    queue: [{ videoId: 'queued', title: 'Queued journey', queueItemId: 7, route }],
  })
  commands[0].run()
  assert.deepEqual(removedItems, [7])
  assert.deepEqual(navigations, [route])
})

test('offers downloaded files only once local playback accepts their status', async () => {
  for (const status of ['downloading', 'completed']) {
    const { commands } = await registry({
      downloads: { 42: { id: 42, status, mode: 'video', files: [{ videoId: 'saved', available: true }] } },
    })
    assert.equal(commands.length, status === 'completed' ? 1 : 0, status)
  }
})

test('offers external downloads under their address, which plays them on their media page', async () => {
  const { commands, playedDownloads } = await registry({
    downloads: {
      42: {
        id: 42,
        status: 'completed',
        mode: 'video',
        retryPayload: { externalUrl: 'https://vimeo.com/123456' },
        files: [
          { videoId: '123456', title: 'External video', extension: 'mp4', path: '/downloads/external.mp4' },
          // Its media page plays no subtitles
          { videoId: '123456', title: 'External video', extension: 'vtt', path: '/downloads/external.en.vtt' },
        ],
      }
    }
  })
  assert.deepEqual(commands.map(command => command.label), ['External video'])
  // Not as the YouTube video with the extractor's ID
  assert.ok(commands[0].aliases.some(alias => alias === 'https://vimeo.com/123456'))
  commands[0].run()
  assert.equal(playedDownloads[0].file.path, '/downloads/external.mp4')
})

test('respects the existing iOS playable-file filter', async () => {
  const previous = process.env.IS_IOS
  process.env.IS_IOS = 'true'
  try {
    const { commands } = await registry({
      downloads: {
        42: {
          id: 42,
          status: 'completed',
          mode: 'video',
          files: [
            { videoId: 'supported', extension: 'mp4' },
            { videoId: 'unsupported', extension: 'webm' },
          ]
        }
      },
    })
    assert.deepEqual(commands.map(command => command.label), ['supported'])
  } finally {
    if (previous === undefined) delete process.env.IS_IOS
    else process.env.IS_IOS = previous
  }
})

test('iOS native downloads without YouTube IDs remain searchable by their titles', async () => {
  const previous = process.env.IS_IOS
  process.env.IS_IOS = 'true'
  try {
    const { commands, playedDownloads } = await registry({
      downloads: {
        42: {
          id: 42,
          videoId: '',
          title: 'Aggregate title',
          status: 'completed',
          mode: 'video',
          retryPayload: { externalUrl: 'https://vimeo.com/123' },
          files: [{ videoId: '', path: '/downloads/Native file.mp4', extension: 'mp4', available: true }],
        }
      }
    })
    // The title of the media, as yt-dlp names media files after their file
    assert.equal(commands[0].label, 'Aggregate title')
    commands[0].run()
    assert.equal(playedDownloads[0].file.path, '/downloads/Native file.mp4')
  } finally {
    if (previous === undefined) delete process.env.IS_IOS
    else process.env.IS_IOS = previous
  }
})

test('skips entries without video IDs and falls back to the ID when the title is missing', async () => {
  const { commands, navigations } = await registry({
    history: [{ title: 'Missing ID' }, { videoId: 'local123456' }],
    queue: [{ videoId: 'queue123456', queueItemId: 8 }],
  })
  assert.deepEqual(commands.map(command => command.label), ['local123456', 'queue123456'])
  commands[1].run()
  assert.deepEqual(navigations[0], { path: '/watch/queue123456', query: {} })
})

test('limits broad local video matches after ranking the entire library, preserving actions', async () => {
  const { search } = await registry({
    history: Array.from({ length: 100 }, (_, index) => ({
      videoId: `video${index}`, title: index === 99 ? 'Journey' : `Journey ${index}`,
    })),
  })
  const action = { id: 'action', label: 'Journey', group: 'Navigation' }
  const videos = await search('journey')
  assert.equal(videos.length, 50)
  // The palette ranks them again among its commands
  const matches = filterCommandPaletteCommands([...videos, action], 'journey', 'en-US')
  assert.equal(matches.length, 51)
  assert.equal(matches[0], action)
  assert.equal(matches[1].label, 'Journey')
  assert.deepEqual(matches.slice(1), videos)
  assert.equal((await search('video98'))[0].label, 'Journey 98')
})

test('saved subscription videos rank after library videos that match as well', async () => {
  const videoContext = context({
    history: [{ videoId: 'watched', title: 'Mountain journey' }],
    subscriptionGroup: 'Subscriptions',
    sources: { history: 'History', unlisted: 'Unlisted' },
    playLibraryVideo: () => {},
  })
  const indexes = [
    createLibraryVideoIndex(videoContext),
    createSubscriptionVideoIndex(videoContext, [
      { videoId: 'listed', title: 'Mountain journey' },
      { videoId: 'unlisted', title: 'Mountain journey', unlisted: true },
    ]),
  ]
  assert.deepEqual((await searchLocalVideosAsync(indexes, 'mountain journey', 'en-US')).map(({ group, detail }) => `${group}: ${detail}`), [
    'Local videos: History', 'Subscriptions: ', 'Subscriptions: Unlisted',
  ])
})

test('a large history leaves room for subscription videos that match as well', async () => {
  const videos = (prefix, count) => Array.from({ length: count }, (_, index) => ({ videoId: `${prefix}${index}`, title: `Mountain journey ${index}` }))
  const videoContext = context({ history: videos('watched', 60), subscriptionGroup: 'Subscriptions' })
  const matches = filterCommandPaletteCommands(await searchLocalVideosAsync([
    createLibraryVideoIndex(videoContext),
    createSubscriptionVideoIndex(videoContext, videos('saved', 60)),
  ], 'mountain journey', 'en-US'), 'mountain journey', 'en-US')
  const countGroup = name => matches.filter(({ group }) => group === name).length
  assert.equal(countGroup('Local videos'), 50)
  assert.equal(countGroup('Subscriptions'), 50)
})

test('videos are found by the title their cards show and by the one YouTube sent', async () => {
  const played = []
  const shownTitles = new Map()
  const videoContext = context({
    subscriptionGroup: 'Subscriptions',
    createShownTitleLookup: () => ({ videoId }) => shownTitles.get(videoId) ?? null,
    playLibraryVideo: video => played.push(video.title),
  })
  const index = createSubscriptionVideoIndex(videoContext, [
    { videoId: 'other', title: 'Valley walk' },
    { videoId: 'translated', title: 'Autumn mountain hike' },
  ])
  assert.equal((await searchLocalVideosAsync([index], 'bergwanderung im herbst', 'en-US')).length, 0)
  // Cards can load their titles after the first search
  shownTitles.set('translated', 'Bergwanderung im Herbst')
  for (const query of ['bergwanderung im herbst', 'autumn mountain hike']) {
    const matches = filterCommandPaletteCommands(await searchLocalVideosAsync([index], query, 'en-US'), query, 'en-US')
    assert.deepEqual(matches.map(({ label }) => label), ['Bergwanderung im Herbst'], query)
    matches[0].run()
  }
  assert.deepEqual(played, ['Autumn mountain hike', 'Autumn mountain hike'])
})

test('cooperative search preserves ranking and allows a newer query to cancel old work', async () => {
  const history = Array.from({ length: 2000 }, (_, index) => ({
    videoId: `video${index}`, title: `Journey through the mountains ${index}`, author: 'North Channel',
  }))
  // Ensure the scan crosses its first batch boundary even on a fast host
  Object.defineProperty(history[0], 'title', {
    get() {
      const end = performance.now() + 10
      while (performance.now() < end) { /* simulate costly metadata */ }
      return 'Journey through the mountains 0'
    },
  })
  const { search } = await registry({ history })
  let yieldedToInput = false
  // Waits before the search starts, or a fast search could end after its first pause, before this runs
  setTimeout(() => { yieldedToInput = true }, 0)
  const pending = searchLocalVideosAsync([createLibraryVideoIndex(context({ history }))], 'jorney nrth', 'en-US')
  const labels = commands => commands.map(command => command.label)
  assert.deepEqual(labels(await pending), labels(await search('jorney nrth')))
  assert.equal(yieldedToInput, true)
  let cancellationChecks = 0
  assert.equal(await searchLocalVideosAsync([createLibraryVideoIndex(context({ history }))], 'jorney', 'en-US', () => ++cancellationChecks > 2), null)
})

test('searches read each video once, keeping what cancelled ones read for the next keystrokes', async () => {
  let titleReads = 0
  const index = createLibraryVideoIndex(context({
    history: Array.from({ length: 10000 }, (_, position) => ({
      videoId: `video${position}`,
      get title() { titleReads++; return position === 9999 ? 'Mountain journey' : 'Valley walk' },
    })),
  }))
  assert.equal(titleReads, 0)
  let cancellationChecks = 0
  assert.equal(await searchLocalVideosAsync([index], 'mountain', 'en-US', () => ++cancellationChecks > 3), null)
  const partialReads = titleReads
  assert.ok(partialReads > 0 && partialReads < 1000)
  // Besides indexing, the command of each match reads its title
  assert.equal((await searchLocalVideosAsync([index], 'mountain', 'en-US')).length, 1)
  assert.equal(titleReads, 10001)
  assert.equal((await searchLocalVideosAsync([index], 'mountain journey', 'en-US')).length, 1)
  assert.equal(titleReads, 10002)
  // Titles are normalized for one language
  assert.equal((await searchLocalVideosAsync([index], 'mountain', 'tr')).length, 1)
  assert.equal(titleReads, 20003)
})

test('download byte-count updates do not invalidate search, but file metadata changes do', () => {
  const download = { id: 42, title: 'Journey', status: 'downloading', mode: 'video', files: [{ videoId: 'local123456', title: 'Mountain journey', author: 'North Channel', available: true }] }
  const progress = { ...download, status: 'downloading', progress: 90, files: download.files.map(file => ({ ...file })) }
  assert.equal(hasDownloadSearchChanged(download, progress), false)
  for (const fields of [{ title: 'Renamed file' }, { available: false }]) {
    assert.equal(hasDownloadSearchChanged(download, { ...progress, files: [{ ...download.files[0], ...fields }] }), true)
  }
  assert.equal(hasDownloadSearchChanged(download, { ...progress, playlistKey: 'saved' }), true)
  assert.equal(hasDownloadSearchChanged(download, { ...progress, retryPayload: { externalUrl: 'https://vimeo.com/123' } }), true)
  assert.equal(hasDownloadSearchChanged(download, { ...progress, status: 'completed' }), true)
  assert.equal(hasDownloadSearchChanged(download, { ...progress, files: [] }), true)
  assert.equal(hasDownloadSearchChanged(undefined, download), true)
})
