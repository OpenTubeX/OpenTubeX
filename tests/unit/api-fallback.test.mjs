import assert from 'node:assert/strict'
import test from 'node:test'
import { getApiOrder } from '../../src/apiBackends.js'
import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

const events = []
const api = {
  local: { failure: null, result: 'local result' },
  invidious: { failure: null, result: 'invidious result' },
}
function respond(name, value = api[name].result) {
  events.push(name)
  if (api[name].failure) throw api[name].failure
  return value
}
let invidiousChannel
/** Channel IDs that the resolvers find, which read a failed connection as no channel unless asked to throw */
const resolvedIds = { local: null, invidious: null }
function resolveId(name, { throwOnRequestFailure = false } = {}) {
  try {
    return respond(name, resolvedIds[name])
  } catch (error) {
    if (throwOnRequestFailure) throw error
    return null
  }
}

const [{ requestWithFallback }, { getPlaylistSnapshot }, { findChannelTagInfo, loadChannelSummary }] = await importWithStubs([
  sourceUrl('src/renderer/helpers/api/fallback.js'),
  sourceUrl('src/renderer/helpers/api/playlist-snapshot.js'),
  sourceUrl('src/renderer/helpers/channels.js'),
], {
  [sourceUrl('src/renderer/helpers/utils.js')]: {
    showInvidiousFallbackToast: backend => events.push(`${backend} warning`),
  },
  [sourceUrl('src/renderer/helpers/api/local.js')]: {
    getLocalChannel: async () => respond('local', { local: true }),
    getLocalChannelId: async (url, options) => resolveId('local', options),
    getLocalPlaylist: async () => respond('local', {
      info: { title: 'Local', author: {}, total_items: 1 },
      items: [],
      has_continuation: false,
    }),
    parseLocalChannelHeader: () => ({ name: 'Local channel', thumbnailUrl: 'local.jpg' }),
    parseLocalPlaylistVideos: items => items,
  },
  [sourceUrl('src/renderer/helpers/api/invidious.js')]: {
    invidiousGetChannelId: async (url, options) => resolveId('invidious', options),
    invidiousGetChannelInfo: async () => respond('invidious', invidiousChannel),
    invidiousGetPlaylistInfo: async () => respond('invidious', { title: 'Invidious', videos: [], videoCount: 0 }),
  },
}, {
  [sourceUrl('src/renderer/helpers/api/local.js')]: ['parseLocalSubscriberCount'],
  [sourceUrl('src/renderer/helpers/api/invidious.js')]: ['youtubeImageUrlToInvidious'],
})

const requests = { local: async () => respond('local'), invidious: async () => respond('invidious') }

test.beforeEach(() => {
  events.length = 0
  api.local.failure = null
  api.invidious.failure = null
  resolvedIds.local = null
  resolvedIds.invidious = null
  invidiousChannel = { author: 'Invidious channel', authorThumbnails: [{ url: 'invidious.jpg' }] }
  process.env.SUPPORTS_LOCAL_API = 'true'
})

test.after(() => {
  delete process.env.SUPPORTS_LOCAL_API
})

test('orders the APIs by preference, fallback setting and build support', () => {
  assert.deepEqual(getApiOrder('local', true, true), ['local', 'invidious'])
  assert.deepEqual(getApiOrder('local', false, true), ['local'])
  assert.deepEqual(getApiOrder('invidious', true, true), ['invidious', 'local'])
  assert.deepEqual(getApiOrder('yattee', true, true), ['invidious', 'local'])
  assert.deepEqual(getApiOrder('yattee', false, true), ['invidious'])
  for (const backend of ['local', 'invidious', 'yattee']) {
    assert.deepEqual(getApiOrder(backend, true, false), ['invidious'])
  }
})

test('a successful request neither falls back nor warns', async () => {
  assert.deepEqual(await requestWithFallback(requests, { backend: 'invidious', fallback: true }),
    { api: 'invidious', result: 'invidious result' })
  assert.deepEqual(events, ['invidious'])
})

test('warns before each fallback that contacts YouTube directly', async () => {
  api.invidious.failure = new Error('Invidious failed')
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.deepEqual(await requestWithFallback(requests, { backend: 'invidious', fallback: true }),
      { api: 'local', result: 'local result' })
  }
  assert.deepEqual(events, ['invidious', 'invidious warning', 'local', 'invidious', 'invidious warning', 'local'])
})

