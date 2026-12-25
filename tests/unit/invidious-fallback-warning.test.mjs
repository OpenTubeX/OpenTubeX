import assert from 'node:assert/strict'
import test from 'node:test'
import { usesInvidiousApi } from '../../src/apiBackends.js'
import { loadWatch } from '../helpers/watch.mjs'

for (const metadataOnly of [false, true]) {
  test(`watch fallback warns once before a direct ${metadataOnly ? 'downloaded metadata' : 'playback'} request`, async () => {
    const events = []
    const { methods } = await loadWatch({
      process: { env: { SUPPORTS_LOCAL_API: true } },
      showInvidiousFallbackToast: backend => events.push(backend === 'yattee' ? 'yattee warning' : 'warning'),
      usesInvidiousApi,
      console: { error() {} },
      initializeNetworkRecovery: () => ({ ready: Promise.resolve() }),
      getConnectionState: () => 'online',
      invidiousGetVideoInformation: async () => { throw new Error('Invidious failed') },
      invidiousFallbackSignal: () => undefined,
    })
    const watch = {
      ...methods,
      tabRoute: { params: { id: 'video' } },
      backendPreference: 'invidious',
      backendFallback: true,
      isCurrentVideoLoad: () => true,
      scheduleDownloadedPlaybackFallback() {},
      holdCurrentMedia: () => null,
      settleDownloadedPlaybackFallback: () => false,
      t: key => key,
      getVideoInformationLocal: async () => events.push('local'),
    }
    await watch.getVideoInformationInvidious(1, metadataOnly)
    assert.deepEqual(events, ['warning', 'local'])
  })
}

for (const [kind, message] of [['private', 'This video is private'], ['restricted', 'Sign in to confirm your age']]) {
  test(`a ${kind} video error from Invidious does not replace playback that yt-dlp already started`, async () => {
    const errors = []
    const { methods } = await loadWatch({
      usesInvidiousApi,
      console: { error() {} },
      initializeNetworkRecovery: () => ({ ready: Promise.resolve() }),
      getConnectionState: () => 'online',
      invidiousGetVideoInformation: async () => { throw new Error(message) },
      invidiousFallbackSignal: () => undefined,
    })
    const watch = {
      ...methods,
      tabRoute: { params: { id: 'video' } },
      backendPreference: 'invidious',
      backendFallback: false,
      isLoading: true,
      // The user switched to yt-dlp while the metadata request was pending
      activePlaybackEngine: 'yt-dlp',
      manifestSrc: 'https://example.com/yt-dlp.m3u8',
      legacyFormats: [],
      isCurrentVideoLoad: () => true,
      scheduleDownloadedPlaybackFallback() {},
      holdCurrentMedia: () => null,
      settleDownloadedPlaybackFallback: () => false,
      finishDownloadedPlaybackWithoutMetadata: () => false,
      runIpBlockRecoveryScriptAndReload: async () => false,
      getRestrictedPlaybackErrorType: message => message.includes('age') ? 'age' : null,
      setRestrictedPlaybackError: type => errors.push(type),
      setNonRetryablePlaybackError: type => errors.push(type),
      getUnavailableVideoThumbnail: () => 'unavailable.png',
      updateTitle() {},
    }
    await watch.getVideoInformationInvidious(1)
    assert.deepEqual(errors, [])
    assert.equal(watch.errorMessage, undefined)
    assert.equal(watch.thumbnail, undefined)
    assert.equal(watch.isLoading, false)
  })
}
