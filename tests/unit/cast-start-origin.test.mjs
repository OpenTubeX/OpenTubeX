import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { createCastMediaServer, resolveCastMediaAddresses } from '../../src/main/castMediaServer.js'
import { applyTwitchPlaylistOrigin } from '../../src/twitchPlaylistOrigin.js'
import { isInvidiousInstanceUrl } from '../../src/main/invidiousAuthorization.js'
import { normalizeYatteeServerUrl } from '../../src/apiBackends.js'

/**
 * handleTrusted and onTrusted from src/main/ipc.js, registering into `handlers`
 * and `listeners`, for the OpenTubeX page at app://opentubex/index.html
 * @param {Map<string, Function>} handlers
 * @param {Map<string, Function>} listeners
 */
function trustedIpc(handlers, listeners) {
  const isAccepted = (event, requireFocus) => event.senderFrame?.url === 'app://opentubex/index.html' &&
    (!requireFocus || event.sender.isFocused())
  return {
    isTrustedSender: event => isAccepted(event, false),
    handleTrusted: (channel, handler, untrustedResult, { requireFocus = false } = {}) => handlers.set(channel,
      (event, ...args) => isAccepted(event, requireFocus) ? handler(event, ...args) : untrustedResult),
    onTrusted: (channel, listener) => listeners.set(channel, (event, ...args) => {
      if (isAccepted(event, false)) listener(event, ...args)
    }),
  }
}

async function fixture(defaultInstance = 'http://192.168.1.2:3000', settings = {}) {
  const mainSettings = await readFile(new URL('../../src/main/settings.js', import.meta.url), 'utf8')
  const castIpc = await readFile(new URL('../../src/main/castIpc.js', import.meta.url), 'utf8')
  const handlers = new Map()
  const listeners = new Map()
  let focused = true
  let destroyed = false
  let onDestroyed
  const ipcRenderer = new EventEmitter()
  const sender = { id: 1, isFocused: () => focused, isDestroyed: () => destroyed, once: (_name, callback) => { onDestroyed = callback } }
  const sendProgress = (channel, progress) => ipcRenderer.emit(channel, {}, progress)
  const event = { sender, senderFrame: { url: 'app://opentubex/index.html', send: sendProgress } }
  ipcRenderer.invoke = (channel, ...args) => handlers.get(channel)(event, ...args)
  ipcRenderer.send = (channel, ...args) => listeners.get(channel)?.(event, ...args)
  const userActivation = { isActive: true }
  const resolvers = new Map()
  const headers = new Map()
  const prompts = []
  let allowPrivate = true
  let pendingConsent
  const context = vm.createContext({
    URL,
    randomUUID,
    IpcChannels: { CAST_START: 'start', CAST_PREPARE: 'prepare', CAST_CANCEL_PREPARATION: 'cancel', CAST_PROGRESS: 'progress' },
    ...trustedIpc(handlers, listeners),
    ipcRenderer,
    navigator: { userActivation },
    document: { body: { dataset: {} } },
    webFrame: {},
    process: { argv: [], env: {}, versions: {} },
    console,
    isOpenTubeXUrl: url => url === 'app://opentubex/index.html',
    readSetting: async id => id in settings ? settings[id] : defaultInstance,
    normalizeYatteeServerUrl,
    invidiousAuthorizations: new Map(),
    resolveCastMediaAddresses,
    applyTwitchPlaylistOrigin,
    isInvidiousInstanceUrl,
    BrowserWindow: { fromWebContents: () => ({}) },
    getMainTranslator: async () => (key, values) => values?.instance ?? key,
    dialog: { showMessageBox: async (_window, options) => { prompts.push(options); return pendingConsent ? await pendingConsent : { response: allowPrivate ? 1 : 0 } } },
    getYtDlpExternalStreamHeaders: () => ({}),
    getYtDlpExternalStreamCookieHeader: () => null,
    session: { defaultSession: { getUserAgent: () => 'Cast test', resolveHost: async () => ({ endpoints: [{ address: '192.168.1.10', family: 'ipv4' }] }) } },
    castManager: () => context.chromecast,
    fcast: {},
    chromecast: {
      start: async (owner, _payload, getHeaders, resolve, _fetch, onProgress) => {
        resolvers.set(owner, resolve)
        headers.set(owner, getHeaders)
        onProgress('connecting')
        return { castId: 'cast-1' }
      }
    }
  })
  vm.runInContext(mainSettings.match(/^export async function getConfiguredApiServerUrl\(\) \{[\s\S]*?\n\}/m)[0].replace('export ', ''), context)
  vm.runInContext(castIpc.slice(castIpc.indexOf('  const createMediaAddressResolver ='), castIpc.indexOf('  handleTrusted(IpcChannels.DLNA_DISCOVER')), context)
  vm.runInContext(castIpc.slice(castIpc.indexOf('  const castOwners ='), castIpc.indexOf('  handleTrusted(IpcChannels.CAST_STATUS')), context)
  const preloadSubscriptions = (await readFile(new URL('../../src/preload/ipcSubscriptions.js', import.meta.url), 'utf8'))
    .replace(/^import .*$/gm, '').replaceAll('export function', 'function')
  const preloadTabs = preloadSubscriptions + (await readFile(new URL('../../src/preload/tabs.js', import.meta.url), 'utf8'))
    .replace(/^import .*$/gm, '').replace('export const tabs =', 'const tabs =')
  const preload = preloadTabs + (await readFile(new URL('../../src/preload/interface.js', import.meta.url), 'utf8'))
    .replace(/^import .*$/gm, '').replace('export default {', 'globalThis.preloadInterface = {')
  vm.runInContext(preload, context)
  return {
    api: context.preloadInterface.chromecast,
    prompts,
    setConsent(value) { allowPrivate = value },
    holdConsent(value) { pendingConsent = value },
    setDefault(value) { defaultInstance = value },
    destroy() { destroyed = true; onDestroyed?.() },
    prepare: () => handlers.get('prepare')(event),
    complete: preparationId => handlers.get('start')(event, {}, preparationId),
    cancel: preparationId => listeners.get('cancel')(event, preparationId),
    changeFrame(id) { event.senderFrame.routingId = id },
    setProgressSender(send) { event.senderFrame.send = send },
    changeOwner(id) { sender.id = id },
    setFocus(value) { focused = value; userActivation.isActive = value },
    async start(instance, owner = 1, focused = true, frame = 'app://opentubex/index.html') {
      const event = { sender: { id: owner, isFocused: () => focused, isDestroyed: () => false, once: () => {} }, senderFrame: { url: frame, send: sendProgress } }
      const preparation = await handlers.get('prepare')(event)
      if (preparation.error) return preparation
      return handlers.get('start')(event, { invidiousInstanceUrl: instance }, preparation.preparationId)
    },
    resolve(owner, url) { return resolvers.get(owner)(new URL(url)) },
    headers(owner, url) { return headers.get(owner)(url) },
    resolvers
  }
}

