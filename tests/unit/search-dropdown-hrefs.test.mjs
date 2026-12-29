import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, ref, watch } from 'vue'

import { CHANNEL_HANDLE_REGEX } from '../../src/renderer/helpers/feed-metadata.js'
import { getAvailableSearchSettings } from '../../src/renderer/helpers/searchPlatforms.js'
import { defaultSearchSettings, getSearchRouteQuery } from '../../src/searchSettings.js'
import { setUpComponent } from '../helpers/mount-component.mjs'

async function topNav() {
  const dispatched = []
  const resolved = []
  const searchSettings = ref(defaultSearchSettings('youtube'))
  const { getSearchResultHref, getSearchDestination } = await setUpComponent('src/renderer/components/TopNav/TopNav.vue', {
    stand: {
      watch,
      searchSettings,
      CHANNEL_HANDLE_REGEX,
      getAvailableSearchSettings,
      getSearchRouteQuery,
      supportsYtDlp: false,
      shouldOpenExternalMediaUrl: () => false,
      store: {
        getters: { getDisabledPlatforms: [], getTabById: () => undefined },
        dispatch: async (action, url) => {
          dispatched.push(url)
          return { urlType: 'video', videoId: 'dQw4w9WgXcQ' }
        },
      },
      router: {
        resolve({ path, query }) {
          resolved.push(path)
          return { href: `#${path}${query?.time ? `?time=${query.time}` : ''}` }
        },
      },
    }
  })
  return { getSearchResultHref, getSearchDestination, dispatched, resolved, searchSettings }
}

test('plain search text resolves its link without URL parsing', async () => {
  const f = await topNav()
  assert.equal(f.getSearchResultHref('baking bread'), '#/search/baking%20bread')
  assert.equal(f.getSearchResultHref('baking bread', { time: 'today', features: [] }), '#/search/baking%20bread?time=today')
  assert.deepEqual((await f.getSearchDestination('  baking bread ')).path, '/search/baking%20bread')
  assert.deepEqual(f.dispatched, [], 'getYoutubeUrlInfo throws twice for plain text, so it is skipped')
})

test('rendered rows reuse resolved links until the search filters change', async () => {
  const f = await topNav()
  for (let render = 0; render < 3; render++) f.getSearchResultHref('baking bread')
  assert.equal(f.resolved.length, 1)

  f.searchSettings.value.time = 'week'
  await nextTick()
  assert.equal(f.getSearchResultHref('baking bread'), '#/search/baking%20bread?time=week')
})

test('URLs and handles resolve once through getYoutubeUrlInfo', async () => {
  const f = await topNav()
  const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  assert.equal(f.getSearchResultHref(url), undefined)
  assert.equal(f.getSearchResultHref(url), undefined, 'a pending link is not requested again')
  f.getSearchResultHref('@handle')
  f.getSearchResultHref('@日本語チャンネル')
  f.getSearchResultHref('@中')
  assert.equal(f.getSearchResultHref('@ab'), '#/search/%40ab', 'Latin handles are at least 3 characters long')
  assert.deepEqual(f.dispatched, [url, '@handle', '@日本語チャンネル', '@中'])

  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.getSearchResultHref(url), '#/watch/dQw4w9WgXcQ')
  assert.equal(f.dispatched.length, 4)
})
