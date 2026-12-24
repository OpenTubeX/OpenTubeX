import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { applySource, isSourceUsable } from '../../helpers/player/playbackSource'
import { mapLocalLegacyFormat } from '../../helpers/api/local'
import { MANIFEST_TYPE_HLS } from '../../helpers/player/utils'
import { MANIFEST_TYPE_SABR } from '../../helpers/player/SabrManifestParser'

/** Which playback engine and stream formats a video can use, and switching between them. */
export const playbackEngineComputed = {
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
}

export const playbackEngineMethods = {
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
    const load = this.captureLoad({ engine: playbackEngineSwitchGeneration })
    const playbackPosition = this.getTimestamp()
    if (playbackPosition > 0) {
      this.oneTimeTimestamp = playbackPosition
    }

    this.playbackRecovery.engineFallback.reset()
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

    if (!load.isCurrent() || this.playbackEngineFallbackTarget !== playbackEngine) {
      return
    }

    this.ytDlpStreamsPending = true
    await this.$nextTick()

    if (!load.isCurrent() || this.playbackEngineFallbackTarget !== playbackEngine) {
      return
    }

    if (playbackEngine === 'yt-dlp') {
      try {
        const sourceApplied = await this.extractYtDlpPlaybackSource(
          loadGeneration,
          videoId,
          playbackEngineSwitchGeneration
        )
        if (!sourceApplied && load.isCurrent()) this.showMissingFormatsErrorWithoutStreams()
      } finally {
        if (load.isCurrent()) {
          this.finishYtDlpStreams()
        }
      }
      return
    }

    const source = this.builtInPlaybackSource
    if (!isSourceUsable(source)) {
      await this.reloadView({ preserveTitle: true })
      return
    }

    applySource(this, { ...source, activePlaybackEngine: 'built-in', activePlaybackEngineVersion: null })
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
}
