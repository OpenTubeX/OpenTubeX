import { retryWaitingRequestsVisibly } from '../../helpers/networkRecovery'
import { leaveTvPlayback } from '../../helpers/tvPlayback'
import { holdMedia } from '../../helpers/watchedDownloads'
import { isAppInBackground } from '../../helpers/appVisibility.js'
import { removeAppExitTask } from '../../helpers/appExit.js'
import { createPlaybackStartGate } from '../../helpers/player/playbackStartGate'
import { waitForBackgroundPlaybackTurn } from '../../helpers/playbackStartup'
import { showToast } from '../../helpers/utils'
import { tabMediaCoordinator } from '../../tabs/TabMediaCoordinator'

// Comments and recommendations wait for the player's first media, or this long
const SECONDARY_CONTENT_MAX_DELAY_MS = 2500

/** When a video may start and what runs while the page is shown, hidden or in the background. */
export const playbackRuntimeComputed = {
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
}

export const playbackRuntimeMethods = {
  updateWaitingOrigins({ detail }) {
    this.waitingOrigins = detail
  },

  async retryConnection() {
    if (this.retryingConnection) return
    this.retryingConnection = true
    try {
      await retryWaitingRequestsVisibly()
    } finally {
      this.retryingConnection = false
    }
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
    const backgroundStart = this.watchNavigation?.takeBackgroundStart?.(this.tabRoute.fullPath) ?? null
    const format = backgroundStart !== null || this.watchNavigation?.audioOnlySession?.value === true
      ? 'audio'
      : this.defaultVideoFormat
    // A video that starts in the background also plays audio until the app is visible.
    this.formatBeforeBackground = this.formatBeforeBackground !== null && format !== 'audio' && isAppInBackground() ? format : null
    this.activeFormat = this.formatBeforeBackground === null ? format : 'audio'
    if (backgroundStart === null) return false
    this.queuedPlaybackVideoId = this.tabRoute.params.id
    // The user chose to play it in the mini player, unlike a background tab.
    this.hasBeenPresented = true
    // They may put the phone away before the video has loaded.
    this.holdPlaybackService(backgroundStart.metadata)
    return true
  },

  /**
   * Keeps Android's playback service running for a video that plays once it
   * has loaded, as the app cannot start it anymore while it is hidden.
   * @param {object | null} [metadata] the video, or null to keep showing the one it replaces
   */
  holdPlaybackService(metadata = null) {
    // Playback pauses in the background without the setting.
    if (!this.$store.getters.getContinuePlaybackWhenScreenIsLocked) return
    tabMediaCoordinator.holdPlaybackStart(this.tabId ?? 'web', metadata)
  },

  /**
   * Stops the service held for this video, which gets no player.
   * @returns {boolean} false while the playlist may skip to a video that can
   *   play. {@link handleUnavailableVideoKept} follows if it can't.
   */
  releasePlaybackService() {
    if (this.watchingPlaylist && this.skipUnavailablePlaylistVideo &&
      this.$store.getters.getSkipUnavailablePlaylistVideos) return false
    tabMediaCoordinator.releasePlaybackStart(this.tabId ?? 'web')
    return true
  },

  /** The playlist has no other video to skip to from this unavailable one. */
  handleUnavailableVideoKept() {
    tabMediaCoordinator.releasePlaybackStart(this.tabId ?? 'web')
    if (this.errorMessage) this.showPlaybackFailure(this.errorMessage)
  },

  /**
   * The mini player closes with an error, which only the hidden Watch page
   * shows, so this tells the user.
   * @param {string} error
   */
  showPlaybackFailure(error) {
    if (!this.watchNavigation?.detached.value) return
    const { fullPath } = this.tabRoute
    showToast({
      message: error,
      time: 7000,
      icon: this.customErrorIcon ?? ['fas', 'circle-exclamation'],
      action: () => {
        // Another video may have replaced it meanwhile.
        if (!this.watchNavigation.detached.value || this.tabRoute.fullPath !== fullPath) return
        this.watchNavigation.returnToVideo()
        this.$store.dispatch('activateTab', this.tabId)
      }
    })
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

  /**
   * Turns on Music Mode for the videos of user playlists set to it, until the
   * tab leaves the playlist. Runs after `checkIfPlaylist`, like audio only.
   */
  applyPlaylistMusicMode() {
    this.$store.commit('setTabMusicModePlaylist', { tabId: this.tabId ?? 'web', playlist: this.selectedUserPlaylist })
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
      await this.destroyPlayer(player, { closing: true })
    }
    // A video that was still loading doesn't play anymore.
    tabMediaCoordinator.releasePlaybackStart(this.tabId ?? 'web')
  },

  /**
   * The hold on the video the page shows, which keeps the cleanup of
   * watched downloads from deleting its download until the page leaves it
   * @returns {import('../../helpers/watchedDownloads').MediaHold | null}
   */
  holdCurrentMedia: function () {
    if (this.mediaHold?.historyId !== this.videoId) {
      this.mediaHold?.release()
      this.mediaHold = this.videoId ? holdMedia(this.videoId) : null
    }
    return this.mediaHold
  },

  leaveTvPlayback: function () {
    leaveTvPlayback(this.tabId, this.$router).catch(error => console.error('Failed to leave the video', error))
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
      if (!this.playerStreamsPending) this.releasePlaybackService()
      this.showSecondaryContent()
    }
  },

  showSecondaryContent: function () {
    clearTimeout(this.secondaryContentTimer)
    this.secondaryContentReady = true
  },
}
