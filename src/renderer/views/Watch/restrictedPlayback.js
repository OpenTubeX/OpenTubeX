import { appendProxyBlockHint } from '../../helpers/proxyBlockHint'
import { ytDlp } from '../../helpers/ytDlp'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../helpers/restricted-playback'
import { usesYtDlpCookiesFor } from '../../../ytDlpCookieUses'
import { isSignedInToYouTube, supportsYouTubeAccount } from '../../helpers/youtube-account-state'
import { showToastOnAllTabs } from '../../helpers/utils'
import { forgetPreviousIpAddress } from '../../helpers/ipBlockRecovery'

/** Videos that YouTube doesn't play right away, such as age-restricted ones or after an IP block, and what can still play them. */
export const restrictedPlaybackComputed = {
  videoIpBlockScriptPath: function () {
    return this.$store.getters.getVideoIpBlockScriptPath
  },
  hasConfiguredRestrictedPlaybackAuthentication: function () {
    return hasConfiguredRestrictedPlaybackAuthentication(this.$store.getters)
  },
  alwaysUseYtDlpPlaybackCookies: function () {
    return usesYtDlpCookiesFor(this.$store.getters.getYtDlpCookieUses, 'playback') &&
      this.hasConfiguredRestrictedPlaybackAuthentication
  },
  canTryRestrictedPlaybackWithCookies: function () {
    return this.restrictedPlaybackError !== null &&
      this.hasConfiguredRestrictedPlaybackAuthentication &&
      !this.ytDlpStreamsPending
  },
  canRetryWithYouTubeAccount: function () {
    return process.env.SUPPORTS_LOCAL_API &&
      this.backendPreference === 'local' &&
      this.errorMessage !== null &&
      (this.ipBlockDetectedInCurrentChain || this.restrictedPlaybackError === 'age') &&
      !this.localFilePlayback &&
      !this.ytDlpStreamsPending &&
      isSignedInToYouTube(this.$store.getters) &&
      // The setting or an earlier retry already tried it for this video
      this.youTubeAccountPlaybackVideoId !== this.videoId
  },
  /** The trailer plays in place of the paid video, which neither engine can play. A saved download is the video itself. */
  isPaidTrailer: function () {
    return this.paidTrailerMessage !== null && !this.localFilePlayback
  },
}

