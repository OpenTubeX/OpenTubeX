// @ts-check
// Casting to Chromecast, FCast and DLNA devices. The sessions of the shared code
// run in here and use the app's native transports. The app only starts,
// controls and polls them, like the cast menus of the WebView interface do.
import { getCaptionTranslationLanguage } from '../../renderer/helpers/player/captionTranslation'
import { selectCastSource } from '../../renderer/helpers/player/castSource'
import { chromecast, fcast } from '../../renderer/helpers/player/chromecast'
import { dlnaCast as platformDlnaCast } from '../../renderer/helpers/player/dlnaCast'
import { selectDlnaSource, selectDlnaTracks } from '../../renderer/helpers/player/dlnaSource'
import { MANIFEST_TYPE_SABR } from '../../renderer/helpers/player/SabrManifestParser'
import { getSubtitleRequestUrl, shouldUseSubtitleCookies } from '../../renderer/helpers/player/subtitleCookies'
import { getYtDlpPlaybackSource } from '../../renderer/helpers/player/ytDlpPlayback'
import { buildYtDlpPlaybackCacheKey } from '../../renderer/helpers/player/ytDlpPlaybackPreload'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../renderer/helpers/restricted-playback'
import { ytDlp } from '../../renderer/helpers/ytDlp'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { usesYtDlpCookiesFor } from '../../ytDlpCookieUses'
import { emit } from '../transport.js'

/** @type {any} */
const t = i18n.global.t

/** @typedef {'googleCast' | 'fcast' | 'dlna'} Protocol */
/**
 * What plays right now, as the player got it
 * @typedef {{ videoId: string | null, manifestSrc?: string | null, manifestMimeType?: string | null, legacyFormats?: any[], isIncognito?: boolean }} CastInput
 */

// Only the web version has none.
const dlnaCast = /** @type {NonNullable<typeof platformDlnaCast>} */ (platformDlnaCast)
const RECEIVERS = {
  googleCast: /** @type {NonNullable<typeof chromecast>} */ (chromecast),
  fcast: /** @type {NonNullable<typeof fcast>} */ (fcast),
}

/**
 * The same explanations as in WatchChromecast.vue
 * @type {Record<string, () => string>}
 */
const ERROR_MESSAGES = {
  CAST_UNTRUSTED_CERTIFICATE: () => t('Video.Player.Google Cast.Untrusted Receiver'),
  CAST_INVALID_AUTHENTICATION: () => t('Video.Player.Google Cast.Invalid Authentication'),
  CAST_AUTHENTICATION_DECLINED: () => t('Video.Player.Google Cast.Authentication Declined'),
  CAST_AUDIO_ONLY: () => t('Video.Player.Google Cast.Audio Only Receiver'),
  CAST_DISCONNECTED: () => t('Video.Player.Google Cast.Disconnected'),
  CAST_TIMEOUT: () => t('Video.Player.Google Cast.Timeout'),
  CAST_BUSY: () => t('Video.Player.Google Cast.Busy'),
  CAST_NOT_AUTHORIZED: () => t('Video.Player.Google Cast.Not Authorized'),
  CAST_INVALID_REQUEST: () => t('Video.Player.Google Cast.Invalid Request'),
  CAST_IPV4_REQUIRED: () => t('Video.Player.Google Cast.IPv4 Required'),
  CAST_LAUNCH_FAILED: () => t('Video.Player.Google Cast.Launch Failed'),
  CAST_LOAD_FAILED: () => t('Video.Player.Google Cast.Load Failed'),
  CAST_CANCELLED: () => t('Video.Player.Google Cast.Cancelled'),
  CAST_PRIVATE_NOT_AUTHORIZED: () => t('Video.Player.Google Cast.Private Not Authorized'),
  CAST_INVALID_SUBTITLES: () => t('Video.Player.Google Cast.Invalid Subtitles'),
  CAST_DISCOVERY_FAILED: () => t('Video.Player.Google Cast.Discovery Failed'),
}

/**
 * An error whose message can be shown
 * @param {string} message
 * @param {string} [code]
 */
function castError(message, code) {
  const reason = ERROR_MESSAGES[code ?? '']?.() ?? message
  return Object.assign(
    new Error(reason ? t('Video.Player.Google Cast.Error With Details', { error: reason }) : t('Video.Player.Google Cast.Error')),
    { code }
  )
}

/** @param {any} error */
const dlnaError = error => error?.code === 'LOCAL_ACCESS_DENIED'
  ? error
  : Object.assign(new Error(t('Video.Player.DLNA.Error')), { cause: error })

