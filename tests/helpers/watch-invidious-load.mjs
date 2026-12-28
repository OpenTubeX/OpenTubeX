import assert from 'node:assert/strict'

import { loadWatch } from './watch.mjs'

/**
 * Loads a video with the Watch view's `getVideoInformationInvidious`, and
 * stops where the video's own page would take over.
 * @param {object} result what differs in the server's response for the video
 * @param {Record<string, any>} view what differs in the view's state
 * @param {Record<string, any>} [stand] replaces imports and globals as `loadModule` does
 * @returns {Promise<Record<string, any>>} the view
 */
export async function loadInvidiousVideo(result, view, stand) {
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
      ...result,
    }),
    buildCaptionList: () => [],
    sortCaptions: captions => captions,
    console: { error: error => assert.fail(error) },
    ...stand,
  })
  // Keeps the view's own object, which a test may change while the video loads
  Object.assign(view, {
    ...methods,
    firstLoad: true,
    videoLoadGeneration: 0,
    videoExtrasController: new AbortController(),
    tabRoute: { params: { id: 'testVideo01' } },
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
    updateShortThumbnail() {},
    alignActiveFormatWithAvailableSources() {},
    applyDownloadedPlaybackSource: () => false,
    applyYtDlpPlaybackSource() {},
    ...view,
  })
  await view.getVideoInformationInvidious()
  return view
}