for (const configuredInstance of ['http://192.168.1.10:3000/invidious', 'http://user:secret@192.168.1.10:3000/invidious']) {
  test(`Cast authorizes the persisted private instance ${JSON.stringify(configuredInstance)}`, async () => {
    const f = await fixture(configuredInstance)
    await f.start('http://192.168.1.2:3000')
    assert.deepEqual(await f.resolve(1, 'http://192.168.1.10:3000/invidious/video'), [{ address: '192.168.1.10', family: 4 }])
    assert.equal(await f.resolve(1, 'http://192.168.1.2:3000/video'), null)
    assert.equal(await f.resolve(1, 'http://192.168.1.10:3001/video'), null)
    assert.equal(await f.resolve(1, 'https://192.168.1.10:3000/video'), null)
  })
}

test('Cast authorizes the Yattee server on a private network when it is the API backend', async () => {
  const f = await fixture('http://192.168.1.2:3000', { backendPreference: 'yattee', yatteeServerUrl: 'http://192.168.1.10:8085/' })
  await f.start(undefined)
  assert.deepEqual(await f.resolve(1, 'http://192.168.1.10:8085/proxy/relay?url=x'), [{ address: '192.168.1.10', family: 4 }])
  assert.equal(await f.resolve(1, 'http://192.168.1.2:3000/video'), null)
})

test('each cast session retains its own configured private origin after settings change', async () => {
  const f = await fixture('http://192.168.1.10:3000')
  await f.start(undefined, 1)
  f.setDefault('http://192.168.1.20:3000')
  await f.start(undefined, 2)
  assert.ok(await f.resolve(1, 'http://192.168.1.10:3000/video'))
  assert.equal(await f.resolve(2, 'http://192.168.1.10:3000/video'), null)
  assert.ok(await f.resolve(2, 'http://192.168.1.20:3000/video'))
  assert.equal(await f.resolve(1, 'http://192.168.1.20:3000/video'), null)
})

