// @ts-check
// What the page offers and why it may not play: errors, premieres, the
// toolbar's actions, the panels, and the choice of streams.
import i18n from '../../../renderer/i18n/index'
import { getAudioTrackName } from '../../../renderer/helpers/channel-preferences'
import { getShortThumbnailUrl } from '../../../renderer/helpers/utils'
import store from '../../../renderer/store/index'
import { iconName, likesView, readPart } from './video.js'

/** @type {any} */
const t = i18n.global.t

/** @param {any} vm */
function errorCard(vm) {
  if (!vm.errorMessage) return null
  return {
    message: vm.errorMessage,
    icon: iconName(vm.customErrorIcon) ?? 'circle-exclamation',
    customIcon: vm.customErrorIcon !== null,
    hint: vm.restrictedPlaybackError !== null && !vm.hasConfiguredRestrictedPlaybackAuthentication
      ? t('Video.Configure Restricted Playback Cookies Hint')
      : null,
    actions: [
      vm.canRetryWithYouTubeAccount && { id: 'youTubeAccount', label: t('Video.Retry With YouTube Account'), icon: 'circle-user' },
      vm.canTryRestrictedPlaybackWithCookies && { id: 'cookies', label: t('Video.Try With Configured Cookies'), icon: 'cookie' },
      vm.canRetryWithOtherPlaybackEngine && { id: 'otherEngine', label: vm.retryWithOtherPlaybackEngineLabel, icon: 'arrows-rotate' },
    ].filter(Boolean),
  }
}

/** @param {any} vm */
function upcoming(vm) {
  if (!vm.isUpcoming) return null
  const known = vm.upcomingTimestamp !== null && !vm.hasScheduledPremiereStarted
  return {
    startsIn: known ? `${t('Video.Premieres')} ${vm.displayedUpcomingTimeLeft}` : null,
    startsAt: known ? vm.upcomingTimestamp : null,
    message: known ? null : t('Video.Starting soon, please refresh the page to check again'),
    hasTrailer: vm.playabilityStatus === 'OK',
    reminder: vm.canToggleLiveReminder
      ? { active: vm.liveReminderActive, loading: vm.liveReminderLoading, label: vm.liveReminderActive ? t('Video.Notification on') : t('Video.Notify me') }
      : null,
  }
}

/** The dialog that changes the streams. @param {any} vm */
function formats(vm) {
  return {
    active: vm.activeFormat,
    engine: vm.playbackEngineSelection,
    /** The one that plays, which is another while the switch is on its way. */
    playingEngine: vm.activePlaybackEngine,
    engineVersion: vm.activePlaybackEngineVersion,
    canChangeEngine: vm.canChangePlaybackEngine,
    streamType: vm.playbackStreamType,
    dash: vm.dashFormatAvailable,
    legacy: vm.legacyFormatAvailable,
    audio: vm.audioFormatAvailable,
    playsLocalFile: vm.localFilePlayback,
    downloads: vm.localPlaybackDownloads,
  }
}

/** Settings to remember for the channel. @param {import('../WatchSession.js').WatchSession} session */
function channelSettings(session) {
  const settings = readPart(session, 'channelSettings')
  return (settings?.actions ?? []).map((/** @type {any} */ { value, label, settingLabel, icon, saved, disabled }) => ({
    type: value,
    label,
    icon: iconName(icon),
    enabled: !disabled,
    forgetLabel: saved ? t('Display Label', { label: t('Settings.Channel Settings.Forget Value'), value: settingLabel }) : null,
  }))
}

/** The buttons below the video, in the order of the toolbar. @param {import('../WatchSession.js').WatchSession} session */
function actions(session) {
  const vm = session.vm.value
  const info = readPart(session, 'info')
  if (!info) return []
  const { getters } = store
  const settings = channelSettings(session)
  /** @type {Record<string, any>} */
  const shared = info.toolbarActions
  const listed = Object.entries(shared)
    // The app opens these menus itself, so their conditions are not the button's
    .filter(([id, action]) => id === 'cast' ? vm.castButtonAvailable : id === 'channelSettings' ? settings.length > 0 : action.visible)
    .map(([id, { label, icon, active, opensOverlay }]) => ({ id, label, icon: iconName(icon), active: active === true, opensOverlay: opensOverlay === true }))
  return [
    !getters.getHidePlaylists && !vm.isUpcoming && {
      id: 'addToPlaylist',
      label: t('User Playlists.Add to Playlist'),
      icon: vm.isInAnyPlaylist ? 'playlist-check' : 'playlist-add',
      active: false,
      opensOverlay: true,
    },
    !getters.getHideSharingActions && { id: 'share', label: t('Share.Share Video'), icon: 'share-nodes', active: false, opensOverlay: true },
    vm.downloadAvailable && { id: 'download', label: t('Downloads.Download'), icon: 'download', active: false, opensOverlay: true },
    ...listed,
  ].filter(Boolean)
}

