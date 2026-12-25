import assert from 'node:assert/strict'
import test from 'node:test'
import { createPlaybackRecovery } from '../../src/renderer/views/Watch/playbackRecovery.js'
import { loadLocalVideo } from '../helpers/watch-local-load.mjs'
import { loadWatch } from '../helpers/watch.mjs'

const { methods } = await loadWatch({ console: { error() {} } })
const { handleDownloadConnectionChange } = methods

const createLoadingWatch = () => ({
  handleDownloadConnectionChange,
  abortAutoplayCountdown() {},
  localFilePlayback: false,
})
/** @this {Record<string, any>} */
function isCurrentVideoLoad(generation) {
  return generation === this.videoLoadGeneration
}
/** @this {Record<string, any>} */
function finishDownloadedPlaybackWithoutMetadata() {
  this.manifestSrc = 'content://downloads/document/audio'
  this.manifestMimeType = 'audio/mp4'
  this.localFilePlayback = true
  this.isLoading = false
  return true
}

function loadLocal(watch, createLocalDashManifest, ended) {
  return loadLocalVideo({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Video', duration: 42, is_post_live_dvr: ended, start_timestamp: new Date(0) },
    page: [],
    streaming_data: { formats: [], adaptive_formats: [{ url: 'https://example.com/video' }], dash_manifest_url: 'https://example.com/remote.mpd' },
  }, { watch, createLocalDashManifest, isCurrentVideoLoad, finishDownloadedPlaybackWithoutMetadata })
}

async function loadInvidious(watch, createInvidiousDashManifest) {
  const { methods } = await loadWatch({
    initializeNetworkRecovery: () => ({ ready: Promise.resolve() }),
    getConnectionState: () => 'online',
    invidiousGetVideoInformation: async () => ({
      title: 'Video',
      authorThumbnails: [],
      recommendedVideos: [],
      captions: [],
      videoThumbnails: [{ url: '/thumbnail.jpg' }],
      adaptiveFormats: [{ url: 'https://example.com/video?expire=1' }],
      formatStreams: [],
      lengthSeconds: 42,
    }),
    buildCaptionList: () => [],
    sortCaptions: captions => captions,
    console: { error: error => assert.fail(error) },
  })
  await methods.getVideoInformationInvidious.call(Object.assign(watch, {
    ...methods,
    createInvidiousDashManifest,
    isCurrentVideoLoad,
    finishDownloadedPlaybackWithoutMetadata,
    firstLoad: true,
    videoLoadGeneration: 0,
    tabRoute: { params: { id: 'downloaded1' } },
    currentInvidiousInstanceUrl: 'https://invidious.example',
    hideVideoLikesAndDislikes: true,
    backendPreference: 'invidious',
    $store: { commit() {}, getters: {} },
    getAfterPlaybackStarts: () => async () => {},
    getSponsorBlockCommunityChapters: async () => [],
    holdCurrentMedia: () => null,
    settleDownloadedPlaybackFallback: () => false,
    scheduleDownloadedPlaybackFallback() {},
    setTabAvatar() {},
    updateSubscriptionDetails() {},
    initializePlaybackRate() {},
    initializeVideoQuality() {},
    updateTitle() {},
    updateShortsPlayerState() {},
    resolveVrProjection: async () => null,
    applyDownloadedPlaybackSource: () => false,
  }))
}

for (const [name, load] of [
  ['manifest of an ended stream', (watch, createManifest) => loadLocal(watch, createManifest, true)],
  ['manifest of a video', (watch, createManifest) => loadLocal(watch, createManifest, false)],
  ['Invidious manifest', loadInvidious],
]) {
  test(`a late ${name} does not replace downloaded audio after connection loss`, async () => {
    const watch = createLoadingWatch()
    let resolveManifest
    let pendingLoad
    await new Promise(resolve => {
      pendingLoad = load(watch, () => {
        resolve()
        return new Promise(resolve => { resolveManifest = resolve })
      })
    })
    watch.handleDownloadConnectionChange({ detail: 'offline' })
    resolveManifest('data:application/dash+xml,online-manifest')
    await pendingLoad
    assert.equal(watch.manifestSrc, 'content://downloads/document/audio')
    assert.equal(watch.manifestMimeType, 'audio/mp4')
  })
}

test('a stale failed DVR manifest does not fall back to an online source', async () => {
  const watch = createLoadingWatch()
  await loadLocal(watch, async () => {
    watch.videoLoadGeneration++
    throw new Error('offline')
  }, true)
  assert.equal(watch.manifestSrc, undefined, 'a superseded load must return before selecting a remote fallback')
})

test('late recovery completion after a failed load does not restart downloaded playback', async () => {
  // Both backends' loaders end in this when they fail
  const { handleVideoInfoError } = methods
  let resolveRecovery
  let localLoads = 0
  const watch = {
    handleVideoInfoError,
    handleDownloadConnectionChange,
    abortAutoplayCountdown() {},
    backendPreference: 'local',
    backendFallback: false,
    settleDownloadedPlaybackFallback: () => false,
    videoLoadGeneration: 1,
    isLoading: true,
    localFilePlayback: false,
    runIpBlockRecoveryScriptAndReload: () => new Promise(resolve => { resolveRecovery = resolve }),
    isCurrentVideoLoad(generation) { return generation === this.videoLoadGeneration },
    finishDownloadedPlaybackWithoutMetadata() {
      localLoads++
      this.localFilePlayback = true
      this.isLoading = false
      return true
    },
  }
  const pendingRecovery = watch.handleVideoInfoError(new Error('Video unavailable'), {
    loadGeneration: 1, videoId: 'downloaded1', metadataOnly: false, backend: 'local'
  })
  watch.handleDownloadConnectionChange({ detail: 'offline' })
  resolveRecovery(false)
  await pendingRecovery
  assert.equal(localLoads, 1)
})

test('finishing an IP recovery script cannot reload a superseded offline download', async () => {
  let resolveScript
  let reloads = 0
  let forgotten = 0
  const { methods: { runIpBlockRecoveryScriptAndReload } } = await loadWatch({
    process: { env: { IS_ELECTRON: true } },
    window: {
      ftElectron: {
        startIpBlockRecoveryScript: async () => true,
        executeIpBlockRecoveryScript: () => new Promise(resolve => { resolveScript = resolve }),
      }
    },
    showToastOnAllTabs() {},
    forgetPreviousIpAddress() { forgotten++ },
  })
  const watch = {
    ipBlockDetectedInCurrentChain: true,
    playbackRecovery: createPlaybackRecovery(),
    videoIpBlockScriptPath: '/recovery-script',
    videoLoadGeneration: 1,
    videoId: 'downloaded1',
    shortsPlaybackCache: { clearEntries() {} },
    isCurrentVideoLoad(generation) { return generation === this.videoLoadGeneration },
    t: key => key,
    showTabToast() {},
    async reloadView() { reloads++ },
  }
  const pending = runIpBlockRecoveryScriptAndReload.call(watch)
  for (let i = 0; i < 5; i++) await Promise.resolve()
  watch.videoLoadGeneration++
  resolveScript({ exitCode: 0 })
  assert.equal(await pending, false)
  assert.equal(reloads, 0)
  // The script may still have changed the IP address
  assert.equal(forgotten, 1)
})
