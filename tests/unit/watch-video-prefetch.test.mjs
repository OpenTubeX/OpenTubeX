import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { createPlaybackRecovery } from '../../src/renderer/views/Watch/playbackRecovery.js'

const source = await readFile(new URL('../../src/renderer/views/Watch/Watch.js', import.meta.url), 'utf8')

function slice(name, nextName) {
  const start = source.indexOf(`    ${name}`)
  return source.slice(start, source.indexOf(`\n    ${nextName}`, start))
}

function load(requests, { env = {}, options = [] } = {}) {
  return vm.runInNewContext(
    `({ ${slice('async reloadView(', 'getPendingVideoTitle:')} ${slice('prefetchLocalVideoInfo:', 'getVideoInformationLocal:')} })`,
    {
      initializeNetworkRecovery: () => ({ ready: Promise.resolve() }),
      getConnectionState: () => 'online',
      localFallbackSignal: () => undefined,
      getLocalVideoInfo: async (videoId, requestOptions) => {
        requests.push(videoId)
        options.push(requestOptions)
        return { videoId }
      },
      supportsYtDlp: true,
      process: { env },
    }
  )
}

function watchFor(methods, { backendPreference = 'local', short = false } = {}) {
  let current = true
  let releaseRouteChange
  const watch = {
    getAfterPlaybackStarts: () => async () => {},
    startPlaybackStartGate() {},
    ...methods,
    tabId: 'tab',
    videoId: 'previous001',
    videoLoadGeneration: 0,
    backendPreference,
    tabRoute: { params: { id: 'nextVideo01' }, query: short ? { short: 'true' } : {} },
    saveShortsPlaybackPosition() {},
    shortsPlayerEnabled: () => false,
    handleRouteChange: () => new Promise(resolve => { releaseRouteChange = resolve }),
    isCurrentVideoLoad: () => current,
    playbackRecovery: createPlaybackRecovery(),
    isPlaybackPresented: () => true,
    $store: { commit() {} },
  }
  return {
    watch,
    // Stop the reload after the route change; only the prefetch matters here.
    finish() { current = false; releaseRouteChange() },
  }
}

test('the next video is requested while the previous one is still saving its progress', async () => {
  const requests = []
  const { watch, finish } = watchFor(load(requests))
  const reloading = watch.reloadView()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(requests, ['nextVideo01'])
  finish()
  await reloading
})

// Only its player waits for other hidden tabs, so its details load in parallel
test('a hidden tab requests its video without waiting for other tabs', async () => {
  const requests = []
  const { watch, finish } = watchFor(load(requests))
  watch.isPlaybackPresented = () => false
  watch.waitForBackgroundPlaybackTurn = () => new Promise(() => {})
  const reloading = watch.reloadView()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(requests, ['nextVideo01'])
  assert.equal(watch.loadingInBackground, true)
  finish()
  await reloading
})

test('Play in Background starts its video in the mini player without waiting for hidden tabs', async () => {
  const { watch } = watchFor(load([]))
  let turnRequested = false
  Object.assign(watch, {
    // The docked Watch page of a browsing tab isn't presented and has no player yet
    isCurrentlyPresented: () => false,
    isPlaybackPresented: () => false,
    miniPlayerStartHeight: 0,
    waitForBackgroundPlaybackTurn: () => { turnRequested = true },
    handleRouteChange: async () => {},
    $refs: {},
    $store: { commit() {}, getters: {} },
    getPendingVideoTitle: () => '',
    resetVideoState() {},
    takePlayedQueueVideo() {},
    applyBackgroundStart() { this.hasBeenPresented = true; return true },
    checkIfTimestamp() {},
    checkIfPlaylist() {},
    applyPlaylistAudioOnly() {},
    setViewingModeOnRouteChange() {},
    getVideoInformationLocal: async () => {},
  })
  await watch.reloadView()
  assert.equal(watch.loadingInBackground, false)
  assert.equal(turnRequested, false)
})

for (const sameVideo of [true, false]) {
  test(`SABR reload context ${sameVideo ? 'reaches the prefetch once' : 'does not follow navigation to another video'}`, async () => {
    const requests = []
    const options = []
    const { watch, finish } = watchFor(load(requests, { options }))
    if (sameVideo) watch.videoId = watch.tabRoute.params.id
    const context = { reloadPlaybackParams: { token: 'reload-token' } }
    watch.pendingSabrReloadContext = { videoId: watch.videoId, context }
    const reloading = watch.reloadView()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(options[0].reloadPlaybackContext, sameVideo ? context : undefined)
    assert.equal(watch.pendingSabrReloadContext, null)
    finish()
    await reloading
  })
}

test('Invidious videos are not requested early', async () => {
  const requests = []
  const { watch, finish } = watchFor(load(requests), { backendPreference: 'invidious' })
  const reloading = watch.reloadView()
  await new Promise(resolve => setImmediate(resolve))
  finish()
  await reloading
  assert.deepEqual(requests, [])
})

test('on Android, the previous video\'s yt-dlp fallback does not skip the next video\'s PoToken', async () => {
  const requests = []
  const options = []
  const { watch, finish } = watchFor(load(requests, { env: { IS_CAPACITOR: true }, options }))
  Object.assign(watch, {
    videoPlaybackEngine: 'built-in',
    // The previous video fell back to yt-dlp; that resets only after its player is gone.
    isYtDlpPlaybackRequested: () => true,
  })
  const reloading = watch.reloadView()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(options[0].shouldGeneratePoToken(), true)
  watch.videoPlaybackEngine = 'yt-dlp'
  assert.equal(options[0].shouldGeneratePoToken(), false)
  finish()
  await reloading
})
