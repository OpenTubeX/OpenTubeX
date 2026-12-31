import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { applySource, isSourceUsable } from '../../helpers/player/playbackSource'
import { mapLocalLegacyFormat } from '../../helpers/api/local'
import { getAudioFormatLoudness } from '../../helpers/player/loudnessNormalization'
import { getWebOnlyAudioTracks } from '../../helpers/player/sabrAudioTracks'
import { MANIFEST_TYPE_DASH, MANIFEST_TYPE_HLS } from '../../helpers/player/utils'
import { ORIGINAL_AUDIO } from '../../helpers/player/defaultAudioTrack'
import { showToast } from '../../helpers/utils'
import { MANIFEST_TYPE_SABR } from '../../helpers/player/SabrManifestParser'

const STABLE_VOLUME_RETRY_DELAY_MS = 10 * 60_000
let stableVolumePausedUntil = 0

/**
 * YouTube rejects the WEB streams of some sessions after a while, which interrupts the
 * video, so the next videos don't change to them unless the user picks their tracks.
 */
export function pausePreferredStableVolume() {
  stableVolumePausedUntil = Date.now() + STABLE_VOLUME_RETRY_DELAY_MS
}

const isStableVolumePaused = () => Date.now() < stableVolumePausedUntil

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
  /** The audio tracks to offer besides those of the playing visionOS streams */
  webAudioTracks: function () {
    return this.webAudio !== null && this.activePlaybackEngine === 'built-in' && !this.localFilePlayback &&
      this.manifestMimeType === MANIFEST_TYPE_DASH && this.activeFormat !== 'legacy'
      ? this.webAudio.tracks
      : []
  },
  /** The Stable Volume version of the playing track, unless the streams have it or the user picked a track */
  webStableVolumeTrack: function () {
    if (!this.audioTrackReported || this.pickedAudioTracks.has(this.videoId)) return null

    const language = this.currentAudioTrack
    return this.webAudioTracks.find(track => track.isStableVolume &&
      (language === null || language === ORIGINAL_AUDIO ? track.isOriginal : track.language === language)) ?? null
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

    this.playbackEngineSwitchGeneration++
    const load = this.captureLoad({ engine: true })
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

    if (!await this.holdPlayerForNewStreams(load) || this.playbackEngineFallbackTarget !== playbackEngine) {
      return
    }

    if (playbackEngine === 'yt-dlp') {
      try {
        const sourceApplied = await this.extractYtDlpPlaybackSource(load)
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

  /**
   * Shows the placeholder in the player's place until the new streams are known.
   * `ytDlpStreamsPending` removes the player from the DOM. Destroying Shaka first
   * keeps its live manifest refreshes and segment retries from surviving the
   * engine switch as an orphaned player.
   * @param {import('./Watch').VideoLoad} load
   * @returns {Promise<boolean>} whether the load is still the current one
   */
  holdPlayerForNewStreams: async function (load) {
    if (this.$refs.player) await this.destroyPlayer()
    if (!load.isCurrent()) return false

    this.ytDlpStreamsPending = true
    await this.$nextTick()
    return load.isCurrent()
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
   * Whether the video loads the WEB client's streams, for a picked audio track or the preferred
   * Stable Volume that visionOS lacks.
   * Picking another track lets the next load return to visionOS.
   * @param {string} videoId
   */
  needsWebStreams: function (videoId) {
    const labels = this.webStreamsAudioLabels.get(videoId)
    if (!labels) return false
    return this.automaticAudioTracks.has(videoId) ? !isStableVolumePaused() : labels.has(this.pickedAudioTracks.get(videoId)?.label)
  },

  /** Changes to the Stable Volume track that the playing streams lack, when the user prefers it. */
  playPreferredStableVolume: function () {
    const track = this.webStableVolumeTrack
    if (track === null || !this.$store.getters.getPreferStableVolume || isStableVolumePaused()) return
    // The user picked a track that still loads
    if (this.pendingWebAudioTrack !== null && !this.automaticAudioTracks.has(this.videoId)) return
    this.playWebAudioTrack({ label: track.label, language: this.currentAudioTrack }, false)
  },

  /**
   * Lets the videos that changed to Stable Volume by themselves load as usual again once the
   * setting is off. What plays goes on.
   * @param {boolean} preferred
   */
  forgetPreferredStableVolume: function (preferred) {
    if (preferred) return
    if (this.automaticAudioTracks.has(this.videoId)) this.pendingWebAudioTrack = null
    this.automaticAudioTracks.clear()
  },

  /**
   * Replaces the visionOS streams with the WEB client's, which have the picked
   * audio track. The current streams keep playing until those have loaded.
   * @param {import('../../helpers/player/defaultAudioTrack').PickedAudioTrack} track
   * @param {boolean} [pickedByUser] whether to tell the user when the track can't play
   */
  playWebAudioTrack: async function (track, pickedByUser = true) {
    this.pendingWebAudioTrack = track
    // Vue wraps the track, so compare with what the page keeps
    const pending = this.pendingWebAudioTrack
    const { webAudio, videoId } = this
    if (pickedByUser) this.automaticAudioTracks.delete(videoId)
    else this.automaticAudioTracks.add(videoId)
    const load = this.captureLoad({ engine: true, format: true })
    const isPending = () => load.isCurrent() && this.pendingWebAudioTrack === pending && this.webAudioTracks.length > 0 &&
      // The player can change to a dub right after it loaded
      (pickedByUser || (!isStableVolumePaused() && this.webStableVolumeTrack?.label === track.label))
    try {
      const { info, poToken, mintPoToken, clientInfo } = await webAudio.load()
      if (!isPending()) return

      const { storyboards, streaming_data: { expires, adaptive_formats: formats }, player_config: playerConfig } = info
      // They can come from a newer response than the one that offered the track
      if (!getWebOnlyAudioTracks(formats, []).some(({ label }) => label === track.label)) {
        throw new Error(`YouTube no longer offers ${track.label}`)
      }

      const manifestSrc = this.createLocalSabrManifest(info, { poToken, mintPoToken }, clientInfo,
        storyboards?.type === 'PlayerStoryboardSpec' ? this.chooseLocalStoryboard(storyboards) : undefined)

      // Without a pick, the player chooses Stable Volume itself
      if (pickedByUser) this.pickedAudioTracks.set(videoId, track)
      // Reloads, and returning to this Short, start with these streams
      this.webStreamsAudioLabels.set(videoId, new Set(webAudio.tracks.map(({ label }) => label)))
      this.shortsPlaybackCache.delete(this.getShortsExtractionKey(videoId, 'local'))
      this.audioFormatLoudnessDb = getAudioFormatLoudness(formats, playerConfig.audio_config.enable_per_format_loudness)
      applySource(this, { manifestSrc, manifestMimeType: MANIFEST_TYPE_SABR, streamingDataExpiryDate: expires })
      this.$refs.player?.prepareRecoverySourceSwitch()
      this.playbackSourceKey++
    } catch (error) {
      console.error('Could not load the WEB streams of %s for another audio track', videoId, error)
      if (isPending() && pickedByUser) {
        showToast({
          message: this.t('Change Format.Audio formats are not available for this video'),
          icon: ['fas', 'circle-exclamation'],
        })
      }
    } finally {
      if (this.pendingWebAudioTrack === pending) this.pendingWebAudioTrack = null
    }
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
      console.error('Could not load the legacy formats of %s', videoId, error)
      return false
    }
  },
}