test('a fallback to Invidious does not show a direct-connection warning', async () => {
  api.local.failure = new Error('Local failed')
  assert.equal((await requestWithFallback(requests, { backend: 'local', fallback: true })).api, 'invidious')
  assert.deepEqual(events, ['local', 'invidious'])
})

for (const [name, options] of [
  ['the setting is off', { fallback: false }],
  ['the error would repeat', { canFallBack: () => false }],
  ['the request was cancelled', { signal: AbortSignal.abort() }],
]) {
  test(`does not fall back when ${name}`, async () => {
    const failure = api.invidious.failure = new Error('Invidious failed')
    await assert.rejects(requestWithFallback(requests, { backend: 'invidious', fallback: true, ...options }), failure)
    assert.deepEqual(events, ['invidious'])
  })
}

test('builds without the local API only use Invidious', async () => {
  delete process.env.SUPPORTS_LOCAL_API
  assert.equal((await requestWithFallback(requests, { backend: 'local', fallback: true })).api, 'invidious')
  api.invidious.failure = new Error('Invidious failed')
  await assert.rejects(requestWithFallback(requests, { backend: 'local', fallback: true }), api.invidious.failure)
  assert.deepEqual(events, ['invidious', 'invidious'])
})

test('playlist snapshots restart on the other API after a failure', async () => {
  api.invidious.failure = new Error('Invidious failed')
  const snapshot = await getPlaylistSnapshot('PL', { backend: 'invidious', fallback: true, signal: new AbortController().signal })
  assert.equal(snapshot.title, 'Local')
  assert.deepEqual(events, ['invidious', 'invidious warning', 'local'])
})

test('channel tags fall back for failed requests but not for missing channels', async () => {
  const id = 'UC' + 'a'.repeat(22)
  api.invidious.failure = new Error('Invidious failed')
  assert.deepEqual(await findChannelTagInfo(id, { preference: 'invidious', fallback: true }),
    { preferredName: 'Local channel', icon: 'local.jpg', iconHref: `/channel/${id}` })
  assert.deepEqual(events, ['invidious', 'invidious warning', 'local'])

  events.length = 0
  api.invidious.failure = new Error('This channel does not exist.')
  assert.deepEqual(await findChannelTagInfo(id, { preference: 'invidious', fallback: true }), { invalidId: true })
  assert.deepEqual(events, ['invidious'])
})

test('channel tags read the name and avatar from Invidious when the local lookup fails', async () => {
  api.local.failure = new Error('Local failed')
  assert.deepEqual(await findChannelTagInfo('UC' + 'd'.repeat(22), { preference: 'local', fallback: true }),
    { preferredName: 'Invidious channel', icon: 'invidious.jpg' })
})

test('channel tags keep the name of a channel without an avatar', async () => {
  invidiousChannel = { author: 'Yattee channel', authorThumbnails: [] }
  assert.deepEqual(await findChannelTagInfo('UC' + 'e'.repeat(22), { preference: 'yattee', fallback: false }),
    { preferredName: 'Yattee channel', icon: '' })
})

test('a missing channel reported only by the fallback is an error, not an invalid ID', async t => {
  t.mock.method(console, 'error', () => {})
  const id = 'UC' + 'b'.repeat(22)
  api.invidious.failure = new Error('Invidious failed')
  api.local.failure = new Error('This channel does not exist.')
  const info = await findChannelTagInfo(id, { preference: 'invidious', fallback: true })
  assert.equal(info.err, api.local.failure)
  assert.equal(info.invalidId, undefined)
  assert.deepEqual(events, ['invidious', 'invidious warning', 'local'])
})

test('channel handles fall back when resolving them fails to connect, but not when no channel has them', async () => {
  const id = 'UC' + 'c'.repeat(22)
  const backendOptions = { preference: 'invidious', fallback: true }
  api.invidious.failure = new Error('Failed to fetch')
  resolvedIds.local = id
  assert.deepEqual(await loadChannelSummary('@handle', 'https://www.youtube.com/@handle', backendOptions, new AbortController().signal),
    { id, name: 'Local channel', thumbnail: 'local.jpg', handle: undefined, subscriberCount: null })
  assert.deepEqual(events, ['invidious', 'invidious warning', 'local', 'local'])

  events.length = 0
  api.invidious.failure = null
  assert.equal(await loadChannelSummary('@missing', 'https://www.youtube.com/@missing', backendOptions, new AbortController().signal), null)
  assert.deepEqual(events, ['invidious'])
})
