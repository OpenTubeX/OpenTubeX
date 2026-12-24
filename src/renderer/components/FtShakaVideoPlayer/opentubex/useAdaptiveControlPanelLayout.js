import { usesMobilePlayer } from '../../../helpers/mobilePlayer'
import { clampOverlayScrollLeft } from '../../../helpers/overlayScrollbars'
import { isRendered } from '../../../helpers/rendered'

/**
 * OpenTubeX's control bar decoration and adaptive layout: groups the volume and time controls,
 * adds the glass backgrounds, and applies compact modes in priority order while the bar overflows.
 *
 * @param {{
 *   container: import('vue').Ref<HTMLElement | null>,
 *   events: EventTarget,
 *   isActiveTab: import('vue').Ref<boolean>,
 *   scrollMiniPlayerActive: import('vue').Ref<boolean>,
 *   scrollMiniPlayerAnimating: import('vue').Ref<boolean>,
 *   scrollMiniPlayerDragStyle: import('vue').Ref<object | null>
 * }} options
 */
export function useAdaptiveControlPanelLayout({
  container,
  events,
  isActiveTab,
  scrollMiniPlayerActive,
  scrollMiniPlayerAnimating,
  scrollMiniPlayerDragStyle,
}) {
  /** @type {ResizeObserver|null} */
  let controlPanelResizeObserver = null

  /** @type {MutationObserver|null} */
  let controlPanelMutationObserver = null

  /** @type {AbortController|null} */
  let volumePointerListeners = null

  /** @type {number|null} */
  let controlPanelLayoutFrame = null
  /** @type {(() => void)|null} */
  let runControlPanelLayout = null

  // Whether the scheduled layout must measure again, rather than only check
  // that the panel's new size still fits the current compact modes.
  let controlPanelMeasurementPending = false

  // The panel's width at the last measurement, where every less compact
  // layout overflowed.
  let measuredControlPanelWidth = 0
  // When only `ft-controls-stack-times` can compact the panel, remember the
  // uncompacted content width so widening/narrowing avoids cloning the panel.
  let uncompactedContentWidth = 0

  const controlPanelCompactClasses = [
    'ft-controls-hide-highlight-label',
    'ft-controls-compact-chapters',
    'ft-controls-stack-times',
    'ft-controls-tighten-times',
    'ft-controls-overflow-pip',
    'ft-controls-overflow-captions',
    'ft-controls-overflow-rotate',
    'ft-controls-overflow-marker'
  ]

  /**
   * How much wider the time display gets once the position has as many digits
   * as the duration, in visual pixels. Counting it from the start keeps the
   * layout from changing when playback reaches 10:00 or 1:00:00.
   * @param {HTMLElement} controlPanel
   */
  function measureTimeGrowth(controlPanel) {
    const range = document.createRange()
    const widths = []
    const fullWidths = []

    for (const time of controlPanel.querySelectorAll('.ft-time-display-group > .shaka-current-time:not(.shaka-hidden)')) {
      const width = time.getBoundingClientRect().width
      let growth = 0
      const text = time.firstChild
      const match = text instanceof Text ? /([\d:]+) \/ ([\d:]+)/.exec(text.data) : null
      if (match && match[1].length < match[2].length) {
        const [position, duration] = [match.index, match.index + match[0].length - match[2].length].map((start, index) => {
          range.setStart(text, start)
          range.setEnd(text, start + match[index + 1].length)
          return range.getBoundingClientRect().width
        })
        growth = Math.max(0, duration - position)
      }
      widths.push(width)
      fullWidths.push(width + growth)
    }

    const total = controlPanel.classList.contains('ft-controls-stack-times')
      ? values => Math.max(0, ...values)
      : values => values.reduce((sum, value) => sum + value, 0)
    return total(fullWidths) - total(widths)
  }

  /**
   * @param {HTMLElement} controlPanel
   * @returns {{ overflows: boolean, contentWidth: number }}
   */
  function measurePanelOverflow(controlPanel) {
    let contentWidth = measureTimeGrowth(controlPanel)
    let crossesPanelEdge = false
    const controlPanelBounds = controlPanel.getBoundingClientRect()
    // Full-window transitions scale the player container. Keep margins in
    // the same visual coordinate space as the bounding rectangles so a
    // measurement during the animation does not leave the compact layout
    // enabled after the transition.
    const inlineScale = controlPanel.clientWidth > 0
      ? controlPanelBounds.width / controlPanel.clientWidth
      : 1

    for (const child of controlPanel.children) {
      if (!(child instanceof HTMLElement) || child.hidden ||
        child.classList.contains('shaka-hidden') ||
        child.classList.contains('ft-right-control-glass')) {
        continue
      }

      const style = window.getComputedStyle(child)
      if (style.display === 'none' || style.position === 'absolute') {
        continue
      }

      const childBounds = child.getBoundingClientRect()
      crossesPanelEdge ||= childBounds.left < controlPanelBounds.left - 1 ||
        childBounds.right > controlPanelBounds.right + 1

      // The spacer fills the free space, which the other controls can use.
      const childWidth = child.classList.contains('shaka-spacer')
        ? ((Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)) * inlineScale
        : childBounds.width

      contentWidth += childWidth +
        ((Number.parseFloat(style.marginLeft) || 0) * inlineScale) +
        ((Number.parseFloat(style.marginRight) || 0) * inlineScale)
    }

    return {
      overflows: crossesPanelEdge || contentWidth > controlPanelBounds.width + inlineScale,
      contentWidth: inlineScale > 0 ? contentWidth / inlineScale : contentWidth,
    }
  }

  /**
   * @param {HTMLElement} controlPanel
   * @returns {boolean}
   */
  function controlPanelOverflows(controlPanel) {
    return measurePanelOverflow(controlPanel).overflows
  }

  /**
   * Whether a compact mode actually affects any currently visible control in the panel.
   * Skipping overflow re-reads after adding an inapplicable class avoids pointless
   * forced synchronous layouts during measurement.
   * @param {HTMLElement} panel
   * @param {string} compactClass
   */
  function compactClassAffectsVisibleControl(panel, compactClass) {
    switch (compactClass) {
      case 'ft-controls-hide-highlight-label':
        return panel.querySelector(':scope > .ft-shaka-highlight-button:not(.shaka-hidden, .ft-shaka-highlight-button-collapsed)') !== null
      case 'ft-controls-compact-chapters':
        return panel.querySelector(':scope > .ft-chapters-button:not(.shaka-hidden)') !== null
      case 'ft-controls-stack-times':
        return true
      case 'ft-controls-overflow-pip':
        return usesMobilePlayer && panel.querySelector(':scope > .shaka-pip-button:not(.shaka-hidden)') !== null
      case 'ft-controls-overflow-captions':
        return usesMobilePlayer && panel.querySelector(':scope > .caption-toggle-button:not(.shaka-hidden)') !== null
      case 'ft-controls-overflow-rotate':
        return usesMobilePlayer && panel.querySelector(':scope > .rotate-screen-button:not(.shaka-hidden)') !== null
      case 'ft-controls-overflow-marker':
        return usesMobilePlayer && panel.querySelector(':scope > .timestamp-marker-button:not(.shaka-hidden)') !== null
      default:
        return true
    }
  }

  /**
   * Whether the live panel has no compact classes applied and already fits
   * without shrinking the quick playback-rate bar, so cloning is unnecessary.
   * The highlight and chapter buttons transition their width, which only the
   * copy measures without, so a panel with them measures a copy.
   * @param {HTMLElement} controlPanel
   */
  function liveUncompactedPanelFits(controlPanel) {
    if (controlPanelCompactClasses.some(compactClass => controlPanel.classList.contains(compactClass)) ||
      compactClassAffectsVisibleControl(controlPanel, 'ft-controls-hide-highlight-label') ||
      compactClassAffectsVisibleControl(controlPanel, 'ft-controls-compact-chapters')) {
      return false
    }
    const quickRateBar = controlPanel.querySelector(':scope > .ft-quick-playback-rate-bar:not(.shaka-hidden)')
    if (quickRateBar instanceof HTMLElement) {
      const reservedWidth = Math.min(quickRateBar.scrollWidth, Math.min(window.innerWidth * 0.7, 180))
      if (quickRateBar.clientWidth + 1 < reservedWidth) {
        return false
      }
    }
    return !controlPanelOverflows(controlPanel)
  }

  /**
   * Apply space-saving modes in priority order, only when the next mode is needed.
   * @param {HTMLElement} controlPanel
   * @param {boolean} [measure] whether to measure even if the current modes still fit
   */
  function updateControlPanelLayout(controlPanel, measure = true) {
    if (!controlPanel.isConnected) {
      return
    }

    if (measure) {
      // Content, visibility, or font changed: invalidate cached uncompacted width.
      uncompactedContentWidth = 0
      if (liveUncompactedPanelFits(controlPanel)) {
        measuredControlPanelWidth = controlPanel.clientWidth
      } else {
        measureControlPanelLayout(controlPanel)
      }
    } else {
      const compact = controlPanelCompactClasses.some(compactClass => controlPanel.classList.contains(compactClass))
      if (compact && controlPanel.clientWidth > measuredControlPanelWidth) {
        measureControlPanelLayout(controlPanel)
      } else {
        const overflowResult = measurePanelOverflow(controlPanel)
        if (overflowResult.overflows) {
          measureControlPanelLayout(controlPanel, compact ? null : overflowResult)
        }
      }
    }

    const quickRateBar = controlPanel.querySelector('.ft-quick-playback-rate-bar')
    if (quickRateBar) {
      clampOverlayScrollLeft(quickRateBar)
    }

    // Pill ends must follow the visible controls, including buttons hidden
    // by the adaptive layout rather than by Shaka's own visibility class.
    // Batch geometry reads before attribute/style writes to avoid forced recalcs.
    const allRightButtons = [...controlPanel.querySelectorAll(':scope > .shaka-spacer ~ button')]
    const buttonVisibility = allRightButtons.map(button => [button, button.getClientRects().length === 0])
    const visibleRightButtons = buttonVisibility
      .filter(([, hidden]) => !hidden)
      .map(([button]) => button)

    const rightGlass = controlPanel.querySelector(':scope > .ft-right-control-glass')
    let glassGeometry = null
    if (rightGlass instanceof HTMLElement && visibleRightButtons.length > 0) {
      const panelBounds = controlPanel.getBoundingClientRect()
      const firstBounds = visibleRightButtons[0].getBoundingClientRect()
      const lastBounds = visibleRightButtons[visibleRightButtons.length - 1].getBoundingClientRect()
      const scale = controlPanel.clientWidth > 0 ? panelBounds.width / controlPanel.clientWidth : 1
      glassGeometry = {
        left: `${(firstBounds.left - panelBounds.left) / scale}px`,
        width: `${(lastBounds.right - firstBounds.left) / scale}px`
      }
    }

    for (const [button, hidden] of buttonVisibility) {
      button.toggleAttribute('data-ft-control-hidden', hidden)
    }
    if (rightGlass instanceof HTMLElement) {
      if (glassGeometry) {
        rightGlass.hidden = false
        rightGlass.style.left = glassGeometry.left
        rightGlass.style.width = glassGeometry.width
      } else {
        rightGlass.hidden = true
      }
    }
  }

  /**
   * Whether the compact time display is the only compact mode that can affect
   * any currently visible control (no highlight, chapters, preset strip, or
   * mobile overflow buttons). In that common case we can toggle compact
   * modes directly without deep-cloning 100+ control bar nodes into the DOM.
   * @param {HTMLElement} panel
   */
  function onlyStackTimesApplies(panel) {
    return !usesMobilePlayer &&
      panel.querySelector(':scope > .ft-quick-playback-rate-bar:not(.shaka-hidden)') === null &&
      !compactClassAffectsVisibleControl(panel, 'ft-controls-hide-highlight-label') &&
      !compactClassAffectsVisibleControl(panel, 'ft-controls-compact-chapters')
  }

  /**
   * Compact a panel for which `onlyStackTimesApplies`, tightening the time
   * display only if stacking it doesn't free enough space.
   * @param {HTMLElement} controlPanel
   * @param {boolean} compact
   */
  function toggleStackedTimes(controlPanel, compact) {
    for (const compactClass of controlPanelCompactClasses) {
      controlPanel.classList.toggle(compactClass, compact && (
        compactClass === 'ft-controls-hide-highlight-label' ||
        compactClass === 'ft-controls-compact-chapters' ||
        compactClass === 'ft-controls-stack-times'
      ))
    }
    if (compact) {
      controlPanel.classList.toggle('ft-controls-tighten-times', controlPanelOverflows(controlPanel))
    }
  }

  /**
   * @param {HTMLElement} controlPanel
   * @param {{ overflows: boolean, contentWidth: number } | null} [premeasuredUncompacted]
   */
  function measureControlPanelLayout(controlPanel, premeasuredUncompacted = null) {
    measuredControlPanelWidth = controlPanel.clientWidth

    if (onlyStackTimesApplies(controlPanel)) {
      const isCompact = controlPanel.classList.contains('ft-controls-stack-times')
      if (!isCompact) {
        const { overflows, contentWidth } = premeasuredUncompacted ?? measurePanelOverflow(controlPanel)
        uncompactedContentWidth = contentWidth
        toggleStackedTimes(controlPanel, overflows)
        return
      }
      if (uncompactedContentWidth > 0) {
        toggleStackedTimes(controlPanel, controlPanel.clientWidth <= uncompactedContentWidth + 1)
        return
      }
    }

    // Measure a hidden copy so intermediate compact states do not interrupt
    // chapter transitions or change the preset strip's scroll position.
    const measurementPanel = /** @type {HTMLElement} */ (controlPanel.cloneNode(true))
    measurementPanel.classList.add('ft-controls-measuring')
    measurementPanel.classList.remove(...controlPanelCompactClasses)
    measurementPanel.ariaHidden = 'true'
    measurementPanel.inert = true
    measurementPanel.style.position = 'absolute'
    measurementPanel.style.visibility = 'hidden'
    measurementPanel.style.width = window.getComputedStyle(controlPanel).width

    // A clone does not inherit the real volume group's hover/focus state.
    const volumeGroup = controlPanel.querySelector('.ft-volume-control-group')
    const measurementVolumeGroup = measurementPanel.querySelector('.ft-volume-control-group')
    if (volumeGroup && measurementVolumeGroup instanceof HTMLElement) {
      measurementVolumeGroup.style.width = window.getComputedStyle(volumeGroup).width
    }
    controlPanel.after(measurementPanel)

    let overflows = controlPanelOverflows(measurementPanel)
    for (const compactClass of controlPanelCompactClasses) {
      if (!overflows) {
        break
      }

      measurementPanel.classList.add(compactClass)
      if (compactClassAffectsVisibleControl(measurementPanel, compactClass)) {
        overflows = controlPanelOverflows(measurementPanel)
      }
    }

    // Moving buttons into the menu can free enough space to give the time
    // display its padding back.
    if (measurementPanel.classList.contains('ft-controls-overflow-pip')) {
      measurementPanel.classList.remove('ft-controls-tighten-times')
      measurementPanel.classList.toggle('ft-controls-tighten-times', controlPanelOverflows(measurementPanel))
    }

    for (const compactClass of controlPanelCompactClasses) {
      controlPanel.classList.toggle(compactClass, measurementPanel.classList.contains(compactClass))
    }
    measurementPanel.remove()
  }

  /** @param {HTMLElement} controlPanel */
  function updateRightControlGlass(controlPanel) {
    const rightGlass = controlPanel.querySelector(':scope > .ft-right-control-glass')
    if (rightGlass instanceof HTMLElement) {
      const rightButtons = [...controlPanel.querySelectorAll(':scope > .shaka-spacer ~ button:not(.shaka-hidden)')]
        .filter(button => button.getClientRects().length > 0)

      if (rightButtons.length > 0) {
        const panelBounds = controlPanel.getBoundingClientRect()
        const firstBounds = rightButtons[0].getBoundingClientRect()
        const lastBounds = rightButtons[rightButtons.length - 1].getBoundingClientRect()
        const scale = controlPanel.clientWidth > 0 ? panelBounds.width / controlPanel.clientWidth : 1
        rightGlass.hidden = false
        rightGlass.style.left = `${(firstBounds.left - panelBounds.left) / scale}px`
        rightGlass.style.width = `${(lastBounds.right - firstBounds.left) / scale}px`
      } else {
        rightGlass.hidden = true
      }
    }
  }

  /**
   * @param {HTMLElement} controlPanel
   * @param {boolean} [panelResized] whether only the panel's own size changed
   */
  function scheduleControlPanelLayout(controlPanel, panelResized = false) {
    // Background tabs remain mounted but hidden. Do not let their control bars
    // enter a resize/mutation feedback loop or lay out the hidden tab.
    // The active-tab watcher schedules a fresh measurement when presented.
    if (!isActiveTab.value || scrollMiniPlayerActive.value || scrollMiniPlayerAnimating.value || scrollMiniPlayerDragStyle.value) {
      return
    }

    if (!panelResized) {
      controlPanelMeasurementPending = true
    }

    if (controlPanelLayoutFrame !== null) {
      cancelAnimationFrame(controlPanelLayoutFrame)
    }

    runControlPanelLayout = () => {
      controlPanelLayoutFrame = null
      // Native picture-in-picture hides the controls. Measuring a copy of the
      // hidden panel would only force style recalculations while the window
      // enters picture-in-picture; showing the panel again resizes it, which
      // measures then.
      if (controlPanel.getClientRects().length === 0) {
        controlPanelMeasurementPending = true
        return
      }
      if (!scrollMiniPlayerActive.value && !scrollMiniPlayerAnimating.value && !scrollMiniPlayerDragStyle.value) {
        const measure = controlPanelMeasurementPending
        controlPanelMeasurementPending = false
        updateControlPanelLayout(controlPanel, measure)
      }
    }
    controlPanelLayoutFrame = requestAnimationFrame(runControlPanelLayout)
  }

  /** Runs a scheduled layout now, for callers that need its result in this frame. */
  function flushControlPanelLayout() {
    if (controlPanelLayoutFrame === null) return
    cancelAnimationFrame(controlPanelLayoutFrame)
    runControlPanelLayout()
  }

  function setupAdaptiveControlPanelLayout() {
    controlPanelResizeObserver?.disconnect()
    controlPanelMutationObserver?.disconnect()
    volumePointerListeners?.abort()
    volumePointerListeners = null

    const controlPanel = container.value?.querySelector('.shaka-controls-button-panel')
    if (!(controlPanel instanceof HTMLElement)) {
      return
    }

    const muteButton = controlPanel.querySelector(':scope > .shaka-mute-button')
    const volumeBar = controlPanel.querySelector(':scope > .shaka-volume-bar-container')

    if (muteButton instanceof HTMLElement && volumeBar instanceof HTMLElement) {
      const volumeGroup = document.createElement('div')
      volumeGroup.classList.add('ft-volume-control-group')
      muteButton.before(volumeGroup)
      volumeGroup.append(muteButton, volumeBar)

      let focusedByPointer = false
      const blurPointerFocus = () => {
        if (!focusedByPointer) return
        if (volumeGroup.contains(document.activeElement)) {
          document.activeElement.blur()
        }
        focusedByPointer = false
      }
      // Captured, since the volume slider stops the events of its own pointer
      volumeGroup.addEventListener('pointerdown', () => {
        focusedByPointer = true
        volumePointerListeners?.abort()
        volumePointerListeners = new AbortController()
        window.addEventListener('pointerup', (event) => {
          const bounds = volumeGroup.getBoundingClientRect()
          if (event.clientX < bounds.left || event.clientX > bounds.right ||
              event.clientY < bounds.top || event.clientY > bounds.bottom) {
            blurPointerFocus()
          }
          volumePointerListeners?.abort()
          volumePointerListeners = null
        }, { capture: true, signal: volumePointerListeners.signal })
        window.addEventListener('pointercancel', () => {
          blurPointerFocus()
          volumePointerListeners?.abort()
          volumePointerListeners = null
        }, { capture: true, signal: volumePointerListeners.signal })
      }, true)
      volumeGroup.addEventListener('pointerleave', (event) => {
        if (event.buttons === 0) blurPointerFocus()
      })
      volumeGroup.addEventListener('keydown', () => { focusedByPointer = false })
    }

    const regularTime = controlPanel.querySelector(':scope > .shaka-current-time:not(.ft-playback-adjusted-time)')
    const adjustedTime = controlPanel.querySelector(':scope > .ft-playback-adjusted-time')

    if (regularTime instanceof HTMLElement && adjustedTime instanceof HTMLElement) {
      const timeDisplayGroup = document.createElement('div')
      timeDisplayGroup.classList.add('ft-time-display-group')
      regularTime.before(timeDisplayGroup)
      timeDisplayGroup.append(regularTime, adjustedTime)
      timeDisplayGroup.addEventListener('click', (event) => {
        if (event.target !== regularTime) {
          regularTime.click()
          return
        }

        events.dispatchEvent(new CustomEvent('timeDisplayToggled'))
      })
    }

    for (const control of controlPanel.querySelectorAll(':scope > button, :scope > .ft-volume-control-group, :scope > .ft-time-display-group')) {
      if (control.querySelector(':scope > .ft-control-glass')) {
        continue
      }
      const glass = document.createElement('span')
      glass.classList.add('ft-control-glass')
      glass.setAttribute('aria-hidden', 'true')
      control.append(glass)
    }

    const spacer = controlPanel.querySelector(':scope > .shaka-spacer')
    if (spacer instanceof HTMLElement && !controlPanel.querySelector(':scope > .ft-right-control-glass')) {
      const rightGlass = document.createElement('span')
      rightGlass.classList.add('ft-right-control-glass')
      rightGlass.setAttribute('aria-hidden', 'true')
      rightGlass.hidden = true
      spacer.after(rightGlass)
    }

    const timeDisplayGroup = controlPanel.querySelector('.ft-time-display-group')
    controlPanelResizeObserver = new ResizeObserver(entries => {
      if (entries.some(entry => entry.target === timeDisplayGroup)) {
        scheduleControlPanelLayout(controlPanel)
      } else if (entries.some(entry => entry.target === controlPanel)) {
        scheduleControlPanelLayout(controlPanel, true)
      }
      // A control that resized on its own, such as the volume slider closing
      // after hover, changes what fits, so the panel's next resize measures
      // again instead of keeping its compact modes. The preset strip only
      // shrinks along with the panel.
      if (entries.some(({ target }) => target !== controlPanel && target !== timeDisplayGroup &&
        !target.classList.contains('ft-quick-playback-rate-bar'))) {
        measuredControlPanelWidth = 0
        uncompactedContentWidth = 0
      }
      // Button visibility and volume/preset sizes can move the right controls
      // without resizing the panel. Keep their glass aligned with the buttons,
      // unless a layout frame is already scheduled to update it this frame.
      if (controlPanelLayoutFrame === null && isActiveTab.value && isRendered(controlPanel)) {
        updateRightControlGlass(controlPanel)
      }
    })
    controlPanelResizeObserver.observe(controlPanel)
    for (const control of controlPanel.querySelectorAll(':scope > button, :scope > .ft-volume-control-group, :scope > .ft-quick-playback-rate-bar')) {
      controlPanelResizeObserver.observe(control)
    }
    if (timeDisplayGroup) {
      // Tabular timestamps usually change text without changing width.
      // Measure only when the rendered group actually changes size.
      controlPanelResizeObserver.observe(timeDisplayGroup)
    }

    controlPanelMutationObserver = new MutationObserver(mutations => {
      if (mutations.some(mutation => {
        const target = mutation.target
        if (target === controlPanel || target instanceof SVGElement ||
          (mutation.type !== 'attributes' && timeDisplayGroup?.contains(target))) {
          return false
        }
        // A control that Shaka hides before and after a change takes no space,
        // such as the SponsorBlock highlight button while the video has no
        // highlight, whose label still collapses and changes its shortcut.
        // A control that shows or hides changes its own class in the same batch.
        const hidden = (target instanceof Element ? target : target.parentElement)?.closest('.shaka-hidden')
        if (hidden && (hidden !== target || mutation.oldValue?.split(/\s+/).includes('shaka-hidden'))) {
          return false
        }
        // Shaka replaces icon paths and reapplies classes on media events.
        // Neither an icon update nor an unchanged class affects geometry.
        return mutation.type !== 'attributes' || mutation.oldValue !== target.getAttribute('class')
      })) {
        scheduleControlPanelLayout(controlPanel)
      }
    })
    controlPanelMutationObserver.observe(controlPanel, {
      attributeFilter: ['class'],
      attributes: true,
      attributeOldValue: true,
      characterData: true,
      childList: true,
      subtree: true
    })

    scheduleControlPanelLayout(controlPanel)
  }

  function cancelControlPanelLayout() {
    if (controlPanelLayoutFrame !== null) {
      cancelAnimationFrame(controlPanelLayoutFrame)
      controlPanelLayoutFrame = null
    }
  }

  function destroyAdaptiveControlPanelLayout() {
    if (controlPanelResizeObserver) {
      controlPanelResizeObserver.disconnect()
      controlPanelResizeObserver = null
    }

    if (controlPanelMutationObserver) {
      controlPanelMutationObserver.disconnect()
      controlPanelMutationObserver = null
    }

    volumePointerListeners?.abort()
    volumePointerListeners = null

    cancelControlPanelLayout()
  }

  return {
    cancelControlPanelLayout,
    destroyAdaptiveControlPanelLayout,
    flushControlPanelLayout,
    scheduleControlPanelLayout,
    setupAdaptiveControlPanelLayout,
  }
}
