import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { selectCastSource } from '../../helpers/player/castSource'
import { getYtDlpPlaybackSource } from '../../helpers/player/ytDlpPlayback'
import { MANIFEST_TYPE_SABR } from '../../helpers/player/SabrManifestParser'

/** Casting the video to Chromecast, DLNA and FCast devices. */
export const castingComputed = {
  castingActive() {
    return this.chromecastActive || this.dlnaCastActive
  },
  castButtonAvailable() {
    return this.playerReady && (this.isElectron || this.isCapacitor) &&
      (this.castProtocols.includes('dlna') || (this.supportsChromecast && (this.castProtocols.includes('googleCast') || this.castProtocols.includes('fcast')))) &&
      !this.customShortsPlayerActive && !this.localFilePlayback && !this.isUpcoming && !this.errorMessage
  },
  castProtocols: function () {
    return this.$store.getters.getCastProtocols
  },
}

export const castingMethods = {
  handleChromecastState(state) {
    this.chromecastStatus = state
    this.handleTimeUpdate(state.currentTime, true)
  },

  handleChromecastChange(active) {
    this.chromecastActive = active
    if (!active) this.chromecastStatus = null
    // Casting is watching, even before the receiver reports playback
    if (active) this.engageHistory()
  },

  handleDlnaChange(active) {
    this.dlnaCastActive = active
    if (active) this.engageHistory()
  },

  async getChromecastSource() {
    const source = selectCastSource(this.legacyFormats, this.manifestSrc, this.manifestMimeType)
    if (!supportsYtDlp || this.manifestMimeType !== MANIFEST_TYPE_SABR) return source
    try {
      const extracted = await getYtDlpPlaybackSource(this.videoId, this.ytDlpPlaybackCacheKey,
        this.alwaysUseYtDlpPlaybackCookies, false, false, false, false, !this.isIncognitoTab)
      return (extracted && selectCastSource(extracted.legacyFormats, extracted.manifestSrc, extracted.manifestMimeType)) ?? source
    } catch (error) {
      if (source) return source
      throw error
    }
  },
}