function instanceAuthorization() {
  const { getCurrentInvidiousInstanceAuthorization: value, getCurrentInvidiousInstanceUrl: url } = store.getters
  return value ? { authorization: { url, value } } : {}
}

const usesCookies = () => usesYtDlpCookiesFor(store.getters.getYtDlpCookieUses, 'playback') &&
  hasConfiguredRestrictedPlaybackAuthentication(store.getters)

/**
 * SABR streams only play in the app, so receivers get the ones of yt-dlp.
 * @param {CastInput} input
 */
async function receiverSource({ videoId, manifestSrc = null, manifestMimeType = null, legacyFormats = [], isIncognito = false }) {
  const source = selectCastSource(legacyFormats, manifestSrc, manifestMimeType)
  if (!supportsYtDlp || manifestMimeType !== MANIFEST_TYPE_SABR || !videoId) return source
  try {
    const extracted = await getYtDlpPlaybackSource(videoId, buildYtDlpPlaybackCacheKey(store.getters), usesCookies(), false, false, false, false, !isIncognito)
    return (extracted && selectCastSource(extracted.legacyFormats, extracted.manifestSrc, extracted.manifestMimeType)) ?? source
  } catch (error) {
    if (source) return source
    throw error
  }
}

/**
 * DLNA devices need one file. The app merges separate tracks for them when
 * those are better than the files YouTube has.
 * @param {CastInput} input
 * @returns {Promise<{ source: any, combined: any }>}
 */
async function rendererSource({ videoId, legacyFormats = [] }) {
  const combined = selectDlnaSource(legacyFormats)
  if (!supportsYtDlp || !videoId) return { source: combined, combined }
  try {
    /** @type {any} */
    const info = await ytDlp.ytDlpGetPlaybackInfo(videoId, usesCookies(), false)
    const tracks = info && !info.error && !info.isLive ? selectDlnaTracks(info.formats) : null
    if (tracks && (!combined || (tracks.height ?? 0) > (combined.height ?? 0))) {
      // Merged streams have no length of their own for the device to show.
      return { source: { ...tracks, durationSeconds: info.duration }, combined }
    }
  } catch (error) {
    console.warn('Casting the combined stream, as its tracks cannot be merged', error)
  }
  return { source: combined, combined }
}

/** @type {{ castId: string, payload: any, combined: any } | null} the DLNA session, to go on with another file when merging fails */
let dlnaSession = null

/** @param {any} input */
async function startReceiver(input) {
  const { protocol, deviceId, title, startSeconds = 0, playbackRate = 1, paused = false, isLive = false } = input
  emit('cast.progress', { stage: 'preparing' })
  const source = await receiverSource(input.source)
  if (!source) throw new Error(protocol === 'fcast' ? t('Video.Player.FCast.No Source') : t('Video.Player.Google Cast.No Source'))
  // Only Google Cast shows subtitles, and only ones that receivers can load without the app.
  const active = protocol === 'googleCast' ? input.activeCaptionUrl ?? null : null
  const captions = (protocol === 'googleCast' ? input.captions ?? [] : []).filter(caption =>
    caption.mimeType === 'text/vtt' && /^https?:\/\//i.test(caption.url) && (caption.url === active ||
      (!shouldUseSubtitleCookies(caption.url, store.getters) && getCaptionTranslationLanguage(caption.url) === null)))
  const index = active === null ? -1 : captions.findIndex(caption => caption.url === active)
  const urls = await Promise.all(captions.map((caption, position) =>
    position === index ? getSubtitleRequestUrl(caption.url, store.getters) : caption.url))

  /** @type {any} */
  const result = await RECEIVERS[protocol].start(async () => ({
    deviceId,
    source: { ...source, ...instanceAuthorization() },
    title,
    startSeconds,
    playbackRate,
    paused,
    captions: captions.map(({ label, language }, position) => ({ url: urls[position], label, language })),
    captionIndex: index < 0 ? null : index,
    isLive,
  }), stage => emit('cast.progress', { stage }))
  if (result.error) throw castError(result.error, result.errorCode)
  return { castId: result.castId, deviceName: result.deviceName, status: result.status, captions: captions.map(({ label, language }) => ({ label, language })) }
}

