// @ts-check
// The Watch page without its interface: the controller of the WebView
// interface (src/renderer/views/Watch), with a render function that mounts the
// parts that hold logic, under the same conditions as Watch.vue. Both apps
// share the loading, the recovery, the history and what plays next this way.
import { computed, h, provide } from 'vue'
import { createUnavailableVideoThumbnail } from '../../renderer/helpers/unavailableVideoThumbnail'
import { getLoadedIconData } from '../../renderer/icons/registerMappedIcons'
import { resolveIconifyId } from '../../renderer/icons/resolveIconifyId'
import { tabPresentedKey } from '../../renderer/tabs/TabContext'
import Watch from '../../renderer/views/Watch/Watch.js'
import { useChatFeed } from './chatFeed.js'
import { useCommentTools } from './commentTools.js'
import {
  CommentSection,
  WatchChannelSettingsButton,
  WatchVideoDescription,
  WatchVideoInfo,
  WatchVideoLikes,
  WatchVideoLiveChat,
  WatchVideoPlaylist,
  WatchVideoStats,
  WatchVideoTranscript,
} from './components.js'
import { headless } from './headless.js'
import { createPlayerComponent } from './player.js'
import { iconName } from './views/video.js'

/** @type {Record<string, (bindings: Record<string, any>) => unknown>} */
const EXTENSIONS = { comments: useCommentTools, chat: useChatFeed }

/**
 * What the page asks of the session that runs it.
 * @typedef {object} PageHost
 * @property {string} tabId
 * @property {import('./WatchSession.js').PageLayout} layout reactive
 * @property {{ casting: boolean }} cast reactive
 * @property {import('vue').Ref<boolean>} shown whether the page itself is on screen
 * @property {(name: string, data?: Record<string, unknown>) => void} notify tells the app about something the page did
 * @property {Omit<import('./player.js').PlayerHost, 'tabId' | 'getSource'>} player
 * @property {(vm: any) => Record<string, unknown>} getSource
 * @property {(part: string, bindings: Record<string, any> | null) => void} onPart
 */

/** The app's image loader reads no other data URLs. @param {string} url of an SVG in plain text */
const toBase64Image = url => `data:image/svg+xml;base64,${btoa(decodeURIComponent(url.slice(url.indexOf(',') + 1)))}`

/** @param {PageHost} host */
export function createWatchPage(host) {
  /** @type {any} */
  let vm = null
  const NativePlayer = createPlayerComponent({
    ...host.player,
    tabId: host.tabId,
    getSource: () => host.getSource(vm),
  })
  const parts = Object.fromEntries(Object.entries({
    info: WatchVideoInfo,
    stats: WatchVideoStats,
    compactStats: WatchVideoStats,
    likes: WatchVideoLikes,
    channelSettings: WatchChannelSettingsButton,
    description: WatchVideoDescription,
    transcript: WatchVideoTranscript,
    chat: WatchVideoLiveChat,
    playlist: WatchVideoPlaylist,
    comments: CommentSection,
  }).map(([name, component]) => [name, headless(component, bindings => host.onPart(name, bindings), EXTENSIONS[name])]))
  /** Stands in for the casting menu, which only has to stop when the page moves on. */
  const Cast = {
    /**
     * @param {object} _props
     * @param {{ expose: (methods: object) => void }} context
     */
    setup(_props, { expose }) {
      expose({ stopCasting: async () => host.notify('stopCasting') })
      return () => null
    },
  }

  const { components: _components, setup, created, mounted, updated: _updated, unmounted: _unmounted, ...controller } = /** @type {any} */ (Watch)
  return {
    ...controller,
    setup() {
      // Comments also load on hidden pages, which must not show their messages.
      provide(tabPresentedKey, host.shown)
      return {
        ...setup(),
        // The native windows, not the size of the core's own page.
        phoneLayout: computed(() => host.layout.phone),
        portraitLayout: computed(() => host.layout.portrait),
        narrowLayout: computed(() => host.layout.narrow),
      }
    },
    created() {
      vm = this
      created.call(this)
    },
    mounted() {
      // Listens for keys, clicks and scrolling of the page, which the app reports itself.
      mounted.call(this)
      this.shortsNavigation.removeListeners()
    },
    computed: {
      ...controller.computed,
      // Covers the page while a video that starts over the whole window loads. The native player covers it itself.
      loadingInFullWindow: () => false,
      theatreTogglePossible() { return host.layout.wide && this.theatrePossible },
      /** The family-friendly filter hides the whole page. */
      isFiltered() { return this.isFamilyFriendly === false && this.showFamilyFriendlyOnly },
    },
    watch: {
      ...controller.watch,
      /** Like a sheet that the WebView interface disables: what it showed stands beside the video from now on. */
      phoneLayout(/** @type {boolean} */ phone) { if (!phone && !this.customShortsPlayerActive) this.mobilePanel = null },
      isFiltered(filtered) {
        if (!filtered) return
        host.notify('expectsVideo', { expected: false })
        if (host.cast.casting) host.notify('stopCasting')
      },
    },
    methods: {
      ...controller.methods,
      /** Media3 owns the media session and asks `canSkipToNextVideo` itself. */
      syncMediaSessionSkipHandlers() {},
      /**
       * Only the app knows whether the page shows, which says it itself, and how to get back to it.
       * @param {string} message
       */
      showPlaybackFailure(message) { host.notify('failed', { message, icon: iconName(this.customErrorIcon) }) },
      leaveTvPlayback: () => host.notify('leave'),
      getUnavailableVideoThumbnail: () => toBase64Image(createUnavailableVideoThumbnail(getLoadedIconData(resolveIconifyId('video-slash')), host.layout.lightTheme)),
      // The native overlays scroll on their own.
      clampShortsErrorScroll() {},
      clampShortsAuxPanelScroll() {},
      resetShortsAuxPanelScroll() {},
      toggleTheatreMode() {
        this.theatreModeToggledManually = true
        this.useTheatreMode = !this.useTheatreMode
      },
      toggleShortsComments() {
        if (this.toggleShortsPhonePanel('comments')) return
        const opens = !this.shortsCommentsPanelOpen
        if (opens) this.closeOtherShortsPanels('comments')
        this.shortsCommentsOpen = opens
      },
    },
    render() {
      return [
        this.isFiltered ? null : renderPlayer(this, NativePlayer),
        host.cast.casting ? h(Cast, { ref: 'chromecast' }) : null,
        ...(this.isFiltered ? [] : renderParts(this, parts)),
      ]
    },
  }
}