test('Cast playlist redirects receive the Twitch Origin without forwarding it to media hosts', async t => {
  const f = await fixture()
  await f.start('')
  const initial = 'https://usher.ttvnw.net/channel.m3u8'
  const playlist = 'https://euc12.playlist.ttvnw.net/v1/playlist/token.m3u8'
  const requests = []
  const media = createCastMediaServer({ url: initial }, '127.0.0.1', 'token', url => f.headers(1, url), () => [{ address: '127.0.0.1', family: 4 }], async (url, { headers }) => {
    requests.push({ url, origin: headers.get('Origin') })
    if (url === initial) return new Response(null, { status: 302, headers: { location: playlist } })
    if (url === playlist) {
      return headers.get('Origin') === 'https://www.twitch.tv'
        ? new Response('#EXTM3U\n#EXTINF:5,\nhttps://media.test/segment.ts\n', { headers: { 'content-type': 'application/x-mpegurl' } })
        : new Response('Origin required', { status: 403 })
    }
    return new Response('segment')
  })
  await new Promise(resolve => media.server.listen(0, '127.0.0.1', resolve))
  media.setOrigin(`http://127.0.0.1:${media.server.address().port}`)
  t.after(() => { media.server.closeAllConnections(); media.server.close() })
  const response = await fetch(media.mediaUrl())
  assert.equal(response.status, 200)
  const segment = await fetch((await response.text()).trim().split('\n').at(-1))
  assert.equal(await segment.text(), 'segment')
  assert.deepEqual(requests, [{ url: initial, origin: null }, { url: playlist, origin: 'https://www.twitch.tv' }, { url: 'https://media.test/segment.ts', origin: null }])
})

test('missing or invalid persisted instance URLs do not authorize private destinations', async () => {
  for (const instance of [undefined, null, '', {}, 'invalid', 'file://192.168.1.10/video', 'ftp://192.168.1.10/video']) {
    const f = await fixture('')
    f.setDefault(instance)
    await f.start('http://192.168.1.10:3000')
    assert.equal(await f.resolve(1, 'http://192.168.1.10:3000/video'), null)
    assert.equal(await f.resolve(1, 'http://192.168.1.2:3000/video'), null)
  }
})

test('unfocused windows and non-app frames cannot authorize a private Cast origin', async () => {
  const f = await fixture()
  assert.match((await f.start('http://192.168.1.10:3000', 1, false)).error, /active OpenTubeX window/)
  assert.match((await f.start('http://192.168.1.10:3000', 1, true, 'https://example.test')).error, /active OpenTubeX window/)
  assert.equal(f.resolvers.size, 0)
})

test('Cast preparation retains initial focus authorization through the actual preload/main handoff', async () => {
  const f = await fixture('')
  let complete
  const stages = []
  const pending = f.api.start(() => new Promise(resolve => { complete = resolve }), stage => stages.push(stage))
  // Allow authorization/preparation to enter before the user changes focus.
  while (!complete) await new Promise(resolve => setImmediate(resolve))
  f.setFocus(false)
  complete({ deviceId: 'tv' })
  assert.equal((await pending).castId, 'cast-1')
  assert.deepEqual(stages, ['connecting'])
})

test('a closed frame cannot fail Cast startup when progress delivery throws', async () => {
  const f = await fixture('')
  let sends = 0
  f.setProgressSender(() => {
    sends++
    throw new Error('Render frame was disposed before WebFrameMain could be accessed')
  })
  const result = await f.api.start(() => ({ deviceId: 'tv' }))
  assert.equal(sends, 1)
  assert.equal(result.castId, 'cast-1')
})

test('renderer payload cannot replace the configured private Cast origin', async () => {
  const f = await fixture('http://192.168.1.2:3000')
  await f.start('http://192.168.1.10:3000')
  assert.equal(await f.resolve(1, 'http://192.168.1.10:3000/video'), null)
  assert.ok(await f.resolve(1, 'http://192.168.1.2:3000/video'))
})

test('writing a private instance setting cannot authorize Cast without native consent', async () => {
  const f = await fixture('')
  f.setDefault('http://192.168.1.10:3000/invidious')
  f.setConsent(false)
  await f.start(undefined)
  assert.equal(await f.resolve(1, 'http://192.168.1.10:3000/invidious/video'), null)
  assert.equal(f.prompts.length, 1)
})

