// @ts-check
import { nextTick, onBeforeUnmount, reactive, watch } from 'vue'
import {
  createDockedPanelMemory,
  DOCKED_PANEL_CLOSE_ORDER,
  DOCKED_PANEL_RESTORE_ORDER,
  DOCKED_PANELS,
} from './dockedPanels'

/** @typedef {import('./dockedPanels').DockedPanel} DockedPanel */
/** @typedef {import('./dockedPanels').PageDockedPanel} PageDockedPanel */
/**
 * @typedef {{ panel: PageDockedPanel, open: boolean, target: HTMLElement | null, presentationActive: boolean }} DockPanelChange
 * `target` is the element the page teleports the panel's content into.
 */

const PAGE_DOCKED_PANELS = /** @type {PageDockedPanel[]} */ (Object.keys(DOCKED_PANELS))

/**
 * The docks beside the video in fullscreen and full window whose content the
 * page provides: whether each is shown and the element its content goes into,
 * which the page learns from `dock-panel-change` events, and which of them
 * reopen the next time the player enters fullscreen or full window.
 * @param {{
 *   props: Record<string, any>,
 *   emit: (event: 'dock-panel-change', change: DockPanelChange) => void,
 *   isPresentationActive: () => boolean,
 *   presentationModeChanging: import('vue').Ref<boolean>,
 *   chapters: { shown: () => boolean, set: (open: boolean) => void },
 *   expandDock: (panel: PageDockedPanel) => void,
 * }} options `chapters` is the chapters dock, which the player fills itself
 */
export function useDockedPanels({ props, emit, isPresentationActive, presentationModeChanging, chapters, expandDock }) {
  /** @type {Record<PageDockedPanel, { shown: boolean, target: HTMLElement | null }>} */
  const dockedPanels = reactive(/** @type {any} */ (Object.fromEntries(PAGE_DOCKED_PANELS.map(panel => [panel, { shown: false, target: null }]))))
  // One function per dock, so rendering the player doesn't replace its template ref.
  /** @type {Record<PageDockedPanel, (element: HTMLElement | null) => void>} */
  const dockedPanelTargetRefs = /** @type {any} */ (Object.fromEntries(PAGE_DOCKED_PANELS.map(panel => [
    panel,
    (/** @type {HTMLElement | null} */ element) => { dockedPanels[panel].target = element },
  ])))
  const dockedPanelMemory = createDockedPanelMemory(props.startWithDockedPanels)

  /** @type {Map<PageDockedPanel, { change: DockPanelChange, cancelled: boolean }>} */
  const pendingDockPanelCloses = new Map()
  let unmountingDockPanels = false

  /**
   * Reports a dock change to the page, which teleports the dock's content. A
   * closing dock reports only after it has slid out, so its content leaves with
   * it instead of emptying the panel at the start of the slide.
   * @param {DockPanelChange} change
   */
  async function emitDockPanelChange(change) {
    const pending = pendingDockPanelCloses.get(change.panel)
    if (pending) {
      pending.cancelled = true
      pendingDockPanelCloses.delete(change.panel)
    }

    if (change.open || !change.target || presentationModeChanging.value || unmountingDockPanels ||
      !change.presentationActive) {
      emit('dock-panel-change', change)
      return
    }

    const close = { change, cancelled: false }
    pendingDockPanelCloses.set(change.panel, close)
    await nextTick()
    const slides = change.target.closest('aside')?.getAnimations()
      .filter(animation => animation instanceof CSSTransition && animation.transitionProperty === 'transform') ?? []
    await Promise.allSettled(slides.map(animation => animation.finished))
    if (close.cancelled) return
    pendingDockPanelCloses.delete(change.panel)
    emit('dock-panel-change', change)
  }

  // Registered before the player's teardown, so the docks it closes report at
  // once instead of after a slide that outlives the player.
  onBeforeUnmount(() => {
    unmountingDockPanels = true
    for (const close of pendingDockPanelCloses.values()) {
      close.cancelled = true
      emit('dock-panel-change', close.change)
    }
    pendingDockPanelCloses.clear()
  })

  /**
   * Opens a dock, if the player is in fullscreen or full window and has
   * content for it, or closes it.
   * @param {PageDockedPanel} panel
   * @param {boolean} shouldOpen
   */
  function setDockedPanel(panel, shouldOpen) {
    const presentationActive = isPresentationActive()
    const open = Boolean(shouldOpen && DOCKED_PANELS[panel].available(props) && presentationActive)
    dockedPanels[panel].shown = open
    emitDockPanelChange({ panel, open, target: dockedPanels[panel].target, presentationActive })
  }

  /** @param {PageDockedPanel} panel */
  function closeDockedPanel(panel) {
    setDockedPanel(panel, false)
  }

  /**
   * @param {DockedPanel} panel
   * @param {boolean} open
   */
  function setAnyDockedPanel(panel, open) {
    if (panel === 'chapters') chapters.set(open)
    else setDockedPanel(panel, open)
  }

  /** Closes the transcript dock, which then stays closed in the next fullscreen. */
  function dismissFullscreenTranscript() {
    dockedPanelMemory.set('transcript', false)
    closeDockedPanel('transcript')
  }

  /**
   * Reopens a dock that is still sliding out, which the page still reports as
   * open, so a toggle on the page reopens it instead of closing it again.
   * @param {PageDockedPanel} panel
   * @returns {boolean} whether the dock was closing
   */
  function reopenClosingDockPanel(panel) {
    if (!pendingDockPanelCloses.has(panel)) return false
    expandDock(panel)
    setDockedPanel(panel, true)
    return true
  }

  function rememberAndCloseDockedPanels() {
    for (const panel of DOCKED_PANEL_CLOSE_ORDER) {
      dockedPanelMemory.set(panel, dockedPanels[panel].shown)
    }
    for (const panel of DOCKED_PANEL_CLOSE_ORDER) {
      closeDockedPanel(panel)
    }
  }

  function restoreDockedPanels() {
    if (!isPresentationActive()) return

    for (const panel of DOCKED_PANEL_RESTORE_ORDER) {
      if (dockedPanelMemory.take(panel)) setAnyDockedPanel(panel, true)
    }
  }

  function closeAllDockedPanels() {
    for (const panel of DOCKED_PANEL_RESTORE_ORDER) setAnyDockedPanel(panel, false)
  }

  /**
   * The open panels that the next video's player reopens. The transcript and
   * SponsorBlock panels stay closed for the next video.
   * @returns {DockedPanel[]}
   */
  function getDockedPanelsForNextVideo() {
    return DOCKED_PANEL_RESTORE_ORDER.filter(panel => panel !== 'transcript' && panel !== 'sponsorBlock' &&
      (panel === 'chapters' ? chapters.shown() : dockedPanels[panel].shown))
  }

  for (const panel of PAGE_DOCKED_PANELS) {
    const { available, forgetWhenUnavailable } = DOCKED_PANELS[panel]
    watch(() => available(props), isAvailable => {
      if (isAvailable) return
      if (forgetWhenUnavailable) dockedPanelMemory.set(panel, false)
      if (dockedPanels[panel].shown) closeDockedPanel(panel)
    })
  }

  return {
    closeAllDockedPanels,
    closeDockedPanel,
    dismissFullscreenTranscript,
    dockedPanelMemory,
    dockedPanels,
    dockedPanelTargetRefs,
    getDockedPanelsForNextVideo,
    rememberAndCloseDockedPanels,
    reopenClosingDockPanel,
    restoreDockedPanels,
    setDockedPanel,
  }
}
