import { watch } from 'vue'
import { isMostReplayed } from '../../../helpers/player/videoPopularity'
import store from '../../../store/index'

// Match the line-height and vertical padding of .ft-chapter-preview
const CHAPTER_PREVIEW_LINE_HEIGHT = 17
const CHAPTER_PREVIEW_PADDING_BLOCK = 12
const CHAPTER_PREVIEW_GAP = 8

/**
 * The seek bar's tooltip and chapter preview, and what dragging the seek bar does to playback.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackState: import('./playbackState').PlaybackState,
 *   seeking: import('./useSeeking').Seeking,
 *   getSponsorBlockSeekBarTooltipLabel: (hoverTime: number, secondsPerPixel: number) => string,
 *   setSeekHistoryJump: (value: { from: number; recorded: boolean; lastAt: number; } | null) => void,
 * }} options
 */
export function useSeekBarPreview({
  props,
  t,
  container,
  video,
  isActiveTab,
  isLive,
  videoLayoutReady,
  getPlayer,
  getUi,
  playbackState,
  seeking,
  getSponsorBlockSeekBarTooltipLabel,
  setSeekHistoryJump,
}) {
  const seekBarTooltipLabels = new WeakMap()

  /** @type {ResizeObserver | null} */
  let chapterPreviewObserver = null

  /**
   * The title sits inside Shaka's time preview, which moves, shows, and hides it.
   * @param {HTMLElement} timePreview
   */
  function getChapterPreview(timePreview) {
    let chapterPreview = timePreview.querySelector('.ft-chapter-preview')
    if (chapterPreview) return chapterPreview

    chapterPreview = document.createElement('div')
    chapterPreview.className = 'ft-chapter-preview'
    chapterPreview.dir = 'auto'
    timePreview.appendChild(chapterPreview)
    // The filmstrip, the thumbnail, and the player's size decide how much room is above the time.
    chapterPreviewObserver?.disconnect()
    chapterPreviewObserver = new ResizeObserver(fitChapterPreview)
    chapterPreviewObserver.observe(timePreview)
    chapterPreviewObserver.observe(container.value)
    return chapterPreview
  }

  /**
   * The player clips its overflow, so short players get fewer than three lines,
   * and the title overlaps the thumbnail when not even one line fits above it.
   */
  function fitChapterPreview() {
    const chapterPreview = container.value?.querySelector('.ft-chapter-preview')
    if (!chapterPreview) return
    const spaceAbove = chapterPreview.parentElement.getBoundingClientRect().top - container.value.getBoundingClientRect().top - CHAPTER_PREVIEW_GAP - 4
    const oneLineHeight = CHAPTER_PREVIEW_PADDING_BLOCK + CHAPTER_PREVIEW_LINE_HEIGHT
    const lines = Math.max(1, Math.min(3, Math.floor((spaceAbove - CHAPTER_PREVIEW_PADDING_BLOCK) / CHAPTER_PREVIEW_LINE_HEIGHT)))
    chapterPreview.style.setProperty('--ft-chapter-preview-gap', `${CHAPTER_PREVIEW_GAP - Math.max(0, oneLineHeight - spaceAbove)}px`)
    chapterPreview.style.setProperty('--ft-chapter-preview-lines', `${lines}`)
  }

  /**
   * @param {MouseEvent} event
   */
  function handleSeekBarMouseMove(event) {
    // The listener is bound to the seek bar container itself, so there is no
    // need to look it up again on every one of these very frequent events.
    const seekBarContainer = event.currentTarget
    // A drag shows the title for the seek bar's value instead.
    if (!seekBarContainer || !getPlayer() || playbackState.seekBarPointerId !== null) return

    const rect = seekBarContainer.getBoundingClientRect()
    if (rect.width === 0) return
    const { start, end } = getPlayer().seekRange()
    const offsetX = event.clientX - rect.left
    showChapterPreview(seekBarContainer, start + (end - start) * Math.max(0, Math.min(1, offsetX / rect.width)), offsetX, rect.width)
  }

  /**
   * Runs on every move of a drag, so it must not read the layout.
   * @param {HTMLElement} seekBarContainer
   * @param {number} time
   * @param {number} x the preview's center within the seek bar
   * @param {number} barWidth
   */
  function showChapterPreview(seekBarContainer, time, x, barWidth) {
    const timePreview = seekBarContainer.querySelector('.shaka-player-ui-thumbnail-container')
    if (!timePreview || !container.value) return

    const chapter = props.chapters.find((candidate, index) => {
      return time >= candidate.startSeconds &&
        (candidate.endSeconds === null
          ? (index === props.chapters.length - 1 || time < props.chapters[index + 1].startSeconds)
          : time < candidate.endSeconds ||
            (index === props.chapters.length - 1 && time === candidate.endSeconds))
    })

    if (!chapter) {
      const chapterPreview = timePreview.querySelector('.ft-chapter-preview')
      if (chapterPreview) chapterPreview.style.display = 'none'
      return
    }

    const chapterPreview = getChapterPreview(timePreview)
    if (chapterPreview.textContent !== chapter.title) chapterPreview.textContent = chapter.title
    if (chapterPreview.style.display !== '') chapterPreview.style.display = ''
    chapterPreview.style.setProperty('--ft-chapter-preview-x', `${x}px`)
    chapterPreview.style.setProperty('--ft-chapter-preview-bar-width', `${barWidth}px`)
  }

  /**
   * @param {MouseEvent} event
   */
  function handleSeekBarTooltipMouseMove(event) {
    if (!container.value || !getPlayer()) return

    const seekBarContainer = event.currentTarget
    if (!seekBarContainer) return

    const rect = seekBarContainer.getBoundingClientRect()
    if (rect.width === 0) return

    const seekRange = getPlayer().seekRange()
    const duration = seekRange.end - seekRange.start
    if (!Number.isFinite(duration) || duration <= 0) return

    const offsetX = event.clientX - rect.left
    const percentage = Math.max(0, Math.min(1, offsetX / rect.width))
    const hoverTime = seekRange.start + (duration * percentage)
    updateSeekBarTooltip(seekBarContainer, hoverTime, duration / rect.width)
  }

  function handleSeekBarValueChange(event) {
    const seekBarContainer = container.value?.querySelector('.shaka-seek-bar-container')
    if (!seekBarContainer || !getPlayer()) return
    const { time, x, barWidth } = event
    if (barWidth === 0) return
    const { start, end } = getPlayer().seekRange()
    updateSeekBarTooltip(seekBarContainer, time, (end - start) / barWidth)
    showChapterPreview(seekBarContainer, time, x, barWidth)
  }

  /**
   * Shaka previews keyboard seeks on a timer it starts on keydown, replacing the tooltip text.
   * Run after it, so the labels stay.
   * @param {KeyboardEvent} event
   */
  function handleSeekBarKeyDown(event) {
    const seekBarContainer = event.currentTarget.closest('.shaka-seek-bar-container')
    setTimeout(() => {
      const previous = seekBarTooltipLabels.get(seekBarContainer?.querySelector('.shaka-player-ui-thumbnail-time'))
      if (!getPlayer() || !previous) return
      updateSeekBarTooltip(seekBarContainer, Number(event.target.value), previous.secondsPerPixel)
    })
  }

  function updateSeekBarTooltip(seekBarContainer, hoverTime, secondsPerPixel) {
    const thumbnailTime = seekBarContainer.querySelector('.shaka-player-ui-thumbnail-time')
    if (!thumbnailTime) return
    const sponsorBlockLabel = getSponsorBlockSeekBarTooltipLabel(hoverTime, secondsPerPixel)
    const popularityLabel = !store.getters.getHidePopularityGraph && !isLive.value && isMostReplayed(props.popularityMarkers, hoverTime)
      ? t('Video.Player.Most Replayed')
      : ''
    const tooltipLabel = [popularityLabel, sponsorBlockLabel].filter(Boolean).join(' · ')
    const currentText = thumbnailTime.textContent ?? ''
    const previous = seekBarTooltipLabels.get(thumbnailTime)
    // Reuse the base only while our last write remains intact. Shaka may have
    // replaced it with a new timestamp and chapter title between updates.
    const baseText = previous?.text === currentText ? previous.baseText : currentText
    const text = tooltipLabel ? `${baseText} · ${tooltipLabel}` : baseText
    if (text !== currentText) thumbnailTime.textContent = text
    seekBarTooltipLabels.set(thumbnailTime, { baseText, text, hoverTime, secondsPerPixel })
  }

  function handleSeekBarInput(event) {
    // Keys that move the bar send an input event. Others, such as a held seek
    // shortcut while the bar has the focus, keep adding up.
    if (event.type === 'keydown') return
    playbackState.accumulatedSeekSeconds = 0
    seeking.pendingSeek.value = null
    if (event.type === 'pointerdown') return
    if (!event.target.matches('.shaka-seek-bar') || event.target.disabled) return
    // Shaka's range control writes currentTime directly. A newer timeline
    // action must supersede a chapter seek queued before metadata was ready.
    seeking.rememberSeekPosition(Number(event.target.value), true)
  }

  /** @type {HTMLInputElement | null} */
  let draggedSeekBar = null

  /**
   * Follows a drag of the seek bar. Shaka captures the pointer for the bar, so
   * the bar gets every event of the drag, and Shaka has set its value by then.
   * @param {PointerEvent | FocusEvent} event
   */
  function handleSeekBarDrag(event) {
    const seekBar = event.currentTarget
    if (event.type === 'pointerdown') {
      // Shaka only starts dragging then too
      if (seekBar.disabled || event.button !== 0 || playbackState.seekBarPointerId !== null || !getUi().getControls().isOpaque()) return
      playbackState.seekBarPointerId = event.pointerId
      draggedSeekBar = seekBar
      setSeekHistoryJump(null)
      // Shaka pauses while scrubbing, which cancels native autoplay before
      // the first frame. Remember that intent until the interaction ends.
      playbackState.resumeAutoplayAfterSeek = video.value.autoplay && !videoLayoutReady.value && !playbackState.initialAutoplayCanceled
    } else if (event.type === 'blur' ? playbackState.seekBarPointerId === null : event.pointerId !== playbackState.seekBarPointerId) {
      // Leaving the bar without scrubbing it, such as when the D-pad moves on during a held seek, keeps that seek.
      return
    }
    playbackState.accumulatedSeekSeconds = 0
    seeking.pendingSeek.value = null
    seeking.rememberSeekPosition(Number(seekBar.value), true)
    if (event.type !== 'pointerdown' && event.type !== 'pointermove') {
      playbackState.seekBarPointerId = null
      restoreSeekAutoplay()
    }
  }

  function restoreSeekAutoplay() {
    const shouldResume = playbackState.resumeAutoplayAfterSeek
    playbackState.resumeAutoplayAfterSeek = false
    const mediaElement = video.value
    if (shouldResume && !playbackState.initialAutoplayCanceled && mediaElement?.autoplay && mediaElement.paused) {
      mediaElement.play().catch(() => {})
    }
  }

  function endSeekBarDrag() {
    if (playbackState.seekBarPointerId === null) return
    // End Shaka's drag even when the release happens outside the window or tab.
    container.value?.querySelector('.shaka-seek-bar')?.blur()
  }

  // Shaka pauses during a drag. Resume before the mini player looks for a video
  // that still plays, or leaving the tab pauses this one for good.
  watch(isActiveTab, active => {
    if (!active) endSeekBarDrag()
  }, { flush: 'sync' })

  function setupChapterPreview() {
    if (!container.value) return

    const seekBarContainer = container.value.querySelector('.shaka-seek-bar-container')
    if (!seekBarContainer) return

    for (const event of ['pointerdown', 'keydown', 'input']) {
      seekBarContainer.removeEventListener(event, handleSeekBarInput, true)
      seekBarContainer.addEventListener(event, handleSeekBarInput, true)
    }
    const seekBar = seekBarContainer.querySelector('.shaka-seek-bar')
    // Rebuilt controls ended the drag of their previous bar, see SeekPreviewBar.release().
    if (playbackState.seekBarPointerId !== null && draggedSeekBar !== seekBar) {
      playbackState.seekBarPointerId = null
      restoreSeekAutoplay()
    }
    if (seekBar) {
      // Run after Shaka updates its value; it stops propagation for these events.
      for (const event of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
        seekBar.removeEventListener(event, handleSeekBarDrag)
        seekBar.addEventListener(event, handleSeekBarDrag)
      }
    }
    seekBarContainer.removeEventListener('mousemove', handleSeekBarMouseMove)
    seekBarContainer.addEventListener('mousemove', handleSeekBarMouseMove)
  }

  function setupSeekBarTooltip() {
    if (!container.value) return

    const seekBarContainer = container.value.querySelector('.shaka-seek-bar-container')
    if (!seekBarContainer) return

    seekBarContainer.removeEventListener('mousemove', handleSeekBarTooltipMouseMove)
    seekBarContainer.addEventListener('mousemove', handleSeekBarTooltipMouseMove)
    const seekBar = seekBarContainer.querySelector('.shaka-seek-bar')
    seekBar?.removeEventListener('keydown', handleSeekBarKeyDown)
    seekBar?.addEventListener('keydown', handleSeekBarKeyDown)
    const controls = getUi().getControls()
    controls.removeEventListener('seekbarvaluechange', handleSeekBarValueChange)
    controls.addEventListener('seekbarvaluechange', handleSeekBarValueChange)
  }

  function releaseChapterPreview() {
    chapterPreviewObserver?.disconnect()
    chapterPreviewObserver = null
  }

  return {
    seekBarTooltipLabels,
    fitChapterPreview,
    updateSeekBarTooltip,
    endSeekBarDrag,
    setupChapterPreview,
    setupSeekBarTooltip,
    releaseChapterPreview,
  }
}

/** @typedef {ReturnType<typeof useSeekBarPreview>} SeekBarPreview */
