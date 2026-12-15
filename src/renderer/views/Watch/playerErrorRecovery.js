import shaka from 'shaka-player'
import { isRecoverableNetworkError, waitUntilReachable } from '../../helpers/networkRecovery'
import { getGoogleVideoProbeUrl } from '../../helpers/player/googleVideoFallback'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { applySource, isSourceUsable } from '../../helpers/player/playbackSource'
import { clearMediaPrefixCache } from '../../helpers/player/mediaPrefixCache'
import { isVisionOsStreamUrl, recordVisionOsStreamsRefusal } from '../../helpers/api/visionos-streams'
import { MANIFEST_TYPE_DASH } from '../../helpers/player/utils'
import { MANIFEST_TYPE_SABR } from '../../helpers/player/SabrManifestParser'
import { checkYtDlpPlaybackUrl, invalidateYtDlpPlaybackSource } from '../../helpers/player/ytDlpPlayback'
import { MAX_RELOADS_PER_VIDEO, MAX_SABR_RELOADS } from './playbackRecovery'

const ANDROID_HTTP_ERROR_RETRY_DELAY_MS = 750

/**
 * @typedef {import('shaka-player/dist/shaka-player.ui').default.util.Error} PlayerError
 * @typedef {{ Code: typeof shaka.util.Error.Code, errorLabel: string }} PlayerErrorContext
 * @typedef {{
 *   applies: (view: any, error: PlayerError, context: PlayerErrorContext) => boolean,
 *   recover: (view: any, error: PlayerError, context: PlayerErrorContext) => boolean | Promise<boolean>,
 * }} PlayerErrorStrategy
 */

/**
 * @param {any} view
 * @param {PlayerError} error
 * @returns {Promise<true>}
 */
async function recoverForbiddenStream(view, error) {
  view.handleWatchProgressAutoSaveWhenProgressEnabled()

  // Streaming URLs are bound to the IP they were issued to, so they also
  // start returning 403 when our own IP changes (reconnect, prefix rotation,
  // VPN switch). An expired watch session likewise needs a fresh fetch.
  // Reload once before escalating — to the IP block recovery script, or to
  // the session-expired error — so the genuine failure paths are unchanged
  // apart from the extra reload before them.
  const sessionExpired = new Date() > view.streamingDataExpiryDate
  const specificError = sessionExpired
    ? '[BAD_HTTP_STATUS: 403] YouTube watch session expired. Please reopen this video.'
    : view.isMusicVideo
      ? '[BAD_HTTP_STATUS: 403] Potential causes: IP block, streaming URL deciphering failed or music video geo-block'
      : '[BAD_HTTP_STATUS: 403] Potential causes: IP block or streaming URL deciphering failed'

  if (view.activePlaybackEngine !== 'yt-dlp' && isVisionOsStreamUrl(error.data[0])) {
    // Audio and video segments can both fail before the new streams load
    if (view.visionOsStreamsRefreshPending) return true
    // The page's expiry can be an older one, which the WEB legacy formats keep
    const streamsExpired = new Date() > view.extractExpiryDateFromStreamingUrl(error.data[0])
    if (streamsExpired && await view.refreshVisionOsPlaybackStreams('[BAD_HTTP_STATUS: 403] YouTube watch session expired')) return true

    // googlevideo can refuse a stream once, such as around a network or VPN
    // change, and still serve fresh visionOS streams, so those get a try first.
    if (!streamsExpired && view.playbackRecovery.visionOsRefusalRefresh.tryConsume()) {
      if (await view.refreshVisionOsPlaybackStreams(specificError)) return true
    }

    // YouTube can stop serving these streams without a token, as it did
    // for other clients, so the reload below uses the WEB streams.
    // Expired streams say nothing about that, so they reload from visionOS.
    if (!streamsExpired) {
      if (recordVisionOsStreamsRefusal(view.videoId, 'googlevideo refused fresh visionOS streams with HTTP 403')) {
        clearMediaPrefixCache()
        // Cached Shorts would reload with the same streams
        view.shortsPlaybackCache.clearEntries()
      } else {
        view.shortsPlaybackCache.delete(view.getShortsExtractionKey(view.videoId, 'local'))
      }
    }
  }

  if (await view.reloadAfterStreamErrorOnce(specificError)) {
    return true
  }

  if (await view.tryPlaybackEngineFallback(error)) {
    return true
  }

  if (sessionExpired) {
    view.errorMessage = specificError
    view.customErrorIcon = ['fas', 'clock']
    return true
  }

  view.errorMessage = specificError
  view.ipBlockDetectedInCurrentChain = true
  await view.runIpBlockRecoveryScriptAndReload()
  return true
}