test('declining private source consent stops startup before the receiver is launched', async () => {
  const f = await fixture('http://192.168.1.10:3000/invidious')
  f.setConsent(false)
  const result = await f.api.start(() => ({ source: { url: 'http://192.168.1.10:3000/invidious/video' } }))
  assert.match(result.error, /not authorized/)
  assert.equal(f.resolvers.size, 0)
})

test('approved private Cast access stays inside the configured instance path', async () => {
  const f = await fixture('http://user:secret@192.168.1.10:3000/invidious/')
  await f.start(undefined)
  assert.ok(await f.resolve(1, 'http://192.168.1.10:3000/invidious/video'))
  assert.equal(await f.resolve(1, 'http://192.168.1.10:3000/admin'), null)
  assert.equal(await f.resolve(1, 'http://192.168.1.10:3000/invidious-other/video'), null)
  for (const path of ['invidious/%2e%2e%2fadmin', 'invidious/%252e%252e%252fadmin', 'invidious/%5c..%5cadmin']) {
    assert.equal(await f.resolve(1, `http://192.168.1.10:3000/${path}`), null)
  }
  assert.equal(f.prompts.length, 1)
  assert.ok(!f.prompts[0].message.includes('secret'))
})

test('private approval is shared by concurrent requests but not later Cast sessions', async () => {
  const f = await fixture('http://192.168.1.10:3000/invidious')
  let answer
  f.holdConsent(new Promise(resolve => { answer = resolve }))
  await f.start(undefined)
  const first = f.resolve(1, 'http://192.168.1.10:3000/invidious/video')
  const second = f.resolve(1, 'http://192.168.1.10:3000/invidious/audio')
  while (!f.prompts.length) await new Promise(resolve => setImmediate(resolve))
  answer({ response: 1 })
  assert.ok(await first)
  assert.ok(await second)
  assert.equal(f.prompts.length, 1)
  f.holdConsent(null)
  f.setConsent(false)
  await f.start(undefined)
  assert.equal(await f.resolve(1, 'http://192.168.1.10:3000/invidious/video'), null)
  assert.equal(f.prompts.length, 2)
})

test('a destroyed Cast owner cannot accept an outstanding private-network prompt', async () => {
  const f = await fixture('http://192.168.1.10:3000/invidious')
  let answer
  f.holdConsent(new Promise(resolve => { answer = resolve }))
  await f.api.start(() => ({}))
  const resolving = f.resolve(1, 'http://192.168.1.10:3000/invidious/video')
  while (!f.prompts.length) await new Promise(resolve => setImmediate(resolve))
  f.destroy()
  answer({ response: 1 })
  assert.equal(await resolving, null)
})

test('public media and private resources outside the instance path never request private consent', async () => {
  const f = await fixture('http://192.168.1.10:3000/invidious')
  await f.start(undefined)
  assert.ok(await f.resolve(1, 'http://8.8.8.8/video'))
  assert.equal(await f.resolve(1, 'http://192.168.1.10:3000/other/video'), null)
  assert.equal(f.prompts.length, 0)
})

test('Cast grants are single-use and cancelled preparation cannot start', async () => {
  const f = await fixture('')
  const first = await f.prepare()
  assert.equal((await f.complete(first.preparationId)).castId, 'cast-1')
  assert.match((await f.complete(first.preparationId)).error, /not authorized/)
  const cancelled = await f.prepare()
  f.cancel(cancelled.preparationId)
  assert.match((await f.complete(cancelled.preparationId)).error, /not authorized/)
})

test('Cast grants reject another frame, owner, or a forged identifier', async () => {
  const f = await fixture('')
  const preparation = await f.prepare()
  assert.match((await f.complete('unrecognized')).error, /not authorized/)
  f.changeFrame(2)
  assert.match((await f.complete(preparation.preparationId)).error, /not authorized/)
  f.changeFrame(undefined)
  f.changeOwner(2)
  assert.match((await f.complete(preparation.preparationId)).error, /not authorized/)
  f.changeOwner(1)
  assert.equal((await f.complete(preparation.preparationId)).castId, 'cast-1')
})

test('closing the owner discards a pending Cast preparation grant', async () => {
  const f = await fixture('')
  const preparation = await f.prepare()
  f.destroy()
  assert.match((await f.complete(preparation.preparationId)).error, /not authorized/)
  assert.equal(f.resolvers.size, 0)
})
