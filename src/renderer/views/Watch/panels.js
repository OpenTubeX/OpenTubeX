import { isTheatreLayoutAvailable } from '../../helpers/watchLayout'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { getPreferredCaption } from '../../../captionLanguages'
import { areCommentsAvailable } from './watchComments'

/**
 * What a dock change also does on the page, called with the page as `this`.
 * `beforeChange` runs in the panel's previous place and `afterChange` once the
 * dock's state is stored. The lists keep a scroll position for the sidebar and
 * one for the dock, which they restore when they move.
 */
const FULLSCREEN_DOCK_HOOKS = {
  metadata: {
    afterChange({ wasOpen, open, target, presentationActive }) {
      if (this.customShortsPlayerActive && presentationActive) {
        this.shortsMetadataOpen = open
        this.clampShortsAuxPanelScroll()
      }

      if (!open) return
      this.$nextTick(() => {
        if (!wasOpen) restoreOverlayScrollTop(target, 0)
        // Portrait fullscreen presents one bottom sheet at a time.
        if (this.portraitLayout) return
        if (this.showTranscript && !this.fullscreenDocks.transcript.open) {
          this.$refs.player?.setDockedPanel('transcript', true)
        }
        if (this.showSidebarSponsorBlock && !this.fullscreenDocks.sponsorBlock.open) {
          this.$refs.player?.setDockedPanel('sponsorBlock', true)
        }
      })
    },
  },
  liveChat: {
    afterChange({ open }) {
      if (open) this.liveChatOpen = true
    },
  },
  queue: {
    beforeChange(wasOpen) {
      this.queueScrollPositions[wasOpen ? 'fullscreen' : 'sidebar'] = this.$refs.watchVideoQueue?.getScrollTop() ?? 0
    },
    afterChange({ open }) {
      const queue = this.$refs.watchVideoQueue
      this.$nextTick(() => queue?.restoreScrollTop(this.queueScrollPositions[open ? 'fullscreen' : 'sidebar']))
    },
  },
  recommendations: {
    beforeChange(wasOpen) {
      if (wasOpen) this.recommendationsScrollTop = this.$refs.watchVideoRecommendations?.getScrollTop() ?? 0
    },
    afterChange({ open }) {
      const recommendations = this.$refs.watchVideoRecommendations
      if (open) this.$nextTick(() => recommendations?.restoreScrollTop(this.recommendationsScrollTop))
    },
  },
  playlist: {
    beforeChange(wasOpen) {
      this.playlistScrollPositions[wasOpen ? 'fullscreen' : 'sidebar'] = this.$refs.watchVideoPlaylist?.getScrollPosition() ?? null
    },
    afterChange({ open }) {
      const playlist = this.$refs.watchVideoPlaylist
      this.$nextTick(() => {
        const position = this.playlistScrollPositions[open ? 'fullscreen' : 'sidebar']
        if (position == null) {
          playlist?.centerCurrentVideo()
        } else {
          playlist?.restoreScrollPosition(position)
        }
      })
    },
  },
}