/**
 * @param {any} view
 * @param {PlayerError} error
 * @param {PlayerErrorContext} context
 * @returns {Promise<true>}
 */
async function fallBackToOtherFormat(view, error, { errorLabel }) {
  const stopPlaybackRecovery = async () => {
    if (await view.tryPlaybackEngineFallback(error)) {
      return
    }

    view.handleWatchProgressAutoSaveWhenProgressEnabled()
    view.errorMessage = `${errorLabel} Unable to recover the video stream. Please reload this video.`
  }

  if (
    view.activeFormat === 'dash' &&
    view.manifestMimeType === MANIFEST_TYPE_SABR &&
    !view.isLive &&
    !view.isPostLiveDvr &&
    view.legacyFormats.length === 0
  ) {
    // Audio is an explicit playback mode, not a degraded video fallback.
    // Keep the bounded refresh behavior above, then stop with the actual
    // error instead of briefly replacing the video player with audio.
    await stopPlaybackRecovery()
    return true
  }

  if (view.isLive || view.isPostLiveDvr) {
    if (view.activeFormat === 'dash') {
      await stopPlaybackRecovery()
    } else {
      view.fallBackToDashFormat(errorLabel)
    }
    return true
  }

  // Audio remains available when explicitly selected, but a broken video
  // stream must never silently turn into audio-only playback.
  switch (view.activeFormat) {
    case 'dash': {
      const load = view.captureLoad({ player: true, source: true, format: true })
      const legacyFormatsReady = await view.prepareLegacyFormats()
      // A source or format picked meanwhile, such as yt-dlp, a downloaded file or DASH again, replaces the failed one
      if (!load.isCurrent() || view.activeFormat !== 'dash') return true

      if (legacyFormatsReady) {
        console.error('Unable to play DASH formats. Reverting to legacy formats...')
        view.fallBackToLegacyFormat(errorLabel)
      } else {
        await stopPlaybackRecovery()
      }
      break
    }
    case 'legacy':
      await stopPlaybackRecovery()
      break
    case 'audio':
      view.fallBackToDashFormat(errorLabel)
      break
  }
  return true
}

/**
 * The ways to recover from a player error, in the order they are tried. The
 * first one that applies to the error and handles it ends the recovery; the
 * last one always does. Checking whether one applies needs no await, so
 * the ones after it see the same state.
 * @type {PlayerErrorStrategy[]}
 */
const PLAYER_ERROR_STRATEGIES = [
  {
    // WebKit and native transports use different error messages. Keep
    // the current stream: Shaka retries it on the window online event.
    applies: (view, error, { Code }) => error.code === Code.HTTP_ERROR && !navigator.onLine,
    recover: () => true,
  },
  {
    // YouTube can be unreachable while other hosts and the internet
    // check answer, so the app doesn't count as offline.
    applies: (view, error, { Code }) => error.code === Code.HTTP_ERROR &&
      view.activePlaybackEngine !== 'yt-dlp' &&
      isRecoverableNetworkError(error.data?.[1]),
    recover: (view, error) => view.retryStreamWhenReachable(error),
  },
  {
    // A stream that already failed its in-place retry needs fresh streaming data
    applies: (view, error, { Code }) => error.code === Code.HTTP_ERROR &&
      view.playbackRecovery.networkRetry.available &&
      view.isAndroidTransientHttpRecoveryEnabled(),
    recover: view => view.retryAndroidTransientHttpError(),
  },
  {
    // A request that hangs until its timeout can also mean a lost
    // connection, such as a network that drops packets. A server that
    // answers at once has a stuck stream instead, which needs a reload.
    applies: (view, error, { Code }) => error.code === Code.TIMEOUT && view.activePlaybackEngine !== 'yt-dlp',
    recover: (view, error) => view.retryStreamWhenReachable(error, true),
  },
  {
    // A terminal player error can still come from a transiently bad yt-dlp
    // URL or extraction. Refresh those streams once before changing format or
    // restoring the cached built-in source (which may use SABR).
    applies: view => view.activePlaybackEngine === 'yt-dlp',
    recover: (view, error, { Code, errorLabel }) => {
      if (error.code !== Code.TIMEOUT) {
        invalidateYtDlpPlaybackSource(view.videoId)
      }
      const playbackUrl = error.code === Code.TIMEOUT ? error.data?.[0] : undefined
      return view.reloadYtDlpPlayerAfterStreamErrorOnce(errorLabel, playbackUrl)
    },
  },
  {
    applies: (view, error, { Code }) => error.code === Code.BAD_HTTP_STATUS && error.data[1] === 429,
    recover: async (view, error) => {
      view.handleWatchProgressAutoSaveWhenProgressEnabled()

      if (!await view.tryPlaybackEngineFallback(error)) {
        view.errorMessage = '[BAD_HTTP_STATUS: 429] Ratelimited'
      }
      return true
    },
  },
  {
    applies: (view, error, { Code }) => error.code === Code.BAD_HTTP_STATUS && error.data[1] === 403,
    recover: recoverForbiddenStream,
  },
  {
    applies: (view, error, { Code }) => error.code === Code.VIDEO_ERROR &&
      view.activeFormat === 'legacy' &&
      new Date() > view.streamingDataExpiryDate,
    recover: async (view, error) => {
      view.handleWatchProgressAutoSaveWhenProgressEnabled()

      const specificError = '[VIDEO_ERROR] YouTube watch session expired. Please reopen this video.'

      if (await view.reloadAfterStreamErrorOnce(specificError)) {
        return true
      }

      if (await view.tryPlaybackEngineFallback(error)) {
        return true
      }

      view.errorMessage = specificError
      view.customErrorIcon = ['fas', 'clock']
      return true
    },
  },
  {
    applies: () => true,
    recover: (view, error, { errorLabel }) => view.reloadSabrStream(
      view.$refs.player?.getPlayerHandoffState(),
      `Refreshing SABR stream after playback error: ${errorLabel}`,
      true
    ),
  },
  {
    applies: () => true,
    recover: (view, error, { errorLabel }) => view.recoverBuiltInStreamAfterNetworkError(error, errorLabel),
  },
  {
    // yt-dlp legacy formats come from the same extraction as its DASH
    // formats. Prefer the independent built-in source after the one-shot
    // yt-dlp refresh above, and keep legacy as the last resort when no
    // built-in source is available.
    applies: view => view.activePlaybackEngine === 'yt-dlp',
    recover: (view, error) => view.tryPlaybackEngineFallback(error),
  },
  {
    applies: () => true,
    recover: fallBackToOtherFormat,
  },
]

