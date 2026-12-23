import shaka from 'shaka-player'
import { voidWebmProjection } from '../../../helpers/player/webmProjection'
import { readVrLayout } from '../../../helpers/player/vrLayout'
import { renameYouTubeFmp4HlsSegments } from '../../../helpers/player/youtubeHlsSegments'
import store from '../../../store/index'
import { getSubtitleRequestUrl, isTranslatedCaptionUrl } from '../../../helpers/player/subtitleCookies'
import { hlsProxiedUrlReplacer } from '../../../helpers/player/utils'
import { preferOriginalHlsAudio } from '../../../helpers/player/hlsAudioTracks'
import { ignoreLoneHlsVideoDefaults } from '../../../helpers/player/hlsVideoRenditions'
import { setupSabrScheme } from '../../../helpers/player/SabrSchemePlugin'
import { prepareGoogleVideoRequest } from '../../../helpers/player/playbackRequestPolicy'
import {
  avoidUnreachableGoogleVideoHost,
  markGoogleVideoHostUnreachable,
  setGoogleVideoConnectionTimeout,
} from '../../../helpers/player/googleVideoFallback'
import { AdvancedRequestType, RequestType } from './shakaEnums'
import { CaptionTranslationError } from './useCaptionTracks'

// The UTF-8 characters "h", "t", "t", and "p".
const HTTP_IN_HEX = 0x68747470

/** @type {shaka.extern.ResponseFilter} */
function youtubeHlsSegmentResponseFilter(type, response, context) {
  if (type !== RequestType.MANIFEST || context?.type !== AdvancedRequestType.MEDIA_PLAYLIST) return
  const renamed = renameYouTubeFmp4HlsSegments(new TextDecoder().decode(response.data))
  if (renamed !== null) response.data = new TextEncoder().encode(renamed).buffer
}

/** @type {shaka.extern.ResponseFilter} */
function twitchSubOnlyVodResponseFilter(type, response, context) {
  if (type !== RequestType.MANIFEST || context?.type !== AdvancedRequestType.MEDIA_PLAYLIST) return
  const manifest = new TextDecoder().decode(response.data)
  const patched = manifest.replaceAll('-unmuted', '-muted')
  if (patched !== manifest) response.data = new TextEncoder().encode(patched).buffer
}

/**
 * Handles the requests that Shaka sends for manifests, segments and captions, and the stream of SABR videos.
 * @param {import('./playerContext').PlayerContext & {
 *   captionTracks: import('./useCaptionTracks').CaptionTracks,
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   videoGeometry: import('./useVideoGeometry').VideoGeometry,
 *   vrLayout: import('./useVrLayout').VrLayout,
 *   waitCountdown: import('./useWaitCountdown').WaitCountdown,
 *   getPlayerHandoffState: () => object,
 *   setSuspendedShortsSabrReload: (value: any) => void,
 *   twitchLiveAds: ReturnType<typeof import('./useTwitchLiveAds').useTwitchLiveAds>,
 * }} options
 */
