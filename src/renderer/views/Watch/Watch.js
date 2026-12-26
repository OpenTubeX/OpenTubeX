import { parseLocalVideoSummary } from '../../helpers/video-summary.js'
import WatchVideoSummary from '../../components/WatchVideoSummary/WatchVideoSummary.vue'
import FtFixedBackground from '../../components/FtFixedBackground/FtFixedBackground.vue'
import FtPhonePanel from '../../components/FtPhonePanel/FtPhonePanel.vue'
import PhoneCommentsButton from '../../components/PhoneCommentsButton/PhoneCommentsButton.vue'
import PhoneDescriptionButton from '../../components/PhoneDescriptionButton/PhoneDescriptionButton.vue'
import WatchVideoStats from '../../components/WatchVideoStats/WatchVideoStats.vue'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useOwnRoute } from '../../composables/useOwnRoute'
import { usePanelSize } from '../../composables/usePanelSize'
import { holdRootClass } from '../../helpers/rootClasses'
import {
  connectionEvents,
  initializeNetworkRecovery,
  getConnectionState,
  getWaitingOrigins,
} from '../../helpers/networkRecovery'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { probeHlsManifest, probeVrHlsManifest } from '../../helpers/player/hlsManifest'
import { getAudioFormatLoudness } from '../../helpers/player/loudnessNormalization'
import { releaseAndroidRotationFullscreenHandoff } from '../../helpers/player/androidFullscreen'
import { createFullWindowCover } from '../../helpers/player/fullWindowPage'
import { defineComponent, inject, markRaw, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import store from '../../store/index'
import { mapActions } from 'vuex'
import { Utils, YTNodes } from 'youtubei.js'
import FtShakaVideoPlayer from '../../components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue'
import WatchCast from '../../components/WatchCast/WatchCast.vue'
import { DOCKED_PANELS } from '../../components/FtShakaVideoPlayer/opentubex/dockedPanels'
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
import PhonePlaylistButton from '../../components/PhonePlaylistButton/PhonePlaylistButton.vue'
import WatchVideoRecommendations from '../../components/WatchVideoRecommendations/WatchVideoRecommendations.vue'
import WatchTvUpNext from '../../components/WatchTvUpNext/WatchTvUpNext.vue'
import FtAgeRestricted from '../../components/FtAgeRestricted/FtAgeRestricted.vue'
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
import { createPlaybackRecovery } from './playbackRecovery'
import { playerErrorRecoveryMethods } from './playerErrorRecovery'
import { videoInfoLoadMethods } from './videoInfoLoad'
import { holdPageGesture } from '../../helpers/pageGestures'
import { getViewportHeight, getViewportWidth } from '../../helpers/viewport'
import { reportLoadedPageTitle } from '../../helpers/loadedPageTitles'
import { findSavedTitle } from '../../helpers/unloadedTabTitles'
import { clampOverlayScrollTop, isOverlayScrollTopOutOfBounds } from '../../helpers/overlayScrollbars'
import { isHistoryEntryWatched } from '../../helpers/history'
import { liveReminder, supportsLiveReminders } from '../../helpers/liveReminders'
import { markVideoNotificationsRead } from '../../helpers/notificationHistory'
import { markWatchedThreadOpened } from '../../helpers/commentReplyNotifications'
import { isVideoHiddenByPreferences } from '../../helpers/subscriptions'
import { requestQueuedPlayback, takeQueuedPlayback } from '../../helpers/queuedPlayback'
import { parseLocalVideoGames } from '../../helpers/video-games'
import { parseLocalVideoDescriptionSections } from '../../helpers/video-description-sections'
import { escapeHTML, parseViewCountText } from '../../helpers/feed-metadata'
import { getRequestLanguage, getYouTubeTextLanguage, parseInRequestLanguage, parseYouTubeDate } from '../../helpers/youtube-text'
import { addAppExitTask, trackAppExitWrite } from '../../helpers/appExit.js'
import { parseLocalVideoMusicTracks, parseVideoMusicTracks } from '../../helpers/video-music'
import {
  buildVTTFileLocally,
  formatNumber,
  formatSubscriberCount,
  getOembedTitle,
  getShortThumbnailUrl,
  showToast,
} from '../../helpers/utils'
import {
  areLocalCommentsDisabled,
  generateAudioTrackField,
  getLocalVideoDescription,
  getLocalVideoInfo,
  getPlayabilitySubreason,
  mapLocalLegacyFormat,
  parseLocalSubscriberCount,
  parseLocalEndscreen,
  parseLocalVideoCollaborators,
  parseLocalTextRuns,
  parseLocalWatchNextVideo,
  prefetchLocalVideoStreams,
} from '../../helpers/api/local'
import { getAuthorVerification, isOriginalLocalText } from '../../helpers/api/local-feed-parsers'
import {
  getCachedPreferredVideoTitle,
  getOriginalVideoLanguage,
  getPreferredVideoTitle,
  showsOriginalText
} from '../../helpers/original-text'
import { likelyTextLanguageKey } from '../../helpers/comment-translations'
import {
  convertInvidiousToLocalFormat,
  generateInvidiousDashManifestLocally,
  getProxyUrl,
  invidiousGetVideoInformation,
  mapInvidiousLegacyFormat,
  youtubeImageUrlToInvidious
} from '../../helpers/api/invidious'
import { loadDeArrowBranding } from '../../helpers/sponsorblock'
import { getVideoDislikes } from '../../helpers/returnyoutubedislike'
import {
  sortCaptions,
  MANIFEST_TYPE_DASH,
  MANIFEST_TYPE_HLS
} from '../../helpers/player/utils'
import { buildCaptionList } from '../../helpers/player/captionTracks'
import { getCaptionTranslationSource, isDubbedCaptionLanguage, isSameLanguage } from '../../../captionLanguages'
import { preloadRssEpisodes } from '../../helpers/player/upcomingMediaPreload'
import { getMusicTrackArtist, MUSIC_MEDIA_TYPE } from '../../helpers/player/musicMediaType'
import { getYatteeStoryboard, getYatteeStreamExpiry, isYatteeServerPlayableOnAndroid } from '../../helpers/api/yattee'
import { createYatteeDashManifest } from '../../helpers/player/yatteePlayback'
import { usesInvidiousApi } from '../../../apiBackends'
import { invidiousFallbackSignal, localFallbackSignal } from '../../helpers/api/fallback'
import { getCompatibleAdaptiveFormats } from '../../helpers/player/compatibleAdaptiveFormats'
import { getLiveDvrWindowSeconds } from '../../helpers/player/liveManifest'
import { selectSponsorBlockFullVideoLabel } from '../../helpers/player/sponsorBlockFullVideo'
import { ShortsPlaybackCache } from '../../helpers/player/shorts'
import { MANIFEST_TYPE_SABR } from '../../helpers/player/SabrManifestParser'
import { SABR_LIVE_CAPTION_ITAG } from '../../helpers/player/SabrLiveCaptionParser'
import { getSabrLiveTargetDuration, isSabrLiveBroadcastUrl } from '../../helpers/player/sabrProtocol'
import { isAttestedPoToken } from '../../../main/attestedPoToken'
import { useI18n } from 'vue-i18n'
import { useIncognitoTab, useTabAvatar, useTabContext, useTabTitle, watchNavigationKey } from '../../tabs/TabContext'
import { SCROLL_MINI_MIN_INLINE_LAYOUT_HEIGHT } from '../../helpers/scrollMiniPlayer'
import { tabMediaCoordinator } from '../../tabs/TabMediaCoordinator'
import { keepTabLoaded } from '../../tabs/TabResidency'
import { useTabToast } from '../../composables/useTabToast'
import { useRelativeTimeClock } from '../../composables/useRelativeTimeClock'
import { getVideoPopularity } from '../../helpers/player/videoPopularity'
import { createWatchTimeTracker } from '../../helpers/watchTimeTracker'
import { createUnavailableVideoThumbnail } from '../../helpers/unavailableVideoThumbnail'
import { getLoadedIconData } from '../../icons/registerMappedIcons'
import { resolveIconifyId } from '../../icons/resolveIconifyId'
import { holdForPlaybackStartup } from '../../helpers/playbackStartup'
import { withTimeoutFallback } from '../../../sharedUtils.js'
import { shortsComputed, shortsMethods } from './shorts'
import { panelsComputed, panelsMethods } from './panels'
import { downloadedPlaybackComputed, downloadedPlaybackMethods } from './downloadedPlayback'
import { watchHistoryComputed, watchHistoryMethods } from './watchHistory'
import { playbackEventsComputed, playbackEventsMethods } from './playbackEvents'
import { playbackRuntimeComputed, playbackRuntimeMethods } from './playbackRuntime'
import { ytDlpPlaybackSourceComputed, ytDlpPlaybackSourceMethods } from './ytDlpPlaybackSource'
import { restrictedPlaybackComputed, restrictedPlaybackMethods } from './restrictedPlayback'
import { playbackEngineComputed, playbackEngineMethods } from './playbackEngine'
import { upNextComputed, upNextMethods } from './upNext'
import { upcomingVideoComputed, upcomingVideoMethods } from './upcomingVideo'
import { channelPreferencesComputed, channelPreferencesMethods } from './channelPreferences'
import { castingComputed, castingMethods } from './casting'
import { playerHandoffMethods } from './playerHandoff'
import { videoChaptersMethods } from './videoChapters'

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

// Loading the language detector takes about 0.2 seconds, so this only stops a stalled one from delaying playback
const LANGUAGE_DETECTION_TIMEOUT_MS = 1000
// How long the start of a video waits to learn whether it is music
const MUSIC_LOOKUP_TIMEOUT_MS = 1000
let nextSabrSchemeId = 0

/**
 * The player's docks that this page teleports panels into. A dock's `target`
 * is the element the panel goes into while the dock is open, and `null`
 * otherwise, so a panel with another place to go, such as the Shorts comments,
 * never teleports into a closed dock.
 * @returns {Record<import('../../components/FtShakaVideoPlayer/opentubex/dockedPanels').PageDockedPanel, { open: boolean, target: HTMLElement | null }>}
 */
function createFullscreenDocks() {
  return /** @type {any} */ (Object.fromEntries(Object.keys(DOCKED_PANELS).map(panel => [panel, { open: false, target: null }])))
}

export default defineComponent({
  name: 'Watch',
  components: {
    FtFixedBackground,
    WatchTvUpNext,
    FtRetryImage,
    FtPhonePanel,
    PhoneCommentsButton,
    PhoneDescriptionButton,
    WatchVideoStats,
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
    PhonePlaylistButton,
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
      // Comments, the description and live chat are usually in the video's spoken language
      [likelyTextLanguageKey]: () => this.originalVideoLanguage,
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
    // The playlist skeleton takes the height the playlist was resized to.
    const playlistPanelSize = usePanelSize('opentubex-playlist-panel-height')
    // Opening a video marks it as seen in the New feed however it was opened
    watch([() => tabRoute.params.id, () => store.getters.getSubscriptionCacheReady], ([videoId, cacheReady]) => {
      if (cacheReady && !isIncognitoTab.value && isOwnRoute()) {
        store.dispatch('markSubscriptionVideoAsSeen', videoId)
      }
    }, { immediate: true })

    return {
      t,
      playlistPanelSize,
      isElectron: process.env.IS_ELECTRON,
      isCapacitor: process.env.IS_CAPACITOR,
      supportsChromecast: supportsCasting,
      phoneLayout: usePhoneLayout(),
      portraitLayout: usePhoneLayout('(orientation: portrait)'),
      // Phones in portrait label the video actions, which landscape has room to show
      narrowLayout: usePhoneLayout('(max-width: 600px)'),
      currentLocale: locale,
      tabId,
      isIncognitoTab,
      isTabPresented,
      tabLifecycle,
      watchNavigation,
      tabRoute,
      tabRouter,
      fullWindowCover: createFullWindowCover(tabId),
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
      startNextVideoInPortraitFullscreen: false,
      startNextVideoInFullscreenOrientation: null,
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
      // Whether the current video started loading in a tab the user had not
      // opened yet, which starts it once they do, see `autoplayVideosOpenedInBackground`
      openedInBackground: false,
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
      /** @type {import('../../helpers/api/reload-player-metadata.js').PlaybackMetadata} */
      playbackMetadata: markRaw(new Map()),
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
      // Shows the creator's title instead of DeArrow's, like the toggle on cards
      showOriginalTitle: false,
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
      /** The spoken language of the video, when YouTube tells it */
      originalVideoLanguage: null,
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
      channelSubscriptionCount: null,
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
       * @type {(import('../../helpers/player/playbackSource').PlaybackSource & {
       *   activeFormat: 'dash' | 'audio' | 'legacy',
       *   hasBeenLoaded: boolean
       * }) | null}
       */
      onlinePlaybackSource: null,
      playbackSourceKey: 0,
      localPlaybackDownloadId: null,
      localPlaybackFilePath: null,
      // Kept with the source, since clearing the download from the list keeps its file playing
      localPlaybackIsSection: false,
      // The section's own length, which digital wellbeing limits count
      localPlaybackSectionSeconds: null,
      // Whether the user switched this video to its online stream.
      onlinePlaybackChosen: false,
      sabrPlaybackLoaded: false,
      /**
       * The built-in streams, kept while yt-dlp's play so it can fall back to them.
       * @type {import('../../helpers/player/playbackSource').PlaybackSource | null}
       */
      builtInPlaybackSource: null,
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
      // The video the user opened the transcript for, which it stays open after.
      transcriptRequestedVideoId: '',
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
      shortsMetadataOpen: false,
      shortsCommentsOpen: false,
      fullscreenDocks: createFullscreenDocks(),
      showDownloadPrompt: false,
      queueScrollPositions: { sidebar: 0, fullscreen: 0 },
      recommendationsScrollTop: 0,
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
      /** @type {(() => Promise<import('youtubei.js').Misc.Format[]>) | null} */
      loadWebLegacyFormats: null,
      formatSelectionGeneration: 0,
      currentPlaybackRate: null,
      /** @type {boolean | null} null until the player reports it */
      playbackRateAdjustable: null,
      currentVideoQuality: null,
      /** @type {string|null} the language to save for the playing audio track, null without a choice */
      currentAudioTrack: null,
      /** @type {Map<string, import('../../helpers/player/defaultAudioTrack').PickedAudioTrack>} the user's choices, by video ID */
      pickedAudioTracks: new Map(),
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
      /**
       * The outgoing player's state for the player that replaces it, see setPlayerHandoffState
       * @type {object | null}
       */
      playerHandoffState: null,
      preserveTitleOnNextReload: false,
      ipBlockDetectedInCurrentChain: false,
      /** @type {string|null} the video the user asked to play with the YouTube account */
      youTubeAccountPlaybackVideoId: null,
      /** @type {string|null} the googlevideo origin the failed stream waits for */
      playbackNetworkWaitOrigin: null,
      // Bounds each way of recovering from stream failures, see playbackRecovery.js
      playbackRecovery: markRaw(createPlaybackRecovery()),
      /**
       * Persistent explanation of the last automatic stream-failure recovery.
       * @type {string|null}
       */
      streamRecoveryNotice: null,
      // Recovery pauses only interrupted playback, not a failed initial load.
      streamRecoveryPausesPlayback: false,
      // The first time update after a seek is a jump, not natural playback.
      skipNextPlaybackTick: false,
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
    /**
     * Whether the compact video stats have anything to show: their loading
     * skeleton, the views, or when the video was published
     */
    videoStatsAvailable() {
      return this.watchNextPending || (this.isLive && !this.isLiveContent) || this.videoPublished > 0 ||
        (this.videoViewCount != null && !this.$store.getters.getHideVideoViews)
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
        premiereDate: this.premiereDate,
        isMembersOnly: this.restrictedPlaybackError === 'members' || this.isMembersOnlyVideo === true,
        ...(this.isMusicVideo ? { isMusic: true } : {})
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
      return this.isCurrentVideoQuickBookmarked
        ? this.$store.getters.getQuickBookmarkSavedIcon
        : this.$store.getters.getQuickBookmarkIcon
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
    watchedProgressSavingEnabled: function () {
      return this.$store.getters.getWatchedProgressSavingMode !== 'never'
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
    currentInvidiousInstanceUrl: function () {
      return this.$store.getters.getCurrentInvidiousInstanceUrl
    },
    apiServerUrl: function () {
      return this.$store.getters.getApiServerUrl
    },
    proxyVideos: function () {
      return this.$store.getters.getProxyVideos
    },
    defaultAutoplayInterruptionIntervalHours: function () {
      return this.$store.getters.getDefaultAutoplayInterruptionIntervalHours
    },
    defaultInterval: function () {
      return this.$store.getters.getDefaultInterval
    },
    /** The rest of the page is ready, but the player waits for its streams or the position it resumes from. */
    streamPlaceholderShown: function () {
      return !this.isLoading && this.playerStreamsPending && !this.errorMessage &&
        (!this.isUpcoming || this.playabilityStatus === 'OK')
    },
    // The placeholder of a video that starts in full window covers the
    // window, so the page around the player never shows while it loads. The
    // page stays reachable while the connection is down.
    loadingInFullWindow: function () {
      return this.startNextVideoInFullwindow && (this.isLoading || this.streamPlaceholderShown) &&
        !this.waitingForConnection && !this.customShortsPlayerActive && this.isTabPresented !== false &&
        (this.isFamilyFriendly !== false || !this.showFamilyFriendlyOnly)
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
    /** A downloaded recording of a stream that is still live is a regular file */
    isLivePlayback: function () {
      return this.isLive && !this.localFilePlayback
    },
    autoplayEnabled: function () {
      if (this.isStandaloneShort) { return this.autoplaysNextShort }
      return !!this.nextQueuedVideo || this.autoplayToggleEnabled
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
    hideRecommendedVideos: function () {
      return this.$store.getters.getHideRecommendedVideos
    },
    hideEndScreenAnnotations: function () {
      return this.$store.getters.getHideEndScreenAnnotations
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
    hideComments: function () {
      return this.$store.getters.getHideComments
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
    autoplayPossible: function () {
      return !this.isStandaloneShort && (
        // Queued videos play without the toggle, so they alone do not show it
        this.returnsToPlaylist ||
        // The recommendations arrive with the late /next data. Adding the
        // autoplay toggle then would rebuild the controls and close open menus.
        (!this.watchingPlaylist && !this.hideRecommendedVideos && (!!this.nextRecommendedVideo || this.watchNextPending)) ||
        (this.watchingPlaylist && !this.$refs.watchVideoPlaylist?.shouldStopDueToPlaylistEnd)
      )
    },
    hideChapters: function () {
      return this.$store.getters.getHideChapters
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
      } else if (this.watchedProgressSavingEnabled && this.historyEntryExists && !this.playsSectionDownload) {
        // For UX consistency, no progress reading if writing disabled

        /** @type {number} */
        const watchProgress = this.historyEntry.watchProgress

        if (watchProgress > 0 && watchProgress < this.videoLengthSeconds - 2) {
          return watchProgress
        }
      }

      return null
    },

    canSaveWatchProgress() {
      if (this.isUpcoming || this.isPaidTrailer || this.isLive || this.playsSectionDownload) { return false }

      // `this.$refs.player?.hasLoaded` cannot be used in computed property.
      // While the streams are still being extracted there is no player to read a
      // position from, so the manual save action must not be offered yet either.
      return this.playerReady
    },
    useDeArrowTitles: function () {
      return this.$store.getters.getUseDeArrowTitles
    },
    deArrowLookupVideoId: function () {
      return this.useDeArrowTitles && !this.isOffline ? this.videoId : null
    },
    /** DeArrow's title, when it differs from the creator's */
    deArrowTitle: function () {
      if (!this.useDeArrowTitles || !this.videoTitle) return null
      const title = this.$store.getters.getDeArrowCache[this.videoId]?.title
      return title && this.videoTitle.localeCompare(title, undefined, { sensitivity: 'accent' }) !== 0 ? title : null
    },
    /**
     * The title the page and player show. Saved data, such as the history,
     * playlists and downloads, keeps the creator's title.
     */
    displayVideoTitle: function () {
      return this.deArrowTitle && !this.showOriginalTitle ? this.deArrowTitle : this.videoTitle
    },
    useSponsorBlock: function () {
      return (!this.isOffline || this.sponsorBlockInfoSegments.length > 0) && this.$store.getters.getUseSponsorBlock
    },
    useReturnYouTubeDislikes: function () {
      return this.$store.getters.getUseReturnYouTubeDislikes
    },

    ...shortsComputed,
    ...panelsComputed,
    ...downloadedPlaybackComputed,
    ...watchHistoryComputed,
    ...playbackEventsComputed,
    ...playbackRuntimeComputed,
    ...ytDlpPlaybackSourceComputed,
    ...restrictedPlaybackComputed,
    ...playbackEngineComputed,
    ...upNextComputed,
    ...upcomingVideoComputed,
    ...channelPreferencesComputed,
    ...castingComputed,
  },
  watch: {
    showTranscript(open) {
      if (open) this.transcriptRequestedVideoId = this.videoId
    },
    // Changing Up Next's filters or hiding a video during the countdown counts
    // down to the next video they still allow, or cancels it if none is left.
    autoplayCountdownTargetAllowed(allowed) {
      if (allowed) return
      if (this.nextRecommendedVideo?.videoId) {
        this.abortAutoplayCountdown(true)
        if (!this.continueAfterVideoEnded()) this.stopAfterVideoEnded()
      } else {
        this.abortAutoplayCountdown()
      }
    },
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
    // Cards usually cached the branding already. Offline, the lookup waits for the connection.
    deArrowLookupVideoId: {
      handler(videoId) {
        if (videoId && !(videoId in this.$store.getters.getDeArrowCache)) loadDeArrowBranding(videoId)
      },
      immediate: true
    },
    displayVideoTitle() {
      if (this.hasResolvedVideoTitle) this.updateTitle()
    },
    videoId(videoId) {
      this.holdCurrentMedia()
      this.loadHistoryEntry(videoId)
      this.showOriginalTitle = false
      // Letting a video finish covers only the playback the limit interrupted
      this.wellbeingFinishing = false
      this.showDownloadPrompt = false
      this.onlinePlaybackChosen = false
      this.shortsNavigation.resetSwipe()
      // Coming back to a video with the transcript still open doesn't ask for it again
      if (videoId !== this.transcriptRequestedVideoId) this.transcriptRequestedVideoId = ''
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
        if (this.releasePlaybackService()) this.showPlaybackFailure(error)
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
    preloadsPausedByNetwork(paused) {
      // The pause may have discarded the next video's prefetch, so it prefetches again
      if (!paused) this.nextVideoStreamsPreloaded = false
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
    loadingInFullWindow: {
      immediate: true,
      handler(covers) {
        if (covers) this.fullWindowCover.show(this.handleBackWhileLoading, this.startInline)
        else this.fullWindowCover.hide()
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
        this.applyPlaylistMusicMode()
        // Streams that arrive later fall back to video formats when they have no audio ones
        if (this.playerStreamsPending) {
          this.applyPlaylistAudioOnly()
          this.initializePlaybackRate()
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
    // The whole video playing after a section starts the history the section
    // held back. A reached limit let only the section finish, not the video.
    playsSectionDownload(section) {
      if (section) return
      this.wellbeingFinishing = false
      this.startPlaybackHistory()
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
    upcomingRssPreloadUrls: {
      immediate: true,
      handler(urls, previousUrls) {
        // Feed refreshes and queue changes elsewhere often leave the episodes the same
        if (previousUrls !== undefined && urls.join('\n') === previousUrls.join('\n')) return
        preloadRssEpisodes(urls, { persist: !this.isIncognitoTab, isUpcoming: url => this.upcomingRssPreloadUrls.includes(url) })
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
    /**
     * The hold on the video the page shows, which keeps the cleanup of watched
     * downloads from deleting its download until the page leaves it
     * @type {import('../../helpers/watchedDownloads').MediaHold | null}
     */
    this.mediaHold = null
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
    this.useCustomShortsPlayerForCurrentVideo = this.shortsPlayerEnabled()
    this.videoAspectRatio = this.isShort ? 9 / 16 : null
    // The queue moved on from media on another page.
    if (takeQueuedPlayback(this.tabId, this.tabRoute.fullPath)) {
      this.queuedPlaybackVideoId = this.videoId
      this.holdPlaybackService()
    }
    if (this.applyBackgroundStart()) {
      // Its Watch page has never been shown, so it cannot measure the inline
      // player. The smallest dockable height lets returning to it measure one.
      this.miniPlayerStartHeight = SCROLL_MINI_MIN_INLINE_LAYOUT_HEIGHT
    }
    this.openedInBackground = !this.hasBeenPresented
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
    if (process.env.IS_ANDROID) {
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
    this.fullWindowCover.hide()
    this.$store.commit('endTabMusicModePlaylist', this.tabId ?? 'web')
    // A load still in progress must not go on after the tab closes, and a
    // player still waiting for its turn must leave the queue
    this.videoLoadGeneration++
    this.mediaHold?.release()
    this.mediaHold = null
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
          this.useCustomShortsPlayerForCurrentVideo = this.shortsPlayerEnabled()
          this.youTubeAccountPlaybackVideoId = null
          this.playbackRecovery.resetForVideo()
          this.streamRecoveryNotice = null
          this.nextVideoStreamsPreloaded = false
          this.playbackEngineFallbackTarget = null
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
      this.openedInBackground = !this.hasBeenPresented
      // A mini player or Play in Background shows the video without a player yet
      if (this.hasBeenPresented) this.loadingInBackground = false

      // A profile switch reloads the playlists, one of which can start its
      // videos in Music Mode. The video still plays when they fail to load.
      if (this.isUserPlaylistRequested && !this.userPlaylistsReady) {
        await this.$store.dispatch('ensurePlaylistsLoaded').catch(error => {
          console.error('Failed to read the playlists', error)
        })
        if (!this.isCurrentVideoLoad(loadGeneration, requestedVideoId)) { return }
      }

      this.checkIfTimestamp()
      this.checkIfPlaylist()
      this.applyPlaylistAudioOnly()
      this.applyPlaylistMusicMode()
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
      this.originalVideoLanguage = null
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
      this.channelSubscriptionCount = null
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
      this.localPlaybackIsSection = false
      this.localPlaybackSectionSeconds = null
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
      this.currentAudioTrack = null
      this.currentSubtitlesState = null
      this.currentVolume = null
      this.playbackRateAdjustable = null
      if (!preserveTitle) {
        this.forgetPlayerHandoffState()
        this.updateTitle()
      }
    },

    onMountedDependOnLocalStateLoading() {
      // Prevent running twice
      if (this.onMountedRun) { return }
      // Stuff that require user playlists to be ready
      if (this.isUserPlaylistRequested && !this.userPlaylistsReady) { return }

      this.onMountedRun = true

      this.checkIfPlaylist()
      this.applyPlaylistAudioOnly()
      this.applyPlaylistMusicMode()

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

    /** Back while a video loads in full window, which starts it inline or, in the TV layout, leaves it. */
    handleBackWhileLoading: function () {
      if (this.tvLayout) this.leaveTvPlayback()
      else this.startInline()
    },

    /** Starts the video that loads in full window inline instead. */
    startInline: function () {
      this.startNextVideoInFullwindow = false
      releaseAndroidRotationFullscreenHandoff(this.$el)
    },

    /** Portrait can end Android's rotation fullscreen while the next video loads, which then starts inline. */
    handleFullscreenHostToggle: function (event) {
      if (event.newState === 'closed' && this.loadingInFullWindow) this.startNextVideoInFullwindow = false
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

    changeTimestamp: function (timestamp) {
      const player = this.$refs.player

      if (!this.isLoading && player?.hasLoaded) {
        player.setCurrentTime(timestamp, true)
      }
    },

    isCurrentVideoLoad: function (loadGeneration, videoId) {
      return loadGeneration === this.videoLoadGeneration &&
        videoId === this.tabRoute.params.id
    },

    /**
     * Captures what async work depends on, so it can check that nothing replaced it meanwhile.
     * The video load always counts, the other dimensions only when asked for.
     * @param {{
     *   loadGeneration?: number,
     *   videoId?: string,
     *   engine?: boolean | number,
     *   player?: boolean,
     *   source?: boolean,
     *   format?: boolean
     * }} [dimensions] `engine` is the playback engine switch generation, or `true` for the current one.
     *   `player` is the player instance, `source` the playback source key and `format` the format selection.
     * @returns {{ isCurrent: () => boolean }}
     */
    captureLoad: function ({
      loadGeneration = this.videoLoadGeneration,
      videoId = this.videoId,
      engine = false,
      player = false,
      source = false,
      format = false
    } = {}) {
      const engineGeneration = engine === true ? this.playbackEngineSwitchGeneration : engine
      const currentPlayer = player ? this.$refs.player : null
      const sourceKey = this.playbackSourceKey
      const formatSelectionGeneration = this.formatSelectionGeneration
      return {
        isCurrent: () => this.isCurrentVideoLoad(loadGeneration, videoId) &&
          (engineGeneration === false || engineGeneration === this.playbackEngineSwitchGeneration) &&
          (!player || currentPlayer === this.$refs.player) &&
          (!source || sourceKey === this.playbackSourceKey) &&
          (!format || formatSelectionGeneration === this.formatSelectionGeneration)
      }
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
              // A first load falls back to Invidious when it fails, so it fails at once when YouTube is
              // unreachable. A playback reload keeps waiting for YouTube instead of switching backends.
              signal: reloadPlaybackContext ? undefined : localFallbackSignal({ backend: this.backendPreference, fallback: this.backendFallback }),
              playbackMetadata: this.playbackMetadata,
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
      // Whether the cleanup of watched downloads is removing the file, before choosing it
      await Promise.all([initializeNetworkRecovery().ready, this.holdCurrentMedia()?.ready])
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
              // A first load falls back to Invidious when it fails, so it fails at once when YouTube is
              // unreachable. A playback reload keeps waiting for YouTube instead of switching backends.
              signal: reloadPlaybackContext ? undefined : localFallbackSignal({ backend: this.backendPreference, fallback: this.backendFallback }),
              playbackMetadata: this.playbackMetadata,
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
          metadataFromPlayback,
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
            this.playbackRecovery.engineFallback.tryConsume()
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

        const originalLanguage = getOriginalVideoLanguage(result)
        this.originalVideoLanguage = originalLanguage ?? null
        // Whether to show the original title, description and chapters instead of YouTube's translation
        let avoidTranslation = this.$store.getters.getAvoidTranslation !== 'disabled'
        if (avoidTranslation) {
          const originalDescription = result.basic_info.short_description ?? ''
          const showsOriginal = showsOriginalText(
            `${originalTitle}\n${originalDescription}`,
            `${localizedTitle}\n${localizedDescription?.text ?? originalDescription}`,
            originalLanguage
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

        const musicGenreLookup = this.loadIsMusicGenre(result, videoId)
        const videoGenreIsMusic = await withTimeoutFallback(musicGenreLookup, MUSIC_LOOKUP_TIMEOUT_MS, false)
        if (!this.isCurrentVideoLoad(loadGeneration, videoId)) return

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
              (item.type === 'LockupView' && (item.content_type === 'VIDEO' || item.content_type === 'STATION' || item.content_type === 'MOVIE'))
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
        this.videoGenreIsMusic = videoGenreIsMusic
        // The answer can also come once the video already plays
        musicGenreLookup.then(isMusic => {
          if (isMusic && !backendFailed && this.isCurrentVideoLoad(loadGeneration, videoId)) this.videoGenreIsMusic = true
        })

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
            parsedDescription = parseLocalTextRuns(localizedDescription.runs, undefined, { looseChannelNameDetection: true })
          } catch (error) {
            console.error('Failed to extract the localised description, falling back to the standard one.', error, JSON.stringify(localizedDescription.runs))
          }
        }
        const localizedDescriptionText = parsedDescription ?? shortDescription
        const hasOriginalDescription = typeof result.basic_info.short_description === 'string'
        // The parsed description shows YouTube's link titles and icons, so keep it unless it is translated.
        // Without the original, the parsed one is all there is.
        const originalDescription = parsedDescription !== null &&
          (!hasOriginalDescription || isOriginalLocalText(localizedDescription.runs, result.basic_info.short_description))
          ? parsedDescription
          : shortDescription
        this.videoDescription = avoidTranslation ? originalDescription : localizedDescriptionText
        // The metadata history must not record details that YouTube left out of a reload's response
        // as if it had confirmed them
        if (metadataFromPlayback) this.videoMetadataIncomplete = true
        // Without the player response, the original texts are unknown.
        this.videoMetadataTexts = result.basic_info.title?.trim() && hasOriginalDescription
          ? {
              title: originalTitle,
              description: result.basic_info.short_description,
              descriptionHtml: originalDescription,
              localizedTitle,
              localizedDescriptionHtml: localizedDescriptionText
            }
          : null

        // YouTube translates descriptions for English requests, but not into their own language,
        // so the original runs with their link titles and icons come from a request in that language
        const requestLanguage = getRequestLanguage(result)
        if (avoidTranslation && parsedDescription !== null && originalDescription !== parsedDescription && shortDescription &&
            originalLanguage && originalLanguage.split('-')[0] !== requestLanguage?.split('-')[0]) {
          getLocalVideoDescription(videoId, originalLanguage).then((description) => {
            if (!description?.runs || this.videoDescription !== shortDescription || !this.isCurrentVideoLoad(loadGeneration, videoId) ||
                !isOriginalLocalText(description.runs, result.basic_info.short_description)) {
              return
            }
            this.videoDescription = parseLocalTextRuns(description.runs, undefined, { looseChannelNameDetection: true })
            if (this.videoMetadataTexts) {
              this.videoMetadataTexts = { ...this.videoMetadataTexts, descriptionHtml: this.videoDescription }
            }
          }).catch(error => console.error('Failed to load the original description', error))
        }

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
          this.channelSubscriptionCount = subCount
          this.channelSubscriptionCountText = subCount >= 10000 ? formatNumber(subCount, { notation: 'compact' }) : formatSubscriberCount(subCount)
        } else {
          this.channelSubscriptionCount = null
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
                ? result.basic_info.short_description ?? localizedDescription?.text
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
                  isOriginalLanguage: !!originalLanguage && isSameLanguage(caption.language_code, originalLanguage)
                }
              }) ?? []

              this.$store.commit('setYouTubeCaptionLanguageCodes', captionTranslationLanguages)
              this.captionTranslations = captionTranslationLanguages.map(language =>
                this.getTranslatedCaption(result.captions, language, originalLanguage)
              ).filter(Boolean)

              this.captions = sortCaptions(buildCaptionList({
                tracks: captionTracks,
                translations: this.captionTranslations,
                rememberedLocale: this.$store.getters.getAutoTranslatedCaptionLocale,
                preferredLocale: this.preferredCaptionLocale,
                translate: language => this.getUnlistedTranslatedCaption(result.captions, language, originalLanguage)
              }), this.preferredCaptionLocale)
            }
          } else if (!metadataOnly &&
            this.restrictedPlaybackError === null &&
            !this.isYtDlpPlaybackRequested()
          ) {
            // video might be region locked or something else. This leads to no formats being available
            this.showTabToast({
              message: this.getMissingFormatsMessage(),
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
            // mesh streams, which hold a half sphere, are shown instead
            if (this.vrProjection === 'MESH' && videoInfo.isVr180) {
              this.vrProjection = 'VR180'
            }

            vrHlsManifestUrl = await this.resolveVrProjection({
              loadGeneration,
              videoId,
              findHlsRendition: async stillWanted => {
                this.vrStreamsPending = true
                this.isLoading = false
                this.updateTitle()
                let url = result.streaming_data.hls_manifest_url
                let playable = url && await probeHlsManifest(url)
                if (!playable && this.isCurrentVideoLoad(loadGeneration, videoId) && stillWanted()) {
                  url = await videoInfo.getVrHlsManifest?.()
                  if (!this.isCurrentVideoLoad(loadGeneration, videoId)) return null
                  playable = url && await probeHlsManifest(url)
                }
                return playable ? { url, projection: 'EQUIRECTANGULAR' } : null
              }
            })
            if (vrHlsManifestUrl === undefined) return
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

        // Playback that started from the visionOS streams gets the WEB legacy formats with the late metadata
        if (metadataOnly && lateWatchNext && videoInfo.loadLegacyFormats && this.loadWebLegacyFormats === null &&
          this.refreshVisionOsStreams !== null) {
          this.loadWebLegacyFormats = videoInfo.loadLegacyFormats
        }

        this.finishVideoInfoLoad({
          loadGeneration,
          videoId,
          metadataOnly,
          backend: 'local',
          shortsExtractionKey,
          payload: !watchPageIpBlocked && playabilityStatus.status === 'OK' ? videoInfo : null,
          duration: result.basic_info.duration,
          adaptiveFormats: result.streaming_data?.adaptive_formats
        })
        if (this.isShort && !lateWatchNext) {
          this.loadLocalShortLinkedVideo(this.videoId)
        }
        if (lateWatchNext) {
          this.watchNextPending = false
          this.updateVideoMetadataCache()
          // Playback may have saved the /player title, description, and date already.
          if (this.savesHistory && this.playbackHistoryStarted) {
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
        return this.handleVideoInfoError(err, { loadGeneration, videoId, metadataOnly, backend: 'local' })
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
      // Whether the cleanup of watched downloads is removing the file, before choosing it
      await Promise.all([initializeNetworkRecovery().ready, this.holdCurrentMedia()?.ready])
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
        // As the preferred API, it fails at once when the server is unreachable, for the fallback
        : invidiousGetVideoInformation(videoId, invidiousFallbackSignal({ backend: this.backendPreference, fallback: this.backendFallback })))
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
            this.channelSubscriptionCount = subCount
            this.channelSubscriptionCountText = subCount >= 10000 ? formatNumber(subCount, { notation: 'compact' }) : formatSubscriberCount(subCount)
          } else {
            this.channelSubscriptionCount = null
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

          // place watched recommended videos last
          this.recommendedVideos = result.recommendedVideos.sort(this.sortWatchedVideosLast)

          this.isLive = result.liveNow
          this.isUpcoming = result.isUpcoming === true
          this.isLiveDvrEnabled = null
          this.isPremiere = this.isLive && result.premiereTimestamp > 0
          // Invidious only tells streams apart from premieres while they are live
          this.isLiveContent = this.isLive && !this.isPremiere
          this.isFamilyFriendly = result.isFamilyFriendly
          this.isPostLiveDvr = !!result.isPostLiveDvr
          this.contentDisclosures = null
          this.infoPanels = null
          this.hasAiGeneratedContent = false
          this.isUnlisted = !result.isListed

          this.captions = sortCaptions(buildCaptionList({
            tracks: result.captions.map(caption => {
              return {
                // Yattee servers return absolute URLs
                url: isYattee ? caption.url : this.currentInvidiousInstanceUrl + caption.url,
                label: caption.label,
                language: caption.language_code,
                mimeType: 'text/vtt'
              }
            }),
            // Invidious and Yattee servers don't list YouTube's auto-translations
            translations: [],
            rememberedLocale: this.$store.getters.getAutoTranslatedCaptionLocale,
            preferredLocale: this.preferredCaptionLocale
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

          if (isYattee && !metadataOnly && process.env.IS_ANDROID && !isYatteeServerPlayableOnAndroid(this.apiServerUrl)) {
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
              const vrHlsManifestUrl = await this.resolveVrProjection({
                loadGeneration,
                videoId,
                findHlsRendition: result.hlsUrl
                  ? async () => {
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
                    if (hlsKind === null) return null
                    return hlsKind === 'flat' ? { url: null, projection: 'VR180' } : { url, projection: 'EQUIRECTANGULAR' }
                  }
                  : undefined
              })
              if (vrHlsManifestUrl === undefined) return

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

          this.finishVideoInfoLoad({
            loadGeneration,
            videoId,
            metadataOnly,
            backend: apiBackend,
            shortsExtractionKey,
            payload: result,
            duration: result.lengthSeconds,
            adaptiveFormats: result.adaptiveFormats
          })
        })
        .catch(err => {
          backendFailed = true
          if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }
          return this.handleVideoInfoError(err, { loadGeneration, videoId, metadataOnly, backend: apiBackend })
        })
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

      /** @type {{title: string, startSeconds: number, endSeconds: number}[]} */
      const chapters = []

      // HH:MM:SS Text
      // MM:SS Text
      // HH:MM:SS: Text
      // MM:SS: Text
      // HH:MM:SS - Text // separator is one of '-', '–', '•', '—'
      // MM:SS - Text
      // HH:MM:SS - HH:MM:SS - Text // end timestamp is ignored, separator is one of '-', '–', '—'
      // HH:MM - HH:MM - Text // end timestamp is ignored
      const chapterMatches = description.matchAll(/^((?<hours>\d+):)?(?<minutes>\d+):(?<seconds>\d+)(?!:\d)(\s*[–—-]\s*(?:\d+:){1,2}\d+)?(?:\s*:\s*|\s+([–—•-]\s*)?)(?<title>.+)$/gm)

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

    addToHistory: function (watchProgress, isWatched) {
      // A record built while the startup history read is unfinished or failed
      // would replace the stored one's details, so it is read first.
      if (this.historyEntry === undefined && this.$store.state.history.historyDeferred) {
        const videoId = this.videoId
        this.latestHistoryWrite = trackAppExitWrite(this.$store.dispatch('ensureHistoryEntries', [videoId]).then(
          // History may have been turned off meanwhile. A section that plays
          // meanwhile keeps the record that the whole video started.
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

    handleWatchProgressManualSave() {
      // Should be called by manual action, settings should be checked in UI
      this._saveWatchProgress()
      showToast({ message: this.t('Video.Watched Progress Saved'), icon: ['fas', 'floppy-disk'] })
    },
    handleWatchProgressAutoSave() {
      if (!this.savesHistory || !this.autosaveWatchedProgress || !this.historyEngaged) { return }
      this._saveWatchProgress()
    },
    handleWatchProgressAutoSaveWhenProgressEnabled() {
      if (!this.savesHistory || !this.watchedProgressSavingEnabled || !this.historyEngaged) { return }
      this._saveWatchProgress()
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

    handleVideoLoaded: function (mediaMetadata) {
      if (this.isLoading || this.preparingVideoLoadGeneration !== null) { return }
      this.showSecondaryContent()
      // A video that doesn't autoplay has started as far as it will
      if (!this.$store.getters.getAutoplayVideos) this.playbackStartGate?.open()

      // Only used one time = remove after use
      this.oneTimeTimestamp = null
      this.playerHandoffState = null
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

      if (this.localPlaybackIsSection && Number.isFinite(mediaMetadata?.duration) && mediaMetadata.duration > 0) {
        this.localPlaybackSectionSeconds = mediaMetadata.duration
      }
      if (
        Number.isFinite(mediaMetadata?.duration) &&
        mediaMetadata.duration > 0 &&
        // A recently ended stream may only keep its last hours available,
        // and a section's length isn't the video's, which its history records.
        !this.localPlaybackIsSection &&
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

      const timestamp = parseFloat(this.tabRoute.query.timestamp)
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

    enableLegacyFormat: async function () {
      if (this.activeFormat === 'legacy') {
        return
      }

      const load = this.captureLoad({ source: true, format: true })
      const activeFormat = this.activeFormat
      const legacyFormatsReady = this.legacyFormatAvailable && await this.prepareLegacyFormats()
      // Another video, format or source was chosen while the legacy formats loaded
      if (!load.isCurrent() || this.activeFormat !== activeFormat) return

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

    handleVideoEnded: function () {
      // Android keeps its playback service for the next video until this
      // reports that nothing follows.
      if (!this.continueAfterVideoEnded()) this.stopAfterVideoEnded()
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

    // Skip to the previous video in a playlist
    // else go back to the video this tab showed before
    handleSkipToPrev: function () {
      const keepPlaying = this.skipKeepsPlaying()
      if (this.watchingPlaylist) {
        const previousVideoId = this.$refs.watchVideoPlaylist?.playPreviousVideo({ autoplay: keepPlaying }) ?? null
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
     * @param {import('shaka-player/dist/shaka-player.ui').default.util.Error} error
     */
    handlePlayerError: async function (error) {
      // the error is logged to the console inside the player so we don't have to do it here
      await this.recoverFromPlayerError(error)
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
     * Translates the captions into a language that YouTube doesn't list, and hopes that YouTube can handle it.
     * @param {import('youtubei.js').YTNodes.PlayerCaptionsTracklist} captions
     * @param {string} languageCode
     * @param {string | null | undefined} originalLanguage
     * @returns {null|{ url: string, label: string, language: string, mimeType: string, isAutotranslated: boolean }}
     */
    getUnlistedTranslatedCaption: function (captions, languageCode, originalLanguage) {
      const translationLanguage = {
        language_code: languageCode,
        language_name: {
          text: this.$store.getters.getPreferredCaptionLocale
            ? new Intl.DisplayNames([this.currentLocale, 'en'], { type: 'language' }).of(languageCode) ?? languageCode
            : this.t('Locale Name')
        }
      }

      return this.getTranslatedCaption(captions, translationLanguage, originalLanguage)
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
        // The language of the track it translates
        originalLanguage: trackToTranslate.language_code,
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

    getPlaylistState: function () {
      return this.$refs.watchVideoPlaylist?.getState() ??
        { index: -1, reverse: false, shuffle: false, loop: false }
    },

    updateTitle: function () {
      if (this.hasResolvedVideoTitle) reportLoadedPageTitle(`video:${this.videoId}`, this.videoTitle)
      this.setTabTitle(
        this.displayVideoTitle || (this.errorMessage ? this.getUnavailableVideoTitle() : this.getPendingVideoTitle()),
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
      if (this.autoplayToggleEnabled && this.playNextTimeout) {
        this.abortAutoplayCountdown()
      }

      if (this.watchingPlaylist || this.returnsToPlaylist) {
        const autoplay = !this.autoplayToggleEnabled
        if (this.returnsToPlaylist) {
          // Only for the playlist the queue interrupted, which a return can leave behind
          this.playlistAfterQueue = { ...this.playlistAfterQueue, autoplay, autoplayChosen: true }
        } else {
          // The page's own value stays the default for other playlists it opens.
          this.$store.commit('setPlaylistAutoplay', { tabId: this.tabId ?? 'web', key: this.autoplayPlaylistSessionKey, autoplay })
        }
      } else {
        this.autoplayNextRecommendedVideo = !this.autoplayToggleEnabled
      }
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

    destroyPlayer: async function(player = this.$refs.player, { closing = false, ...options } = {}) {
      this.cancelPlaybackNetworkWait()
      this.playerTeardownInProgress = true
      // The next video or the reloaded one plays on, also while the app is hidden
      if (!closing && tabMediaCoordinator.isPlaying(this.tabId ?? 'web')) this.holdPlaybackService()
      try {
        const miniPlayerStartHeight = player.getMiniPlayerHandoffHeight?.() ?? 0
        const uiState = await player.destroyPlayer(options)
        this.startNextVideoInFullscreen = uiState.startNextVideoInFullscreen
        this.startNextVideoInPortraitFullscreen = uiState.startNextVideoInPortraitFullscreen
        this.startNextVideoInFullscreenOrientation = uiState.startNextVideoInFullscreenOrientation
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

    ...shortsMethods,
    ...panelsMethods,
    ...downloadedPlaybackMethods,
    ...watchHistoryMethods,
    ...playbackEventsMethods,
    ...playbackRuntimeMethods,
    ...ytDlpPlaybackSourceMethods,
    ...restrictedPlaybackMethods,
    ...playbackEngineMethods,
    ...upNextMethods,
    ...upcomingVideoMethods,
    ...channelPreferencesMethods,
    ...castingMethods,
    ...playerHandoffMethods,
    ...videoChaptersMethods,
    ...playerErrorRecoveryMethods,
    ...videoInfoLoadMethods,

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
