import { computed, watch } from 'vue'
import store from '../../../store/index'
import { useIncognitoTab } from '../../../tabs/TabContext'
import { getExternalMediaHistoryId } from '../../../helpers/externalMediaHistory'
import { formatDurationAsTimestamp } from '../../../helpers/utils'
import {
  SEEK_HISTORY_MIN_JUMP_SECONDS,
  forgetSeekHistories,
  getIncognitoSeekHistoryKey,
  getSeekHistory,
  recordSeekHistoryJump,
  setSeekHistory,
  stepSeekHistoryBack,
  stepSeekHistoryForward,
} from '../../../helpers/player/seekHistory'

/** Seeks closer together than this, such as repeated arrow key presses, form one jump. */
const SEEK_HISTORY_JUMP_WINDOW_MS = 1000
/** Places left sooner than this were only passed while searching. */
const SEEK_HISTORY_MIN_STAY_MS = 5000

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
  tabId,
  mediaKey,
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
  const isIncognitoTab = useIncognitoTab()
  // The video's ID in the watch history, whose removals forget its seek history too.
  // That of an incognito tab, which adds nothing to the watch history, ends with the tab.
  const historyKey = computed(() => {
    const id = getExternalMediaHistoryId(mediaKey.value) ?? mediaKey.value
    return id && isIncognitoTab.value ? getIncognitoSeekHistoryKey(tabId, id) : id
  })
  // Players showing the same video share its history.
  const seekHistory = computed(() => getSeekHistory(historyKey.value))
  const seekHistoryChapters = computed(() => props.chapters)

  /**
   * The jump in progress, so that dragging the seek bar or pressing an arrow
   * key repeatedly leaves the starting position only once.
   * @type {{ from: number, landed: number, recorded: boolean, lastAt: number } | null}
   */
  let seekHistoryJump = null
  /** When the last jump landed, or `null` while the viewer is where the video opened. */
  let arrivedAt = null

  watch(seekHistoryEnabled, () => {
    seekHistoryJump = null
  })
  // Forgotten from anywhere, even in the middle of a jump, which then counts as a new one.
  watch(seekHistory, history => {
    if (history.entries.length === 0) seekHistoryJump = null
  })

  /** @param {import('../../../helpers/player/seekHistory').SeekHistory} history */
  function updateSeekHistory(history) {
    if (historyKey.value) setSeekHistory(historyKey.value, history)
  }

  /** @param {number} now */
  function hasStayed(now) {
    return arrivedAt === null || now - arrivedAt >= SEEK_HISTORY_MIN_STAY_MS
  }

  /** @param {number} target */
  function noteSeekHistoryJump(target) {
    const videoElement = video.value
    if (!seekHistoryAvailable.value || !videoElement || !Number.isFinite(target)) return

    const now = performance.now()
    // Holding a seek bar still while dragging continues the same jump.
    if (seekHistoryJump === null ||
      (now - seekHistoryJump.lastAt > SEEK_HISTORY_JUMP_WINDOW_MS && !getUi()?.getControls().isSeeking() && !miniPlayerButtons.mobileMiniBarSeeking.value)) {
      const from = videoElement.currentTime
      seekHistoryJump = { from, landed: from, recorded: false, lastAt: now }
    }
    seekHistoryJump.lastAt = now

    if (!seekHistoryJump.recorded && Math.abs(target - seekHistoryJump.from) >= SEEK_HISTORY_MIN_JUMP_SECONDS) {
      seekHistoryJump.recorded = true
      updateSeekHistory(recordSeekHistoryJump(seekHistory.value, seekHistoryJump.from, hasStayed(now)))
    }
    // Shorter seeks only adjust the position, so the viewer is still at the same place.
    if (Math.abs(target - seekHistoryJump.landed) >= SEEK_HISTORY_MIN_JUMP_SECONDS) {
      seekHistoryJump.landed = target
      arrivedAt = now
    }
  }

  /** @param {'back' | 'forward'} direction */
  function stepSeekHistory(direction) {
    const back = direction === 'back'
    const icon = back ? 'arrow-rotate-left' : 'redo'
    const now = performance.now()
    const step = back
      ? stepSeekHistoryBack(seekHistory.value, video.value.currentTime, hasStayed(now))
      : stepSeekHistoryForward(seekHistory.value, video.value.currentTime, hasStayed(now))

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
    if (Math.abs(step.target - video.value.currentTime) >= SEEK_HISTORY_MIN_JUMP_SECONDS) arrivedAt = now
    seeking.setCurrentTime(step.target)
    // Unlike its other seeks, undoing or redoing is not recorded again, but the viewer chose it
    emit('viewer-seek', step.target)
    valueChangePopup.showValueChange(formatDurationAsTimestamp(step.target), icon, { invertContentOrder: !back })
  }

  /** @param {number} position */
  function selectSeekHistoryEntry(position) {
    if (!seeking.canSeek()) return
    // Returning to an entry is a jump of its own, so it can be undone.
    seekHistoryJump = null
    seeking.setCurrentTime(position, true)
  }

  function forgetSeekHistory() {
    forgetSeekHistories([historyKey.value])
  }

  return {
    seekHistoryAvailable,
    seekHistory,
    seekHistoryChapters,
    setSeekHistoryJump: value => { seekHistoryJump = value },
    noteSeekHistoryJump,
    stepSeekHistory,
    selectSeekHistoryEntry,
    forgetSeekHistory,
  }
}

/** @typedef {ReturnType<typeof useSeekHistory>} SeekHistory */