export function usePlayerRequests({
  props,
  emit,
  shortsNavigationSuspended,
  getPlayer,
  captionTracks,
  musicAudio,
  videoGeometry,
  vrLayout,
  waitCountdown,
  getPlayerHandoffState,
  setSuspendedShortsSabrReload,
  twitchLiveAds,
}) {
  /** @type {shaka.extern.RequestFilter} */
  function silenceSkippingRequestFilter(type, _request, context) {
    if (type === RequestType.SEGMENT) {
      musicAudio.silenceSkipping.handleSegmentRequest(context)
    }
  }

  /** @type {shaka.extern.ResponseFilter} */
  function silenceSkippingResponseFilter(type, response, context) {
    if (type === RequestType.SEGMENT) {
      musicAudio.silenceSkipping.handleSegmentResponse(response, context)
    }
  }

  /** @type {shaka.extern.ResponseFilter} */
  function webmProjectionResponseFilter(type, response) {
    if (type !== RequestType.SEGMENT || !response.data) return
    // Read the layout before the Projection element is voided
    if (props.vrProjection === 'VR180') vrLayout.applyVrLayout(readVrLayout(response.data))
    voidWebmProjection(response.data)
  }

  /** @type {shaka.extern.ResponseFilter} */
  function twitchLiveAdResponseFilter(type, response, context) {
    if (type === RequestType.MANIFEST && context?.type === AdvancedRequestType.MEDIA_PLAYLIST) {
      twitchLiveAds.handleMediaPlaylistResponse(response)
    }
  }

  /** @type {shaka.extern.Manifest | undefined} */
  let sabrManifest

  /** @type {import('../../../helpers/player/SabrSchemePlugin').SabrStream | undefined} */
  let sabrStream
  /** @type {AbortController | undefined} */
  let sabrAbortController

  function ensureSabrStream() {
    if (!process.env.SUPPORTS_LOCAL_API || sabrStream || !props.sabrData) return

    sabrStream = /** @__NOINLINE__ */ setupSabrScheme(props.sabrData, () => getPlayer(), () => sabrManifest, videoGeometry.playerWidth, videoGeometry.playerHeight)
    sabrAbortController = new AbortController()
    sabrStream.onBackoffRequested(({ backoffMs }) => {
      waitCountdown.startSabrBackoffTimer(backoffMs)
    })
    sabrStream.onReloadOnce((reloadPlaybackContext, reason) => {
      sabrAbortController.abort()
      waitCountdown.clearSabrBackoffTimer()
      const mediaWithheld = reason?.mediaWithheld === true
      if (shortsNavigationSuspended.value) {
        // The parent handles reloads for the presented Short only.
        setSuspendedShortsSabrReload({ reloadPlaybackContext, mediaWithheld })
        return
      }
      emit('player-reload-requested', { ...getPlayerHandoffState(), reloadPlaybackContext, mediaWithheld })
    })
    sabrStream.onAttestationFailed(() => {
      // A suspended Short meets the withheld media once it plays again
      if (!shortsNavigationSuspended.value) emit('sabr-attestation-failed', getPlayerHandoffState())
    })
  }

  ensureSabrStream()

  /** @type {shaka.extern.RequestFilter} */
  function requestFilter(type, request, _context) {
    if (type === RequestType.SEGMENT) {
      request.uris = request.uris.map(avoidUnreachableGoogleVideoHost)
      const url = new URL(request.uris[0])
      if (url.hostname.endsWith('.googlevideo.com')) {
        setGoogleVideoConnectionTimeout(request, getPlayer().getConfiguration().streaming.retryParameters.connectionTimeout)
      }
      const isSabrRequest = props.sabrData && url.protocol === `${props.sabrData.scheme}:`

      prepareGoogleVideoRequest(request, isSabrRequest)
    }
  }

  /** @type {shaka.extern.ResponseFilter} */
  function responseFilter(type, response, context) {
    if (type === RequestType.SEGMENT) {
      const url = new URL(response.uri)

      if (props.sabrData && url.protocol === `${props.sabrData.scheme}:`) {
        return
      }

      if (response.data && response.data.byteLength > 4 &&
        new DataView(response.data).getUint32(0) === HTTP_IN_HEX) {
        // Interpret the response data as a URL string.
        const responseAsString = shaka.util.StringUtils.fromUTF8(response.data)

        const retryParameters = getPlayer().getConfiguration().streaming.retryParameters

        // Make another request for the redirect URL.
        const uris = [responseAsString]
        const redirectRequest = shaka.net.NetworkingEngine.makeRequest(uris, retryParameters)
        // Return the redirect request instead of awaiting it. Aborting a request
        // (on seeks, quality switches and unload) waits for a pending filter,
        // but aborts an operation the filter returns. Otherwise, leaving a
        // video on a slow connection waits for the whole redirected segment.
        return getPlayer().getNetworkingEngine().request(type, redirectRequest, context).chain((redirectResponse) => {
          // Modify the original response to contain the results of the redirect
          // response.
          response.data = redirectResponse.data
          response.headers = redirectResponse.headers
          response.uri = redirectResponse.uri
        })
      } else {
        // Fix positioning for auto-generated subtitles
        if (url.hostname.endsWith('.youtube.com') && url.pathname === '/api/timedtext' &&
          url.searchParams.get('caps') === 'asr' && url.searchParams.get('kind') === 'asr' && url.searchParams.get('fmt') === 'vtt') {
          const stringBody = new TextDecoder().decode(response.data)
          // position:0% for LTR text and position:100% for RTL text
          const cleaned = stringBody.replaceAll(/ align:start position:(?:10)?0%$/gm, '')

          response.data = new TextEncoder().encode(cleaned).buffer
        }
      }
    } else if (type === RequestType.MANIFEST && context.type === AdvancedRequestType.MASTER_PLAYLIST) {
      const manifest = new TextDecoder().decode(response.data)
      response.data = new TextEncoder().encode(ignoreLoneHlsVideoDefaults(preferOriginalHlsAudio(manifest))).buffer
    } else if (type === RequestType.MANIFEST && context.type === AdvancedRequestType.MEDIA_PLAYLIST) {
      const url = new URL(response.uri)

      let modifiedText

      // Fixes proxied HLS manifests, as Invidious replaces the path parameters with query parameters,
      // so shaka-player isn't able to infer the mime type from the `/file/seg.ts` part like it does for non-proxied HLS manifests.
      // Shaka-player does attempt to detect it with HEAD request but the `Content-Type` header is `application/octet-stream`,
      // which still doesn't tell shaka-player how to handle the stream because that's the equivalent of saying "binary data".
      if (url.searchParams.has('local')) {
        const stringBody = new TextDecoder().decode(response.data)

        modifiedText = stringBody.replaceAll(/https?:\/\/.+$/gm, hlsProxiedUrlReplacer)
      }

      // The audio-only streams are actually raw AAC, so correct the file extension from `.ts` to `.aac`
      if (/\/itag\/23[34]\//.test(url.pathname) || url.searchParams.get('itag') === '233' || url.searchParams.get('itag') === '234') {
        if (!modifiedText) {
          modifiedText = new TextDecoder().decode(response.data)
        }

        modifiedText = modifiedText.replaceAll('/file/seg.ts', '/file/seg.aac')
      }

      if (modifiedText) {
        response.data = new TextEncoder().encode(modifiedText).buffer
      }
    }
  }

  /** @type {Set<() => void>} */
  const playerRequestFilterCancels = new Set()
  // While the player unloads, request filters that start are cancelled right away
  let playerUnloading = false

  /**
   * Lets the player unload without waiting for a request filter, which Shaka can't abort but waits for,
   * such as for a translation that downloads a model. The translation goes on for the next time it's shown.
   * @template T
   * @param {Promise<T>} promise
   * @returns {Promise<T>}
   */
  function cancelledWithPlayer(promise) {
    return new Promise((resolve, reject) => {
      const cancel = () => reject(new CaptionTranslationError(new DOMException('The player unloaded', 'AbortError')))
      if (playerUnloading) {
        // The translation goes on, and its failure needs no handling either
        promise.catch(() => {})
        cancel()
        return
      }
      playerRequestFilterCancels.add(cancel)
      promise.then(resolve, reject).finally(() => playerRequestFilterCancels.delete(cancel))
    })
  }

  function cancelPlayerRequestFilters() {
    playerUnloading = true
    // Translations that go on don't change the captions of the next load
    captionTracks.setCaptionTranslationSelectionGeneration(captionTracks.getCaptionTranslationSelectionGeneration() + 1)
    for (const cancel of playerRequestFilterCancels) cancel()
    playerRequestFilterCancels.clear()
  }

  function registerNetworkFilters() {
    if (process.env.SUPPORTS_LOCAL_API) {
      getPlayer().getNetworkingEngine().registerRequestFilter(requestFilter)
      getPlayer().getNetworkingEngine().registerResponseFilter(responseFilter)
      // The retry runs the request filter again, which moves it to the backup server
      getPlayer().getNetworkingEngine().addEventListener('retry', ({ error }) => {
        const { Code } = shaka.util.Error
        // Android's native proxy answers a connection failure with 502
        if (error.code === Code.TIMEOUT || error.code === Code.HTTP_ERROR ||
          (error.code === Code.BAD_HTTP_STATUS && error.data[1] === 502)) {
          markGoogleVideoHostUnreachable(error.data[0])
        }
      })
    }
    if (props.twitchSubOnlyVod || props.twitchLiveRecording) {
      getPlayer().getNetworkingEngine().registerResponseFilter(twitchSubOnlyVodResponseFilter)
    }
    if (props.twitchLiveLogin) {
      getPlayer().getNetworkingEngine().registerResponseFilter(twitchLiveAdResponseFilter)
    }
    // Electron authenticates every subtitle request here, the other platforms only translate captions here
    getPlayer().getNetworkingEngine().registerRequestFilter((_type, request) => {
      // Other requests, such as for segments, don't wait for a promise
      if (!process.env.IS_ELECTRON && !request.uris.some(isTranslatedCaptionUrl)) return
      return cancelledWithPlayer(Promise.all(request.uris.map((url) => {
        if (isTranslatedCaptionUrl(url)) {
          return captionTracks.getTranslatedCaptionRequestUrl(url).catch((error) => { throw new CaptionTranslationError(error) })
        }
        return process.env.IS_ELECTRON ? getSubtitleRequestUrl(url, store.getters) : url
      }))).then((uris) => { request.uris = uris })
    })
    getPlayer().getNetworkingEngine().registerResponseFilter(youtubeHlsSegmentResponseFilter)
    getPlayer().getNetworkingEngine().registerRequestFilter(silenceSkippingRequestFilter)
    getPlayer().getNetworkingEngine().registerResponseFilter(silenceSkippingResponseFilter)
    // Runs after the other filters so it sees the final segment data, including redirects
    getPlayer().getNetworkingEngine().registerResponseFilter(webmProjectionResponseFilter)
  }

  return {
    setSabrManifest: value => { sabrManifest = value },
    getSabrStream: () => sabrStream,
    getSabrAbortController: () => sabrAbortController,
    ensureSabrStream,
    setPlayerUnloading: value => { playerUnloading = value },
    cancelPlayerRequestFilters,
    registerNetworkFilters,
  }
}

/** @typedef {ReturnType<typeof usePlayerRequests>} PlayerRequests */
