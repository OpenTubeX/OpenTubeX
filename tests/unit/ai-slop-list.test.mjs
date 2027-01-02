import assert from 'node:assert/strict'
import test from 'node:test'
import { createStore } from 'vuex'
import { Parser, YTNodes } from 'youtubei.js'

import {
  isOnAiSlopList,
  loadCachedAiSlopList,
  parseAiSlopList,
  removeCachedAiSlopList,
  saveCachedAiSlopList
} from '../../src/renderer/helpers/aiSlopList.js'
import { createNativeHost } from '../../_scripts/tvos/harness.mjs'
import { memoryStorage } from '../helpers/globals.mjs'
import { loadModule } from '../helpers/load-module.mjs'
import { loadLocalApi } from '../helpers/local-api.mjs'

const CHANNEL_ID = 'UCabcdefghijklmnopqrstuv'

// Node.js has no IndexedDB, but the Apple TV app brings its own.
globalThis.__opentubexNative = createNativeHost({ files: { read: () => null, write() {}, remove() {} } }).host
globalThis.indexedDB = (await import('../../src/tvos/runtime/indexeddb.js')).indexedDB

const { isVideoHiddenByPreferences } = await loadModule('src/renderer/helpers/subscriptionFilters.js', { isOnAiSlopList }, { shallow: true })
const { parseLocalWatchNextVideo } = await loadLocalApi()

function useLocalStorage(entries = {}) {
  const values = new Map(Object.entries(entries))
  globalThis.localStorage = memoryStorage(values)
  return values
}

test('parses channel IDs and skips comments, handles and invalid lines', () => {
  const text = [
    '! Title: AISList - Blocklist (Channel IDs)',
    '! Total Channels: 2',
    '',
    CHANNEL_ID,
    '  UC---VSS6clgbT9mXRPqzzZA  ',
    '@SlopChannel',
    'UCtooShort',
    'not a channel',
  ].join('\r\n')

  assert.deepEqual(parseAiSlopList(text), [CHANNEL_ID, 'UC---VSS6clgbT9mXRPqzzZA'])
})

test('matches videos by exact channel ID', () => {
  const entries = new Set([CHANNEL_ID])

  assert.equal(isOnAiSlopList(entries, { authorId: CHANNEL_ID }), true)
  assert.equal(isOnAiSlopList(entries, { authorId: CHANNEL_ID.toLowerCase() }), false)
  assert.equal(isOnAiSlopList(entries, { authorId: 'UCother' }), false)
  assert.equal(isOnAiSlopList(entries, {}), false)
  assert.equal(isOnAiSlopList(new Set(), { authorId: CHANNEL_ID }), false)
})

test('hides videos from blocklisted channels only when the blocklist is passed', () => {
  const aiSlopChannels = new Set([CHANNEL_ID])
  const video = { videoId: 'abcdefghijk', title: 'Title', author: 'Slop Channel', authorId: CHANNEL_ID }

  assert.equal(isVideoHiddenByPreferences(video, { aiSlopChannels }), true)
  assert.equal(isVideoHiddenByPreferences({ ...video, authorId: 'UCother' }, { aiSlopChannels }), false)
  assert.equal(isVideoHiddenByPreferences(video), false)
})

test('hides collaboration videos when any collaborator is on the blocklist', () => {
  const aiSlopChannels = new Set([CHANNEL_ID])
  const collaboration = {
    title: 'Title',
    author: 'Main and Guest',
    authorId: null,
    collaborators: [{ id: 'UCmain', name: 'Main' }, { id: CHANNEL_ID, name: 'Guest' }]
  }

  assert.equal(isVideoHiddenByPreferences(collaboration, { aiSlopChannels }), true)
  assert.equal(isOnAiSlopList(aiSlopChannels, {
    collaborators: [{ id: 'UCmain', name: 'Main' }, { id: 'UCguest', name: 'Guest' }]
  }), false)
})

test('hides collaboration videos when any collaborator is hidden and regular videos by author ID', () => {
  const hiddenChannelNames = new Set([CHANNEL_ID])
  const collaboration = {
    title: 'Title',
    author: 'Main and Guest',
    authorId: null,
    collaborators: [{ id: CHANNEL_ID, name: 'Main' }, { id: 'UCguest', name: 'Guest' }]
  }

  assert.equal(isVideoHiddenByPreferences(collaboration, { hiddenChannelNames }), true)
  assert.equal(isVideoHiddenByPreferences({ title: 'Title', author: 'Main', authorId: CHANNEL_ID }, { hiddenChannelNames }), true)
  assert.equal(isVideoHiddenByPreferences({ ...collaboration, collaborators: collaboration.collaborators.toReversed() }, { hiddenChannelNames }), true)
  assert.equal(isVideoHiddenByPreferences({ ...collaboration, collaborators: [{ id: 'UCmain', name: 'Main' }, { id: 'UCguest', name: 'Guest' }] }, { hiddenChannelNames }), false)
})

