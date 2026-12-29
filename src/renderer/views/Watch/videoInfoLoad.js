import { usesInvidiousApi } from '../../../apiBackends'
import { getPlayabilitySubreason } from '../../helpers/api/local'
import { downloadRecordsLoaded } from '../../helpers/downloadRecords'
import { showApiErrorToast, showInvidiousFallbackToast } from '../../helpers/utils'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'

/** @typedef {'local' | 'invidious' | 'yattee'} VideoInfoBackend */

/**
 * What the video loaders of the backends (`getVideoInformationLocal` and
 * `getVideoInformationInvidious`, which come from FreeTube) share after they
 * have read the backend's response. Spread into the Watch page's methods.
 */
export const videoInfoLoadMethods = {
  getMissingFormatsMessage: function () {
    return this.t('This video is unavailable because of missing formats. This can happen due to country unavailability.')
  },

  /** Shows the missing formats error, unless there are streams to play. */
  showMissingFormatsErrorWithoutStreams: function () {
    if (this.manifestSrc === null && this.legacyFormats.length === 0) {
      this.errorMessage = this.getMissingFormatsMessage()
    }
  },

  /**
   * Whether yt-dlp already plays the video, such as after switching to it
   * while the backend's metadata request was pending, so that a failed
   * request must not show its error over the playback.
   */
  isYtDlpPlaying: function () {
    return this.activePlaybackEngine === 'yt-dlp' &&
      (this.manifestSrc !== null || this.legacyFormats.length > 0)
  },

  /**
   * The player cannot project the mesh of a VR video (`vrProjection`), so
   * this looks for the backend's HLS rendition of it, which is
   * equirectangular or, for VR180 videos, a flat view. Without one, yt-dlp
   * plays the video when the automatic fallback is enabled.
   * @param {{
   *   loadGeneration: number,
   *   videoId: string,
   *   findHlsRendition?: (stillWanted: () => boolean) => Promise<{ url: string | null, projection: string } | null>,
   * }} options `findHlsRendition` probes the backend's rendition, and
   *   `stillWanted` tells it whether the playback engine still needs one.
   * @returns {Promise<string | null | undefined>} the rendition's manifest URL
   *   to play, or undefined when another load replaced this one
   */
  resolveVrProjection: async function ({ loadGeneration, videoId, findHlsRendition }) {
    let hlsManifestUrl = null
    if (this.vrProjection === 'MESH' && findHlsRendition && !this.isYtDlpPlaybackRequested()) {
      const engineSwitch = this.captureLoad({ loadGeneration, videoId, engine: true })
      const stillWanted = () => engineSwitch.isCurrent() && !this.isYtDlpPlaybackRequested()
      const rendition = await findHlsRendition(stillWanted)
      if (!this.isCurrentVideoLoad(loadGeneration, videoId)) return undefined
      if (rendition !== null && stillWanted()) {
        hlsManifestUrl = rendition.url
        this.vrProjection = rendition.projection
      }
    }

    if (this.vrProjection === 'MESH' && supportsYtDlp && this.videoPlaybackEngine === 'built-in' &&
      this.$store.getters.getPlaybackEngineFallback) {
      this.playbackEngineFallbackTarget = 'yt-dlp'
    }
    return hlsManifestUrl
  },

  /**
   * Ends a video load that got the backend's metadata: hands playback over to
   * a download or yt-dlp, keeps a Short's metadata for swiping back to it,
   * and shows the page.
   * @param {{
   *   loadGeneration: number,
   *   videoId: string,
   *   metadataOnly: boolean,
   *   backend: VideoInfoBackend,
   *   shortsExtractionKey: string | null,
   *   payload: object | null,
   *   duration: number,
   *   adaptiveFormats: object[] | undefined,
   * }} options `shortsExtractionKey` is the Shorts cache key the load
   *   started with, and `payload` what the Shorts cache keeps, or null when
   *   the response must not be reused.
   */
  finishVideoInfoLoad: function ({ loadGeneration, videoId, metadataOnly, backend, shortsExtractionKey, payload, duration, adaptiveFormats }) {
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

    this.updateShortsPlayerState(duration, adaptiveFormats)
    if (!metadataOnly && this.customShortsPlayerActive && payload !== null) {
      const currentKey = this.getShortsExtractionKey(videoId, backend)
      if (shortsExtractionKey === currentKey) {
        this.shortsPlaybackCache.set(currentKey, payload)
      }
    }
    this.updateShortThumbnail()
    this.finishMetadataLoad()
    this.updateTitle()
  },

  /**
   * Handles a video load that failed: falls back to the other backend when
   * allowed, otherwise tries the IP block recovery script and a download, and
   * then shows the error.
   * @param {any} err
   * @param {{
   *   loadGeneration: number,
   *   videoId: string,
   *   metadataOnly: boolean,
   *   backend: VideoInfoBackend,
   * }} options
   */
  handleVideoInfoError: async function (err, { loadGeneration, videoId, metadataOnly, backend }) {
    if (!metadataOnly) {
      await downloadRecordsLoaded(this.$store, this.tabRoute, () => this.isCurrentVideoLoad(loadGeneration, videoId))
      if (!this.isCurrentVideoLoad(loadGeneration, videoId)) return
    }
    metadataOnly ||= this.settleDownloadedPlaybackFallback()

    let error = err
    if (err.isIpBlock) {
      this.ipBlockDetectedInCurrentChain = true
      error = new Error(this.getIpBlockMessage(), { cause: err })
    }

    // The local API always falls back to Invidious
    const isLocal = backend === 'local'
    const canFallback = isLocal
      ? this.backendPreference === 'local' && this.backendFallback &&
        !error.toString().includes('private') && !error.toString().includes('unavailable')
      : process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(this.backendPreference) && this.backendFallback
    if (canFallback && !isLocal) showInvidiousFallbackToast(this.backendPreference)
    const loadFallback = isLocal
      ? (...args) => this.getVideoInformationInvidious(loadGeneration, ...args)
      : (...args) => this.getVideoInformationLocal(loadGeneration, ...args)
    if (metadataOnly) {
      if (canFallback) return loadFallback(true)
      console.error('Could not restore downloaded video metadata', error)
      return
    }

    console.error(error)
    if (canFallback) {
      const errorMessage = isLocal
        ? this.t('Local API Error (Click to copy)')
        : backend === 'yattee' ? this.t('Yattee Server.API Error (Click to copy)') : this.t('Invidious API Error (Click to copy)')
      showApiErrorToast(errorMessage, error, this.showTabToast)
      if (isLocal) this.showTabToast({ message: this.t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      loadFallback()
      return
    }

    if (!isLocal) {
      const message = error.message || error.toString()
      const restrictedPlaybackError = this.getRestrictedPlaybackErrorType(message)
      const isPrivate = restrictedPlaybackError === null && /\bprivate video\b|\bvideo is private\b/i.test(message)
      if (restrictedPlaybackError !== null || isPrivate) {
        if (isPrivate && this.finishDownloadedPlaybackWithoutMetadata()) return
        this.isLoading = false
        if (this.isYtDlpPlaying()) return
        this.thumbnail ||= this.getUnavailableVideoThumbnail()
        if (isPrivate) {
          this.setNonRetryablePlaybackError('private')
        } else {
          this.setRestrictedPlaybackError(restrictedPlaybackError)
        }
        return
      }
    }

    const didReload = await this.runIpBlockRecoveryScriptAndReload()
    if (!this.isCurrentVideoLoad(loadGeneration, videoId) || didReload) return

    if (this.finishDownloadedPlaybackWithoutMetadata()) return

    // Switching to yt-dlp during the recovery above can already play the video
    const ytDlpPlaying = this.isYtDlpPlaying()
    // youtubei.js rejects an ERROR status, such as for a removed video,
    // without YouTube's reason. YouTube has no comments for these either.
    const refusal = error.info?.status === 'ERROR' ? error.info : null
    if (refusal && !ytDlpPlaying) this.playabilityStatus = refusal.status

    this.isLoading = false
    this.updateTitle()

    if (!ytDlpPlaying) {
      this.thumbnail ||= this.getUnavailableVideoThumbnail()
      const subreason = refusal?.reason ? getPlayabilitySubreason(refusal) : undefined
      this.errorMessage = refusal?.reason
        ? `[${refusal.status}] ${refusal.reason}${subreason ? `: ${subreason}` : ''}`
        : error.message || error.toString()
    }
  },
}
