import { shallowRef } from 'vue'
import { usesMobilePlayer } from '../../../helpers/mobilePlayer'
import store from '../../../store/index'

/**
 * @param {number} seconds
 * @param {boolean} signed Whether to show the direction as a sign, instead of beside an arrow
 * @returns {string} The offset, such as +10s, -5s or 5s
 */
function formatSeekOffset(seconds, signed) {
  // `+value` converts string back to float
  const formatted = +Math.abs(seconds).toFixed(2)
  const sign = !signed || formatted === 0 ? '' : seconds > 0 ? '+' : '-'
  return `${sign}${formatted}s`
}

/**
 * Seeks on behalf of the viewer. Repeated seeks add up, and are applied together once a key or a gesture ends.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackState: import('./playbackState').PlaybackState,
 *   abRepeat: ReturnType<typeof import('./useAbRepeat').useAbRepeat>,
 *   valueChangePopup: import('./useValueChangePopup').ValueChangePopup,
 *   getCurrentPlaybackRate: () => number,
 *   noteSeekHistoryJump: (target: number) => void,
 *   showOverlayControls: () => void,
 * }} options
 */
export function useSeeking({
  props,
  emit,
  video,
  isLive,
  hasLoaded,
  hasPlaybackPosition,
  seekingIsPossible,
  videoLayoutReady,
  getPlayer,
  getUi,
  playbackState,
  abRepeat,
  valueChangePopup,
  getCurrentPlaybackRate,
  noteSeekHistoryJump,
  showOverlayControls,
}) {
  // A held seek key or a run of double taps seeks once it ends, instead of
  // skipping through the video meanwhile, and previews its target on the seek bar.
  /** @type {import('vue').ShallowRef<{ time: number, live: boolean, touch: boolean } | null>} */
  const pendingSeek = shallowRef(null)
  /**
   * The key whose release ends a held seek.
   * @type {string | null}
   */
  let heldSeekKey = null

  function canSeek() {
    if (!getPlayer() || !hasLoaded.value) {
      return false
    }

    const seekRange = getPlayer().seekRange()

    // Seeking not possible e.g. with HLS
    if (seekRange.start === seekRange.end || !seekingIsPossible.value) {
      return false
    }

    return true
  }

  /**
   * How far one skip of a key, the mouse wheel or a double tap goes.
   * @param {-1 | 1} direction
   * @returns {number} seconds, negative when rewinding
   */
  function getSkipDistance(direction) {
    const interval = direction < 0 ? store.getters.getDefaultRewindInterval : store.getters.getDefaultSkipInterval
    return direction * interval * (store.getters.getSeekIntervalMultiplyByPlaybackRate ? getCurrentPlaybackRate() : 1)
  }

  /**
   * @param {number} seconds The number of seconds to seek by, positive values seek forwards, negative ones seek backwards
   * @param {boolean} canSeekResult Allow functions that have already checked whether seeking is possible, to skip the extra check (e.g. frameByFrame)
   * @param {boolean} showPopUp Whether to show a pop-up with the seconds seeked
   * @param {boolean} revealControls Whether seeking should reveal the player controls
   * @param {boolean | 'touch'} defer Whether to only preview the target until commitPendingSeek(), and 'touch' to show only the seek bar meanwhile
   */
  function seekBySeconds(seconds, canSeekResult = false, showPopUp = false, revealControls = true, defer = false) {
    if (!(canSeekResult || canSeek())) {
      return
    }
    playbackState.endSeekTarget = null

    const seekRange = getPlayer().seekRange()

    const video_ = video.value

    // Continue from a pending seek's target, which the video has not reached yet.
    const currentTime = pendingSeek.value?.time ?? video_.currentTime
    const newTime = currentTime + seconds
    if (showPopUp && playbackState.accumulatedSeekSeconds === 0) playbackState.accumulatedSeekOrigin = currentTime

    const time = Math.min(Math.max(newTime, seekRange.start), seekRange.end)
    const live = newTime > seekRange.end && isLive.value
    if (defer) {
      pendingSeek.value = { time, live, touch: defer === 'touch' }
    } else {
      pendingSeek.value = null
      applySeek(time, live)
    }
    if (showPopUp) {
      // Measure from where the accumulated seek started. Each seek continues from
      // the current position, so near the start or end of the video, adding up
      // the requested seconds would count seconds that were never skipped.
      const target = Math.min(Math.max(playbackState.accumulatedSeekOrigin + playbackState.accumulatedSeekSeconds + seconds, seekRange.start), seekRange.end)
      const totalSeconds = target - playbackState.accumulatedSeekOrigin
      if (usesMobilePlayer) {
        // Like the double-tap feedback, phones show only the signed offset.
        valueChangePopup.showValueChange(formatSeekOffset(totalSeconds, true), [], { seekSeconds: totalSeconds, revealControls })
      } else {
        const forward = totalSeconds > 0
        valueChangePopup.showValueChange(formatSeekOffset(totalSeconds, false), forward ? 'arrow-right' : 'arrow-left', {
          invertContentOrder: forward,
          seekSeconds: totalSeconds,
          revealControls,
        })
      }
    } else {
      playbackState.accumulatedSeekSeconds = 0
      if (revealControls) showOverlayControls()
    }
  }

  /**
   * @param {number} time
   * @param {boolean} live Whether to go to the live edge instead
   */
  function applySeek(time, live) {
    if (live) {
      getPlayer().goToLive()
    } else {
      rememberSeekPosition(time, true)
      video.value.currentTime = time
    }
  }

  /**
   * Seeks to the target of a held seek key or a run of double taps.
   */
  function commitPendingSeek() {
    heldSeekKey = null
    const pending = pendingSeek.value
    if (!pending) return
    pendingSeek.value = null
    if (!video.value || !canSeek()) return
    playbackState.endSeekTarget = null
    applySeek(pending.time, pending.live)
  }

  /**
   * @param {number} time
   * @param {boolean} [recordSeekHistory] Whether this is the viewer's own seek, so leaving the current position adds to the seek history
   */
  function setCurrentTime(time, recordSeekHistory = false) {
    if (!seekingIsPossible.value) return
    playbackState.endSeekTarget = null
    pendingSeek.value = null
    playbackState.accumulatedSeekSeconds = 0
    rememberSeekPosition(time, recordSeekHistory)
    video.value.currentTime = time
  }

  /**
   * Call before a user's seek to `time` is applied.
   * @param {number} time
   * @param {boolean} [recordSeekHistory] Whether this is the viewer's own seek, so leaving the current position adds to the seek history
   */
  function rememberSeekPosition(time, recordSeekHistory = false) {
    if (recordSeekHistory) {
      noteSeekHistoryJump(time)
      // Unlike automatic seeks, such as to the start position or past SponsorBlock segments
      emit('viewer-seek', time)
    }
    // Playback should resume from the chosen position, even when it starts
    // before the seeking event arrives.
    playbackState.rewindOnResumePausedAt = null
    // Explicit seeks supersede earlier end intent, even at its backoff position.
    playbackState.endSeekTarget = null
    // Shaka temporarily pauses while scrubbing. Retain a requested end only
    // after it has restored the original playback state, including seek retries.
    if (getPlayer() && video.value.paused && !props.shortsPlayer && !isLive.value && !video.value.loop &&
        !getUi()?.getControls().isSeeking() && !abRepeat.abRepeatEnabled.value) {
      const { start, end } = getPlayer().seekRange()
      if (Number.isFinite(end) && end > start && time >= end) playbackState.endSeekTarget = end
    }
    hasPlaybackPosition.value = true
    // Once the first canplay has passed, a lower readyState only means seeking
    // or rebuffering. Queuing then would replay the target after canplay.
    if (playbackState.pendingMetadataSeek !== null || !hasLoaded.value || !videoLayoutReady.value) playbackState.pendingMetadataSeek = time
  }

  return {
    pendingSeek,
    getHeldSeekKey: () => heldSeekKey,
    setHeldSeekKey: value => { heldSeekKey = value },
    canSeek,
    getSkipDistance,
    seekBySeconds,
    commitPendingSeek,
    setCurrentTime,
    rememberSeekPosition,
  }
}

/** @typedef {ReturnType<typeof useSeeking>} Seeking */
