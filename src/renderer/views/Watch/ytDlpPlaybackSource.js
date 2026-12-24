import { appendProxyBlockHint } from '../../helpers/proxyBlockHint'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { applySource, snapshotSource } from '../../helpers/player/playbackSource'
import { sortCaptions, MANIFEST_TYPE_HLS } from '../../helpers/player/utils'
import { buildCaptionList } from '../../helpers/player/captionTracks'
import { getYtDlpPlaybackSource } from '../../helpers/player/ytDlpPlayback'
import {
  buildYtDlpPlaybackCacheKey,
  preloadYtDlpPlaybackSources,
  selectYtDlpPreloadVideoIds,
} from '../../helpers/player/ytDlpPlaybackPreload'
import { selectUpcomingRssEpisodes } from '../../helpers/player/upcomingMediaPreload'
import { arePreloadsPausedByNetwork } from '../../helpers/player/networkQualityLimit'

/** Extracts, preloads and applies the streams that yt-dlp finds. */
export const ytDlpPlaybackSourceComputed = {
  ytDlpPlaybackCacheKey: function () {
    return buildYtDlpPlaybackCacheKey(this.$store.getters)
  },
  preloadsPausedByNetwork: function () {
    return arePreloadsPausedByNetwork(this.$store.getters)
  },
  upcomingYtDlpPreloadVideoIds: function () {
    if (
      !supportsYtDlp ||
      this.videoPlaybackEngine !== 'yt-dlp' ||
      this.customShortsPlayerActive ||
      arePreloadsPausedByNetwork(this.$store.getters)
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
  /** RSS episodes that the queue or the playlist play after this video, which open on the media page */
  upcomingRssPreloadUrls: function () {
    // They wait until this video's streams loaded, like on the media page
    if (this.playerStreamsPending) return []
    return selectUpcomingRssEpisodes({
      currentUrl: null,
      playlistVideos: this.watchingPlaylist ? this.upcomingPlaylistVideos : null,
    })
  },
}

export const ytDlpPlaybackSourceMethods = {
  handleUpcomingPlaylistVideosChange(videos) {
    this.upcomingPlaylistVideos = Array.isArray(videos) ? videos : []
    if (this.waitingForPlaylistContinuation && (this.upcomingPlaylistVideos.length > 0 ||
      this.$refs.watchVideoPlaylist?.isFetchingPlaylistContinuation === false)) {
      this.waitingForPlaylistContinuation = false
      this.handleVideoEnded()
    }
  },

  preloadUpcomingYtDlpPlaybackSources(videoIds) {
    if (videoIds.length === 0 || arePreloadsPausedByNetwork(this.$store.getters)) return

    preloadYtDlpPlaybackSources(videoIds, {
      concurrency: this.$store.getters.getYtDlpPreloadConcurrency,
      // Videos still waiting when the network becomes metered preload again once it isn't. The pause
      // is checked again after the cache was read, before yt-dlp runs. Extractions that already run finish.
      loadSource: async videoId => {
        const load = cachedOnly => getYtDlpPlaybackSource(videoId, this.ytDlpPlaybackCacheKey,
          this.alwaysUseYtDlpPlaybackCookies, cachedOnly, true, false, false, !this.isIncognitoTab)
        if (arePreloadsPausedByNetwork(this.$store.getters)) return null
        // Like loading it, a cached source without subtitles is extracted again
        const cached = await load(true)
        if (cached?.subtitlesIncluded) return cached
        return arePreloadsPausedByNetwork(this.$store.getters) ? null : await load(false)
      }
    }).catch(error => {
      console.warn('Could not preload upcoming yt-dlp playback sources', error)
    })
  },

  isYtDlpPlaybackRequested: function () {
    return supportsYtDlp &&
      this.playbackEngineFallbackTarget !== 'built-in' &&
      (
        this.videoPlaybackEngine === 'yt-dlp' ||
        this.playbackEngineFallbackTarget === 'yt-dlp'
      )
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
    const load = this.captureLoad({ loadGeneration, videoId, engine: playbackEngineSwitchGeneration })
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
      this.errorMessage = this.getMissingFormatsMessage()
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

      if (!load.isCurrent()) {
        return
      }

      if (!sourceApplied && this.playbackEngineFallbackTarget === 'yt-dlp' && this.ipBlockDetectedInCurrentChain) {
        this.playbackEngineFallbackTarget = null
        const didReload = await this.runIpBlockRecoveryScriptAndReload()
        if (!this.isCurrentVideoLoad(loadGeneration, videoId) || didReload) {
          return
        }
        this.errorMessage = this.getIpBlockMessage()
        return
      }

      if (!sourceApplied) this.showMissingFormatsErrorWithoutStreams()
    } catch (error) {
      // The callers don't await this, so nothing else can handle it.
      console.error('Applying the yt-dlp playback source failed', error)
      if (load.isCurrent()) this.showMissingFormatsErrorWithoutStreams()
    } finally {
      // A stale load has already had its state reset (and may have started its own
      // extraction), so it must not clear the flag of the load that replaced it.
      if (load.isCurrent()) {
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
    const load = this.captureLoad({ loadGeneration, videoId, engine: playbackEngineSwitchGeneration })
    let source
    const backendSources = [this, this.activePlaybackEngine === 'yt-dlp' ? this.builtInPlaybackSource : null]
    const preferVrHls = backendSources.some(source => source?.vrProjection === 'MESH' ||
      (source?.vrProjection === 'EQUIRECTANGULAR' && source.manifestMimeType === MANIFEST_TYPE_HLS))
    const vr180 = backendSources.some(source => source?.vrProjection === 'VR180')
    try {
      source = await getYtDlpPlaybackSource(videoId, this.ytDlpPlaybackCacheKey, useAuthentication, cachedOnly, this.captions.length === 0, preferVrHls, vr180, !this.isIncognitoTab)
    } catch (error) {
      if (!load.isCurrent()) { return null }

      console.error(`yt-dlp could not provide streams for ${videoId}`, error)
      const message = appendProxyBlockHint(
        useAuthentication
          ? this.t('Video.Restricted Playback Authentication Failed Template', { error: error.message })
          : this.$store.getters.getPlaybackEngineFallback
            ? this.t('Change Format.yt-dlp Fallback Template', { error: error.message })
            : this.t('Change Format.yt-dlp Error Template', { error: error.message }),
        error.message,
        this.$store.getters.getUseProxy,
        this.t
      )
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

    if (source === null || !load.isCurrent()) { return null }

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
      this.builtInPlaybackSource = snapshotSource(this)
    }

    if (source.rateLimitFallback && this.playbackRecovery.rateLimitNotice.tryConsume()) {
      this.showTabToast({
        message: this.t('Video.yt-dlp Rate Limit Fallback'),
        time: 7000,
        icon: ['fas', 'circle-info'],
      })
    }

    // yt-dlp only provides VR180 videos' flat view. A mesh video's HLS source
    // without a projection is that flat view too.
    const flatView = vr180 || (preferVrHls && source.manifestMimeType === MANIFEST_TYPE_HLS && !source.vrProjection)
    applySource(this, {
      manifestSrc: source.manifestSrc,
      manifestMimeType: source.manifestMimeType,
      legacyFormats: source.legacyFormats,
      vrProjection: source.vrProjection ?? (flatView ? null : this.vrProjection),
      // HLS manifests refresh themselves, so they don't expire the way the stream URLs do.
      // Keeping the backend's date stops playback errors from being blamed on an
      // expired session, which is what a missing date would compare as.
      ...(source.expiryDate !== null && { streamingDataExpiryDate: source.expiryDate }),
      // SABR specific state, which no longer applies now that the streams come from yt-dlp
      sabrData: null,
      activePlaybackEngine: 'yt-dlp',
      activePlaybackEngineVersion: source.version,
    })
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
      this.captions = sortCaptions(buildCaptionList({
        tracks: source.captions.map(caption => ({
          ...caption,
          label: caption.isAutoGenerated
            ? this.t('Video.Player.Auto-generated Caption Template', { language: caption.label })
            : caption.label
        })),
        translations: this.captionTranslations,
        rememberedLocale: this.$store.getters.getAutoTranslatedCaptionLocale,
        preferredLocale: this.preferredCaptionLocale
      }), this.preferredCaptionLocale)
    }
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
}
