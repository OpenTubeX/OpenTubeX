import { parseLocalVideoSummary } from '../../helpers/video-summary.js'
import WatchVideoSummary from '../../components/WatchVideoSummary/WatchVideoSummary.vue'
import FtFixedBackground from '../../components/FtFixedBackground/FtFixedBackground.vue'
import FtPhonePanel from '../../components/FtPhonePanel/FtPhonePanel.vue'
import PhoneCommentsButton from '../../components/PhoneCommentsButton/PhoneCommentsButton.vue'
import PhoneDescriptionButton from '../../components/PhoneDescriptionButton/PhoneDescriptionButton.vue'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useOwnRoute } from '../../composables/useOwnRoute'
import { isVerticalTabBarPosition } from '../../constants/tabBarPosition'
import { normalizeScrollbarThumbWidth } from '../../constants/scrollbar'
import { holdRootClass } from '../../helpers/rootClasses'
import { connectionEvents, initializeNetworkRecovery, getConnectionState, getWaitingOrigins, isRecoverableNetworkError, retryWaitingRequests, waitUntilReachable } from '../../helpers/networkRecovery'
import { getGoogleVideoProbeUrl } from '../../helpers/player/googleVideoFallback'
import { ytDlp } from '../../helpers/ytDlp'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { probeHlsManifest, probeVrHlsManifest } from '../../helpers/player/hlsManifest'
import { getAudioFormatLoudness } from '../../helpers/player/loudnessNormalization'
import { releaseAndroidRotationFullscreenHandoff } from '../../helpers/player/androidFullscreen'
import { sampleRecommendationPlayback } from '../../../recommendation-learning'
import { defineComponent, inject, markRaw, shallowRef, watch } from 'vue'
import { Capacitor } from '@capacitor/core'
import { useRoute, useRouter } from 'vue-router'
import store from '../../store/index'
import { setWatchTimestamp } from '../../store/modules/tabs'
import { mapActions } from 'vuex'
import shaka from 'shaka-player'
import { Utils, YTNodes } from 'youtubei.js'
import FtShakaVideoPlayer from '../../components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue'
import WatchCast from '../../components/WatchCast/WatchCast.vue'
import { selectCastSource } from '../../helpers/player/castSource'
import WatchVideoDownloadPrompt from '../../components/WatchVideoDownloadPrompt/lazyWatchVideoDownloadPrompt'
import { retainIosMediaSources } from '../../helpers/player/dlnaCast'
import { supportsCasting } from '../../helpers/player/chromecast'
import WatchVideoInfo from '../../components/WatchVideoInfo/WatchVideoInfo.vue'
import WatchVideoDescription from '../../components/WatchVideoDescription/WatchVideoDescription.vue'
import WatchVideoInfoPanels from '../../components/WatchVideoInfoPanels/WatchVideoInfoPanels.vue'
import WatchVideoTranscript from '../../components/WatchVideoTranscript/WatchVideoTranscript.vue'
import WatchVideoChaptersPanel from '../../components/WatchVideoChaptersPanel/WatchVideoChaptersPanel.vue'
import WatchSidebarPanel from '../../components/WatchSidebarPanel/WatchSidebarPanel.vue'
import WatchVideoInfoSkeleton from '../../components/WatchVideoInfoSkeleton/WatchVideoInfoSkeleton.vue'
import WatchVideoSponsorBlock from '../../components/WatchVideoSponsorBlock/WatchVideoSponsorBlock.vue'
import CommentSection from '../../components/CommentSection/CommentSection.vue'
import WatchVideoLiveChat from '../../components/WatchVideoLiveChat/WatchVideoLiveChat.vue'
import WatchVideoPlaylist from '../../components/WatchVideoPlaylist/WatchVideoPlaylist.vue'
import WatchVideoQueue from '../../components/WatchVideoQueue/WatchVideoQueue.vue'
import PhoneQueueButton from '../../components/PhoneQueueButton/PhoneQueueButton.vue'
import WatchVideoRecommendations from '../../components/WatchVideoRecommendations/WatchVideoRecommendations.vue'
import WatchTvUpNext from '../../components/WatchTvUpNext/WatchTvUpNext.vue'
import { leaveTvPlayback } from '../../helpers/tvPlayback'
import FtAgeRestricted from '../../components/FtAgeRestricted/FtAgeRestricted.vue'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../helpers/restricted-playback'
import { usesYtDlpCookiesFor } from '../../../ytDlpCookieUses'
import FtRetryImage from '../../components/FtRetryImage.vue'
import FtSubscribeButton from '../../components/FtSubscribeButton/FtSubscribeButton.vue'
import FtVerifiedBadge from '../../components/FtVerifiedBadge/FtVerifiedBadge.vue'
import FtShareButton from '../../components/FtShareButton/FtShareButton.vue'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtAddToPlaylistDropdown from '../../components/FtAddToPlaylistDropdown/FtAddToPlaylistDropdown.vue'
import FtPaidPromotionBadge from '../../components/FtPaidPromotionBadge/FtPaidPromotionBadge.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import { calculateColorLuminance } from '../../helpers/colors'
import { createWatchLayoutAnimator, isTheatreLayoutAvailable } from '../../helpers/watchLayout'
import { createShortsFeedNavigation } from './shortsFeedNavigation'
import { holdPageGesture } from '../../helpers/pageGestures'
import { getViewportHeight, getViewportWidth } from '../../helpers/viewport'
import { reportLoadedPageTitle } from '../../helpers/loadedPageTitles'
import { findSavedTitle } from '../../helpers/unloadedTabTitles'
import { clampOverlayScrollTop, isOverlayScrollTopOutOfBounds, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import {
  HISTORY_MIN_PLAYBACK_SECONDS,
  WATCH_PROGRESS_AUTOSAVE_INTERVAL_MS,
  hasReachedWatchedThreshold,
  isHistoryEntryWatched,
  withoutWatchedDiscoveryVideos,
} from '../../helpers/history'
import { normalizeRemoveWatchedVideosThreshold } from '../../helpers/playlist-preferences-sync'
import { liveReminder, supportsLiveReminders } from '../../helpers/liveReminders'
import { markVideoNotificationsRead, removeDownloadNotifications, withThumbnail } from '../../helpers/notificationHistory'
import { markWatchedThreadOpened } from '../../helpers/commentReplyNotifications'
import { getYouTubeChannelKey, isSignedInToYouTube, supportsYouTubeAccount } from '../../helpers/youtube-account-state'
import { addToYouTubeWatchHistory } from '../../helpers/api/youtube-account'
import { DOWNLOADED_MEDIA_MIME_TYPES } from '../../../constants'
import { isVideoHiddenByPreferences } from '../../helpers/subscriptions'
import { getSubscribedChannelMatcher, isFromSubscribedChannel } from '../../helpers/subscriptionFilters'
import { downloadWatchRoute, isPlayableDownloadFile, watchRouteForVideo } from '../../helpers/downloadPlayback'
import { requestQueuedPlayback, takeQueuedPlayback } from '../../helpers/queuedPlayback'
import { parseLocalVideoGames } from '../../helpers/video-games'
import { parseLocalVideoDescriptionSections } from '../../helpers/video-description-sections'
import { getDescriptionText } from '../../helpers/descriptionLinks'
import { escapeHTML, parseViewCountText } from '../../helpers/feed-metadata'
import { getYouTubeTextLanguage, parseInRequestLanguage, parseYouTubeDate } from '../../helpers/youtube-text'
import { isAppInBackground } from '../../helpers/appVisibility.js'
import { addAppExitTask, removeAppExitTask, trackAppExitWrite } from '../../helpers/appExit.js'
import { parseLocalVideoMusicTracks, parseVideoMusicTracks } from '../../helpers/video-music'
import { saveChannelPreference, saveChannelPreferenceWithToast } from '../../helpers/channel-preferences'
import {
  showInvidiousFallbackToast,
  buildChaptersVttFile,
  buildVTTFileLocally,
  formatDurationAsTimestamp,
  formatNumber,
  formatSubscriberCount,
  getOembedTitle,
  getShortThumbnailUrl,
  isUnloadedBackgroundTabClick,
  openInternalPath,
  showApiErrorToast,
  showToast,
  showToastOnAllTabs
} from '../../helpers/utils'
import {
  areLocalCommentsDisabled,
  generateAudioTrackField,
  getLocalShortLinkedVideo,
  getLocalVideoInfo,
  getPlayabilitySubreason,
  mapLocalLegacyFormat,
  parseLocalSubscriberCount,
  parseLocalEndscreen,
  parseLocalVideoCollaborators,
  parseLocalTextRuns,
  parseLocalWatchNextVideo,
  prefetchLocalVideoStreams
} from '../../helpers/api/local'
import { createPlaybackStartGate } from '../../helpers/player/playbackStartGate'
import { clearMediaPrefixCache } from '../../helpers/player/mediaPrefixCache'
import { isVisionOsStreamUrl, recordVisionOsStreamsRefusal } from '../../helpers/api/visionos-streams'
import { getAuthorVerification, isOriginalLocalText } from '../../helpers/api/local-feed-parsers'
import {
  getCachedPreferredVideoTitle,
  getOriginalVideoLanguage,
  getPreferredVideoTitle,
  showsOriginalText
} from '../../helpers/original-text'
import {
  convertInvidiousToLocalFormat,
  generateInvidiousDashManifestLocally,
  getProxyUrl,
  invidiousGetVideoInformation,
  mapInvidiousLegacyFormat,
  youtubeImageUrlToInvidious
} from '../../helpers/api/invidious'
import { sponsorBlockSkipSegments } from '../../helpers/sponsorblock'
import { getVideoDislikes } from '../../helpers/returnyoutubedislike'
import {
  sortCaptions,
  MANIFEST_TYPE_DASH,
  MANIFEST_TYPE_HLS
} from '../../helpers/player/utils'
import { normalizeYouTubeCaptionLanguageCode } from '../../helpers/player/youtubeCaptionLanguages'
import {
  findCaptionByLocale,
  getCaptionTranslationSource,
  getPreferredCaption,
  isDubbedCaptionLanguage,
  isSameBaseLanguage
} from '../../../captionLanguages'
import {
  checkYtDlpPlaybackUrl,
  getYtDlpPlaybackSource,
  invalidateYtDlpPlaybackSource
} from '../../helpers/player/ytDlpPlayback'
import {
  buildYtDlpPlaybackCacheKey,
  preloadYtDlpPlaybackSources,
  selectYtDlpPreloadVideoIds,
} from '../../helpers/player/ytDlpPlaybackPreload'
import { getMusicTrackArtist, MUSIC_MEDIA_TYPE } from '../../helpers/player/musicMediaType'
import { forgetPreviousIpAddress } from '../../helpers/ipBlockRecovery'
import { getYatteeStoryboard, getYatteeStreamExpiry, isYatteeServerPlayableOnAndroid } from '../../helpers/api/yattee'
import { createYatteeDashManifest } from '../../helpers/player/yatteePlayback'
import { usesInvidiousApi } from '../../../apiBackends'
import { getCompatibleAdaptiveFormats } from '../../helpers/player/compatibleAdaptiveFormats'
import { getLiveDvrWindowSeconds } from '../../helpers/player/liveManifest'
import { selectSponsorBlockFullVideoLabel } from '../../helpers/player/sponsorBlockFullVideo'
import {
  buildSubscriptionShortsFeed,
  getChannelShortsNavigationContext,
  getShortsCompletionState,
  getShortsPlaybackWindow,
  getVideoAspectRatio,
  isYouTubeShort,
  ShortsPlaybackCache
} from '../../helpers/player/shorts'
import { MANIFEST_TYPE_SABR } from '../../helpers/player/SabrManifestParser'
import { SABR_LIVE_CAPTION_ITAG } from '../../helpers/player/SabrLiveCaptionParser'
import { getSabrLiveTargetDuration, isSabrLiveBroadcastUrl } from '../../helpers/player/sabrProtocol'
import { isAttestedPoToken } from '../../../main/attestedPoToken'
import { getAutoQualityFallback, playbackEngineSupportsAutoQuality } from '../../helpers/player/autoQuality'
import { useI18n } from 'vue-i18n'
import { useIncognitoTab, useTabAvatar, useTabContext, useTabTitle, watchNavigationKey } from '../../tabs/TabContext'
import { SCROLL_MINI_MIN_INLINE_LAYOUT_HEIGHT } from '../../helpers/scrollMiniPlayer'
import { tabMediaCoordinator } from '../../tabs/TabMediaCoordinator'
import { isPlayerRoutePath } from '../../tabs/playerDockDestination'
import { keepTabLoaded } from '../../tabs/TabResidency'
import { useTabToast } from '../../composables/useTabToast'
import { useRelativeTimeClock } from '../../composables/useRelativeTimeClock'
import { areCommentsAvailable } from './watchComments'
import { formatDateTime } from '../../helpers/dateFormat'
import { getVideoPopularity } from '../../helpers/player/videoPopularity'
import { createWatchTimeTracker } from '../../helpers/watchTimeTracker'
import { createUnavailableVideoThumbnail } from '../../helpers/unavailableVideoThumbnail'
import { getLoadedIconData } from '../../icons/registerMappedIcons'
import { resolveIconifyId } from '../../icons/resolveIconifyId'
import { holdForPlaybackStartup, waitForBackgroundPlaybackTurn } from '../../helpers/playbackStartup'
import { withTimeoutFallback } from '../../../sharedUtils.js'

/**
 * @typedef {{
 *   scheme: string,
 *   url: string,
 *   poToken: string,
 *   mintPoToken: (() => Promise<string | undefined>) | null,
 *   ustreamerConfig: string,
 *   clientInfo: {
 *     clientName: number,
 *     clientVersion: string,
 *     osName: string,
 *     osVersion: string
 *   }
 * }} SabrData
 */

const MAX_TIMEOUT_DELAY = 2_147_483_647
// A SABR session can go stale more than once during a long video, so the
// refetch budget is per incident rather than per video: it refills once the
// refreshed stream has played this many seconds, and only bounds reload loops
// where the refreshed stream fails again before it ever settles.
const MAX_SABR_ERROR_RECOVERIES = 3
const SABR_ERROR_RECOVERY_SETTLE_SECONDS = 30
// timeupdate fires about four times a second, so a natural tick stays well
// under a second even at the fastest playback rate, while the smallest seek
// shortcut jumps 5s. Anything above this is a seek and must not count as played
// content, otherwise seeking around a broken stream would keep handing it fresh
// recovery attempts.
const SABR_ERROR_RECOVERY_MAX_TICK_SECONDS = 2
// Natural playback after which a recovered stream counts as healthy again.
const STREAM_RECOVERY_NOTICE_SETTLE_SECONDS = 10
// The refill above deliberately has no time limit, so a video that breaks every
// time it has played just past the settle threshold could otherwise reload for
// ever. This is the hard stop for a whole video: once it is spent the format
// fallback runs and the video settles on something that plays.
const MAX_SABR_ERROR_RECOVERIES_PER_VIDEO = 8
// Comments and recommendations wait for the player's first media, or this long
const SECONDARY_CONTENT_MAX_DELAY_MS = 2500
// The streams of the video that autoplays next load this long before the current one ends
const NEXT_VIDEO_STREAMS_PRELOAD_SECONDS = 30
const ANDROID_HTTP_ERROR_RETRY_DELAY_MS = 750
// Network recovery retries unreachable YouTube metadata indefinitely while the
// internet check succeeds, so a completed download stops waiting for it.
const DOWNLOADED_PLAYBACK_METADATA_TIMEOUT_MS = 3000
// Loading the language detector takes about 0.2 seconds, so this only stops a stalled one from delaying playback
const LANGUAGE_DETECTION_TIMEOUT_MS = 1000
let nextSabrSchemeId = 0

export default defineComponent({
  name: 'Watch',
  components: {
    FtFixedBackground,
    WatchTvUpNext,
    FtRetryImage,
    FtPhonePanel,
    PhoneCommentsButton,
    PhoneDescriptionButton,
    'ft-shaka-video-player': FtShakaVideoPlayer,
    WatchCast,
    WatchVideoDownloadPrompt,
    'watch-video-info': WatchVideoInfo,
    'watch-video-description': WatchVideoDescription,
    WatchVideoInfoPanels,
    WatchVideoSummary,
    'watch-video-transcript': WatchVideoTranscript,
    WatchVideoChaptersPanel,
    WatchSidebarPanel,
    WatchVideoInfoSkeleton,
    'watch-video-sponsor-block': WatchVideoSponsorBlock,
    CommentSection,
    'watch-video-live-chat': WatchVideoLiveChat,
    'watch-video-playlist': WatchVideoPlaylist,
    'watch-video-queue': WatchVideoQueue,
    PhoneQueueButton,
    'watch-video-recommendations': WatchVideoRecommendations,
    'ft-age-restricted': FtAgeRestricted,
    FtSubscribeButton,
    FtVerifiedBadge,
    FtShareButton,
    FtIconButton,
    FtAddToPlaylistDropdown,
    FtPaidPromotionBadge,
    FtButton,
    'ft-loader': FtLoader,
  },
  provide() {
    return {
      phonePanelPlayer: () => this.$refs.player?.$refs.container,
      phonePanelInlinePlayer: () => this.$refs.player?.scrollMiniPlayerActive
        ? this.$refs.player.$refs.scrollMiniPlaceholder
        : this.$refs.player?.$refs.container
    }
  },
  setup: function () {
    const { t, locale } = useI18n()
    const tabRoute = useRoute()
    const tabRouter = useRouter()
    const isOwnRoute = useOwnRoute(tabRoute)
    const { tabId, isTabPresented, lifecycle: tabLifecycle } = useTabContext()
    const isIncognitoTab = useIncognitoTab()
    const watchNavigation = inject(watchNavigationKey, null)
    const setTabTitle = useTabTitle()
    const setTabAvatar = useTabAvatar()
    const showTabToast = useTabToast()
    const relativeTimeNow = useRelativeTimeClock()
    const liveChat = shallowRef(null)
    // Opening a video marks it as seen in the New feed however it was opened
    watch([() => tabRoute.params.id, () => store.getters.getSubscriptionCacheReady], ([videoId, cacheReady]) => {
      if (cacheReady && !isIncognitoTab.value && isOwnRoute()) {
        store.dispatch('markSubscriptionVideoAsSeen', videoId)
      }
    }, { immediate: true })

    return {
      t,
      isElectron: process.env.IS_ELECTRON,
      isCapacitor: process.env.IS_CAPACITOR,
      supportsChromecast: supportsCasting,
      phoneLayout: usePhoneLayout(),
      portraitLayout: usePhoneLayout('(orientation: portrait)'),
      currentLocale: locale,
      tabId,
      isIncognitoTab,
      isTabPresented,
      tabLifecycle,
      watchNavigation,
      tabRoute,
      tabRouter,
      isOwnRoute,
      setTabTitle,
      setTabAvatar,
      showTabToast,
      relativeTimeNow,
      liveChat
    }
  },
  data: function () {
    return {
      mobilePanel: null,
      startNextVideoInFullscreen: false,
      startNextVideoInFullwindow: false,
      startNextVideoInPip: false,
      miniPlayerStartHeight: 0,
      nextVideoAutoPictureInPictureState: null,
      /** @type {import('../../components/FtShakaVideoPlayer/opentubex/dockedPanels').DockedPanel[]} */
      startNextVideoWithDockedPanels: [],
      isLoading: true,
      // The video whose history record is still being read, see `loadHistoryEntry`
      historyEntryPendingId: null,
      /** The playlist to save with the video's history entry once a record write succeeds */
      pendingLastViewedPlaylist: null,
      // Whether the current video started loading while nobody could see it
      loadingInBackground: false,
      waitingForBackgroundPlaybackTurn: false,
      firstLoad: true,
      // Whether this tab has been presented while showing the current video. A
      // watch tab loading a video in the background briefly attempts to autoplay
      // and is force-paused, which would otherwise persist a ~1 second resume
      // point for a video the user never actually watched. We only save watch
      // progress once the tab is presented, and re-evaluate this per video
      // because the instance is reused across same-tab navigation.
      hasBeenPresented: false,
      useTheatreMode: false,
      theatreModeToggledManually: false,
      // Same-tab navigation keeps the current layout while its skeleton loads.
      // A newly mounted watch tab falls back to the configured default instead.
      loadingTheatreMode: null,
      applyDefaultTheatreModeAfterLoad: false,
      theatreLayoutAvailable: isTheatreLayoutAvailable(this.$store),
      videoPlayerLoaded: false,
      /** @type {boolean|null} */
      isFamilyFriendly: null,
      // The video plays while its /next data is still loading
      watchNextPending: false,
      // Rendering comments and recommendations keeps the renderer busy for
      // about a second, which the player's first media would wait for
      secondaryContentReady: false,
      secondaryContentTimer: null,
      commentsDisabled: false,
      commentsLoaded: false,
      commentsLoading: false,
      commentPreviews: [],
      liveChatLoaded: false,
      transcriptLoaded: false,
      isLive: false,
      /** @type {boolean | null} */
      isLiveDvrEnabled: null,
      isPremiere: false,
      liveChatIsReplay: false,
      liveChatOpen: true,
      isLiveContent: false,
      isUpcoming: false,
      isPostLiveDvr: false,
      /** @type {{ videoId: string, context: import('googlevideo/protos').ReloadPlaybackContext } | null} */
      pendingSabrReloadContext: null,
      isUnlisted: false,
      isShort: false,
      useCustomShortsPlayerForCurrentVideo: false,
      videoAspectRatio: null,
      shortsLinkedVideo: null,
      /** @type {ReturnType<typeof createShortsFeedNavigation> | null} */
      shortsNavigation: null,
      shortsViewportHeight: getViewportHeight(),
      shortsPlaybackCompleted: false,
      shortsCompletionBlockedBySeek: false,
      shortsPlaybackAfterSeekSeconds: 0,
      shortsPlaybackCache: markRaw(new ShortsPlaybackCache()),
      shortsPreloadGeneration: 0,
      // Bumped per Short when its player is torn down, so the player cache
      // never reactivates it while the other buffered Shorts stay cached.
      shortsPlayerReloads: {},
      videoLoadGeneration: 0,
      playerLoadGeneration: 0,
      preparingVideoLoadGeneration: null,
      hasAiGeneratedContent: false,
      contentDisclosures: null,
      /** @type {import('../../helpers/api/local').LocalInfoPanel[] | null} */
      infoPanels: null,
      hasPaidPromotion: false,
      paidPromotionDurationMs: 10000,
      upcomingTimestamp: null,
      upcomingTimeLeft: null,
      supportsLiveReminders,
      liveReminderActive: false,
      liveReminderLoading: false,
      liveReminderNow: Date.now(),
      liveReminderStartTimer: null,
      downloadedPlaybackFallbackTimer: null,
      removeLiveReminderUpdatedListener: null,
      removeVideoMetadataCacheClearedListener: null,
      removeIpBlockRecoveryScriptFinishedListener: null,
      /** @type {'dash' | 'audio' | 'legacy'} */
      activeFormat: 'legacy',
      /** @type {'dash' | 'legacy' | null} */
      localFilePlayback: false,
      downloadedPlaybackWithoutMetadata: false,
      downloadedMetadataLoading: false,
      isOffline: getConnectionState() === 'offline',
      waitingOrigins: getWaitingOrigins(),
      retryingConnection: false,
      thumbnail: '',
      videoId: '',
      videoTitle: '',
      hasResolvedVideoTitle: false,
      videoDescription: '',
      videoSummary: [],
      videoDescriptionHtml: '',
      videoMetadataHistory: null,
      /**
       * The creator's title and description, and YouTube's translation of them,
       * when the local API resolved them. The metadata history keeps the originals
       * whichever of them the page shows. The description is plain text, the HTML
       * ones are how the page renders the original and the translation.
       * @type {{ title: string, description: string, descriptionHtml: string, localizedTitle: string, localizedDescriptionHtml: string } | null}
       */
      videoMetadataTexts: null,
      videoCategory: '',
      videoTags: [],
      /** @type {import('../../helpers/video-games').LocalVideoGame[]} */
      videoGames: [],
      /** @type {import('../../helpers/video-description-sections').VideoDescriptionSection[]} */
      videoDescriptionSections: [],
      /** @type {import('../../helpers/video-music').VideoMusicTrack[]} */
      videoMusicTracks: [],
      license: '',
      videoViewCount: null,
      videoLikeCount: null,
      videoDislikeCount: null,
      videoLengthSeconds: 0,
      videoChapters: [],
      videoPopularity: [],
      videoCurrentChapterIndex: 0,
      /** @type {'chapters' | 'autoChapters' | 'keyMoments'} */
      videoChaptersKind: 'chapters',
      channelName: '',
      channelVerified: false,
      channelVerifiedArtist: false,
      channelThumbnail: '',
      channelId: '',
      channelCollaborators: [],
      channelSubscriptionCountText: '',
      videoPublished: 0,
      premiereDate: undefined,
      videoStoryboardSrc: '',
      videoAnnotations: [],
      /** @type {string|null} */
      manifestSrc: null,
      /** @type {(MANIFEST_TYPE_DASH|MANIFEST_TYPE_HLS|MANIFEST_TYPE_SABR)} */
      manifestMimeType: MANIFEST_TYPE_DASH,
      /** @type {SabrData | null} */
      sabrData: null,
      /**
       * Which engine provided the streams that are currently loaded.
       * @type {'built-in' | 'yt-dlp'}
       */
      activePlaybackEngine: 'built-in',
      /** @type {string | null} the yt-dlp version that extracted the current streams */
      activePlaybackEngineVersion: null,
      /**
       * The online streams stay cached while a downloaded file is selected so
       * changing playback sources does not have to reload the watch page.
       * @type {{
       *   manifestSrc: string | null,
       *   manifestMimeType: MANIFEST_TYPE_DASH | MANIFEST_TYPE_HLS | MANIFEST_TYPE_SABR,
       *   sabrData: SabrData | null,
       *   legacyFormats: object[],
       *   streamingDataExpiryDate: Date | null,
       *   activeFormat: 'dash' | 'audio' | 'legacy',
       *   activePlaybackEngine: 'built-in' | 'yt-dlp',
       *   activePlaybackEngineVersion: string | null,
       *   hasBeenLoaded: boolean
       * } | null}
       */
      onlinePlaybackSource: null,
      playbackSourceKey: 0,
      localPlaybackDownloadId: null,
      localPlaybackFilePath: null,
      // Whether the user switched this video to its online stream.
      onlinePlaybackChosen: false,
      sabrPlaybackLoaded: false,
      /** @type {{
       *   manifestSrc: string | null,
       *   manifestMimeType: MANIFEST_TYPE_DASH | MANIFEST_TYPE_HLS | MANIFEST_TYPE_SABR,
       *   sabrData: SabrData | null,
       *   legacyFormats: object[],
       *   streamingDataExpiryDate: Date | null
       * } | null}
       */
      builtInPlaybackSource: null,
      playbackEngineFallbackAttemptedForCurrentVideo: false,
      /** @type {'built-in' | 'yt-dlp' | null} */
      playbackEngineFallbackTarget: null,
      playbackEngineSwitchGeneration: 0,
      // yt-dlp is a separate process that takes a while to extract the streams. The
      // metadata is already there at that point, so the rest of the page is shown
      // immediately and only the player waits behind a thumbnail placeholder.
      ytDlpStreamsPending: false,
      vrStreamsPending: false,
      legacyFormats: [],
      chromecastActive: false,
      dlnaCastActive: false,
      chromecastStatus: null,
      captions: [],
      captionTranslations: [],
      currentTime: 0,
      liveChatSeekRequest: null,
      showTranscript: false,
      showSidebarChapters: false,
      showSidebarSponsorBlock: false,
      sponsorBlockInfoLoading: false,
      sponsorBlockInfoPendingUuid: null,
      sponsorBlockInfoSegments: [],
      sponsorBlockInfoSubmissionEnabled: false,
      sponsorBlockContributionStats: null,
      sponsorBlockContributionStatsError: false,
      sponsorBlockContributionStatsLoaded: false,
      sponsorBlockContributionStatsLoading: false,
      videoChapterThumbnails: [],
      /** @type {number | null} */
      videoLoopedChapterIndex: null,
      fullscreenMetadataOpen: false,
      shortsMetadataOpen: false,
      shortsCommentsOpen: false,
      /** @type {HTMLElement|null} */
      fullscreenMetadataTarget: null,
      fullscreenTranscriptOpen: false,
      /** @type {HTMLElement|null} */
      fullscreenTranscriptTarget: null,
      fullscreenSponsorBlockOpen: false,
      /** @type {HTMLElement|null} */
      fullscreenSponsorBlockTarget: null,
      fullscreenCommentsOpen: false,
      /** @type {HTMLElement|null} */
      fullscreenCommentsTarget: null,
      fullscreenLiveChatOpen: false,
      /** @type {HTMLElement|null} */
      fullscreenLiveChatTarget: null,
      showDownloadPrompt: false,
      fullscreenQueueOpen: false,
      /** @type {HTMLElement|null} */
      fullscreenQueueTarget: null,
      queueScrollPositions: { sidebar: 0, fullscreen: 0 },
      fullscreenRecommendationsOpen: false,
      /** @type {HTMLElement|null} */
      fullscreenRecommendationsTarget: null,
      recommendationsScrollTop: 0,
      fullscreenPlaylistOpen: false,
      /** @type {HTMLElement|null} */
      fullscreenPlaylistTarget: null,
      playlistScrollPositions: {
        sidebar: null,
        fullscreen: null,
      },
      /** @type {'EQUIRECTANGULAR' | 'EQUIRECTANGULAR_THREED_TOP_BOTTOM' | 'MESH'| null} */
      vrProjection: null,
      /** @type {number | null} */
      loudnessDb: null,
      /** @type {Record<string, number>} */
      audioFormatLoudnessDb: {},
      autoplayNextRecommendedVideo: false,
      autoplayNextPlaylistVideo: false,
      recommendedVideos: [],
      upcomingPlaylistVideos: [],
      watchingPlaylist: false,
      playlistSkipAvailability: { canPlayNext: true, canPlayPrevious: true },
      playlistId: '',
      playlistType: '',
      playlistSortOrder: '',
      playlistItemId: null,
      /** @type {number|null} the position of the entry in a YouTube playlist, which can repeat a video */
      playlistItemIndex: null,
      /** @type {number|null} */
      timestamp: null,
      // This should never be saved into history
      /** @type {number|null} */
      oneTimeTimestamp: null,
      playNextTimeout: null,
      queuedPlaybackVideoId: null,
      // The video whose queued copy was last looked for when it started playing
      queueCheckedVideoId: null,
      openedFromQueue: false,
      /**
       * The playlist video to continue with once the watch queue, which interrupted
       * the playlist, has played its videos
       * @type {{ route: object, queuedPath: string } | null}
       */
      playlistAfterQueue: null,
      autoplayCountdown: null,
      waitingForPlaylistContinuation: false,
      blockVideoAutoplay: false,
      autoplayInterruptionTimeout: null,
      playabilityStatus: '',
      totalAdTimeSeconds: 0,
      adEndTimeUnixMs: 0,

      onMountedRun: false,

      // error handling/messages
      /** @type {string|null} */
      errorMessage: null,
      /** @type {string[]|null} */
      customErrorIcon: null,
      /** @type {'age' | 'members' | null} */
      restrictedPlaybackError: null,
      /**
       * Whether the video has a members-only badge, or null until the metadata
       * that would show it has loaded
       * @type {boolean | null}
       */
      isMembersOnlyVideo: null,
      /** @type {'private' | 'drm' | 'paid' | null} */
      nonRetryablePlaybackError: null,
      /**
       * Why only the trailer plays, when YouTube sends it in place of a paid video
       * @type {string | null}
       */
      paidTrailerMessage: null,
      skipUnavailablePlaylistVideo: false,
      videoGenreIsMusic: false,
      /** @type {(typeof MUSIC_MEDIA_TYPE)[keyof typeof MUSIC_MEDIA_TYPE]} */
      musicMediaType: MUSIC_MEDIA_TYPE.UNKNOWN,
      /** @type {Date|null} */
      streamingDataExpiryDate: null,
      /** @type {(() => Promise<import('youtubei.js').YT.VideoInfo | null>) | null} */
      refreshVisionOsStreams: null,
      visionOsStreamsRefreshPending: false,
      visionOsRefusalRefreshAttemptedForCurrentVideo: false,
      // A player reloaded after a stream error must play for a while before it may reload again
      streamErrorReloadPending: false,
      streamErrorReloadPlayedSeconds: 0,
      streamErrorReloadsForCurrentVideo: 0,
      /** @type {(() => Promise<import('youtubei.js').Misc.Format[]>) | null} */
      loadWebLegacyFormats: null,
      formatSelectionGeneration: 0,
      currentPlaybackRate: null,
      currentVideoQuality: null,
      /** @type {boolean|null} */
      currentSubtitlesState: null,
      /** @type {number|null} */
      currentVolume: null,

      // Local, non-persistent toggle for temporarily disabling SponsorBlock auto-skipping
      sponsorBlockAutoSkipTemporarilyDisabled: false,

      // When true, the new player after a SABR reload should start playback (was playing before reload)
      resumePlaybackAfterSabrReload: false,
      // When true, the new player after a SABR reload must ignore the normal autoplay setting.
      suppressAutoplayAfterSabrReload: false,
      playerTeardownInProgress: false,
      sabrReloadState: null,
      preserveTitleOnNextReload: false,
      ipBlockDetectedInCurrentChain: false,
      ipBlockRecoveryAttemptedForCurrentVideo: false,
      /** @type {string|null} the video the user asked to play with the YouTube account */
      youTubeAccountPlaybackVideoId: null,
      androidHttpErrorRecoveryAttemptedForCurrentVideo: false,
      streamErrorReloadAttemptedForCurrentVideo: false,
      // Several recovery paths can apply the same yt-dlp source to one video
      rateLimitFallbackNoticeShownForCurrentVideo: false,
      /** @type {string|null} the googlevideo origin the failed stream waits for */
      playbackNetworkWaitOrigin: null,
      // The stream was retried in place after its server became reachable,
      // but hasn't played long enough since to prove the retry worked.
      playbackNetworkRetryPending: false,
      playbackNetworkRetryPlayedSeconds: 0,
      /**
       * Persistent explanation of the last automatic stream-failure recovery.
       * @type {string|null}
       */
      streamRecoveryNotice: null,
      // Recovery pauses only interrupted playback, not a failed initial load.
      streamRecoveryPausesPlayback: false,
      streamRecoveryPlayedSeconds: 0,
      playbackProgressedForCurrentVideo: false,
      // The first time update after a seek is a jump, not natural playback.
      skipNextPlaybackTick: false,
      sabrErrorRecoveryAttempts: 0,
      sabrErrorRecoveriesForCurrentVideo: 0,
      /** @type {number|null} */
      sabrErrorRecoveryLastSeconds: null,
      sabrErrorRecoveryPlayedSeconds: 0,
      // YouTube withheld media pending attestation from a SABR session of this video
      sabrMediaWithheldForCurrentVideo: false,
      recommendationPlaybackSample: null,
      // Holds the phone comment preview still, since redrawing it costs power
      // on top of the video frames.
      videoPlaying: false,
      /** @type {'dash'|'legacy'|null} the format to restore once the app is visible again, while audio plays in its place */
      formatBeforeBackground: null,
      // The video and channel last added to the YouTube account's watch history.
      youTubeHistoryKey: null,
      recommendationWatchSession: null,
      recommendationLoadRetryAt: 0,
      historyLastTouchedAt: 0,
      watchProgressAutoSavedAt: 0,
      // Natural playback of the loaded video, until it joins the history
      historyPlaybackSeconds: 0,
      // The viewer played the video for a few seconds or chose a position
      historyEngaged: false,
      /** @type {number | null} where the viewer seeked to, until the video joins the history */
      historyChosenSeconds: null,
      playbackHistoryStarted: false,
      /** @type {Promise<unknown> | null} the latest history write of the current video */
      latestHistoryWrite: null,
      // A direct load that ended without /next has only the unlocalized /player metadata
      videoMetadataIncomplete: false,
      /** @type {Set<string>} videos whose watched mark is still being written */
      watchedMarkPendingVideoIds: new Set(),
      /** @type {{ playlistId: string, videoId: string, playlistItemId: string | null } | null} the playlist entry removed once watched */
      watchedPlaylistVideoRemoval: null,
    }
  },
  computed: {
    /** The video the user opened in a visible tab, or chose to play in the background */
    presentedVideoId() {
      return this.hasBeenPresented && this.videoId !== '' ? this.videoId : null
    },
    castingActive() {
      return this.chromecastActive || this.dlnaCastActive
    },
    phonePanelsEnabled() {
      return this.phoneLayout && !this.customShortsPlayerActive && !this.fullscreenMetadataOpen &&
        !this.fullscreenCommentsOpen && !this.fullscreenTranscriptOpen && !this.fullscreenLiveChatOpen
    },
    shortsPhonePanelsEnabled() {
      return this.phoneLayout && this.portraitLayout && this.customShortsPlayerActive
    },
    phoneLinkedCommentId() {
      // Loading a video closes the panels.
      return (this.phonePanelsEnabled || this.shortsPhonePanelsEnabled) && !this.isLoading
        ? this.tabRoute.query.commentId ?? null
        : null
    },
    isMusicVideo: function () {
      // Lists pass on YouTube's music badge, which also covers music videos outside the Music category
      return this.videoGenreIsMusic || this.tabRoute.query.musicVideo === 'true'
    },
    musicPlayerArtist: function () {
      return this.musicMediaType === MUSIC_MEDIA_TYPE.AUDIO_TRACK
        ? getMusicTrackArtist(this.channelName)
        : this.channelName
    },
    dateFormatPreference: function () {
      return this.$store.getters.getDateFormat
    },
    timeFormatPreference: function () {
      return this.$store.getters.getTimeFormat
    },
    // Includes playable files of failed Android downloads, which the format prompt leaves out.
    isDownloaded: function () {
      return this.$store.getters.getLocalPlaybackDownloadIds.has(this.videoId)
    },
    /**
     * The download this video plays from: the route's, when it has the video,
     * or else this device's own download of it. Synced tabs, links and other
     * devices' videos open without a download, or with another device's ID.
     * @returns {{ id: number, filePath: string | null } | null}
     */
    preferredDownload: function () {
      const routeId = Number(this.tabRoute.query.downloadId)
      const filePath = this.tabRoute.query.downloadFilePath
      if (Number.isInteger(routeId) &&
        this.$store.getters.getYtDlpDownloads[routeId]?.files?.some(file => file.videoId === this.videoId &&
          (typeof filePath === 'string' || file.available !== false))) {
        return { id: routeId, filePath: typeof filePath === 'string' ? filePath : null }
      }
      // iOS plays downloads natively from the card click instead of on the watch page.
      if (this.onlinePlaybackChosen || process.env.IS_IOS || !this.$store.getters.getEnableDownloads) return null
      const id = this.$store.getters.getLocalPlaybackDownloadIds.get(this.videoId)
      return id === undefined ? null : { id, filePath: null }
    },
    localPlaybackDownloads: function (_vm, previous) {
      const downloads = Object.values(this.$store.getters.getYtDlpDownloads)
        .filter(download => download.status === 'completed' && ['video', 'audio'].includes(download.mode))
        .filter(download => download.files?.some(file => (
          file.videoId === this.videoId && file.available !== false
        )))
        .toSorted((a, b) => b.id - a.id)
      const activeDownloadId = this.localFilePlayback ? this.localPlaybackDownloadId : null

      const result = ['video', 'audio'].flatMap(mode => {
        const download = downloads.find(download => (
          download.id === activeDownloadId && download.mode === mode
        )) ?? downloads.find(download => download.mode === mode)
        return download === undefined
          ? []
          : [{ id: download.id, mode, active: download.id === activeDownloadId }]
      })
      // Progress updates of any download re-run this several times per
      // second. Keep the previous array while its content stays the same, so
      // that they neither render the page nor pass a new prop to the video info.
      const unchanged = previous?.length === result.length && previous.every((download, index) => (
        download.id === result[index].id && download.mode === result[index].mode &&
        download.active === result[index].active
      ))
      return unchanged ? previous : result
    },
    offlineDownloadSuggestions: function () {
      const seen = new Set([this.videoId])
      return Object.values(this.$store.getters.getYtDlpDownloads)
        .filter(download => download.status === 'completed' && ['video', 'audio'].includes(download.mode))
        .toSorted((a, b) => b.id - a.id)
        .flatMap(download => (download.files ?? []).filter(isPlayableDownloadFile).map(file => ({
          videoId: file.videoId,
          title: file.title || (download.videoId === file.videoId ? download.title : '') || file.videoId,
          author: file.author || download.author || '',
          authorId: file.authorId || download.authorId || '',
          thumbnail: download.videoId === file.videoId || (download.retryPayload?.externalUrl && download.files.length === 1)
            ? download.thumbnail
            : '',
          route: downloadWatchRoute(download, file.videoId, file.path)
        })))
        .filter(video => {
          if (!video.videoId || seen.has(video.videoId)) return false
          seen.add(video.videoId)
          return !isVideoHiddenByPreferences(video, {
            hiddenChannelNames: this.$store.getters.getChannelsHiddenNamesToRemove,
            hiddenVideoIds: this.$store.getters.getVideosHiddenIdsToRemove,
            forbiddenTitles: this.$store.getters.getForbiddenTitlesToRemove,
            hideChannelsBasedOnText: false
          })
        })
    },
    shownRecommendedVideos() {
      const videos = withoutWatchedDiscoveryVideos(this.recommendedVideos, this.$store.getters)
      if (!this.$store.getters.getHideSubscribedInUpNext) return videos
      const subscribed = getSubscribedChannelMatcher(this.$store.getters)
      return videos.filter(video => !isFromSubscribedChannel(video, subscribed))
    },
    displayedRecommendations() {
      return this.isOffline ? this.offlineDownloadSuggestions : this.shownRecommendedVideos
    },
    // The TV row has no blurred cards, so it leaves out what autoplay skips.
    tvUpNextRecommendations() {
      if (this.hideRecommendedVideos) return []
      return this.displayedRecommendations.filter(video => !this.isHiddenVideo(video))
    },
    hasScheduledPremiereStarted: function () {
      return this.premiereDate instanceof Date &&
        this.premiereDate.getTime() <= this.liveReminderNow
    },
    displayedUpcomingTimeLeft: function () {
      if (!(this.premiereDate instanceof Date)) return this.upcomingTimeLeft

      let timeLeft = (this.premiereDate.getTime() - this.relativeTimeNow) / 60000
      let timeUnit = 'minute'

      if (timeLeft > 120) {
        timeLeft /= 60
        timeUnit = 'hour'
      }

      if (timeUnit === 'hour' && timeLeft > 24) {
        timeLeft /= 24
        timeUnit = 'day'
      }

      timeLeft = Math.floor(timeLeft)
      if (timeLeft < 1) {
        return this.t('Video.Published.In less than a minute').toLowerCase()
      }

      return new Intl.RelativeTimeFormat(this.currentLocale).format(timeLeft, timeUnit)
    },
    canToggleLiveReminder: function () {
      return this.supportsLiveReminders &&
        this.$store.getters.getNotificationMode !== 'off' &&
        this.premiereDate instanceof Date &&
        this.premiereDate.getTime() > this.liveReminderNow
    },
    sponsorBlockFullVideoCategory: function () {
      return selectSponsorBlockFullVideoLabel(this.sponsorBlockInfoSegments)?.category ?? null
    },
    // Descriptions are omitted from saved playlist entries.
    addToPlaylistVideoData: function () {
      return {
        videoId: this.videoId,
        title: this.videoTitle,
        author: this.channelName,
        authorId: this.channelId,
        lengthSeconds: this.videoLengthSeconds,
        published: this.videoPublished,
        ...(this.videoViewCount != null ? { viewCount: this.videoViewCount } : {}),
        premiereDate: this.premiereDate
      }
    },
    historyEntry: function () {
      return this.$store.getters.getHistoryCacheById[this.videoId]
    },
    historyEntryExists: function () {
      return typeof this.historyEntry !== 'undefined'
    },
    quickBookmarkPlaylist: function () {
      return this.$store.getters.getQuickBookmarkPlaylist
    },
    quickBookmarkIcon: function () {
      return this.$store.getters.getQuickBookmarkIcon
    },
    isQuickBookmarkEnabled: function () {
      return this.showPlaylists && this.quickBookmarkPlaylist != null
    },
    isCurrentVideoQuickBookmarked: function () {
      return this.$store.getters.getQuickBookmarkVideoIds.has(this.videoId)
    },
    quickBookmarkIconText: function () {
      if (!this.isQuickBookmarkEnabled) { return '' }

      const translationProperties = {
        playlistName: this.quickBookmarkPlaylist.playlistName
      }
      return this.isCurrentVideoQuickBookmarked
        ? this.$t('User Playlists.Remove from Favorites', translationProperties)
        : this.$t('User Playlists.Add to Favorites', translationProperties)
    },
    rememberHistory: function () {
      return this.$store.getters.getRememberHistory && !this.isIncognitoTab
    },
    /**
     * The loaded video's channels and whether it is members-only, once the
     * feeds it would appear in are loaded
     */
    subscriptionSeenVideo: function () {
      // A members-only upload that becomes public is new again, so the mark
      // waits until the metadata tells whether the video is members-only.
      const isMembersOnly = this.restrictedPlaybackError === 'members' || this.isMembersOnlyVideo
      if (this.isLoading || isMembersOnly === null || this.channelId === '' || this.isIncognitoTab ||
        !this.$store.getters.getSubscriptionCacheReady) return null
      return {
        videoId: this.videoId,
        channelIds: [this.channelId, ...this.channelCollaborators.map(collaborator => collaborator.id)],
        isMembersOnly
      }
    },
    historyRetentionEnabled: function () {
      const days = Number(this.$store.getters.getHistoryRetentionDays)
      return Number.isInteger(days) && days > 0
    },
    enableVideoMetadataCache: function () {
      return process.env.IS_ELECTRON && this.$store.getters.getEnableVideoMetadataCache && !this.isIncognitoTab
    },
    wellbeingPauseRequest: function () {
      return this.$store.getters.getWellbeingPauseRequest
    },
    watchStatsResetAt: function () {
      return this.$store.getters.getWatchStatsResetAt
    },
    watchedProgressSavingEnabled: function () {
      return this.$store.getters.getWatchedProgressSavingMode !== 'never'
    },
    watchedPercentageThreshold: function () {
      return this.$store.getters.getWatchedPercentageThreshold
    },
    autosaveWatchedProgress: function () {
      return this.$store.getters.getWatchedProgressSavingMode === 'auto'
    },
    saveVideoHistoryWithLastViewedPlaylist: function () {
      return this.$store.getters.getSaveVideoHistoryWithLastViewedPlaylist
    },
    backendPreference: function () {
      return this.$store.getters.getBackendPreference
    },
    backendFallback: function () {
      return this.$store.getters.getBackendFallback
    },
    videoIpBlockScriptPath: function () {
      return this.$store.getters.getVideoIpBlockScriptPath
    },
    currentInvidiousInstanceUrl: function () {
      return this.$store.getters.getCurrentInvidiousInstanceUrl
    },
    apiServerUrl: function () {
      return this.$store.getters.getApiServerUrl
    },
    /** The player keeps a failed stream until its server answers again. */
    waitingForPlaybackConnection: function () {
      return this.playbackNetworkWaitOrigin !== null && this.waitingOrigins.includes(this.playbackNetworkWaitOrigin)
    },
    /** The page is loading, but its YouTube or API server requests wait to retry. */
    waitingForConnection: function () {
      if (!this.isLoading || this.isOffline) return false
      let apiOrigin = null
      try {
        apiOrigin = new URL(this.apiServerUrl).origin
      } catch {}
      return this.waitingOrigins.some(origin => origin === apiOrigin ||
        /^https:\/\/([^/]+\.)?(youtube\.com|googleapis\.com)$/.test(origin))
    },
    proxyVideos: function () {
      return this.$store.getters.getProxyVideos
    },
    ytDlpPlaybackCacheKey: function () {
      return buildYtDlpPlaybackCacheKey(this.$store.getters)
    },
    hasConfiguredRestrictedPlaybackAuthentication: function () {
      return hasConfiguredRestrictedPlaybackAuthentication(this.$store.getters)
    },
    alwaysUseYtDlpPlaybackCookies: function () {
      return usesYtDlpCookiesFor(this.$store.getters.getYtDlpCookieUses, 'playback') &&
        this.hasConfiguredRestrictedPlaybackAuthentication
    },
    canTryRestrictedPlaybackWithCookies: function () {
      return this.restrictedPlaybackError !== null &&
        this.hasConfiguredRestrictedPlaybackAuthentication &&
        !this.ytDlpStreamsPending
    },
    defaultAutoplayInterruptionIntervalHours: function () {
      return this.$store.getters.getDefaultAutoplayInterruptionIntervalHours
    },
    defaultInterval: function () {
      return this.$store.getters.getDefaultInterval
    },
    tvLayout: function () {
      return this.$store.getters.getTvLayout
    },
    tvUpNextAvailable: function () {
      return this.$store.getters.getWatchQueueLength > 0 ||
        (this.watchingPlaylist && this.upcomingPlaylistVideos.length > 0) ||
        (!this.hideRecommendedVideos && this.displayedRecommendations.length > 0)
    },
    defaultViewingMode: function () {
      // The TV layout plays every video over the whole screen.
      if (this.tvLayout) return 'fullwindow_always_on'
      const mode = this.$store.getters.getDefaultViewingMode
      // Android offers its rotation fullscreen, which needs no user gesture.
      const capacitorModes = process.env.IS_IOS ? ['theatre'] : ['theatre', 'fullscreen', 'fullscreen_always_on']
      return process.env.IS_CAPACITOR && !capacitorModes.includes(mode)
        ? 'default'
        : mode
    },
    autoOpenChapters: function () {
      return !process.env.IS_CAPACITOR && this.$store.getters.getAutoOpenChapters
    },
    preferredCaptionLocale: function () {
      return this.$store.getters.getPreferredCaptionLocale || this.currentLocale
    },
    preferredTranscriptCaptionIndex: function () {
      const caption = getPreferredCaption(
        this.captions,
        this.preferredCaptionLocale,
        this.$store.getters.getEnableCaptionTranslations
      )

      return caption ? this.captions.indexOf(caption) : 0
    },
    transcriptAvailable: function () {
      return this.captions.length > 0 && (!this.isOffline || this.transcriptLoaded)
    },
    ambientModeActive: function () {
      return this.$store.getters.getAmbientMode &&
        this.activeFormat !== 'audio' &&
        this.vrProjection !== 'EQUIRECTANGULAR' &&
        this.vrProjection !== 'VR180'
    },
    customShortsPlayerActive: function () {
      return this.useCustomShortsPlayerForCurrentVideo &&
        this.isShort &&
        this.activeFormat !== 'audio'
    },
    isStandaloneShort: function () {
      return this.isShort && !this.watchingPlaylist
    },
    shortsPlayerWidth: function () {
      // Page chrome above and below the player. A horizontal tab bar adds its
      // tabs (32px at the top, 34px at the bottom) and the scrollbar track it
      // always keeps room for.
      let chromeHeight = 156
      if (this.isElectron) {
        const position = this.$store.getters.getTabBarPosition
        // Matches --scrollbar-track-width
        const scrollbarTrackWidth = normalizeScrollbarThumbWidth(this.$store.getters.getScrollbarThumbWidth) + 4
        chromeHeight = isVerticalTabBarPosition(position)
          ? 124
          : 124 + (position === 'bottom' ? 34 : 32) + scrollbarTrackWidth
      }
      const playerHeight = Math.max(0, this.shortsViewportHeight - chromeHeight)
      return Math.min(600, playerHeight * (this.videoAspectRatio ?? 9 / 16))
    },
    shortsPlayerHeight: function () {
      return this.shortsPlayerWidth / (this.videoAspectRatio ?? 9 / 16)
    },
    subscriptionShortsFeedActive: function () {
      return this.customShortsPlayerActive
    },
    subscriptionShortsFeed: function () {
      if (!this.subscriptionShortsFeedActive) {
        return []
      }

      let feed
      if (
        this.tabRoute.query.shortSource === 'channel' &&
        this.tabRoute.query.shortChannelId
      ) {
        feed = getChannelShortsNavigationContext(
          this.tabRoute.query.shortChannelId
        )
      } else {
        const maxPerChannel = this.$store.getters.getOnlyShowLatestFromChannel
          ? this.$store.getters.getOnlyShowLatestFromChannelNumber
          : null

        feed = buildSubscriptionShortsFeed({
          cache: this.$store.getters.getShortsCache,
          subscriptions: this.$store.getters.getActiveProfile.subscriptions,
          isHidden: video => isVideoHiddenByPreferences(video, {
            hideLiveStreams: this.$store.getters.getHideLiveStreams,
            hideUpcomingPremieres: this.$store.getters.getHideUpcomingPremieres,
            forbiddenTitles: this.forbiddenTitles,
          }),
          isWatched: video => isHistoryEntryWatched(
            this.$store.getters.getHistoryCacheById[video.videoId]
          ),
          hideWatched: this.$store.getters.getHideWatchedSubs,
          restrictedPlaybackConfigured: hasConfiguredRestrictedPlaybackAuthentication(this.$store.getters),
          maxPerChannel,
          currentVideoId: this.videoId,
        })
      }

      if (
        this.videoId &&
        !feed.some(video => video.videoId === this.videoId)
      ) {
        feed.unshift({
          videoId: this.videoId,
          title: this.videoTitle,
          author: this.channelName,
          authorId: this.channelId,
          published: this.videoPublished,
          isShort: true,
        })
      }

      return feed
    },
    subscriptionShortsFeedIndex: function () {
      return this.subscriptionShortsFeed.findIndex(video => video.videoId === this.videoId)
    },
    shortsPlaybackWindow: function () {
      return getShortsPlaybackWindow(this.subscriptionShortsFeed, this.videoId)
    },
    shortsPreloadKey: function () {
      return JSON.stringify([
        this.customShortsPlayerActive,
        this.videoId,
        this.shortsPlaybackWindow,
        this.backendPreference,
        this.apiServerUrl,
        this.videoPlaybackEngine,
        this.playbackEngineFallbackTarget,
        this.ytDlpPlaybackCacheKey,
        this.alwaysUseYtDlpPlaybackCookies,
        this.$store.getters.getBuiltInStreams,
      ])
    },
    /**
     * Whether the next Short in the feed plays once this one ends, instead of
     * looping or stopping. Panels stay on their Short, so it waits while one is open.
     */
    autoplaysNextShort: function () {
      return this.$store.getters.getAutoplayNextShort &&
        this.hasNextSubscriptionShort &&
        !this.shortsNavigationPanelOpen &&
        // Phone sheets other than comments are not part of the navigation guard.
        !(this.shortsPhonePanelsEnabled && this.mobilePanel)
    },
    hasPreviousSubscriptionShort: function () {
      return this.subscriptionShortsFeedIndex > 0
    },
    hasNextSubscriptionShort: function () {
      return this.subscriptionShortsFeedIndex >= 0 &&
        this.subscriptionShortsFeedIndex < this.subscriptionShortsFeed.length - 1
    },
    nextSubscriptionShort: function () {
      return this.hasNextSubscriptionShort
        ? this.subscriptionShortsFeed[this.subscriptionShortsFeedIndex + 1]
        : null
    },
    currentSubscriptionShort: function () {
      return this.subscriptionShortsFeedIndex >= 0
        ? this.subscriptionShortsFeed[this.subscriptionShortsFeedIndex]
        : null
    },
    nextSubscriptionShortThumbnail: function () {
      if (!this.nextSubscriptionShort) {
        return ''
      }

      return getShortThumbnailUrl(
        this.nextSubscriptionShort,
        this.backendPreference,
        this.currentInvidiousInstanceUrl,
        this.thumbnailPreference,
        this.$store.getters.getUseDataSaverThumbnails
      ) ?? ''
    },
    shortsCommentsPanelOpen: function () {
      return this.shortsCommentsOpen && !this.fullscreenCommentsOpen && !this.shortsPhonePanelsEnabled
    },
    shortsCommentsText: function () {
      return this.shortsCommentsOpen
        ? this.$t('Comments.Hide Comments')
        : this.$t('Comments.Show Comments')
    },
    shortsAuxPanelOpen: function () {
      return this.customShortsPlayerActive && !this.shortsPhonePanelsEnabled && (
        this.shortsMetadataOpen ||
        this.showTranscript ||
        this.showSidebarSponsorBlock
      )
    },
    shortsNavigationPanelOpen: function () {
      return this.customShortsPlayerActive && (
        this.shortsCommentsOpen ||
        this.shortsAuxPanelOpen ||
        this.fullscreenMetadataOpen ||
        this.fullscreenTranscriptOpen ||
        this.fullscreenSponsorBlockOpen ||
        this.fullscreenCommentsOpen ||
        this.fullscreenLiveChatOpen ||
        this.fullscreenPlaylistOpen || this.fullscreenQueueOpen || this.fullscreenRecommendationsOpen
      )
    },
    shortsActionSkeletonCount: function () {
      return [
        !this.hideComments,
        true,
        this.useSponsorBlock,
        !this.hideSharingActions,
        this.showPlaylists,
        this.isQuickBookmarkEnabled,
      ].filter(Boolean).length
    },
    hideUploader: function () {
      return this.$store.getters.getHideUploader
    },
    disableChannelLinks: function () {
      return this.$store.getters.getDisableChannelLinks
    },
    hideUnsubscribeButton: function () {
      return this.$store.getters.getHideUnsubscribeButton
    },
    hideSharingActions: function () {
      return this.$store.getters.getHideSharingActions
    },
    showPlaylists: function () {
      return !this.$store.getters.getHidePlaylists
    },
    isInAnyPlaylist: function () {
      return this.$store.getters.getPlaylistVideoCounts.has(this.videoId)
    },
    defaultVideoFormat: function () {
      return this.$store.getters.getDefaultVideoFormat
    },
    videoPlaybackEngine: function () {
      return supportsYtDlp ? this.$store.getters.getVideoPlaybackEngine : 'built-in'
    },
    playbackEngineSelection: function () {
      if (this.playbackEngineFallbackTarget !== null &&
        (this.ytDlpStreamsPending || this.errorMessage)) {
        return this.playbackEngineFallbackTarget
      }
      if (this.ytDlpStreamsPending) {
        // A live or Post Live DVR stream without built-in formats automatically
        // falls back to yt-dlp even when the configured default remains the built-in engine.
        if (
          this.videoPlaybackEngine === 'built-in' &&
          (this.isLive || this.isPostLiveDvr) &&
          this.manifestSrc === null &&
          this.legacyFormats.length === 0
        ) {
          return 'yt-dlp'
        }

        return this.videoPlaybackEngine
      }

      return this.activePlaybackEngine
    },
    otherPlaybackEngine: function () {
      return this.playbackEngineSelection === 'yt-dlp' ? 'built-in' : 'yt-dlp'
    },
    retryWithOtherPlaybackEngineLabel: function () {
      return this.otherPlaybackEngine === 'yt-dlp'
        ? this.t('Video.Retry With yt-dlp Extraction')
        : this.t('Video.Retry With Built-in Extraction')
    },
    canRetryWithYouTubeAccount: function () {
      return process.env.SUPPORTS_LOCAL_API &&
        this.backendPreference === 'local' &&
        this.errorMessage !== null &&
        (this.ipBlockDetectedInCurrentChain || this.restrictedPlaybackError === 'age') &&
        !this.localFilePlayback &&
        !this.ytDlpStreamsPending &&
        isSignedInToYouTube(this.$store.getters) &&
        // The setting or an earlier retry already tried it for this video
        this.youTubeAccountPlaybackVideoId !== this.videoId
    },
    canRetryWithOtherPlaybackEngine: function () {
      return supportsYtDlp &&
        this.errorMessage !== null &&
        !this.localFilePlayback &&
        !this.isUpcoming &&
        !this.isPaidTrailer &&
        !this.isPostLiveDvr &&
        this.restrictedPlaybackError === null &&
        this.nonRetryablePlaybackError === null
    },
    /** The trailer plays in place of the paid video, which neither engine can play. A saved download is the video itself. */
    isPaidTrailer: function () {
      return this.paidTrailerMessage !== null && !this.localFilePlayback
    },
    /** yt-dlp would request the video itself instead of the trailer that plays */
    canChangePlaybackEngine: function () {
      return supportsYtDlp && !this.isUpcoming && !this.isPaidTrailer
    },
    /** @returns {'sabr' | 'dash' | 'hls' | 'none'} */
    playbackStreamType: function () {
      if (this.manifestSrc === null || this.activeFormat === 'legacy') {
        return 'none'
      }

      switch (this.manifestMimeType) {
        case MANIFEST_TYPE_SABR:
          return 'sabr'
        case MANIFEST_TYPE_HLS:
          return 'hls'
        default:
          return 'dash'
      }
    },
    dashFormatAvailable: function () {
      return this.manifestSrc !== null
    },
    /** A downloaded recording of a stream that is still live is a regular file */
    isLivePlayback: function () {
      return this.isLive && !this.localFilePlayback
    },
    legacyFormatAvailable: function () {
      return !this.isLive && !this.isPostLiveDvr && (this.legacyFormats.length > 0 || this.webLegacyFormatsLoadable)
    },
    /** visionOS's streams have no legacy formats, so the WEB ones load when they are needed */
    webLegacyFormatsLoadable: function () {
      return this.loadWebLegacyFormats !== null && this.activePlaybackEngine === 'built-in' && !this.localFilePlayback
    },
    audioFormatAvailable: function () {
      if (this.manifestSrc === null) {
        return false
      }

      // The WEB HLS manifests only contain combined audio and video files, so we can't do audio only.
      // The IOS HLS manifests have audio-only streams
      return !((this.isLive || this.isPostLiveDvr) &&
        this.manifestMimeType === MANIFEST_TYPE_HLS &&
        !this.manifestSrc.includes('/demuxed/1'))
    },
    autoplayEnabled: function () {
      if (this.isStandaloneShort) { return this.autoplaysNextShort }
      if (this.nextQueuedVideo) { return true }
      return this.watchingPlaylist || this.returnsToPlaylist ? this.autoplayNextPlaylistVideo : this.autoplayNextRecommendedVideo
    },
    /**
     * Whether a queued video plays that interrupted a playlist, which continues after it,
     * even when the queued video opened with a playlist of its own
     */
    returnsToPlaylist: function () {
      return this.playlistAfterQueue !== null
    },
    nextQueuedVideo: function () {
      return this.$store.getters.getNextQueuedVideo
    },
    upcomingYtDlpPreloadVideoIds: function () {
      if (
        !supportsYtDlp ||
        this.videoPlaybackEngine !== 'yt-dlp' ||
        this.customShortsPlayerActive
      ) return []

      const recommendedVideos = this.hideRecommendedVideos
        ? []
        : this.shownRecommendedVideos.filter(video =>
            !this.isHiddenVideo(video)
          )

      return selectYtDlpPreloadVideoIds({
        currentVideoId: this.videoId,
        limit: this.$store.getters.getYtDlpPreloadCount,
        queuedVideos: this.$store.getters.getWatchQueue,
        playlistVideos: this.watchingPlaylist ? this.upcomingPlaylistVideos : null,
        recommendedVideos,
      })
    },
    thumbnailPreference: function () {
      return this.$store.getters.getThumbnailPreference
    },
    /** Thumbnail to show in toasts about this video, omitted when thumbnails are hidden */
    toastThumbnail: function () {
      return this.thumbnailPreference === 'hidden' ? null : this.thumbnail
    },
    autoplayNextRecommendedVideoByDefault: function () {
      return this.$store.getters.getPlayNextVideo
    },
    autoplayNextPlaylistVideoByDefault: function () {
      return this.$store.getters.getAutoplayPlaylists
    },
    downloadAvailable() {
      // yt-dlp can't download what YouTube refuses to play
      return !this.isOffline && !this.isUpcoming && !this.isPaidTrailer && this.nonRetryablePlaybackError === null &&
        supportsYtDlp && this.$store.getters.getEnableDownloads
    },
    fullscreenRecommendationsAvailable() {
      if (this.isLoading || this.hideRecommendedVideos || (this.isFamilyFriendly === false && this.showFamilyFriendlyOnly)) return false
      if (this.isOffline) return this.offlineDownloadSuggestions.length > 0
      return this.shownRecommendedVideos.some(video => !isVideoHiddenByPreferences(video, {
        hiddenChannelNames: this.$store.getters.getChannelsHiddenNamesToRemove,
        hiddenVideoIds: this.$store.getters.getVideosHiddenIdsToRemove,
        aiSlopChannels: this.$store.getters.getAiSlopBlockedChannels,
        forbiddenTitles: this.$store.getters.getForbiddenTitlesToRemove,
        hideChannelsBasedOnText: false,
        membersOnlyChannelIds: this.$store.getters.getMembersOnlyChannelIdSet,
      }))
    },
    hideRecommendedVideos: function () {
      return this.$store.getters.getHideRecommendedVideos
    },
    hideEndScreenRecommendations: function () {
      return this.$store.getters.getHideEndScreenRecommendations
    },
    hideEndScreenAnnotations: function () {
      return this.$store.getters.getHideEndScreenAnnotations
    },
    castProtocols: function () {
      return this.$store.getters.getCastProtocols
    },
    hidePaidPromotion: function () {
      return this.$store.getters.getHidePaidPromotion
    },
    showPaidPromotion: function () {
      return this.hasPaidPromotion && !this.hidePaidPromotion
    },
    hideLiveChat: function () {
      return this.$store.getters.getHideLiveChat
    },
    hideLiveChatReplay: function () {
      return this.$store.getters.getHideLiveChatReplay
    },
    liveChatAvailable: function () {
      if (this.isOffline && !this.liveChatLoaded) return false
      // The chat reads its session from /next once, when it opens
      if (this.watchNextPending) return false
      return this.liveChatIsReplay
        ? !this.hideLiveChatReplay
        : !this.hideLiveChat && (this.isLive || this.isUpcoming)
    },
    showLiveChat: function () {
      return this.liveChatAvailable && this.liveChatOpen
    },
    // The player reports its position about four times a second, but a chat replay
    // buffers 20 seconds ahead and releases messages at one-second intervals.
    // Rounding keeps the chat from re-rendering its message list on every tick.
    liveChatCurrentTime: function () {
      return Math.floor(this.currentTime)
    },
    hideComments: function () {
      return this.$store.getters.getHideComments
    },
    /** Private videos load no metadata, so their info, description and actions would be empty. */
    isPrivateVideo: function () {
      return this.nonRetryablePlaybackError === 'private' && !this.localFilePlayback
    },
    commentsAvailable: function () {
      return areCommentsAvailable(this)
    },
    commentSectionMounted: function () {
      return !this.isLoading && this.secondaryContentReady && this.commentsAvailable &&
        (!this.watchNextPending || this.commentsLoaded || this.commentsDisabled)
    },
    // The phone comments card keeps room for its preview until the automatic
    // load settles, including while it waits for the late /next metadata.
    commentPreviewsPending: function () {
      return this.$store.getters.getAutoLoadComments && !this.commentsDisabled &&
        this.commentPreviews.length === 0 && (this.commentsLoading || !this.commentSectionMounted)
    },
    aiVideoSummaryMode: function () {
      return this.$store.getters.getAiVideoSummaryMode
    },
    videoDescriptionMode: function () {
      return this.$store.getters.getVideoDescriptionMode
    },
    showFamilyFriendlyOnly: function () {
      return this.$store.getters.getShowFamilyFriendlyOnly
    },
    hideChannelSubscriptions: function () {
      return this.$store.getters.getHideChannelSubscriptions
    },
    hideVideoLikesAndDislikes: function () {
      return this.$store.getters.getHideVideoLikesAndDislikes
    },
    theatrePossible: function () {
      return this.showTranscript || (!this.hideRecommendedVideos && (!this.isOffline || this.displayedRecommendations.length > 0)) ||
        this.showLiveChat || this.watchingPlaylist || !!this.nextQueuedVideo ||
        this.showSidebarChapters || this.showSidebarSponsorBlock
    },
    noSidebar: function () {
      return !this.theatrePossible
    },
    theatreTogglePossible: function () {
      return this.theatreLayoutAvailable && this.theatrePossible
    },
    canSkipToNextVideo: function () {
      // The watch queue takes precedence over the playlist and works without one,
      // see `handleSkipToNext`. Outside a playlist, the buttons and media controls
      // only offer the recommended video while autoplay would play it anyway.
      if (this.nextQueuedVideo || this.returnsToPlaylist) return true
      if (this.watchingPlaylist) return this.playlistSkipAvailability.canPlayNext
      return this.autoplaysRecommendedVideos && !this.hideRecommendedVideos && !!this.nextRecommendedVideo
    },
    /**
     * The video the player offers during the end screen or outro: the next queued
     * video, else the playlist's next one, also after the queue interrupted the playlist,
     * see `playUpNextVideo`. Recommendations change too often to announce in advance.
     */
    upNextPromptVideo: function () {
      if (this.isShort) return null
      if (this.nextQueuedVideo) return this.nextQueuedVideo
      if (this.returnsToPlaylist) return this.playlistAfterQueue.video ?? null
      // Also recomputes once the playlist has mounted and reported its videos
      if (this.returnsToPlaylist || !this.watchingPlaylist || !this.playlistSkipAvailability.canPlayNext ||
        this.upcomingPlaylistVideos.length === 0) return null
      // Unlike its upcoming videos, the playlist's next video is null until it can be played,
      // such as while a sorted playlist loads its other pages.
      const playlist = this.$refs.watchVideoPlaylist
      const nextVideo = playlist?.nextVideo
      if (!nextVideo) return null
      // A looping single-video playlist would offer the current entry. Another entry of the
      // same video has its own playlist item ID or YouTube playlist position, even when the
      // route names only the video.
      const playingItem = playlist.getPlayingItem()
      // Once removed, the playing entry is only known by its route.
      const currentEntry = playingItem == null
        ? playlist.isRoutedEntry(nextVideo)
        : playlist.isSameEntry(nextVideo, playingItem)
      return currentEntry ? null : nextVideo
    },
    canSkipToPreviousVideo: function () {
      // see `handleSkipToPrev`
      if (this.watchingPlaylist) return this.playlistSkipAvailability.canPlayPrevious
      return this.autoplaysRecommendedVideos && this.previousTabVideoRoute != null
    },
    // A queued video turns `autoplayEnabled` on even when recommended videos do not autoplay
    autoplaysRecommendedVideos: function () {
      return !this.isStandaloneShort && this.autoplayNextRecommendedVideo
    },
    /**
     * The video this tab showed before the current one, if it came straight from one.
     * Not while the player keeps playing behind a browsing page, whose previous
     * entry is usually the playing video itself.
     */
    previousTabVideoRoute: function () {
      const tab = this.$store.getters.getTabById(this.tabId)
      const current = tab?.history[tab.historyIndex]?.route
      const previous = tab?.history[tab.historyIndex - 1]?.route
      return current && previous && isPlayerRoutePath(current.path) && isPlayerRoutePath(previous.path)
        ? previous
        : null
    },
    autoplayPossible: function () {
      return !this.isStandaloneShort && (
        !!this.nextQueuedVideo || this.returnsToPlaylist ||
        // The recommendations arrive with the late /next data. Adding the
        // autoplay toggle then would rebuild the controls and close open menus.
        (!this.watchingPlaylist && !this.hideRecommendedVideos && (!!this.nextRecommendedVideo || this.watchNextPending)) ||
        (this.watchingPlaylist && !this.$refs.watchVideoPlaylist?.shouldStopDueToPlaylistEnd)
      )
    },
    hideChapters: function () {
      return this.$store.getters.getHideChapters
    },
    sponsorBlockChannelWhitelist: function () {
      const whitelist = this.$store.getters.getSponsorBlockChannelWhitelist
      return Array.isArray(whitelist) ? whitelist : []
    },
    isSponsorBlockChannelWhitelisted: function () {
      return Boolean(this.channelId) && this.sponsorBlockChannelWhitelist.includes(this.channelId)
    },
    sponsorBlockAutoSkipDisabled: function () {
      return this.sponsorBlockAutoSkipTemporarilyDisabled || this.isSponsorBlockChannelWhitelisted
    },
    forbiddenTitles() {
      return this.$store.getters.getActiveForbiddenTitles
    },
    isUserPlaylistRequested: function () {
      return this.tabRoute.query.playlistType === 'user'
    },
    userPlaylistsReady: function () {
      return this.$store.getters.getPlaylistsReady
    },
    selectedUserPlaylist: function () {
      if (this.playlistId == null || this.playlistId === '') { return null }
      if (!this.isUserPlaylistRequested) { return null }

      return this.$store.getters.getPlaylist(this.playlistId)
    },
    endScreenRecommendations: function () {
      if (this.hideRecommendedVideos || this.hideEndScreenRecommendations) return []
      return this.shownRecommendedVideos.filter(video =>
        video.videoId && video.videoId !== this.videoId &&
        !this.isHiddenVideo(video)
      ).slice(0, 6)
    },
    nextRecommendedVideo: function () {
      if (this.isOffline) return undefined
      return this.shownRecommendedVideos.find((video) =>
        !this.isHiddenVideo(video)
      )
    },
    musicMode() {
      return this.$store.getters.getTabMusicMode(this.tabId ?? 'web')
    },
    startTimeSeconds: function () {
      if (this.isLoading || this.isLive) {
        return null
      }

      const shortPosition = !this.musicMode && this.customShortsPlayerActive && this.tabRoute.query.shortSource
        ? this.shortsPlaybackCache.getPosition(this.videoId)
        : 0
      if (shortPosition > 0 && shortPosition < this.videoLengthSeconds) {
        return shortPosition
      }

      if (this.oneTimeTimestamp !== null && this.oneTimeTimestamp < this.videoLengthSeconds) {
        return this.oneTimeTimestamp
      } else if (this.timestamp !== null && this.timestamp < this.videoLengthSeconds) {
        return this.timestamp
      } else if (this.musicMode) {
        return 0
      } else if (this.watchedProgressSavingEnabled && this.historyEntryExists) {
        // For UX consistency, no progress reading if writing disabled

        /** @type {number} */
        const watchProgress = this.historyEntry.watchProgress

        if (watchProgress > 0 && watchProgress < this.videoLengthSeconds - 2) {
          return watchProgress
        }
      }

      return null
    },

    /**
     * The metadata is rendered as soon as the backend responds, but the player can
     * only be created once the streams it is supposed to play are known.
     */
    playerStreamsPending() {
      // The history record has the position playback resumes from
      return this.isLoading || this.historyEntryPendingId !== null || this.ytDlpStreamsPending ||
        (this.vrStreamsPending && !this.isYtDlpPlaybackRequested())
    },
    // A hidden tab waiting for its turn isn't starting playback yet. A reload
    // starts before its loading state, while it replaces the previous player.
    holdsPlaybackStartup() {
      return (this.playerStreamsPending || this.preparingVideoLoadGeneration !== null) &&
        !this.waitingForBackgroundPlaybackTurn
    },
    playerStreamsReady() {
      if (this.playerStreamsPending) {
        return false
      }

      return this.activeFormat === 'legacy'
        ? this.legacyFormats.length > 0
        : this.manifestSrc !== null
    },
    playerReady() {
      return this.playerStreamsReady && !this.waitingForBackgroundPlaybackTurn
    },

    canSaveWatchProgress() {
      if (this.isUpcoming || this.isPaidTrailer || this.isLive) { return false }

      // `this.$refs.player?.hasLoaded` cannot be used in computed property.
      // While the streams are still being extracted there is no player to read a
      // position from, so the manual save action must not be offered yet either.
      return this.playerReady
    },
    useSponsorBlock: function () {
      return (!this.isOffline || this.sponsorBlockInfoSegments.length > 0) && this.$store.getters.getUseSponsorBlock
    },
    useReturnYouTubeDislikes: function () {
      return this.$store.getters.getUseReturnYouTubeDislikes
    },

    chaptersSrc() {
      if (this.videoChapters.length > 0) {
        const vttText = buildChaptersVttFile(this.videoChapters)

        return `data:text/vtt,${encodeURIComponent(vttText)}`
      } else {
        return ''
      }
    }
  },
  watch: {
    // Opening a video marks it as seen even before the feeds list it, such as
    // a new upload sent from another device before this one refreshed its feeds.
    subscriptionSeenVideo(video) {
      if (video !== null) this.$store.dispatch('markSubscriptionVideoAsSeen', video)
    },
    // Opening a video shows the news of its upload or reminder, even before it plays.
    presentedVideoId: {
      immediate: true,
      handler(videoId) {
        // Incognito tabs leave no trace.
        if (videoId !== null && !this.isIncognitoTab) markVideoNotificationsRead(videoId)
      }
    },
    // The late /next response can replace the description chapters of the
    // /player response with a different list, even while the video is paused.
    videoChapters() {
      this.syncCurrentChapterIndex(this.currentTime)
    },
    // Waiting for the player's turn starts once the streams are known
    playerStreamsReady(ready) {
      if (ready && this.loadingInBackground) this.waitForBackgroundPlaybackTurn()
    },
    holdsPlaybackStartup: {
      // The player holds subscription refreshes itself once it mounts
      handler(pending) {
        this.releasePlaybackStartup?.()
        this.releasePlaybackStartup = pending ? holdForPlaybackStartup(this.tabId ?? null) : null
      },
      immediate: true
    },
    // On phones, comments are behind their preview card, so a link to one, such
    // as a reply notification, opens them. Once per comment, so rotating keeps
    // them closed after the user closes them.
    phoneLinkedCommentId: {
      handler(commentId) {
        if (!commentId || commentId === this.openedLinkedCommentId) return
        this.openedLinkedCommentId = commentId
        if (this.shortsPhonePanelsEnabled) this.openShortsPhonePanel('comments')
        else this.openPhonePanel('comments')
      },
      immediate: true
    },
    // Opening a link to a comment, as from a notification or the list of
    // watched comments, keeps the comments watched in its thread watched longer,
    // except in incognito tabs, which leave no trace.
    'tabRoute.query.commentId': {
      handler(commentId) {
        const videoId = this.tabRoute.params.id
        if (typeof commentId !== 'string' || typeof videoId !== 'string' || this.isIncognitoTab) return
        markWatchedThreadOpened(videoId, commentId)
          .catch(error => console.error('Failed to count opening a watched comment', error))
      },
      immediate: true
    },
    '$store.getters.getPauseOnStreamRecovery'(enabled) {
      // Turning the setting off also drops the open notice and its pause.
      if (!enabled) this.streamRecoveryNotice = null
    },
    castingActive(active) {
      // Unloading this tab under memory pressure would stop the cast.
      keepTabLoaded(this.tabId, 'casting', active)
    },
    // Ambient light extends past the layout, so the app clips its overflow.
    ambientModeActive: {
      handler(active) {
        if (active && !this.releaseAmbientModeClass) this.releaseAmbientModeClass = holdRootClass('appAmbientMode')
        else if (!active && this.releaseAmbientModeClass) {
          this.releaseAmbientModeClass()
          this.releaseAmbientModeClass = null
        }
      },
      immediate: true
    },
    downloadAvailable(available) {
      if (!available) this.showDownloadPrompt = false
    },
    videoId(videoId) {
      this.loadHistoryEntry(videoId)
      // Letting a video finish covers only the playback the limit interrupted
      this.wellbeingFinishing = false
      this.showDownloadPrompt = false
      this.onlinePlaybackChosen = false
      this.shortsNavigation.resetSwipe()
    },
    '$store.getters.getUseDataSaverThumbnails'() {
      const short = this.currentSubscriptionShort
      if (short?.thumbnailUrl && short.lowResolutionThumbnailUrl) {
        this.updateShortThumbnail()
      }
    },
    '$store.getters.getWatchQueueLength'(length) {
      if (length === 0 && this.mobilePanel === 'queue') this.mobilePanel = null
    },
    errorMessage(error) {
      if (error) {
        // The route stands in for the title of a video that is still loading
        if (this.videoTitle === this.tabRoute.fullPath) this.videoTitle = ''
        if (!this.videoTitle) this.updateTitle()
        this.showSecondaryContent()
        console.error(`Showing error for ${this.videoId}: ${error}`)
        if (process.env.IS_ELECTRON) {
          window.ftElectron?.tabs?.setPlaybackState('failed', this.tabId)
        }
        // A remote has nothing to start from on the page without a player.
        if (this.tvLayout && this.isCurrentlyPresented()) {
          this.$nextTick(() => {
            this.$refs.errorContainer?.querySelector('.errorActionButton button, .errorActionButton')?.focus({ focusVisible: true })
          })
        }
      }
    },
    aiVideoSummaryMode() {
      if (this.videoSummary.length > 0) this.clampShortsAuxPanelScroll()
    },
    videoSummary(summary, previousSummary) {
      if (previousSummary.length > 0 && this.aiVideoSummaryMode !== 'hide') this.clampShortsAuxPanelScroll()
    },
    currentLocale: 'updateUpcomingTimestamp',
    // The waiting player error and the pending retry belong to the replaced
    // source. Recoveries that replace it spend their own bounded budgets.
    activeFormat: 'resetPlaybackNetworkRecovery',
    manifestSrc: 'resetPlaybackNetworkRecovery',
    dateFormatPreference: 'updateUpcomingTimestamp',
    timeFormatPreference: 'updateUpcomingTimestamp',
    // The tablet layout offers theater mode at other widths.
    '$store.getters.getCapacitorLayoutMode': 'updateTheatreLayoutAvailability',
    '$store.getters.getTvLayout': 'updateTheatreLayoutAvailability',
    theatreTogglePossible(possible, wasPossible) {
      // With theatre as the default, the first panel opened on a page without
      // sidebar content appears below the video instead of beside it, unless
      // the user has chosen a layout. So does a page that loaded where theater
      // mode was unavailable, once a wider window or a rotated tablet allows it.
      if (possible && !wasPossible && !this.isLoading &&
        !this.theatreModeToggledManually && this.defaultViewingMode === 'theatre') {
        this.useTheatreMode = true
      }
    },
    noSidebar() {
      // This runs before the render that changes the layout, so the animator
      // measures the areas where they were drawn.
      if (!this.isLoading) this.layoutAnimator.animate(this.$refs.videoLayout)
    },
    isLoading(loading) {
      this.deferSecondaryContent(loading)
      if (loading) this.videoPlaying = false
      if (!loading) {
        // Upcoming videos without a trailer never mount a player to report a
        // playback state. Their settled page must still release startup tabs.
        if (process.env.IS_ELECTRON && this.isUpcoming && this.playabilityStatus !== 'OK') {
          window.ftElectron?.tabs?.setPlaybackState('paused', this.tabId)
        }
        // A download playing without metadata would cache an empty description.
        if (!this.downloadedPlaybackWithoutMetadata) this.updateVideoMetadataCache()

        if (!this.transcriptAvailable && this.showTranscript) {
          this.closeTranscript()
        }

        this.loadingTheatreMode = null
        this.shortsNavigation.finishTransition()

        if (this.shortsMetadataOpen) {
          this.clampShortsAuxPanelScroll()
        }

        if (this.applyDefaultTheatreModeAfterLoad) {
          this.applyDefaultTheatreModeAfterLoad = false
          this.useTheatreMode = this.theatreTogglePossible
        }
      }
    },
    isTabPresented: {
      immediate: true,
      handler() {
        if (this.isCurrentlyPresented()) {
          this.hasBeenPresented = true
          this.loadingInBackground = false
          this.backgroundPlaybackTurnController?.abort()
        } else {
          this.mobilePanel = null
        }
      }
    },
    async 'tabRoute.fullPath'(fullPath, previousFullPath) {
      if (!this.isOwnRoute()) {
        // Responses for the video the view is leaving are no longer shown
        this.videoLoadGeneration++
        return
      }
      if (
        !('timestamp' in this.tabRoute.query) &&
        this.watchRouteWithoutTimestamp(fullPath) ===
          this.watchRouteWithoutTimestamp(previousFullPath)
      ) {
        return
      }

      if (
        this.playbackSourceRouteBase(fullPath) ===
        this.playbackSourceRouteBase(previousFullPath)
      ) {
        // A synced tab can drop the download from the route, which keeps
        // playing this device's download.
        const download = this.preferredDownload
        if (download) {
          if ((download.id !== this.localPlaybackDownloadId || download.filePath !== this.localPlaybackFilePath) &&
            !this.applyDownloadedPlaybackSource()) {
            await this.reloadView()
          }
        } else if (this.localFilePlayback && !this.restoreOnlinePlaybackSource()) {
          await this.reloadView()
        }
        return
      }
      await this.reloadView()
    },
    userPlaylistsReady(ready) {
      // A profile switch reloads the playlists, so a video opened meanwhile missed its user playlist
      if (ready && this.onMountedRun && this.isUserPlaylistRequested && !this.watchingPlaylist) {
        this.checkIfPlaylist()
        // Streams that arrive later fall back to video formats when they have no audio ones
        if (this.playerStreamsPending) {
          this.applyPlaylistAudioOnly()
        } else if (this.selectedUserPlaylist?.audioOnly === true && this.audioFormatAvailable) {
          this.formatBeforeBackground = null
          this.activeFormat = 'audio'
        }
      }
      this.onMountedDependOnLocalStateLoading()
    },
    enableVideoMetadataCache(enabled) {
      if (enabled && !this.isLoading) {
        this.updateVideoMetadataCache()
      } else if (!enabled) {
        this.videoMetadataHistory = null
      }
    },
    watchStatsResetAt() {
      this.watchTimeTracker.clear()
    },
    // Buffered time follows the recording policy it was watched under, so
    // private playback never reaches the statistics after they turn on.
    rememberHistory() {
      this.watchTimeTracker.clear()
    },
    '$store.getters.getEnableWatchStats'() {
      this.watchTimeTracker.clear()
    },
    '$store.getters.getWellbeing.status': {
      handler(status) {
        // More time or a new day ends the allowance, so a later limit can't reuse it.
        if (this.wellbeingFinishing && status[this.wellbeingFinishing] !== 'reached') this.wellbeingFinishing = false
      },
      deep: true
    },
    wellbeingPauseRequest(request) {
      if (!request || (request.shortsOnly && !this.isShort) || this.isPlaybackPaused()) return
      // A video that ends on its own finishes first, then shows the prompt.
      if (request.untilEnd && this.getWellbeingPlaybackSeconds() !== null && !this.$refs.player?.isRepeating()) {
        this.wellbeingFinishing = request.untilEnd
        return
      }
      this.$refs.player?.pause()
      if (request.untilEnd) this.$store.commit('showWellbeingPrompt', request.untilEnd)
    },
    canSkipToNextVideo() {
      this.syncMediaSessionSkipHandlers()
    },
    canSkipToPreviousVideo() {
      this.syncMediaSessionSkipHandlers()
    },
    upcomingYtDlpPreloadVideoIds: {
      immediate: true,
      handler(videoIds) {
        this.preloadUpcomingYtDlpPlaybackSources(videoIds)
      }
    },
    shortsPreloadKey: {
      immediate: true,
      handler() {
        this.preloadShortsPlaybackWindow().catch(error => {
          console.warn('Could not preload nearby Shorts', error)
        })
      }
    },
  },
  created: function () {
    /** @type {ReturnType<typeof createPlaybackStartGate> | null} */
    this.playbackStartGate = null
    /** @type {Promise<void> | null} */
    this.backgroundWatchTimeFlush = null
    /** @type {{ loadGeneration: number, videoId: string, playbackEngineSwitchGeneration: number, promise: Promise<boolean> } | null} */
    this.pendingPlaybackEngineFallback = null
    // The reached daily limit that lets the current video finish, so it can resume after a pause
    /** @type {import('../../store/modules/wellbeing.js').LimitKind | false} */
    this.wellbeingFinishing = false
    this.nextVideoStreamsPreloaded = false
    // Digital wellbeing limits count playback even when watch statistics are off.
    this.watchTimeIsShort = false
    this.watchTimeTracker = createWatchTimeTracker(
      () => !this.isPlaybackPaused() && !this.chromecastStatus?.buffering,
      (date, seconds, retry, source) => this.$store.dispatch('recordPlaybackTime', { date, seconds, isShort: this.watchTimeIsShort, incognito: this.isIncognitoTab, retry, source }),
      {
        // Local files can play before their channel metadata loads.
        getSource: () => ({
          id: this.channelId || this.historyEntry?.authorId,
          name: this.channelName || this.historyEntry?.author,
          videoId: this.videoId,
        }),
      }
    )
    // yt-dlp's streams and captions on iOS, including the qualities and captions the viewer can switch to later
    retainIosMediaSources(() => [
      this.manifestSrc,
      ...this.legacyFormats.map(format => format.url),
      ...this.captions.map(caption => caption.url),
      ...this.captionTranslations.map(caption => caption.url)
    ])
    this.layoutAnimator = createWatchLayoutAnimator()
    this.shortsNavigation = createShortsFeedNavigation({
      isActive: () => this.subscriptionShortsFeedActive,
      getFeed: () => this.subscriptionShortsFeed,
      getIndex: () => this.subscriptionShortsFeedIndex,
      isPresented: () => this.isCurrentlyPresented(),
      isTabSelected: () => !process.env.IS_ELECTRON ||
        this.tabId == null ||
        this.$store.getters.getActiveTabId === this.tabId,
      isPanelOpen: () => this.shortsNavigationPanelOpen,
      getThumbnailUrl: short => this.shortsPlaybackCache.getFrame(short.videoId) ?? getShortThumbnailUrl(
        short,
        this.backendPreference,
        this.currentInvidiousInstanceUrl,
        this.thumbnailPreference,
        this.$store.getters.getUseDataSaverThumbnails
      ) ?? '',
      getViewport: () => this.$refs.shortsSwipeViewport,
      openShort: this.openSubscriptionShort,
      holdGesture: holdPageGesture,
    })
    this.videoId = this.tabRoute.params.id
    this.takePlayedQueueVideo()
    this.isShort = this.tabRoute.query.short === 'true'
    this.useCustomShortsPlayerForCurrentVideo = this.$store.getters.getUseCustomShortsPlayer
    this.videoAspectRatio = this.isShort ? 9 / 16 : null
    // The queue moved on from media on another page.
    if (takeQueuedPlayback(this.tabId, this.tabRoute.fullPath)) this.queuedPlaybackVideoId = this.videoId
    if (this.applyBackgroundStart()) {
      // Its Watch page has never been shown, so it cannot measure the inline
      // player. The smallest dockable height lets returning to it measure one.
      this.miniPlayerStartHeight = SCROLL_MINI_MIN_INLINE_LAYOUT_HEIGHT
    }
    // So that the value for this session remains unchanged even if setting changed
    this.autoplayNextRecommendedVideo = this.autoplayNextRecommendedVideoByDefault
    this.autoplayNextPlaylistVideo = this.autoplayNextPlaylistVideoByDefault

    this.checkIfTimestamp()
    this.initializePlaybackRate()
    this.initializeVideoQuality()
  },
  mounted: function () {
    connectionEvents.addEventListener('change', this.handleDownloadConnectionChange)
    connectionEvents.addEventListener('waiting', this.updateWaitingOrigins)
    this.isOffline = getConnectionState() === 'offline'
    this.waitingOrigins = getWaitingOrigins()
    this.shortsNavigation.addListeners()
    window.addEventListener('resize', this.updateShortsViewportHeight)
    window.addEventListener('resize', this.updateTheatreLayoutAvailability)
    document.addEventListener('visibilitychange', this.handleAppVisibilityChange)
    if (process.env.IS_CAPACITOR && !process.env.IS_IOS) {
      // Recents keeps the app visible until a swipe there ends it.
      window.addEventListener('opentubex:android-window-blur', this.saveBeforeAppHides)
    }
    if (process.env.IS_IOS) {
      // The native scene events can arrive after WebKit's visibilitychange.
      window.addEventListener('opentubex:enter-background', this.handleAppVisibilityChange)
      window.addEventListener('opentubex:enter-foreground', this.handleAppVisibilityChange)
    }
    this.removeTabLifecycle = this.tabLifecycle?.register(this.tabId, {
      activate: this.activateWatchRuntime,
      deactivate: this.deactivateWatchRuntime,
      beforeNavigate: this.cleanupWatchRuntime,
      beforeReload: this.cleanupWatchRuntime,
      beforeDispose: this.cleanupWatchRuntime
    })
    this.syncMediaSessionSkipHandlers()
    this.removeLiveReminderUpdatedListener = liveReminder.onUpdated((videoId, scheduled) => {
      if (videoId === this.videoId) {
        this.liveReminderActive = scheduled
      }
    })
    this.removeVideoMetadataCacheClearedListener = window.ftElectron?.videoMetadataCache?.onCleared?.(() => {
      this.videoMetadataHistory = null
    }) ?? null
    // Cached Shorts have signed stream URLs that were issued to the previous IP address
    this.removeIpBlockRecoveryScriptFinishedListener = window.ftElectron?.onIpBlockRecoveryScriptFinished?.(() => {
      this.shortsPlaybackCache.clearEntries()
    }) ?? null
    this.onMountedDependOnLocalStateLoading()
  },
  updated: function () {
    // A player that replaced the skeleton mid-swipe starts at the Short's place.
    this.shortsNavigation?.followSwipe()
    if (this.$refs.errorContainer) {
      requestAnimationFrame(() => this.clampShortsErrorScroll())
    }
    const rail = this.$refs.shortsActionRail
    if (!rail?.scrollTop) return
    const contentEnd = rail.querySelector(':scope > .shortsSoundThumbnail, :scope > .shortsSkeletonSound') ??
      [...rail.querySelectorAll(':scope > .shortsAction')].at(-1) ?? null
    if (isOverlayScrollTopOutOfBounds(rail, contentEnd)) clampOverlayScrollTop(rail, contentEnd)
  },
  beforeUnmount: function () {
    // A load still in progress must not go on after the tab closes, and a
    // player still waiting for its turn must leave the queue
    this.videoLoadGeneration++
    this.backgroundPlaybackTurnController?.abort()
    this.playbackStartGate?.cancel()
    this.releasePlaybackStartup?.()
    clearTimeout(this.secondaryContentTimer)
    keepTabLoaded(this.tabId, 'casting', false)
    this.releaseAmbientModeClass?.()
    this.releaseAmbientModeClass = null
    connectionEvents.removeEventListener('change', this.handleDownloadConnectionChange)
    connectionEvents.removeEventListener('waiting', this.updateWaitingOrigins)
    clearTimeout(this.downloadedPlaybackFallbackTimer)
    this.cancelPlaybackNetworkWait()
    this.shortsNavigation.removeListeners()
    window.removeEventListener('resize', this.updateShortsViewportHeight)
    window.removeEventListener('resize', this.updateTheatreLayoutAvailability)
    document.removeEventListener('visibilitychange', this.handleAppVisibilityChange)
    window.removeEventListener('opentubex:android-window-blur', this.saveBeforeAppHides)
    window.removeEventListener('opentubex:enter-background', this.handleAppVisibilityChange)
    window.removeEventListener('opentubex:enter-foreground', this.handleAppVisibilityChange)
    this.layoutAnimator.cancel()
    this.clearLiveReminderStartTimer()
    this.removeLiveReminderUpdatedListener?.()
    this.removeLiveReminderUpdatedListener = null
    this.removeVideoMetadataCacheClearedListener?.()
    this.removeVideoMetadataCacheClearedListener = null
    this.removeIpBlockRecoveryScriptFinishedListener?.()
    this.removeIpBlockRecoveryScriptFinishedListener = null
    if ('mediaSession' in navigator) {
      tabMediaCoordinator.setActionHandlers(this.tabId ?? 'web', 'playlist', {})
    }
    this.deactivateWatchRuntime()
    // When a logical-tab lifecycle is registered, its beforeDispose hook drives
    // cleanupWatchRuntime before this component unmounts. Without one (e.g. the
    // web build), beforeDispose never fires, so run the same teardown here so the
    // beforeunload handlers, watch progress, and player are still disposed.
    const lifecycleHandledDisposal = this.removeTabLifecycle != null
    this.removeTabLifecycle?.()
    this.removeTabLifecycle = null
    if (!lifecycleHandledDisposal) {
      this.cleanupWatchRuntime()
    }
  },
  unmounted: function () {
    // The player hands Android rotation fullscreen over during unmount.
    releaseAndroidRotationFullscreenHandoff(this.$el)
  },
  methods: {
    openPhonePanel(panel) {
      this.mobilePanel = panel
      if (panel === 'chapters') this.showSidebarChapters = true
      if (panel === 'transcript') this.showTranscript = true
      if (panel === 'chat') this.liveChatOpen = true
    },
    openShortsPhonePanel(panel) {
      if (!this.shortsPhonePanelsEnabled) return
      this.shortsMetadataOpen = false
      this.shortsCommentsOpen = false
      if (panel !== 'transcript') this.showTranscript = false
      if (panel !== 'sponsorBlock' && this.showSidebarSponsorBlock) this.closeSidebarSponsorBlock()
      if (panel === 'sponsorBlock' && !this.showSidebarSponsorBlock) this.$refs.player?.toggleSponsorBlockInfo()
      this.openPhonePanel(panel)
      if (panel === 'comments') this.shortsCommentsOpen = true
      if (panel === 'metadata') this.shortsMetadataOpen = true
    },
    closeShortsPhonePanel() {
      if (this.mobilePanel === 'sponsorBlock') this.closeSidebarSponsorBlock()
      if (this.mobilePanel === 'transcript') this.closeTranscript()
      this.shortsMetadataOpen = false
      this.shortsCommentsOpen = false
      this.mobilePanel = null
    },
    updateWaitingOrigins({ detail }) {
      this.waitingOrigins = detail
    },
    async retryConnection() {
      if (this.retryingConnection) return
      this.retryingConnection = true
      try {
        // A failure can come back at once, so keep the spinner long enough to notice
        await Promise.all([retryWaitingRequests(), new Promise(resolve => setTimeout(resolve, 1000))])
      } finally {
        this.retryingConnection = false
      }
    },
    handleDownloadConnectionChange({ detail }) {
      this.isOffline = detail === 'offline'
      if (this.isOffline && !this.watchingPlaylist) {
        // The recommended video that the countdown would open needs the internet.
        if (this.playNextTimeout) this.stopAfterVideoEnded()
        this.abortAutoplayCountdown(true)
      }
      if (detail !== 'offline' && this.downloadedPlaybackWithoutMetadata && !this.downloadedMetadataLoading) {
        this.downloadedMetadataLoading = true
        const loadGeneration = ++this.videoLoadGeneration
        const load = !process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(this.backendPreference)
          ? this.getVideoInformationInvidious(loadGeneration, true)
          : this.getVideoInformationLocal(loadGeneration, true)
        Promise.resolve(load).finally(() => {
          if (loadGeneration === this.videoLoadGeneration) this.downloadedMetadataLoading = false
        })
      }
      if (detail !== 'offline' || !this.isLoading || this.localFilePlayback) return
      if (this.finishDownloadedPlaybackWithoutMetadata()) {
        // Ignore metadata responses that arrive after switching to the local file.
        this.videoLoadGeneration++
      }
    },
    handleUpcomingPlaylistVideosChange(videos) {
      this.upcomingPlaylistVideos = Array.isArray(videos) ? videos : []
      if (this.waitingForPlaylistContinuation && (this.upcomingPlaylistVideos.length > 0 ||
        this.$refs.watchVideoPlaylist?.isFetchingPlaylistContinuation === false)) {
        this.waitingForPlaylistContinuation = false
        this.handleVideoEnded()
      }
    },
    preloadUpcomingYtDlpPlaybackSources(videoIds) {
      if (videoIds.length === 0) return

      preloadYtDlpPlaybackSources(videoIds, {
        concurrency: this.$store.getters.getYtDlpPreloadConcurrency,
        loadSource: videoId => getYtDlpPlaybackSource(
          videoId,
          this.ytDlpPlaybackCacheKey,
          this.alwaysUseYtDlpPlaybackCookies,
          false,
          true,
          false,
          false,
          !this.isIncognitoTab
        )
      }).catch(error => {
        console.warn('Could not preload upcoming yt-dlp playback sources', error)
      })
    },
    getShortsExtractionKey(videoId, backend = this.backendPreference) {
      return JSON.stringify([
        backend,
        usesInvidiousApi(backend) ? this.apiServerUrl : '',
        // Proxying decides whether the stream URLs point at the server or at YouTube
        backend === 'yattee' && this.$store.getters.getYatteeProxyVideos,
        backend === 'local' && process.env.IS_CAPACITOR && this.isYtDlpPlaybackRequested(),
        backend === 'local' && this.$store.getters.getBuiltInStreams,
        videoId,
      ])
    },
    getShortsVideoInformation(videoId, backend = this.backendPreference, reloadPlaybackContext = undefined) {
      const useYtDlp = this.isYtDlpPlaybackRequested()
      const key = this.getShortsExtractionKey(videoId, backend)
      if (reloadPlaybackContext) this.shortsPlaybackCache.delete(key)
      return this.shortsPlaybackCache.get(key, () => {
        if (usesInvidiousApi(backend)) {
          return invidiousGetVideoInformation(videoId).then(result => {
            if (result.error) throw new Error(result.error)
            return result
          })
        }
        return getLocalVideoInfo(videoId, {
          reloadPlaybackContext,
          lateWatchNext: true,
          useYouTubeAccount: videoId === this.youTubeAccountPlaybackVideoId,
          shouldGeneratePoToken: () => !process.env.IS_CAPACITOR || !useYtDlp,
          // Preloaded Shorts don't compete with the one that starts
          afterPlaybackStarts: videoId === this.videoId ? this.getAfterPlaybackStarts() : undefined,
          // Only the Short that starts prefetches its media
          startTime: videoId === this.videoId ? this.getFeedShortStartTime(videoId) : undefined,
        }).then(result => {
          if (result.watchPageIpBlocked || result.info?.playability_status?.status !== 'OK') {
            // Recovery and opening a preloaded failure require fresh metadata.
            this.shortsPlaybackCache.delete(key)
          }
          return result
        })
      })
    },
    /**
     * Where a Short opened from the feed starts: where the viewer left it,
     * not its history position.
     * @param {string} videoId
     * @returns {number | undefined} undefined outside the feed
     */
    getFeedShortStartTime(videoId) {
      if (!this.tabRoute.query.shortSource) return undefined
      return this.musicMode ? 0 : this.shortsPlaybackCache.getPosition(videoId)
    },
    async preloadShortsPlaybackWindow() {
      const generation = ++this.shortsPreloadGeneration
      const { previous, next } = this.shortsPlaybackWindow
      const visitedPrevious = previous.filter(id => this.shortsPlaybackCache.hasPosition(id))
      const nearby = [...new Set([...next, ...visitedPrevious.reverse()])]
      const videoIds = [...new Set([...previous, this.videoId, ...next])]
      this.shortsPlaybackCache.retain(
        this.customShortsPlayerActive ? videoIds.map(id => this.getShortsExtractionKey(id)) : [],
        this.customShortsPlayerActive ? videoIds : []
      )
      if (!this.customShortsPlayerActive || nearby.length === 0) return

      await initializeNetworkRecovery().ready
      if (generation !== this.shortsPreloadGeneration || getConnectionState() === 'offline') return

      // Metadata extraction is needed for both playback engines. Two workers
      // keep the next Short close without flooding the local or Invidious API.
      let nextIndex = 0
      const worker = async () => {
        while (nextIndex < nearby.length && generation === this.shortsPreloadGeneration) {
          const videoId = nearby[nextIndex++]
          try {
            await this.getShortsVideoInformation(videoId)
          } catch (error) {
            console.warn(`Could not preload Short ${videoId}`, error)
          }
        }
      }
      const metadataPreload = Promise.all([worker(), worker()])

      if (supportsYtDlp && this.videoPlaybackEngine === 'yt-dlp') {
        this.preloadUpcomingYtDlpPlaybackSources(nearby)
      } else if (next.length > 0 && this.backendPreference === 'local' && !this.isYtDlpPlaybackRequested()) {
        // Swiping to the next Short shows its video right away instead of its
        // thumbnail while its first segments load. They load once this Short
        // plays, so they don't delay its start.
        const upcoming = next[0]
        this.getAfterPlaybackStarts()().then(() => {
          if (generation === this.shortsPreloadGeneration) {
            prefetchLocalVideoStreams(upcoming, { warmConnection: false, startTime: this.getFeedShortStartTime(upcoming) })
          }
        })
      }
      await metadataPreload
    },
    /**
     * Shows when an upcoming premiere or live stream starts.
     * @param {Date | null | undefined} startDate
     * @param {number} loadGeneration
     * @param {string} videoId
     */
    setUpcomingStart: function (startDate, loadGeneration, videoId) {
      if (!startDate) {
        this.upcomingTimestamp = null
        this.upcomingTimeLeft = null
        this.premiereDate = undefined
        this.scheduleLiveReminderStartInvalidation()
        return
      }

      const now = new Date()
      this.premiereDate = startDate
      this.updateUpcomingTimestamp()

      let upcomingTimeLeft = startDate - now

      // Convert from ms to second to minute
      upcomingTimeLeft = (upcomingTimeLeft / 1000) / 60
      let timeUnit = 'minute'

      // Youtube switches to showing time left in minutes at 120 minutes remaining
      if (upcomingTimeLeft > 120) {
        upcomingTimeLeft /= 60
        timeUnit = 'hour'
      }

      if (timeUnit === 'hour' && upcomingTimeLeft > 24) {
        upcomingTimeLeft /= 24
        timeUnit = 'day'
      }

      // Value after decimal not to be displayed
      // e.g. > 2 days = display as `2 days`
      upcomingTimeLeft = Math.floor(upcomingTimeLeft)

      // Displays when less than a minute remains
      // Looks better than `Premieres in x seconds`
      if (upcomingTimeLeft < 1) {
        this.upcomingTimeLeft = this.t('Video.Published.In less than a minute').toLowerCase()
      } else {
        // TODO a I18n entry for time format might be needed here
        this.upcomingTimeLeft = new Intl.RelativeTimeFormat(this.currentLocale).format(upcomingTimeLeft, timeUnit)
      }

      this.scheduleLiveReminderStartInvalidation()
      this.syncLiveReminder(loadGeneration, videoId).catch(error => {
        console.error('Failed to load live stream reminder', error)
      })
    },
    updateUpcomingTimestamp: function () {
      if (!(this.premiereDate instanceof Date)) return

      const dateOptions = {
        month: 'long',
        day: 'numeric',
      }
      if (new Date().getFullYear() < this.premiereDate.getFullYear()) {
        dateOptions.year = 'numeric'
      }

      this.upcomingTimestamp = formatDateTime(
        this.premiereDate,
        this.currentLocale,
        this.dateFormatPreference,
        dateOptions,
        { hour: 'numeric', minute: '2-digit' },
        this.timeFormatPreference
      )
    },
    async updateVideoMetadataCache() {
      if (
        !this.enableVideoMetadataCache ||
        this.isLoading ||
        // The /next data can localize the title and description
        this.watchNextPending ||
        this.videoMetadataIncomplete ||
        !this.hasResolvedVideoTitle ||
        (this.localFilePlayback && !this.channelId) ||
        typeof window.ftElectron?.videoMetadataCache?.update !== 'function'
      ) {
        return
      }

      const loadGeneration = this.videoLoadGeneration
      const videoId = this.videoId
      // The local API's description is HTML, Invidious sends its HTML separately.
      const texts = this.videoMetadataTexts ?? (this.videoDescriptionHtml === ''
        ? { description: getDescriptionText(this.videoDescription ?? ''), descriptionHtml: this.videoDescription ?? '' }
        : { description: this.videoDescription ?? '' })

      try {
        const history = await window.ftElectron.videoMetadataCache.update({
          videoId,
          // The history tracks the creator's edits, so it keeps the original
          // title and description, not YouTube's translation of them.
          title: texts.title || this.videoTitle,
          description: texts.description,
          descriptionHtml: texts.descriptionHtml,
          localizedTitle: texts.localizedTitle,
          localizedDescription: texts.localizedDescriptionHtml === undefined ? undefined : getDescriptionText(texts.localizedDescriptionHtml),
          localizedDescriptionHtml: texts.localizedDescriptionHtml,
          thumbnailUrl: this.thumbnail ?? '',
          observedAt: Date.now()
        })

        if (
          this.isCurrentVideoLoad(loadGeneration, videoId) &&
          this.enableVideoMetadataCache
        ) {
          this.videoMetadataHistory = history
        }
      } catch (error) {
        console.error('Failed to update the video metadata cache', error)
      }
    },

    clearLiveReminderStartTimer() {
      if (this.liveReminderStartTimer !== null) {
        clearTimeout(this.liveReminderStartTimer)
        this.liveReminderStartTimer = null
      }
    },
    scheduleLiveReminderStartInvalidation() {
      this.clearLiveReminderStartTimer()
      const now = Date.now()
      this.liveReminderNow = now
      if (!(this.premiereDate instanceof Date)) return

      const delay = this.premiereDate.getTime() - now
      if (delay <= 0) return

      this.liveReminderStartTimer = setTimeout(() => {
        this.liveReminderStartTimer = null
        this.scheduleLiveReminderStartInvalidation()
      }, Math.min(delay + 1, MAX_TIMEOUT_DELAY))
    },
    getLiveReminderPayload() {
      return {
        videoId: this.videoId,
        startTimestamp: this.premiereDate.getTime(),
        notificationTitle: this.t('Video.Scheduled video starting'),
        notificationBody: this.t('Video.Live notification body', { videoTitle: this.videoTitle }),
        ...withThumbnail(this.videoId)
      }
    },
    async syncLiveReminder(loadGeneration, videoId) {
      if (!this.canToggleLiveReminder) return

      const startTimestamp = this.premiereDate.getTime()
      const reminder = await liveReminder.get(videoId)
      if (
        !this.isCurrentVideoLoad(loadGeneration, videoId) ||
        !(this.premiereDate instanceof Date) ||
        this.premiereDate.getTime() !== startTimestamp
      ) {
        return
      }

      if (reminder && reminder.startTimestamp !== startTimestamp) {
        const scheduled = await liveReminder.schedule(this.getLiveReminderPayload())
        if (
          !this.isCurrentVideoLoad(loadGeneration, videoId) ||
          !(this.premiereDate instanceof Date) ||
          this.premiereDate.getTime() !== startTimestamp
        ) {
          return
        }
        this.liveReminderActive = scheduled
      } else {
        this.liveReminderActive = reminder !== null
      }
    },
    async toggleLiveReminder() {
      if (this.liveReminderLoading || !this.canToggleLiveReminder) return

      const videoId = this.videoId
      this.liveReminderLoading = true
      try {
        if (this.liveReminderActive) {
          await liveReminder.cancel(videoId)
          if (videoId !== this.videoId) return
          this.liveReminderActive = false
          this.showTabToast({
            message: this.t('Video.Notification cancelled'),
            icon: ['fas', 'calendar-days']
          })
        } else {
          const scheduled = await liveReminder.schedule(this.getLiveReminderPayload())
          if (videoId !== this.videoId) return
          this.liveReminderActive = scheduled
          this.showTabToast({
            message: scheduled
              ? this.t('Video.Notification enabled')
              : this.t('Video.Notification unavailable'),
            icon: scheduled ? ['fas', 'calendar-days'] : ['fas', 'circle-exclamation']
          })
        }
      } catch (error) {
        console.error('Failed to update live stream reminder', error)
        if (videoId === this.videoId) {
          this.showTabToast({
            message: this.t('Video.Notification unavailable'),
            icon: ['fas', 'circle-exclamation']
          })
        }
      } finally {
        if (videoId === this.videoId) {
          this.liveReminderLoading = false
        }
      }
    },
    updateTheatreLayoutAvailability() {
      this.theatreLayoutAvailable = isTheatreLayoutAvailable(this.$store)
    },
    updateShortsViewportHeight() {
      this.shortsNavigation.resetSwipe()
      this.shortsViewportHeight = getViewportHeight()
      requestAnimationFrame(() => this.clampShortsErrorScroll())
      if (this.shortsAuxPanelOpen) {
        this.clampShortsAuxPanelScroll()
      }
    },
    clampShortsErrorScroll() {
      const container = this.$refs.errorContainer
      if (!container) return
      const content = container.querySelector('.errorWrapper')
      // A shorter error can leave the offset past the end of its content.
      clampOverlayScrollTop(container, content)
    },
    /** @param {{ panel: import('../../components/FtShakaVideoPlayer/opentubex/dockedPanels').DockedPanel, open: boolean, target: HTMLElement | null, presentationActive?: boolean }} change */
    handleDockPanelChange({ panel, ...change }) {
      // A dock reports its close once it has slid out, which can be after a
      // retained Short was swiped away and the next one opened the same dock.
      const currentTarget = this[`fullscreen${panel[0].toUpperCase()}${panel.slice(1)}Target`]
      if (!change.open && change.target && currentTarget && change.target !== currentTarget) return

      const handlers = {
        metadata: this.handleFullscreenMetadataChange,
        transcript: this.handleFullscreenTranscriptChange,
        sponsorBlock: this.handleFullscreenSponsorBlockChange,
        comments: this.handleFullscreenCommentsChange,
        liveChat: this.handleFullscreenLiveChatChange,
        playlist: this.handleFullscreenPlaylistChange,
        queue: this.handleFullscreenQueueChange,
        recommendations: this.handleFullscreenRecommendationsChange,
      }
      handlers[panel]?.(change)
    },
    handleFullscreenMetadataChange({ open, target, presentationActive = false }) {
      const wasOpen = this.fullscreenMetadataOpen
      this.fullscreenMetadataTarget = target
      this.fullscreenMetadataOpen = open && target !== null

      if (this.customShortsPlayerActive && presentationActive) {
        this.shortsMetadataOpen = this.fullscreenMetadataOpen
        this.clampShortsAuxPanelScroll()
      }

      if (this.fullscreenMetadataOpen) {
        this.$nextTick(() => {
          if (!wasOpen) restoreOverlayScrollTop(target, 0)
          // Portrait fullscreen presents one bottom sheet at a time.
          if (this.portraitLayout) return
          if (this.showTranscript && !this.fullscreenTranscriptOpen) {
            this.$refs.player?.setFullscreenTranscript(true)
          }
          if (this.showSidebarSponsorBlock && !this.fullscreenSponsorBlockOpen) {
            this.$refs.player?.setFullscreenSponsorBlock(true)
          }
        })
      }
    },
    toggleFullscreenMetadata() {
      this.$refs.player?.setFullscreenMetadata(!this.fullscreenMetadataOpen)
    },
    handleFullscreenTranscriptChange({ open, target }) {
      this.fullscreenTranscriptTarget = target
      this.fullscreenTranscriptOpen = open && target !== null
    },
    handleFullscreenSponsorBlockChange({ open, target }) {
      this.fullscreenSponsorBlockTarget = target
      this.fullscreenSponsorBlockOpen = open && target !== null
    },
    handleFullscreenCommentsChange({ open, target }) {
      this.fullscreenCommentsTarget = open ? target : null
      this.fullscreenCommentsOpen = open && target !== null
    },
    handleFullscreenLiveChatChange({ open, target }) {
      this.fullscreenLiveChatTarget = open ? target : null
      this.fullscreenLiveChatOpen = open && target !== null
      if (this.fullscreenLiveChatOpen) {
        this.liveChatOpen = true
      }
    },
    closeFullscreenLiveChat() {
      this.$refs.player?.closeFullscreenLiveChat()
    },
    closeLiveChat() {
      this.mobilePanel = null
      this.liveChatOpen = false
      this.closeFullscreenLiveChat()
    },
    toggleLiveChat() {
      if (this.phonePanelsEnabled) {
        this.openPhonePanel('chat')
        return
      }
      if (this.liveChatOpen) {
        this.closeLiveChat()
      } else {
        this.liveChatOpen = true
      }
    },
    closeFullscreenComments() {
      this.mobilePanel = null
      if (this.fullscreenCommentsOpen) {
        this.$refs.player?.closeFullscreenComments()
        return
      }
      this.shortsCommentsOpen = false
    },
    openVideoDownloadPrompt() {
      if (this.downloadAvailable) this.showDownloadPrompt = true
    },
    handleFullscreenQueueChange({ open, target }) {
      const queue = this.$refs.watchVideoQueue
      const sourceLayout = this.fullscreenQueueOpen ? 'fullscreen' : 'sidebar'
      const destinationLayout = open && target !== null ? 'fullscreen' : 'sidebar'
      this.queueScrollPositions[sourceLayout] = queue?.getScrollTop() ?? 0
      this.fullscreenQueueTarget = target
      this.fullscreenQueueOpen = open && target !== null
      this.$nextTick(() => queue?.restoreScrollTop(this.queueScrollPositions[destinationLayout]))
    },
    closeFullscreenQueue() {
      this.$refs.player?.closeFullscreenQueue()
    },
    handleFullscreenRecommendationsChange({ open, target }) {
      const recommendations = this.$refs.watchVideoRecommendations
      if (this.fullscreenRecommendationsOpen) this.recommendationsScrollTop = recommendations?.getScrollTop() ?? 0
      this.fullscreenRecommendationsTarget = target
      this.fullscreenRecommendationsOpen = open && target !== null
      if (this.fullscreenRecommendationsOpen) {
        this.$nextTick(() => recommendations?.restoreScrollTop(this.recommendationsScrollTop))
      }
    },
    closeFullscreenRecommendations() {
      this.$refs.player?.closeFullscreenRecommendations()
    },
    handleFullscreenPlaylistChange({ open, target }) {
      const playlist = this.$refs.watchVideoPlaylist
      const sourceLayout = this.fullscreenPlaylistOpen ? 'fullscreen' : 'sidebar'
      const destinationLayout = open && target !== null ? 'fullscreen' : 'sidebar'

      this.playlistScrollPositions[sourceLayout] = playlist?.getScrollPosition() ?? null
      this.fullscreenPlaylistTarget = target
      this.fullscreenPlaylistOpen = open && target !== null
      this.$nextTick(() => {
        const position = this.playlistScrollPositions[destinationLayout]
        if (position == null) {
          playlist?.centerCurrentVideo()
        } else {
          playlist?.restoreScrollPosition(position)
        }
      })
    },
    async toggleCurrentVideoQuickBookmarked() {
      if (!this.isQuickBookmarkEnabled) { return }

      const playlistName = this.quickBookmarkPlaylist.playlistName

      if (this.isCurrentVideoQuickBookmarked) {
        const removed = await this.$store.dispatch('removeVideo', {
          _id: this.quickBookmarkPlaylist._id,
          videoId: this.videoId
        })
        showToast({
          message: removed
            ? this.$t('Video.Video has been removed from {playlistName}', { playlistName })
            : this.$t('Video.There was a problem removing the video from {playlistName}', { playlistName }),
          image: this.toastThumbnail,
          icon: removed ? ['fas', 'trash'] : ['fas', 'circle-exclamation'],
        })
        return
      }

      const saved = await this.$store.dispatch('addVideo', {
        _id: this.quickBookmarkPlaylist._id,
        videoData: { ...this.addToPlaylistVideoData }
      })
      showToast({
        message: saved
          ? this.$t('Video.Video has been saved to {playlistName}', { playlistName })
          : this.$t('Video.There was a problem saving the video to {playlistName}', { playlistName }),
        image: this.toastThumbnail,
        icon: saved ? ['fas', 'bookmark'] : ['fas', 'circle-exclamation'],
      })
    },
    handleChaptersOverlayChange(open) {
      if (this.phonePanelsEnabled) {
        this.mobilePanel = open ? 'chapters' : (this.mobilePanel === 'chapters' ? null : this.mobilePanel)
      }
      this.showSidebarChapters = open
    },
    handleChapterThumbnailsChange(thumbnails) {
      this.videoChapterThumbnails = thumbnails
    },
    handleSponsorBlockInfoChange({
      open,
      loading,
      pendingUuid,
      segments,
      submissionEnabled,
      contributionStats,
      contributionStatsError,
      contributionStatsLoaded,
      contributionStatsLoading,
    }) {
      if (!open && this.mobilePanel === 'sponsorBlock') this.mobilePanel = null
      if (open && !this.showSidebarSponsorBlock && this.phonePanelsEnabled) this.mobilePanel = 'sponsorBlock'
      this.showSidebarSponsorBlock = open
      this.sponsorBlockInfoLoading = loading
      this.sponsorBlockInfoPendingUuid = pendingUuid
      this.sponsorBlockInfoSegments = segments
      this.sponsorBlockInfoSubmissionEnabled = submissionEnabled
      this.sponsorBlockContributionStats = contributionStats
      this.sponsorBlockContributionStatsError = contributionStatsError
      this.sponsorBlockContributionStatsLoaded = contributionStatsLoaded
      this.sponsorBlockContributionStatsLoading = contributionStatsLoading

      if (!open && this.customShortsPlayerActive) {
        this.clampShortsAuxPanelScroll()
      }

      if (open && this.fullscreenMetadataOpen && !this.fullscreenSponsorBlockOpen) {
        this.$nextTick(() => this.$refs.player?.setFullscreenSponsorBlock(true))
      } else if (!open && this.fullscreenSponsorBlockOpen) {
        this.$refs.player?.closeFullscreenSponsorBlock()
      }
    },
    closeSidebarSponsorBlock() {
      if (this.mobilePanel === 'sponsorBlock') this.mobilePanel = null
      this.$refs.player?.closeSponsorBlockInfo()
    },
    toggleSponsorBlockInfo() {
      if (this.shortsPhonePanelsEnabled) {
        if (this.mobilePanel === 'sponsorBlock') this.closeShortsPhonePanel()
        else this.openShortsPhonePanel('sponsorBlock')
        return
      }
      if (this.phonePanelsEnabled && this.showSidebarSponsorBlock && this.mobilePanel !== 'sponsorBlock') {
        this.mobilePanel = 'sponsorBlock'
        return
      }
      if (this.customShortsPlayerActive && !this.showSidebarSponsorBlock) {
        this.resetShortsAuxPanelScroll()
        this.shortsMetadataOpen = false
        if (this.showTranscript) {
          this.closeTranscript()
        }
        this.closeShortsComments()
      }
      this.$refs.player?.toggleSponsorBlockInfo()
    },
    toggleTranscript() {
      if (this.shortsPhonePanelsEnabled) {
        if (this.mobilePanel === 'transcript') this.closeShortsPhonePanel()
        else this.openShortsPhonePanel('transcript')
        return
      }
      if (this.phonePanelsEnabled) {
        this.openPhonePanel('transcript')
        return
      }
      if (!this.transcriptAvailable) {
        return
      }

      if (this.customShortsPlayerActive && !this.showTranscript) {
        this.resetShortsAuxPanelScroll()
        this.shortsMetadataOpen = false
        if (this.showSidebarSponsorBlock) {
          this.closeSidebarSponsorBlock()
        }
        this.closeShortsComments()
      }
      this.showTranscript = !this.showTranscript
      if (this.showTranscript && this.fullscreenMetadataOpen) {
        this.$nextTick(() => this.$refs.player?.setFullscreenTranscript(true))
      } else if (!this.showTranscript) {
        this.$refs.player?.dismissFullscreenTranscript()
        this.clampShortsAuxPanelScroll()
      }
    },
    closeTranscript() {
      // Leave another open phone panel, such as the comments, in place.
      if (this.mobilePanel === 'transcript') this.mobilePanel = null
      this.showTranscript = false
      this.$refs.player?.dismissFullscreenTranscript()
      this.clampShortsAuxPanelScroll()
    },
    closeShortsComments() {
      this.shortsCommentsOpen = false
    },
    toggleShortsMetadata() {
      if (this.shortsPhonePanelsEnabled) {
        if (this.mobilePanel === 'metadata') this.closeShortsPhonePanel()
        else this.openShortsPhonePanel('metadata')
        return
      }
      const shouldOpen = this.$refs.player?.reopenClosingDockPanel('metadata') || !this.shortsMetadataOpen
      if (shouldOpen) {
        this.resetShortsAuxPanelScroll()
      }
      this.shortsMetadataOpen = shouldOpen

      if (!shouldOpen) {
        this.clampShortsAuxPanelScroll()
      }

      if (shouldOpen) {
        if (this.showTranscript) {
          this.closeTranscript()
        }
        if (this.showSidebarSponsorBlock) {
          this.closeSidebarSponsorBlock()
        }
        this.closeShortsComments()
      }
    },
    resetShortsAuxPanelScroll() {
      const target = this.$refs.shortsAuxPanelTarget
      if (target != null) {
        restoreOverlayScrollTop(target, 0)
        this.$nextTick(() => {
          requestAnimationFrame(() => restoreOverlayScrollTop(target, 0))
        })
      }
    },
    clampShortsAuxPanelScroll() {
      this.$nextTick(() => {
        requestAnimationFrame(() => {
          const target = this.$refs.shortsAuxPanelTarget
          const content = this.$refs.shortsAuxPanelContentEnd
          if (target != null && content != null) {
            clampOverlayScrollTop(target, content)
          }
        })
      })
    },
    closeFullscreenPlaylist() {
      if (this.mobilePanel === 'playlist') this.mobilePanel = null
      this.$refs.player?.closeFullscreenPlaylist()
    },
    refreshSponsorBlockInfo() {
      this.$refs.player?.refreshSponsorBlockInfo()
    },
    voteOnSponsorBlockInfoSegment(uuid, vote) {
      this.$refs.player?.voteOnSponsorBlockInfoSegment(uuid, vote)
    },
    changeSponsorBlockInfoSegmentCategory(uuid, category) {
      this.$refs.player?.changeSponsorBlockInfoSegmentCategory(uuid, category)
    },
    copyAndDownvoteSponsorBlockInfoSegment(uuid) {
      this.$refs.player?.copyAndDownvoteSponsorBlockInfoSegment(uuid)
    },
    skipSponsorBlockInfoSegment(uuid) {
      this.$refs.player?.skipSponsorBlockInfoSegment(uuid)
    },
    closeSidebarChapters() {
      this.mobilePanel = null
      this.showSidebarChapters = false
    },
    copyChapterTimestamp(startSeconds) {
      this.$refs.player?.copyChapterTimestamp(startSeconds)
    },
    toggleTheatreMode() {
      this.theatreModeToggledManually = true
      return this.layoutAnimator.animate(this.$refs.videoLayout, () => {
        this.useTheatreMode = !this.useTheatreMode
      })
    },

    /**
     * Lets a hidden tab mount its player only after other hidden tabs have
     * started their videos, so a tab the user switches to doesn't compete with
     * all of them. Their video details still load right away, so many tabs
     * opened at once don't wait for each other's players.
     * Showing the tab, a newer load or closing the tab stops the wait.
     */
    async waitForBackgroundPlaybackTurn() {
      this.backgroundPlaybackTurnController?.abort()
      const controller = new AbortController()
      this.backgroundPlaybackTurnController = controller
      this.waitingForBackgroundPlaybackTurn = true
      await waitForBackgroundPlaybackTurn(this.tabId, controller.signal)
      if (this.backgroundPlaybackTurnController === controller) {
        this.backgroundPlaybackTurnController = null
        this.waitingForBackgroundPlaybackTurn = false
      }
    },

    /**
     * Sets the format for a new video. Play in Background starts it, and the
     * videos that follow it, with audio only, and plays it even where videos
     * do not autoplay.
     *
     * @returns {boolean} whether Play in Background started this video
     */
    applyBackgroundStart() {
      const backgroundStart = this.watchNavigation?.takeBackgroundStart?.(this.tabRoute.fullPath) === true
      const format = backgroundStart || this.watchNavigation?.audioOnlySession?.value === true
        ? 'audio'
        : this.defaultVideoFormat
      // A video that starts in the background also plays audio until the app is visible.
      this.formatBeforeBackground = this.formatBeforeBackground !== null && format !== 'audio' && isAppInBackground() ? format : null
      this.activeFormat = this.formatBeforeBackground === null ? format : 'audio'
      if (backgroundStart) {
        this.queuedPlaybackVideoId = this.tabRoute.params.id
        // The user chose to play it in the mini player, unlike a background tab.
        this.hasBeenPresented = true
      }
      return backgroundStart
    },

    /**
     * Plays audio formats while the app is in the background or the screen
     * is off, where nobody can see the video, if the user enabled it.
     * Picture-in-Picture keeps the video: Android keeps the app visible, and
     * iOS shows it while the app is hidden. iOS switches when the native scene
     * enters the background, before WebKit pauses video there, and not for
     * overlays such as Control Center that only make the app inactive.
     */
    switchToAudioInBackground() {
      if (!process.env.IS_CAPACITOR || !isAppInBackground() || this.formatBeforeBackground !== null ||
        !this.$store.getters.getSwitchToAudioInBackground ||
        // Playback pauses in the background without it.
        !this.$store.getters.getContinuePlaybackWhenScreenIsLocked ||
        this.activeFormat === 'audio' || !this.audioFormatAvailable || this.castingActive ||
        !this.videoPlaying || !this.isPlaybackPresented() || this.$refs.player?.isInPictureInPicture()) return
      this.formatBeforeBackground = this.activeFormat
      this.activeFormat = 'audio'
    },

    handleAppVisibilityChange() {
      if (isAppInBackground()) {
        // Before switching formats, which tears down the player
        this.saveBeforeAppHides()
        this.switchToAudioInBackground()
        return
      }
      const format = this.formatBeforeBackground
      if (format === null) return
      this.formatBeforeBackground = null
      // Keep audio that Play in Background chose, or a format chosen since.
      if (this.activeFormat !== 'audio' || this.watchNavigation?.audioOnlySession?.value === true) return
      if (format === 'legacy' && this.legacyFormatAvailable) {
        this.enableLegacyFormat()
      } else {
        this.enableDashFormat()
      }
    },

    /**
     * Starts the videos of user playlists set to play audio only with audio
     * formats. Runs after `checkIfPlaylist`, which needs the user playlists.
     */
    applyPlaylistAudioOnly() {
      if (this.selectedUserPlaylist?.audioOnly !== true) return
      // Audio formats keep playing once the app returns to the foreground.
      this.formatBeforeBackground = null
      this.activeFormat = 'audio'
    },

    /** Plays the current video with audio only, as Play in Background does. */
    resumeInBackground() {
      // Play first: a format switch restores the paused state it started from.
      this.$refs.player?.play()?.catch(() => {})
      if (this.audioFormatAvailable) this.activeFormat = 'audio'
    },

    activateWatchRuntime() {
      if (this.isTabPresented === false) {
        return
      }

      this.shortsNavigation.resumeScrollTracking()

      document.removeEventListener('keydown', this.resetAutoplayInterruptionTimeout)
      document.removeEventListener('click', this.resetAutoplayInterruptionTimeout)
      document.addEventListener('keydown', this.resetAutoplayInterruptionTimeout)
      document.addEventListener('click', this.resetAutoplayInterruptionTimeout)
      this.resetAutoplayInterruptionTimeout()
    },

    deactivateWatchRuntime() {
      this.shortsNavigation.resetSwipe()
      document.removeEventListener('keydown', this.resetAutoplayInterruptionTimeout)
      document.removeEventListener('click', this.resetAutoplayInterruptionTimeout)
      clearTimeout(this.autoplayInterruptionTimeout)
      this.autoplayInterruptionTimeout = null
      this.abortAutoplayCountdown(true)
    },

    async cleanupWatchRuntime() {
      // Closing a tab unmounts Watch while progress persistence is pending.
      const player = this.$refs.player
      this.shortsPreloadGeneration++
      this.shortsPlaybackCache.retain([], [])
      this.$store.commit('setCurrentWatchTimestamp', { tabId: this.tabId, value: null })
      await this.handleRouteChange()
      window.removeEventListener('beforeunload', this.handleWatchProgressAutoSave)
      window.removeEventListener('beforeunload', this.flushWatchTime)
      removeAppExitTask(this.saveBeforeAppExit)
      this.deactivateWatchRuntime()

      if (player) {
        await this.destroyPlayer(player)
      }
    },

    async reloadView({ preserveTitle = false } = {}) {
      const loadGeneration = ++this.videoLoadGeneration
      this.preparingVideoLoadGeneration = loadGeneration
      const requestedVideoId = this.tabRoute.params.id
      const reloadPlaybackContext = this.pendingSabrReloadContext?.videoId === requestedVideoId
        ? this.pendingSabrReloadContext.context
        : undefined
      this.pendingSabrReloadContext = null
      if (requestedVideoId !== this.videoId) {
        // A playlist kept for a history write that failed belongs to the playback this replaces.
        this.pendingLastViewedPlaylist = null
        this.$store.commit('setCurrentWatchTimestamp', { tabId: this.tabId, value: null })
      }
      if (this.queuedPlaybackVideoId !== requestedVideoId) this.queuedPlaybackVideoId = null
      // Opening anything but the route the queue opened, even the same video from
      // another playlist, leaves the interrupted playlist behind. Before the first
      // await, so a skip during the load cannot go back to it.
      if (this.playlistAfterQueue && this.playlistAfterQueue.queuedPath !== this.queuedRoutePath(this.tabRoute.fullPath)) {
        this.playlistAfterQueue = null
      }
      this.loadingTheatreMode = this.useTheatreMode
      preserveTitle ||= this.preserveTitleOnNextReload
      this.preserveTitleOnNextReload = false
      // A player still queued for the previous video must not take a turn now
      this.backgroundPlaybackTurnController?.abort()
      this.loadingInBackground = !this.isPlaybackPresented()
      this.startPlaybackStartGate()
      const videoInfoPrefetch = this.prefetchLocalVideoInfo(loadGeneration, requestedVideoId, reloadPlaybackContext)

      try {
        this.saveShortsPlaybackPosition()
        await this.handleRouteChange({ waitForFlush: false })
        if (!this.isCurrentVideoLoad(loadGeneration, requestedVideoId)) { return }

        if (this.$refs.player) {
          const retainShort = this.customShortsPlayerActive &&
            this.tabRoute.query.short === 'true' &&
            requestedVideoId !== this.videoId &&
            this.$refs.player.hasLoaded
          if (retainShort) {
            // The retained Short recovers from its stream error when it returns
            const waitingError = this.playbackNetworkWaitError
            this.cancelPlaybackNetworkWait()
            if (waitingError) this.$refs.player.deferErrorUntilActivated(waitingError)
            this.$refs.player.suspendForShortsNavigation()
            this.saveShortsFrame(this.videoId, this.$refs.player)
          } else {
            await this.destroyPlayer(this.$refs.player, { preservePoster: requestedVideoId === this.videoId })
            if (!this.isCurrentVideoLoad(loadGeneration, requestedVideoId)) { return }
            if (this.customShortsPlayerActive) {
              this.shortsPlayerReloads[this.videoId] = (this.shortsPlayerReloads[this.videoId] ?? 0) + 1
            }
          }
        }

        // react to route changes...
        const previousVideoId = this.videoId
        this.videoId = this.tabRoute.params.id
        const videoIdChanged = this.videoId !== previousVideoId
        if (videoIdChanged) {
          this.takePlayedQueueVideo()
          this.watchedPlaylistVideoRemoval = null
          this.useCustomShortsPlayerForCurrentVideo = this.$store.getters.getUseCustomShortsPlayer
          this.ipBlockRecoveryAttemptedForCurrentVideo = false
          this.youTubeAccountPlaybackVideoId = null
          this.androidHttpErrorRecoveryAttemptedForCurrentVideo = false
          this.streamErrorReloadAttemptedForCurrentVideo = false
          this.rateLimitFallbackNoticeShownForCurrentVideo = false
          this.visionOsRefusalRefreshAttemptedForCurrentVideo = false
          this.streamErrorReloadPending = false
          this.streamErrorReloadPlayedSeconds = 0
          this.streamErrorReloadsForCurrentVideo = 0
          this.playbackNetworkRetryPending = false
          this.streamRecoveryNotice = null
          this.playbackProgressedForCurrentVideo = false
          this.nextVideoStreamsPreloaded = false
          this.playbackEngineFallbackAttemptedForCurrentVideo = false
          this.playbackEngineFallbackTarget = null
          this.sabrErrorRecoveryAttempts = 0
          this.sabrErrorRecoveriesForCurrentVideo = 0
          this.sabrErrorRecoveryLastSeconds = null
          this.sabrErrorRecoveryPlayedSeconds = 0
          this.sabrMediaWithheldForCurrentVideo = false
        }
        this.ipBlockDetectedInCurrentChain = false
        const preserveShortsPanels = videoIdChanged &&
          this.customShortsPlayerActive &&
          this.tabRoute.query.short === 'true'
        // Replace the player only after its UI state has been saved. Metadata-only
        // requests advance videoLoadGeneration without replacing local playback.
        this.playerLoadGeneration = loadGeneration
        this.resetVideoState({
          preserveTitle,
          placeholderTitle: videoIdChanged ? this.getPendingVideoTitle() : '',
          preserveShortsPanels,
        })
      } finally {
        if (this.preparingVideoLoadGeneration === loadGeneration) {
          this.preparingVideoLoadGeneration = null
        }
      }

      this.firstLoad = true
      this.videoPlayerLoaded = false
      this.historyPlaybackSeconds = 0
      this.historyEngaged = false
      this.historyChosenSeconds = null
      this.playbackHistoryStarted = false
      this.latestHistoryWrite = null
      this.videoMetadataIncomplete = false
      // Re-evaluate per video: this instance is reused across same-tab
      // navigation, so a tab that was presented for the previous video must not
      // keep that state while it loads the next one in the background. A mini
      // player that moves on to the next video keeps showing it, though.
      this.hasBeenPresented = this.isCurrentlyPresented() || this.miniPlayerStartHeight > 0
      this.applyBackgroundStart()
      // A mini player or Play in Background shows the video without a player yet
      if (this.hasBeenPresented) this.loadingInBackground = false

      this.checkIfTimestamp()
      this.checkIfPlaylist()
      this.applyPlaylistAudioOnly()
      this.setViewingModeOnRouteChange()

      switch (this.backendPreference) {
        case 'local':
          await this.getVideoInformationLocal(loadGeneration, false, videoInfoPrefetch, reloadPlaybackContext)
          break
        case 'invidious':
        case 'yattee':
          this.getVideoInformationInvidious(loadGeneration)
          break
      }
    },

    getPendingVideoTitle: function () {
      const tab = this.$store.getters.getTabById(this.tabId)
      const entry = tab?.history[tab.historyIndex]
      const title = tab?.contentTitle
      return entry?.titlePending !== true &&
        typeof title === 'string' &&
        title.length > 0 &&
        title !== this.tabRoute.fullPath
        ? title
        : this.tabRoute.fullPath
    },

    resetVideoState: function ({
      preserveTitle = false,
      placeholderTitle = '',
      preserveShortsPanels = false,
    } = {}) {
      const previousVideoTitle = this.videoTitle

      this.mobilePanel = null
      this.openedLinkedCommentId = null

      // A preserved title belongs to the previous successful request. Keep it
      // visible during a reload, but require the current request to resolve its
      // own metadata before it can be cached.
      this.hasResolvedVideoTitle = false
      if (!preserveShortsPanels) {
        this.shortsCommentsOpen = false
      }
      this.playlistScrollPositions.sidebar = null
      this.playlistScrollPositions.fullscreen = null
      this.isLoading = true
      this.isFamilyFriendly = null
      this.watchNextPending = false
      this.commentsDisabled = false
      this.isLive = false
      this.isLiveDvrEnabled = null
      this.isPremiere = false
      this.commentsLoaded = false
      this.commentPreviews = []
      this.liveChatLoaded = false
      this.transcriptLoaded = false
      this.sponsorBlockInfoSegments = []
      this.liveChat = null
      this.liveChatIsReplay = false
      this.liveChatOpen = true
      this.isLiveContent = false
      this.isUpcoming = false
      this.isPostLiveDvr = false
      this.isUnlisted = false
      this.isShort = this.tabRoute.query.short === 'true'
      this.videoAspectRatio = this.isShort ? 9 / 16 : null
      this.shortsLinkedVideo = null
      this.shortsPlaybackCompleted = false
      this.shortsCompletionBlockedBySeek = false
      this.shortsPlaybackAfterSeekSeconds = 0
      this.hasAiGeneratedContent = false
      this.contentDisclosures = null
      this.infoPanels = null
      this.hasPaidPromotion = false
      this.paidPromotionDurationMs = 10000
      this.upcomingTimestamp = null
      this.upcomingTimeLeft = null
      this.clearLiveReminderStartTimer()
      this.liveReminderNow = Date.now()
      this.liveReminderActive = false
      this.liveReminderLoading = false
      this.thumbnail = ''
      this.videoTitle = preserveTitle ? previousVideoTitle : placeholderTitle
      this.videoSummary = []
      this.videoDescription = ''
      this.videoDescriptionHtml = ''
      this.videoMetadataHistory = null
      this.videoMetadataTexts = null
      this.videoCategory = ''
      this.videoTags = []
      this.videoGames = []
      this.videoDescriptionSections = []
      this.videoMusicTracks = []
      this.license = ''
      this.videoViewCount = null
      this.videoLikeCount = null
      this.videoDislikeCount = null
      this.videoLengthSeconds = 0
      this.videoChapters = []
      this.videoPopularity = []
      this.videoCurrentChapterIndex = 0
      this.videoChaptersKind = 'chapters'
      this.channelName = ''
      this.channelVerified = false
      this.channelVerifiedArtist = false
      this.channelThumbnail = ''
      this.channelId = ''
      this.channelCollaborators = []
      this.isMembersOnlyVideo = null
      this.channelSubscriptionCountText = ''
      this.videoPublished = 0
      this.premiereDate = undefined
      this.videoStoryboardSrc = ''
      this.videoAnnotations = []
      this.manifestSrc = null
      this.manifestMimeType = MANIFEST_TYPE_DASH
      this.sabrData = null
      this.activePlaybackEngine = 'built-in'
      this.activePlaybackEngineVersion = null
      this.onlinePlaybackSource = null
      this.localPlaybackDownloadId = null
      this.localPlaybackFilePath = null
      this.sabrPlaybackLoaded = false
      this.builtInPlaybackSource = null
      this.ytDlpStreamsPending = false
      this.vrStreamsPending = false
      this.legacyFormats = []
      this.localFilePlayback = false
      this.downloadedPlaybackWithoutMetadata = false
      this.downloadedMetadataLoading = false
      this.captions = []
      this.captionTranslations = []
      this.currentTime = 0
      if (!preserveShortsPanels) {
        this.showTranscript = false
        this.shortsMetadataOpen = false
      }
      this.showSidebarChapters = false
      this.videoChapterThumbnails = []
      this.vrProjection = null
      this.loudnessDb = null
      this.audioFormatLoudnessDb = {}
      this.recommendedVideos = []
      this.playabilityStatus = ''
      this.adEndTimeUnixMs = 0
      this.errorMessage = null
      this.customErrorIcon = null
      this.restrictedPlaybackError = null
      this.nonRetryablePlaybackError = null
      this.paidTrailerMessage = null
      this.skipUnavailablePlaylistVideo = false
      this.videoGenreIsMusic = false
      this.musicMediaType = MUSIC_MEDIA_TYPE.UNKNOWN
      this.streamingDataExpiryDate = null
      this.refreshVisionOsStreams = null
      this.visionOsStreamsRefreshPending = false
      this.loadWebLegacyFormats = null
      this.ipBlockDetectedInCurrentChain = false
      // Cleared until the new player reports its ready state; otherwise the
      // manual save actions could persist the previous video's values.
      this.currentSubtitlesState = null
      this.currentVolume = null
      if (!preserveTitle) {
        this.resumePlaybackAfterSabrReload = false
        this.suppressAutoplayAfterSabrReload = false
        this.sabrReloadState = null
        this.updateTitle()
      }
    },

    /**
     * Keeps the normal online metadata while replacing its streaming formats
     * with a completed file selected from the Downloads page.
     */
    applyDownloadedPlaybackSource: function (downloadId = this.preferredDownload?.id, filePath = this.preferredDownload?.filePath ?? null) {
      if (!Number.isInteger(downloadId) || (filePath !== null && typeof filePath !== 'string')) return false

      const download = this.$store.getters.getYtDlpDownloads[downloadId]
      const file = (download?.status === 'completed' || (process.env.IS_CAPACITOR && download?.status === 'failed')) && ['video', 'audio'].includes(download.mode)
        ? download.files?.find(file => file.videoId === this.videoId && file.available !== false &&
            (filePath === null || file.path === filePath))
        : null
      if (!file) return false

      const extension = file.extension ?? file.path.split('.').at(-1)?.toLowerCase() ?? ''
      const mimeType = download.mode === 'audio' && extension === 'webm'
        ? 'audio/webm'
        : download.mode === 'audio' && extension === 'mp4'
          ? 'audio/mp4'
          : DOWNLOADED_MEDIA_MIME_TYPES[extension]
      if (mimeType === undefined) return false

      this.cacheOnlinePlaybackSource()
      this.sabrData = null
      const url = process.env.IS_CAPACITOR
        ? Capacitor.convertFileSrc(file.path)
        : `downloadmedia://file/${downloadId}/${this.videoId}${filePath === null ? '' : `?path=${encodeURIComponent(file.path)}`}`
      if (download.mode === 'audio') {
        this.manifestSrc = url
        this.manifestMimeType = mimeType
        this.legacyFormats = []
        this.activeFormat = 'audio'
      } else {
        const hasDimensions = Number.isInteger(file.width) && Number.isInteger(file.height)
        this.manifestSrc = null
        this.legacyFormats = [{
          itag: 0,
          qualityLabel: hasDimensions
            ? `${file.width}×${file.height} • ${this.t('Downloads.Local File')}`
            : this.t('Downloads.Local File'),
          fps: null,
          bitrate: 0,
          mimeType,
          height: file.height ?? 0,
          width: file.width ?? 0,
          localFile: true,
          localFileLabel: this.t('Downloads.Local File'),
          url
        }]
        this.activeFormat = 'legacy'
      }
      if (Number.isFinite(file.duration) && file.duration > 0) {
        this.videoLengthSeconds = file.duration
      }
      this.thumbnail = download.thumbnail || this.thumbnail
      const useFileMetadata = this.downloadedPlaybackWithoutMetadata && filePath !== null
      if (this.errorMessage || useFileMetadata) {
        const fileName = file.path.split(/[/\\]/).at(-1)?.replace(/\.[^.]+$/, '') ?? this.videoId
        this.videoTitle = file.title || (download.videoId === this.videoId ? download.title : '') || fileName
        this.hasResolvedVideoTitle = true
        if (useFileMetadata) {
          this.channelId = file.authorId || this.channelId || this.historyEntry?.authorId || ''
          this.channelName = file.author || this.channelName || this.historyEntry?.author || ''
          this.initializePlaybackRate()
          this.initializeVideoQuality()
        }
        this.errorMessage = null
        this.isLoading = false
        this.updateTitle()
      }
      this.streamingDataExpiryDate = null
      this.activePlaybackEngine = 'built-in'
      this.activePlaybackEngineVersion = null
      this.localFilePlayback = true
      this.localPlaybackDownloadId = downloadId
      this.localPlaybackFilePath = filePath
      this.playbackSourceKey++
      return file
    },

    cacheOnlinePlaybackSource: function () {
      if (
        this.localFilePlayback ||
        (this.manifestSrc === null && this.legacyFormats.length === 0)
      ) return

      this.onlinePlaybackSource = {
        manifestSrc: this.manifestSrc,
        manifestMimeType: this.manifestMimeType,
        sabrData: this.sabrData,
        legacyFormats: this.legacyFormats,
        streamingDataExpiryDate: this.streamingDataExpiryDate,
        activeFormat: this.activeFormat,
        activePlaybackEngine: this.activePlaybackEngine,
        activePlaybackEngineVersion: this.activePlaybackEngineVersion,
        hasBeenLoaded: this.sabrPlaybackLoaded
      }
    },

    restoreOnlinePlaybackSource: function () {
      const source = this.onlinePlaybackSource
      if (
        source === null ||
        (source.manifestSrc === null && source.legacyFormats.length === 0) ||
        (
          source.streamingDataExpiryDate !== null &&
          new Date() > source.streamingDataExpiryDate
        )
      ) return false

      this.manifestSrc = source.manifestSrc
      this.manifestMimeType = source.manifestMimeType
      this.sabrData = source.sabrData
      this.legacyFormats = source.legacyFormats
      this.streamingDataExpiryDate = source.streamingDataExpiryDate
      this.activeFormat = source.manifestMimeType === MANIFEST_TYPE_SABR &&
        !source.hasBeenLoaded && source.legacyFormats.length > 0
        ? 'legacy'
        : source.activeFormat
      this.activePlaybackEngine = source.activePlaybackEngine
      this.activePlaybackEngineVersion = source.activePlaybackEngineVersion
      this.localFilePlayback = false
      this.localPlaybackDownloadId = null
      this.localPlaybackFilePath = null
      this.playbackSourceKey++
      return true
    },

    playbackSourceRouteBase: function (fullPath) {
      const url = new URL(fullPath, 'https://opentubex.invalid')
      url.searchParams.delete('downloadId')
      url.searchParams.delete('downloadFilePath')
      return `${url.pathname}${url.search}${url.hash}`
    },

    watchRouteWithoutTimestamp: function (fullPath) {
      const url = new URL(fullPath, 'https://opentubex.invalid')
      url.searchParams.delete('timestamp')
      return `${url.pathname}${url.search}${url.hash}`
    },

    /** The route of a queued video, which a reload at its playback position keeps */
    queuedRoutePath: function (fullPath) {
      const url = new URL(this.watchRouteWithoutTimestamp(fullPath), 'https://opentubex.invalid')
      url.searchParams.delete('oneTimeTimestamp')
      return `${url.pathname}${url.search}${url.hash}`
    },

    replacePlaybackSourceRoute: async function (downloadId = null) {
      const query = { ...this.tabRoute.query }
      delete query.downloadFilePath
      if (downloadId === null) {
        delete query.downloadId
      } else {
        query.downloadId = String(downloadId)
      }

      const location = { path: this.tabRoute.path, query }
      const fullPath = this.tabRouter.resolve(location).fullPath
      if (fullPath === this.tabRoute.fullPath) return

      await this.tabRouter.replace(location)
    },

    finishDownloadedPlaybackWithoutMetadata: function () {
      // Without metadata that says the video is family friendly, only a
      // download opened from the downloads plays.
      if (this.showFamilyFriendlyOnly && this.isFamilyFriendly !== true &&
        this.preferredDownload?.id !== Number(this.tabRoute.query.downloadId)) return false
      const file = this.applyDownloadedPlaybackSource()
      if (!file) return false

      const download = this.$store.getters.getYtDlpDownloads[this.localPlaybackDownloadId]
      const fileName = file.path.split(/[/\\]/).at(-1)?.replace(/\.[^.]+$/, '') ?? this.videoId
      this.videoTitle = file.title || (download.videoId === this.videoId ? download.title : '') || fileName
      this.hasResolvedVideoTitle = true
      this.channelId = file.authorId || this.channelId || this.historyEntry?.authorId || ''
      this.channelName = file.author || this.channelName || this.historyEntry?.author || ''
      this.initializePlaybackRate()
      this.initializeVideoQuality()
      this.thumbnail = download.thumbnail || this.thumbnail
      this.errorMessage = null
      this.isLoading = false
      this.downloadedPlaybackWithoutMetadata = true
      this.updateTitle()
      return true
    },

    /**
     * Plays a completed download when its metadata is late. The pending request
     * then only fills in the metadata, as after reconnecting.
     */
    scheduleDownloadedPlaybackFallback: function (loadGeneration, videoId) {
      clearTimeout(this.downloadedPlaybackFallbackTimer)
      // Without metadata it's unknown whether the video is family friendly.
      if (this.showFamilyFriendlyOnly) return
      // Download records load at startup, so the timer looks for the download again.
      if (this.preferredDownload === null &&
        !(this.$store.getters.getEnableDownloads && !this.$store.state.downloads.ytDlpDownloadsLoaded)) return
      this.downloadedPlaybackFallbackTimer = setTimeout(() => {
        if (this.isCurrentVideoLoad(loadGeneration, videoId) && this.isLoading && !this.localFilePlayback && !this.showFamilyFriendlyOnly) {
          this.finishDownloadedPlaybackWithoutMetadata()
        }
      }, DOWNLOADED_PLAYBACK_METADATA_TIMEOUT_MS)
    },

    finishMetadataLoad: function () {
      const playedWithoutMetadata = this.downloadedPlaybackWithoutMetadata
      this.isLoading = false
      this.downloadedPlaybackWithoutMetadata = false
      // The page had already finished loading, so the isLoading watcher won't cache it.
      if (playedWithoutMetadata) this.updateVideoMetadataCache()
    },

    /** Returns whether the download already plays without this load's metadata. */
    settleDownloadedPlaybackFallback: function () {
      clearTimeout(this.downloadedPlaybackFallbackTimer)
      return this.downloadedPlaybackWithoutMetadata
    },

    onMountedDependOnLocalStateLoading() {
      // Prevent running twice
      if (this.onMountedRun) { return }
      // Stuff that require user playlists to be ready
      if (this.isUserPlaylistRequested && !this.userPlaylistsReady) { return }

      this.onMountedRun = true

      this.checkIfPlaylist()
      this.applyPlaylistAudioOnly()

      // this has to be below checkIfPlaylist() as theatrePossible needs to know if there is a playlist or not
      this.setViewingModeOnFirstLoad()

      const loadGeneration = ++this.videoLoadGeneration
      this.startPlaybackStartGate()
      // A player still queued for the previous video must not take a turn now
      this.backgroundPlaybackTurnController?.abort()
      // Play in Background shows the video in the mini player before it has a player
      this.loadingInBackground = !this.hasBeenPresented && !this.isPlaybackPresented()
      if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(this.backendPreference)) {
        this.getVideoInformationInvidious(loadGeneration)
      } else {
        this.getVideoInformationLocal(loadGeneration)
      }

      window.addEventListener('beforeunload', this.handleWatchProgressAutoSave)
      window.addEventListener('beforeunload', this.flushWatchTime)
      addAppExitTask(this.saveBeforeAppExit)
      if (!process.env.IS_ELECTRON) {
        this.activateWatchRuntime()
      }
    },

    setViewingModeOnFirstLoad: function () {
      switch (this.defaultViewingMode) {
        case 'theatre':
          if (this.theatreTogglePossible) {
            this.useTheatreMode = true
          } else {
            // Live chat and other sidebar panels are only known after video
            // metadata loads. Re-evaluate once instead of permanently rejecting
            // the configured default based on the empty loading state.
            this.applyDefaultTheatreModeAfterLoad = true
          }
          break
        case 'fullscreen':
        case 'fullscreen_always_on':
          this.startNextVideoInFullscreen = true
          break
        case 'fullwindow':
        case 'fullwindow_always_on':
          this.startNextVideoInFullwindow = true
          break
        case 'pip':
          this.startNextVideoInPip = true
      }
    },

    setViewingModeOnRouteChange: function () {
      switch (this.defaultViewingMode) {
        case 'fullscreen_always_on':
          this.startNextVideoInFullscreen = true
          break
        case 'fullwindow_always_on':
          this.startNextVideoInFullwindow = true
          break
      }
    },

    leaveTvPlayback: function () {
      leaveTvPlayback(this.tabId, this.$router).catch(error => console.error('Failed to leave the video', error))
    },

    changeTimestamp: function (timestamp) {
      const player = this.$refs.player

      if (!this.isLoading && player?.hasLoaded) {
        player.setCurrentTime(timestamp, true)
      }
    },

    updateShortsPlayerState: function (duration, formats) {
      const shortQuery = this.tabRoute.query.short
      const explicit = shortQuery === 'true'
        ? true
        : shortQuery === 'false'
          ? false
          : null
      const sourceAspectRatio = getVideoAspectRatio(formats)
      this.isShort = isYouTubeShort({ explicit, duration, formats })

      this.videoAspectRatio = this.isShort
        ? sourceAspectRatio !== null && sourceAspectRatio <= 1
          ? sourceAspectRatio
          : 9 / 16
        : sourceAspectRatio
    },

    loadLocalShortLinkedVideo: async function (videoId) {
      try {
        const linkedVideo = await getLocalShortLinkedVideo(videoId)

        if (this.videoId === videoId && this.isShort) {
          this.shortsLinkedVideo = linkedVideo
        }
      } catch (error) {
        console.warn('Failed to load linked Shorts video metadata', error)
      }
    },

    updateShortThumbnail: function () {
      if (!this.customShortsPlayerActive) { return }

      this.thumbnail = getShortThumbnailUrl(
        this.currentSubscriptionShort ?? { videoId: this.videoId },
        this.backendPreference,
        this.currentInvidiousInstanceUrl,
        this.thumbnailPreference,
        this.$store.getters.getUseDataSaverThumbnails
      ) ?? this.thumbnail
    },

    /**
     * Keeps the frame a retained Short stopped at, so swiping back to it shows
     * that frame instead of its thumbnail until its player shows it again.
     * @param {string} videoId
     * @param {{ captureShortsFrame: () => Promise<Blob | null> }} player
     */
    saveShortsFrame(videoId, player) {
      // A frame from an earlier visit no longer matches the player
      this.shortsPlaybackCache.deleteFrame(videoId)
      player.captureShortsFrame().then(frame => {
        // The Short may have left the window while the frame was encoded
        if (frame && this.shortsPlaybackCache.hasPosition(videoId)) this.shortsPlaybackCache.saveFrame(videoId, frame)
      }).catch(error => {
        console.warn('Could not capture the frame of a Short', error)
      })
    },

    openSubscriptionShort(target) {
      this.saveShortsPlaybackPosition()

      const shortSource = this.tabRoute.query.shortSource === 'channel'
        ? 'channel'
        : 'subscriptions'
      this.tabRouter.push({
        path: `/watch/${target.videoId}`,
        query: {
          short: 'true',
          shortSource,
          ...(shortSource === 'channel'
            ? { shortChannelId: this.tabRoute.query.shortChannelId }
            : {}),
          ...(this.musicMode
            ? {}
            : { oneTimeTimestamp: String(this.shortsPlaybackCache.getPosition(target.videoId)) }),
        },
        ...(target.title ? { state: { tabTitle: target.title } } : {})
      })
    },

    saveShortsPlaybackPosition() {
      if (!this.customShortsPlayerActive) return
      const player = this.$refs.player
      if (player?.hasPlaybackPosition) {
        // A Short that played to its end starts over when the viewer returns to it.
        this.shortsPlaybackCache.savePosition(this.videoId, player.hasEnded() ? 0 : player.getCurrentTime())
      }
    },

    openShortsChannel: function (event) {
      if (!this.channelId || this.disableChannelLinks) {
        event?.preventDefault()
        return
      }

      this.openShortsInternalPath(event, {
        path: `/channel/${this.channelId}`,
        title: this.channelName,
        avatar: this.channelThumbnail || null
      })
    },

    openShortsLinkedVideo: function (event) {
      if (!this.shortsLinkedVideo?.videoId) {
        return
      }

      this.openShortsInternalPath(event, {
        path: `/watch/${this.shortsLinkedVideo.videoId}`,
        title: this.shortsLinkedVideo.title
      })
    },

    /**
     * Plain left clicks stay on the router-link. Electron needs this for
     * middle-click / Ctrl–Cmd / Shift so those open a tab or window.
     * @param {MouseEvent} event
     * @param {{ path: string, title: string, avatar?: string | null }} destination
     */
    openShortsInternalPath: function (event, { path, title, avatar = null }) {
      if (!process.env.IS_ELECTRON) {
        return
      }

      const isMiddleClick = event?.type === 'auxclick' && event.button === 1
      const isModifiedClick = event?.type === 'click' &&
        (event.ctrlKey || event.metaKey || event.shiftKey)
      if (!isMiddleClick && !isModifiedClick) {
        return
      }

      event.preventDefault()
      openInternalPath({
        path,
        title,
        avatar,
        doCreateNewWindow: event.shiftKey,
        doCreateNewTab: !event.shiftKey,
        makeActive: !isMiddleClick,
        lazyLoad: isUnloadedBackgroundTabClick(event),
        morphFrom: event.currentTarget
      })
    },

    toggleShortsComments: function () {
      if (this.shortsPhonePanelsEnabled) {
        if (this.mobilePanel === 'comments') this.closeShortsPhonePanel()
        else this.openShortsPhonePanel('comments')
        return
      }
      if (this.shortsCommentsPanelOpen) {
        this.shortsCommentsOpen = false
        return
      }

      if (this.$refs.shortsCommentsTarget) {
        this.shortsMetadataOpen = false
        if (this.showTranscript) {
          this.closeTranscript()
        }
        if (this.showSidebarSponsorBlock) {
          this.closeSidebarSponsorBlock()
        }
        this.shortsCommentsOpen = true
      }
    },

    playTranscriptSegment: function (timestamp) {
      const player = this.$refs.player

      if (!this.isLoading && player?.hasLoaded) {
        player.setCurrentTime(timestamp, true)

        if (player.isPaused()) {
          player.play()
        }
      }
    },

    isCurrentVideoLoad: function (loadGeneration, videoId) {
      return loadGeneration === this.videoLoadGeneration &&
        videoId === this.tabRoute.params.id
    },

    isYtDlpPlaybackRequested: function () {
      return supportsYtDlp &&
        this.playbackEngineFallbackTarget !== 'built-in' &&
        (
          this.videoPlaybackEngine === 'yt-dlp' ||
          this.playbackEngineFallbackTarget === 'yt-dlp'
        )
    },

    setRestrictedPlaybackError: function (type) {
      this.restrictedPlaybackError = type
      this.errorMessage = type === 'members'
        ? this.t('Video.MembersOnly')
        : this.t('Video.AgeRestricted')
      this.customErrorIcon = type === 'members' ? ['fas', 'money-check-dollar'] : null
      this.skipUnavailablePlaylistVideo = type === 'members' && !this.hasConfiguredRestrictedPlaybackAuthentication

      if (this.hasConfiguredRestrictedPlaybackAuthentication &&
        (this.isYtDlpPlaybackRequested() || this.$store.getters.getPlaybackEngineFallback)) {
        this.tryCachedRestrictedPlayback(type).catch(error => {
          console.warn('Could not restore cached authenticated playback', error)
        })
      }
    },

    /**
     * Sets an error that switching stream extraction methods cannot resolve.
     * @param {'private' | 'drm' | 'paid'} type
     * @param {string} [message] the explanation of a paid video
     */
    setNonRetryablePlaybackError: function (type, message) {
      this.nonRetryablePlaybackError = type
      this.errorMessage = type === 'private'
        ? this.t('Video.Private')
        : type === 'paid' ? message : this.t('Video.DRMProtected')
      this.skipUnavailablePlaylistVideo = type === 'private' || type === 'paid'
      // Panels carried over from the previous Short would stay open empty
      if (type === 'private') {
        this.closeShortsPhonePanel()
        if (this.showTranscript) this.closeTranscript()
        if (this.showSidebarSponsorBlock) {
          this.closeSidebarSponsorBlock()
          // The previous Short's player may already be gone and cannot report the close
          this.showSidebarSponsorBlock = false
        }
      }
    },

    /**
     * @param {string[]} availableCountries the country codes of the only countries that can play the video
     * @param {boolean} [paid] whether YouTube sells or rents the video, and only offers it there
     */
    getRegionRestrictedMessage: function (availableCountries, paid = false) {
      // Long lists, such as everywhere but a few countries, don't help
      if (availableCountries.length === 0 || availableCountries.length > 5) {
        return paid ? this.t('Video.PaidContentRegionRestricted') : this.t('Video.RegionRestricted')
      }

      const countryNames = new Intl.DisplayNames([this.currentLocale, 'en'], { type: 'region' })
      const countries = new Intl.ListFormat(this.currentLocale, { style: 'long', type: 'conjunction' })
        .format(availableCountries.map(country => countryNames.of(country)))
      return paid
        ? this.t('Video.PaidContentAvailableIn', { countries })
        : this.t('Video.RegionRestrictedAvailableIn', { countries })
    },

    /**
     * @param {'offered' | 'not-offered' | 'unknown'} paidContent
     * @param {string[]} availableCountries
     */
    getPaidContentMessage: function (paidContent, availableCountries) {
      // Without YouTube's English reason, whether it offers the video here is unknown,
      // but the countries it offers it in can still be named
      const countriesUnhelpful = availableCountries.length === 0 || availableCountries.length > 5
      return paidContent === 'offered' || (paidContent === 'unknown' && countriesUnhelpful)
        ? this.t('Video.PaidContent')
        : this.getRegionRestrictedMessage(availableCountries, true)
    },

    getRestrictedPlaybackErrorType: function (message) {
      if (typeof message !== 'string') {
        return null
      }

      const normalizedMessage = message.toLowerCase()
      if (
        normalizedMessage.includes('members-only') ||
        normalizedMessage.includes('members only') ||
        normalizedMessage.includes("available to this channel's members")
      ) {
        return 'members'
      }

      if (
        normalizedMessage.includes('age-restricted') ||
        normalizedMessage.includes('age restricted') ||
        normalizedMessage.includes('confirm your age')
      ) {
        return 'age'
      }

      return null
    },

    tryCachedRestrictedPlayback: async function (restrictedPlaybackError) {
      const loadGeneration = this.videoLoadGeneration
      const videoId = this.videoId
      const playbackEngineSwitchGeneration = this.playbackEngineSwitchGeneration
      const previousFallbackTarget = this.playbackEngineFallbackTarget

      const sourceApplied = await this.extractYtDlpPlaybackSource(
        loadGeneration,
        videoId,
        playbackEngineSwitchGeneration,
        true,
        true
      )

      if (!this.isCurrentVideoLoad(loadGeneration, videoId) ||
        playbackEngineSwitchGeneration !== this.playbackEngineSwitchGeneration ||
        this.restrictedPlaybackError !== restrictedPlaybackError) {
        return
      }

      if (sourceApplied) {
        this.restrictedPlaybackError = null
        this.playbackEngineFallbackTarget = null
      } else {
        this.playbackEngineFallbackTarget = previousFallbackTarget
        this.skipUnavailablePlaylistVideo = restrictedPlaybackError === 'members'
      }
    },

    tryRestrictedPlaybackWithCookies: async function () {
      const restrictedPlaybackError = this.restrictedPlaybackError
      if (restrictedPlaybackError === null || !this.hasConfiguredRestrictedPlaybackAuthentication) {
        return
      }

      const loadGeneration = this.videoLoadGeneration
      const videoId = this.videoId
      const playbackEngineSwitchGeneration = ++this.playbackEngineSwitchGeneration
      this.errorMessage = null
      this.customErrorIcon = null
      this.playbackEngineFallbackTarget = 'yt-dlp'
      this.ytDlpStreamsPending = true

      try {
        const sourceApplied = await this.extractYtDlpPlaybackSource(
          loadGeneration,
          videoId,
          playbackEngineSwitchGeneration,
          true
        )

        if (!this.isCurrentVideoLoad(loadGeneration, videoId) ||
          playbackEngineSwitchGeneration !== this.playbackEngineSwitchGeneration) {
          return
        }

        if (sourceApplied) {
          this.restrictedPlaybackError = null
          this.playbackEngineFallbackTarget = null
          if (this.recommendedVideos.length === 0) {
            this.loadAuthenticatedYtDlpRecommendations(loadGeneration, videoId)
          }
        } else {
          this.setRestrictedPlaybackError(restrictedPlaybackError)
        }
      } catch (error) {
        if (this.isCurrentVideoLoad(loadGeneration, videoId) &&
          playbackEngineSwitchGeneration === this.playbackEngineSwitchGeneration) {
          console.error(`Authenticated yt-dlp playback failed for ${videoId}`, error)
          this.setRestrictedPlaybackError(restrictedPlaybackError)
          this.showTabToast({
            message: this.t('Video.Restricted Playback Authentication Failed Template', {
              error: error.message
            }),
            time: 7000,
            icon: ['fas', 'circle-exclamation']
          })
        }
      } finally {
        if (this.isCurrentVideoLoad(loadGeneration, videoId) &&
          playbackEngineSwitchGeneration === this.playbackEngineSwitchGeneration) {
          this.finishYtDlpStreams()
        }
      }
    },

    loadAuthenticatedYtDlpRecommendations: async function (loadGeneration, videoId) {
      try {
        const result = await ytDlp.ytDlpGetRecommendations(videoId)
        if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }

        if (result === null || 'error' in result) {
          if (result?.error) {
            console.warn('yt-dlp could not provide authenticated recommendations', result.error)
          }
          return
        }

        if (this.recommendedVideos.length === 0) {
          this.recommendedVideos = result.sort(this.sortWatchedVideosLast)
        }
      } catch (error) {
        console.warn('Could not load authenticated yt-dlp recommendations', error)
      }
    },

    /** Holds back the optional requests of the load that starts until its video plays. */
    startPlaybackStartGate: function () {
      // The previous video's held requests are no longer needed
      this.playbackStartGate?.cancel()
      this.playbackStartGate = createPlaybackStartGate()
    },

    /**
     * @returns {() => Promise<void>} resolves once the current load's video plays, or after a short delay
     */
    getAfterPlaybackStarts: function () {
      const gate = this.playbackStartGate
      return () => gate?.promise ?? Promise.resolve()
    },

    /**
     * Loads the streams of the video that autoplays next shortly before this one
     * ends, so it doesn't wait for them.
     * @param {number} currentSeconds
     */
    preloadNextVideoStreams: function (currentSeconds) {
      if (this.nextVideoStreamsPreloaded || this.isLive || this.customShortsPlayerActive || this.videoLengthSeconds <= 0 ||
        this.videoLengthSeconds - currentSeconds > NEXT_VIDEO_STREAMS_PRELOAD_SECONDS ||
        this.backendPreference !== 'local' || this.activePlaybackEngine !== 'built-in') return

      const queued = this.nextQueuedVideo
      let nextVideoId = null
      if (queued) {
        // Queued media from other sites plays on its own page
        if (!queued.route || queued.route.path?.startsWith('/watch/')) nextVideoId = queued.videoId
      } else if (this.autoplayEnabled) {
        const nextVideo = this.watchingPlaylist ? this.$refs.watchVideoPlaylist?.nextVideo : this.nextRecommendedVideo
        nextVideoId = nextVideo?.videoId
      }
      // Recommendations that arrive later can still provide the next video
      if (typeof nextVideoId !== 'string' || nextVideoId === this.videoId) return
      this.nextVideoStreamsPreloaded = true
      // It only plays after the countdown, so its connection would close before then
      prefetchLocalVideoStreams(nextVideoId, { warmConnection: false })
    },

    /**
     * Requests the next video while the previous one saves its progress and
     * destroys its player. Shorts may use their own extraction, so they wait.
     * @param {number} loadGeneration
     * @param {string} videoId
     * @param {import('googlevideo/protos').ReloadPlaybackContext} [reloadPlaybackContext]
     */
    prefetchLocalVideoInfo: function (loadGeneration, videoId, reloadPlaybackContext = undefined) {
      if (this.backendPreference !== 'local' || this.tabRoute.query.short === 'true') return null

      const afterPlaybackStarts = this.getAfterPlaybackStarts()
      const prefetch = initializeNetworkRecovery().ready.then(() => (
        this.isCurrentVideoLoad(loadGeneration, videoId) && getConnectionState() !== 'offline'
          ? getLocalVideoInfo(videoId, {
              reloadPlaybackContext,
              lateWatchNext: true,
              afterPlaybackStarts,
              useYouTubeAccount: videoId === this.youTubeAccountPlaybackVideoId,
              // As in getVideoInformationLocal, but the previous video's engine
              // fallback is only reset once its player is gone. Until then, a
              // different video uses the engine setting without that fallback.
              shouldGeneratePoToken: () => this.isCurrentVideoLoad(loadGeneration, videoId) &&
                (!process.env.IS_CAPACITOR || !(videoId === this.videoId
                  ? this.isYtDlpPlaybackRequested()
                  : supportsYtDlp && this.videoPlaybackEngine === 'yt-dlp'))
            })
          : null
      ))
      // A superseded load never awaits its prefetch.
      prefetch.catch(() => {})
      return prefetch
    },

    /**
     * @param {number} [loadGeneration]
     * @param {boolean} [metadataOnly] keeps the current playback
     * @param {Promise<any> | null} [videoInfoPrefetch]
     * @param {import('googlevideo/protos').ReloadPlaybackContext} [reloadPlaybackContext]
     * @param {boolean} [lateWatchNext] fills in the late /next data of a video that already plays
     */
    getVideoInformationLocal: async function (loadGeneration = ++this.videoLoadGeneration, metadataOnly = false, videoInfoPrefetch = null, reloadPlaybackContext = undefined, lateWatchNext = false) {
      if (this.firstLoad && !metadataOnly) {
        this.isLoading = true
      }

      const videoId = this.tabRoute.params.id
      const afterPlaybackStarts = this.getAfterPlaybackStarts()
      await initializeNetworkRecovery().ready
      if (!this.isCurrentVideoLoad(loadGeneration, videoId)) return
      // The late /next data has already arrived
      if (getConnectionState() === 'offline' && !lateWatchNext) {
        if (metadataOnly || this.finishDownloadedPlaybackWithoutMetadata()) return
        // Keep the metadata request queued for reconnect instead of abandoning
        // the watch page with its loading skeleton still visible.
      }
      if (!metadataOnly) this.scheduleDownloadedPlaybackFallback(loadGeneration, videoId)

      let backendFailed = false
      // An early return or error leaves /next unapplied, so nothing waits for it then
      let lateWatchNextStarted = false
      try {
        const shortsExtractionKey = this.customShortsPlayerActive && !metadataOnly
          ? this.getShortsExtractionKey(videoId, 'local')
          : null
        // A preloaded Short skips the request that starts loading its media,
        // and takes over the prefetch that started when it was the next one.
        if (shortsExtractionKey && !reloadPlaybackContext && this.tabRoute.query.shortSource &&
          !this.isYtDlpPlaybackRequested()) {
          prefetchLocalVideoStreams(videoId, { startTime: this.getFeedShortStartTime(videoId) })
        }
        const videoInfo = this.customShortsPlayerActive && !metadataOnly
          ? await this.getShortsVideoInformation(videoId, 'local', reloadPlaybackContext)
          // A failed prefetch is retried here, like one that never started.
          : (await videoInfoPrefetch?.catch(() => null)) ?? await getLocalVideoInfo(videoId, {
              reloadPlaybackContext,
              lateWatchNext: true,
              afterPlaybackStarts,
              useYouTubeAccount: videoId === this.youTubeAccountPlaybackVideoId,
              // Metadata extraction can outlive a playback engine switch. Decide
              // when the token is needed, after the preceding network requests.
              shouldGeneratePoToken: () => this.isCurrentVideoLoad(loadGeneration, videoId) &&
                (!process.env.IS_CAPACITOR || !this.isYtDlpPlaybackRequested())
            })
        if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }
        metadataOnly ||= this.settleDownloadedPlaybackFallback()

        const {
          info: result,
          poToken,
          mintPoToken = null,
          clientInfo,
          adEndTimeUnixMs,
          paidPromotionDurationMs,
          paidPromotionPromise,
          isPremiere,
          isLiveDvrEnabled,
          watchPageIpBlocked,
          triedYouTubeAccount,
          isAgeRestricted,
          isRegionRestricted,
          paidContent,
          paidTrailer,
          availableCountries,
          musicMediaType,
          contentDisclosures,
          infoPanels,
          androidLiveHlsManifestUrl,
          androidLiveDashManifestUrl,
          watchNextPromise,
          musicMediaTypePromise,
        } = videoInfo
        if (!lateWatchNext) this.watchNextPending = !!watchNextPromise

        // The late metadata starts over from the /player type until its YouTube Music lookup is back
        if (!metadataOnly || musicMediaType !== MUSIC_MEDIA_TYPE.UNKNOWN) this.musicMediaType = musicMediaType
        musicMediaTypePromise?.then(type => {
          if (type !== MUSIC_MEDIA_TYPE.UNKNOWN && !backendFailed && this.isCurrentVideoLoad(loadGeneration, videoId)) {
            this.musicMediaType = type
          }
        })
        this.contentDisclosures = contentDisclosures ?? null
        this.infoPanels = infoPanels ?? null

        // Retrying with the account cannot help then, and its reloads keep using it
        if (triedYouTubeAccount) this.youTubeAccountPlaybackVideoId = videoId

        if (watchPageIpBlocked) {
          this.ipBlockDetectedInCurrentChain = true

          if (process.env.IS_ELECTRON && this.videoPlaybackEngine === 'built-in' &&
            this.$store.getters.getPlaybackEngineFallback) {
            this.playbackEngineFallbackAttemptedForCurrentVideo = true
            this.playbackEngineFallbackTarget = 'yt-dlp'
            this.showTabToast({
              message: this.t('Change Format.Built-in Fallback Template', { error: this.t('Video.IP block') }),
              icon: ['fas', 'right-left'],
            })
          }
        }

        // YouTube can omit the main watch panels while retaining metadata in the description panel.
        /** @type {import('youtubei.js').YTNodes.StructuredDescriptionContent | undefined} */
        const structuredDescription = result.page[1]?.engagement_panels
          ?.find(panel => panel.panel_identifier === 'engagement-panel-structured-description')?.content
        const titleHeader = structuredDescription?.items?.find(item => item.is(YTNodes.VideoTitleHeaderView))
        const descriptionHeader = structuredDescription?.items?.find(item => item.is(YTNodes.VideoDescriptionHeader))
        const descriptionChannel = structuredDescription?.items?.find(item => item.is(YTNodes.VideoDescriptionInfocardsSection))
        const descriptionBody = structuredDescription?.items?.find(item => item.is(YTNodes.ExpandableVideoDescriptionBody))
        const originalTitle = result.basic_info.title?.trim() ?? ''
        // extract localised title first and fall back to the not localised one
        const localizedTitle = result.primary_info?.title?.text?.trim() || titleHeader?.video_title.text?.trim() || descriptionHeader?.title.text?.trim() || originalTitle
        const localizedDescription = result.secondary_info?.description?.text?.trim()
          ? result.secondary_info.description
          : descriptionBody?.attributed_description_body_text

        // Whether to show the original title, description and chapters instead of YouTube's translation
        let avoidTranslation = this.$store.getters.getAvoidTranslation !== 'disabled'
        if (avoidTranslation) {
          const originalDescription = result.basic_info.short_description ?? ''
          const showsOriginal = showsOriginalText(
            `${originalTitle}\n${originalDescription}`,
            `${localizedTitle}\n${localizedDescription?.text ?? originalDescription}`,
            getOriginalVideoLanguage(result)
          )
          // Detection only runs for videos without speech captions or audio tracks that name their language
          if (showsOriginal instanceof Promise) {
            // A stalled detector must not hold up playback, and the setting prefers the original text
            avoidTranslation = await withTimeoutFallback(showsOriginal, LANGUAGE_DETECTION_TIMEOUT_MS, true)
            if (!this.isCurrentVideoLoad(loadGeneration, videoId)) return
          } else {
            avoidTranslation = showsOriginal
          }
        }

        const playabilityStatus = result.playability_status
        this.playabilityStatus = playabilityStatus.status
        if (!metadataOnly) this.paidTrailerMessage = paidTrailer ? this.getPaidContentMessage(paidTrailer, availableCountries) : null

        if (!metadataOnly && playabilityStatus.status === 'LOGIN_REQUIRED' &&
            (playabilityStatus.error_screen?.reason?.text === 'Private video' || playabilityStatus.reason === 'Private video')) {
          // Private videos cannot be played in FreeTube, as they require to be logged as the owner of the video
          // so there is no point continuing or trying any other backends as it will always fail
          if (this.finishDownloadedPlaybackWithoutMetadata()) return
          this.setNonRetryablePlaybackError('private')
          this.thumbnail = this.getUnavailableVideoThumbnail()
          this.isLoading = false
          this.updateTitle()
          return
        }

        this.adEndTimeUnixMs = adEndTimeUnixMs
        this.hasPaidPromotion = paidPromotionDurationMs !== null
        this.paidPromotionDurationMs = paidPromotionDurationMs ?? 10000
        paidPromotionPromise?.then(durationMs => {
          if (durationMs === null || backendFailed || !this.isCurrentVideoLoad(loadGeneration, videoId)) return
          this.hasPaidPromotion = true
          this.paidPromotionDurationMs = durationMs
        })

        this.isFamilyFriendly = result.basic_info.is_family_safe
        // Comments-disabled status comes from /next, so keep the current state
        // during a /player-only pass while late /next metadata is pending.
        if (result.page[1]) this.commentsDisabled = areLocalCommentsDisabled(result)

        // The settings can change the content language while the video loads
        this.recommendedVideos = parseInRequestLanguage(result, () => result.watch_next_feed
          ?.filter((item) => {
            return item.type === 'CompactVideo' || item.type === 'CompactMovie' ||
              (item.type === 'LockupView' && (item.content_type === 'VIDEO' || item.content_type === 'STATION'))
          })
          .map(parseLocalWatchNextVideo).filter(_ => _)
          // place watched recommended videos last
          .sort(this.sortWatchedVideosLast) ?? [])

        this.videoAnnotations = parseLocalEndscreen(result.endscreen)
        if (this.$store.getters.getAvoidTranslation !== 'disabled') {
          this.videoAnnotations = this.videoAnnotations.map((annotation) => {
            if (!annotation.videoId) {
              return annotation
            }

            const cachedTitle = getCachedPreferredVideoTitle(annotation.videoId, annotation.title)
            if (cachedTitle !== null) {
              return { ...annotation, title: cachedTitle }
            }

            getPreferredVideoTitle(annotation.videoId, annotation.title).then((title) => {
              if (!title || this.$store.getters.getAvoidTranslation === 'disabled' ||
                  !this.isCurrentVideoLoad(loadGeneration, videoId)) {
                return
              }

              this.videoAnnotations = this.videoAnnotations.map((currentAnnotation) =>
                currentAnnotation.id === annotation.id
                  ? { ...currentAnnotation, title }
                  : currentAnnotation
              )
            })

            return annotation
          })
        }

        if (this.showFamilyFriendlyOnly && this.isFamilyFriendly === false) {
          this.isLoading = false
          this.handleVideoEnded()
          return
        }

        this.videoSummary = parseLocalVideoSummary(result.page[1])

        this.videoTitle = avoidTranslation ? originalTitle : localizedTitle
        this.hasResolvedVideoTitle = this.videoTitle.length > 0
        if (!this.hasResolvedVideoTitle) {
          // Reuse the cache and in-flight request used by original-language list titles.
          getOembedTitle(videoId).then(title => {
            if (!title || this.hasResolvedVideoTitle || !this.isCurrentVideoLoad(loadGeneration, videoId)) return
            this.videoTitle = title
            this.hasResolvedVideoTitle = true
            this.updateTitle()
          })
        }
        const localizedViews = result.primary_info?.view_count?.text || descriptionHeader?.views.text
        const viewCount = Number.isFinite(result.basic_info.view_count)
          ? result.basic_info.view_count
          : localizedViews ? parseInRequestLanguage(result, () => parseViewCountText(localizedViews)) : NaN
        this.videoViewCount = Number.isFinite(viewCount) ? viewCount : null
        // The row's title is translated, but its text links to YouTube's Creative Commons page
        this.license = result.secondary_info?.metadata?.rows?.find(element => element.title?.text === 'License' ||
          element.contents?.some(content => content.endpoint?.metadata?.url?.includes('/t/creative_commons')))?.contents[0]?.text
        this.videoGames = parseLocalVideoGames(result)
        this.videoDescriptionSections = parseLocalVideoDescriptionSections(result)
        this.videoMusicTracks = parseLocalVideoMusicTracks(result)

        this.channelCollaborators = parseInRequestLanguage(result, () => parseLocalVideoCollaborators(result))
        const primaryCollaborator = this.channelCollaborators[0]
        const ownerAuthor = result.secondary_info?.owner?.author
        // YouTube.js uses N/A for an owner whose identifying fields were omitted.
        const ownerChannelId = ownerAuthor?.id !== 'N/A' ? ownerAuthor?.id : undefined
        const ownerChannelName = ownerAuthor?.name !== 'N/A' ? ownerAuthor?.name : undefined

        this.channelId = result.basic_info.channel_id ?? ownerChannelId ?? primaryCollaborator?.id ?? descriptionHeader?.channel_navigation_endpoint?.payload?.browseId ?? ''
        this.channelName = result.basic_info.author ?? ownerChannelName ?? primaryCollaborator?.name ?? descriptionHeader?.channel.text ?? ''
        const { authorVerified, authorVerifiedArtist } = getAuthorVerification(ownerAuthor)
        this.channelVerified = authorVerified
        this.channelVerifiedArtist = authorVerifiedArtist
        this.channelThumbnail = primaryCollaborator?.thumbnail || ownerAuthor?.best_thumbnail?.url || descriptionHeader?.channel_thumbnail[0]?.url || descriptionChannel?.channel_avatar[0]?.url || ''
        this.$store.commit('setVideoAvatar', {
          videoId: this.videoId,
          avatar: this.channelThumbnail
        })
        this.setTabAvatar(this.channelThumbnail)

        this.videoCategory = result.basic_info.category ?? ''
        this.videoTags = result.basic_info.keywords ?? []
        this.videoGenreIsMusic = this.videoCategory === 'Music'

        this.updateSubscriptionDetails({
          channelThumbnailUrl: this.channelThumbnail.length === 0 ? null : this.channelThumbnail,
          channelName: this.channelName,
          channelId: this.channelId
        })

        if (!lateWatchNext) {
          this.initializePlaybackRate()
          this.initializeVideoQuality()
        }

        let published
        if (result.page[0]?.microformat?.publish_date) {
          // `result.page[0].microformat.publish_date` example value: `2023-08-12T08:59:59-07:00`
          published = Date.parse(result.page[0].microformat.publish_date)
        } else {
          // text date Jan 1, 2000, not as accurate but better than nothing
          const publishedText = result.primary_info?.published?.text || descriptionHeader?.publish_date.text
          // Date.parse reads "03.04.2026" as March 4, so only English text falls back to it
          published = parseInRequestLanguage(result, () => parseYouTubeDate(publishedText) ??
            (getYouTubeTextLanguage() === 'en' ? Date.parse(publishedText) : NaN))
        }
        this.videoPublished = Number.isFinite(published) ? published : 0

        // The description is HTML, like the parsed text runs, while the short description is plain text
        const shortDescription = escapeHTML(result.basic_info.short_description ?? '')
        let parsedDescription = null
        if (localizedDescription?.runs) {
          try {
            parsedDescription = parseLocalTextRuns(localizedDescription.runs)
          } catch (error) {
            console.error('Failed to extract the localised description, falling back to the standard one.', error, JSON.stringify(localizedDescription.runs))
          }
        }
        const localizedDescriptionText = parsedDescription ?? shortDescription
        // The parsed description shows YouTube's link titles and icons, so keep it unless it is translated
        const originalDescription = parsedDescription !== null &&
          isOriginalLocalText(localizedDescription.runs, result.basic_info.short_description ?? '')
          ? parsedDescription
          : shortDescription
        this.videoDescription = avoidTranslation ? originalDescription : localizedDescriptionText
        // Without the player response, the original texts are unknown.
        this.videoMetadataTexts = result.basic_info.title?.trim() && typeof result.basic_info.short_description === 'string'
          ? {
              title: originalTitle,
              description: result.basic_info.short_description,
              descriptionHtml: originalDescription,
              localizedTitle,
              localizedDescriptionHtml: localizedDescriptionText
            }
          : null

        switch (this.thumbnailPreference) {
          case 'start':
            this.thumbnail = `https://i.ytimg.com/vi/${this.videoId}/maxres1.jpg`
            break
          case 'middle':
            this.thumbnail = `https://i.ytimg.com/vi/${this.videoId}/maxres2.jpg`
            break
          case 'end':
            this.thumbnail = `https://i.ytimg.com/vi/${this.videoId}/maxres3.jpg`
            break
          default:
            this.thumbnail = result.basic_info.thumbnail?.[0]?.url ?? `https://i.ytimg.com/vi/${this.videoId}/maxresdefault.jpg`
            break
        }

        if (this.hideVideoLikesAndDislikes) {
          this.videoLikeCount = null
          this.videoDislikeCount = null
        } else {
          // The likes come right before the views, whose label other languages translate
          const factoids = descriptionHeader?.factoids ?? []
          const descriptionLikes = factoids.find(item => item.is(YTNodes.Factoid) && item.label.text === 'Likes') ??
            (factoids[0]?.is(YTNodes.Factoid) && factoids[1]?.is(YTNodes.ViewCountFactoid) ? factoids[0] : undefined)
          const likeCount = Number.isFinite(result.basic_info.like_count)
            ? result.basic_info.like_count
            : parseInRequestLanguage(result, () => parseLocalSubscriberCount(descriptionLikes?.accessibility_text ?? descriptionLikes?.value.text ?? ''))
          // Only /next has the like count
          this.videoLikeCount = !result.page[1] ? null : isNaN(likeCount) ? 0 : likeCount

          if (!lateWatchNext) {
            // YouTube doesn't return dislikes anymore
            this.videoDislikeCount = null

            if (this.useReturnYouTubeDislikes) {
              afterPlaybackStarts().then(() => {
                if (!backendFailed && this.isCurrentVideoLoad(loadGeneration, videoId)) this.fetchVideoDislikes()
              })
            }
          }
        }

        this.isLive = !!result.basic_info.is_live
        this.isLiveDvrEnabled = isLiveDvrEnabled ?? null
        this.isUpcoming = !!result.basic_info.is_upcoming
        // Like a private video, an upcoming one without a trailer has nothing to play
        // and never ends, so it would stop the playlist until it starts. A downloaded
        // copy already plays, so a metadata-only load must not skip it.
        if (!metadataOnly) this.skipUnavailablePlaylistVideo ||= this.isUpcoming && this.playabilityStatus !== 'OK'
        this.isLiveContent = !!result.basic_info.is_live_content
        this.isPremiere = isPremiere === true
        this.isPostLiveDvr = !!result.basic_info.is_post_live_dvr
        this.isUnlisted = !!result.basic_info.is_unlisted
        // The badges come with the /next data, which can arrive after the /player data.
        this.isMembersOnlyVideo = result.primary_info
          ? result.primary_info.badges?.some(badge => badge.style === 'BADGE_STYLE_TYPE_MEMBERS_ONLY') ?? false
          : null
        this.hasAiGeneratedContent = (result.primary_info?.badges?.some(badge => badge.label === 'AI') ?? false) ||
          (this.contentDisclosures?.some(item => item.isAiGenerated || /\b(ai|artificial intelligence|altered|synthetic)\b/i.test(item.label)) ?? false)

        if (this.isLive && !this.isLiveContent) {
          this.videoPublished = result.basic_info.start_timestamp.getTime()
        }

        const subscriberCountText = result.secondary_info?.owner?.subscriber_count?.text?.trim() || descriptionChannel?.section_subtitle.text
        const subCount = parseInRequestLanguage(result, () => parseLocalSubscriberCount(subscriberCountText ?? ''))

        if (!isNaN(subCount)) {
          this.channelSubscriptionCountText = subCount >= 10000 ? formatNumber(subCount, { notation: 'compact' }) : formatSubscriberCount(subCount)
        } else {
          this.channelSubscriptionCountText = ''
        }

        let chapters = []
        let chaptersKind = 'chapters'
        this.videoPopularity = this.isLive ? [] : getVideoPopularity(result)
        if (!this.hideChapters) {
          const markersMap = result.player_overlays?.decorated_player_bar?.player_bar?.markers_map
          const chaptersMarker = markersMap?.find(marker => marker.marker_key === 'DESCRIPTION_CHAPTERS') ??
            markersMap?.find(marker => marker.marker_key === 'AUTO_CHAPTERS')
          const rawChapters = chaptersMarker?.value.chapters

          if (rawChapters && !avoidTranslation) {
            if (chaptersMarker.marker_key === 'AUTO_CHAPTERS') chaptersKind = 'autoChapters'
            for (const chapter of rawChapters) {
              const start = chapter.time_range_start_millis / 1000

              chapters.push({
                title: chapter.title.text,
                timestamp: formatDurationAsTimestamp(start),
                startSeconds: start,
                endSeconds: 0,
                thumbnail: chapter.thumbnail[0]
              })
            }
          } else {
            /** @type {import('youtubei.js').YTNodes.MacroMarkersList | null | undefined} */
            const macroMarkersList = result.page[1]?.engagement_panels
              ?.find(pannel => pannel.panel_identifier === 'engagement-panel-macro-markers-auto-chapters')?.content

            if (macroMarkersList && !avoidTranslation) {
              for (const item of macroMarkersList.contents) {
                if (item instanceof YTNodes.MacroMarkersListItem) {
                  chapters.push({
                    title: item.title.text,
                    timestamp: item.time_description.text,
                    startSeconds: Utils.timeToSeconds(item.time_description.text),
                    endSeconds: 0,
                    thumbnail: item.thumbnail[0]
                  })
                }
              }
              chaptersKind = macroMarkersList.contents.some(item => item instanceof YTNodes.MacroMarkersInfoItem)
                ? 'autoChapters'
                : 'keyMoments'
            } else {
              const chapterDescription = avoidTranslation
                ? result.basic_info.short_description
                : localizedDescription?.text || result.basic_info.short_description
              chapters = this.extractChaptersFromDescription(chapterDescription ?? '')
            }
          }

          if (chapters.length > 0) {
            this.finalizeChapters(chapters, result.basic_info.duration)
          } else if (!watchNextPromise) {
            // Community chapters are optional: keep playback and the page skeleton
            // independent of SponsorBlock's response time.
            afterPlaybackStarts().then(() => this.getSponsorBlockCommunityChapters(result.basic_info.duration)).then(chapters => {
              if (backendFailed || !this.isCurrentVideoLoad(loadGeneration, videoId) || this.hideChapters) return
              this.videoChapters = chapters
            })
          }
        }

        this.videoChapters = chapters
        this.videoChaptersKind = chaptersKind

        // The apostrophe is intentionally that one (char code 8217), because that is the one YouTube uses
        const BOT_MESSAGE = 'Sign in to confirm you’re not a bot'

        const isDrmProtected = result.streaming_data?.adaptive_formats.some(format => format.drm_families || format.drm_track_type)

        if (!metadataOnly && (playabilityStatus.status === 'UNPLAYABLE' || playabilityStatus.status === 'LOGIN_REQUIRED' || isDrmProtected)) {
          if (playabilityStatus.error_screen?.offer_id === 'sponsors_only_video') {
            this.setRestrictedPlaybackError('members')
          } else if (paidContent) {
            // Before the age gate, which can be the trailer's. Other backends and yt-dlp can't play it either.
            if (this.finishDownloadedPlaybackWithoutMetadata()) return
            this.setNonRetryablePlaybackError('paid', this.getPaidContentMessage(paidContent, availableCountries))
            this.isLoading = false
            this.updateTitle()
            return
          } else if (isAgeRestricted || playabilityStatus.reason === 'Sign in to confirm your age' || (result.has_trailer && result.getTrailerInfo() === null)) {
            this.setRestrictedPlaybackError('age')
          } else if (isDrmProtected) {
            // DRM protected videos (e.g. movies) cannot be played in FreeTube,
            // as they require the proprietary and closed source Wideview CDM which is understandably not included in standard Electron builds
            this.setNonRetryablePlaybackError('drm')
            this.isLoading = false
            this.updateTitle()
            return
          }

          if (this.restrictedPlaybackError === null) {
            let errorText

            if (playabilityStatus.reason === BOT_MESSAGE || playabilityStatus.reason === 'Please sign in') {
              errorText = this.getIpBlockMessage()
              this.ipBlockDetectedInCurrentChain = true
            } else if (isRegionRestricted) {
              errorText = this.getRegionRestrictedMessage(availableCountries)
            } else {
              errorText = `[${playabilityStatus.status}] ${playabilityStatus.reason}`

              const subreason = getPlayabilitySubreason(playabilityStatus)
              if (subreason) {
                errorText += `: ${subreason}`
              }
            }

            const tryingYtDlpForIpBlock =
              this.isYtDlpPlaybackRequested() &&
              this.ipBlockDetectedInCurrentChain

            if (tryingYtDlpForIpBlock) {
              console.warn('Built-in metadata is IP blocked; continuing so yt-dlp can provide the playback source')
            } else if (this.backendFallback) {
              throw new Error(errorText)
            } else {
              const didReload = await this.runIpBlockRecoveryScriptAndReload()
              if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }
              if (didReload) {
                return
              }

              if (this.finishDownloadedPlaybackWithoutMetadata()) return
              this.errorMessage = errorText
              this.isLoading = false
              this.updateTitle()
              return
            }
          }
        }

        // Streams that have ended keep their chat around as a replay, which is played back
        // in sync with the video instead of in real time.
        if (result.livechat && (this.isLive || this.isUpcoming || result.livechat.is_replay)) {
          this.liveChat = result.getLiveChat()
          this.liveChatIsReplay = this.liveChat.is_replay
        } else {
          this.liveChat = null
          this.liveChatIsReplay = false
        }

        if (!metadataOnly && (this.isLive || this.isPostLiveDvr) && !this.isUpcoming) {
          let useRemoteManifest = true

          // Unlike for videos, SABR withholds live media after about 30 seconds
          // from a session pending attestation, and HLS needs no attestation.
          // Live captions are text formats, and SABR only plays their WebVTT one.
          const liveTargetDurationSec = this.isLive && !this.isPostLiveDvr && poToken && isAttestedPoToken(poToken) &&
            result.streaming_data?.server_abr_streaming_url &&
            result.player_config?.media_common_config.media_ustreamer_request_config &&
            isSabrLiveBroadcastUrl(result.streaming_data.server_abr_streaming_url) &&
            (!result.streaming_data.adaptive_formats.some(format => format.has_text) ||
              result.streaming_data.adaptive_formats.some(format => format.itag === SABR_LIVE_CAPTION_ITAG))
            ? getSabrLiveTargetDuration(result.streaming_data.adaptive_formats)
            : null

          if (liveTargetDurationSec !== null) {
            // Only SABR offers ongoing streams above 1080p and their full DVR window
            this.manifestSrc = this.createLocalSabrManifest(result, { poToken, mintPoToken }, clientInfo, [], liveTargetDurationSec)
            this.manifestMimeType = MANIFEST_TYPE_SABR
            useRemoteManifest = false
          } else if (this.isPostLiveDvr) {
            // I wasn't able to get SABR working with Post-Live-DVR yet, so for the moment we'll use YouTube's provided DASH manifest instead.
            // It only contains the last 4 hours of the stream, instead of starting from the beginning but that is better than nothing.
            if (
              result.streaming_data.adaptive_formats[0]?.url ||
              result.streaming_data.adaptive_formats[0]?.signature_cipher ||
              result.streaming_data.adaptive_formats[0]?.cipher
            ) {
              try {
                const manifestSrc = await this.createLocalDashManifest(result, true)
                if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }
                this.manifestSrc = manifestSrc
                this.manifestMimeType = MANIFEST_TYPE_DASH
                useRemoteManifest = false
              } catch (error) {
                if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }
                console.error(`Failed to generate DASH manifest for this Post Live DVR video ${this.videoId}, falling back to using YouTube's provided one...`, error)
              }
            }
          }

          if (useRemoteManifest) {
            // Without SABR, ongoing streams and premieres use HLS at the live edge.
            // Remote DASH can advertise a rewind range whose segments are unavailable.
            const hlsManifestUrl = result.streaming_data?.hls_manifest_url ?? androidLiveHlsManifestUrl
            const dashManifestUrl = this.isPostLiveDvr
              ? result.streaming_data?.dash_manifest_url ??
                ((getLiveDvrWindowSeconds(hlsManifestUrl) ?? 0) <= 30 ? androidLiveDashManifestUrl : null)
              : null
            if (dashManifestUrl) {
              this.manifestSrc = dashManifestUrl
              this.manifestMimeType = MANIFEST_TYPE_DASH
            } else {
              // A blocked live player response can contain all watch-page metadata
              // without either manifest URL. Keep the missing source as `null`, as
              // expected by the player availability checks, while yt-dlp extracts
              // its independent HLS manifest.
              this.manifestSrc = hlsManifestUrl
              this.manifestMimeType = MANIFEST_TYPE_HLS
            }
          }

          this.streamingDataExpiryDate = result.streaming_data?.expires ?? null

          if (this.activeFormat === 'legacy') {
            this.activeFormat = 'dash'
          }
        } else if (this.isUpcoming) {
          this.setUpcomingStart(result.basic_info.start_timestamp, loadGeneration, videoId)
        }

        if (this.isPostLiveDvr) {
          // Resuming from the history needs the length before the player loads,
          // which then replaces it with the duration it can play
          if (!this.videoPlayerLoaded) this.videoLengthSeconds = result.basic_info.duration
        } else if ((!this.isUpcoming && !this.isLive) || (this.isUpcoming && this.playabilityStatus === 'OK')) {
          this.videoLengthSeconds = result.basic_info.duration
          if (result.streaming_data) {
            if (!metadataOnly) this.streamingDataExpiryDate = result.streaming_data.expires

            if (!metadataOnly && result.streaming_data.formats.length > 0) {
              this.legacyFormats = result.streaming_data.formats.map(mapLocalLegacyFormat)
            }

            // The late /next data has the same captions, which are already loaded
            if (result.captions && !lateWatchNext) {
              const captionTranslationLanguages = result.captions.translation_languages ?? []
              // Only set when the video has multiple audio tracks, e.g. AI dubs
              const originalLanguage = result.streaming_data.adaptive_formats.find(format => format.has_audio && format.is_original)?.language
              const captionLanguages = result.captions.caption_tracks?.map(caption => caption.language_code) ?? []
              const captionTracks = result.captions?.caption_tracks?.map((caption) => {
                const url = new URL(caption.base_url)
                url.searchParams.set('fmt', 'vtt')

                return {
                  id: caption.vss_id,
                  url: url.toString(),
                  label: caption.name.text,
                  language: caption.language_code,
                  mimeType: 'text/vtt',
                  isAutoGenerated: caption.kind === 'asr',
                  isDubbed: caption.kind === 'asr' &&
                    isDubbedCaptionLanguage(caption.language_code, originalLanguage, captionLanguages),
                  isOriginalLanguage: !!originalLanguage && isSameBaseLanguage(caption.language_code, originalLanguage)
                }
              }) ?? []

              this.$store.commit('setYouTubeCaptionLanguageCodes', captionTranslationLanguages)
              this.captionTranslations = captionTranslationLanguages.map(language =>
                this.getTranslatedCaption(result.captions, language, originalLanguage)
              ).filter(Boolean)

              if (captionTracks.length > 0) {
                const languagesSet = new Set([this.preferredCaptionLocale, this.preferredCaptionLocale.split('-')[0]])

                // special cases
                switch (this.preferredCaptionLocale) {
                  case 'nn':
                  case 'nb-NO':
                    // according to https://en.wikipedia.org/wiki/List_of_ISO_639-1_codes
                    // "no" is the macro language for "nb" and "nn"
                    languagesSet.add('no')
                    break
                  case 'he':
                    // according to https://en.wikipedia.org/wiki/List_of_ISO_639-1_codes
                    // "iw" is the old/original code for Hewbrew, these days it's "he"
                    languagesSet.add('iw')
                    break
                }

                const originalCaptionTracks = captionTracks.filter(captionTrack => !captionTrack.isDubbed)
                const hasPreferredCaption = findCaptionByLocale(originalCaptionTracks, this.preferredCaptionLocale) ||
                  originalCaptionTracks.some(captionTrack => languagesSet.has(captionTrack.language))

                // The last auto-translation picked in the player wins over original tracks, as those can be incomplete
                const rememberedTranslation = this.getRememberedTranslatedCaption(result.captions, originalLanguage)

                if (rememberedTranslation) {
                  captionTracks.push(rememberedTranslation)
                } else if (!hasPreferredCaption) {
                  const translatedCaptionTrack = this.getTranslatedLocaleCaption(result.captions, languagesSet, originalLanguage)

                  if (translatedCaptionTrack) {
                    captionTracks.push(translatedCaptionTrack)
                  }
                }
              }

              this.captions = sortCaptions(captionTracks, this.preferredCaptionLocale)
            }
          } else if (!metadataOnly &&
            this.restrictedPlaybackError === null &&
            !this.isYtDlpPlaybackRequested()
          ) {
            // video might be region locked or something else. This leads to no formats being available
            this.showTabToast({
              message: this.t('This video is unavailable because of missing formats. This can happen due to country unavailability.'),
              time: 7000,
              icon: ['fas', 'circle-exclamation'],
            })
            this.handleVideoEnded()
            return
          } else if (!metadataOnly && this.restrictedPlaybackError === null) {
            console.warn('Built-in metadata has no streams; continuing so yt-dlp can provide the playback source')
          }

          // The loudness describes the video's audio, so it also applies when yt-dlp provides the streams
          this.loudnessDb = result.player_config?.audio_config.loudness_db ?? null
          this.audioFormatLoudnessDb = getAudioFormatLoudness(
            result.streaming_data?.adaptive_formats ?? [],
            result.player_config?.audio_config.enable_per_format_loudness
          )

          let storyboard

          if (result.storyboards?.type === 'PlayerStoryboardSpec' && !lateWatchNext) {
            /** @type {import('youtubei.js/dist/src/parser/classes/PlayerStoryboardSpec').StoryboardData[]} */
            let source = result.storyboards.boards
            if (getViewportWidth() < 500) {
              source = source.filter((board) => board.thumbnail_height <= 90)
            }

            storyboard = source.at(-1)
            if (storyboard) {
              this.videoStoryboardSrc = this.createLocalStoryboardUrls(storyboard)
            }
          }

          let vrHlsManifestUrl = null
          if (!metadataOnly && this.restrictedPlaybackError === null && result.streaming_data) {
            this.vrProjection = [
              ...(result.streaming_data.adaptive_formats ?? []),
              ...(result.streaming_data.formats ?? [])
            ]
              .find(format => {
                return format.has_video &&
                  typeof format.projection_type === 'string' &&
                  format.projection_type !== 'RECTANGULAR'
              })
              ?.projection_type ?? null
            // The panoramic HLS rendition of VR180 videos is a flat view, so their
            // mesh streams, which pack both eyes' half spheres, are shown instead
            if (this.vrProjection === 'MESH' && videoInfo.isVr180) {
              this.vrProjection = 'VR180'
            }

            if (this.vrProjection === 'MESH' && !this.isYtDlpPlaybackRequested()) {
              this.vrStreamsPending = true
              this.isLoading = false
              this.updateTitle()
              const switchGeneration = this.playbackEngineSwitchGeneration
              let url = result.streaming_data.hls_manifest_url
              let playable = url && await probeHlsManifest(url)
              if (!this.isCurrentVideoLoad(loadGeneration, videoId)) return
              if (!playable && switchGeneration === this.playbackEngineSwitchGeneration && !this.isYtDlpPlaybackRequested()) {
                url = await videoInfo.getVrHlsManifest?.()
                if (!this.isCurrentVideoLoad(loadGeneration, videoId)) return
                playable = url && await probeHlsManifest(url)
                if (!this.isCurrentVideoLoad(loadGeneration, videoId)) return
              }
              if (playable && switchGeneration === this.playbackEngineSwitchGeneration && !this.isYtDlpPlaybackRequested()) {
                vrHlsManifestUrl = url
                this.vrProjection = 'EQUIRECTANGULAR'
              }
            }

            if (this.vrProjection === 'MESH' && supportsYtDlp && this.videoPlaybackEngine === 'built-in' &&
              this.$store.getters.getPlaybackEngineFallback) {
              this.playbackEngineFallbackTarget = 'yt-dlp'
            }
          }

          if (vrHlsManifestUrl !== null) {
            this.manifestSrc = vrHlsManifestUrl
            this.manifestMimeType = MANIFEST_TYPE_HLS
            this.streamingDataExpiryDate = this.extractExpiryDateFromStreamingUrl(vrHlsManifestUrl)
            this.activeFormat = 'dash'
          } else if (!metadataOnly && this.restrictedPlaybackError === null && result.streaming_data?.adaptive_formats.length > 0) {
            if (
              poToken &&
              videoInfo.info.streaming_data?.server_abr_streaming_url &&
              videoInfo.info.player_config.media_common_config.media_ustreamer_request_config
            ) {
              const storyboards = storyboard
                ? [{
                    templateUrl: storyboard.template_url,
                    mimeType: 'image/webp',
                    columns: storyboard.columns,
                    rows: storyboard.rows,
                    thumbnailCount: storyboard.thumbnail_count,
                    thumbnailWidth: storyboard.thumbnail_width,
                    thumbnailHeight: storyboard.thumbnail_height,
                    storyboardCount: storyboard.storyboard_count,
                    interval: storyboard.interval > 0 ? storyboard.interval / 1000 : 0
                  }]
                : []

              this.manifestSrc = this.createLocalSabrManifest(result, { poToken, mintPoToken }, clientInfo, storyboards)
              this.manifestMimeType = MANIFEST_TYPE_SABR
            } else if (
              result.streaming_data.adaptive_formats[0]?.url ||
              result.streaming_data.adaptive_formats[0]?.signature_cipher ||
              result.streaming_data.adaptive_formats[0]?.cipher
            ) {
              const manifestSrc = await this.createLocalDashManifest(result)
              if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }
              this.manifestSrc = manifestSrc
              this.manifestMimeType = MANIFEST_TYPE_DASH
              this.refreshVisionOsStreams = videoInfo.refreshVisionOsStreams ?? null
              this.loadWebLegacyFormats = videoInfo.loadLegacyFormats ?? null
            } else {
              this.manifestSrc = null
              // yt-dlp provides the streams. Android loads for it skip the token
              // that SABR needs, so missing stream URLs are expected there.
              if (!this.isYtDlpPlaybackRequested()) {
                // Neither a SABR streaming URL nor playable adaptive format URLs,
                // so the only thing left is the 360p legacy stream. This is a
                // silent quality drop, so make it identifiable in the logs.
                console.error(`No SABR or adaptive stream URLs for ${this.videoId}, falling back to the legacy formats...`)
                this.enableLegacyFormat()
              }
            }
          } else if (!metadataOnly && this.restrictedPlaybackError === null) {
            this.manifestSrc = null
            if (!this.isYtDlpPlaybackRequested()) {
              console.error(`No adaptive formats for ${this.videoId}, falling back to the legacy formats...`)
              this.enableLegacyFormat()
            }
          }
        }

        if (!metadataOnly && !this.isUpcoming && this.restrictedPlaybackError === null) {
          // A download caches the online source, which the user can switch back to.
          this.alignActiveFormatWithAvailableSources()
          // yt-dlp would request the paid video, not its trailer
          if (!this.applyDownloadedPlaybackSource() && !this.isPaidTrailer) {
            // Deliberately not awaited, so that the metadata (title, description,
            // comments, recommendations, ...) is shown while yt-dlp is still extracting.
            this.applyYtDlpPlaybackSource(loadGeneration, videoId)
          }
        }

        // Playback that started from the visionOS streams gets the WEB legacy formats with the late metadata
        if (metadataOnly && lateWatchNext && videoInfo.loadLegacyFormats && this.loadWebLegacyFormats === null &&
          this.refreshVisionOsStreams !== null) {
          this.loadWebLegacyFormats = videoInfo.loadLegacyFormats
        }

        this.updateShortsPlayerState(
          result.basic_info.duration,
          result.streaming_data?.adaptive_formats
        )
        if (!metadataOnly && this.customShortsPlayerActive && !watchPageIpBlocked && playabilityStatus.status === 'OK') {
          const currentKey = this.getShortsExtractionKey(videoId, 'local')
          if (shortsExtractionKey === currentKey) {
            this.shortsPlaybackCache.set(currentKey, videoInfo)
          }
        }
        this.updateShortThumbnail()
        if (this.isShort && !lateWatchNext) {
          this.loadLocalShortLinkedVideo(this.videoId)
        }
        this.finishMetadataLoad()
        this.updateTitle()
        if (lateWatchNext) {
          this.watchNextPending = false
          this.updateVideoMetadataCache()
          // Playback may have saved the /player title, description, and date already.
          if (this.rememberHistory && this.playbackHistoryStarted) {
            this.refreshHistoryMetadata(loadGeneration, videoId)
          }
        } else if (watchNextPromise) {
          lateWatchNextStarted = true
          this.applyLateWatchNext(loadGeneration, videoInfo)
        }
      } catch (err) {
        backendFailed = true
        if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }
        if (err.postId) {
          this.tabRouter.replace({ path: `/post/${err.postId}` })
          return
        }
        metadataOnly ||= this.settleDownloadedPlaybackFallback()

        let handledError = err
        if (err.isIpBlock) {
          this.ipBlockDetectedInCurrentChain = true
          handledError = new Error(this.getIpBlockMessage(), { cause: err })
        }

        const canFallback = this.backendPreference === 'local' && this.backendFallback &&
          !handledError.toString().includes('private') && !handledError.toString().includes('unavailable')
        if (metadataOnly) {
          if (canFallback) return this.getVideoInformationInvidious(loadGeneration, true)
          console.error('Could not restore downloaded video metadata', handledError)
          return
        }

        console.error(handledError)
        if (canFallback) {
          const errorMessage = this.t('Local API Error (Click to copy)')
          showApiErrorToast(errorMessage, handledError, this.showTabToast)
          this.showTabToast({ message: this.t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
          this.getVideoInformationInvidious(loadGeneration)
        } else {
          const didReload = await this.runIpBlockRecoveryScriptAndReload()
          if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }
          if (didReload) {
            return
          }

          if (this.finishDownloadedPlaybackWithoutMetadata()) return

          // Switching to yt-dlp during the recovery above can already play the video
          const ytDlpPlaying = this.activePlaybackEngine === 'yt-dlp' &&
            (this.manifestSrc !== null || this.legacyFormats.length > 0)
          // youtubei.js rejects an ERROR status, such as for a removed video,
          // without YouTube's reason. YouTube has no comments for these either.
          const refusal = handledError.info?.status === 'ERROR' ? handledError.info : null
          if (refusal && !ytDlpPlaying) this.playabilityStatus = refusal.status

          this.isLoading = false
          this.updateTitle()

          if (!ytDlpPlaying) {
            this.thumbnail ||= this.getUnavailableVideoThumbnail()
            const subreason = refusal?.reason ? getPlayabilitySubreason(refusal) : undefined
            this.errorMessage = refusal?.reason
              ? `[${refusal.status}] ${refusal.reason}${subreason ? `: ${subreason}` : ''}`
              : handledError.message || handledError.toString()
          }
        }
      } finally {
        if (this.isCurrentVideoLoad(loadGeneration, videoId)) {
          this.vrStreamsPending = false
          if (!lateWatchNext && !lateWatchNextStarted && this.watchNextPending) {
            // Nothing waits for /next anymore, but the cache must not keep the /player metadata
            this.videoMetadataIncomplete = true
            this.watchNextPending = false
          } else if (lateWatchNext) {
            this.watchNextPending = false
          }
        }
      }
    },

    /**
     * Fills in the metadata that waited for /next, or what's possible without it.
     * @param {number} loadGeneration
     * @param {Awaited<ReturnType<typeof getLocalVideoInfo>>} videoInfo
     */
    applyLateWatchNext: async function (loadGeneration, videoInfo) {
      const afterPlaybackStarts = this.getAfterPlaybackStarts()
      const late = await videoInfo.watchNextPromise.catch(error => {
        console.warn(`Could not load the /next data of ${videoInfo.info.basic_info.id}`, error)
        // The /player metadata fills in, but must not be cached as if it were complete
        if (this.isCurrentVideoLoad(loadGeneration, videoInfo.info.basic_info.id)) this.videoMetadataIncomplete = true
        return null
      })
      if (late?.watchNextFailed && this.isCurrentVideoLoad(loadGeneration, videoInfo.info.basic_info.id)) {
        this.videoMetadataIncomplete = true
      }
      // Rendering the rest of the page must not delay the first frames
      await afterPlaybackStarts()
      await this.getVideoInformationLocal(
        loadGeneration,
        true,
        Promise.resolve({ ...videoInfo, ...late, watchNextPromise: undefined }),
        undefined,
        true
      )
    },

    getVideoInformationInvidious: async function (loadGeneration = ++this.videoLoadGeneration, metadataOnly = false) {
      if (this.firstLoad && !metadataOnly) {
        this.isLoading = true
      }

      const videoId = this.tabRoute.params.id
      await initializeNetworkRecovery().ready
      if (!this.isCurrentVideoLoad(loadGeneration, videoId)) return
      if (getConnectionState() === 'offline') {
        if (metadataOnly || this.finishDownloadedPlaybackWithoutMetadata()) return
        // The shared network queue resumes this request when connectivity returns.
      }
      if (!metadataOnly) this.scheduleDownloadedPlaybackFallback(loadGeneration, videoId)

      // Also used as the fallback of the local API, which always falls back to Invidious
      const isYattee = this.backendPreference === 'yattee'
      const apiBackend = isYattee ? 'yattee' : 'invidious'
      const shortsExtractionKey = this.customShortsPlayerActive && !metadataOnly
        ? this.getShortsExtractionKey(videoId, apiBackend)
        : null
      let backendFailed = false
      return (this.customShortsPlayerActive && !metadataOnly
        ? this.getShortsVideoInformation(videoId, apiBackend)
        : invidiousGetVideoInformation(videoId))
        .then(async result => {
          if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }
          metadataOnly ||= this.settleDownloadedPlaybackFallback()

          if (result.error) {
            throw new Error(result.error)
          }

          this.videoTitle = result.title
          this.hasResolvedVideoTitle = this.videoTitle.length > 0
          this.videoViewCount = result.viewCount
          this.hasPaidPromotion = result.paid

          const subCount = parseLocalSubscriberCount(result.subCountText)
          if (!isNaN(subCount)) {
            this.channelSubscriptionCountText = subCount >= 10000 ? formatNumber(subCount, { notation: 'compact' }) : formatSubscriberCount(subCount)
          } else {
            this.channelSubscriptionCountText = ''
          }

          if (this.hideVideoLikesAndDislikes) {
            this.videoLikeCount = null
            this.videoDislikeCount = null
          } else {
            this.videoLikeCount = result.likeCount
            this.videoDislikeCount = result.dislikeCount

            if (this.useReturnYouTubeDislikes) {
              this.getAfterPlaybackStarts()().then(() => {
                if (!backendFailed && this.isCurrentVideoLoad(loadGeneration, videoId) &&
                  !this.hideVideoLikesAndDislikes && this.useReturnYouTubeDislikes) {
                  this.fetchVideoDislikes()
                }
              })
            }
          }

          this.videoCategory = result.genre ?? ''
          this.videoTags = result.keywords ?? []
          this.videoMusicTracks = parseVideoMusicTracks(result.musicTracks)
          this.videoGenreIsMusic = this.videoCategory === 'Music'
          this.musicMediaType = result.musicMediaType

          this.channelId = result.authorId
          // Invidious cannot load members-only videos.
          this.isMembersOnlyVideo = false
          this.channelName = result.author
          this.channelVerified = result.authorVerified === true
          this.channelVerifiedArtist = false
          this.channelCollaborators = []
          const channelThumb = result.authorThumbnails.at(-1)
          this.channelThumbnail = channelThumb ? youtubeImageUrlToInvidious(channelThumb.url) : ''
          this.$store.commit('setVideoAvatar', {
            videoId: this.videoId,
            avatar: this.channelThumbnail
          })
          this.setTabAvatar(this.channelThumbnail)
          this.updateSubscriptionDetails({
            channelThumbnailUrl: channelThumb?.url,
            channelName: result.author,
            channelId: result.authorId
          })

          this.initializePlaybackRate()
          this.initializeVideoQuality()

          this.videoPublished = result.published * 1000
          this.videoDescription = result.description ?? ''
          this.videoDescriptionHtml = result.descriptionHtml
          const recommendedVideos = result.recommendedVideos

          // The recommended videos currently use yyyy-mm-ddThh:mm:ss for the published timestamp
          // whereas the rest of the API uses unix timestamps, correct that here
          recommendedVideos.forEach((video) => {
            if (typeof video.published === 'string') {
              video.published = Date.parse(video.published)
            }
          })

          // place watched recommended videos last
          this.recommendedVideos = recommendedVideos.sort(this.sortWatchedVideosLast)

          this.isLive = result.liveNow
          this.isUpcoming = result.isUpcoming === true
          this.isLiveDvrEnabled = null
          this.isPremiere = this.isLive && result.premiereTimestamp > 0
          this.isFamilyFriendly = result.isFamilyFriendly
          this.isPostLiveDvr = !!result.isPostLiveDvr
          this.contentDisclosures = null
          this.infoPanels = null
          this.hasAiGeneratedContent = false
          this.isUnlisted = !result.isListed

          this.captions = sortCaptions(result.captions.map(caption => {
            return {
              // Yattee servers return absolute URLs
              url: isYattee ? caption.url : this.currentInvidiousInstanceUrl + caption.url,
              label: caption.label,
              language: caption.language_code,
              mimeType: 'text/vtt'
            }
          }), this.preferredCaptionLocale)

          if (isYattee) {
            // Yattee servers don't proxy images, so they come from YouTube like with the local API
            const storyboard = this.isLive || this.isPostLiveDvr ? null : getYatteeStoryboard(result.storyboards)
            this.videoStoryboardSrc = storyboard
              ? `data:text/vtt;charset=utf-8,${encodeURIComponent(buildVTTFileLocally(storyboard, result.lengthSeconds))}`
              : null
          } else if (!this.isLive && !this.isPostLiveDvr && !this.isUpcoming) {
            this.videoStoryboardSrc = `${this.currentInvidiousInstanceUrl}/api/v1/storyboards/${this.videoId}?height=90`
          }

          const thumbnailOrigin = isYattee ? 'https://i.ytimg.com' : this.currentInvidiousInstanceUrl
          switch (this.thumbnailPreference) {
            case 'start':
              this.thumbnail = `${thumbnailOrigin}/vi/${this.videoId}/maxres1.jpg`
              break
            case 'middle':
              this.thumbnail = `${thumbnailOrigin}/vi/${this.videoId}/maxres2.jpg`
              break
            case 'end':
              this.thumbnail = `${thumbnailOrigin}/vi/${this.videoId}/maxres3.jpg`
              break
            default:
              this.thumbnail = isYattee
                ? [...result.videoThumbnails].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url ??
                  `https://i.ytimg.com/vi/${this.videoId}/hqdefault.jpg`
                : new URL(result.videoThumbnails[0].url, this.currentInvidiousInstanceUrl).toString()
              break
          }

          let chapters = []
          if (!this.hideChapters) {
            chapters = this.extractChaptersFromDescription(result.description)

            if (chapters.length > 0) {
              this.finalizeChapters(chapters, result.lengthSeconds)
            } else {
              this.getAfterPlaybackStarts()().then(() => {
                if (backendFailed || !this.isCurrentVideoLoad(loadGeneration, videoId) || this.hideChapters) return
                this.getSponsorBlockCommunityChapters(result.lengthSeconds).then(chapters => {
                  if (backendFailed || !this.isCurrentVideoLoad(loadGeneration, videoId) || this.hideChapters) return
                  this.videoChapters = chapters
                })
              })
            }
          }
          this.videoChapters = chapters
          this.videoChaptersKind = 'chapters'

          if (isYattee && !metadataOnly && process.env.IS_CAPACITOR && !process.env.IS_IOS && !isYatteeServerPlayableOnAndroid(this.apiServerUrl)) {
            throw new Error(this.t('Yattee Server.Errors.HTTPS required'))
          }

          if (this.isPostLiveDvr && !this.videoPlayerLoaded) {
            // Resuming from the history needs the length before the player loads,
            // which then replaces it with the duration it can play
            this.videoLengthSeconds = result.lengthSeconds
          }

          if (this.isUpcoming) {
            // Invidious has no trailers, so an upcoming video has nothing to play yet
            this.setUpcomingStart(result.premiereTimestamp > 0 ? new Date(result.premiereTimestamp * 1000) : null, loadGeneration, videoId)
          } else if (!metadataOnly && (this.isLive || this.isPostLiveDvr)) {
            // The live DASH manifest is currently unusable as it returns 403s after 1 minute of playback
            // so we have to use the HLS one for now.
            // Leaving the code here commented out in case we can use it again in the future
            // const url = `${this.currentInvidiousInstanceUrl}/api/manifest/dash/id/${this.videoId}`

            // // Proxying doesn't work for live or post live DVR DASH, so use HLS instead
            // // https://github.com/iv-org/invidious/pull/4589
            // if (this.proxyVideos) {

            let hlsManifestUrl = result.hlsUrl

            if (isYattee) {
              if (!hlsManifestUrl) {
                throw this.createYatteeMissingStreamsError()
              }
              this.streamingDataExpiryDate = getYatteeStreamExpiry(hlsManifestUrl)
            } else {
              if (!hlsManifestUrl) {
                throw new Error('Invidious returned no HLS manifest for this live stream')
              }
              this.streamingDataExpiryDate = this.extractExpiryDateFromStreamingUrl(result.adaptiveFormats[0].url)
            }

            if (!isYattee) {
              // Invidious returns a relative URL when it has no domain configured
              const url = new URL(hlsManifestUrl, this.currentInvidiousInstanceUrl)
              if (this.proxyVideos) {
                url.searchParams.set('local', 'true')
              }
              hlsManifestUrl = url.toString()
            }

            this.manifestSrc = hlsManifestUrl
            this.manifestMimeType = MANIFEST_TYPE_HLS

            // The HLS manifests only contain combined audio+video streams, so we can't do audio only
            if (this.activeFormat === 'audio') {
              this.activeFormat = 'dash'
            }
            // } else {
            //   this.manifestSrc = url
            //   this.manifestMimeType = MANIFEST_TYPE_DASH
            // }

            this.legacyFormats = []

            if (this.activeFormat === 'legacy') {
              this.activeFormat = 'dash'
            }
          } else {
            this.videoLengthSeconds = result.lengthSeconds

            if (!metadataOnly) {
              if (isYattee) {
                if (result.adaptiveFormats.length === 0 && result.formatStreams.length === 0) {
                  throw this.createYatteeMissingStreamsError()
                }
                this.streamingDataExpiryDate = getYatteeStreamExpiry((result.adaptiveFormats[0] ?? result.formatStreams[0]).url)
              } else {
                this.streamingDataExpiryDate = this.extractExpiryDateFromStreamingUrl(result.adaptiveFormats[0].url)
              }

              this.legacyFormats = result.formatStreams.map(mapInvidiousLegacyFormat)

              // The streams of Yattee servers are already relayed when proxying is enabled
              if (!isYattee && (!process.env.SUPPORTS_LOCAL_API || this.proxyVideos)) {
                this.legacyFormats.forEach(format => {
                  format.url = getProxyUrl(format.url)
                })
              }
            }

            this.vrProjection = [...result.adaptiveFormats, ...result.formatStreams]
              .find(stream => {
                return typeof stream.projectionType === 'string' &&
                  stream.projectionType !== 'RECTANGULAR'
              })
              ?.projectionType ?? null

            if (!metadataOnly) {
              let vrHlsManifestUrl = null
              if (this.vrProjection === 'MESH' && result.hlsUrl && !this.isYtDlpPlaybackRequested()) {
                const switchGeneration = this.playbackEngineSwitchGeneration
                let url = result.hlsUrl
                // Invidious only: Yattee relays its own signed URLs
                if (!isYattee) {
                  const instanceUrl = new URL(url, this.currentInvidiousInstanceUrl)
                  if (this.proxyVideos) {
                    instanceUrl.searchParams.set('local', 'true')
                  }
                  url = instanceUrl.toString()
                }
                // Invidious doesn't say whether a mesh video is VR180, but its HLS rendition shows it
                const hlsKind = await probeVrHlsManifest(url)
                if (!this.isCurrentVideoLoad(loadGeneration, videoId)) return
                if (hlsKind !== null && switchGeneration === this.playbackEngineSwitchGeneration && !this.isYtDlpPlaybackRequested()) {
                  if (hlsKind === 'flat') {
                    this.vrProjection = 'VR180'
                  } else {
                    vrHlsManifestUrl = url
                    this.vrProjection = 'EQUIRECTANGULAR'
                  }
                }
              }
              if (this.vrProjection === 'MESH' && supportsYtDlp && this.videoPlaybackEngine === 'built-in' &&
                this.$store.getters.getPlaybackEngineFallback) {
                this.playbackEngineFallbackTarget = 'yt-dlp'
              }

              if (vrHlsManifestUrl) {
                this.manifestSrc = vrHlsManifestUrl
                this.manifestMimeType = MANIFEST_TYPE_HLS
                this.activeFormat = 'dash'
              } else {
                const manifestSrc = await this.createInvidiousDashManifest(result)
                if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }
                this.manifestSrc = manifestSrc
                this.manifestMimeType = MANIFEST_TYPE_DASH
              }
            }
          }

          if (!metadataOnly && !this.isUpcoming) {
            // A download caches the online source, which the user can switch back to.
            this.alignActiveFormatWithAvailableSources()
            if (!this.applyDownloadedPlaybackSource()) {
              // Deliberately not awaited, so that the metadata (title, description,
              // comments, recommendations, ...) is shown while yt-dlp is still extracting.
              this.applyYtDlpPlaybackSource(loadGeneration, videoId)
            }
          }

          this.updateShortsPlayerState(result.lengthSeconds, result.adaptiveFormats)
          if (!metadataOnly && this.customShortsPlayerActive) {
            const currentKey = this.getShortsExtractionKey(videoId, 'invidious')
            if (shortsExtractionKey === currentKey) {
              this.shortsPlaybackCache.set(currentKey, result)
            }
          }
          this.updateShortThumbnail()
          this.updateTitle()

          this.finishMetadataLoad()
        })
        .catch(async err => {
          backendFailed = true
          if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }
          metadataOnly ||= this.settleDownloadedPlaybackFallback()
          const canFallback = process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(this.backendPreference) && this.backendFallback
          if (canFallback) showInvidiousFallbackToast(this.backendPreference)
          if (metadataOnly) {
            if (canFallback) return this.getVideoInformationLocal(loadGeneration, true)
            console.error('Could not restore downloaded video metadata', err)
            return
          }

          console.error(err)
          if (canFallback) {
            const errorMessage = isYattee ? this.t('Yattee Server.API Error (Click to copy)') : this.t('Invidious API Error (Click to copy)')
            showApiErrorToast(errorMessage, err, this.showTabToast)
            this.getVideoInformationLocal(loadGeneration)
          } else {
            const restrictedPlaybackError = this.getRestrictedPlaybackErrorType(err.message || err.toString())
            if (restrictedPlaybackError !== null) {
              this.isLoading = false
              this.thumbnail ||= this.getUnavailableVideoThumbnail()
              this.setRestrictedPlaybackError(restrictedPlaybackError)
              return
            }

            if (/\bprivate video\b|\bvideo is private\b/i.test(err.message || err.toString())) {
              if (this.finishDownloadedPlaybackWithoutMetadata()) return
              this.isLoading = false
              this.thumbnail ||= this.getUnavailableVideoThumbnail()
              this.setNonRetryablePlaybackError('private')
              return
            }

            const didReload = await this.runIpBlockRecoveryScriptAndReload()
            if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }
            if (didReload) {
              return
            }

            if (this.finishDownloadedPlaybackWithoutMetadata()) return

            this.isLoading = false

            if (!this.thumbnail) {
              this.thumbnail = this.getUnavailableVideoThumbnail()
            }
            this.errorMessage = err.message || err.toString()
          }
        })
    },

    /** Points out the YouTube account, which can play the videos YouTube blocks. Signed in, the error offers to retry with it. */
    getIpBlockMessage() {
      const message = this.t('Video.IP block')
      return supportsYouTubeAccount && !isSignedInToYouTube(this.$store.getters)
        ? `${message} ${this.t('Video.IP block account hint')}`
        : message
    },

    async runIpBlockRecoveryScriptAndReload() {
      if (
        !this.ipBlockDetectedInCurrentChain ||
        this.ipBlockRecoveryAttemptedForCurrentVideo ||
        !process.env.IS_ELECTRON
      ) {
        return false
      }

      const scriptPath = this.videoIpBlockScriptPath.trim()
      if (
        scriptPath.length === 0 ||
        typeof window.ftElectron?.startIpBlockRecoveryScript !== 'function' ||
        typeof window.ftElectron?.executeIpBlockRecoveryScript !== 'function'
      ) {
        return false
      }

      const loadGeneration = this.videoLoadGeneration
      const videoId = this.videoId
      this.ipBlockRecoveryAttemptedForCurrentVideo = true
      const longToastDurationMs = 10000
      const startedRecovery = await window.ftElectron.startIpBlockRecoveryScript(scriptPath)
      if (startedRecovery) {
        // IP block recovery affects the whole app (network level), so surface it
        // globally once, from the tab that atomically started the shared run.
        showToastOnAllTabs(this.t('Settings.Proxy Settings.Running IP block recovery script'), longToastDurationMs, ['fas', 'shield-halved'])
      }

      let failureExitCode = null
      try {
        const result = await window.ftElectron.executeIpBlockRecoveryScript(scriptPath)
        if (result?.exitCode !== 0) {
          failureExitCode = result?.exitCode == null ? 'unknown' : `${result.exitCode}`
        }
      } catch (error) {
        console.error('IP block recovery script failed:', error)
        failureExitCode = 'unknown'
      }
      if (startedRecovery && failureExitCode !== null) {
        showToastOnAllTabs(this.t('Settings.Proxy Settings.IP block recovery script failed', { exitCode: failureExitCode }), longToastDurationMs, ['fas', 'circle-exclamation'])
      }

      // The main process tells every window to do this too, but that message
      // can arrive after the result, and the reload must not use the old state.
      forgetPreviousIpAddress()
      this.shortsPlaybackCache.clearEntries()

      const willReload = this.isCurrentVideoLoad(loadGeneration, videoId)
      const reportsSuccess = startedRecovery && failureExitCode === null
      // A visible reload toast also reports the finished run in this window,
      // so the other windows get the plain notice instead of a second toast here.
      const combineWithReload = reportsSuccess && willReload && this.isCurrentlyPresented()
      if (reportsSuccess) {
        const finishedMessage = this.t('Settings.Proxy Settings.IP block recovery script finished')
        if (combineWithReload) {
          window.ftElectron.showToastOnOtherWindows(finishedMessage, longToastDurationMs, ['fas', 'check'])
        } else {
          showToastOnAllTabs(finishedMessage, longToastDurationMs, ['fas', 'check'])
        }
      }

      if (!willReload) return false

      // The reload only affects this tab's video, so keep it scoped.
      this.showTabToast({
        message: combineWithReload
          ? this.t('Settings.Proxy Settings.IP block recovery script finished, reloading video')
          : this.t('Settings.Proxy Settings.Reloading video after IP block recovery'),
        time: longToastDurationMs,
        icon: ['fas', 'arrows-rotate'],
      })
      await this.reloadView()
      return true
    },

    extractExpiryDateFromStreamingUrl: function (url) {
      const expireString = new URL(url).searchParams.get('expire')

      return new Date(parseInt(expireString) * 1000)
    },

    getUnavailableVideoThumbnail: function () {
      const backgroundColor = window.getComputedStyle(document.body).backgroundColor
      const isLightTheme = calculateColorLuminance(backgroundColor) === '#000000'

      return createUnavailableVideoThumbnail(getLoadedIconData(resolveIconifyId('video-slash')), isLightTheme)
    },

    /**
     * @param {string?} description
     */
    extractChaptersFromDescription: function (description) {
      if (description == null) { return [] }

      /** @type {{title: string, timestamp: string, startSeconds: number, endSeconds: number}[]} */
      const chapters = []

      // HH:MM:SS Text
      // MM:SS Text
      // HH:MM:SS: Text
      // MM:SS: Text
      // HH:MM:SS - Text // separator is one of '-', '–', '•', '—'
      // MM:SS - Text
      // HH:MM:SS - HH:MM:SS - Text // end timestamp is ignored, separator is one of '-', '–', '—'
      // HH:MM - HH:MM - Text // end timestamp is ignored
      const chapterMatches = description.matchAll(/^(?<timestamp>((?<hours>\d+):)?(?<minutes>\d+):(?<seconds>\d+))(?!:\d)(\s*[–—-]\s*(?:\d+:){1,2}\d+)?(?:\s*:\s*|\s+([–—•-]\s*)?)(?<title>.+)$/gm)

      for (const { groups } of chapterMatches) {
        let start = 60 * Number(groups.minutes) + Number(groups.seconds)

        if (groups.hours) {
          start += 3600 * Number(groups.hours)
        }

        // replace previous chapter with current one if they have an identical start time
        if (chapters.length > 0 && chapters[chapters.length - 1].startSeconds === start) {
          chapters.pop()
        }

        chapters.push({
          title: groups.title.trim(),
          timestamp: groups.timestamp,
          startSeconds: start,
          endSeconds: 0
        })
      }

      return chapters
    },

    addChaptersEndSeconds: function (chapters, videoLengthSeconds) {
      for (let i = 0; i < chapters.length - 1; i++) {
        chapters[i].endSeconds = chapters[i + 1].startSeconds
      }
      chapters.at(-1).endSeconds = videoLengthSeconds
    },

    finalizeChapters: function (chapters, videoLengthSeconds) {
      this.addChaptersEndSeconds(chapters, videoLengthSeconds)

      // prevent vue from adding reactivity which isn't needed
      // as the chapter objects are read-only after this anyway
      // the chapters are checked for every timeupdate event that the player emits
      // this should lessen the performance and memory impact of the chapters
      chapters.forEach(Object.freeze)
    },

    /**
     * @param {number} videoLengthSeconds
     * @returns {Promise<{title: string, timestamp: string, startSeconds: number, endSeconds: number}[]>}
     */
    async getSponsorBlockCommunityChapters(videoLengthSeconds) {
      if (!this.useSponsorBlock || this.isLive || this.isPostLiveDvr || !Number.isFinite(videoLengthSeconds) || videoLengthSeconds <= 0) {
        return []
      }

      try {
        const sponsorBlockChapters = await sponsorBlockSkipSegments(this.videoId, ['chapter'], ['chapter'])

        if (sponsorBlockChapters.length === 0) {
          return []
        }

        const chapters = sponsorBlockChapters
          .filter(({ description, segment }) => {
            return description.trim() !== '' &&
              Array.isArray(segment) &&
              segment.length === 2 &&
              Number.isFinite(segment[0]) &&
              Number.isFinite(segment[1]) &&
              segment[0] >= 0 &&
              segment[1] > segment[0]
          })
          .map(({ description, segment: [startSeconds, endSeconds] }) => {
            return {
              title: description.trim(),
              timestamp: formatDurationAsTimestamp(Math.round(startSeconds)),
              startSeconds,
              endSeconds
            }
          })
          .sort((chapterA, chapterB) => chapterA.startSeconds - chapterB.startSeconds)

        /** @type {{title: string, timestamp: string, startSeconds: number, endSeconds: number}[]} */
        const deduplicatedChapters = []

        for (const chapter of chapters) {
          if (chapter.startSeconds >= videoLengthSeconds) {
            continue
          }

          if (deduplicatedChapters.length > 0 && deduplicatedChapters.at(-1).startSeconds === chapter.startSeconds) {
            deduplicatedChapters.pop()
          }

          deduplicatedChapters.push(chapter)
        }

        if (deduplicatedChapters.length === 0) {
          return []
        }

        for (let i = 0; i < deduplicatedChapters.length - 1; i++) {
          deduplicatedChapters[i].endSeconds = deduplicatedChapters[i + 1].startSeconds
        }

        const lastChapter = deduplicatedChapters.at(-1)
        lastChapter.endSeconds = Math.min(videoLengthSeconds, Math.max(lastChapter.endSeconds, lastChapter.startSeconds))

        deduplicatedChapters.forEach(Object.freeze)

        return deduplicatedChapters
      } catch (error) {
        console.error('failed to fetch SponsorBlock community chapters', this.videoId, error)
        return []
      }
    },

    /**
     * @param {number} currentSeconds
     */
    updateCurrentChapter: function (currentSeconds) {
      this.trackRecommendationWatch(currentSeconds)
      if (this.watchTimeIsShort !== this.isShort) {
        // Attribute pending time, including the last interval, to the kind of video it was played in.
        this.watchTimeTracker.track()
        this.watchTimeTracker.flush()
        this.watchTimeIsShort = this.isShort
      }
      this.watchTimeTracker.track()
      this.markAsWatchedIfFinished(currentSeconds)
      this.keepHistoryEntryAlive(currentSeconds)
      this.saveWatchProgressWhilePlaying()
      this.syncCurrentChapterIndex(currentSeconds)
    },

    /**
     * @param {number} currentSeconds
     */
    syncCurrentChapterIndex: function (currentSeconds) {
      const chapters = this.videoChapters

      if (this.hideChapters || chapters.length === 0) {
        return
      }

      // The chapters can be replaced with a shorter list, which leaves the
      // index past their end, so search those from the start.
      const currentChapterStart = chapters[this.videoCurrentChapterIndex]?.startSeconds ?? Infinity

      if (currentSeconds !== currentChapterStart) {
        let i = currentSeconds < currentChapterStart ? 0 : this.videoCurrentChapterIndex

        for (; i < chapters.length; i++) {
          if (currentSeconds < chapters[i].endSeconds) {
            this.videoCurrentChapterIndex = i
            return
          }
        }

        this.videoCurrentChapterIndex = Math.min(this.videoCurrentChapterIndex, chapters.length - 1)
      }
    },

    updateCurrentTime: function (currentSeconds) {
      this.currentTime = currentSeconds
    },

    getCurrentTime: function () {
      return this.currentTime
    },

    getLiveChatCurrentTime: function () {
      return this.liveChatCurrentTime
    },

    handleTimeUpdate: function (currentSeconds, fromChromecast = false) {
      if (this.videoId !== this.tabRoute.params.id) return
      if (this.chromecastActive && !fromChromecast) return
      // Once the refreshed stream has actually played a stretch of content it
      // has proven itself, so refill the budget: a later, unrelated SABR
      // failure gets its own refetch instead of dropping straight to legacy
      // 360p. Only natural playback ticks count towards that, so seeking around
      // a stream that never plays can't keep the budget topped up.
      if (this.sabrErrorRecoveryLastSeconds !== null) {
        const elapsed = currentSeconds - this.sabrErrorRecoveryLastSeconds
        this.sabrErrorRecoveryLastSeconds = currentSeconds

        if (elapsed > 0 && elapsed <= SABR_ERROR_RECOVERY_MAX_TICK_SECONDS) {
          this.sabrErrorRecoveryPlayedSeconds += elapsed

          if (this.sabrErrorRecoveryPlayedSeconds >= SABR_ERROR_RECOVERY_SETTLE_SECONDS) {
            console.warn(`SABR stream for ${this.videoId} settled after playing ${SABR_ERROR_RECOVERY_SETTLE_SECONDS}s since its last reload`)
            this.sabrErrorRecoveryAttempts = 0
            this.sabrErrorRecoveryLastSeconds = null
            this.sabrErrorRecoveryPlayedSeconds = 0
          }
        }
      }

      // Looping or A-B repeat turned on while a reached limit lets the video finish would never end
      if (this.wellbeingFinishing && this.$refs.player?.isRepeating()) {
        this.wellbeingFinishing = false
        const wellbeingBlock = this.$store.getters.getWellbeingPlaybackBlock(this.isShort)
        if (wellbeingBlock) {
          this.$refs.player.pause()
          this.$store.commit('showWellbeingPrompt', wellbeingBlock)
        }
      }

      const elapsedSeconds = currentSeconds - this.currentTime
      const shortsCompletion = getShortsCompletionState({
        blockedBySeek: this.shortsCompletionBlockedBySeek,
        playbackAfterSeekSeconds: this.shortsPlaybackAfterSeekSeconds,
        elapsedSeconds,
        currentSeconds,
        durationSeconds: this.videoLengthSeconds
      })
      this.shortsCompletionBlockedBySeek = shortsCompletion.blockedBySeek
      this.shortsPlaybackAfterSeekSeconds = shortsCompletion.playbackAfterSeekSeconds

      // Faster playback moves further between time updates
      if (!this.skipNextPlaybackTick && !this.historyEngaged && this.videoPlayerLoaded && elapsedSeconds > 0 &&
        elapsedSeconds <= SABR_ERROR_RECOVERY_MAX_TICK_SECONDS * Math.max(1, this.currentPlaybackRate ?? 1) &&
        !this.isPlaybackPaused()) {
        this.historyPlaybackSeconds += elapsedSeconds
        if (this.historyPlaybackSeconds >= HISTORY_MIN_PLAYBACK_SECONDS) this.engageHistory()
      }

      if (this.skipNextPlaybackTick) {
        this.skipNextPlaybackTick = false
      } else if (
        elapsedSeconds > 0 &&
        elapsedSeconds <= SABR_ERROR_RECOVERY_MAX_TICK_SECONDS &&
        !this.isPlaybackPaused()
      ) {
        this.playbackProgressedForCurrentVideo = true
        // While a reload prepares or loads, the outgoing player still reports its time
        if (!this.isLoading && this.preparingVideoLoadGeneration === null) this.playbackStartGate?.open()
        if (this.playbackNetworkRetryPending) {
          this.playbackNetworkRetryPlayedSeconds += elapsedSeconds
          if (this.playbackNetworkRetryPlayedSeconds >= SABR_ERROR_RECOVERY_SETTLE_SECONDS) {
            this.playbackNetworkRetryPending = false
          }
        }
        // The outgoing player of a reload can still play, which says nothing about the new streams
        if (this.streamErrorReloadPending && !this.visionOsStreamsRefreshPending && this.preparingVideoLoadGeneration === null) {
          this.streamErrorReloadPlayedSeconds += elapsedSeconds
          if (this.streamErrorReloadPlayedSeconds >= SABR_ERROR_RECOVERY_SETTLE_SECONDS) {
            this.streamErrorReloadPending = false
          }
        }
        // The recovered stream has proven itself after a stretch of natural playback.
        if (this.streamRecoveryNotice !== null) {
          this.streamRecoveryPlayedSeconds += elapsedSeconds
          if (this.streamRecoveryPlayedSeconds >= STREAM_RECOVERY_NOTICE_SETTLE_SECONDS) {
            this.streamRecoveryNotice = null
          }
        }
      }

      // A looping media element does not fire `ended`. Persist the completed
      // state just before a Short wraps to zero, but never from a seek-driven
      // time update.
      const shortReachedEnd = shortsCompletion.reachedEnd

      this.updateCurrentTime(currentSeconds)
      this.preloadNextVideoStreams(currentSeconds)

      if (
        this.rememberHistory &&
        this.customShortsPlayerActive &&
        !this.shortsPlaybackCompleted &&
        !this.isUpcoming &&
        !this.isLive &&
        this.videoLengthSeconds > 0 &&
        // pause() queues a timeupdate before a subsequent seek's seeking event.
        // That update already sees the new time, but is not played content.
        this.$refs.player?.hasLoaded &&
        !this.$refs.player.isPaused() &&
        shortReachedEnd
      ) {
        this.shortsPlaybackCompleted = true
        const watchProgress = this.watchedProgressSavingEnabled
          ? this.videoLengthSeconds
          : () => this.historyEntry?.watchProgress ?? 0

        this.addToHistory(watchProgress, true)
      }

      this.updateCurrentChapter(currentSeconds)
      // Not a mutation: every store subscriber would run on each time update
      setWatchTimestamp(this.tabId, currentSeconds)
    },

    /**
     * Startup reads the history after the first paint. Reads the video's
     * record before then, as its saved position and details are kept.
     * @param {string} videoId
     */
    loadHistoryEntry(videoId) {
      if (!this.$store.state.history.historyDeferred || !videoId) {
        this.historyEntryPendingId = null
        return
      }
      this.historyEntryPendingId = videoId
      this.$store.dispatch('ensureHistoryEntries', [videoId]).catch(console.error).finally(() => {
        if (this.historyEntryPendingId === videoId) this.historyEntryPendingId = null
      })
    },

    refreshHistoryMetadata: async function (loadGeneration, videoId) {
      // A progress save still in flight would be overwritten with the older stored value,
      // including one that starts while this waits
      let write
      do {
        write = this.latestHistoryWrite
        await write?.catch(() => {})
      } while (write !== this.latestHistoryWrite)
      // The trailer can replace a saved download whose history had started
      if (this.isCurrentVideoLoad(loadGeneration, videoId) && this.historyEntryExists && !this.isPaidTrailer) {
        this.addToHistory(this.historyEntry.watchProgress)
      }
    },

    addToHistory: function (watchProgress, isWatched) {
      // A record built while the startup history read is unfinished or failed
      // would replace the stored one's details, so it is read first.
      if (this.historyEntry === undefined && this.$store.state.history.historyDeferred) {
        const videoId = this.videoId
        this.latestHistoryWrite = trackAppExitWrite(this.$store.dispatch('ensureHistoryEntries', [videoId]).then(
          // History may have been turned off meanwhile.
          () => videoId === this.videoId && this.rememberHistory ? this.writeHistory(watchProgress, isWatched) : false,
          error => {
            console.error('Failed to read the history entry', error)
            return false
          }
        ))
        return this.latestHistoryWrite
      }
      return this.writeHistory(watchProgress, isWatched)
    },

    /**
     * @param {number | (() => number)} watchProgress a function reads it once the entry is read
     * @param {boolean} [isWatched]
     */
    writeHistory: function (watchProgress, isWatched = isHistoryEntryWatched(this.historyEntry)) {
      if (typeof watchProgress === 'function') watchProgress = watchProgress()
      const now = Date.now()
      // Local playback can start before channel metadata is available.
      const metadata = this.localFilePlayback && (this.downloadedPlaybackWithoutMetadata || !this.channelId) && this.historyEntry
        ? this.historyEntry
        : {
            title: this.videoTitle,
            author: this.channelName,
            authorId: this.channelId,
            published: this.videoPublished > 0 ? this.videoPublished : this.historyEntry?.published,
            description: this.videoDescription,
            viewCount: this.videoViewCount,
          }
      const videoData = {
        ...this.historyEntry,
        ...metadata,
        videoId: this.videoId,
        lengthSeconds: this.videoLengthSeconds,
        watchProgress: watchProgress,
        isWatched,
        timeWatched: now,
        isLive: this.isLive,
        isUpcoming: this.isUpcoming,
        // Lets Home's recommendations leave music out
        ...(this.isMusicVideo ? { isMusic: true } : {}),
        type: 'video',
      }

      this.historyLastTouchedAt = now
      // The playlist this write saves once it succeeds, even when another video
      // starts meanwhile. A failed write keeps it for the next one, as saved on
      // its own it would be replaced by the record.
      const playlist = this.pendingLastViewedPlaylist?.videoId === videoData.videoId
        ? this.pendingLastViewedPlaylist
        : null
      const write = Promise.resolve(this.updateHistory(videoData))
      write.then(saved => {
        if (saved === false || !playlist) return
        if (this.pendingLastViewedPlaylist === playlist) this.pendingLastViewedPlaylist = null
        this.updateLastViewedPlaylist(playlist)
      }, () => {})
      this.latestHistoryWrite = trackAppExitWrite(write)
      return this.latestHistoryWrite
    },

    /**
     * Lets the history and watched progress change once the viewer has played
     * the video for a few seconds or chosen a position, so opening it only to
     * read its comments leaves them unchanged.
     * @param {number} [chosenSeconds] where the viewer seeked to
     */
    engageHistory(chosenSeconds) {
      // A paid video's trailer stays out of its history, and a saved download
      // that plays again afterwards engages it then
      if (this.isPaidTrailer) return
      this.historyEngaged = true
      // A seek before the player has loaded still decides the first write
      if (chosenSeconds !== undefined) this.historyChosenSeconds = chosenSeconds
      this.startPlaybackHistory()
    },

    startPlaybackHistory() {
      if (this.playbackHistoryStarted || !this.historyEngaged || !this.videoPlayerLoaded) { return }
      this.playbackHistoryStarted = true

      if (this.rememberHistory) {
        // At a 0% threshold, joining the history already counts as watched, even
        // when the viewer pauses or leaves before the next time update could mark it.
        const marksWatched = this.watchedPercentageThreshold === 0 && !this.isUpcoming && !this.isLive &&
          !isHistoryEntryWatched(this.historyEntry)
        const videoId = this.videoId
        if (marksWatched) this.watchedMarkPendingVideoIds.add(videoId)
        // With progress saving off, a seek or timestamp link only sets where playback continues.
        // Otherwise, the chosen position also keeps this write from overtaking the progress
        // saved right after it, such as when leaving.
        // The saved progress is read once the entry is, as startup may not have read it yet.
        const chosen = this.watchedProgressSavingEnabled ? this.historyChosenSeconds ?? this.timestamp : null
        // While startup reads the history, the record write waits for it, so the
        // playlist is saved after a record write succeeds instead of before it.
        const writeWaits = this.$store.state.history.historyDeferred
        // This playback's playlist replaces one an earlier playback kept.
        this.pendingLastViewedPlaylist = writeWaits ? this.lastViewedPlaylistUpdate() : null
        const write = this.addToHistory(() => chosen ?? this.historyEntry?.watchProgress ?? 0, marksWatched || undefined)
        if (marksWatched) write.finally(() => this.watchedMarkPendingVideoIds.delete(videoId))

        // Must be called AFTER history entry inserted
        // Otherwise the value is not saved for first time watched videos
        if (!writeWaits) this.handlePlaylistPersisting()
      }

      this.updateLocalPlaylistLastPlayedAtSometimes()

      // Restoring or reloading the tab later resumes from the history instead.
      // Until then, reloading the player keeps starting at the timestamp.
      if ((process.env.IS_ELECTRON || process.env.IS_CAPACITOR) && this.timestamp !== null) {
        this.consumeTimestamp()
      }
    },

    keepHistoryEntryAlive(currentSeconds) {
      const now = Date.now()
      if (
        !this.rememberHistory ||
        !this.historyRetentionEnabled ||
        !this.playbackHistoryStarted ||
        this.isUpcoming ||
        // Switching from a saved download to the trailer keeps the started history
        this.isPaidTrailer ||
        this.isLive ||
        this.isPlaybackPaused() ||
        // Retention counts whole days. Each touch also starts a sync, so refresh
        // with the watch statistics sync instead of every minute.
        now - this.historyLastTouchedAt < 10 * 60_000
      ) {
        return
      }

      // The saved progress is read once the entry is, as startup may not have read it yet.
      this.addToHistory(this.watchedProgressSavingEnabled
        ? currentSeconds
        : () => this.historyEntry?.watchProgress ?? 0)
    },

    // Auto mode also keeps the position when the app closes without a pause or page exit
    saveWatchProgressWhilePlaying() {
      const now = Date.now()
      if (
        !this.rememberHistory ||
        !this.autosaveWatchedProgress ||
        !this.playbackHistoryStarted ||
        // Until the first write reaches the cache, a save would write a whole record
        !this.historyEntryExists ||
        this.isPlaybackPaused() ||
        now - this.watchProgressAutoSavedAt < WATCH_PROGRESS_AUTOSAVE_INTERVAL_MS
      ) {
        return
      }

      this.watchProgressAutoSavedAt = now
      this._saveWatchProgress(true)
    },

    markAsWatchedIfFinished(currentSeconds, isFinished = false) {
      this.removeFromPlaylistIfWatched(currentSeconds, isFinished)
      this.markWatchTimeCompleted(currentSeconds, isFinished)

      // A video that ends within the first seconds of playback still counts as played
      if (isFinished && this.historyPlaybackSeconds > 0) this.engageHistory()

      if (
        !this.rememberHistory ||
        !this.playbackHistoryStarted ||
        this.isUpcoming ||
        // Switching from a saved download to the trailer keeps the started history
        this.isPaidTrailer ||
        this.isLive ||
        isHistoryEntryWatched(this.historyEntry) ||
        // The cache only reflects the watched state once the datastore write
        // completes; this runs on every time update, so do not queue the same
        // write again while the first one is still in flight.
        this.watchedMarkPendingVideoIds.has(this.videoId)
      ) {
        return
      }

      if (!isFinished && this.isPlaybackPaused()) {
        return
      }

      if (isFinished || hasReachedWatchedThreshold(
        currentSeconds,
        this.videoLengthSeconds,
        this.watchedPercentageThreshold
      )) {
        const watchProgress = this.watchedProgressSavingEnabled
          ? currentSeconds
          : () => this.historyEntry?.watchProgress ?? 0

        const videoId = this.videoId
        this.watchedMarkPendingVideoIds.add(videoId)
        this.addToHistory(watchProgress, true).finally(() => {
          this.watchedMarkPendingVideoIds.delete(videoId)
        })
      }
    },

    /**
     * Counts the video as completed in the watch statistics once it reaches
     * the watched threshold, even when the history marked it watched before.
     * @param {number} currentSeconds
     * @param {boolean} isFinished
     */
    markWatchTimeCompleted(currentSeconds, isFinished) {
      if (this.isUpcoming || this.isPaidTrailer || this.isLive) return
      if (!isFinished && (this.isPlaybackPaused() || !hasReachedWatchedThreshold(
        currentSeconds,
        this.videoLengthSeconds,
        this.watchedPercentageThreshold
      ))) {
        return
      }
      this.watchTimeTracker.markCompleted()
    },

    /**
     * Removes the playing video from its user playlist once it reaches the
     * playlist's removal threshold, or the watched threshold, even when it was
     * already marked as watched before.
     * @param {number} currentSeconds
     * @param {boolean} isFinished
     */
    removeFromPlaylistIfWatched(currentSeconds, isFinished) {
      const playlist = this.selectedUserPlaylist
      if (
        playlist?.removeWatchedVideos !== true ||
        this.isIncognitoTab ||
        this.isUpcoming ||
        this.isPaidTrailer ||
        this.isLive ||
        this.isRemovedPlaylistEntry()
      ) {
        return
      }

      if (!isFinished && (this.isPlaybackPaused() || !hasReachedWatchedThreshold(
        currentSeconds,
        this.videoLengthSeconds,
        normalizeRemoveWatchedVideosThreshold(playlist.removeWatchedVideosThreshold) ?? this.watchedPercentageThreshold
      ))) {
        return
      }

      // Without an entry ID, remove the duplicate the playlist panel shows as playing
      const shownItem = this.playlistItemId ? null : this.$refs.watchVideoPlaylist?.getPlayingItem()
      const playlistItem = playlist.videos.find((video) => this.playlistItemId
        ? video.playlistItemId === this.playlistItemId
        : shownItem?.videoId === this.videoId && shownItem.playlistItemId
          ? video.playlistItemId === shownItem.playlistItemId
          : video.videoId === this.videoId)
      if (playlistItem == null) { return }

      // Without an entry ID, the playlist would take another entry of this video
      // for the playing one once this one is gone, and skip it.
      if (playlistItem.playlistItemId) this.playlistItemId = playlistItem.playlistItemId
      // Set before the write so later time updates do not queue it again, and
      // so reloading this video keeps playing the playlist it was removed from.
      this.watchedPlaylistVideoRemoval = {
        playlistId: playlist._id,
        videoId: this.videoId,
        playlistItemId: this.playlistItemId ?? null,
      }
      const playlistName = playlist.playlistName
      this.$store.dispatch('removeVideo', {
        _id: playlist._id,
        videoId: playlistItem.videoId,
        playlistItemId: playlistItem.playlistItemId,
      }).then((removed) => {
        showToast({
          message: removed
            ? this.$t('Video.Video has been removed from {playlistName}', { playlistName })
            : this.$t('Video.There was a problem removing the video from {playlistName}', { playlistName }),
          image: this.toastThumbnail,
          icon: removed ? ['fas', 'trash'] : ['fas', 'circle-exclamation'],
        })
      })
    },

    /** Whether the playing playlist entry was removed once watched, unlike a later entry of the same video. */
    isRemovedPlaylistEntry() {
      const removal = this.watchedPlaylistVideoRemoval
      return removal?.playlistId === this.playlistId && removal.videoId === this.videoId &&
        removal.playlistItemId === (this.playlistItemId ?? null)
    },

    handleWatchProgressManualSave() {
      // Should be called by manual action, settings should be checked in UI
      this._saveWatchProgress()
      showToast({ message: this.t('Video.Watched Progress Saved'), icon: ['fas', 'floppy-disk'] })
    },
    // Called by manual actions, which check the settings in the UI
    handleChannelPlaybackSpeedManualSave() {
      saveChannelPreferenceWithToast(this.$store, this.channelId, 'playbackSpeed', this.currentPlaybackRate, this.t)
    },
    handleChannelVideoQualityManualSave() {
      const quality = this.normalizeVideoQuality(this.currentVideoQuality)
      if (quality.length === 0) {
        return
      }

      saveChannelPreferenceWithToast(this.$store, this.channelId, 'videoQuality', quality, this.t)
    },
    handleChannelSubtitlesStateManualSave() {
      saveChannelPreferenceWithToast(this.$store, this.channelId, 'subtitlesState', this.currentSubtitlesState, this.t)
    },
    handleChannelVolumeManualSave() {
      saveChannelPreferenceWithToast(this.$store, this.channelId, 'volume', this.currentVolume, this.t)
    },
    handleWatchProgressAutoSave() {
      if (!this.rememberHistory || !this.autosaveWatchedProgress || !this.historyEngaged) { return }
      this._saveWatchProgress()
    },
    /**
     * The system can end a hidden app, or one swiped away in Android's
     * recents, without notice, which would lose the progress since the last save.
     */
    saveBeforeAppHides() {
      this.handleWatchProgressAutoSave()
      this.flushWatchTime()
    },
    /** Quitting the Android app destroys the page without `beforeunload`. */
    async saveBeforeAppExit() {
      this.handleWatchProgressAutoSave()
      // Quitting also waits for the history writes, see trackAppExitWrite.
      await this.flushWatchTime()
    },
    handleWatchProgressAutoSaveWhenProgressEnabled() {
      if (!this.rememberHistory || !this.watchedProgressSavingEnabled || !this.historyEngaged) { return }
      this._saveWatchProgress()
    },
    handleVideoPause() {
      this.videoPlaying = false
      this.recommendationPlaybackSample = null
      // A paused video won't produce playback ticks, so release any held late metadata now.
      if (!this.isLoading && !this.playerTeardownInProgress && this.preparingVideoLoadGeneration === null && this.videoPlayerLoaded) {
        this.playbackStartGate?.open()
      }
      // A reload remembers whether the outgoing player was playing, but the
      // user can still pause it before the replacement starts loading. Do not
      // let that stale snapshot restart the replacement player. Ignore pauses
      // emitted while the outgoing player is being torn down.
      if (
        !this.isLoading &&
        !this.playerTeardownInProgress &&
        this.resumePlaybackAfterSabrReload
      ) {
        this.resumePlaybackAfterSabrReload = false
        this.suppressAutoplayAfterSabrReload = true
      }
      this.flushWatchTime()
      this.handleWatchProgressAutoSaveWhenProgressEnabled()
    },
    isPlaybackPaused() {
      return this.chromecastStatus?.paused ?? this.$refs.player?.isPaused() ?? true
    },
    handleChromecastState(state) {
      this.chromecastStatus = state
      this.handleTimeUpdate(state.currentTime, true)
    },
    handleChromecastChange(active) {
      this.chromecastActive = active
      if (!active) this.chromecastStatus = null
      // Casting is watching, even before the receiver reports playback
      if (active) this.engageHistory()
    },
    handleDlnaChange(active) {
      this.dlnaCastActive = active
      if (active) this.engageHistory()
    },
    async getChromecastSource() {
      const source = selectCastSource(this.legacyFormats, this.manifestSrc, this.manifestMimeType)
      if (!supportsYtDlp || this.manifestMimeType !== MANIFEST_TYPE_SABR) return source
      try {
        const extracted = await getYtDlpPlaybackSource(this.videoId, this.ytDlpPlaybackCacheKey,
          this.alwaysUseYtDlpPlaybackCookies, false, false, false, false, !this.isIncognitoTab)
        return (extracted && selectCastSource(extracted.legacyFormats, extracted.manifestSrc, extracted.manifestMimeType)) ?? source
      } catch (error) {
        if (source) return source
        throw error
      }
    },
    // Like YouTube's apps, once playback starts, not when a video only loads.
    addToYouTubeWatchHistory() {
      // Each channel and sign-in has its own history.
      const key = `${this.videoId}\n${getYouTubeChannelKey(this.$store.getters.getYouTubeAccount)}`
      if (this.youTubeHistoryKey === key || this.localFilePlayback || this.isOffline || this.isIncognitoTab ||
        !isSignedInToYouTube(this.$store.getters) || !this.$store.getters.getYouTubeAccountWatchHistory) {
        return
      }
      this.youTubeHistoryKey = key
      addToYouTubeWatchHistory(this.videoId).catch(error => {
        console.error('Could not add the video to the YouTube watch history', error)
        // Playing again retries.
        if (this.youTubeHistoryKey === key) this.youTubeHistoryKey = null
      })
    },
    /**
     * The time this playback still needs to reach its end, which the daily
     * limit counts in played time, so faster playback needs less.
     * @param {number} [position] where playback continues, the current time by default
     * @returns {number | null} null for live streams, which have no end
     */
    getWellbeingPlaybackSeconds(position = this.$refs.player?.getCurrentTime() ?? this.currentTime ?? 0) {
      if (this.isLive || this.isPostLiveDvr || this.isUpcoming || !(this.videoLengthSeconds > 0)) return null
      return Math.max(0, this.videoLengthSeconds - position) / Math.max(this.currentPlaybackRate ?? 1, 0.01)
    },
    /**
     * Pauses playback and shows the prompt when a digital wellbeing limit blocks it.
     * @param {number | null} [seconds] the time the playback needs, see `getWellbeingPlaybackSeconds`
     * @returns {boolean} whether the limit blocked it
     */
    blockPlaybackForWellbeing(seconds = this.getWellbeingPlaybackSeconds()) {
      const wellbeingBlock = this.$store.getters.getWellbeingPlaybackBlock(this.isShort, seconds)
      // A reached limit lets a video it allowed to finish resume after a pause.
      if (!wellbeingBlock || (wellbeingBlock.seconds === undefined && this.wellbeingFinishing)) return false
      this.$refs.player?.pause()
      this.$store.commit('showWellbeingPrompt', wellbeingBlock)
      return true
    },
    handleVideoPlaying() {
      // First decoded playback frame is now active: release held late metadata
      // immediately instead of waiting for the next timeupdate tick (~250ms).
      if (!this.isLoading && !this.playerTeardownInProgress && this.preparingVideoLoadGeneration === null) {
        this.playbackStartGate?.open()
      }
    },
    handleVideoPlay() {
      this.videoPlaying = true
      if (this.chromecastActive) {
        this.$refs.player?.pause()
        return
      }
      if (this.blockPlaybackForWellbeing()) return
      this.$store.commit('markWellbeingPlay', Date.now())
      this.dropQueuedCopyOfCurrentVideo()
      this.addToYouTubeWatchHistory()
      // A background tab's brief autoplay attempt is not watching. Opening the
      // video already marked its news read; each play also catches news that
      // arrived since, except in incognito tabs, which leave no trace.
      if (this.isPlaybackPresented()) {
        if (!this.isIncognitoTab) markVideoNotificationsRead(this.videoId)
        // The download was announced so it could be played.
        if (this.localFilePlayback) removeDownloadNotifications([this.localPlaybackDownloadId])
      }
      this.waitingForPlaylistContinuation = false
      this.$refs.watchVideoPlaylist?.resetUnavailableSkipChain()
      // Resuming consumes the recovery pause, so later format switches or
      // reloads keep playing while the notice stays visible.
      if (!this.isLoading) this.streamRecoveryPausesPlayback = false
      // The player that replaces this one once yt-dlp has its streams keeps playing too
      if (this.pendingPlaybackEngineFallback !== null && this.suppressAutoplayAfterSabrReload && !this.playerTeardownInProgress) {
        this.resumePlaybackAfterSabrReload = true
        this.suppressAutoplayAfterSabrReload = false
      }
      // Playback can start from the media notification in the background.
      this.switchToAudioInBackground()
    },
    handlePlayerSeeking() {
      this.skipNextPlaybackTick = true
      this.waitingForPlaylistContinuation = false
      this.liveChatSeekRequest = { seconds: this.$refs.player.getCurrentTime() }

      if (!this.customShortsPlayerActive) {
        return
      }

      this.shortsCompletionBlockedBySeek = true
      this.shortsPlaybackAfterSeekSeconds = 0
    },
    trackRecommendationWatch(time) {
      if (!this.rememberHistory || !this.$store.getters.getEnableHomeRecommendations || this.isLoading || !this.$refs.player?.hasLoaded) {
        this.recommendationPlaybackSample = null
        this.recommendationWatchSession = null
        return
      }
      const epoch = this.$store.getters.getRecommendationEpoch
      if (!epoch) {
        if (Date.now() >= this.recommendationLoadRetryAt) {
          this.recommendationLoadRetryAt = Date.now() + 30_000
          this.$store.dispatch('loadRecommendations').catch(error => console.error('Could not load recommendation learning', error))
        }
        return
      }
      this.recommendationLoadRetryAt = 0
      if (this.recommendationWatchSession?.videoId !== this.videoId || this.recommendationWatchSession.epoch !== epoch) {
        this.recommendationWatchSession = { videoId: this.videoId, epoch, sessionId: crypto.randomUUID(), seconds: 0, savedSeconds: 0 }
        this.recommendationPlaybackSample = null
      }
      const { current, seconds } = sampleRecommendationPlayback(this.recommendationPlaybackSample, {
        videoId: this.videoId,
        time,
        now: Date.now(),
        playing: !this.isPlaybackPaused(),
        rate: this.currentPlaybackRate ?? 1,
      })
      this.recommendationPlaybackSample = current
      this.recommendationWatchSession.seconds += seconds
      if (this.recommendationWatchSession.seconds - this.recommendationWatchSession.savedSeconds >= 30) this.flushRecommendationWatch()
    },
    async flushRecommendationWatch() {
      const session = this.recommendationWatchSession
      if (!session || session.videoId !== this.videoId || session.seconds <= session.savedSeconds) return
      session.savedSeconds = session.seconds
      try {
        await this.$store.dispatch('recordRecommendationEvent', {
          ...session,
          type: 'watch',
          video: {
            videoId: this.videoId,
            title: this.videoTitle,
            author: this.channelName,
            authorId: this.channelId,
            description: this.videoDescription,
            lengthSeconds: this.videoLengthSeconds,
            isShort: this.isShort,
            isMusic: this.isMusicVideo,
          },
        })
      } catch (error) {
        console.error('Could not save recommendation learning', error)
      }
    },
    async flushWatchTime() {
      await Promise.all([this.flushRecommendationWatch(), this.watchTimeTracker.flush()])
    },
    /**
     * Whether this tab is currently the presented one. Without a logical-tab
     * context (the web build) there is nothing to hide behind, so treat the view
     * as presented.
     *
     * @returns {boolean}
     */
    isCurrentlyPresented() {
      return this.isTabPresented == null || this.isTabPresented === true
    },
    /**
     * Whether the user can see this video: its tab is presented, or its player
     * plays on in a mini player or Picture-in-Picture window.
     *
     * @returns {boolean}
     */
    isPlaybackPresented() {
      return this.isCurrentlyPresented() || this.$refs.player?.presentedOutsideTab === true
    },

    /**
     * @param {boolean} [whilePlaying] a periodic save during playback, which syncs less often
     */
    _saveWatchProgress(whilePlaying = false) {
      if (!this.canSaveWatchProgress) { return }
      // A background tab force-pauses its brief autoplay attempt, which would
      // otherwise save a spurious ~1 second resume point. Only persist progress
      // for tabs the user has actually presented.
      if (!this.isPlaybackPresented() || !this.hasBeenPresented) { return }
      if (this.playerTeardownInProgress) { return }
      const player = this.$refs.player
      // A seek establishes a position before its media segment finishes loading.
      // Save that position, but never the initial zero before playback or a seek.
      if (!player?.hasPlaybackPosition && !this.chromecastStatus) { return }

      const currentTime = this.shortsPlaybackCompleted && this.watchedProgressSavingEnabled
        ? this.videoLengthSeconds
        : (this.chromecastStatus?.currentTime ?? player.getCurrentTime())
      if (!this.historyEntryExists) {
        // Like the watched mark still on its way, which this record must not undo
        this.addToHistory(currentTime, this.watchedMarkPendingVideoIds.has(this.videoId))
        return
      }
      const payload = {
        videoId: this.videoId,
        watchProgress: currentTime
      }
      this.latestHistoryWrite = trackAppExitWrite(whilePlaying
        ? this.updatePlaybackWatchProgress(payload)
        : this.updateWatchProgress(payload))
    },

    fetchVideoDislikes: function () {
      const videoIdAtRequestTime = this.videoId
      getVideoDislikes(videoIdAtRequestTime).then(dislikes => {
        // Avoid overwriting the dislike count for a different video,
        // e.g. if the user navigated away before the request resolved.
        if (this.videoId !== videoIdAtRequestTime) { return }

        this.videoDislikeCount = isNaN(dislikes) ? 0 : dislikes
      }).catch(err => {
        console.error('Failed to fetch dislikes from Return YouTube Dislike:', err)
      })
    },

    handlePlaylistPersisting: function () {
      const playlist = this.lastViewedPlaylistUpdate()
      if (playlist) this.updateLastViewedPlaylist(playlist)
    },

    /** The playlist to save with this video's history entry, or null when none is saved */
    lastViewedPlaylistUpdate: function () {
      // Only save playlist ID if enabled, and it's not special video types
      if (!(this.rememberHistory && this.saveVideoHistoryWithLastViewedPlaylist)) { return null }
      if (this.isUpcoming || this.isPaidTrailer || this.isLive) { return null }

      return {
        videoId: this.videoId,
        // Whether there is a playlist ID or not, save it
        lastViewedPlaylistId: this.playlistId,
        lastViewedPlaylistType: this.playlistType,
        lastViewedPlaylistItemId: this.playlistItemId,
      }
    },

    /**
     * @param {{ videoId: string }} a
     * @param {{ videoId: string }} b
     */
    sortWatchedVideosLast: function (a, b) {
      const aWasWatched = this.isRecommendedVideoWatched(a.videoId)
      const bWasWatched = this.isRecommendedVideoWatched(b.videoId)

      if (aWasWatched && !bWasWatched) {
        return 1
      } else if (!aWasWatched && bWasWatched) {
        return -1
      } else {
        return 0
      }
    },

    isRecommendedVideoWatched: function (videoId) {
      return isHistoryEntryWatched(this.$store.getters.getHistoryCacheById[videoId])
    },

    /**
     * Holds back comments and recommendations while the player loads its first media.
     * @param {boolean} loading
     */
    deferSecondaryContent: function (loading) {
      clearTimeout(this.secondaryContentTimer)
      if (loading) {
        this.secondaryContentReady = false
      } else if (this.playerReady || this.ytDlpStreamsPending || this.vrStreamsPending) {
        this.secondaryContentTimer = setTimeout(this.showSecondaryContent, SECONDARY_CONTENT_MAX_DELAY_MS)
      } else {
        // No player starts, e.g. for an upcoming or unavailable video
        this.showSecondaryContent()
      }
    },

    showSecondaryContent: function () {
      clearTimeout(this.secondaryContentTimer)
      this.secondaryContentReady = true
    },

    handleVideoLoaded: function (mediaMetadata) {
      if (this.isLoading || this.preparingVideoLoadGeneration !== null) { return }
      this.showSecondaryContent()
      // A video that doesn't autoplay has started as far as it will
      if (!this.$store.getters.getAutoplayVideos) this.playbackStartGate?.open()

      // Only used one time = remove after use
      this.oneTimeTimestamp = null
      this.sabrReloadState = null
      this.queuedPlaybackVideoId = null

      if (
        !this.localFilePlayback &&
        this.manifestMimeType === MANIFEST_TYPE_SABR &&
        this.activeFormat !== 'legacy'
      ) {
        this.sabrPlaybackLoaded = true
        if (this.onlinePlaybackSource !== null) {
          this.onlinePlaybackSource.hasBeenLoaded = true
        }
      }

      if (
        Number.isFinite(mediaMetadata?.duration) &&
        mediaMetadata.duration > 0 &&
        // A recently ended stream may only keep its last hours available
        (this.localFilePlayback || this.isPostLiveDvr || !Number.isFinite(this.videoLengthSeconds) || this.videoLengthSeconds <= 0)
      ) {
        this.videoLengthSeconds = mediaMetadata.duration
      }

      // will trigger again if you switch formats or change legacy quality
      // Upcoming and paid videos only play their trailer, which must not mark them as watched
      if (!this.videoPlayerLoaded && !this.isUpcoming && !this.isPaidTrailer) {
        this.videoPlayerLoaded = true
        // The history waits until the viewer plays the video or chooses a position
        if (this.historyEngaged) this.startPlaybackHistory()
      }
    },

    checkIfPlaylist: function () {
      if (this.tabRoute.query == null) {
        this.watchingPlaylist = false
        return
      }

      this.playlistId = this.tabRoute.query.playlistId
      this.playlistItemId = this.tabRoute.query.playlistItemId
      this.playlistItemIndex = null

      if (this.playlistId == null || this.playlistId.length === 0) {
        this.playlistType = ''
        this.playlistSortOrder = ''
        this.playlistItemId = null
        this.watchingPlaylist = false
        return
      }

      // `playlistId` present
      if (this.selectedUserPlaylist != null) {
        // If the page is accessed through navigation via router history, 'playlistId' is still specified
        // but the video could have been removed from the playlist in the meantime.
        // A reload of a video removed once watched keeps playing its playlist.
        const removal = this.watchedPlaylistVideoRemoval
        if (this.playlistItemId == null && removal?.playlistId === this.playlistId && removal.videoId === this.videoId) {
          this.playlistItemId = removal.playlistItemId
        }
        const removedOnceWatched = this.isRemovedPlaylistEntry()
        if (!removedOnceWatched && !this.selectedUserPlaylist.videos.some((video) => video.videoId === this.videoId)) {
          this.playlistId = ''
          this.playlistType = ''
          this.playlistSortOrder = ''
          this.playlistItemId = null
          this.watchingPlaylist = false
          return
        }

        // If playlist ID matches a user playlist, it must be user playlist
        this.playlistType = 'user'
        this.playlistSortOrder = ''
        this.watchingPlaylist = true
        return
      }

      // Still possible to be a user playlist from history
      // (but user playlist could be already removed)
      this.playlistType = this.tabRoute.query.playlistType
      if (this.playlistType !== 'user') {
        // Remote playlist
        this.playlistSortOrder = typeof this.tabRoute.query.playlistSortOrder === 'string'
          ? this.tabRoute.query.playlistSortOrder
          : ''
        this.playlistItemId = null
        const playlistItemIndex = Number(this.tabRoute.query.playlistItemIndex)
        this.playlistItemIndex = this.tabRoute.query.playlistItemIndex && Number.isSafeInteger(playlistItemIndex) && playlistItemIndex >= 0
          ? playlistItemIndex
          : null
        this.watchingPlaylist = true
        return
      }

      // At this point `playlistType === 'user'`
      // But the playlist might be already removed
      if (this.selectedUserPlaylist == null) {
        // Clear playlist data so that watch history will be properly updated
        this.playlistId = ''
        this.playlistType = ''
        this.playlistSortOrder = ''
        this.playlistItemId = null
      }
      this.watchingPlaylist = this.selectedUserPlaylist != null
    },

    checkIfTimestamp: function () {
      const oneTimeTimestamp = parseFloat(this.tabRoute.query.oneTimeTimestamp)
      this.oneTimeTimestamp = isNaN(oneTimeTimestamp) || oneTimeTimestamp < 0 ? null : oneTimeTimestamp

      const timestamp = parseInt(this.tabRoute.query.timestamp)
      this.timestamp = isNaN(timestamp) || timestamp < 0 ? null : timestamp
    },

    consumeTimestamp: async function () {
      const query = { ...this.tabRoute.query }
      if (!('timestamp' in query)) return

      delete query.timestamp
      await this.tabRouter.replace({
        path: this.tabRoute.path,
        query,
        hash: this.tabRoute.hash,
      })
      this.timestamp = null
    },

    handleFormatChange: function (format) {
      // Supersedes a legacy selection that is still loading, also when the format stays
      this.formatSelectionGeneration++
      switch (format) {
        case 'dash':
          this.enableDashFormat()
          break
        case 'legacy':
          this.enableLegacyFormat()
          break
        case 'audio':
          this.enableAudioFormat()
          break
      }
    },

    useOnlinePlaybackSource: async function () {
      if (!this.localFilePlayback) return

      this.onlinePlaybackChosen = true
      const playbackPosition = this.getTimestamp()
      if (this.restoreOnlinePlaybackSource()) {
        await this.replacePlaybackSourceRoute()
        return
      }

      const query = { ...this.tabRoute.query }
      delete query.downloadId
      delete query.downloadFilePath
      if (playbackPosition > 0) query.oneTimeTimestamp = playbackPosition
      const location = { path: this.tabRoute.path, query }
      // The download may come from this device rather than the route.
      if (this.tabRouter.resolve(location).fullPath === this.tabRoute.fullPath) {
        await this.reloadView()
        return
      }
      await this.tabRouter.replace(location)
    },

    useLocalPlaybackSource: async function (downloadId) {
      if (!Number.isInteger(downloadId) ||
        !this.localPlaybackDownloads.some(download => download.id === downloadId)) return

      if (!this.applyDownloadedPlaybackSource(downloadId, null)) return

      this.onlinePlaybackChosen = false
      await this.replacePlaybackSourceRoute(downloadId)
    },

    /**
     * Changes the stream extraction method for the current video without
     * changing the default selected in the settings.
     * @param {'built-in' | 'yt-dlp'} playbackEngine
     */
    handlePlaybackEngineChange: async function (playbackEngine) {
      if (
        !this.canChangePlaybackEngine ||
        playbackEngine === this.playbackEngineSelection
      ) {
        return
      }

      const playbackEngineSwitchGeneration = ++this.playbackEngineSwitchGeneration
      const loadGeneration = this.videoLoadGeneration
      const videoId = this.videoId
      const playbackPosition = this.getTimestamp()
      if (playbackPosition > 0) {
        this.oneTimeTimestamp = playbackPosition
      }

      this.playbackEngineFallbackAttemptedForCurrentVideo = false
      this.playbackEngineFallbackTarget = playbackEngine
      this.errorMessage = null
      // A manual engine switch replaces the recovered stream the notice describes.
      this.streamRecoveryNotice = null

      const activePlaybackSourceAvailable = this.activeFormat === 'legacy'
        ? this.legacyFormats.length > 0
        : this.manifestSrc !== null

      if (playbackEngine === this.activePlaybackEngine && activePlaybackSourceAvailable) {
        this.ytDlpStreamsPending = false
        return
      }

      // `ytDlpStreamsPending` removes the current player from the DOM. Destroy
      // Shaka first so its live manifest refreshes and segment retries cannot
      // survive the engine switch as an orphaned player.
      if (this.$refs.player) {
        await this.destroyPlayer()
      }

      if (
        !this.isCurrentVideoLoad(loadGeneration, videoId) ||
        playbackEngineSwitchGeneration !== this.playbackEngineSwitchGeneration ||
        this.playbackEngineFallbackTarget !== playbackEngine
      ) {
        return
      }

      this.ytDlpStreamsPending = true
      await this.$nextTick()

      if (
        !this.isCurrentVideoLoad(loadGeneration, videoId) ||
        playbackEngineSwitchGeneration !== this.playbackEngineSwitchGeneration ||
        this.playbackEngineFallbackTarget !== playbackEngine
      ) {
        return
      }

      if (playbackEngine === 'yt-dlp') {
        try {
          const sourceApplied = await this.extractYtDlpPlaybackSource(
            loadGeneration,
            videoId,
            playbackEngineSwitchGeneration
          )
          if (
            !sourceApplied &&
            this.isCurrentVideoLoad(loadGeneration, videoId) &&
            playbackEngineSwitchGeneration === this.playbackEngineSwitchGeneration &&
            this.manifestSrc === null &&
            this.legacyFormats.length === 0
          ) {
            this.errorMessage = this.t('This video is unavailable because of missing formats. This can happen due to country unavailability.')
          }
        } finally {
          if (
            this.isCurrentVideoLoad(loadGeneration, videoId) &&
            playbackEngineSwitchGeneration === this.playbackEngineSwitchGeneration
          ) {
            this.finishYtDlpStreams()
          }
        }
        return
      }

      const source = this.builtInPlaybackSource
      if (
        source === null ||
        (source.manifestSrc === null && source.legacyFormats.length === 0) ||
        (
          source.streamingDataExpiryDate !== null &&
          new Date() > source.streamingDataExpiryDate
        )
      ) {
        await this.reloadView({ preserveTitle: true })
        return
      }

      this.manifestSrc = source.manifestSrc
      this.manifestMimeType = source.manifestMimeType
      this.sabrData = source.sabrData
      this.legacyFormats = source.legacyFormats
      this.streamingDataExpiryDate = source.streamingDataExpiryDate
      this.vrProjection = source.vrProjection
      this.activePlaybackEngine = 'built-in'
      this.activePlaybackEngineVersion = null
      this.errorMessage = null
      this.alignActiveFormatWithAvailableSources()
      this.ytDlpStreamsPending = false
    },

    retryWithYouTubeAccount: function () {
      this.youTubeAccountPlaybackVideoId = this.videoId
      // The account's streams play in the built-in player, even when yt-dlp failed
      this.playbackEngineFallbackTarget = 'built-in'
      this.customErrorIcon = null
      return this.reloadView({ preserveTitle: true })
    },

    retryWithOtherPlaybackEngine: function () {
      this.customErrorIcon = null
      return this.handlePlaybackEngineChange(this.otherPlaybackEngine)
    },

    enableDashFormat: function () {
      if (this.activeFormat === 'dash') {
        return
      }

      if (!this.dashFormatAvailable) {
        showToast({
          message: this.t('Change Format.Dash formats are not available for this video'),
          icon: ['fas', 'circle-exclamation'],
        })
        return
      }

      this.activeFormat = 'dash'
    },

    /**
     * @returns {Promise<boolean>} whether the legacy formats are loaded, `false` for a superseded load
     */
    prepareLegacyFormats: async function () {
      if (this.legacyFormats.length > 0) return true
      if (!this.webLegacyFormatsLoadable) return false

      const load = this.loadWebLegacyFormats
      const loadGeneration = this.videoLoadGeneration
      const videoId = this.videoId
      try {
        const formats = await load()
        if (!this.isCurrentVideoLoad(loadGeneration, videoId) || this.loadWebLegacyFormats !== load || !this.webLegacyFormatsLoadable) {
          return false
        }
        this.legacyFormats = formats.map(mapLocalLegacyFormat)
        return this.legacyFormats.length > 0
      } catch (error) {
        console.error(`Could not load the legacy formats of ${videoId}`, error)
        return false
      }
    },

    enableLegacyFormat: async function () {
      if (this.activeFormat === 'legacy') {
        return
      }

      const loadGeneration = this.videoLoadGeneration
      const videoId = this.videoId
      const activeFormat = this.activeFormat
      const formatSelectionGeneration = this.formatSelectionGeneration
      const sourceKey = this.playbackSourceKey
      const legacyFormatsReady = this.legacyFormatAvailable && await this.prepareLegacyFormats()
      // Another video, format or source was chosen while the legacy formats loaded
      if (!this.isCurrentVideoLoad(loadGeneration, videoId) || this.activeFormat !== activeFormat ||
        this.formatSelectionGeneration !== formatSelectionGeneration || sourceKey !== this.playbackSourceKey) return

      if (!legacyFormatsReady) {
        showToast({
          message: this.t('Change Format.Legacy formats are not available for this video'),
          icon: ['fas', 'circle-exclamation'],
        })
        return
      }

      this.activeFormat = 'legacy'
    },

    enableAudioFormat: function () {
      if (this.activeFormat === 'audio') {
        return
      }

      if (!this.audioFormatAvailable) {
        showToast({
          message: this.t('Change Format.Audio formats are not available for this video'),
          icon: ['fas', 'circle-exclamation'],
        })
        return
      }

      this.activeFormat = 'audio'
    },

    handlePlayerEnded: function (sleepTimerEnded = false) {
      // A reached limit let this video finish, not a replay or the next video.
      this.wellbeingFinishing = false
      if (!this.isPlaybackPresented()) {
        this.showWellbeingPromptAtEnd()
        this.stopAfterVideoEnded()
        return
      }
      this.markAsWatchedIfFinished(this.videoLengthSeconds, true)

      if (sleepTimerEnded) {
        this.showWellbeingPromptAtEnd()
        this.stopAfterVideoEnded()
        this.handleWatchProgressAutoSaveWhenProgressEnabled()
        return
      }

      this.handleVideoEnded()
    },

    handleTerminalOutroStarted: function (currentSeconds) {
      this.markAsWatchedIfFinished(currentSeconds, true)
    },

    handleVideoEnded: function () {
      // Android keeps its playback service for the next video until this
      // reports that nothing follows.
      if (!this.continueAfterVideoEnded()) this.stopAfterVideoEnded()
    },

    /** Nothing plays after the ended video, so the player shows its end screen. */
    stopAfterVideoEnded: function () {
      tabMediaCoordinator.releaseEndedPlayback(this.tabId ?? 'web')
      this.$refs.player?.stopAutoplay()
    },

    /**
     * Shows the prompt of a daily limit that let this video finish, instead of playing more.
     * @returns {boolean} whether a limit blocks more playback
     */
    showWellbeingPromptAtEnd: function () {
      const wellbeingBlock = this.$store.getters.getWellbeingPlaybackBlock(this.isShort)
      if (wellbeingBlock) this.$store.commit('showWellbeingPrompt', wellbeingBlock)
      return Boolean(wellbeingBlock)
    },

    /** @returns {boolean} whether another video starts or is still coming */
    continueAfterVideoEnded: function () {
      this.wellbeingFinishing = false
      if (!this.isPlaybackPresented()) {
        this.showWellbeingPromptAtEnd()
        return false
      }
      this.handleWatchProgressAutoSaveWhenProgressEnabled()
      // Standalone YouTube-style Shorts stop for the replay control instead of
      // advancing, unless the next Short in their feed autoplays. Playlist
      // Shorts still follow the playlist autoplay setting.
      const youTubeStyleStandaloneShort = this.customShortsPlayerActive && this.isStandaloneShort
      const nextShortAutoplays = youTubeStyleStandaloneShort && this.autoplaysNextShort
      // Queued videos were chosen by the user, unlike autoplay, so bedtime and
      // the daily limit wait until the queue has finished. A limit that blocks
      // playback keeps the queue for later.
      if (!youTubeStyleStandaloneShort && !this.$store.getters.getWellbeingPlaybackBlock(false) && this.playNextQueuedVideo()) {
        return true
      }
      if (this.showWellbeingPromptAtEnd()) {
        return false
      }
      // A bedtime reminder that waited for this video replaces whatever plays next.
      if (this.$store.getters.getWellbeingBedtimeWaiting) {
        this.$store.commit('showWellbeingPrompt', 'bedtime')
        return false
      }
      if (this.$store.getters.getWellbeingStopsAutoplay) {
        return false
      }
      if (this.isStandaloneShort && !nextShortAutoplays) {
        return false
      }
      if (!this.autoplayEnabled) {
        return false
      }

      if (this.blockVideoAutoplay) {
        showToast({
          message: this.t('Autoplay Interruption Timer',
            this.defaultAutoplayInterruptionIntervalHours,
            {
              autoplayInterruptionIntervalHours: this.defaultAutoplayInterruptionIntervalHours
            }),
          time: 3_600_000,
          icon: ['fas', 'clock'],
          important: true,
        })
        this.resetAutoplayInterruptionTimeout()
        return false
      }

      if (nextShortAutoplays) {
        return this.shortsNavigation.navigate(1)
      }

      if (this.returnToPlaylistAfterQueue()) {
        return true
      }

      if (this.watchingPlaylist && this.$refs.watchVideoPlaylist?.isWaitingForNextVideo) {
        this.waitingForPlaylistContinuation = true
        return true
      }

      if (this.watchingPlaylist && this.$refs.watchVideoPlaylist?.shouldStopDueToPlaylistEnd) {
        // Let `watchVideoPlaylist` handle end of playlist, no countdown needed
        const nextVideoId = this.$refs.watchVideoPlaylist.playNextVideo({ autoplay: true })
        if (nextVideoId != null) this.queuedPlaybackVideoId = nextVideoId
        return nextVideoId != null
      }

      const nextVideo = this.watchingPlaylist
        ? this.$refs.watchVideoPlaylist?.nextVideo
        : this.nextRecommendedVideo

      if (!nextVideo?.videoId) {
        return false
      }

      const nextVideoInterval = this.defaultInterval
      // The video can end again during the countdown, as after seeking back.
      // A second countdown would leave the first one's timer running.
      clearTimeout(this.playNextTimeout)
      this.playNextTimeout = setTimeout(() => {
        // Bedtime or the daily limit can begin during the countdown.
        const getters = this.$store.getters
        if (getters.getWellbeingBedtimeWaiting || getters.getWellbeingStopsAutoplay) {
          this.abortAutoplayCountdown(true)
          this.stopAfterVideoEnded()
          if (getters.getWellbeingBedtimeWaiting) this.$store.commit('showWellbeingPrompt', 'bedtime')
          return
        }
        this.playNextVideoNow(false)
      }, nextVideoInterval * 1000)

      if (nextVideoInterval > 0) {
        const autoplayVideo = { ...nextVideo }

        if (this.$store.getters.getAvoidTranslation === 'entire_app') {
          const cachedTitle = getCachedPreferredVideoTitle(nextVideo.videoId, nextVideo.title)
          if (cachedTitle !== null) {
            autoplayVideo.title = cachedTitle
          } else {
            getPreferredVideoTitle(nextVideo.videoId, nextVideo.title).then((title) => {
              if (title && this.autoplayCountdown?.video?.videoId === nextVideo.videoId) {
                this.autoplayCountdown = {
                  ...this.autoplayCountdown,
                  video: {
                    ...this.autoplayCountdown.video,
                    title
                  }
                }
              }
            })
          }
        }

        // The player counts down to the end itself, so this page and the
        // player's template don't render again every second.
        this.autoplayCountdown = {
          endsAt: Date.now() + (nextVideoInterval * 1000),
          video: autoplayVideo
        }
      }
      return true
    },

    /**
     * @param {{ videoId: string, isMusic?: boolean }} video
     */
    watchRouteForVideo: function (video) {
      return watchRouteForVideo(this.$store.getters, video)
    },

    playNextVideoNow: function (forcePlayback = true) {
      const player = this.$refs.player
      const nextVideo = this.autoplayCountdown?.video ?? this.nextRecommendedVideo

      this.abortAutoplayCountdown(true)

      if (!forcePlayback && !player?.isPaused()) {
        return
      }

      // Autoplay advances and Play Now start the next video even when Start
      // Videos Automatically keeps manually opened videos paused
      if (this.watchingPlaylist) {
        this.queuedPlaybackVideoId = this.$refs.watchVideoPlaylist?.playNextVideo({ autoplay: true }) ?? null
      } else if (!this.isOffline && nextVideo?.videoId) {
        this.queuedPlaybackVideoId = nextVideo.videoId
        this.tabRouter.push(this.watchRouteForVideo(nextVideo))
        showToast({ message: this.t('Playing Next Video'), icon: ['fas', 'forward-step'] })
      }
    },

    /** Plays the video of the player's Up Next prompt, see `upNextPromptVideo`. */
    playUpNextVideo: function () {
      if (this.playNextQueuedVideo() || this.returnToPlaylistAfterQueue()) return
      if (this.watchingPlaylist) {
        this.queuedPlaybackVideoId = this.$refs.watchVideoPlaylist?.playNextVideo({ autoplay: true }) ?? null
      }
    },

    /**
     * Whether a skip starts the video it opens. Skips keep the current play state,
     * so videos skipped to while one plays or counts down to the next start, even
     * though Start Videos Automatically keeps manually opened videos paused. A video
     * still loading to start, as after another skip, or switching formats while it
     * plays, counts as playing.
     */
    skipKeepsPlaying: function () {
      return this.autoplayCountdown !== null || this.queuedPlaybackVideoId !== null ||
        this.$refs.player?.isPlaybackIntended() === true || !this.isPlaybackPaused()
    },

    // Skip to the next video if in a playlist
    // else next recommended video if autoplay enabled
    handleSkipToNext: function () {
      const keepPlaying = this.skipKeepsPlaying()
      // A looping single-video playlist restarts without a route change that would end it
      if (this.autoplayCountdown !== null) this.abortAutoplayCountdown(true)
      if (this.playNextQueuedVideo() || this.returnToPlaylistAfterQueue(keepPlaying)) {
        return
      }
      if (this.watchingPlaylist) {
        const nextVideoId = this.$refs.watchVideoPlaylist?.playNextVideo({ autoplay: keepPlaying }) ?? null
        if (keepPlaying && nextVideoId !== null) this.queuedPlaybackVideoId = nextVideoId
      } else if (!this.hideRecommendedVideos && this.nextRecommendedVideo) {
        if (keepPlaying) this.queuedPlaybackVideoId = this.nextRecommendedVideo.videoId
        this.tabRouter.push(this.watchRouteForVideo(this.nextRecommendedVideo))
        showToast({ message: this.t('Playing Next Video'), icon: ['fas', 'forward-step'] })
      }
    },

    /**
     * A video started outside the queue, e.g. from a playlist, would otherwise
     * play again next from the queue, without its playlist.
     */
    dropQueuedCopyOfCurrentVideo: function () {
      if (this.queueCheckedVideoId === this.videoId) return
      this.queueCheckedVideoId = this.videoId
      // Played from the queue, so a following copy was queued to play it again.
      if (this.openedFromQueue) return
      const nextVideo = this.nextQueuedVideo
      if (nextVideo?.videoId === this.videoId) {
        this.$store.commit('removeVideoFromWatchQueue', nextVideo.queueItemId)
      }
    },

    takePlayedQueueVideo: function () {
      this.openedFromQueue = this.$store.state.watchQueue.playedVideoId === this.videoId
      // Queue selections open their page right away, so an older one never opened a Watch page.
      this.$store.commit('setPlayedQueueVideoId', null)
    },

    playNextQueuedVideo: function () {
      const nextVideo = this.nextQueuedVideo
      if (!nextVideo?.videoId) {
        return false
      }

      // The queued video doesn't inherit the permission to finish the current one.
      this.wellbeingFinishing = false
      // The tab shows the queued video's title until its page loads
      const route = nextVideo.route
        ? { ...nextVideo.route, ...(nextVideo.title ? { state: { tabTitle: nextVideo.title } } : {}) }
        : this.watchRouteForVideo(nextVideo)
      const nextFullPath = this.tabRouter.resolve(route).fullPath
      const restartsCurrentVideo = this.queuedRoutePath(nextFullPath) === this.queuedRoutePath(this.tabRoute.fullPath)
      // Restarting a playing video fires no play event to check the limit, and
      // a limit that blocks playback keeps the queue for later.
      if (restartsCurrentVideo && this.blockPlaybackForWellbeing(this.getWellbeingPlaybackSeconds(0))) return true
      this.$store.commit('removeVideoFromWatchQueue', nextVideo.queueItemId)
      if (restartsCurrentVideo) {
        // The replay comes from the queue, so its first play keeps a following copy.
        this.openedFromQueue = true
        this.restartCurrentVideo()
      } else {
        // The playlist continues after the queue, from where the queue interrupted it.
        const queuedPath = this.queuedRoutePath(nextFullPath)
        if (this.playlistAfterQueue) {
          this.playlistAfterQueue = { ...this.playlistAfterQueue, queuedPath }
        } else if (this.watchingPlaylist) {
          const playlist = this.$refs.watchVideoPlaylist
          const playlistRoute = playlist?.getNextVideoRoute() ?? null
          // The video lets the Up Next card offer the playlist's return.
          this.playlistAfterQueue = playlistRoute && { route: playlistRoute, queuedPath, video: playlist.nextVideo }
        }
        this.queuedPlaybackVideoId = nextVideo.videoId
        // Other media plays on its own page.
        if (nextFullPath.startsWith('/watch/')) this.$store.commit('setPlayedQueueVideoId', nextVideo.videoId)
        else requestQueuedPlayback(this.tabId, nextFullPath)
        this.tabRouter.push(route)
      }
      showToast({ message: this.t('Playing Next Video'), icon: ['fas', 'forward-step'] })
      return true
    },

    /**
     * @param {boolean} [autoplay] whether to start the video, which manual skips only do
     * while a video plays, see `skipKeepsPlaying`
     * @returns {boolean} whether it went back to the playlist the watch queue interrupted
     */
    returnToPlaylistAfterQueue: function (autoplay = true) {
      if (!this.returnsToPlaylist) return false
      const { route } = this.playlistAfterQueue
      this.playlistAfterQueue = null
      if (autoplay) this.queuedPlaybackVideoId = route.path.slice('/watch/'.length)
      this.tabRouter.push(route)
      showToast({ message: this.t('Playing Next Video'), icon: ['fas', 'forward-step'] })
      return true
    },

    /**
     * Manual skips keep the current play state, as manually opened videos do not start.
     * @param {boolean} [autoplay]
     */
    restartCurrentVideo: function (autoplay = true) {
      this.$refs.player?.setCurrentTime(0)
      if (autoplay) this.$refs.player?.play()
    },

    /**
     * Keeps an autoplay request when the playlist skips past an unavailable video.
     * @param {string} nextVideoId
     */
    handleUnavailablePlaylistVideoSkipped: function (nextVideoId) {
      if (this.queuedPlaybackVideoId === this.videoId) this.queuedPlaybackVideoId = nextVideoId
    },

    /**
     * @param {{ canPlayNext: boolean, canPlayPrevious: boolean }} availability
     */
    handlePlaylistSkipAvailabilityChange: function (availability) {
      this.playlistSkipAvailability = availability
    },

    // Keeps the operating system's media controls in sync with the player's skip
    // buttons, so that both offer the same skips and take the same route to them
    syncMediaSessionSkipHandlers: function () {
      tabMediaCoordinator.setActionHandlers(this.tabId ?? 'web', 'playlist', {
        previoustrack: this.canSkipToPreviousVideo ? this.handleSkipToPrev : null,
        nexttrack: this.canSkipToNextVideo ? this.handleSkipToNext : null
      })
    },

    // Skip to the previous video in a playlist
    // else go back to the video this tab showed before
    handleSkipToPrev: function () {
      const keepPlaying = this.skipKeepsPlaying()
      if (this.watchingPlaylist) {
        const previousVideoId = this.$refs.watchVideoPlaylist?.playPreviousVideo() ?? null
        if (keepPlaying && previousVideoId !== null) this.queuedPlaybackVideoId = previousVideoId
      } else if (this.previousTabVideoRoute) {
        if (keepPlaying) {
          const previousPath = this.previousTabVideoRoute.path
          if (previousPath.startsWith('/watch/')) {
            this.queuedPlaybackVideoId = previousPath.slice('/watch/'.length)
          } else {
            // Other media plays on its own page.
            requestQueuedPlayback(this.tabId, this.tabRouter.resolve(this.previousTabVideoRoute).fullPath)
          }
        }
        this.tabRouter.back()
      }
    },

    abortAutoplayCountdown: function (hideToast = false) {
      this.waitingForPlaylistContinuation = false
      clearTimeout(this.playNextTimeout)
      this.playNextTimeout = null
      this.autoplayCountdown = null

      if (!hideToast) {
        this.stopAfterVideoEnded()
        showToast({ message: this.t('Canceled next video autoplay'), icon: ['fas', 'circle-xmark'] })
      }
    },

    handleRouteChange: async function ({ waitForFlush = true } = {}) {
      if (this.chromecastActive) {
        await this.$refs.chromecast?.stopCasting(false)
      }
      this.abortAutoplayCountdown(true)
      this.handleWatchProgressAutoSave()
      if (!waitForFlush) {
        // Keeps every flush still pending, also those of earlier switches
        this.backgroundWatchTimeFlush = Promise.all([
          this.backgroundWatchTimeFlush,
          this.flushWatchTime().catch(() => {}),
        ]).then(() => {})
        return
      }
      // Time a video switch failed to save without waiting is retried with this flush
      await this.backgroundWatchTimeFlush
      await this.flushWatchTime()
    },

    /**
     * Explains an automatic stream-failure recovery until the user dismisses
     * it or the recovered stream plays on. With the setting disabled, playback
     * continues and the explanation is a transient toast.
     * @param {string} message
     */
    showStreamRecoveryNotice: function (message) {
      if (!this.$store.getters.getPauseOnStreamRecovery) {
        this.showTabToast({ message, icon: ['fas', 'arrows-rotate'] })
        return
      }

      this.streamRecoveryNotice = message
      this.streamRecoveryPausesPlayback = this.playbackProgressedForCurrentVideo
      this.streamRecoveryPlayedSeconds = 0
    },

    /**
     * Starts the one stream-error recovery allowed for the current video.
     * @param {string} specificError
     * @returns {boolean} whether recovery started
     */
    beginStreamErrorRecoveryOnce: function (specificError) {
      if (this.streamErrorReloadAttemptedForCurrentVideo) {
        return false
      }

      this.streamErrorReloadAttemptedForCurrentVideo = true
      this.handleWatchProgressAutoSaveWhenProgressEnabled()
      this.showStreamRecoveryNotice(`${this.t('Video.Reloading video after streaming URL error')}: ${specificError}`)
      return true
    },

    /**
     * Reload once for a playback error that may be fixed by fetching fresh
     * streaming data.
     * @param {string} specificError
     * @returns {Promise<boolean>} whether a reload was started
     */
    reloadAfterStreamErrorOnce: async function (specificError) {
      if (!this.beginStreamErrorRecoveryOnce(specificError)) {
        return false
      }

      const sameVideo = this.videoId === this.tabRoute.params.id
      if (sameVideo) {
        this.setPlayerReloadState(this.$refs.player?.getSabrReloadState())
        await this.reloadViewAtPlaybackPosition()
      } else {
        await this.reloadView()
      }
      return true
    },

    /**
     * Replaces the visionOS streams of the current player after a stream error.
     * Unlike the WEB streams, they need neither a token nor the watch page, so
     * the page stays.
     * @param {string} errorLabel why the streams are being refreshed, for the notice
     * @param {string} [reason] short log description of the trigger
     * @returns {Promise<boolean>} whether the error was handled
     */
    refreshVisionOsPlaybackStreams: async function (errorLabel, reason = 'googlevideo refused them') {
      const refresh = this.refreshVisionOsStreams
      if (refresh === null || this.manifestMimeType !== MANIFEST_TYPE_DASH || this.activeFormat === 'legacy') {
        return false
      }

      const loadGeneration = this.videoLoadGeneration
      const videoId = this.videoId
      const player = this.$refs.player
      // Picking a downloaded file also replaces the source while the request runs
      const sourceKey = this.playbackSourceKey
      // A format the user picks meanwhile, such as Legacy, which loads without changing the source yet, wins
      const formatSelectionGeneration = this.formatSelectionGeneration
      const isCurrent = () => this.isCurrentVideoLoad(loadGeneration, videoId) && player === this.$refs.player &&
        !this.isLoading && sourceKey === this.playbackSourceKey && this.activeFormat !== 'legacy' &&
        formatSelectionGeneration === this.formatSelectionGeneration
      const expired = new Date() > this.streamingDataExpiryDate
      this.visionOsStreamsRefreshPending = true
      try {
        const videoInfo = await refresh()
        if (!isCurrent()) return true
        // Streams that expire again right away would refresh in a loop
        if (!videoInfo?.streaming_data || !(videoInfo.streaming_data.expires > new Date())) return false

        const manifestSrc = await this.createLocalDashManifest(videoInfo)
        if (!isCurrent()) return true

        // Caption URLs expire with the streams. The player loads them again with the new source.
        const freshCaptionUrls = new Map(videoInfo.captions?.caption_tracks?.map(track => [track.vss_id, track.base_url]) ?? [])
        const refreshCaptionUrl = caption => {
          const sourceId = caption.isAutotranslated ? caption.id.slice(0, -(caption.language.length + 1)) : caption.id
          if (!freshCaptionUrls.has(sourceId)) return null
          const url = new URL(freshCaptionUrls.get(sourceId))
          const previous = new URL(caption.url)
          for (const param of ['fmt', 'tlang']) {
            if (previous.searchParams.has(param)) url.searchParams.set(param, previous.searchParams.get(param))
          }
          return { ...caption, url: url.toString() }
        }
        const captions = this.captions.map(refreshCaptionUrl)
        const captionTranslations = this.captionTranslations.map(refreshCaptionUrl)
        // The page reload loads every caption again, instead of keeping expired URLs
        if (captions.includes(null) || captionTranslations.includes(null)) return false
        this.captions = captions
        this.captionTranslations = captionTranslations

        this.showStreamRecoveryNotice(`${this.t('Video.Reloading video after streaming URL error')}: ${errorLabel}`)
        this.manifestSrc = manifestSrc
        // The WEB legacy formats expired with the old streams, and the new expiry would hide that.
        // Unexpired ones keep their expiry, which their own recovery checks.
        if (expired) {
          this.streamingDataExpiryDate = videoInfo.streaming_data.expires
          if (this.loadWebLegacyFormats !== null) {
            this.loadWebLegacyFormats = null
            this.legacyFormats = []
          }
        }
        this.$refs.player?.prepareRecoverySourceSwitch()
        this.playbackSourceKey++
        console.warn(`Loaded fresh visionOS streams for ${videoId} after ${reason}: ${errorLabel}`)
        return true
      } catch (error) {
        console.warn(`Could not refresh the visionOS streams of ${videoId} after ${reason}`, error)
        // An error for a replaced source must not change the current one
        return !isCurrent()
      } finally {
        // A later video's load resets the flag and may have its own refresh pending
        if (this.isCurrentVideoLoad(loadGeneration, videoId)) this.visionOsStreamsRefreshPending = false
      }
    },

    /**
     * Keeps the player and page while the stream's server is unreachable,
     * then retries the same stream. Reloading would also need YouTube, and
     * would spend the SABR recovery budget on an outage.
     * @param {import('shaka-player/dist/shaka-player.ui').default.util.Error} error
     * @param {boolean} [onlyIfUnreachable] leave a server that answers at once to the normal recovery
     * @returns {Promise<boolean>} whether the error was handled
     */
    async retryStreamWhenReachable(error, onlyIfUnreachable = false) {
      // A stream that fails again soon after its retry needs fresh streaming data
      if (this.playbackNetworkRetryPending) return false
      const probeUrl = getGoogleVideoProbeUrl(this.isSabrVideoStream() ? this.$refs.player?.getSabrUrl() : error.data?.[0])
      if (probeUrl === null) return false

      const player = this.$refs.player
      const loadGeneration = this.videoLoadGeneration
      const routeVideoId = this.tabRoute.params.id
      this.cancelPlaybackNetworkWait()
      const controller = new AbortController()
      this.playbackNetworkWaitController = controller
      this.playbackNetworkWaitError = error
      this.playbackNetworkWaitOrigin = new URL(probeUrl).origin
      console.warn(`Waiting for ${this.playbackNetworkWaitOrigin} to answer before retrying the stream of ${this.videoId}`)
      let unreachable
      try {
        unreachable = await waitUntilReachable(probeUrl, controller.signal)
      } catch {
        // A cancelled wait belongs to a replaced player. Anything else still
        // needs the normal recovery.
        return controller.signal.aborted
      } finally {
        if (this.playbackNetworkWaitController === controller) {
          this.playbackNetworkWaitController = null
          this.playbackNetworkWaitError = null
          this.playbackNetworkWaitOrigin = null
        }
      }
      if (player !== this.$refs.player || this.isLoading) return true
      // Navigation starts a new load before it replaces the player. Keep the
      // error pending, so a retained Short recovers when it returns.
      if (!this.isCurrentVideoLoad(loadGeneration, routeVideoId)) {
        if (!this.playbackNetworkWaitController) this.playbackNetworkWaitError = error
        return true
      }
      if (onlyIfUnreachable && !unreachable) return false
      // Whether or not the retry starts, a further failure needs fresh streaming data
      this.playbackNetworkRetryPending = true
      this.playbackNetworkRetryPlayedSeconds = 0
      if (player?.retryStreaming() !== true) return false

      console.warn(`Retrying the stream of ${this.videoId} after its server answered again`)
      return true
    },

    cancelPlaybackNetworkWait() {
      this.playbackNetworkWaitController?.abort()
      this.playbackNetworkWaitController = null
      this.playbackNetworkWaitError = null
      this.playbackNetworkWaitOrigin = null
    },

    resetPlaybackNetworkRecovery() {
      this.cancelPlaybackNetworkWait()
      this.playbackNetworkRetryPending = false
    },

    isAndroidTransientHttpRecoveryEnabled() {
      return process.env.IS_CAPACITOR
    },

    async retryAndroidTransientHttpError() {
      if (this.androidHttpErrorRecoveryAttemptedForCurrentVideo) return false

      this.androidHttpErrorRecoveryAttemptedForCurrentVideo = true
      const videoId = this.videoId
      await new Promise(resolve => setTimeout(resolve, ANDROID_HTTP_ERROR_RETRY_DELAY_MS))
      if (videoId !== this.videoId || this.isLoading) return true
      return this.$refs.player?.retryStreaming() === true
    },

    /**
     * Refreshes yt-dlp's streams and recreates only the player. The watch-page
     * metadata and the built-in fallback source stay loaded.
     * @param {string} specificError
     * @param {unknown} [playbackUrl] exact URL to verify after a timeout
     * @returns {Promise<boolean>} whether recovery handled the error
     */
    reloadYtDlpPlayerAfterStreamErrorOnce: async function (specificError, playbackUrl) {
      if (!this.beginStreamErrorRecoveryOnce(specificError)) {
        return false
      }

      const loadGeneration = this.videoLoadGeneration
      const videoId = this.videoId
      const playbackEngineSwitchGeneration = this.playbackEngineSwitchGeneration
      this.setPlayerReloadState(this.$refs.player?.getSabrReloadState())
      this.initializeVideoQuality()
      this.keepPlaybackPositionForNextPlayer()

      if (this.$refs.player) {
        await this.destroyPlayer()
      }

      if (
        !this.isCurrentVideoLoad(loadGeneration, videoId) ||
        playbackEngineSwitchGeneration !== this.playbackEngineSwitchGeneration
      ) {
        return true
      }

      const playbackUrlStatus = playbackUrl === undefined
        ? 'inconclusive'
        : await checkYtDlpPlaybackUrl(playbackUrl)

      if (
        !this.isCurrentVideoLoad(loadGeneration, videoId) ||
        playbackEngineSwitchGeneration !== this.playbackEngineSwitchGeneration
      ) {
        return true
      }

      if (playbackUrlStatus === 'rejected') {
        invalidateYtDlpPlaybackSource(videoId)
      }

      this.ytDlpStreamsPending = true
      await this.$nextTick()

      try {
        return await this.extractYtDlpPlaybackSource(
          loadGeneration,
          videoId,
          playbackEngineSwitchGeneration
        )
      } finally {
        if (
          this.isCurrentVideoLoad(loadGeneration, videoId) &&
          playbackEngineSwitchGeneration === this.playbackEngineSwitchGeneration
        ) {
          this.finishYtDlpStreams()
        }
      }
    },

    /**
     * Reloads only the player of a non-SABR built-in stream after a network
     * error, so a stuck request does not drop DASH playback to the legacy
     * formats. The watch page stays loaded.
     * @param {{ code: number }} error
     * @param {string} errorLabel
     * @returns {Promise<boolean>} whether recovery handled the error
     */
    recoverBuiltInStreamAfterNetworkError: async function (error, errorLabel) {
      const { Code } = shaka.util.Error
      if (
        this.activePlaybackEngine === 'yt-dlp' ||
        this.localFilePlayback ||
        this.manifestMimeType === MANIFEST_TYPE_SABR ||
        this.activeFormat === 'legacy' ||
        // The error belongs to the outgoing player of a reload, and a guard set
        // now would block recovery of the streams that reload loads.
        this.preparingVideoLoadGeneration !== null ||
        (error.code !== Code.TIMEOUT && error.code !== Code.HTTP_ERROR && error.code !== Code.BAD_HTTP_STATUS)
      ) {
        return false
      }

      const visionOsStreams = this.refreshVisionOsStreams !== null && this.manifestMimeType === MANIFEST_TYPE_DASH
      // Audio and video segments can both fail before the new streams load
      if (visionOsStreams && this.visionOsStreamsRefreshPending) return true
      // A reloaded stream that fails again before it settles would keep failing
      if (this.streamErrorReloadPending || this.streamErrorReloadsForCurrentVideo >= MAX_SABR_ERROR_RECOVERIES_PER_VIDEO) {
        return false
      }

      this.streamErrorReloadPending = true
      this.streamErrorReloadPlayedSeconds = 0
      this.streamErrorReloadsForCurrentVideo++

      if (!visionOsStreams) {
        // Other sources have no way to refresh their streams without the watch
        // page. A new player reconnects to the same ones, which are still valid.
        this.resetPlaybackNetworkRecovery()
        this.showStreamRecoveryNotice(`${this.t('Video.Reloading video after streaming URL error')}: ${errorLabel}`)
        this.$refs.player?.prepareRecoverySourceSwitch()
        this.playbackSourceKey++
        console.warn(`Reloaded the player of ${this.videoId} with its current streams after a stream error: ${errorLabel}`)
        return true
      }

      const loadGeneration = this.videoLoadGeneration
      const videoId = this.videoId
      if (await this.refreshVisionOsPlaybackStreams(errorLabel, 'a stream error')) {
        return true
      }
      // Without fresh visionOS streams, the page reload loads new streams instead of the legacy formats.
      // Those must settle too, so a further error falls back to legacy.
      if (!this.isCurrentVideoLoad(loadGeneration, videoId)) return true
      // A cached Short would reload with the failed streams, which only the Local API provides
      this.shortsPlaybackCache.delete(this.getShortsExtractionKey(videoId, 'local'))
      return await this.reloadAfterStreamErrorOnce(errorLabel)
    },

    /**
     * @param {import('shaka-player/dist/shaka-player.ui').default.util.Error} error
     */
    handlePlayerError: async function (error) {
      // the error is logged to the console inside the player so we don't have to do it here

      // The player is only rendered while loading is false. An error received
      // after loading starts belongs to the outgoing player during its unmount
      // tick and must not change the new player's format or trigger a reload.
      if (this.isLoading) {
        return
      }

      // The video won't play, so its held requests needn't wait for it. Before
      // loading starts, a reload's preparation gets errors of the outgoing player.
      if (this.preparingVideoLoadGeneration === null) this.playbackStartGate?.open()

      const { Code } = shaka.util.Error
      const errorLabel = `[PLAYER_ERROR: ${error.code === Code.BAD_HTTP_STATUS ? error.data[1] : error.code}]`

      if (error.code === Code.HTTP_ERROR) {
        if (!navigator.onLine) {
          // WebKit and native transports use different error messages. Keep
          // the current stream: Shaka retries it on the window online event.
          return
        }

        // YouTube can be unreachable while other hosts and the internet
        // check answer, so the app doesn't count as offline.
        if (
          this.activePlaybackEngine !== 'yt-dlp' &&
          isRecoverableNetworkError(error.data?.[1]) &&
          await this.retryStreamWhenReachable(error)
        ) {
          return
        }

        // A stream that already failed its in-place retry needs fresh streaming data
        if (
          !this.playbackNetworkRetryPending &&
          this.isAndroidTransientHttpRecoveryEnabled() &&
          await this.retryAndroidTransientHttpError()
        ) {
          return
        }
      }

      // A request that hangs until its timeout can also mean a lost
      // connection, such as a network that drops packets. A server that
      // answers at once has a stuck stream instead, which needs a reload.
      if (
        error.code === Code.TIMEOUT &&
        this.activePlaybackEngine !== 'yt-dlp' &&
        await this.retryStreamWhenReachable(error, true)
      ) {
        return
      }

      // A terminal player error can still come from a transiently bad yt-dlp
      // URL or extraction. Refresh those streams once before changing format or
      // restoring the cached built-in source (which may use SABR).
      if (this.activePlaybackEngine === 'yt-dlp') {
        if (error.code !== Code.TIMEOUT) {
          invalidateYtDlpPlaybackSource(this.videoId)
        }
        const status = error.code === Code.BAD_HTTP_STATUS ? error.data[1] : error.code
        const playbackUrl = error.code === Code.TIMEOUT ? error.data?.[0] : undefined
        if (await this.reloadYtDlpPlayerAfterStreamErrorOnce(`[PLAYER_ERROR: ${status}]`, playbackUrl)) {
          return
        }
      }

      if (error.code === Code.BAD_HTTP_STATUS) {
        switch (error.data[1]) {
          case 429:
            this.handleWatchProgressAutoSaveWhenProgressEnabled()

            if (await this.tryPlaybackEngineFallback(error)) {
              return
            }

            this.errorMessage = '[BAD_HTTP_STATUS: 429] Ratelimited'
            return
          case 403:
            this.handleWatchProgressAutoSaveWhenProgressEnabled()

            // Streaming URLs are bound to the IP they were issued to, so they also
            // start returning 403 when our own IP changes (reconnect, prefix rotation,
            // VPN switch). An expired watch session likewise needs a fresh fetch.
            // Reload once before escalating — to the IP block recovery script, or to
            // the session-expired error — so the genuine failure paths are unchanged
            // apart from the extra reload before them.
            {
              const sessionExpired = new Date() > this.streamingDataExpiryDate
              const specificError = sessionExpired
                ? '[BAD_HTTP_STATUS: 403] YouTube watch session expired. Please reopen this video.'
                : this.isMusicVideo
                  ? '[BAD_HTTP_STATUS: 403] Potential causes: IP block, streaming URL deciphering failed or music video geo-block'
                  : '[BAD_HTTP_STATUS: 403] Potential causes: IP block or streaming URL deciphering failed'

              if (this.activePlaybackEngine !== 'yt-dlp' && isVisionOsStreamUrl(error.data[0])) {
                // Audio and video segments can both fail before the new streams load
                if (this.visionOsStreamsRefreshPending) return
                // The page's expiry can be an older one, which the WEB legacy formats keep
                const streamsExpired = new Date() > this.extractExpiryDateFromStreamingUrl(error.data[0])
                if (streamsExpired && await this.refreshVisionOsPlaybackStreams('[BAD_HTTP_STATUS: 403] YouTube watch session expired')) return

                // googlevideo can refuse a stream once, such as around a network or VPN
                // change, and still serve fresh visionOS streams, so those get a try first.
                if (!streamsExpired && !this.visionOsRefusalRefreshAttemptedForCurrentVideo) {
                  this.visionOsRefusalRefreshAttemptedForCurrentVideo = true
                  if (await this.refreshVisionOsPlaybackStreams(specificError)) return
                }

                // YouTube can stop serving these streams without a token, as it did
                // for other clients, so the reload below uses the WEB streams.
                // Expired streams say nothing about that, so they reload from visionOS.
                if (!streamsExpired) {
                  if (recordVisionOsStreamsRefusal(this.videoId, 'googlevideo refused fresh visionOS streams with HTTP 403')) {
                    clearMediaPrefixCache()
                    // Cached Shorts would reload with the same streams
                    this.shortsPlaybackCache.clearEntries()
                  } else {
                    this.shortsPlaybackCache.delete(this.getShortsExtractionKey(this.videoId, 'local'))
                  }
                }
              }

              if (await this.reloadAfterStreamErrorOnce(specificError)) {
                return
              }

              if (await this.tryPlaybackEngineFallback(error)) {
                return
              }

              if (sessionExpired) {
                this.errorMessage = specificError
                this.customErrorIcon = ['fas', 'clock']
                return
              }

              this.errorMessage = specificError
              this.ipBlockDetectedInCurrentChain = true
              await this.runIpBlockRecoveryScriptAndReload()
              return
            }
        }
      } else if (error.code === Code.VIDEO_ERROR) {
        if (this.activeFormat === 'legacy') {
          if (new Date() > this.streamingDataExpiryDate) {
            this.handleWatchProgressAutoSaveWhenProgressEnabled()

            const specificError = '[VIDEO_ERROR] YouTube watch session expired. Please reopen this video.'

            if (await this.reloadAfterStreamErrorOnce(specificError)) {
              return
            }

            if (await this.tryPlaybackEngineFallback(error)) {
              return
            }

            this.errorMessage = specificError
            this.customErrorIcon = ['fas', 'clock']
            return
          }
        }
      }

      if (
        await this.reloadSabrStream(
          this.$refs.player?.getSabrReloadState(),
          `Refreshing SABR stream after playback error: ${errorLabel}`,
          true
        )
      ) { return }

      if (await this.recoverBuiltInStreamAfterNetworkError(error, errorLabel)) { return }

      // yt-dlp legacy formats come from the same extraction as its DASH
      // formats. Prefer the independent built-in source after the one-shot
      // yt-dlp refresh above, and keep legacy as the last resort when no
      // built-in source is available.
      if (
        this.activePlaybackEngine === 'yt-dlp' &&
        await this.tryPlaybackEngineFallback(error)
      ) {
        return
      }

      const stopPlaybackRecovery = async () => {
        if (await this.tryPlaybackEngineFallback(error)) {
          return
        }

        this.handleWatchProgressAutoSaveWhenProgressEnabled()
        this.errorMessage = `${errorLabel} Unable to recover the video stream. Please reload this video.`
      }

      if (
        this.activeFormat === 'dash' &&
        this.manifestMimeType === MANIFEST_TYPE_SABR &&
        !this.isLive &&
        !this.isPostLiveDvr &&
        this.legacyFormats.length === 0
      ) {
        // Audio is an explicit playback mode, not a degraded video fallback.
        // Keep the bounded refresh behavior above, then stop with the actual
        // error instead of briefly replacing the video player with audio.
        await stopPlaybackRecovery()
        return
      }

      if (this.isLive || this.isPostLiveDvr) {
        if (this.activeFormat === 'dash') {
          await stopPlaybackRecovery()
        } else {
          console.error('Unable to play audio formats. Reverting to DASH formats...')
          this.showStreamRecoveryNotice(this.t('Video.Player.Stream Recovery.DASH Fallback', { error: errorLabel }))
          this.enableDashFormat()
        }
      } else {
        // Audio remains available when explicitly selected, but a broken video
        // stream must never silently turn into audio-only playback.

        switch (this.activeFormat) {
          case 'dash': {
            const loadGeneration = this.videoLoadGeneration
            const videoId = this.videoId
            const player = this.$refs.player
            const sourceKey = this.playbackSourceKey
            const formatSelectionGeneration = this.formatSelectionGeneration
            const legacyFormatsReady = await this.prepareLegacyFormats()
            // A source or format picked meanwhile, such as yt-dlp, a downloaded file or DASH again, replaces the failed one
            if (!this.isCurrentVideoLoad(loadGeneration, videoId) || this.activeFormat !== 'dash' ||
              player !== this.$refs.player || sourceKey !== this.playbackSourceKey ||
              formatSelectionGeneration !== this.formatSelectionGeneration) return

            if (legacyFormatsReady) {
              console.error('Unable to play DASH formats. Reverting to legacy formats...')
              this.showStreamRecoveryNotice(this.t('Video.Player.Stream Recovery.Legacy Fallback', { error: errorLabel }))
              this.enableLegacyFormat()
            } else {
              await stopPlaybackRecovery()
            }
            break
          }
          case 'legacy':
            await stopPlaybackRecovery()
            break
          case 'audio':
            console.error('Unable to play audio formats. Reverting to DASH formats...')
            this.showStreamRecoveryNotice(this.t('Video.Player.Stream Recovery.DASH Fallback', { error: errorLabel }))
            this.enableDashFormat()
            break
        }
      }
    },

    /**
     * Tries the other playback engine once after the selected engine exhausts
     * its own stream recovery options.
     * @param {{ code: number | string, data?: unknown[] }} error
     * @returns {Promise<boolean>}
     */
    tryPlaybackEngineFallback: async function (error) {
      if (
        !supportsYtDlp ||
        !this.$store.getters.getPlaybackEngineFallback ||
        this.isUpcoming ||
        this.isPaidTrailer
      ) {
        return false
      }

      if (this.playbackEngineFallbackAttemptedForCurrentVideo) {
        // Another recovery path started the switch, whose outcome this error shares
        const pending = this.pendingPlaybackEngineFallback
        return pending !== null && pending.loadGeneration === this.videoLoadGeneration && pending.videoId === this.videoId &&
          pending.playbackEngineSwitchGeneration === this.playbackEngineSwitchGeneration
          ? pending.promise
          : false
      }

      const status = error.code === shaka.util.Error.Code.BAD_HTTP_STATUS
        ? error.data[1]
        : error.code
      const reason = `[PLAYER_ERROR: ${status}]`
      const loadGeneration = this.videoLoadGeneration
      const videoId = this.videoId
      const playbackEngineSwitchGeneration = this.playbackEngineSwitchGeneration

      if (this.activePlaybackEngine === 'yt-dlp') {
        const source = this.builtInPlaybackSource
        if (
          source === null ||
          (source.manifestSrc === null && source.legacyFormats.length === 0) ||
          (
            source.streamingDataExpiryDate !== null &&
            new Date() > source.streamingDataExpiryDate
          )
        ) {
          return false
        }

        this.playbackEngineFallbackAttemptedForCurrentVideo = true
        this.playbackEngineFallbackTarget = 'built-in'
        console.warn(`Switching stream extraction to built-in for ${videoId} after ${reason}`)
        this.keepPlaybackPositionForNextPlayer()

        if (this.$refs.player) {
          await this.destroyPlayer()
        }

        if (
          !this.isCurrentVideoLoad(loadGeneration, videoId) ||
          playbackEngineSwitchGeneration !== this.playbackEngineSwitchGeneration
        ) {
          return true
        }

        this.ytDlpStreamsPending = true
        await this.$nextTick()
        if (
          !this.isCurrentVideoLoad(loadGeneration, videoId) ||
          playbackEngineSwitchGeneration !== this.playbackEngineSwitchGeneration
        ) {
          return true
        }

        this.manifestSrc = source.manifestSrc
        this.manifestMimeType = source.manifestMimeType
        this.sabrData = source.sabrData
        this.legacyFormats = source.legacyFormats
        this.streamingDataExpiryDate = source.streamingDataExpiryDate
        this.vrProjection = source.vrProjection
        this.activePlaybackEngine = 'built-in'
        this.activePlaybackEngineVersion = null

        this.alignActiveFormatWithAvailableSources()

        this.showStreamRecoveryNotice(this.t('Change Format.yt-dlp Fallback Template', { error: reason }))
        this.ytDlpStreamsPending = false
        return true
      }

      this.playbackEngineFallbackAttemptedForCurrentVideo = true
      console.warn(`Switching stream extraction to yt-dlp for ${videoId} after ${reason}`)
      const pending = {
        loadGeneration,
        videoId,
        playbackEngineSwitchGeneration,
        promise: this.switchToYtDlpPlaybackSource(loadGeneration, videoId, playbackEngineSwitchGeneration, reason)
      }
      this.pendingPlaybackEngineFallback = pending
      try {
        return await pending.promise
      } finally {
        if (this.pendingPlaybackEngineFallback === pending) this.pendingPlaybackEngineFallback = null
      }
    },

    /**
     * Gets yt-dlp's streams while the current player plays what it still has,
     * and only replaces the player once they are known. Without them, the
     * current session plays on.
     * @param {number} loadGeneration
     * @param {string} videoId
     * @param {number} playbackEngineSwitchGeneration
     * @param {string} reason
     * @returns {Promise<boolean>} whether the switch handled the error
     */
    switchToYtDlpPlaybackSource: async function (loadGeneration, videoId, playbackEngineSwitchGeneration, reason) {
      const isCurrentSwitch = () => this.isCurrentVideoLoad(loadGeneration, videoId) &&
        playbackEngineSwitchGeneration === this.playbackEngineSwitchGeneration
      // The replacement continues as this player is now. Pausing or resuming
      // it meanwhile updates that, see handleVideoPause and handleVideoPlay.
      const ownReloadState = this.sabrReloadState === null && !!this.$refs.player
      if (ownReloadState) {
        this.setPlayerReloadState(this.$refs.player.getSabrReloadState())
      }
      const forgetOwnReloadState = () => {
        if (!ownReloadState || !isCurrentSwitch()) return
        this.resumePlaybackAfterSabrReload = false
        this.suppressAutoplayAfterSabrReload = false
        this.sabrReloadState = null
      }

      let fetched
      try {
        fetched = await this.fetchYtDlpPlaybackSource(
          loadGeneration,
          videoId,
          playbackEngineSwitchGeneration,
          this.alwaysUseYtDlpPlaybackCookies,
          false
        )
      } catch (fallbackError) {
        if (!isCurrentSwitch()) return true
        console.error('Falling back to yt-dlp playback failed', fallbackError)
        forgetOwnReloadState()
        return false
      }

      // A newer load or engine switch replaced the stream that failed
      if (!isCurrentSwitch()) return true
      if (fetched === null) {
        forgetOwnReloadState()
        return false
      }

      this.playbackEngineFallbackTarget = 'yt-dlp'
      this.keepPlaybackPositionForNextPlayer()
      if (this.$refs.player) {
        // Settings changed meanwhile, such as loop or speed, carry over too.
        // Whether to play stays as the snapshot and the user's pauses and resumes left it.
        if (this.sabrReloadState !== null) {
          this.setPlayerReloadState({ ...this.$refs.player.getSabrReloadState(), wasPlaying: this.resumePlaybackAfterSabrReload })
        }
        await this.destroyPlayer()
      }
      if (!isCurrentSwitch()) return true

      this.ytDlpStreamsPending = true
      await this.$nextTick()
      if (!isCurrentSwitch()) return true

      this.setYtDlpPlaybackSource(fetched)
      this.showStreamRecoveryNotice(this.t('Change Format.Built-in Fallback Template', { error: reason }))
      this.finishYtDlpStreams()
      return true
    },

    /** Stops waiting for the yt-dlp streams, also when they failed, with a format the sources left can play */
    finishYtDlpStreams: function () {
      this.alignActiveFormatWithAvailableSources()
      this.ytDlpStreamsPending = false
    },

    alignActiveFormatWithAvailableSources: function () {
      if (
        (this.activeFormat === 'dash' || this.activeFormat === 'audio') &&
        this.manifestSrc === null &&
        this.legacyFormats.length > 0
      ) {
        this.activeFormat = 'legacy'
      } else if (this.activeFormat === 'legacy' && this.legacyFormats.length === 0 && this.manifestSrc !== null) {
        this.activeFormat = 'dash'
      } else if (this.activeFormat === 'audio' && !this.audioFormatAvailable) {
        this.activeFormat = 'dash'
      }
    },

    /**
     * Replaces the streams that the backend provided with the ones yt-dlp extracts.
     * Metadata keeps coming from the backend, except that yt-dlp captions fill in when
     * restricted playback leaves the backend caption list empty.
     *
     * The callers don't await this, they only wait for the metadata. `ytDlpStreamsPending`
     * is set synchronously here, so the player is held back (behind a thumbnail
     * placeholder) until the streams it should play are known.
     * @param {number} loadGeneration
     * @param {string} videoId
     */
    applyYtDlpPlaybackSource: async function (loadGeneration, videoId) {
      const playbackEngineSwitchGeneration = this.playbackEngineSwitchGeneration
      const liveSourceMissing =
        (this.isLive || this.isPostLiveDvr) &&
        this.manifestSrc === null &&
        this.legacyFormats.length === 0
      const builtInLiveSourceMissing =
        this.videoPlaybackEngine === 'built-in' &&
        liveSourceMissing

      // Report missing built-in live formats when yt-dlp is unavailable,
      // automatic fallback is disabled or Built-in was selected manually.
      if (liveSourceMissing && (!supportsYtDlp || this.playbackEngineFallbackTarget === 'built-in' ||
        (this.videoPlaybackEngine === 'built-in' && !this.$store.getters.getPlaybackEngineFallback))) {
        this.ytDlpStreamsPending = false
        this.errorMessage = this.t('This video is unavailable because of missing formats. This can happen due to country unavailability.')
        return
      }

      if (
        !supportsYtDlp ||
        this.playbackEngineFallbackTarget === 'built-in' ||
        (
          this.videoPlaybackEngine !== 'yt-dlp' &&
          this.playbackEngineFallbackTarget !== 'yt-dlp' &&
          !builtInLiveSourceMissing
        )
      ) {
        return
      }

      this.ytDlpStreamsPending = true
      let sourceApplied = false

      try {
        sourceApplied = await this.extractYtDlpPlaybackSource(
          loadGeneration,
          videoId,
          playbackEngineSwitchGeneration
        )

        if (playbackEngineSwitchGeneration !== this.playbackEngineSwitchGeneration) {
          return
        }

        if (
          !sourceApplied &&
          this.isCurrentVideoLoad(loadGeneration, videoId) &&
          this.playbackEngineFallbackTarget === 'yt-dlp' &&
          this.ipBlockDetectedInCurrentChain
        ) {
          this.playbackEngineFallbackTarget = null
          const didReload = await this.runIpBlockRecoveryScriptAndReload()
          if (!this.isCurrentVideoLoad(loadGeneration, videoId) || didReload) {
            return
          }
          this.errorMessage = this.getIpBlockMessage()
          return
        }

        if (
          !sourceApplied &&
          this.isCurrentVideoLoad(loadGeneration, videoId) &&
          playbackEngineSwitchGeneration === this.playbackEngineSwitchGeneration &&
          this.manifestSrc === null &&
          this.legacyFormats.length === 0
        ) {
          this.errorMessage = this.t('This video is unavailable because of missing formats. This can happen due to country unavailability.')
        }
      } catch (error) {
        // The callers don't await this, so nothing else can handle it.
        console.error('Applying the yt-dlp playback source failed', error)
        if (
          this.isCurrentVideoLoad(loadGeneration, videoId) &&
          playbackEngineSwitchGeneration === this.playbackEngineSwitchGeneration &&
          this.manifestSrc === null &&
          this.legacyFormats.length === 0
        ) {
          this.errorMessage = this.t('This video is unavailable because of missing formats. This can happen due to country unavailability.')
        }
      } finally {
        // A stale load has already had its state reset (and may have started its own
        // extraction), so it must not clear the flag of the load that replaced it.
        if (
          this.isCurrentVideoLoad(loadGeneration, videoId) &&
          playbackEngineSwitchGeneration === this.playbackEngineSwitchGeneration
        ) {
          if (!sourceApplied && !this.$store.getters.getPlaybackEngineFallback &&
            this.isYtDlpPlaybackRequested()) {
            this.playbackEngineFallbackTarget = 'yt-dlp'
            if (!this.errorMessage) {
              this.errorMessage = this.t('Change Format.yt-dlp Error Template', {
                error: this.t('Change Format.Not Available For This Video')
              })
            }
          }
          this.finishYtDlpStreams()
        }
      }
    },

    /**
     * @param {number} loadGeneration
     * @param {string} videoId
     * @param {number} playbackEngineSwitchGeneration
     * @param {boolean} useAuthentication
     * @param {boolean} cachedOnly
     */
    extractYtDlpPlaybackSource: async function (
      loadGeneration,
      videoId,
      playbackEngineSwitchGeneration = this.playbackEngineSwitchGeneration,
      useAuthentication = this.alwaysUseYtDlpPlaybackCookies,
      cachedOnly = false
    ) {
      const fetched = await this.fetchYtDlpPlaybackSource(
        loadGeneration,
        videoId,
        playbackEngineSwitchGeneration,
        useAuthentication,
        cachedOnly
      )
      return fetched !== null && this.setYtDlpPlaybackSource(fetched, cachedOnly)
    },

    /**
     * Gets yt-dlp's streams without touching the current ones, so the current
     * player can keep playing until they are known.
     * @param {number} loadGeneration
     * @param {string} videoId
     * @param {number} playbackEngineSwitchGeneration
     * @param {boolean} useAuthentication
     * @param {boolean} cachedOnly
     * @returns {Promise<{ source: object, preferVrHls: boolean, vr180: boolean } | null>}
     */
    fetchYtDlpPlaybackSource: async function (
      loadGeneration,
      videoId,
      playbackEngineSwitchGeneration,
      useAuthentication,
      cachedOnly
    ) {
      let source
      const backendSources = [this, this.activePlaybackEngine === 'yt-dlp' ? this.builtInPlaybackSource : null]
      const preferVrHls = backendSources.some(source => source?.vrProjection === 'MESH' ||
        (source?.vrProjection === 'EQUIRECTANGULAR' && source.manifestMimeType === MANIFEST_TYPE_HLS))
      const vr180 = backendSources.some(source => source?.vrProjection === 'VR180')
      try {
        source = await getYtDlpPlaybackSource(videoId, this.ytDlpPlaybackCacheKey, useAuthentication, cachedOnly, this.captions.length === 0, preferVrHls, vr180, !this.isIncognitoTab)
      } catch (error) {
        if (
          !this.isCurrentVideoLoad(loadGeneration, videoId) ||
          playbackEngineSwitchGeneration !== this.playbackEngineSwitchGeneration
        ) { return null }

        console.error(`yt-dlp could not provide streams for ${videoId}`, error)
        const message = useAuthentication
          ? this.t('Video.Restricted Playback Authentication Failed Template', { error: error.message })
          : this.$store.getters.getPlaybackEngineFallback
            ? this.t('Change Format.yt-dlp Fallback Template', { error: error.message })
            : this.t('Change Format.yt-dlp Error Template', { error: error.message })
        if (!this.$store.getters.getPlaybackEngineFallback && !cachedOnly) {
          this.errorMessage = message
        }
        this.showTabToast({
          message,
          time: 7000,
          icon: ['fas', 'circle-exclamation'],
        })
        return null
      }

      if (
        source === null ||
        !this.isCurrentVideoLoad(loadGeneration, videoId) ||
        playbackEngineSwitchGeneration !== this.playbackEngineSwitchGeneration
      ) { return null }

      return { source, preferVrHls, vr180 }
    },

    /**
     * Replaces the current streams with the ones yt-dlp provided
     * @param {{ source: object, preferVrHls: boolean, vr180: boolean }} fetched
     * @param {boolean} cachedOnly
     * @returns {boolean} whether yt-dlp's streams are the current ones now
     */
    setYtDlpPlaybackSource: function ({ source, preferVrHls, vr180 }, cachedOnly = false) {
      if (this.playbackEngineFallbackTarget === 'built-in' && !cachedOnly) { return false }

      if (this.activePlaybackEngine !== 'yt-dlp') {
        this.builtInPlaybackSource = {
          manifestSrc: this.manifestSrc,
          manifestMimeType: this.manifestMimeType,
          sabrData: this.sabrData,
          legacyFormats: this.legacyFormats,
          streamingDataExpiryDate: this.streamingDataExpiryDate,
          vrProjection: this.vrProjection
        }
      }

      if (source.rateLimitFallback && !this.rateLimitFallbackNoticeShownForCurrentVideo) {
        this.rateLimitFallbackNoticeShownForCurrentVideo = true
        this.showTabToast({
          message: this.t('Video.yt-dlp Rate Limit Fallback'),
          time: 7000,
          icon: ['fas', 'circle-info'],
        })
      }

      this.manifestSrc = source.manifestSrc
      this.manifestMimeType = source.manifestMimeType
      this.legacyFormats = source.legacyFormats
      // yt-dlp only provides VR180 videos' flat view. A mesh video's HLS source
      // without a projection is that flat view too.
      const flatView = vr180 || (preferVrHls && source.manifestMimeType === MANIFEST_TYPE_HLS && !source.vrProjection)
      this.vrProjection = source.vrProjection ?? (flatView ? null : this.vrProjection)
      if (source.vrProjection === 'EQUIRECTANGULAR') {
        this.activeFormat = 'dash'
      }
      this.isLive = source.isLive
      // YouTube's metadata, when known, decides whether viewers may rewind
      this.isLiveDvrEnabled ??= source.isLiveDvrEnabled ?? null
      if (Number.isFinite(source.duration) && source.duration > 0) {
        this.videoLengthSeconds = source.duration
      }
      if (this.videoStoryboardSrc === '' && source.storyboardSrc) {
        this.videoStoryboardSrc = source.storyboardSrc
      }
      if (this.captions.length === 0 && source.captions.length > 0) {
        const languageNames = new Intl.DisplayNames([this.currentLocale, 'en'], { type: 'language' })
        const getLanguageName = (language, fallback) => {
          try {
            return languageNames.of(language) ?? fallback
          } catch {
            return fallback
          }
        }

        this.captions = sortCaptions(source.captions.map(caption => ({
          ...caption,
          label: caption.isAutoGenerated
            ? this.t('Video.Player.Auto-generated Caption Template', { language: caption.label })
            : caption.label
        })), this.preferredCaptionLocale)
        this.captionTranslations = source.captionTranslations.map(caption => {
          if (!caption.originalLanguage) return { ...caption, isAutotranslated: true }

          const translationName = getLanguageName(caption.language, caption.translationName)
          const originalLanguage = getLanguageName(caption.originalLanguage, caption.originalLanguage)

          return {
            ...caption,
            label: this.t('Video.Player.TranslatedCaptionTemplate', {
              language: translationName,
              originalLanguage
            }),
            translationName,
            isAutotranslated: true
          }
        })

        // Same as with the local API, the last auto-translation picked in the player wins over original tracks
        const rememberedLanguage = normalizeYouTubeCaptionLanguageCode(this.$store.getters.getAutoTranslatedCaptionLocale)
        const rememberedTranslation = rememberedLanguage && this.captionTranslations.find(caption =>
          normalizeYouTubeCaptionLanguageCode(caption.language) === rememberedLanguage &&
          normalizeYouTubeCaptionLanguageCode(caption.originalLanguage ?? '') !== rememberedLanguage
        )
        if (rememberedTranslation) {
          this.captions = [...this.captions, { ...rememberedTranslation, isPreferredTranslation: true }]
        } else if (!findCaptionByLocale(this.captions.filter(caption => !caption.isDubbed), this.preferredCaptionLocale)) {
          // Like built-in playback, offer a translation when no original caption matches the preferred locale
          const translation = findCaptionByLocale(this.captionTranslations, this.preferredCaptionLocale)
          if (translation) {
            this.captions = sortCaptions([...this.captions, { ...translation, isAutotranslated: true }], this.preferredCaptionLocale)
          }
        }
      }
      // HLS manifests refresh themselves, so they don't expire the way the stream URLs do.
      // Keeping the backend's date stops playback errors from being blamed on an
      // expired session, which is what a missing date would compare as.
      if (source.expiryDate !== null) {
        this.streamingDataExpiryDate = source.expiryDate
      }
      // SABR specific state, which no longer applies now that the streams come from yt-dlp
      this.sabrData = null
      this.activePlaybackEngine = 'yt-dlp'
      this.activePlaybackEngineVersion = source.version
      this.errorMessage = null
      // A video that yt-dlp plays wasn't removed, so its comments can load
      if (this.playabilityStatus === 'ERROR') this.playabilityStatus = ''

      if (!this.hasResolvedVideoTitle && source.title) {
        this.videoTitle = source.title
        this.hasResolvedVideoTitle = true
        this.updateTitle()
      }

      this.alignActiveFormatWithAvailableSources()

      return true
    },

    /**
     * @param {import('youtubei.js').YT.VideoInfo} videoInfo
     * @param {boolean} includeThumbnails
     */
    createLocalDashManifest: async function (videoInfo, includeThumbnails = false) {
      if (!includeThumbnails && typeof videoInfo._cachedDashManifest === 'string') {
        return videoInfo._cachedDashManifest
      }
      const formats = new Set(getCompatibleAdaptiveFormats(videoInfo.streaming_data.adaptive_formats))
      const xmlData = await videoInfo.toDash({
        format_filter: format => format.has_video && !format.has_audio && !formats.has(format),
        manifest_options: {
          include_thumbnails: includeThumbnails,
        },
      })

      const dataUri = `data:application/dash+xml;charset=UTF-8,${encodeURIComponent(xmlData)}`
      if (!includeThumbnails && videoInfo.streaming_data?.adaptive_formats?.every(f => typeof f.url === 'string' && f.url.length > 0)) {
        videoInfo._cachedDashManifest = dataUri
      }
      return dataUri
    },

    /**
     * @param {import('youtubei.js').IParsedResponse} videoInfo
     * @param {Pick<SabrData, 'poToken' | 'mintPoToken'>} poTokens the session's token, and how to mint another
     * @param {SabrData['clientInfo']} clientInfo
     * @param {import('../../helpers/player/SabrManifestParser').SabrManifest['storyboards']} storyboards
     * @param {number | null} liveTargetDurationSec segment duration of an ongoing stream
     */
    createLocalSabrManifest: function (videoInfo, { poToken, mintPoToken }, clientInfo, storyboards, liveTargetDurationSec = null) {
      const url = new URL(videoInfo.streaming_data.server_abr_streaming_url)
      url.searchParams.set('cpn', videoInfo.cpn)
      // Shaka's scheme registry is renderer-global. Each retained tab therefore
      // needs its own scheme so one SABR player cannot replace or unregister
      // another player's request handler.
      const scheme = `sabr${nextSabrSchemeId++}`
      const formats = getCompatibleAdaptiveFormats(videoInfo.streaming_data.adaptive_formats.filter(format => !format.has_text))
      const formatDurationsMs = formats
        .map(format => format.approx_duration_ms)
        .filter(Number.isFinite)
      const fallbackDurationSeconds = Number.isFinite(videoInfo.basic_info.duration)
        ? videoInfo.basic_info.duration
        : 0

      this.sabrData = {
        scheme,
        url: url.toString(),
        poToken,
        mintPoToken,
        ustreamerConfig: videoInfo.player_config.media_common_config.media_ustreamer_request_config.video_playback_ustreamer_config,
        clientInfo
      }

      /** @type {import('../../helpers/player/SabrManifestParser').SabrManifest} */
      const sabrManifest = {
        scheme,
        // Different formats have different durations and
        // use of slightly longer duration in PresentationTimeline causes player to stuck at the end
        duration: formatDurationsMs.length > 0
          ? Math.min(...formatDurationsMs) / 1000
          : fallbackDurationSeconds,
        ...(liveTargetDurationSec !== null && { live: { targetDurationSec: liveTargetDurationSec } }),
        formats: formats.map((format) => ({
          itag: format.itag,
          lastModified: format.last_modified_ms,
          mimeType: format.mime_type,
          xtags: format.xtags,
          bitrate: format.bitrate,
          initRange: format.init_range,
          indexRange: format.index_range,
          width: format.width,
          height: format.height,
          frameRate: format.fps,
          quality: format.quality,
          language: format.language,
          audioSampleRate: format.audio_sample_rate,
          audioChannels: format.audio_channels,
          isDrc: format.is_drc,
          isVoiceBoost: format.is_vb,
          isOriginal: format.is_original,
          isDubbed: format.is_dubbed,
          isAutoDubbed: format.is_auto_dubbed,
          isDescriptive: format.is_descriptive,
          isSecondary: format.is_secondary,
          spatialAudio: !!format.spatial_audio_type,
          label: format.audio_track?.display_name,
          colorTransferCharacteristics: format.color_info?.transfer_characteristics,
          colorPrimaries: format.color_info?.primaries
        })),
        // Shaka cannot add external text tracks to a live presentation, which streams its captions instead
        captions: liveTargetDurationSec !== null ? [] : this.captions,
        liveCaptions: liveTargetDurationSec === null
          ? []
          : videoInfo.streaming_data.adaptive_formats
              .filter(format => format.itag === SABR_LIVE_CAPTION_ITAG)
              .map(format => ({
                itag: format.itag,
                lastModified: format.last_modified_ms,
                xtags: format.xtags,
                label: format.caption_track?.display_name ?? format.language,
                language: format.language
              })),
        chapters: this.videoChapters,
        storyboards
      }

      return `data:${MANIFEST_TYPE_SABR},${encodeURIComponent(JSON.stringify(sabrManifest))}`
    },

    createYatteeMissingStreamsError: function () {
      // Only blame relaying when the server was asked to relay the streams
      return new Error(this.$store.getters.getYatteeProxyVideos
        ? this.t('Yattee Server.Errors.Streams not relayed')
        : this.t('Yattee Server.Errors.Streams unavailable'))
    },

    createInvidiousDashManifest: async function (result) {
      if (this.backendPreference === 'yattee') {
        const manifest = await createYatteeDashManifest(result.adaptiveFormats, result.lengthSeconds, this.apiServerUrl)
        // Without adaptive streams, the muxed streams can still play
        if (manifest === null && this.legacyFormats.length === 0) {
          throw new Error(this.t('Yattee Server.Errors.Streams unavailable'))
        }
        return manifest
      }

      let url = `${this.currentInvidiousInstanceUrl}/api/manifest/dash/id/${this.videoId}`

      // If we are in Electron,
      // we can use YouTube.js' DASH manifest generator to generate the manifest.
      // Using YouTube.js' gives us support for multiple audio tracks (currently not supported by Invidious)
      if (process.env.SUPPORTS_LOCAL_API) {
        const adaptiveFormats = await this.getAdaptiveFormatsInvidious(result)

        /** @type {import('youtubei.js').Misc.Format[]} */
        const formats = []

        /** @type {import('youtubei.js').Misc.Format[]} */
        const audioFormats = []

        let hasMultipleAudioTracks = false

        for (const format of adaptiveFormats) {
          const localFormat = convertInvidiousToLocalFormat(format)

          if (localFormat.has_audio) {
            audioFormats.push(localFormat)

            if (localFormat.is_dubbed || localFormat.is_descriptive || localFormat.is_secondary || localFormat.is_auto_dubbed) {
              hasMultipleAudioTracks = true
            }
          }

          formats.push(localFormat)
        }

        if (hasMultipleAudioTracks) {
          // match YouTube's local API response with English
          const languageNames = new Intl.DisplayNames('en-US', { type: 'language', languageDisplay: 'standard' })
          for (const format of audioFormats) {
            generateAudioTrackField(format, languageNames)
          }
        }

        const manifest = await generateInvidiousDashManifestLocally(formats)

        url = `data:application/dash+xml;charset=UTF-8,${encodeURIComponent(manifest)}`
      } else if (this.proxyVideos) {
        url += '?local=true'
      }

      return url
    },

    getAdaptiveFormatsInvidious: async function (existingInfoResult = null) {
      let result
      if (existingInfoResult) {
        result = existingInfoResult
      } else {
        result = await invidiousGetVideoInformation(this.videoId)
      }

      result.adaptiveFormats.forEach((format) => {
        format.bitrate = parseInt(format.bitrate)

        // audio streams don't have a size property
        if (typeof format.size === 'string') {
          const [stringWidth, stringHeight] = format.size.split('x')

          format.width = parseInt(stringWidth)
          format.height = parseInt(stringHeight)
        }
      })

      return result.adaptiveFormats
    },

    /**
     * @param {import('youtubei.js/dist/src/parser/classes/PlayerStoryboardSpec').StoryboardData} storyboardInfo
     * @returns {string}
     */
    createLocalStoryboardUrls: function (storyboardInfo) {
      const results = buildVTTFileLocally(storyboardInfo, this.videoLengthSeconds)

      return `data:text/vtt;charset=utf-8,${encodeURIComponent(results)}`
    },

    /**
     * @param {import('youtubei.js').YTNodes.PlayerCaptionsTracklist} captions
     * @param {Set<string>} userLanguages
     * @param {string | null | undefined} originalLanguage
     * @returns {null|{ url: string, label: string, language: string, mimeType: string, isAutotranslated: boolean }}
     */
    getTranslatedLocaleCaption: function (captions, userLanguages, originalLanguage) {
      // check if we can translate to the users language
      let translationLanguage = captions.translation_languages.find(language => userLanguages.has(language.language_code))

      // Otherwise use the preferred caption locale and hope that YouTube can handle it.
      if (!translationLanguage) {
        const languageCode = userLanguages.values().next().value
        translationLanguage = {
          language_code: languageCode,
          language_name: {
            text: this.$store.getters.getPreferredCaptionLocale
              ? new Intl.DisplayNames([this.currentLocale, 'en'], { type: 'language' }).of(languageCode) ?? languageCode
              : this.t('Locale Name')
          }
        }
      }

      return this.getTranslatedCaption(captions, translationLanguage, originalLanguage)
    },

    /**
     * Translates the video's captions into the language last picked from the player's auto-translate menu,
     * unless they are already in that language.
     * @param {import('youtubei.js').YTNodes.PlayerCaptionsTracklist} captions
     * @param {string | null | undefined} originalLanguage
     * @returns {null|{ url: string, label: string, language: string, mimeType: string, isAutotranslated: boolean, isPreferredTranslation: boolean }}
     */
    getRememberedTranslatedCaption: function (captions, originalLanguage) {
      const languageCode = this.$store.getters.getAutoTranslatedCaptionLocale
      const translationLanguage = languageCode && captions.translation_languages?.find(language => language.language_code === languageCode)
      const trackToTranslate = translationLanguage && getCaptionTranslationSource(captions.caption_tracks, originalLanguage)

      if (!trackToTranslate || normalizeYouTubeCaptionLanguageCode(trackToTranslate.language_code) === normalizeYouTubeCaptionLanguageCode(languageCode)) {
        return null
      }

      const caption = this.getTranslatedCaption(captions, translationLanguage, originalLanguage)
      return caption && { ...caption, isPreferredTranslation: true }
    },

    /**
     * @param {import('youtubei.js').YTNodes.PlayerCaptionsTracklist} captions
     * @param {{ language_code: string, language_name: { text: string } }} translationLanguage
     * @param {string | null | undefined} originalLanguage
     * @returns {null|{ url: string, label: string, language: string, mimeType: string, isAutotranslated: boolean }}
     */
    getTranslatedCaption: function (captions, translationLanguage, originalLanguage) {
      const translationName = translationLanguage.language_name.text
      const translationCode = translationLanguage.language_code

      const trackToTranslate = getCaptionTranslationSource(captions.caption_tracks, originalLanguage)

      if (!trackToTranslate) {
        return null
      }

      const url = new URL(trackToTranslate.base_url)
      // Requesting fmt=vtt with the tlang parameter set returns HTTP 429 errors, but requesting srt instead seems to work
      url.searchParams.set('fmt', 'srt')
      url.searchParams.set('tlang', translationCode)

      const label = this.t('Video.Player.TranslatedCaptionTemplate', {
        language: translationName,
        originalLanguage: trackToTranslate.name.text
      })

      return {
        id: `${trackToTranslate.vss_id}.${translationCode}`,
        url: url.toString(),
        label,
        translationName,
        language: translationCode,
        mimeType: 'text/srt',
        isAutotranslated: true
      }
    },

    pausePlayer: function () {
      const player = this.$refs.player

      if (player && !player.isPaused()) {
        player.pause()
      }
    },

    getWatchedProgress: function () {
      if (!this.isLoading && this.chromecastActive && this.chromecastStatus) {
        return this.chromecastStatus.currentTime
      }
      const player = this.$refs.player

      // A player whose stream failed to load reports the position it was loading from
      if (!this.isLoading && player) {
        return player.getCurrentTime()
      }

      return 0
    },

    getTimestamp: function () {
      return Math.floor(this.getWatchedProgress())
    },

    /** The player that replaces the current one starts where it is, also without saved progress */
    keepPlaybackPositionForNextPlayer: function () {
      const timestamp = this.getTimestamp()
      if (timestamp > 0) {
        this.oneTimeTimestamp = timestamp
      }
    },

    getPlaylistState: function () {
      return this.$refs.watchVideoPlaylist?.getState() ??
        { index: -1, reverse: false, shuffle: false, loop: false }
    },

    updateTitle: function () {
      if (this.hasResolvedVideoTitle) reportLoadedPageTitle(`video:${this.videoId}`, this.videoTitle)
      this.setTabTitle(
        this.videoTitle || (this.errorMessage ? this.getUnavailableVideoTitle() : this.getPendingVideoTitle()),
        { resolveHistoryEntry: this.hasResolvedVideoTitle }
      )
    },

    /** Names a video that failed to load without its metadata, rather than leaving its route as the title */
    getUnavailableVideoTitle: function () {
      const pendingTitle = this.getPendingVideoTitle()
      if (pendingTitle !== this.tabRoute.fullPath) return pendingTitle
      return findSavedTitle(this.tabRoute.path, this.tabRoute.query) ?? this.t('Video.Video Title Unavailable')
    },

    isHiddenVideo: function (video) {
      return isVideoHiddenByPreferences(video, {
        hiddenChannelNames: this.$store.getters.getActiveChannelsHiddenNames,
        hiddenVideoIds: this.$store.getters.getActiveVideosHiddenIds,
        aiSlopChannels: this.$store.getters.getAiSlopBlockedChannels,
        forbiddenTitles: this.forbiddenTitles,
        membersOnlyChannelIds: this.$store.getters.getMembersOnlyChannelIdSet,
      })
    },

    toggleAutoplay: function() {
      // Nothing follows once the playlist stops waiting for its next page.
      if (this.waitingForPlaylistContinuation) this.stopAfterVideoEnded()
      this.waitingForPlaylistContinuation = false
      if (this.isShort) {
        return
      }
      if (this.autoplayEnabled && this.playNextTimeout) {
        this.abortAutoplayCountdown()
      }

      if (this.watchingPlaylist || this.returnsToPlaylist) {
        this.autoplayNextPlaylistVideo = !this.autoplayEnabled
      } else {
        this.autoplayNextRecommendedVideo = !this.autoplayEnabled
      }
    },

    handleSponsorBlockAutoSkipToggle: function(enabled) {
      this.sponsorBlockAutoSkipTemporarilyDisabled = !enabled
    },

    handleSponsorBlockChannelWhitelistToggle: function(whitelisted) {
      if (!this.channelId) {
        return
      }

      const whitelist = new Set(this.sponsorBlockChannelWhitelist)
      if (whitelisted) {
        whitelist.add(this.channelId)
      } else {
        whitelist.delete(this.channelId)
      }

      this.$store.dispatch('updateSponsorBlockChannelWhitelist', [...whitelist])
    },

    updateLocalPlaylistLastPlayedAtSometimes() {
      if (this.selectedUserPlaylist == null || this.isIncognitoTab) { return }

      const playlist = this.selectedUserPlaylist
      this.updatePlaylistLastPlayedAt({ _id: playlist._id })
    },

    resetAutoplayInterruptionTimeout() {
      clearTimeout(this.autoplayInterruptionTimeout)
      this.autoplayInterruptionTimeout = setTimeout(() => { this.blockVideoAutoplay = true }, this.defaultAutoplayInterruptionIntervalHours * 3_600_000)
      this.blockVideoAutoplay = false
    },

    updatePlaybackRate(newRate) {
      this.currentPlaybackRate = newRate
    },

    /**
     * @param {string} newQuality
     */
    updateVideoQuality(newQuality) {
      this.currentVideoQuality = this.normalizeVideoQuality(newQuality)
    },

    handlePlaybackRateUserSet(newRate) {
      if (!this.$store.getters.getEnableChannelSettings || !this.$store.getters.getAutoUpdateChannelPlaybackSpeeds || !this.channelId) {
        return
      }

      this.saveChannelPlaybackSpeed(newRate)
    },

    /**
     * @param {string} newQuality
     */
    handleVideoQualityUserSet(newQuality) {
      if (!this.$store.getters.getEnableChannelSettings || !this.$store.getters.getAutoUpdateChannelVideoQualities || !this.channelId) {
        return
      }

      this.saveChannelVideoQuality(newQuality)
    },

    /**
     * @param {boolean} enabled
     */
    handleSubtitlesStateUserSet(enabled) {
      this.currentSubtitlesState = enabled

      if (!this.$store.getters.getEnableChannelSettings || !this.$store.getters.getAutoUpdateChannelSubtitlesStates || !this.channelId) {
        return
      }

      this.saveChannelSubtitlesState(enabled)
    },

    /**
     * @param {boolean} enabled
     */
    updateSubtitlesState(enabled) {
      this.currentSubtitlesState = enabled
    },

    /**
     * @param {number} volume
     */
    handleVolumeUserSet(volume) {
      this.currentVolume = volume

      if (!this.$store.getters.getEnableChannelSettings || !this.$store.getters.getAutoUpdateChannelVolumes || !this.channelId) {
        return
      }

      this.saveChannelVolume(volume)
    },

    /**
     * @param {number} volume
     */
    updateVolume(volume) {
      this.currentVolume = volume
    },

    /**
     * @param {boolean} enabled
     */
    saveChannelSubtitlesState(enabled) {
      saveChannelPreference(this.$store, this.channelId, 'subtitlesState', enabled)
    },

    /**
     * @param {number} volume
     */
    saveChannelVolume(volume) {
      saveChannelPreference(this.$store, this.channelId, 'volume', volume)
    },

    /**
     * @param {string | number | null | undefined} quality
     * @returns {string}
     */
    normalizeVideoQuality(quality) {
      const normalizedQuality = quality == null ? '' : String(quality)

      // Auto is broken with SABR, so fall back to a fixed quality there.
      // The player checks the streams it actually received as well, as yt-dlp
      // can fall back to the built-in extraction method.
      if (normalizedQuality === 'auto' && !playbackEngineSupportsAutoQuality(this.videoPlaybackEngine, this.$store.getters.getBuiltInStreams)) {
        return getAutoQualityFallback()
      }

      return normalizedQuality
    },

    getDefaultVideoQuality() {
      return this.normalizeVideoQuality(this.$store.getters.getDefaultQuality)
    },

    saveChannelPlaybackSpeed(rate) {
      saveChannelPreference(this.$store, this.channelId, 'playbackSpeed', rate)
    },

    /**
     * @param {string | number | null | undefined} quality
     */
    saveChannelVideoQuality(quality) {
      const normalizedQuality = this.normalizeVideoQuality(quality)
      if (normalizedQuality.length > 0) {
        saveChannelPreference(this.$store, this.channelId, 'videoQuality', normalizedQuality)
      }
    },

    initializePlaybackRate() {
      if (this.musicMode) {
        this.currentPlaybackRate = 1
        return
      }

      if (this.sabrReloadState?.playbackRate !== undefined) {
        this.currentPlaybackRate = this.sabrReloadState.playbackRate
        return
      }

      if (this.isMusicVideo) {
        this.currentPlaybackRate = 1
        return
      }

      if (this.channelId && this.$store.getters.getEnableChannelSettings) {
        try {
          const channelSpeeds = JSON.parse(this.$store.getters.getChannelPlaybackSpeeds || '{}')
          if (channelSpeeds[this.channelId] !== undefined) {
            this.currentPlaybackRate = channelSpeeds[this.channelId]
            return
          }
        } catch (e) {
          console.error('Failed to parse channel playback speeds:', e)
        }
      }
      this.currentPlaybackRate = this.$store.getters.getDefaultPlayback
    },

    initializeVideoQuality() {
      if (this.sabrReloadState?.videoQuality) {
        this.currentVideoQuality = this.sabrReloadState.videoQuality
        return
      }

      let quality = this.getDefaultVideoQuality()
      if (this.channelId && this.$store.getters.getEnableChannelSettings) {
        try {
          const channelQualities = JSON.parse(this.$store.getters.getChannelVideoQualities || '{}')
          if (channelQualities[this.channelId] !== undefined) {
            quality = this.normalizeVideoQuality(channelQualities[this.channelId])
          }
        } catch (e) {
          console.error('Failed to parse channel video qualities:', e)
        }
      }

      // The player lowers it on metered networks, and raises it again when the network changes
      this.currentVideoQuality = quality
    },

    destroyPlayer: async function(player = this.$refs.player, options = undefined) {
      this.cancelPlaybackNetworkWait()
      this.playerTeardownInProgress = true
      try {
        const miniPlayerStartHeight = player.getMiniPlayerHandoffHeight?.() ?? 0
        const uiState = await player.destroyPlayer(options)
        this.startNextVideoInFullscreen = uiState.startNextVideoInFullscreen
        this.startNextVideoInFullwindow = uiState.startNextVideoInFullwindow
        this.startNextVideoInPip = uiState.startNextVideoInPip
        this.miniPlayerStartHeight = miniPlayerStartHeight
        this.nextVideoAutoPictureInPictureState = uiState.autoPictureInPictureState
        this.startNextVideoWithDockedPanels = uiState.dockedPanels
      } finally {
        this.playerTeardownInProgress = false
      }
    },

    isSabrVideoStream() {
      return this.activeFormat === 'dash' &&
        this.manifestMimeType === MANIFEST_TYPE_SABR &&
        !this.isPostLiveDvr
    },

    isSabrAudioStream() {
      return this.activeFormat === 'audio' &&
        this.manifestMimeType === MANIFEST_TYPE_SABR &&
        !this.isPostLiveDvr
    },

    canReloadSabrStream() {
      return this.isSabrVideoStream() &&
        !this.isLoading &&
        this.sabrErrorRecoveryAttempts < MAX_SABR_ERROR_RECOVERIES &&
        this.sabrErrorRecoveriesForCurrentVideo < MAX_SABR_ERROR_RECOVERIES_PER_VIDEO
    },

    /**
     * @param {object} payload
     * @param {string} message
     * @param {boolean} [failure] whether a stream failure caused the reload
     */
    async reloadSabrStream(payload, message, failure = false) {
      if (!this.canReloadSabrStream()) {
        if (this.isSabrVideoStream() && !this.isLoading) {
          console.warn(
            `Not reloading the SABR stream for ${this.videoId} after ${this.sabrErrorRecoveryAttempts} reloads ` +
            `since playback last settled and ${this.sabrErrorRecoveriesForCurrentVideo} for this video`
          )
        }
        return false
      }

      // Both critical Shaka errors and SABR's own reload policy mean the
      // current playback session is no longer reusable. Keep them on the same
      // budget so a succession of freshly fetched sessions cannot reload the
      // tab forever without making playback progress.
      this.sabrErrorRecoveryAttempts++
      this.sabrErrorRecoveriesForCurrentVideo++
      this.sabrErrorRecoveryLastSeconds = this.getTimestamp()
      this.sabrErrorRecoveryPlayedSeconds = 0
      console.warn(
        `${message} for ${this.videoId} at ${this.sabrErrorRecoveryLastSeconds}s and ` +
        `${payload?.playbackRate ?? this.currentPlaybackRate}x speed. Reload ${this.sabrErrorRecoveryAttempts} of ` +
        `${MAX_SABR_ERROR_RECOVERIES} since playback last settled, ${this.sabrErrorRecoveriesForCurrentVideo} of ` +
        `${MAX_SABR_ERROR_RECOVERIES_PER_VIDEO} for this video`
      )
      try {
        await this.performSabrReload(payload, message, failure)
      } catch (error) {
        console.error('SABR reload failed', error)
        return false
      }
      return true
    },

    async onPlayerReloadRequested(payload) {
      if (payload?.mediaWithheld && this.isSabrAudioStream() && !this.isLoading) {
        // Audio formats don't reload SABR streams, so YouTube would stop the
        // audio. Another engine can still play it, unlike the video formats.
        this.handleWatchProgressAutoSaveWhenProgressEnabled()
        this.setPlayerReloadState(payload)
        let fallbackStarted = false
        try {
          fallbackStarted = await this.tryPlaybackEngineFallback({ code: 'SABR_RELOAD' })
        } catch (error) {
          console.error('SABR playback-engine fallback failed', error)
        }
        if (!fallbackStarted) {
          this.errorMessage = '[PLAYER_ERROR: SABR_RELOAD] Unable to recover the video stream. Please reload this video.'
        }
        return
      }
      // A request from a player that is already being replaced must not spend
      // the new player's budget or change a format the user selected meanwhile.
      if (!this.isSabrVideoStream() || this.isLoading) { return }

      // An unattested session only gets media up to the same point in the
      // video, so once a reload was withheld too, further reloads only stall
      if (payload?.mediaWithheld && this.sabrMediaWithheldForCurrentVideo) {
        console.warn(`Not reloading the SABR stream for ${this.videoId}: YouTube withheld media from the reloaded session too, pending attestation`)
      } else {
        this.sabrMediaWithheldForCurrentVideo ||= payload?.mediaWithheld === true
        if (await this.reloadSabrStream(payload, 'Reloading player according to SABR request')) { return }
      }

      this.handleWatchProgressAutoSaveWhenProgressEnabled()
      if (this.legacyFormats.length > 0) {
        console.error('Unable to recover the SABR stream. Reverting to legacy formats...')
        this.showStreamRecoveryNotice(this.t('Video.Player.Stream Recovery.Legacy Fallback', { error: '[PLAYER_ERROR: SABR_RELOAD]' }))
        this.enableLegacyFormat()
      } else {
        this.setPlayerReloadState(payload)
        let fallbackStarted = false
        try {
          fallbackStarted = await this.tryPlaybackEngineFallback({ code: 'SABR_RELOAD' })
        } catch (error) {
          console.error('SABR playback-engine fallback failed', error)
        }
        if (!fallbackStarted) {
          this.errorMessage = '[PLAYER_ERROR: SABR_RELOAD] Unable to recover the video stream. Please reload this video.'
        }
      }
    },

    /**
     * YouTube will withhold the media after about a minute, since no newly
     * minted token got the SABR session attested. Switch to other streams
     * while it still plays. Without any, keep playing what it still sends.
     * @param {object} payload the player's state
     */
    async onSabrAttestationFailed(payload) {
      if (this.isLoading || !(this.isSabrVideoStream() || this.isSabrAudioStream())) { return }

      if (this.isSabrVideoStream() && this.legacyFormats.length > 0) {
        console.warn(`Switching ${this.videoId} to legacy formats: no new PO token got the SABR session attested`)
        this.handleWatchProgressAutoSaveWhenProgressEnabled()
        this.showStreamRecoveryNotice(this.t('Video.Player.Stream Recovery.Legacy Fallback', { error: '[PLAYER_ERROR: SABR_ATTESTATION]' }))
        this.enableLegacyFormat()
        return
      }

      this.setPlayerReloadState(payload)
      let switched = false
      try {
        // The SABR session plays on while yt-dlp extracts, and also when it fails
        switched = await this.tryPlaybackEngineFallback({ code: 'SABR_ATTESTATION' })
      } catch (error) {
        console.error('SABR playback-engine fallback failed', error)
      }
      // No player replaces this one, so a later reload must not restore its state from now
      if (!switched) {
        this.resumePlaybackAfterSabrReload = false
        this.suppressAutoplayAfterSabrReload = false
        this.sabrReloadState = null
      }
    },

    setPlayerReloadState(payload) {
      const wasPlaying = payload?.wasPlaying === true
      this.resumePlaybackAfterSabrReload = wasPlaying
      this.suppressAutoplayAfterSabrReload = !wasPlaying
      const playbackRate = Number(payload?.playbackRate)
      const restoredPlaybackRate = Number.isFinite(playbackRate) && playbackRate > 0.07
        ? playbackRate
        : this.currentPlaybackRate
      this.sabrReloadState = {
        captionIndex: Number.isInteger(payload?.captionIndex) ? payload.captionIndex : null,
        captionTimingOffset: Number.isFinite(payload?.captionTimingOffset) ? payload.captionTimingOffset : 0,
        localCaptions: Array.isArray(payload?.localCaptions) ? payload.localCaptions : [],
        playbackRate: restoredPlaybackRate,
        videoQuality: this.normalizeVideoQuality(payload?.videoQuality) ||
          this.normalizeVideoQuality(this.currentVideoQuality) || null,
        meteredQualityLimitOverridden: payload?.meteredQualityLimitOverridden === true,
        meteredConnection: Number.isInteger(payload?.meteredConnection) ? payload.meteredConnection : null,
        loopEnabled: payload?.loopEnabled === true,
        abRepeat: {
          start: Number.isFinite(payload?.abRepeat?.start) ? payload.abRepeat.start : null,
          end: Number.isFinite(payload?.abRepeat?.end) ? payload.abRepeat.end : null,
          enabled: payload?.abRepeat?.enabled === true
        },
        repeatStats: payload?.repeatStats ?? null
      }
    },

    async performSabrReload(payload, message, failure = false) {
      this.pendingSabrReloadContext = payload?.reloadPlaybackContext
        ? { videoId: this.videoId, context: payload.reloadPlaybackContext }
        : null
      this.setPlayerReloadState(payload)
      if (failure) {
        this.showStreamRecoveryNotice(message)
      } else {
        this.showTabToast({ message, icon: ['fas', 'arrows-rotate'] })
      }

      await this.reloadViewAtPlaybackPosition()
    },

    /** Reloads the current video where it is playing, also without saved progress */
    async reloadViewAtPlaybackPosition() {
      this.preserveTitleOnNextReload = true
      const timestamp = this.getTimestamp()
      if (timestamp > 0) {
        // Reload at the middle should restart at current timestamp
        const reloadLocation = {
          path: this.tabRoute.path,
          query: { ...this.tabRoute.query, oneTimeTimestamp: timestamp },
        }

        if (this.tabRouter.resolve(reloadLocation).fullPath !== this.tabRoute.fullPath) {
          // The route watcher owns this reload. Calling reloadView here as well
          // races two metadata requests and two player teardowns.
          await this.tabRouter.replace(reloadLocation)
          return
        }
      }
      await this.reloadView({ preserveTitle: true })
    },

    onResumePlaybackAfterSabrReloadDone() {
      this.resumePlaybackAfterSabrReload = false
      this.suppressAutoplayAfterSabrReload = false
    },

    ...mapActions([
      'updateHistory',
      'updateWatchProgress',
      'updatePlaybackWatchProgress',
      'updateLastViewedPlaylist',
      'updatePlaylistLastPlayedAt',
      'updateSubscriptionDetails',
    ])
  }
})
