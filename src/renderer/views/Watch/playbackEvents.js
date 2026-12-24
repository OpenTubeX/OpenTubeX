import { setWatchTimestamp } from '../../store/modules/tabs'
import { MAX_PLAYBACK_TICK_SECONDS, RELOAD_SETTLE_SECONDS } from './playbackRecovery'
import { HISTORY_MIN_PLAYBACK_SECONDS } from '../../helpers/history'
import { markVideoNotificationsRead, removeDownloadNotifications } from '../../helpers/notificationHistory'
import { getShortsCompletionState } from '../../helpers/player/shorts'

/** Reacts to the player's events: the current time and chapter, playing, pausing and seeking, and the breaks that Digital Wellbeing asks for. */
export const playbackEventsComputed = {
  /** The video the user opened in a visible tab, or chose to play in the background */
  presentedVideoId() {
    return this.hasBeenPresented && this.videoId !== '' ? this.videoId : null
  },
  wellbeingPauseRequest: function () {
    return this.$store.getters.getWellbeingPauseRequest
  },
}

export const playbackEventsMethods = {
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

  handleTimeUpdate: function (currentSeconds, fromChromecast = false) {
    if (this.videoId !== this.tabRoute.params.id) return
    if (this.chromecastActive && !fromChromecast) return
    // Once the refreshed stream has actually played a stretch of content it
    // has proven itself, so refill the budget: a later, unrelated SABR
    // failure gets its own refetch instead of dropping straight to legacy
    // 360p. Only natural playback ticks count towards that, so seeking around
    // a stream that never plays can't keep the budget topped up.
    if (this.playbackRecovery.onTimeUpdate(currentSeconds, !this.skipNextPlaybackTick && !this.isPlaybackPaused())) {
      console.warn(`SABR stream for ${this.videoId} settled after playing ${RELOAD_SETTLE_SECONDS}s since its last reload`)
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
    if (!this.skipNextPlaybackTick && !this.historyEngaged && !this.playsSectionDownload && this.videoPlayerLoaded && elapsedSeconds > 0 &&
      elapsedSeconds <= MAX_PLAYBACK_TICK_SECONDS * Math.max(1, this.currentPlaybackRate ?? 1) &&
      !this.isPlaybackPaused()) {
      this.historyPlaybackSeconds += elapsedSeconds
      if (this.historyPlaybackSeconds >= HISTORY_MIN_PLAYBACK_SECONDS) this.engageHistory()
    }

    if (this.skipNextPlaybackTick) {
      this.skipNextPlaybackTick = false
    } else if (
      elapsedSeconds > 0 &&
      elapsedSeconds <= MAX_PLAYBACK_TICK_SECONDS &&
      !this.isPlaybackPaused()
    ) {
      // While a reload prepares or loads, the outgoing player still reports its time
      if (!this.isLoading && this.preparingVideoLoadGeneration === null) this.playbackStartGate?.open()
      const noticeSettled = this.playbackRecovery.onNaturalPlayback(elapsedSeconds, {
        // The outgoing player of a reload can still play, which says nothing about the new streams
        playerReloadMaySettle: !this.visionOsStreamsRefreshPending && this.preparingVideoLoadGeneration === null,
        noticeShown: this.streamRecoveryNotice !== null,
      })
      // The recovered stream has proven itself after a stretch of natural playback.
      if (noticeSettled) this.streamRecoveryNotice = null
    }

    // A looping media element does not fire `ended`. Persist the completed
    // state just before a Short wraps to zero, but never from a seek-driven
    // time update.
    const shortReachedEnd = shortsCompletion.reachedEnd

    this.updateCurrentTime(currentSeconds)
    this.preloadNextVideoStreams(currentSeconds)

    if (
      this.savesHistory &&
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

  /**
   * The time this playback still needs to reach its end, which the daily
   * limit counts in played time, so faster playback needs less.
   * @param {number} [position] where playback continues, the current time by default
   * @returns {number | null} null for live streams, which have no end
   */
  getWellbeingPlaybackSeconds(position = this.$refs.player?.getCurrentTime() ?? this.currentTime ?? 0) {
    // A section is a file of its own length, also of a stream
    const length = this.localPlaybackIsSection ? this.localPlaybackSectionSeconds : this.videoLengthSeconds
    if ((!this.localPlaybackIsSection && (this.isLive || this.isPostLiveDvr || this.isUpcoming)) || !(length > 0)) return null
    return Math.max(0, length - position) / Math.max(this.currentPlaybackRate ?? 1, 0.01)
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
   * Shows the prompt of a daily limit that let this video finish, instead of playing more.
   * @returns {boolean} whether a limit blocks more playback
   */
  showWellbeingPromptAtEnd: function () {
    const wellbeingBlock = this.$store.getters.getWellbeingPlaybackBlock(this.isShort)
    if (wellbeingBlock) this.$store.commit('showWellbeingPrompt', wellbeingBlock)
    return Boolean(wellbeingBlock)
  },
}