test('keeps collaborators on compact watch-next videos', () => {
  const video = Parser.parseItem({
    compactVideoRenderer: {
      videoId: 'abcdefghijk',
      title: { simpleText: 'Title' },
      longBylineText: {
        runs: [{
          text: 'Main and Guest',
          navigationEndpoint: {
            showDialogCommand: {
              panelLoadingStrategy: {
                inlineContent: {
                  dialogViewModel: {
                    customContent: {
                      listViewModel: {
                        listItems: [{
                          listItemViewModel: {
                            title: { content: 'Guest' },
                            subtitle: { content: '\u200e\u2068@GuestSlop\u2069 • \u206810 subscribers\u2069' },
                            rendererContext: {
                              commandContext: {
                                onTap: {
                                  innertubeCommand: {
                                    commandMetadata: { webCommandMetadata: { url: '/@GuestSlop', webPageType: 'WEB_PAGE_TYPE_CHANNEL' } },
                                    browseEndpoint: { browseId: CHANNEL_ID }
                                  }
                                }
                              }
                            }
                          }
                        }]
                      }
                    }
                  }
                }
              }
            }
          }
        }]
      }
    }
  }, YTNodes.CompactVideo)

  const parsed = parseLocalWatchNextVideo(video)

  assert.deepEqual(parsed.collaborators.map(({ id, handle }) => ({ id, handle })), [{ id: CHANNEL_ID, handle: '@GuestSlop' }])
  assert.equal(isOnAiSlopList(new Set([CHANNEL_ID]), parsed), true)
})

test('restores cached lists and drops the earlier ones from localStorage', async () => {
  // Lists of earlier versions are dropped so that they no longer take up the quota
  const storage = useLocalStorage({ aiSlopList: '{}', aiSlopChannelIds: '{}', other: 'kept' })
  assert.equal(await loadCachedAiSlopList(), null)
  assert.deepEqual([...storage.keys()], ['other'])

  await saveCachedAiSlopList({ fetchedAt: 123, blocked: [CHANNEL_ID, 'UC---VSS6clgbT9mXRPqzzZA'], warned: [] })
  assert.deepEqual(await loadCachedAiSlopList(), { fetchedAt: 123, blocked: [CHANNEL_ID, 'UC---VSS6clgbT9mXRPqzzZA'], warned: [] })

  await saveCachedAiSlopList({ fetchedAt: 'tomorrow', blocked: [CHANNEL_ID], warned: [] })
  assert.equal(await loadCachedAiSlopList(), null)

  await saveCachedAiSlopList({ fetchedAt: 123, blocked: [CHANNEL_ID], warned: [] })
  removeCachedAiSlopList()
  assert.equal(await loadCachedAiSlopList(), null)
})

test('coming back online during a failing download retries once it settles', async () => {
  const listeners = {}
  const eventTarget = { addEventListener: (type, listener) => { listeners[type] = listener } }
  const { promise: firstDownload, reject: failFirstDownload } = Promise.withResolvers()
  firstDownload.catch(() => {})
  let fetches = 0
  const { default: module } = await loadModule('src/renderer/store/modules/ai-slop-list.js', {
    loadCachedAiSlopList: async () => null,
    async saveCachedAiSlopList() {},
    fetchWithTimeout: () => ++fetches <= 2 ? firstDownload : Promise.resolve({ ok: true, text: async () => CHANNEL_ID }),
    window: eventTarget,
    document: eventTarget,
    isAppHidden: () => false,
    console: { error() {} },
  })
  module.getters.getUseAiSlopList = () => true
  const store = createStore(module)

  const download = store.dispatch('loadAiSlopList')
  listeners.online()
  failFirstDownload(new Error('offline'))
  await download
  assert.equal(fetches, 4)
  // The retry is the pending download now
  await store.dispatch('loadAiSlopList')

  assert.equal(store.getters.getAiSlopListLoadFailed, false)
  assert.equal(store.state.aiSlopBlockedChannels.has(CHANNEL_ID), true)
})

test('a cache read that outlasts turning the lists off and on again downloads them', async () => {
  const { promise: cached, resolve: finishRead } = Promise.withResolvers()
  const eventTarget = { addEventListener() {} }
  const saved = []
  const { default: module } = await loadModule('src/renderer/store/modules/ai-slop-list.js', {
    loadCachedAiSlopList: () => cached,
    saveCachedAiSlopList: async lists => { saved.push(lists.blocked) },
    removeCachedAiSlopList() {},
    fetchWithTimeout: async () => ({ ok: true, text: async () => CHANNEL_ID }),
    window: eventTarget,
    document: eventTarget,
    isAppHidden: () => false,
  })
  module.getters.getUseAiSlopList = () => true
  const store = createStore(module)

  const load = store.dispatch('loadAiSlopList')
  store.dispatch('clearAiSlopList')
  store.dispatch('loadAiSlopList')
  finishRead({ fetchedAt: Date.now(), blocked: ['UC---VSS6clgbT9mXRPqzzZA'], warned: [] })
  await load

  assert.deepEqual([...store.state.aiSlopBlockedChannels], [CHANNEL_ID])
  assert.deepEqual(saved, [[CHANNEL_ID]])
})