/**
 * The Watch page's recovery from stream failures: in-place retries, player
 * and page reloads, SABR reloads, and the fallbacks to other playback engines
 * and formats. Each is bounded by a budget of `this.playbackRecovery`.
 */
export const playerErrorRecoveryMethods = {
  /**
   * Explains an automatic stream-failure recovery until the user dismisses
   * it or the recovered stream plays on. With the setting disabled, playback
   * continues and the explanation is a transient toast.
   * @param {string} message
   */
  showStreamRecoveryNotice: function (message) {
    if (!this.$store.getters.getPauseOnStreamRecovery) {
      this.showTabToast({ message, icon: ['fas', 'arrows-rotate'] })
      return
    }

    this.streamRecoveryNotice = message
    this.streamRecoveryPausesPlayback = this.playbackRecovery.playbackProgressed
    this.playbackRecovery.showNotice()
  },

  /**
   * Starts the one stream-error recovery allowed for the current video.
   * @param {string} specificError
   * @returns {boolean} whether recovery started
   */
  beginStreamErrorRecoveryOnce: function (specificError) {
    if (!this.playbackRecovery.streamErrorReload.tryConsume()) {
      return false
    }

    this.handleWatchProgressAutoSaveWhenProgressEnabled()
    this.showStreamRecoveryNotice(`${this.t('Video.Reloading video after streaming URL error')}: ${specificError}`)
    return true
  },

  /**
   * Reload once for a playback error that may be fixed by fetching fresh
   * streaming data.
   * @param {string} specificError
   * @returns {Promise<boolean>} whether a reload was started
   */
  reloadAfterStreamErrorOnce: async function (specificError) {
    if (!this.beginStreamErrorRecoveryOnce(specificError)) {
      return false
    }

    const sameVideo = this.videoId === this.tabRoute.params.id
    if (sameVideo) {
      this.setPlayerHandoffState(this.$refs.player?.getPlayerHandoffState())
      await this.reloadViewAtPlaybackPosition()
    } else {
      await this.reloadView()
    }
    return true
  },

  /**
   * Replaces the visionOS streams of the current player after a stream error.
   * Unlike the WEB streams, they need neither a token nor the watch page, so
   * the page stays.
   * @param {string} errorLabel why the streams are being refreshed, for the notice
   * @param {string} [reason] short log description of the trigger
   * @returns {Promise<boolean>} whether the error was handled
   */
  refreshVisionOsPlaybackStreams: async function (errorLabel, reason = 'googlevideo refused them') {
    const refresh = this.refreshVisionOsStreams
    if (refresh === null || this.manifestMimeType !== MANIFEST_TYPE_DASH || this.activeFormat === 'legacy') {
      return false
    }

    const loadGeneration = this.videoLoadGeneration
    const videoId = this.videoId
    // Picking a downloaded file also replaces the source while the request runs, and a format
    // the user picks meanwhile, such as Legacy, which loads without changing the source yet, wins
    const load = this.captureLoad({ player: true, source: true, format: true })
    const isCurrent = () => load.isCurrent() && !this.isLoading && this.activeFormat !== 'legacy'
    const expired = new Date() > this.streamingDataExpiryDate
    this.visionOsStreamsRefreshPending = true
    try {
      const videoInfo = await refresh()
      if (!isCurrent()) return true
      // Streams that expire again right away would refresh in a loop
      if (!videoInfo?.streaming_data || !(videoInfo.streaming_data.expires > new Date())) return false

      const manifestSrc = await this.createLocalDashManifest(videoInfo)
      if (!isCurrent()) return true

      // Caption URLs expire with the streams. The player loads them again with the new source.
      const freshCaptionUrls = new Map(videoInfo.captions?.caption_tracks?.map(track => [track.vss_id, track.base_url]) ?? [])
      const refreshCaptionUrl = caption => {
        const sourceId = caption.isAutotranslated ? caption.id.slice(0, -(caption.language.length + 1)) : caption.id
        if (!freshCaptionUrls.has(sourceId)) return null
        const url = new URL(freshCaptionUrls.get(sourceId))
        const previous = new URL(caption.url)
        for (const param of ['fmt', 'tlang']) {
          if (previous.searchParams.has(param)) url.searchParams.set(param, previous.searchParams.get(param))
        }
        return { ...caption, url: url.toString() }
      }
      const captions = this.captions.map(refreshCaptionUrl)
      const captionTranslations = this.captionTranslations.map(refreshCaptionUrl)
      // The page reload loads every caption again, instead of keeping expired URLs
      if (captions.includes(null) || captionTranslations.includes(null)) return false
      this.captions = captions
      this.captionTranslations = captionTranslations

      this.showStreamRecoveryNotice(`${this.t('Video.Reloading video after streaming URL error')}: ${errorLabel}`)
      const source = { manifestSrc }
      // The WEB legacy formats expired with the old streams, and the new expiry would hide that.
      // Unexpired ones keep their expiry, which their own recovery checks.
      if (expired) {
        source.streamingDataExpiryDate = videoInfo.streaming_data.expires
        if (this.loadWebLegacyFormats !== null) {
          this.loadWebLegacyFormats = null
          source.legacyFormats = []
        }
      }
      applySource(this, source)
      this.$refs.player?.prepareRecoverySourceSwitch()
      this.playbackSourceKey++
      console.warn(`Loaded fresh visionOS streams for ${videoId} after ${reason}: ${errorLabel}`)
      return true
    } catch (error) {
      console.warn(`Could not refresh the visionOS streams of ${videoId} after ${reason}`, error)
      // An error for a replaced source must not change the current one
      return !isCurrent()
    } finally {
      // A later video's load resets the flag and may have its own refresh pending
      if (this.isCurrentVideoLoad(loadGeneration, videoId)) this.visionOsStreamsRefreshPending = false
    }
  },

  /**
   * Keeps the player and page while the stream's server is unreachable,
   * then retries the same stream. Reloading would also need YouTube, and
   * would spend the SABR recovery budget on an outage.
   * @param {import('shaka-player/dist/shaka-player.ui').default.util.Error} error
   * @param {boolean} [onlyIfUnreachable] leave a server that answers at once to the normal recovery
   * @returns {Promise<boolean>} whether the error was handled
   */
  async retryStreamWhenReachable(error, onlyIfUnreachable = false) {
    // A stream that fails again soon after its retry needs fresh streaming data
    if (!this.playbackRecovery.networkRetry.available) return false
    const probeUrl = getGoogleVideoProbeUrl(this.isSabrVideoStream() ? this.$refs.player?.getSabrUrl() : error.data?.[0])
    if (probeUrl === null) return false

    const player = this.$refs.player
    const loadGeneration = this.videoLoadGeneration
    const routeVideoId = this.tabRoute.params.id
    this.cancelPlaybackNetworkWait()
    const controller = new AbortController()
    this.playbackNetworkWaitController = controller
    this.playbackNetworkWaitError = error
    this.playbackNetworkWaitOrigin = new URL(probeUrl).origin
    console.warn(`Waiting for ${this.playbackNetworkWaitOrigin} to answer before retrying the stream of ${this.videoId}`)
    let unreachable
    try {
      unreachable = await waitUntilReachable(probeUrl, controller.signal)
    } catch {
      // A cancelled wait belongs to a replaced player. Anything else still
      // needs the normal recovery.
      return controller.signal.aborted
    } finally {
      if (this.playbackNetworkWaitController === controller) {
        this.playbackNetworkWaitController = null
        this.playbackNetworkWaitError = null
        this.playbackNetworkWaitOrigin = null
      }
    }
    if (player !== this.$refs.player || this.isLoading) return true
    // Navigation starts a new load before it replaces the player. Keep the
    // error pending, so a retained Short recovers when it returns.
    if (!this.isCurrentVideoLoad(loadGeneration, routeVideoId)) {
      if (!this.playbackNetworkWaitController) this.playbackNetworkWaitError = error
      return true
    }
    if (onlyIfUnreachable && !unreachable) return false
    // Whether or not the retry starts, a further failure needs fresh streaming data
    this.playbackRecovery.networkRetry.tryConsume()
    if (player?.retryStreaming() !== true) return false

    console.warn(`Retrying the stream of ${this.videoId} after its server answered again`)
    return true
  },

  cancelPlaybackNetworkWait() {
    this.playbackNetworkWaitController?.abort()
    this.playbackNetworkWaitController = null
    this.playbackNetworkWaitError = null
    this.playbackNetworkWaitOrigin = null
  },

  resetPlaybackNetworkRecovery() {
    this.cancelPlaybackNetworkWait()
    this.playbackRecovery.networkRetry.reset()
  },

  isAndroidTransientHttpRecoveryEnabled() {
    return process.env.IS_CAPACITOR
  },

  async retryAndroidTransientHttpError() {
    if (!this.playbackRecovery.androidHttpRetry.tryConsume()) return false

    const videoId = this.videoId
    await new Promise(resolve => setTimeout(resolve, ANDROID_HTTP_ERROR_RETRY_DELAY_MS))
    if (videoId !== this.videoId || this.isLoading) return true
    return this.$refs.player?.retryStreaming() === true
  },

  /**
   * Refreshes yt-dlp's streams and recreates only the player. The watch-page
   * metadata and the built-in fallback source stay loaded.
   * @param {string} specificError
   * @param {unknown} [playbackUrl] exact URL to verify after a timeout
   * @returns {Promise<boolean>} whether recovery handled the error
   */
  reloadYtDlpPlayerAfterStreamErrorOnce: async function (specificError, playbackUrl) {
    if (!this.beginStreamErrorRecoveryOnce(specificError)) {
      return false
    }

    const loadGeneration = this.videoLoadGeneration
    const videoId = this.videoId
    const playbackEngineSwitchGeneration = this.playbackEngineSwitchGeneration
    const load = this.captureLoad({ engine: playbackEngineSwitchGeneration })
    this.setPlayerHandoffState(this.$refs.player?.getPlayerHandoffState())
    this.initializeVideoQuality()
    this.keepPlaybackPositionForNextPlayer()

    if (this.$refs.player) {
      await this.destroyPlayer()
    }

    if (!load.isCurrent()) {
      return true
    }

    const playbackUrlStatus = playbackUrl === undefined
      ? 'inconclusive'
      : await checkYtDlpPlaybackUrl(playbackUrl)

    if (!load.isCurrent()) {
      return true
    }

    if (playbackUrlStatus === 'rejected') {
      invalidateYtDlpPlaybackSource(videoId)
    }

    this.ytDlpStreamsPending = true
    await this.$nextTick()

    try {
      return await this.extractYtDlpPlaybackSource(
        loadGeneration,
        videoId,
        playbackEngineSwitchGeneration
      )
    } finally {
      if (load.isCurrent()) {
        this.finishYtDlpStreams()
      }
    }
  },

  /**
   * Reloads only the player of a non-SABR built-in stream after a network
   * error, so a stuck request does not drop DASH playback to the legacy
   * formats. The watch page stays loaded.
   * @param {{ code: number }} error
   * @param {string} errorLabel
   * @returns {Promise<boolean>} whether recovery handled the error
   */
  recoverBuiltInStreamAfterNetworkError: async function (error, errorLabel) {
    const { Code } = shaka.util.Error
    if (
      this.activePlaybackEngine === 'yt-dlp' ||
      this.localFilePlayback ||
      this.manifestMimeType === MANIFEST_TYPE_SABR ||
      this.activeFormat === 'legacy' ||
      // The error belongs to the outgoing player of a reload, and a guard set
      // now would block recovery of the streams that reload loads.
      this.preparingVideoLoadGeneration !== null ||
      (error.code !== Code.TIMEOUT && error.code !== Code.HTTP_ERROR && error.code !== Code.BAD_HTTP_STATUS)
    ) {
      return false
    }

    const visionOsStreams = this.refreshVisionOsStreams !== null && this.manifestMimeType === MANIFEST_TYPE_DASH
    // Audio and video segments can both fail before the new streams load
    if (visionOsStreams && this.visionOsStreamsRefreshPending) return true
    // A reloaded stream that fails again before it settles would keep failing
    if (!this.playbackRecovery.tryConsumePlayerReload()) {
      return false
    }

    if (!visionOsStreams) {
      // Other sources have no way to refresh their streams without the watch
      // page. A new player reconnects to the same ones, which are still valid.
      this.resetPlaybackNetworkRecovery()
      this.showStreamRecoveryNotice(`${this.t('Video.Reloading video after streaming URL error')}: ${errorLabel}`)
      this.$refs.player?.prepareRecoverySourceSwitch()
      this.playbackSourceKey++
      console.warn(`Reloaded the player of ${this.videoId} with its current streams after a stream error: ${errorLabel}`)
      return true
    }

    const loadGeneration = this.videoLoadGeneration
    const videoId = this.videoId
    if (await this.refreshVisionOsPlaybackStreams(errorLabel, 'a stream error')) {
      return true
    }
    // Without fresh visionOS streams, the page reload loads new streams instead of the legacy formats.
    // Those must settle too, so a further error falls back to legacy.
    if (!this.isCurrentVideoLoad(loadGeneration, videoId)) return true
    // A cached Short would reload with the failed streams, which only the Local API provides
    this.shortsPlaybackCache.delete(this.getShortsExtractionKey(videoId, 'local'))
    return await this.reloadAfterStreamErrorOnce(errorLabel)
  },

  /**
   * @param {PlayerError} error
   */
  recoverFromPlayerError: async function (error) {
    // The player is only rendered while loading is false. An error received
    // after loading starts belongs to the outgoing player during its unmount
    // tick and must not change the new player's format or trigger a reload.
    if (this.isLoading) {
      return
    }

    // The video won't play, so its held requests needn't wait for it. Before
    // loading starts, a reload's preparation gets errors of the outgoing player.
    if (this.preparingVideoLoadGeneration === null) this.playbackStartGate?.open()

    const { Code } = shaka.util.Error
    const context = {
      Code,
      errorLabel: `[PLAYER_ERROR: ${error.code === Code.BAD_HTTP_STATUS ? error.data[1] : error.code}]`,
    }
    for (const { applies, recover } of PLAYER_ERROR_STRATEGIES) {
      if (applies(this, error, context) && await recover(this, error, context)) return
    }
  },

  /** @param {string} errorLabel */
  fallBackToLegacyFormat: function (errorLabel) {
    this.showStreamRecoveryNotice(this.t('Video.Player.Stream Recovery.Legacy Fallback', { error: errorLabel }))
    this.enableLegacyFormat()
  },

  /** @param {string} errorLabel */
  fallBackToDashFormat: function (errorLabel) {
    console.error('Unable to play audio formats. Reverting to DASH formats...')
    this.showStreamRecoveryNotice(this.t('Video.Player.Stream Recovery.DASH Fallback', { error: errorLabel }))
    this.enableDashFormat()
  },

  /**
   * Tries the other playback engine once after the selected engine exhausts
   * its own stream recovery options.
   * @param {{ code: number | string, data?: unknown[] }} error
   * @returns {Promise<boolean>}
   */
  tryPlaybackEngineFallback: async function (error) {
    if (
      !supportsYtDlp ||
      !this.$store.getters.getPlaybackEngineFallback ||
      this.isUpcoming ||
      this.isPaidTrailer
    ) {
      return false
    }

    if (!this.playbackRecovery.engineFallback.available) {
      // Another recovery path started the switch, whose outcome this error shares
      const pending = this.pendingPlaybackEngineFallback
      return pending !== null && pending.loadGeneration === this.videoLoadGeneration && pending.videoId === this.videoId &&
        pending.playbackEngineSwitchGeneration === this.playbackEngineSwitchGeneration
        ? pending.promise
        : false
    }

    const status = error.code === shaka.util.Error.Code.BAD_HTTP_STATUS
      ? error.data[1]
      : error.code
    const reason = `[PLAYER_ERROR: ${status}]`
    const loadGeneration = this.videoLoadGeneration
    const videoId = this.videoId
    const playbackEngineSwitchGeneration = this.playbackEngineSwitchGeneration
    const load = this.captureLoad({ engine: playbackEngineSwitchGeneration })

    if (this.activePlaybackEngine === 'yt-dlp') {
      const source = this.builtInPlaybackSource
      if (!isSourceUsable(source)) {
        return false
      }

      this.playbackRecovery.engineFallback.tryConsume()
      this.playbackEngineFallbackTarget = 'built-in'
      console.warn(`Switching stream extraction to built-in for ${videoId} after ${reason}`)
      this.keepPlaybackPositionForNextPlayer()

      if (this.$refs.player) {
        await this.destroyPlayer()
      }

      if (!load.isCurrent()) {
        return true
      }

      this.ytDlpStreamsPending = true
      await this.$nextTick()
      if (!load.isCurrent()) {
        return true
      }

      applySource(this, { ...source, activePlaybackEngine: 'built-in', activePlaybackEngineVersion: null })
      this.alignActiveFormatWithAvailableSources()

      this.showStreamRecoveryNotice(this.t('Change Format.yt-dlp Fallback Template', { error: reason }))
      this.ytDlpStreamsPending = false
      return true
    }

    this.playbackRecovery.engineFallback.tryConsume()
    console.warn(`Switching stream extraction to yt-dlp for ${videoId} after ${reason}`)
    const pending = {
      loadGeneration,
      videoId,
      playbackEngineSwitchGeneration,
      promise: this.switchToYtDlpPlaybackSource(loadGeneration, videoId, playbackEngineSwitchGeneration, reason)
    }
    this.pendingPlaybackEngineFallback = pending
    try {
      return await pending.promise
    } finally {
      if (this.pendingPlaybackEngineFallback === pending) this.pendingPlaybackEngineFallback = null
    }
  },

  /**
   * Gets yt-dlp's streams while the current player plays what it still has,
   * and only replaces the player once they are known. Without them, the
   * current session plays on.
   * @param {number} loadGeneration
   * @param {string} videoId
   * @param {number} playbackEngineSwitchGeneration
   * @param {string} reason
   * @returns {Promise<boolean>} whether the switch handled the error
   */
  switchToYtDlpPlaybackSource: async function (loadGeneration, videoId, playbackEngineSwitchGeneration, reason) {
    const isCurrentSwitch = this.captureLoad({ loadGeneration, videoId, engine: playbackEngineSwitchGeneration }).isCurrent
    // The replacement continues as this player is now. Pausing or resuming
    // it meanwhile updates that, see handleVideoPause and handleVideoPlay.
    const ownHandoffState = this.playerHandoffState === null && !!this.$refs.player
    if (ownHandoffState) {
      this.setPlayerHandoffState(this.$refs.player.getPlayerHandoffState())
    }
    const forgetOwnHandoffState = () => {
      if (ownHandoffState && isCurrentSwitch()) this.forgetPlayerHandoffState()
    }

    let fetched
    try {
      fetched = await this.fetchYtDlpPlaybackSource(
        loadGeneration,
        videoId,
        playbackEngineSwitchGeneration,
        this.alwaysUseYtDlpPlaybackCookies,
        false
      )
    } catch (fallbackError) {
      if (!isCurrentSwitch()) return true
      console.error('Falling back to yt-dlp playback failed', fallbackError)
      forgetOwnHandoffState()
      return false
    }

    // A newer load or engine switch replaced the stream that failed
    if (!isCurrentSwitch()) return true
    if (fetched === null) {
      forgetOwnHandoffState()
      return false
    }

    this.playbackEngineFallbackTarget = 'yt-dlp'
    this.keepPlaybackPositionForNextPlayer()
    if (this.$refs.player) {
      // Settings changed meanwhile, such as loop or speed, carry over too.
      // Whether to play stays as the snapshot and the user's pauses and resumes left it.
      if (this.playerHandoffState !== null) {
        this.setPlayerHandoffState({ ...this.$refs.player.getPlayerHandoffState(), wasPlaying: this.resumePlaybackAfterSabrReload })
      }
      await this.destroyPlayer()
    }
    if (!isCurrentSwitch()) return true

    this.ytDlpStreamsPending = true
    await this.$nextTick()
    if (!isCurrentSwitch()) return true

    this.setYtDlpPlaybackSource(fetched)
    this.showStreamRecoveryNotice(this.t('Change Format.Built-in Fallback Template', { error: reason }))
    this.finishYtDlpStreams()
    return true
  },

  canReloadSabrStream() {
    return this.isSabrVideoStream() &&
      !this.isLoading &&
      this.playbackRecovery.canReloadSabr()
  },

  /**
   * @param {object} payload
   * @param {string} message
   * @param {boolean} [failure] whether a stream failure caused the reload
   */
  async reloadSabrStream(payload, message, failure = false) {
    if (!this.canReloadSabrStream()) {
      if (this.isSabrVideoStream() && !this.isLoading) {
        console.warn(
          `Not reloading the SABR stream for ${this.videoId} after ${this.playbackRecovery.sabrReload.attempts} reloads ` +
          `since playback last settled and ${this.playbackRecovery.sabrReloadPerVideo.attempts} for this video`
        )
      }
      return false
    }

    // Both critical Shaka errors and SABR's own reload policy mean the
    // current playback session is no longer reusable. Keep them on the same
    // budget so a succession of freshly fetched sessions cannot reload the
    // tab forever without making playback progress.
    const position = this.getTimestamp()
    this.playbackRecovery.tryConsumeSabrReload(position)
    console.warn(
      `${message} for ${this.videoId} at ${position}s and ` +
      `${payload?.playbackRate ?? this.currentPlaybackRate}x speed. Reload ${this.playbackRecovery.sabrReload.attempts} of ` +
      `${MAX_SABR_RELOADS} since playback last settled, ${this.playbackRecovery.sabrReloadPerVideo.attempts} of ` +
      `${MAX_RELOADS_PER_VIDEO} for this video`
    )
    try {
      await this.performSabrReload(payload, message, failure)
    } catch (error) {
      console.error('SABR reload failed', error)
      return false
    }
    return true
  },

  async onPlayerReloadRequested(payload) {
    if (payload?.mediaWithheld && this.isSabrAudioStream() && !this.isLoading) {
      // Audio formats don't reload SABR streams, so YouTube would stop the
      // audio. Another engine can still play it, unlike the video formats.
      this.handleWatchProgressAutoSaveWhenProgressEnabled()
      await this.stopSabrPlaybackUnlessEngineFallback(payload)
      return
    }
    // A request from a player that is already being replaced must not spend
    // the new player's budget or change a format the user selected meanwhile.
    if (!this.isSabrVideoStream() || this.isLoading) { return }

    // An unattested session only gets media up to the same point in the
    // video, so once a reload was withheld too, further reloads only stall
    if (payload?.mediaWithheld && !this.playbackRecovery.withheldSabrReload.tryConsume()) {
      console.warn(`Not reloading the SABR stream for ${this.videoId}: YouTube withheld media from the reloaded session too, pending attestation`)
    } else if (await this.reloadSabrStream(payload, 'Reloading player according to SABR request')) { return }

    this.handleWatchProgressAutoSaveWhenProgressEnabled()
    if (this.legacyFormats.length > 0) {
      console.error('Unable to recover the SABR stream. Reverting to legacy formats...')
      this.fallBackToLegacyFormat('[PLAYER_ERROR: SABR_RELOAD]')
    } else {
      await this.stopSabrPlaybackUnlessEngineFallback(payload)
    }
  },

  /**
   * Hands the SABR player's state to the other playback engine, which
   * replaces the player if it can play the video.
   * @param {object} payload the player's state
   * @param {'SABR_RELOAD' | 'SABR_ATTESTATION'} code
   * @returns {Promise<boolean>} whether the other engine took over
   */
  async tryEngineFallbackForSabr(payload, code) {
    this.setPlayerHandoffState(payload)
    try {
      return await this.tryPlaybackEngineFallback({ code })
    } catch (error) {
      console.error('SABR playback-engine fallback failed', error)
      return false
    }
  },

  /** @param {object} payload the player's state */
  async stopSabrPlaybackUnlessEngineFallback(payload) {
    if (!await this.tryEngineFallbackForSabr(payload, 'SABR_RELOAD')) {
      this.errorMessage = '[PLAYER_ERROR: SABR_RELOAD] Unable to recover the video stream. Please reload this video.'
    }
  },

  /**
   * YouTube will withhold the media after about a minute, since no newly
   * minted token got the SABR session attested. Switch to other streams
   * while it still plays. Without any, keep playing what it still sends.
   * @param {object} payload the player's state
   */
  async onSabrAttestationFailed(payload) {
    if (this.isLoading || !(this.isSabrVideoStream() || this.isSabrAudioStream())) { return }

    if (this.isSabrVideoStream() && this.legacyFormats.length > 0) {
      console.warn(`Switching ${this.videoId} to legacy formats: no new PO token got the SABR session attested`)
      this.handleWatchProgressAutoSaveWhenProgressEnabled()
      this.fallBackToLegacyFormat('[PLAYER_ERROR: SABR_ATTESTATION]')
      return
    }

    // The SABR session plays on while yt-dlp extracts, and also when it fails
    if (!await this.tryEngineFallbackForSabr(payload, 'SABR_ATTESTATION')) {
      this.forgetPlayerHandoffState()
    }
  },

  async performSabrReload(payload, message, failure = false) {
    this.pendingSabrReloadContext = payload?.reloadPlaybackContext
      ? { videoId: this.videoId, context: payload.reloadPlaybackContext }
      : null
    this.setPlayerHandoffState(payload)
    if (failure) {
      this.showStreamRecoveryNotice(message)
    } else {
      this.showTabToast({ message, icon: ['fas', 'arrows-rotate'] })
    }

    await this.reloadViewAtPlaybackPosition()
  },
}
