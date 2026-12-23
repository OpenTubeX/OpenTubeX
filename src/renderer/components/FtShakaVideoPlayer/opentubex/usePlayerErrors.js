import { tabMediaCoordinator } from '../../../tabs/TabMediaCoordinator'
import { logShakaError } from '../../../helpers/player/utils'
import { ErrorCategory, ErrorCode, ErrorSeverity, RequestType } from './shakaEnums'

/** How long to keep retrying segment requests that time out before reporting the error */
const SEGMENT_TIMEOUT_RECOVERY_MS = 60_000

/**
 * Decides which of Shaka's errors can be recovered from, which are only logged, and which reach the Watch page.
 * @param {import('./playerContext').PlayerContext & {
 *   networkQuality: import('./useNetworkQualityLimit').NetworkQualityLimit,
 *   setSuspendedShortsError: (value: any) => void,
 * }} options
 */
export function usePlayerErrors({
  props,
  emit,
  tabId,
  mediaTabId,
  shortsNavigationSuspended,
  getPlayer,
  networkQuality,
  setSuspendedShortsError,
}) {
  let ignoreErrors = false

  /** When segment requests started timing out, without a segment loading since */
  let segmentTimeoutsStartedAt = null

  /**
   * @param {shaka.util.Error} error
   * @param {string} context
   * @param {object?} details
   */
  function handleError(error, context, details) {
    // A previous critical error is already being handled, or the player is
    // unloading/destroying. Shaka can still dispatch errors from its queued
    // segment requests during that window; neither log nor emit them again.
    if (ignoreErrors) {
      return
    }

    // These two errors are just wrappers around another error, so use the original error instead
    // As they can be nested (e.g. multiple googlevideo redirects because the Invidious server was far away from the user) we should pick the inner most one
    while (error.code === ErrorCode.REQUEST_FILTER_ERROR || error.code === ErrorCode.RESPONSE_FILTER_ERROR) {
      error = error.data[0]
    }

    // Captions that weren't translated leave the video playing, and a translation that
    // waited for a model download the user didn't want needs no message at all.
    // Matched by name, as tests run this function on its own
    if (error?.name === 'CaptionTranslationError') {
      if (error.cause?.name !== 'TranslationDownloadNotConfirmedError' && error.cause?.name !== 'AbortError') console.error(error)
      return
    }

    // Allow shaka-player to retry on potentially recoverable network errors
    if (error.severity === ErrorSeverity.RECOVERABLE && error.category === ErrorCategory.NETWORK) {
      /** @type {keyof ErrorCategory} */
      const categoryText = Object.keys(ErrorCategory).find((/** @type {keyof ErrorCategory} */ key) => ErrorCategory[key] === error.category)

      /** @type {keyof ErrorCode} */
      const codeText = Object.keys(ErrorCode).find((/** @type {keyof ErrorCode} */ key) => ErrorCode[key] === error.code)

      console.warn(
        'Recoverable network error retrying...\n' +
        `Category: ${categoryText} (${error.category})\n` +
        `Code: ${codeText} (${error.code})\n` +
        'Data', error.data
      )
      return
    }

    // Recoverable network errors, including routine SABR request aborts, return
    // above. Any remaining abort or lifecycle interruption is still not evidence
    // that the current format failed: loads are also cancelled during
    // reload/unload/destroy. Ignore these codes instead of dropping to legacy.
    if (
      error.code === ErrorCode.OPERATION_ABORTED ||
      error.code === ErrorCode.LOAD_INTERRUPTED ||
      error.code === ErrorCode.OBJECT_DESTROYED ||
      error.code === ErrorCode.CONTENT_NOT_LOADED ||
      error.code === ErrorCode.PRELOAD_DESTROYED
    ) {
      console.warn(`Ignoring player abort/interruption (code ${error.code}) in ${context}`)
      return
    }

    // Shaka treats a segment request that didn't answer in time as fatal for videos. On a
    // high-latency network that doesn't mean the format is broken, so keep streaming
    // instead of falling back to the legacy formats and reloading (#2604)
    // Audio and video report their timeouts separately, so limit the time rather than the retries
    if (error.code === ErrorCode.TIMEOUT && error.data[1] === RequestType.SEGMENT && !networkQuality.isSabrPlayback.value) {
      segmentTimeoutsStartedAt ??= Date.now()
      if (Date.now() - segmentTimeoutsStartedAt < SEGMENT_TIMEOUT_RECOVERY_MS && getPlayer()?.retryStreaming()) {
        console.warn('Segment request timed out, retrying...', error.data[0])
        return
      }
    }

    // Shaka retries the retained stream on reconnect. Do not mark an offline
    // transport failure as a terminal error or suppress its future errors.
    if (error.code === ErrorCode.HTTP_ERROR && !navigator.onLine) return

    logShakaError(error, context, props.videoId, details)

    // Caption loading can also fail with MANIFEST errors (e.g. 4033).
    // Log caption and thumbnail failures without triggering video recovery.
    // That covers every network error of a caption request, not only HTTP statuses:
    // a response the browser can't read (e.g. without CORS headers) is an HTTP_ERROR (#3510).
    if (
      !ignoreErrors &&
      context !== 'addTextTrackAsync' &&
      error.category !== ErrorCategory.TEXT &&
      !(error.category === ErrorCategory.NETWORK && typeof error.data?.[0] === 'string' &&
        error.data[0].startsWith('https://www.youtube.com/api/timedtext'))
    ) {
      // Retained Shorts can finish requests after navigation. Recover only
      // when that player is presented again; caption failures stay optional.
      if (shortsNavigationSuspended.value) {
        setSuspendedShortsError({ error, context, details })
        return
      }

      // don't react to multiple consecutive errors, otherwise we don't give the format fallback from the previous error a chance to work
      ignoreErrors = true

      emit('error', error)

      tabMediaCoordinator.setPlaybackState(mediaTabId, 'none')

      if (process.env.IS_ELECTRON && window.ftElectron?.tabs?.setPlaybackState) {
        window.ftElectron.tabs.setPlaybackState('none', tabId)
      }
    }
  }

  return {
    getIgnoreErrors: () => ignoreErrors,
    setIgnoreErrors: value => { ignoreErrors = value },
    setSegmentTimeoutsStartedAt: value => { segmentTimeoutsStartedAt = value },
    handleError,
  }
}

/** @typedef {ReturnType<typeof usePlayerErrors>} PlayerErrors */
