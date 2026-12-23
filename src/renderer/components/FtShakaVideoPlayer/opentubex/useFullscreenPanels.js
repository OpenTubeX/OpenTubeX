import { isComposingKey } from '../../../helpers/imeComposition'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { usePhoneLayout } from '../../../composables/usePhoneLayout'
import { useScrollClamp } from '../../../composables/useScrollClamp'
import { CHAPTERS_DOCK, DOCKED_PANELS } from './dockedPanels'
import { useDockedPanels } from './useDockedPanels'
import { useFullscreenDocks } from './useFullscreenDocks'

/**
 * Escape closes a dock or overlay, unless it cancels text that an input method
 * composes in one of its fields.
 * @param {KeyboardEvent} event
 * @param {() => void} close
 */
export function closeOnEscape(event, close) {
  if (isComposingKey(event)) return
  event.preventDefault()
  close()
}

/**
 * The panels that open next to the video in full screen and full window, such as the chapters, the transcript and the comments.
 * @param {import('./playerContext').PlayerContext & {
 *   chaptersOverlay: import('./useChaptersOverlay').ChaptersOverlay,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   shortsControls: import('./useShortsControls').ShortsControls,
 *   mirrorVideo: import('vue').ComputedRef<any>,
 * }} options
 */
export function useFullscreenPanels({
  props,
  emit,
  t,
  events,
  container,
  video,
  chaptersOverlay,
  presentation,
  shortsControls,
  mirrorVideo,
}) {
  const fullscreenActionsElement = shallowRef(null)
  const fullscreenActionsContent = shallowRef(null)
  const fullscreenActionsBlockSize = ref(50)

  watch(fullscreenActionsElement, (element, _previous, onCleanup) => {
    if (!element) return
    const observer = new ResizeObserver(entries => {
      fullscreenActionsBlockSize.value = entries[0].borderBoxSize[0].blockSize
    })
    observer.observe(element)
    onCleanup(() => observer.disconnect())
  })
  useScrollClamp(fullscreenActionsElement, fullscreenActionsContent)

  // While switching presentation mode (fullscreen/full window) the side
  // panel transitions would run on top of the container resize and produce
  // odd combined motion, so they are suppressed for the switch duration.
  const presentationModeChanging = ref(false)
  /** @type {number|null} */
  let presentationModeChangingTimeout = null

  function suppressPanelTransitions(duration) {
    presentationModeChanging.value = true

    if (presentationModeChangingTimeout !== null) {
      clearTimeout(presentationModeChangingTimeout)
    }

    presentationModeChangingTimeout = window.setTimeout(() => {
      presentationModeChangingTimeout = null
      presentationModeChanging.value = false
    }, duration)
  }
  const panels = useDockedPanels({
    props,
    emit,
    isPresentationActive: presentation.isFullscreenOrFullWindow,
    presentationModeChanging,
    chapters: {
      shown: () => chaptersOverlay.showChaptersOverlay.value,
      set: open => events.dispatchEvent(new CustomEvent('setChaptersOverlay', {
        detail: open && props.chapters.length > 0
      })),
    },
    expandDock: panel => expandCollapsedFullscreenDock(panel),
  })
  const { closeDockedPanel, dockedPanelMemory, dockedPanels, setDockedPanel } = panels
  const dockedPanelClasses = computed(() => Object.fromEntries(Object.entries(dockedPanels)
    .map(([panel, { shown }]) => [`${DOCKED_PANELS[panel].className}Open`, shown])))
  const fullscreenDockOpen = computed(() => Object.values(dockedPanels).some(panel => panel.shown) ||
    isFullscreenDockOpen('chapters'))
  const docks = useFullscreenDocks({
    container,
    video,
    actionDock: fullscreenActionsElement,
    fullscreenDockOpen,
    isFullscreenDockOpen,
    isFullscreen: presentation.isFullscreen,
    isFullWindow: () => presentation.fullWindowEnabled.value,
    isMirrored: () => mirrorVideo.value,
    isPortraitLayout: () => portraitFullscreenDocks.value,
    presentationModeChanging,
  })
  const { expandCollapsedFullscreenDock, fullscreenDockOrder } = docks

  function isFullscreenDockOpen(dock) {
    return dock === 'chapters'
      ? chaptersOverlay.showChaptersOverlay.value && props.chapters.length > 0
      : dockedPanels[dock]?.shown ?? false
  }

  const portraitLayout = usePhoneLayout('(orientation: portrait)')
  const portraitFullscreenDocks = computed(() => portraitLayout.value && presentation.fullscreenOrFullWindow.value)
  const activePortraitDock = ref(null)
  const fullscreenDockTitle = computed(() => {
    const dock = activePortraitDock.value
    if (!dock) return ''
    return (dock === 'chapters' ? CHAPTERS_DOCK : DOCKED_PANELS[dock]).title(t)
  })
  /** @param {import('./dockedPanels').DockedPanel} dock */
  function closeFullscreenDock(dock) {
    if (dock === 'chapters') chaptersOverlay.closeChaptersOverlay()
    else closeDockedPanel(dock)
  }
  function closePortraitFullscreenDock() {
    if (activePortraitDock.value) closeFullscreenDock(activePortraitDock.value)
  }
  watch(() => [portraitFullscreenDocks.value, ...fullscreenDockOrder.filter(isFullscreenDockOpen)], ([portrait, ...open], previous = []) => {
    if (!portrait) return
    const newlyOpened = open.find(dock => !previous.slice(1).includes(dock))
    activePortraitDock.value = newlyOpened ?? (open.includes(activePortraitDock.value) ? activePortraitDock.value : open[0]) ?? null
    for (const dock of open) {
      if (dock !== activePortraitDock.value) closeFullscreenDock(dock)
    }
  })
  watch(activePortraitDock, async dock => {
    if (!dock) return
    await nextTick()
    if (portraitFullscreenDocks.value && activePortraitDock.value === dock) {
      const overlay = dock === 'chapters'
        ? chaptersOverlay.chapterOverlay.value
        : container.value?.querySelector('.fullscreenDockSheet > .open')
      overlay?.focus({ preventScroll: true })
    }
  })

  /** @param {import('./dockedPanels').PageDockedPanel} panel */
  function toggleDockedPanel(panel) {
    setDockedPanel(panel, !dockedPanels[panel].shown)
  }

  function toggleFullscreenTranscript() {
    if (props.shortsPhonePanels) {
      shortsControls.requestShortsPhonePanel('transcript')
      return
    }
    const shouldOpen = !dockedPanels.transcript.shown

    if (shouldOpen !== props.transcriptOpen) {
      emit('toggle-transcript')
    }
    setDockedPanel('transcript', shouldOpen)
  }

  watch(() => props.shortsMetadataOpen, open => {
    if (!props.shortsPlayer || props.shortsPhonePanels) {
      return
    }

    if (presentation.isFullscreenOrFullWindow()) {
      if (open) expandCollapsedFullscreenDock('metadata')
      setDockedPanel('metadata', open)
    } else {
      dockedPanelMemory.set('metadata', open)
    }
  }, { immediate: true })

  return {
    ...panels,
    ...docks,
    fullscreenActionsElement,
    fullscreenActionsContent,
    fullscreenActionsBlockSize,
    presentationModeChanging,
    suppressPanelTransitions,
    dockedPanelClasses,
    fullscreenDockOpen,
    portraitFullscreenDocks,
    fullscreenDockTitle,
    closePortraitFullscreenDock,
    toggleDockedPanel,
    toggleFullscreenTranscript,
  }
}

/** @typedef {ReturnType<typeof useFullscreenPanels>} FullscreenPanels */