/** The panels beside, below or over the player, such as the comments, live chat, transcript and chapters, and the player's docks. */
export const panelsComputed = {
  /** What the SponsorBlock panel shows in the sidebar and in the Shorts panel. */
  sponsorBlockPanelProps() {
    return {
      ...this.sponsorBlockInfo,
      offline: this.isOffline,
      autoSkipDisabled: this.sponsorBlockAutoSkipTemporarilyDisabled,
      channelWhitelisted: this.isSponsorBlockChannelWhitelisted,
      canWhitelistChannel: Boolean(this.channelId),
      currentTime: this.getLiveChatCurrentTime,
      onClose: this.closeSidebarSponsorBlock,
      onRefresh: this.refreshSponsorBlockInfo,
      onSkip: this.skipSponsorBlockInfoSegment,
      onAutoSkipChange: this.handleSponsorBlockAutoSkipToggle,
      onChannelWhitelistChange: this.handleSponsorBlockChannelWhitelistToggle,
      onVote: this.voteOnSponsorBlockInfoSegment,
      onCategoryVote: this.changeSponsorBlockInfoSegmentCategory,
      onCopyAndDownvote: this.copyAndDownvoteSponsorBlockInfoSegment,
    }
  },
  phonePanelsEnabled() {
    const { metadata, comments, transcript, liveChat } = this.fullscreenDocks
    return this.phoneLayout && !this.customShortsPlayerActive && !metadata.open &&
      !comments.open && !transcript.open && !liveChat.open
  },
  phoneLinkedCommentId() {
    // Loading a video closes the panels.
    return (this.phonePanelsEnabled || this.shortsPhonePanelsEnabled) && !this.isLoading
      ? this.tabRoute.query.commentId ?? null
      : null
  },
  tvLayout: function () {
    return this.$store.getters.getTvLayout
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
  fullscreenRecommendationsAvailable() {
    if (this.isLoading || this.hideRecommendedVideos || (this.isFamilyFriendly === false && this.showFamilyFriendlyOnly)) return false
    if (this.isOffline) return this.offlineDownloadSuggestions.length > 0
    return this.canLoadMoreRecommendations || this.shownRecommendedVideos.some(this.isListedRecommendation)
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
  /** Whether anything is beside the player outside theater mode */
  theatrePossible: function () {
    return this.pageLayout.startColumnShown || this.pageLayout.endColumnShown
  },
  theatreTogglePossible: function () {
    return (this.theatreLayoutAvailable || this.pageLayout.active) && this.theatrePossible
  },
}

export const panelsMethods = {
  /**
   * Whether the page shows a panel, or its skeleton, see `useWatchPageLayout`.
   * @param {string} panel
   */
  isPanelShown(panel) {
    switch (panel) {
      case 'description':
        return this.videoDescriptionMode !== 'hide' && !this.isPrivateVideo &&
          (this.isLoading || Object.values(this.videoDescriptionProps).some(content => content?.length > 0))
      case 'summary': return this.aiVideoSummaryMode !== 'hide' && !this.isLoading && this.videoSummary.length > 0
      case 'comments': return this.commentsAvailable
      case 'chapters': return this.showSidebarChapters
      case 'sponsorBlock': return this.showSidebarSponsorBlock
      case 'transcript': return this.showTranscript
      case 'liveChat': return this.showLiveChat
      case 'queue': return !!this.nextQueuedVideo
      case 'playlist': return this.watchingPlaylist
      case 'recommendations':
        return !this.hideRecommendedVideos && (!this.isOffline || this.displayedRecommendations.length > 0)
      default: return false
    }
  },

  /**
   * Where a customized layout has the description or the AI summary, which the
   * metadata dock takes along with the video info while it is open.
   * @param {string} panel
   */
  infoPanelSlot(panel) {
    return this.fullscreenDocks.metadata.open ? null : this.pageLayout.slotOf(panel)
  },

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

  updateTheatreLayoutAvailability() {
    this.theatreLayoutAvailable = isTheatreLayoutAvailable(this.$store)
  },

  /** @param {import('../../components/FtShakaVideoPlayer/opentubex/useDockedPanels').DockPanelChange} change */
  handleDockPanelChange({ panel, open, target, presentationActive }) {
    const dock = this.fullscreenDocks[panel]
    // A dock reports its close once it has slid out, which can be after a
    // retained Short was swiped away and the next one opened the same dock.
    if (!open && target && dock.target && target !== dock.target) return

    const wasOpen = dock.open
    const hooks = FULLSCREEN_DOCK_HOOKS[panel]
    hooks?.beforeChange?.call(this, wasOpen)
    dock.open = open && target !== null
    dock.target = dock.open ? target : null
    hooks?.afterChange?.call(this, { wasOpen, open: dock.open, target, presentationActive })
  },

  /**
   * Handles a sidebar panel's close. A phone sheet that the page disabled
   * reports a presentation close: its panel moves into a fullscreen dock, or
   * beside the player once the window has room for that, and stays open.
   * @param {string | undefined} reason
   * @param {boolean} docked
   * @param {() => void} close
   */
  closeSidebarPanel(reason, docked, close) {
    if (reason === 'presentation' && (docked || (!this.phoneLayout && !this.customShortsPlayerActive))) this.mobilePanel = null
    else close()
  },

  closeFullscreenLiveChat() {
    this.$refs.player?.setDockedPanel('liveChat', false)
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
    if (this.fullscreenDocks.comments.open) {
      this.$refs.player?.setDockedPanel('comments', false)
      return
    }
    this.shortsCommentsOpen = false
  },

  openVideoDownloadPrompt() {
    if (this.downloadAvailable) this.showDownloadPrompt = true
  },

  closeFullscreenQueue() {
    this.$refs.player?.setDockedPanel('queue', false)
  },

  closeFullscreenRecommendations() {
    this.$refs.player?.setDockedPanel('recommendations', false)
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

  handleSponsorBlockInfoChange({ open, ...info }) {
    if (!open && this.mobilePanel === 'sponsorBlock') this.mobilePanel = null
    if (open && !this.showSidebarSponsorBlock && this.phonePanelsEnabled) this.mobilePanel = 'sponsorBlock'
    this.showSidebarSponsorBlock = open
    this.sponsorBlockInfo = info

    if (!open && this.customShortsPlayerActive) {
      this.clampShortsAuxPanelScroll()
    }

    if (open && this.fullscreenDocks.metadata.open && !this.fullscreenDocks.sponsorBlock.open) {
      this.$nextTick(() => this.$refs.player?.setDockedPanel('sponsorBlock', true))
    } else if (!open && this.fullscreenDocks.sponsorBlock.open) {
      this.$refs.player?.setDockedPanel('sponsorBlock', false)
    }
  },

  /** @returns {boolean} whether the panel opens as a phone panel, which this did */
  toggleShortsPhonePanel(panel) {
    if (!this.shortsPhonePanelsEnabled) return false
    if (this.mobilePanel === panel) this.closeShortsPhonePanel()
    else this.openShortsPhonePanel(panel)
    return true
  },

  /** @param {'metadata' | 'transcript' | 'sponsorBlock' | 'comments'} opening the panel that takes their place */
  closeOtherShortsPanels(opening) {
    if (opening !== 'metadata') this.shortsMetadataOpen = false
    if (opening !== 'transcript' && this.showTranscript) this.closeTranscript()
    if (opening !== 'sponsorBlock' && this.showSidebarSponsorBlock) this.closeSidebarSponsorBlock()
    if (opening !== 'comments') this.shortsCommentsOpen = false
  },

  closeSidebarSponsorBlock() {
    if (this.mobilePanel === 'sponsorBlock') this.mobilePanel = null
    this.$refs.player?.closeSponsorBlockInfo()
  },

  toggleSponsorBlockInfo() {
    if (this.toggleShortsPhonePanel('sponsorBlock')) return
    if (this.phonePanelsEnabled && this.showSidebarSponsorBlock && this.mobilePanel !== 'sponsorBlock') {
      this.mobilePanel = 'sponsorBlock'
      return
    }
    if (this.customShortsPlayerActive && !this.showSidebarSponsorBlock) {
      this.resetShortsAuxPanelScroll()
      this.closeOtherShortsPanels('sponsorBlock')
    }
    this.$refs.player?.toggleSponsorBlockInfo()
  },

  toggleTranscript() {
    if (this.toggleShortsPhonePanel('transcript')) return
    if (this.phonePanelsEnabled) {
      this.openPhonePanel('transcript')
      return
    }
    if (!this.transcriptAvailable) {
      return
    }

    if (this.customShortsPlayerActive && !this.showTranscript) {
      this.resetShortsAuxPanelScroll()
      this.closeOtherShortsPanels('transcript')
    }
    this.showTranscript = !this.showTranscript
    if (this.showTranscript && this.fullscreenDocks.metadata.open) {
      this.$nextTick(() => this.$refs.player?.setDockedPanel('transcript', true))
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

  toggleShortsMetadata() {
    if (this.toggleShortsPhonePanel('metadata')) return
    const shouldOpen = this.$refs.player?.reopenClosingDockPanel('metadata') || !this.shortsMetadataOpen
    if (shouldOpen) {
      this.resetShortsAuxPanelScroll()
    }
    this.shortsMetadataOpen = shouldOpen

    if (!shouldOpen) {
      this.clampShortsAuxPanelScroll()
    } else {
      this.closeOtherShortsPanels('metadata')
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
    this.$refs.player?.setDockedPanel('playlist', false)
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

  toggleShortsComments: function () {
    if (this.toggleShortsPhonePanel('comments')) return
    if (this.shortsCommentsPanelOpen) {
      this.shortsCommentsOpen = false
      return
    }

    if (this.$refs.shortsCommentsTarget) {
      this.closeOtherShortsPanels('comments')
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

  getLiveChatCurrentTime: function () {
    return this.liveChatCurrentTime
  },
}