/**
 * @param {any} vm
 * @param {any} NativePlayer
 */
function renderPlayer(vm, NativePlayer) {
  if (!vm.playerReady || (vm.isUpcoming && vm.playabilityStatus !== 'OK') || vm.errorMessage) return null
  return h(NativePlayer, {
    ref: 'player',
    key: vm.customShortsPlayerActive ? `short:${vm.videoId}:${vm.shortsPlayerReloads[vm.videoId] ?? 0}` : `watch:${vm.playerLoadGeneration}`,
    videoId: vm.videoId,
    channelId: vm.channelId,
    format: vm.activeFormat,
    playbackSourceKey: vm.playbackSourceKey,
    startTime: vm.startTimeSeconds,
    isLive: vm.isLivePlayback,
    // A section has its own timeline, on which the video's segments mean nothing
    offline: vm.isOffline || vm.playsSectionDownload,
    published: vm.videoPublished,
    presented: vm.isTabPresented,
    openedInBackground: vm.openedInBackground,
    autoplayRequested: vm.queuedPlaybackVideoId === vm.videoId,
    shortsPlayer: vm.customShortsPlayerActive,
    suppressAutoplay: vm.suppressAutoplayAfterSabrReload,
    resumePlayback: vm.resumePlaybackAfterSabrReload,
    pauseForStreamRecovery: vm.streamRecoveryNotice !== null && vm.streamRecoveryPausesPlayback,
    handoffState: vm.playerHandoffState,
    sponsorBlockAutoSkipDisabled: vm.sponsorBlockAutoSkipDisabled,
    sponsorBlockChannelWhitelisted: vm.isSponsorBlockChannelWhitelisted,
    sponsorBlockInfoOpen: vm.showSidebarSponsorBlock,
    shortsPhonePanels: vm.shortsPhonePanelsEnabled,
    onError: vm.handlePlayerError,
    onLoaded: vm.handleVideoLoaded,
    onTimeupdate: vm.handleTimeUpdate,
    onPlay: vm.handleVideoPlay,
    onPlaying: vm.handleVideoPlaying,
    onPause: vm.handleVideoPause,
    onSeeking: vm.handlePlayerSeeking,
    onViewerSeek: vm.engageHistory,
    onEnded: vm.handlePlayerEnded,
    onTerminalOutroStarted: vm.handleTerminalOutroStarted,
    onPlaybackRateUpdated: vm.updatePlaybackRate,
    onPlaybackRateControlsChange: (/** @type {boolean} */ shown) => { vm.playbackRateAdjustable = shown },
    onPlaybackRateUserSet: (/** @type {number} */ value) => vm.handleChannelPreferenceUserSet('playbackSpeed', value),
    onVideoQualityUpdated: vm.updateVideoQuality,
    onVideoQualityUserSet: vm.handleVideoQualityUserSet,
    onAudioTrackUpdated: (/** @type {string | null} */ value) => { vm.currentAudioTrack = value },
    onAudioTrackUserSet: vm.handleAudioTrackUserSet,
    onSubtitlesStateUpdated: vm.updateSubtitlesState,
    onSubtitlesStateUserSet: vm.handleSubtitlesStateUserSet,
    onVolumeUpdated: vm.updateVolume,
    onVolumeUserSet: vm.handleVolumeUserSet,
    onVolumeBoostUpdated: (/** @type {number | null} */ value) => { vm.currentVolumeBoost = value },
    onLoopedChapterChange: (/** @type {number | null} */ index) => { vm.videoLoopedChapterIndex = index },
    onPlayerReloadRequested: vm.onPlayerReloadRequested,
    onSabrAttestationFailed: vm.onSabrAttestationFailed,
    onResumePlaybackAfterSabrReloadDone: vm.onResumePlaybackAfterSabrReloadDone,
    onSponsorblockInfoChange: vm.handleSponsorBlockInfoChange,
  })
}

