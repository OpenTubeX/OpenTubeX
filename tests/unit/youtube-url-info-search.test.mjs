import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

const { default: { actions: { getYoutubeUrlInfo } } } = await loadModule('src/renderer/store/modules/utils.js')

function createContext(searchSettingsByTabId, presentedTabId) {
  return {
    rootState: { settings: {} },
    rootGetters: { getPresentedTabId: presentedTabId },
    getters: {
      getSearchSettings: (tabId = 'web') => searchSettingsByTabId[tabId] ?? {
        prioritize: 'relevance',
        time: '',
        type: 'all',
        duration: '',
        features: [],
      },
    },
  }
}

for (const [name, url, expectedQuery] of [
  ['YouTube results', 'https://www.youtube.com/results?search_query=lofi+beats&sp=EgIQAQ%253D%253D', 'lofi beats'],
  ['Invidious search', 'https://redirect.invidious.io/search?q=lofi+beats', 'lofi beats'],
]) {
  test(`${name} URLs use the search filters of the tab that opened them`, async () => {
    const originalEnv = process.env
    process.env = { IS_ELECTRON: 'true', IS_NATIVE: 'true' }
    try {
      const context = createContext({
        'tab-2': { prioritize: 'upload_date', time: 'week', type: 'video', duration: 'short', features: ['hd'] },
      }, 'tab-2')

      const result = await getYoutubeUrlInfo(context, url)

      assert.equal(result.urlType, 'search')
      assert.equal(result.searchQuery, expectedQuery)
      assert.deepEqual(result.query, {
        prioritize: 'upload_date',
        time: 'week',
        type: 'video',
        duration: 'short',
        features: ['hd'],
        ...(url.includes('sp=') ? { sp: 'EgIQAQ%3D%3D' } : {}),
        platform: 'youtube',
      })
    } finally {
      process.env = originalEnv
    }
  })
}

test('search URLs fall back to the default filters when the tab has none', async () => {
  const result = await getYoutubeUrlInfo(createContext({}, 'tab-9'), 'https://www.youtube.com/results?search_query=test')

  assert.equal(result.urlType, 'search')
  assert.deepEqual(result.query, { prioritize: 'relevance', time: '', type: 'all', duration: '', features: [], platform: 'youtube' })
})

test('search URLs opened in a specific tab use that tab\'s filters instead of the presented one', async () => {
  const originalEnv = process.env
  process.env = { IS_ELECTRON: 'true', IS_NATIVE: 'true' }
  try {
    const context = createContext({
      'tab-2': { prioritize: 'upload_date', time: 'week', type: 'video', duration: 'short', features: ['hd'] },
      'tab-3': { prioritize: 'view_count', time: 'month', type: 'all', duration: '', features: [] },
    }, 'tab-2')

    const result = await getYoutubeUrlInfo(context, { url: 'https://www.youtube.com/results?search_query=test', tabId: 'tab-3' })

    assert.equal(result.urlType, 'search')
    assert.equal(result.query.prioritize, 'view_count')
    assert.equal(result.query.time, 'month')
  } finally {
    process.env = originalEnv
  }
})

test('watch URLs without a video ID open their playlist instead of a channel', async () => {
  const context = createContext({}, 'tab-1')

  assert.deepEqual(await getYoutubeUrlInfo(context, 'https://www.youtube.com/watch?list=PLaaaaaaaaaa'), {
    urlType: 'playlist',
    playlistId: 'PLaaaaaaaaaa',
    query: {},
  })
  assert.equal((await getYoutubeUrlInfo(context, 'https://www.youtube.com/watch')).urlType, 'unknown')
})

test('show URLs open their playlist as a show, at the season they name', async () => {
  const context = createContext({}, 'tab-1')

  assert.deepEqual(await getYoutubeUrlInfo(context, 'https://www.youtube.com/show/VLPLaaaaaaaaaa?sbp=QAE%253D'), {
    urlType: 'playlist',
    playlistId: 'PLaaaaaaaaaa',
    query: { show: '1' },
  })
  assert.deepEqual(await getYoutubeUrlInfo(context, 'https://www.youtube.com/show/VLPLaaaaaaaaaa?season=3&sbp=CgEzGgBAAQ%253D%253D'), {
    urlType: 'playlist',
    playlistId: 'PLaaaaaaaaaa',
    query: { show: '1', season: '3' },
  })
})

test('channels whose name ends in search are not search pages', async () => {
  const context = createContext({}, 'tab-1')

  for (const url of ['@MarineResearch', 'https://www.youtube.com/@MarineResearch', 'https://www.youtube.com/c/MarineResearch/']) {
    assert.equal((await getYoutubeUrlInfo(context, url)).urlType, 'channel', url)
  }
})

test('paths without a channel prefix are channels only on YouTube', async () => {
  const context = createContext({}, 'tab-1')

  assert.equal((await getYoutubeUrlInfo(context, 'https://www.youtube.com/SomeName/videos')).urlType, 'channel')
  assert.equal((await getYoutubeUrlInfo(context, 'https://example.com/account')).urlType, 'unknown')
  assert.equal((await getYoutubeUrlInfo(context, 'https://invidious.example/channel/UCaaaaaaaaaaaaaaaaaaaaaa')).urlType, 'channel')
  assert.equal((await getYoutubeUrlInfo(context, 'https://invidious.example/@handle')).urlType, 'channel')
})

test('clip links are resolved as clips instead of channels', async () => {
  assert.deepEqual(await getYoutubeUrlInfo(createContext({}, 'tab-1'), 'https://www.youtube.com/clip/Ugkxaaaa-_a?si=share'), {
    urlType: 'clip',
    clipId: 'Ugkxaaaa-_a',
  })
  // Resolving a clip sends its ID to YouTube, which another site's address must not reach
  assert.equal((await getYoutubeUrlInfo(createContext({}, 'tab-1'), 'https://example.com/clip/private')).urlType, 'unknown')
})

test('link times without a final unit count the seconds, like YouTube', async () => {
  for (const [time, seconds] of [['1m30', 90], ['1m30s', 90], ['1h5', 3605], ['2m', 120]]) {
    const { timestamp } = await getYoutubeUrlInfo(createContext({}, 'tab'), `https://youtu.be/jNQXAC9IVRw?t=${time}`)
    assert.equal(Number(timestamp), seconds, time)
  }
})
