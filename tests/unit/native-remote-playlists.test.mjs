import assert from 'node:assert/strict'
import test from 'node:test'
import { connectNativeCore, until } from '../helpers/native-core.mjs'

const PAGE_COUNT = 4
const requestedPages = []

const videoRow = index => ({
  playlistVideoRenderer: {
    videoId: `pv${String(index).padStart(9, '0')}`,
    title: { simpleText: `Video ${index + 1}`, accessibility: { accessibilityData: { label: `Video ${index + 1}` } } },
    index: { simpleText: String(index + 1) },
    shortBylineText: { runs: [{ text: 'Test', navigationEndpoint: { browseEndpoint: { browseId: 'UCtest' } } }] },
    thumbnail: { thumbnails: [] },
    isPlayable: true,
    lengthSeconds: '10',
    lengthText: { simpleText: '0:10' },
    navigationEndpoint: { watchEndpoint: { videoId: `pv${String(index).padStart(9, '0')}` } },
  },
})

/** 100 videos and the token of the next page, which a mix always has. */
function pageRows(id, page) {
  const rows = Array.from({ length: 100 }, (_, index) => videoRow((page - 1) * 100 + index))
  if (id.startsWith('RD') || page < PAGE_COUNT) {
    rows.push({
      continuationItemRenderer: {
        continuationEndpoint: {
          commandMetadata: { webCommandMetadata: { sendPost: true, apiUrl: '/youtubei/v1/browse' } },
          continuationCommand: { token: `${id}/${page + 1}`, request: 'CONTINUATION_REQUEST_TYPE_BROWSE' },
        }
      }
    })
  }
  return rows
}

function browse({ browseId, continuation }) {
  if (continuation) {
    const [id, page] = continuation.split('/')
    requestedPages.push(Number(page))
    return { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: pageRows(id, Number(page)) } }] }
  }
  const playlistId = browseId.slice(2)
  return {
    metadata: { playlistMetadataRenderer: { title: 'Example', description: '' } },
    sidebar: {
      playlistSidebarRenderer: {
        items: [{
          playlistSidebarPrimaryInfoRenderer: {
            title: { simpleText: 'Example' },
            // YouTube says that a mix has no videos.
            stats: [{ simpleText: playlistId.startsWith('RD') ? 'No videos' : `${PAGE_COUNT * 100} videos` }, { simpleText: 'No views' }],
            thumbnailRenderer: { playlistVideoThumbnailRenderer: { thumbnail: { thumbnails: [] } } },
          }
        }]
      }
    },
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [{
          tabRenderer: {
            selected: true,
            content: {
              sectionListRenderer: {
                contents: [{
                  itemSectionRenderer: { contents: [{ playlistVideoListRenderer: { playlistId, contents: pageRows(playlistId, 1) } }] },
                }]
              }
            }
          }
        }]
      }
    },
  }
}

const { nativePromise, PluginHeaders } = globalThis.Capacitor
PluginHeaders.push({ name: 'AndroidHttp', methods: ['request', 'abort'].map(name => ({ name, rtype: 'promise' })) })
globalThis.Capacitor.nativePromise = async (plugin, method, options) => {
  if (plugin !== 'AndroidHttp') return await nativePromise(plugin, method, options)
  // Like a network, so that loading without an end fails the test instead of blocking it.
  await new Promise(resolve => setImmediate(resolve))
  const isBrowse = method === 'request' && options.url.includes('/youtubei/v1/browse')
  return { status: isBrowse ? 200 : 404, url: options.url, headers: { 'content-type': 'application/json' }, data: isBrowse ? JSON.stringify(browse(JSON.parse(options.data))) : '{}' }
}

const { default: store } = await import('../../src/renderer/store/index.js')
const { playlistsApi, playlistSlices } = await import('../../src/nativeCore/api/playlists.js')
const core = await connectNativeCore(playlistsApi)

test('sorting loads every page of a playlist, and none of an endless mix', async () => {
  await store.dispatch('grabAllProfiles', 'All Channels')
  await store.dispatch('updateBackendPreference', 'local')
  await store.dispatch('updateBackendFallback', false)

  const sort = async id => {
    const page = `test/${id}`
    requestedPages.length = 0
    const state = playlistSlices['playlists.page'].open({ page, id, own: false })
    await until(() => !state.read().loading)
    assert.equal(state.read().list.count, 100)
    await core.call('playlist.sort', { page, value: 'video_title_descending' })
    return state
  }

  const playlist = await sort('PLexample')
  await until(() => playlist.read().list.count === PAGE_COUNT * 100)
  assert.equal(playlist.read().sorting, null)
  assert.deepEqual(requestedPages, [2, 3, 4])

  const mix = await sort('RDTMAKexample')
  assert.equal(mix.read().sorting, null)
  assert.equal(mix.read().list.hasMore, false)
  await core.call('playlist.sort', { page: 'test/RDTMAKexample', value: 'custom' })
  assert.equal(mix.read().list.hasMore, true)
  assert.deepEqual(requestedPages, [])
})