/**
 * The parts below and beside the player, see the areas of Watch.vue.
 * @param {any} vm
 * @param {Record<string, any>} parts
 */
function renderParts(vm, parts) {
  const stats = {
    published: vm.videoPublished,
    viewCount: vm.videoViewCount,
    category: vm.videoCategory,
    isLive: vm.isLive,
    isLiveContent: vm.isLiveContent,
    pending: vm.watchNextPending,
  }
  const showsInfo = !vm.isLoading && !vm.isPrivateVideo
  return [
    showsInfo && renderInfo(vm, parts.info),
    showsInfo && h(parts.stats, stats),
    showsInfo && h(parts.compactStats, { ...stats, compact: true }),
    showsInfo && h(parts.likes, {
      likeCount: vm.videoLikeCount,
      dislikeCount: vm.useReturnYouTubeDislikes ? vm.videoDislikeCount : null,
      videoId: vm.isOffline ? '' : vm.videoId,
      stacked: vm.phoneLayout && vm.narrowLayout,
    }),
    showsInfo && h(parts.channelSettings, {
      channelId: vm.channelId,
      currentPlaybackRate: vm.currentPlaybackRate,
      currentVideoQuality: vm.currentVideoQuality,
      currentAudioTrack: vm.currentAudioTrack,
      currentSubtitlesState: vm.currentSubtitlesState,
      currentVolume: vm.currentVolume,
      currentVolumeBoost: vm.currentVolumeBoost,
      types: ['playbackSpeed', 'videoQuality', 'audioTrack', 'subtitlesState', 'volumeBoost']
        .filter(type => type !== 'playbackSpeed' || vm.playbackRateAdjustable === true),
      onSave: vm.saveChannelPreferenceManually,
    }),
    showsInfo && vm.videoDescriptionMode !== 'hide' && h(parts.description, {
      ...vm.videoDescriptionProps,
      alwaysExpanded: true,
    }),
    (vm.showTranscript || (vm.isOffline && vm.transcriptLoaded)) && vm.transcriptAvailable && !vm.isLoading && !vm.isLive && !vm.isUpcoming && h(parts.transcript, {
      captions: vm.captions,
      offline: vm.isOffline,
      currentTime: vm.getCurrentTime,
      preferredCaptionIndex: vm.preferredTranscriptCaptionIndex,
      requested: vm.transcriptRequestedVideoId === vm.videoId,
      videoTitle: vm.videoTitle,
      onLoaded: (/** @type {boolean} */ loaded) => { vm.transcriptLoaded = loaded },
      onTimestampEvent: vm.playTranscriptSegment,
    }),
    !vm.isLoading && (vm.showLiveChat || (vm.isOffline && vm.liveChatLoaded)) && h(parts.chat, {
      offline: vm.isOffline,
      liveChat: vm.liveChat,
      videoId: vm.videoId,
      channelId: vm.channelId,
      currentTime: vm.getLiveChatCurrentTime,
      seekRequest: vm.liveChatSeekRequest,
      onLoaded: (/** @type {boolean} */ loaded) => { vm.liveChatLoaded = loaded },
    }),
    vm.watchingPlaylist && h(parts.playlist, {
      ref: 'watchVideoPlaylist',
      watchViewLoading: vm.isLoading,
      autoSkipUnavailable: vm.skipUnavailablePlaylistVideo && vm.$store.getters.getSkipUnavailablePlaylistVideos,
      autoplaySkippedUnavailable: vm.queuedPlaybackVideoId === vm.videoId,
      playlistId: vm.playlistId,
      playlistType: vm.playlistType,
      playlistSortOrder: vm.playlistSortOrder,
      videoId: vm.videoId,
      playlistItemId: vm.playlistItemId,
      playlistItemIndex: vm.playlistItemIndex,
      downloadId: vm.preferredDownload ? String(vm.preferredDownload.id) : '',
      onPausePlayer: vm.pausePlayer,
      onRestartCurrentVideo: vm.restartCurrentVideo,
      onSkipAvailabilityChange: vm.handlePlaylistSkipAvailabilityChange,
      onUnavailableVideoKept: vm.handleUnavailableVideoKept,
      onUnavailableVideoSkipped: vm.handleUnavailablePlaylistVideoSkipped,
      onUpcomingVideosChange: vm.handleUpcomingPlaylistVideosChange,
    }),
    vm.commentSectionMounted && h(parts.comments, {
      id: vm.videoId,
      videoTitle: vm.videoTitle,
      channelThumbnail: vm.channelThumbnail,
      channelName: vm.channelName,
      offline: vm.isOffline,
      commentsDisabled: vm.commentsDisabled,
      highlightedCommentId: vm.tabRoute.query.commentId,
      currentTime: vm.isLive || vm.isUpcoming ? null : vm.getLiveChatCurrentTime,
      onLoaded: (/** @type {boolean} */ loaded) => { vm.commentsLoaded = loaded },
      onLoading: (/** @type {boolean} */ loading) => { vm.commentsLoading = loading },
      onPreviewComments: (/** @type {object[]} */ comments) => { vm.commentPreviews = comments },
      onTimestampEvent: vm.changeTimestamp,
    }),
  ]
}

