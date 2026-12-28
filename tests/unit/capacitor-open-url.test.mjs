import assert from 'node:assert/strict'
import test from 'node:test'
import { loadCapacitorIntegrations } from '../helpers/capacitor-integrations.mjs'

function urlOpener(supportsYtDlp = true, platform = 'android') {
  const youtube = []
  const externalMedia = []
  const externalLinks = []
  const dispatched = []
  const browserClosed = []
  const newTabs = []
  const internalPaths = []
  const stand = {
    Capacitor: { getPlatform: () => platform },
    Browser: { close: async () => { browserClosed.push(true) } },
    openInternalPath: (route) => {
      internalPaths.push(route)
      // On a cold start, a new tab is presented only after the app's setup, which awaits the launch link.
      if (route.doCreateNewTab) return new Promise(() => {})
    },
    supportsYtDlp,
  }
  // Starts the app with the link, which waits for what opening it waits for
  const openUrl = async url => {
    const { enableCapacitorIntegrations } = await loadCapacitorIntegrations({
      store: {
        dispatch: async (...args) => { dispatched.push(args) },
        getters: { getCurrentInvidiousInstanceUrl: 'https://invidious.example' },
      },
      handleYoutubeLink: (url, { doCreateNewTab } = {}) => {
        youtube.push(url)
        if (doCreateNewTab) newTabs.push(url)
      },
      openExternalMedia: async (url, doCreateNewTab) => {
        externalMedia.push(url)
        if (!doCreateNewTab) return
        newTabs.push(url)
        // On a cold start, a new tab is presented only after the app's setup, which awaits this.
        await new Promise(() => {})
      },
      handleExternalLink: url => externalLinks.push(url),
    }, { ...stand, CapacitorApp: { getLaunchUrl: async () => ({ url }) } })
    await enableCapacitorIntegrations(Promise.resolve())
  }
  return { openUrl, youtube, externalMedia, externalLinks, dispatched, browserClosed, newTabs, internalPaths }
}

for (const platform of ['android', 'ios']) {
  test(`${platform} hands sync server OIDC callbacks to sync instead of opening them`, async () => {
    const { openUrl, youtube, externalMedia, externalLinks, dispatched, browserClosed } = urlOpener(true, platform)
    await openUrl('opentubex://oidc?token=a.b.c')
    assert.deepEqual(dispatched, [['receiveSyncServerOidcCallback', 'opentubex://oidc?token=a.b.c']])
    // Android returns to the app on its own; iOS keeps the browser above it.
    assert.equal(browserClosed.length, platform === 'ios' ? 1 : 0)
    assert.deepEqual([...youtube, ...externalMedia, ...externalLinks], [])
  })
}

for (const [input, expected] of [
  ['opentubex-nightly://https//youtu.be/test', 'https://youtu.be/test'],
  ['opentubex-nightly:https://youtu.be/test', 'https://youtu.be/test'],
]) {
  test(`Capacitor opens ${input} as a YouTube URL`, async () => {
    const { openUrl, youtube, externalMedia } = urlOpener()
    await openUrl(input)
    assert.deepEqual(youtube, [expected])
    assert.deepEqual(externalMedia, [])
  })
}

test('the Continue watching widget opens a video in the playlist it was last played from', async () => {
  const { videoId, ...record } = {
    videoId: 'abcdefghijk', lastViewedPlaylistId: 'mine', lastViewedPlaylistType: 'user', lastViewedPlaylistItemId: 'item',
  }
  const open = async (link, { saves = true } = {}) => {
    const opened = []
    // At startup, the history is only read for the videos that need it, and not before it can be
    const history = {}
    let readable = false
    const { enableCapacitorIntegrations } = await loadCapacitorIntegrations({
      store: {
        dispatch: async (action, ids) => { if (readable && action === 'ensureHistoryEntries' && ids.includes(videoId)) history[videoId] = record },
        getters: { getHistoryCacheById: history, getSaveVideoHistoryWithLastViewedPlaylist: saves },
      },
    }, {
      openInternalPath: ({ path, query }) => { opened.push({ path, ...query }) },
      CapacitorApp: { getLaunchUrl: async () => ({ url: `opentubex://open/video/${link}` }) },
    })
    await enableCapacitorIntegrations(Promise.resolve(), () => new Promise(resolve => setImmediate(() => {
      readable = true
      resolve()
    })))
    return opened
  }
  assert.deepEqual(await open('abcdefghijk/7'), [
    { path: '/watch/abcdefghijk', playlistId: 'mine', playlistType: 'user', playlistItemId: 'item', timestamp: '7' },
  ])
  assert.deepEqual(await open('abcdefghijk/7', { saves: false }), [{ path: '/watch/abcdefghijk', timestamp: '7' }])
  assert.deepEqual(await open('bcdefghijkl/0'), [{ path: '/watch/bcdefghijkl' }])
})

