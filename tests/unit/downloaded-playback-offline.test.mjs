import assert from 'node:assert/strict'
import test from 'node:test'

import { loadWatch } from '../helpers/watch.mjs'

for (const method of ['getVideoInformationLocal', 'getVideoInformationInvidious']) {
  test(`${method} opens a downloaded file offline without waiting for metadata`, async () => {
    const { methods: { [method]: load } } = await loadWatch({
      navigator: { onLine: false },
      getConnectionState: () => 'offline',
      initializeNetworkRecovery: () => ({ ready: Promise.resolve(false) }),
      getLocalVideoInfo: () => new Promise(() => {}),
      invidiousGetVideoInformation: () => new Promise(() => {})
    })
    let opened = false
    const watch = {
      getAfterPlaybackStarts: () => async () => {},
      holdCurrentMedia: () => null,
      isCurrentVideoLoad: () => true,
      firstLoad: true,
      videoLoadGeneration: 0,
      tabRoute: { params: { id: 'video' } },
      finishDownloadedPlaybackWithoutMetadata() { opened = true; this.isLoading = false; return true }
    }
    load.call(watch)
    for (let i = 0; i < 10; i++) await Promise.resolve()
    assert.equal(opened, true)
    assert.equal(watch.isLoading, false)
  })
}

for (const method of ['getVideoInformationLocal', 'getVideoInformationInvidious']) {
  test(`${method} does not apply an obsolete video load after waiting for connectivity`, async () => {
    let ready
    const pending = new Promise(resolve => { ready = resolve })
    const { methods: { [method]: load } } = await loadWatch({ getConnectionState: () => 'offline', initializeNetworkRecovery: () => ({ ready: pending }) })
    const watch = {
      getAfterPlaybackStarts: () => async () => {},
      holdCurrentMedia: () => null,
      firstLoad: true,
      videoLoadGeneration: 0,
      tabRoute: { params: { id: 'old-video' } },
      isCurrentVideoLoad: (generation, id) => id === 'new-video',
      finishDownloadedPlaybackWithoutMetadata: () => assert.fail('An obsolete video load was applied')
    }
    const loading = load.call(watch)
    watch.tabRoute.params.id = 'new-video'
    ready(false)
    await loading
  })
}

const { methods: { finishDownloadedPlaybackWithoutMetadata: finish, handleDownloadConnectionChange: handle, showDownloadedFileMetadata } } = await loadWatch()

test('offline download restores the matching file channel before initializing preferences', () => {
  const watch = {
    videoId: 'video',
    localPlaybackDownloadId: 'download',
    applyDownloadedPlaybackSource: () => ({ path: '/video.mp4', author: 'Channel', authorId: 'channel-id' }),
    $store: { getters: { getYtDlpDownloads: { download: { videoId: 'video', title: 'Video' } } } },
    showDownloadedFileMetadata,
    initializePlaybackRate() { assert.equal(this.channelId, 'channel-id'); this.rateInitialized = true },
    initializeVideoQuality() {},
    updateTitle() {},
  }
  assert.equal(finish.call(watch), true)
  assert.equal(watch.channelName, 'Channel')
  assert.equal(watch.channelId, 'channel-id')
  assert.equal(watch.rateInitialized, true)
})

for (const existing of [false, true]) {
  test(`older offline downloads recover channel details from ${existing ? 'loaded metadata' : 'history'}`, () => {
    const watch = {
      videoId: 'video',
      localPlaybackDownloadId: 'download',
      applyDownloadedPlaybackSource: () => ({ path: '/video.mp4' }),
      $store: { getters: { getYtDlpDownloads: { download: { videoId: 'video', title: 'Video' } } } },
      ...(existing ? { channelId: 'channel-id', channelName: 'Channel' } : { historyEntry: { authorId: 'channel-id', author: 'Channel' } }),
      showDownloadedFileMetadata,
      initializePlaybackRate() {},
      initializeVideoQuality() {},
      updateTitle() {},
    }
    finish.call(watch)
    assert.equal(watch.channelId, 'channel-id')
    assert.equal(watch.channelName, 'Channel')
  })
}

test('disconnecting preserves loaded panels and cancels network autoplay', () => {
  const closed = []
  const watch = {
    isLoading: false,
    localFilePlayback: true,
    showTranscript: true,
    showLiveChat: true,
    liveChatOpen: true,
    showSidebarSponsorBlock: true,
    closeTranscript() { closed.push('transcript') },
    closeLiveChat() { closed.push('chat') },
    closeSidebarSponsorBlock() { closed.push('sponsorblock') },
    closeFullscreenComments() { closed.push('comments') },
    abortAutoplayCountdown() { closed.push('autoplay') },
  }
  handle.call(watch, { detail: 'offline' })
  assert.equal(watch.isOffline, true)
  assert.deepEqual(closed, ['autoplay'])
})