/** @param {any} input */
async function startRenderer(input) {
  emit('cast.progress', { stage: 'preparing' })
  const { source, combined } = await rendererSource(input.source)
  if (!source) throw new Error(t('Video.Player.DLNA.No MP4 Source'))
  const payload = {
    ...instanceAuthorization(),
    deviceId: input.deviceId,
    mediaUrl: source.url,
    ...(source.audioUrl && {
      audioUrl: source.audioUrl,
      ...(source.durationSeconds > 0 && { durationSeconds: source.durationSeconds }),
      ...(combined && { fallbackMediaUrl: combined.url }),
    }),
    title: input.title,
    startSeconds: input.startSeconds ?? 0,
  }
  /** @type {any} */
  const result = await dlnaCast.start(payload)
  if (result.error) throw dlnaError(new Error(result.error))
  dlnaSession = { castId: result.castId, payload: result.usedFallback ? null : payload, combined }
  return { castId: result.castId, deviceName: result.deviceName, status: null, captions: [] }
}

/**
 * The relay for a DLNA device fails when the device fetches the media, after it
 * already seemed to play. A merged stream is then replaced by a complete file.
 * @param {string} castId
 */
async function rendererStatus(castId) {
  const { stopped, failed } = await dlnaCast.relayState(castId)
  // The relay knows nothing about sessions that ended, and reports neither for them.
  if (dlnaSession?.castId !== castId) return { connected: false }
  if (stopped) {
    dlnaSession = null
    await dlnaCast.stop(castId)
    return { connected: false }
  }
  if (!failed) return { connected: true, castId }
  const { payload, combined } = dlnaSession
  /** @type {any} */
  const result = payload?.audioUrl && combined
    ? await dlnaCast.recover(castId, {
        ...instanceAuthorization(), deviceId: payload.deviceId, mediaUrl: combined.url, title: payload.title, startSeconds: payload.startSeconds,
      })
    : { error: 'The native cast relay stopped' }
  // Stopped while the other file started.
  if (dlnaSession?.castId !== castId) {
    if (!result.error) await dlnaCast.stop(result.castId)
    return { connected: false }
  }
  if (result.error) {
    dlnaSession = null
    await dlnaCast.stop(castId).catch(error => console.error(error))
    throw dlnaError(new Error(result.error))
  }
  dlnaSession = { castId: result.castId, payload: null, combined }
  return { connected: true, castId: result.castId }
}

export const castApi = {
  /**
   * Looks for the devices of one protocol, which takes a few seconds
   * @param {{ protocol: Protocol }} input
   */
  'cast.discover': async ({ protocol }) => {
    try {
      const devices = protocol === 'dlna' ? await dlnaCast.discover() : await RECEIVERS[protocol].discover()
      return devices.map(({ id, name }) => ({ id, name, protocol }))
    } catch (error) {
      if (protocol === 'dlna') throw dlnaError(error)
      throw castError(error?.message ?? '', error?.code ?? (error?.message ? undefined : 'CAST_DISCOVERY_FAILED'))
    }
  },
  /**
   * Starts the video on a device. Events of the name `cast.progress` tell how far it is.
   * @param {{
   *   protocol: Protocol, deviceId: string, source: CastInput, title: string, startSeconds?: number, playbackRate?: number,
   *   paused?: boolean, isLive?: boolean, captions?: { url: string, label: string, language: string, mimeType: string }[],
   *   activeCaptionUrl?: string | null
   * }} input
   */
  'cast.start': async input => {
    try {
      return await (input.protocol === 'dlna' ? startRenderer(input) : startReceiver(input))
    } catch (error) {
      // Failures of extracting other streams come with their own explanation.
      console.error('Casting failed', error)
      throw error
    }
  },
  /** @param {{ protocol: Protocol, castId: string }} input */
  'cast.status': async ({ protocol, castId }) => {
    if (protocol === 'dlna') return rendererStatus(castId)
    /** @type {any} */
    const status = await RECEIVERS[protocol].status(castId)
    if (status.connected || !status.error) return { ...status, castId }
    return { ...status, castId, error: castError(status.error, status.errorCode).message }
  },
  /**
   * DLNA devices are controlled with their own remote.
   * @param {{ protocol: 'googleCast' | 'fcast', castId: string, action: string, value?: unknown }} input
   */
  'cast.control': async ({ protocol, castId, action, value }) => {
    /** @type {any} */
    const status = await RECEIVERS[protocol].control(castId, action, value)
    if (status.error) throw castError(status.error, status.errorCode)
    return { ...status, castId }
  },
  /** @param {{ protocol: Protocol, castId: string }} input */
  'cast.stop': async ({ protocol, castId }) => {
    if (protocol !== 'dlna') return RECEIVERS[protocol].stop(castId)
    if (dlnaSession?.castId === castId) dlnaSession = null
    await dlnaCast.stop(castId)
    return { connected: false }
  },
}