test('Android notification links open in a new tab, and other links in the current one', async () => {
  const { openUrl, youtube, externalMedia, internalPaths, newTabs } = urlOpener()
  await openUrl('opentubex://notification?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dabcdefghijk')
  // Settles without waiting for the new tab, which a cold start presents only after setup.
  let settled = false
  openUrl('opentubex://notification?url=https%3A%2F%2Fkick.com%2Fstreamer').then(() => { settled = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, true)
  await openUrl('https://www.youtube.com/watch?v=bcdefghijkl')
  assert.deepEqual(youtube, ['https://www.youtube.com/watch?v=abcdefghijk', 'https://www.youtube.com/watch?v=bcdefghijkl'])
  // The channel's stream, not its page. The route was created in the fragment's context.
  assert.deepEqual(JSON.parse(JSON.stringify(internalPaths)), [{ path: '/external-media', query: { url: 'https://kick.com/streamer' }, doCreateNewTab: true }])
  assert.deepEqual(externalMedia, [])
  assert.deepEqual(newTabs, ['https://www.youtube.com/watch?v=abcdefghijk'])
})

test('Android notifications about RSS feed items open the item\'s media page in a new tab, whatever its link', async () => {
  const { openUrl, youtube, externalMedia, internalPaths } = urlOpener()
  // Settles without waiting for the new tab
  let settled = false
  openUrl('opentubex://notification?feedItem=http%3A%2F%2Fpodcast.example%2Fepisode.mp3').then(() => { settled = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, true)
  // Its route was created in the fragment's context
  assert.deepEqual(JSON.parse(JSON.stringify(internalPaths)), [{ path: '/external-media', query: { url: 'http://podcast.example/episode.mp3' }, doCreateNewTab: true }])
  assert.deepEqual([...youtube, ...externalMedia], [])
})

test('Capacitor opens links from other sites with yt-dlp', async () => {
  const { openUrl, youtube, externalMedia } = urlOpener()
  await openUrl('https://www.instagram.com/reel/Chunk8-jurw/')
  await openUrl('opentubex://https//vimeo.com/56015672')
  await openUrl('https://invidious.example/watch?v=abcdefghijk')
  assert.deepEqual(externalMedia, ['https://www.instagram.com/reel/Chunk8-jurw/', 'https://vimeo.com/56015672'])
  assert.deepEqual(youtube, ['https://invidious.example/watch?v=abcdefghijk'])
})

test('builds without yt-dlp pass other links to the YouTube URL handler', async () => {
  const { openUrl, youtube, externalMedia } = urlOpener(false)
  await openUrl('https://www.instagram.com/reel/Chunk8-jurw/')
  assert.deepEqual(youtube, ['https://www.instagram.com/reel/Chunk8-jurw/'])
  assert.deepEqual(externalMedia, [])
})

test('Facebook watch landing URLs without a numeric video ID follow the external link setting', async () => {
  const urls = [
    'https://www.facebook.com/watch/',
    'https://facebook.com/watch',
    'https://m.facebook.com/watch/?v=',
    'https://www.facebook.com/watch/?v=invalid',
    'https://www.facebook.com/watch/?v=123abc',
    'opentubex://https://www.facebook.com/watch/?ref=tab',
  ]
  const { openUrl, youtube, externalMedia, externalLinks } = urlOpener()
  for (const url of urls) await openUrl(url)
  assert.deepEqual(externalLinks, urls.map(url => url.replace('opentubex://', '')))
  assert.deepEqual(externalMedia, [])
  assert.deepEqual(youtube, [])
})

test('Twitch pages that are no channel, video or clip follow the external link setting', async () => {
  const { openUrl, externalMedia, externalLinks } = urlOpener()
  await openUrl('https://www.twitch.tv/Directory')
  await openUrl('https://www.twitch.tv/streamer')
  assert.deepEqual(externalLinks, ['https://www.twitch.tv/Directory'])
  assert.deepEqual(externalMedia, ['https://www.twitch.tv/streamer'])
})

test('Facebook watch links with numeric video IDs still open with yt-dlp', async () => {
  const urls = [
    'https://www.facebook.com/watch?v=1234567890',
    'https://m.facebook.com/watch/?v=1234567890&ref=sharing',
    'https://www.facebook.com/reel/1234567890',
    'https://facebook.com.example/watch/',
  ]
  const { openUrl, youtube, externalMedia, externalLinks } = urlOpener()
  for (const url of urls) await openUrl(url)
  assert.deepEqual(externalMedia, urls)
  assert.deepEqual(externalLinks, [])
  assert.deepEqual(youtube, [])
})
