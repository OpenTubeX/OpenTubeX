import { YTNodes } from 'youtubei.js'

import { createLocalFeedParsers, getAuthorVerification, isOriginalLocalText } from '../../src/renderer/helpers/api/local-feed-parsers.js'
import { escapeHTML, parseViewCountText } from '../../src/renderer/helpers/feed-metadata.js'
import { getLiveDvrWindowSeconds } from '../../src/renderer/helpers/player/liveManifest.js'
import { getAudioFormatLoudness } from '../../src/renderer/helpers/player/loudnessNormalization.js'
import { MUSIC_MEDIA_TYPE } from '../../src/renderer/helpers/player/musicMediaType.js'
import { getVideoPopularity } from '../../src/renderer/helpers/player/videoPopularity.js'
import { parseLocalVideoCollaborators } from '../../src/renderer/helpers/video-collaborators.js'
import { parseLocalVideoDescriptionSections } from '../../src/renderer/helpers/video-description-sections.js'
import { parseLocalVideoGames } from '../../src/renderer/helpers/video-games.js'
import { parseLocalVideoMusicTracks } from '../../src/renderer/helpers/video-music.js'
import { parseLocalVideoSummary } from '../../src/renderer/helpers/video-summary.js'
import { getYouTubeTextLanguage, parseInRequestLanguage, parseYouTubeDate } from '../../src/renderer/helpers/youtube-text.js'
import { withTimeoutFallback } from '../../src/sharedUtils.js'
import { loadModule } from './load-module.mjs'
import { loadWatch } from './watch.mjs'

export const { parseLocalSubscriberCount, parseLocalTextRuns } = createLocalFeedParsers(() => false)
const { getPlayabilitySubreason } = await loadModule('src/renderer/helpers/api/local.js', {}, { shallow: true })

/**
 * Loads a video with the Watch view's `getVideoInformationLocal` from a parsed
 * YouTube response, and stops where the video's own page would take over.
 * @param {object} info what youtubei.js returns for the video
 * @param {Record<string, any>} [options] `watch` for the view's state, and by name what the load asks other code for
 * @returns {Promise<{ watch: Record<string, any>, errors: string[] }>} the view and the errors it logged
 */
export async function loadLocalVideo(info, options = {}) {
  const errors = []
  const { methods } = await loadWatch({
    initializeNetworkRecovery: () => ({ ready: Promise.resolve() }),
    getConnectionState: () => 'online',
    localFallbackSignal: (_options, signal) => signal,
    getLocalVideoInfo: async () => ({
      info,
      paidPromotionDurationMs: options.paidPromotionDurationMs ?? null,
      paidPromotionPromise: options.paidPromotionPromise,
      contentDisclosures: options.contentDisclosures,
      ...options.videoInfo,
    }),
    getOembedTitle: options.getOembedTitle ?? (async () => null),
    showsOriginalText: options.showsOriginalText ?? (() => true),
    getOriginalVideoLanguage: options.getOriginalVideoLanguage ?? (() => undefined),
    getRequestLanguage: () => 'en',
    getLocalVideoDescription: options.getLocalVideoDescription ?? (async () => { throw new Error('The original description must not be requested') }),
    withTimeoutFallback,
    areLocalCommentsDisabled: options.areLocalCommentsDisabled ?? (() => true),
    parseLocalEndscreen: () => [],
    getLocalWatchNextPage: () => ({ videos: [], loadNext: null }),
    parseLocalVideoGames,
    parseLocalVideoDescriptionSections,
    escapeHTML,
    parseLocalVideoMusicTracks,
    parseLocalVideoSummary,
    getVideoPopularity,
    getAudioFormatLoudness,
    getLiveDvrWindowSeconds,
    YTNodes,
    parseLocalTextRuns,
    probeHlsManifest: options.probeHlsManifest,
    MANIFEST_TYPE_DASH: 'dash',
    MANIFEST_TYPE_HLS: 'hls',
    MUSIC_MEDIA_TYPE,
    parseLocalVideoCollaborators,
    parseLocalSubscriberCount,
    parseViewCountText,
    parseYouTubeDate,
    getYouTubeTextLanguage,
    parseInRequestLanguage,
    getAuthorVerification,
    isOriginalLocalText,
    getPlayabilitySubreason,
    getViewportWidth: () => options.windowWidth ?? 1000,
    formatNumber: String,
    formatSubscriberCount: String,
    showApiErrorToast() {},
    console: { error: error => errors.push(String(error)) },
  })
  const {
    chooseLocalStoryboard, extractChaptersFromDescription, finishVideoInfoLoad, getMissingFormatsMessage, handleVideoInfoError,
    isYtDlpPlaying, resolveVrProjection, setRecommendedVideos, showMissingFormatsErrorWithoutStreams,
  } = methods
  const watch = Object.assign(options.watch ?? {}, {
    chooseLocalStoryboard,
    needsWebStreams: () => false,
    finishVideoInfoLoad,
    getMissingFormatsMessage,
    handleVideoInfoError,
    isYtDlpPlaying,
    resolveVrProjection,
    setRecommendedVideos,
    showMissingFormatsErrorWithoutStreams,
    getAfterPlaybackStarts: () => async () => {},
    restrictedPlaybackError: null,
    createLocalDashManifest: options.createLocalDashManifest ?? (async () => 'manifest'),
    createLocalStoryboardUrls: storyboard => `storyboard:${storyboard.thumbnail_height}`,
    applyDownloadedPlaybackSource: () => false,
    alignActiveFormatWithAvailableSources() {},
    applyYtDlpPlaybackSource: options.applyYtDlpPlaybackSource ?? (() => {}),
    firstLoad: true,
    videoLoadGeneration: 0,
    videoExtrasController: new AbortController(),
    videoId: 'testVideo01',
    tabRoute: { params: { id: 'testVideo01' } },
    isCurrentVideoLoad: options.isCurrentVideoLoad ?? (() => true),
    $store: { getters: { getAvoidTranslation: options.avoidTranslation ?? 'disabled' }, commit() {} },
    setTabAvatar() {},
    updateSubscriptionDetails() {},
    initializePlaybackRate() {},
    loadIsMusicGenre: options.loadIsMusicGenre ?? (async () => false),
    initializeVideoQuality() {},
    extractChaptersFromDescription,
    finalizeChapters() {},
    getSponsorBlockCommunityChapters: options.getSponsorBlockCommunityChapters ?? (async () => []),
    updateShortsPlayerState() {},
    updateShortThumbnail() {},
    updateTitle() {},
    runIpBlockRecoveryScriptAndReload: async () => false,
    finishDownloadedPlaybackWithoutMetadata: options.finishDownloadedPlaybackWithoutMetadata ?? (() => false),
    scheduleDownloadedPlaybackFallback() {},
    holdCurrentMedia: () => null,
    settleDownloadedPlaybackFallback: () => false,
    finishMetadataLoad() { this.isLoading = false; this.downloadedPlaybackWithoutMetadata = false },
    getUnavailableVideoThumbnail: () => '',
    hideVideoLikesAndDislikes: options.hideVideoLikesAndDislikes ?? true,
    backendPreference: 'local',
    backendFallback: options.backendFallback ?? false,
    getVideoInformationInvidious: options.getVideoInformationInvidious,
    t: options.t ?? (value => value),
    showTabToast() {},
  })
  await methods.getVideoInformationLocal.call(watch)
  return { watch, errors }
}