/**
 * The card below the player, for the labels and conditions of its actions.
 * @param {any} vm
 * @param {any} info
 */
function renderInfo(vm, info) {
  return h(info, {
    ...vm.videoInfoProps,
    id: vm.videoId,
    title: vm.videoTitle,
    channelId: vm.channelId,
    channelName: vm.channelName,
    channelThumbnail: vm.channelThumbnail,
    published: vm.videoPublished,
    subscriptionCountText: vm.channelSubscriptionCountText,
    subscriptionCount: vm.channelSubscriptionCount,
    likeCount: vm.videoLikeCount,
    dislikeCount: vm.videoDislikeCount,
    viewCount: vm.videoViewCount,
    getTimestamp: vm.getTimestamp,
    isLiveContent: vm.isLiveContent,
    isLive: vm.isLive,
    isUpcoming: vm.isUpcoming,
    playlistId: vm.playlistId,
    getPlaylistState: vm.getPlaylistState,
    videoThumbnail: vm.thumbnail,
    inUserPlaylist: !!vm.selectedUserPlaylist,
    isUnlisted: vm.isUnlisted,
    canSaveWatchedProgress: vm.canSaveWatchProgress,
    sponsorBlockPanelOpen: vm.phonePanelsEnabled ? vm.mobilePanel === 'sponsorBlock' : vm.showSidebarSponsorBlock,
    liveChatAvailable: vm.liveChatAvailable,
    liveChatOpen: vm.phonePanelsEnabled ? vm.mobilePanel === 'chat' : vm.showLiveChat,
    liveChatReplay: vm.liveChatIsReplay,
    phone: vm.phoneLayout && vm.narrowLayout,
    layoutEditorOffered: vm.pageLayout.editorOffered,
    castAvailable: vm.castButtonAvailable,
    casting: vm.castingActive,
    onPausePlayer: vm.pausePlayer,
    onSaveWatchedProgress: vm.handleWatchProgressManualSave,
    onToggleSponsorblockInfo: vm.toggleSponsorBlockInfo,
    onToggleTranscript: vm.toggleTranscript,
    onToggleLiveChat: vm.toggleLiveChat,
  })
}