/** A Short that a swipe opens, as it shows before. @param {any} vm @param {1 | -1} offset */
function neighborShort(vm, offset) {
  const short = vm.subscriptionShortsFeedIndex < 0 ? null : vm.subscriptionShortsFeed[vm.subscriptionShortsFeedIndex + offset]
  if (!short) return null
  const thumbnail = getShortThumbnailUrl(
    short, vm.backendPreference, vm.currentInvidiousInstanceUrl, vm.thumbnailPreference, store.getters.getUseDataSaverThumbnails
  )
  return { videoId: short.videoId, thumbnail: thumbnail || null }
}

/** @param {import('../WatchSession.js').WatchSession} session */
export function pageState(session) {
  const vm = session.vm.value
  if (!vm) return null
  const familyFriendly = vm.isFamilyFriendly === false && vm.showFamilyFriendlyOnly
  return {
    videoId: vm.videoId,
    route: vm.tabRoute.fullPath,
    loading: vm.isLoading,
    /** The player waits for its streams, while the page is ready. */
    streamsPending: vm.streamPlaceholderShown ? (vm.ytDlpStreamsPending ? t('Video.Fetching Streams') : t('Theme Discovery.Loading')) : null,
    connection: vm.waitingForConnection ? { retrying: vm.retryingConnection } : null,
    hasPlayer: session.player.value !== null,
    hiddenAsAgeRestricted: !vm.isLoading && familyFriendly,
    isPrivate: vm.isPrivateVideo,
    error: vm.isLoading ? null : errorCard(vm),
    upcoming: vm.isLoading ? null : upcoming(vm),
    paidTrailer: !vm.isLoading && vm.isPaidTrailer && !vm.errorMessage ? vm.paidTrailerMessage : null,
    offline: vm.isOffline,
    actions: actions(session),
    channelSettings: channelSettings(session),
    likes: likesView(session),
    quickBookmark: vm.isQuickBookmarkEnabled ? { saved: vm.isCurrentVideoQuickBookmarked, label: vm.quickBookmarkIconText, icon: iconName(vm.quickBookmarkIcon) } : null,
    formats: formats(vm),
    panels: {
      open: vm.mobilePanel,
      comments: vm.commentsAvailable,
      transcript: vm.transcriptAvailable && !vm.isLive && !vm.isUpcoming,
      transcriptOpen: vm.showTranscript,
      chat: vm.liveChatAvailable,
      chatOpen: vm.showLiveChat,
      chatIsReplay: vm.liveChatIsReplay,
      playlist: vm.watchingPlaylist,
      queue: store.getters.getWatchQueueLength,
      nextInQueue: store.getters.getNextQueuedVideo?.title ?? null,
      chapters: !vm.hideChapters && vm.videoChapters.length > 0,
      chaptersOpen: vm.showSidebarChapters,
      sponsorBlock: vm.useSponsorBlock && !vm.isUpcoming,
      sponsorBlockOpen: vm.showSidebarSponsorBlock,
      metadataOpen: vm.shortsMetadataOpen,
      commentsOpen: vm.shortsCommentsOpen,
      highlightedComment: vm.phoneLinkedCommentId,
    },
    theater: { possible: vm.theatreTogglePossible, enabled: vm.useTheatreMode, sidebar: !vm.noSidebar },
    /** Comments and recommendations wait until the video has started. */
    secondaryReady: vm.secondaryContentReady,
    commentPreviews: vm.commentPreviews.map((/** @type {any} */ comment) => ({
      id: comment.id,
      author: comment.author,
      authorThumb: (comment.authorThumb && (comment.isOwner || !store.getters.getHideCommentPhotos)) ? comment.authorThumb : null,
      text: comment.text ?? '',
    })),
    commentPreviewsPending: vm.commentPreviewsPending,
    playing: vm.videoPlaying,
    chapterIndex: vm.videoCurrentChapterIndex,
    loopedChapter: vm.videoLoopedChapterIndex,
    shorts: vm.customShortsPlayerActive
      ? { previous: neighborShort(vm, -1), next: neighborShort(vm, 1) }
      : null,
    playback: {
      rate: vm.currentPlaybackRate,
      quality: vm.currentVideoQuality,
      audioTrack: vm.currentAudioTrack === null ? null : getAudioTrackName(vm.currentAudioTrack, t),
      subtitles: vm.currentSubtitlesState,
    },
    paidPromotion: vm.showPaidPromotion,
    /** The colors of the video glow behind the page, whose cards let them through. */
    ambient: vm.ambientModeActive === true,
    channelWhitelisted: vm.isSponsorBlockChannelWhitelisted,
  }
}
