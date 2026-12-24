import { nextTick, ref, shallowRef, watch } from 'vue'
import { copyToClipboard } from '../../../helpers/utils'
import { appendTimestamp, getYoutubeVideoShareUrl } from '../../../helpers/share'

/**
 * Opens and closes the chapter list over the video, and seeks to or copies a chapter from it.
 * @param {import('./playerContext').PlayerContext & {
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   loadChapterThumbnails: () => Promise<void>,
 *   refreshChapterMarkers: () => void,
 *   requestShortsPhonePanel: (panel: any) => void,
 *   setCurrentTime: (time: number, recordSeekHistory?: boolean) => void,
 * }} options
 */
export function useChaptersOverlay({
  props,
  emit,
  t,
  events,
  hasLoaded,
  getUi,
  presentation,
  loadChapterThumbnails,
  refreshChapterMarkers,
  requestShortsPhonePanel,
  setCurrentTime,
}) {
  const chapterOverlay = shallowRef(null)
  const showChaptersOverlay = ref(false)

  let syncingChapterOverlayButton = false

  function closeChaptersOverlay() {
    showChaptersOverlay.value = false
    events.dispatchEvent(new CustomEvent('setChaptersOverlay', {
      detail: false
    }))
  }

  function syncChapterOverlayButton() {
    syncingChapterOverlayButton = true
    events.dispatchEvent(new CustomEvent('setChaptersOverlay', {
      detail: presentation.isFullscreenOrFullWindow()
        ? showChaptersOverlay.value
        : props.sidebarChaptersOpen
    }))
    syncingChapterOverlayButton = false
  }

  /**
   * @param {number} startSeconds
   */
  function selectOverlayChapter(startSeconds) {
    setCurrentTime(startSeconds, true)
  }

  /**
   * @param {number} startSeconds
   */
  function copyChapterTimestamp(startSeconds) {
    const videoUrl = appendTimestamp(props.externalUrl || getYoutubeVideoShareUrl(props.videoId), Math.floor(startSeconds))

    copyToClipboard(videoUrl, {
      messageOnSuccess: t('Share.Timestamp Link Copied')
    })
  }

  watch(() => props.chapters, (chapters) => {
    if (chapters.length === 0) {
      closeChaptersOverlay()
    }
    if (hasLoaded.value) {
      // Chapters no longer rebuild the controls, so redraw their markers here.
      refreshChapterMarkers()
      loadChapterThumbnails()
    }
  })

  /** @param {CustomEvent} event */
  function handleSetChaptersOverlay(event) {
    if (syncingChapterOverlayButton) {
      return
    }

    const shouldOpen = event.detail && props.chapters.length > 0
    if (shouldOpen && props.shortsPhonePanels) {
      requestShortsPhonePanel('chapters')
      return
    }

    if (!presentation.isFullscreenOrFullWindow()) {
      if (shouldOpen) getUi()?.getControls().hideSettingsMenus()
      emit('chapters-overlay-change', shouldOpen)
      return
    }

    showChaptersOverlay.value = shouldOpen

    if (shouldOpen) {
      getUi()?.getControls().hideSettingsMenus()
      nextTick(() => chapterOverlay.value?.focus({ preventScroll: true }))
    }
  }

  // From the start, as a video that starts in full window reopens the panel
  // before the controls are built.
  events.addEventListener('setChaptersOverlay', handleSetChaptersOverlay)

  watch(() => props.sidebarChaptersOpen, () => {
    if (!presentation.isFullscreenOrFullWindow()) {
      syncChapterOverlayButton()
    }
  })

  return {
    chapterOverlay,
    showChaptersOverlay,
    closeChaptersOverlay,
    syncChapterOverlayButton,
    selectOverlayChapter,
    copyChapterTimestamp,
  }
}

/** @typedef {ReturnType<typeof useChaptersOverlay>} ChaptersOverlay */
