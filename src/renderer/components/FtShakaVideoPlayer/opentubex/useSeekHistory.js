import { computed, watch } from 'vue'
import store from '../../../store/index'
import { formatDurationAsTimestamp } from '../../../helpers/utils'
import {
  SEEK_HISTORY_MIN_JUMP_SECONDS,
  getSeekHistory,
  recordSeekHistoryJump,
  setSeekHistory,
  stepSeekHistoryBack,
  stepSeekHistoryForward,
} from '../../../helpers/player/seekHistory'

/** Seeks closer together than this, such as repeated arrow key presses, form one jump. */
const SEEK_HISTORY_JUMP_WINDOW_MS = 1000

/**
 * Remembers where the viewer jumped from, so that accidental seeks can be undone and redone.
 * @param {import('./playerContext').PlayerContext & {
 *   miniPlayerButtons: import('./useMiniPlayerButtons').MiniPlayerButtons,
 *   seeking: import('./useSeeking').Seeking,
 *   valueChangePopup: import('./useValueChangePopup').ValueChangePopup,
 * }} options
 */
export function useSeekHistory({
  props,
  emit,
  t,
  video,
  isLive,
  seekingIsPossible,
  getUi,
  miniPlayerButtons,
  seeking,
  valueChangePopup,
}) {
  const seekHistoryEnabled = computed(() => store.getters.getEnableSeekHistory)
  const seekHistoryAvailable = computed(() => seekHistoryEnabled.value && seekingIsPossible.value && !isLive.value && !props.shortsPlayer)
  const seekHistoryKey = computed(() => props.videoId || props.externalUrl)
  // Players showing the same video share its history.
  const seekHistory = computed(() => getSeekHistory(seekHistoryKey.value))
  const seekHistoryChapters = computed(() => props.chapters)

  /**
   * The jump in progress, so that dragging the seek bar or pressing an arrow
   * key repeatedly leaves the starting position only once.
   * @type {{ from: number, recorded: boolean, lastAt: number } | null}
   */
  let seekHistoryJump = null

  watch([seekHistoryKey, seekHistoryEnabled], () => {
    seekHistoryJump = null
  })

  /** @param {import('../../../helpers/player/seekHistory').SeekHistory} history */
  function updateSeekHistory(history) {
    if (seekHistoryKey.value) setSeekHistory(seekHistoryKey.value, history)
  }

  /** @param {number} target */
  function noteSeekHistoryJump(target) {
    const videoElement = video.value
    if (!seekHistoryAvailable.value || !videoElement || !Number.isFinite(target)) return

    const now = performance.now()
    // Holding a seek bar still while dragging continues the same jump.
    if (seekHistoryJump === null ||
      (now - seekHistoryJump.lastAt > SEEK_HISTORY_JUMP_WINDOW_MS && !getUi()?.getControls().isSeeking() && !miniPlayerButtons.mobileMiniBarSeeking.value)) {
      seekHistoryJump = { from: videoElement.currentTime, recorded: false, lastAt: now }
    }
    seekHistoryJump.lastAt = now

    if (!seekHistoryJump.recorded && Math.abs(target - seekHistoryJump.from) >= SEEK_HISTORY_MIN_JUMP_SECONDS) {
      seekHistoryJump.recorded = true
      updateSeekHistory(recordSeekHistoryJump(seekHistory.value, seekHistoryJump.from))
    }
  }

  /** @param {'back' | 'forward'} direction */
  function stepSeekHistory(direction) {
    const back = direction === 'back'
    const icon = back ? 'arrow-rotate-left' : 'redo'
    const step = back
      ? stepSeekHistoryBack(seekHistory.value, video.value.currentTime)
      : stepSeekHistoryForward(seekHistory.value, video.value.currentTime)

    if (!step) {
      valueChangePopup.showValueChange(
        back ? t('Video.Player.Seek History.Nothing to undo') : t('Video.Player.Seek History.Nothing to redo'),
        icon,
        { invertContentOrder: !back }
      )
      return
    }

    updateSeekHistory(step.history)
    seekHistoryJump = null
    seeking.setCurrentTime(step.target)
    // Unlike its other seeks, undoing or redoing is not recorded again, but the viewer chose it
    emit('viewer-seek', step.target)
    valueChangePopup.showValueChange(formatDurationAsTimestamp(step.target), icon, { invertContentOrder: !back })
  }

  /** @param {CustomEvent<number>} event */
  function selectSeekHistoryEntry(event) {
    if (!seeking.canSeek()) return
    // Returning to an entry is a jump of its own, so it can be undone.
    seekHistoryJump = null
    seeking.setCurrentTime(event.detail, true)
  }

  return {
    seekHistoryAvailable,
    seekHistory,
    seekHistoryChapters,
    setSeekHistoryJump: value => { seekHistoryJump = value },
    noteSeekHistoryJump,
    stepSeekHistory,
    selectSeekHistoryEntry,
  }
}

/** @typedef {ReturnType<typeof useSeekHistory>} SeekHistory */
