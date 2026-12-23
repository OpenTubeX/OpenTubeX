import { computed, onBeforeUnmount, watch } from 'vue'
import store from '../../../store/index'
import { AB_REPEAT_VALUE_CHANGE_ICON } from './useAbRepeat'

/**
 * Repeats a single chapter through A-B repeat.
 * @param {import('./playerContext').PlayerContext & {
 *   abRepeat: ReturnType<typeof import('./useAbRepeat').useAbRepeat>,
 *   valueChangePopup: import('./useValueChangePopup').ValueChangePopup,
 *   setCurrentTime: (time: number, recordSeekHistory?: boolean) => void,
 * }} options
 */
export function useChapterLoop({
  props,
  emit,
  t,
  video,
  isLive,
  abRepeat,
  valueChangePopup,
  setCurrentTime,
}) {
  /**
   * @param {number} index
   * @returns {{ start: number, end: number } | null}
   */
  function getChapterLoopRange(index) {
    const chapter = props.chapters[index]
    // Without the media duration, the end can't be clamped to it.
    if (!chapter || !Number.isFinite(abRepeat.abRepeatDuration.value)) return null

    const nextStart = props.chapters[index + 1]?.startSeconds
    let end = chapter.endSeconds > chapter.startSeconds ? chapter.endSeconds : (nextStart ?? abRepeat.abRepeatDuration.value)
    // The listed video length can exceed the media duration by a fraction of a second.
    end = Math.min(end, abRepeat.abRepeatDuration.value)
    return end > chapter.startSeconds ? { start: chapter.startSeconds, end } : null
  }

  /** The chapter that A-B repeat currently loops, -1 for none, or null when chapters can't be looped. */
  const loopedChapterIndex = computed(() => {
    if (store.getters.getDisableAbRepeat || isLive.value || props.chapters.length === 0) return null
    if (!abRepeat.abRepeatEnabled.value || !abRepeat.abRepeatAvailable.value) return -1

    return props.chapters.findIndex((_chapter, index) => {
      const range = getChapterLoopRange(index)
      return range?.start === abRepeat.abRepeatStart.value && range.end === abRepeat.abRepeatEnd.value
    })
  })

  watch(loopedChapterIndex, index => emit('looped-chapter-change', index), { immediate: true })
  onBeforeUnmount(() => emit('looped-chapter-change', null))

  /** @param {number} index */
  function toggleChapterLoop(index) {
    if (loopedChapterIndex.value === index) {
      abRepeat.clearAbRepeat()
      valueChangePopup.showValueChange(t('Chapters.Chapter Loop Stopped'), AB_REPEAT_VALUE_CHANGE_ICON)
      return
    }

    const range = getChapterLoopRange(index)
    if (loopedChapterIndex.value === null || !range) return

    // Jump before applying the range, which would otherwise move playback there
    // as an automatic repeat that seek history skips.
    const currentTime = video.value?.currentTime
    if (!(currentTime >= range.start && currentTime < range.end)) {
      setCurrentTime(range.start, true)
    }
    if (!abRepeat.setAbRepeatRange(range.start, range.end)) return
    valueChangePopup.showValueChange(t('Chapters.Looping Chapter', { chapter: props.chapters[index].title }), AB_REPEAT_VALUE_CHANGE_ICON)
  }

  return { loopedChapterIndex, toggleChapterLoop }
}

/** @typedef {ReturnType<typeof useChapterLoop>} ChapterLoop */