export const restrictedPlaybackMethods = {
  setRestrictedPlaybackError: function (type) {
    this.restrictedPlaybackError = type
    this.errorMessage = type === 'members'
      ? this.t('Video.MembersOnly')
      : this.t('Video.AgeRestricted')
    this.customErrorIcon = type === 'members' ? ['fas', 'money-check-dollar'] : null
    this.skipUnavailablePlaylistVideo = type === 'members' && !this.hasConfiguredRestrictedPlaybackAuthentication

    if (this.hasConfiguredRestrictedPlaybackAuthentication &&
      (this.isYtDlpPlaybackRequested() || this.$store.getters.getPlaybackEngineFallback)) {
      this.tryCachedRestrictedPlayback(type).catch(error => {
        console.warn('Could not restore cached authenticated playback', error)
      })
    }
  },

  /**
   * Sets an error that switching stream extraction methods cannot resolve.
   * @param {'private' | 'drm' | 'paid'} type
   * @param {string} [message] the explanation of a paid video
   */
  setNonRetryablePlaybackError: function (type, message) {
    this.nonRetryablePlaybackError = type
    this.errorMessage = type === 'private'
      ? this.t('Video.Private')
      : type === 'paid' ? message : this.t('Video.DRMProtected')
    this.skipUnavailablePlaylistVideo = type === 'private' || type === 'paid'
    // Panels carried over from the previous Short would stay open empty
    if (type === 'private') {
      this.closeShortsPhonePanel()
      if (this.showTranscript) this.closeTranscript()
      if (this.showSidebarSponsorBlock) {
        this.closeSidebarSponsorBlock()
        // The previous Short's player may already be gone and cannot report the close
        this.showSidebarSponsorBlock = false
      }
    }
  },

  /**
   * @param {string[]} availableCountries the country codes of the only countries that can play the video
   * @param {boolean} [paid] whether YouTube sells or rents the video, and only offers it there
   */
  getRegionRestrictedMessage: function (availableCountries, paid = false) {
    // Long lists, such as everywhere but a few countries, don't help
    if (availableCountries.length === 0 || availableCountries.length > 5) {
      return paid ? this.t('Video.PaidContentRegionRestricted') : this.t('Video.RegionRestricted')
    }

    const countryNames = new Intl.DisplayNames([this.currentLocale, 'en'], { type: 'region' })
    const countries = new Intl.ListFormat(this.currentLocale, { style: 'long', type: 'conjunction' })
      .format(availableCountries.map(country => countryNames.of(country)))
    return paid
      ? this.t('Video.PaidContentAvailableIn', { countries })
      : this.t('Video.RegionRestrictedAvailableIn', { countries })
  },

  /**
   * @param {'offered' | 'not-offered' | 'unknown'} paidContent
   * @param {string[]} availableCountries
   */
  getPaidContentMessage: function (paidContent, availableCountries) {
    // Without YouTube's English reason, whether it offers the video here is unknown,
    // but the countries it offers it in can still be named
    const countriesUnhelpful = availableCountries.length === 0 || availableCountries.length > 5
    return paidContent === 'offered' || (paidContent === 'unknown' && countriesUnhelpful)
      ? this.t('Video.PaidContent')
      : this.getRegionRestrictedMessage(availableCountries, true)
  },

  getRestrictedPlaybackErrorType: function (message) {
    if (typeof message !== 'string') {
      return null
    }

    const normalizedMessage = message.toLowerCase()
    if (
      normalizedMessage.includes('members-only') ||
      normalizedMessage.includes('members only') ||
      normalizedMessage.includes("available to this channel's members")
    ) {
      return 'members'
    }

    if (
      normalizedMessage.includes('age-restricted') ||
      normalizedMessage.includes('age restricted') ||
      normalizedMessage.includes('confirm your age')
    ) {
      return 'age'
    }

    return null
  },

  tryCachedRestrictedPlayback: async function (restrictedPlaybackError) {
    const loadGeneration = this.videoLoadGeneration
    const videoId = this.videoId
    const playbackEngineSwitchGeneration = this.playbackEngineSwitchGeneration
    const load = this.captureLoad({ loadGeneration, videoId, engine: playbackEngineSwitchGeneration })
    const previousFallbackTarget = this.playbackEngineFallbackTarget

    const sourceApplied = await this.extractYtDlpPlaybackSource(
      loadGeneration,
      videoId,
      playbackEngineSwitchGeneration,
      true,
      true
    )

    if (!load.isCurrent() || this.restrictedPlaybackError !== restrictedPlaybackError) {
      return
    }

    if (sourceApplied) {
      this.restrictedPlaybackError = null
      this.playbackEngineFallbackTarget = null
    } else {
      this.playbackEngineFallbackTarget = previousFallbackTarget
      this.skipUnavailablePlaylistVideo = restrictedPlaybackError === 'members'
    }
  },

  tryRestrictedPlaybackWithCookies: async function () {
    const restrictedPlaybackError = this.restrictedPlaybackError
    if (restrictedPlaybackError === null || !this.hasConfiguredRestrictedPlaybackAuthentication) {
      return
    }

    const loadGeneration = this.videoLoadGeneration
    const videoId = this.videoId
    const playbackEngineSwitchGeneration = ++this.playbackEngineSwitchGeneration
    const load = this.captureLoad({ loadGeneration, videoId, engine: playbackEngineSwitchGeneration })
    this.errorMessage = null
    this.customErrorIcon = null
    this.playbackEngineFallbackTarget = 'yt-dlp'
    this.ytDlpStreamsPending = true

    try {
      const sourceApplied = await this.extractYtDlpPlaybackSource(
        loadGeneration,
        videoId,
        playbackEngineSwitchGeneration,
        true
      )

      if (!load.isCurrent()) {
        return
      }

      if (sourceApplied) {
        this.restrictedPlaybackError = null
        this.playbackEngineFallbackTarget = null
        if (this.recommendedVideos.length === 0) {
          this.loadAuthenticatedYtDlpRecommendations(loadGeneration, videoId)
        }
      } else {
        this.setRestrictedPlaybackError(restrictedPlaybackError)
      }
    } catch (error) {
      if (load.isCurrent()) {
        console.error(`Authenticated yt-dlp playback failed for ${videoId}`, error)
        this.setRestrictedPlaybackError(restrictedPlaybackError)
        this.showTabToast({
          message: appendProxyBlockHint(
            this.t('Video.Restricted Playback Authentication Failed Template', { error: error.message }),
            error.message,
            this.$store.getters.getUseProxy,
            this.t
          ),
          time: 7000,
          icon: ['fas', 'circle-exclamation']
        })
      }
    } finally {
      if (load.isCurrent()) {
        this.finishYtDlpStreams()
      }
    }
  },

  loadAuthenticatedYtDlpRecommendations: async function (loadGeneration, videoId) {
    try {
      const result = await ytDlp.ytDlpGetRecommendations(videoId)
      if (!this.isCurrentVideoLoad(loadGeneration, videoId)) { return }

      if (result === null || 'error' in result) {
        if (result?.error) {
          console.warn('yt-dlp could not provide authenticated recommendations', result.error)
        }
        return
      }

      if (this.recommendedVideos.length === 0) {
        this.recommendedVideos = result.sort(this.sortWatchedVideosLast)
      }
    } catch (error) {
      console.warn('Could not load authenticated yt-dlp recommendations', error)
    }
  },

  /** Points out the YouTube account, which can play the videos YouTube blocks. Signed in, the error offers to retry with it. */
  getIpBlockMessage() {
    const message = this.t('Video.IP block')
    return supportsYouTubeAccount && !isSignedInToYouTube(this.$store.getters)
      ? `${message} ${this.t('Video.IP block account hint')}`
      : message
  },

  async runIpBlockRecoveryScriptAndReload() {
    if (
      !this.ipBlockDetectedInCurrentChain ||
      !this.playbackRecovery.ipBlockRecovery.available ||
      !process.env.IS_ELECTRON
    ) {
      return false
    }

    const scriptPath = this.videoIpBlockScriptPath.trim()
    if (
      scriptPath.length === 0 ||
      typeof window.ftElectron?.startIpBlockRecoveryScript !== 'function' ||
      typeof window.ftElectron?.executeIpBlockRecoveryScript !== 'function'
    ) {
      return false
    }

    const loadGeneration = this.videoLoadGeneration
    const videoId = this.videoId
    this.playbackRecovery.ipBlockRecovery.tryConsume()
    const longToastDurationMs = 10000
    const startedRecovery = await window.ftElectron.startIpBlockRecoveryScript(scriptPath)
    if (startedRecovery) {
      // IP block recovery affects the whole app (network level), so surface it
      // globally once, from the tab that atomically started the shared run.
      showToastOnAllTabs(this.t('Settings.Proxy Settings.Running IP block recovery script'), longToastDurationMs, ['fas', 'shield-halved'])
    }

    let failureExitCode = null
    try {
      const result = await window.ftElectron.executeIpBlockRecoveryScript(scriptPath)
      if (result?.exitCode !== 0) {
        failureExitCode = result?.exitCode == null ? 'unknown' : `${result.exitCode}`
      }
    } catch (error) {
      console.error('IP block recovery script failed:', error)
      failureExitCode = 'unknown'
    }
    if (startedRecovery && failureExitCode !== null) {
      showToastOnAllTabs(this.t('Settings.Proxy Settings.IP block recovery script failed', { exitCode: failureExitCode }), longToastDurationMs, ['fas', 'circle-exclamation'])
    }

    // The main process tells every window to do this too, but that message
    // can arrive after the result, and the reload must not use the old state.
    forgetPreviousIpAddress()
    this.shortsPlaybackCache.clearEntries()

    const willReload = this.isCurrentVideoLoad(loadGeneration, videoId)
    const reportsSuccess = startedRecovery && failureExitCode === null
    // A visible reload toast also reports the finished run in this window,
    // so the other windows get the plain notice instead of a second toast here.
    const combineWithReload = reportsSuccess && willReload && this.isCurrentlyPresented()
    if (reportsSuccess) {
      const finishedMessage = this.t('Settings.Proxy Settings.IP block recovery script finished')
      if (combineWithReload) {
        window.ftElectron.showToastOnOtherWindows(finishedMessage, longToastDurationMs, ['fas', 'check'])
      } else {
        showToastOnAllTabs(finishedMessage, longToastDurationMs, ['fas', 'check'])
      }
    }

    if (!willReload) return false

    // The reload only affects this tab's video, so keep it scoped.
    this.showTabToast({
      message: combineWithReload
        ? this.t('Settings.Proxy Settings.IP block recovery script finished, reloading video')
        : this.t('Settings.Proxy Settings.Reloading video after IP block recovery'),
      time: longToastDurationMs,
      icon: ['fas', 'arrows-rotate'],
    })
    await this.reloadView()
    return true
  },
}
