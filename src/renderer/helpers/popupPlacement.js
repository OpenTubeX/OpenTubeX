import { autoUpdate, computePosition, flip, offset, platform, shift, size } from '@floating-ui/dom'
import { getAnchoredPosition, getTopChromeBottom, supportsAnchorPositioning } from './anchoredPosition'
import { getViewportHeight, getViewportWidth } from './viewport'

// Between the app chrome and a popup kept below it
const CHROME_GAP = 4
// Full window players, windows, and modal dialogs cover the app chrome, so popups
// opened from them can too.
const CHROME_COVERING_LAYERS = '.fullWindow, .settingsWindow, .prompt, .tutorialOverlay, .tabOrganizerBackdrop, dialog:modal'

/**
 * @typedef {object} PopupPlacementOptions
 * @property {import('@floating-ui/dom').Placement} [placement] Defaults to `bottom`.
 *   `-start` and `-end` follow the reference's direction; sides are physical.
 * @property {import('@floating-ui/dom').Placement[]} [fallbackPlacements] Tried in
 *   order when the placement does not fit. Defaults to the opposite side.
 * @property {number} [gap] Between the reference and the popup, 4 by default
 * @property {number} [alignmentOffset] Along the reference's edge
 * @property {number} [margin] From the viewport edges, 8 by default
 * @property {boolean} [belowTopChrome] Keep clear of the top navigation and tab
 *   bar, unless the reference is in a layer that covers them. True by default.
 * @property {{width: number, height: number}} [size] The size the popup wants,
 *   when its box is constrained or capped. Defaults to its layout size.
 * @property {boolean} [fitHeight] Shrink to the space on the chosen side, for
 *   popups that scroll. Others only shrink to the whole area and cover their
 *   reference when neither side fits.
 * @property {boolean} [fitWidth] Shrink to the space on the chosen side
 * @property {boolean} [rtl] Defaults to the reference's direction
 * @property {string} [anchor] The reference's anchor-name, to return a style
 *   that CSS anchor positioning keeps attached to it
 */

/**
 * @typedef {object} PopupPlacement
 * @property {number} left Viewport coordinates on the device pixel grid
 * @property {number} top
 * @property {'top'|'bottom'|'left'|'right'} side
 * @property {import('@floating-ui/dom').Placement} placement
 * @property {number} width After fitting
 * @property {number} height After fitting
 * @property {number|null} maxWidth The width it was shrunk to, if any, which
 *   the caller applies
 * @property {number|null} maxHeight The height it was shrunk to, if any
 * @property {{minLeft: number, maxLeft: number, minTop: number, maxTop: number}} limits
 * @property {{top: number, right: number, bottom: number, left: number}} bounds
 *   The area popups stay in
 * @property {DOMRect} referenceRect
 * @property {Record<string, string|null>} [style] With `anchor`
 */

/** @type {HTMLDivElement | undefined} */
let safeAreaProbe

/**
 * The safe-area insets in CSS pixels. Capacitor sets them in pixels, but the TV
 * margin uses viewport units and iOS divides them by its UI scale, so the
 * layout of a fixed element between them resolves them.
 * @returns {{top: number, right: number, bottom: number, left: number}}
 */
function getSafeAreaInsets() {
  if (!safeAreaProbe?.isConnected) {
    safeAreaProbe = document.createElement('div')
    safeAreaProbe.setAttribute('aria-hidden', 'true')
    safeAreaProbe.style.cssText = 'position: fixed; inset: ' +
      ['top', 'right', 'bottom', 'left'].map(side => `var(--safe-area-inset-${side}, env(safe-area-inset-${side}, 0px))`).join(' ') +
      '; visibility: hidden; pointer-events: none; contain: strict'
    document.body.append(safeAreaProbe)
  }
  const rect = safeAreaProbe.getBoundingClientRect()
  // The fixed containing block, without a classic scrollbar
  const { clientWidth, clientHeight } = document.documentElement
  return {
    top: Math.max(0, rect.top),
    right: Math.max(0, clientWidth - rect.right),
    bottom: Math.max(0, clientHeight - rect.bottom),
    left: Math.max(0, rect.left)
  }
}

/**
 * Places a popup next to its reference. It opens on the preferred side when it
 * fits there, otherwise on the first fallback that fits, and otherwise on the
 * roomiest side, where it shrinks to fit with `fitHeight` or `fitWidth` and is
 * moved into the viewport otherwise.
 * Popups stay inside the viewport margins and safe areas, below the app
 * chrome unless they opt out.
 * @param {Element | import('@floating-ui/dom').VirtualElement} reference
 * @param {HTMLElement} popup
 * @param {PopupPlacementOptions} [options]
 * @returns {Promise<PopupPlacement>}
 */
export async function placePopup(reference, popup, options = {}) {
  const {
    placement = 'bottom',
    fallbackPlacements,
    gap = 4,
    alignmentOffset = 0,
    margin = 8,
    belowTopChrome = true,
    fitHeight = false,
    fitWidth = false,
    anchor
  } = options
  const referenceElement = reference instanceof Element ? reference : reference.contextElement
  const style = getComputedStyle(referenceElement)
  const rtl = options.rtl ?? style.direction === 'rtl'
  // Android draws the system bars over the page, phones in landscape leave
  // room beside a display cutout, and TVs keep a margin they may crop. The
  // top navigation clears the status bar, but fullscreen layers have none.
  const safeArea = getSafeAreaInsets()
  const chromeBottom = belowTopChrome && !referenceElement.closest(CHROME_COVERING_LAYERS) ? getTopChromeBottom() : 0
  const viewportWidth = getViewportWidth()
  const viewportHeight = getViewportHeight()
  const bounds = {
    top: Math.max(margin + safeArea.top, chromeBottom > 0 ? chromeBottom + CHROME_GAP : 0),
    right: viewportWidth - margin - safeArea.right,
    bottom: viewportHeight - margin - safeArea.bottom,
    left: margin + safeArea.left
  }
  const boundary = {
    x: bounds.left,
    y: bounds.top,
    width: Math.max(0, bounds.right - bounds.left),
    height: Math.max(0, bounds.bottom - bounds.top)
  }

  // Also the root boundary, which is the window without its scrollbars otherwise
  const overflowOptions = { boundary, rootBoundary: boundary }
  let rects
  let available
  const result = await computePosition(reference, popup, {
    strategy: 'fixed',
    placement,
    platform: {
      ...platform,
      // Popups are fixed to the viewport, and their coordinates are too.
      getOffsetParent: () => window,
      isRTL: () => rtl,
      getDimensions: options.size ? () => options.size : platform.getDimensions
    },
    middleware: [
      offset({ mainAxis: gap, alignmentAxis: alignmentOffset }),
      flip({
        ...overflowOptions,
        crossAxis: false,
        flipAlignment: false,
        fallbackPlacements,
        fallbackStrategy: 'bestFit'
      }),
      shift(overflowOptions),
      size({
        ...overflowOptions,
        apply(state) {
          rects = state.rects
          available = { width: state.availableWidth, height: state.availableHeight }
        }
      })
    ]
  })

  // A popup taller than the area below the chrome, but not than the window,
  // may cover the chrome instead of being cut off. Popups that scroll shrink
  // below the chrome instead.
  if (chromeBottom > 0 && !fitHeight && rects.floating.height > boundary.height &&
    rects.floating.height <= viewportHeight - margin - safeArea.bottom - margin - safeArea.top) {
    return placePopup(reference, popup, { ...options, belowTopChrome: false })
  }

  const side = /** @type {PopupPlacement['side']} */ (result.placement.split('-')[0])
  let { x, y } = result
  let { width, height } = rects.floating
  let maxWidth = null
  let maxHeight = null
  const vertical = side === 'top' || side === 'bottom'
  // Popups taller or wider than the whole area scroll in any case.
  const fittedHeight = floorToDevicePixels(Math.max(0, fitHeight && vertical ? available.height : boundary.height))
  if (height > fittedHeight) {
    if (side === 'top') y += height - fittedHeight
    height = maxHeight = fittedHeight
  }
  const fittedWidth = floorToDevicePixels(Math.max(0, fitWidth && !vertical ? available.width : boundary.width))
  if (width > fittedWidth) {
    if (side === 'left') x += width - fittedWidth
    width = maxWidth = fittedWidth
  }

  const limits = {
    minLeft: bounds.left,
    maxLeft: Math.max(bounds.left, bounds.right - width),
    minTop: bounds.top,
    maxTop: Math.max(bounds.top, bounds.bottom - height)
  }
  const left = snapToDevicePixels(Math.max(limits.minLeft, Math.min(x, limits.maxLeft)))
  const top = snapToDevicePixels(Math.max(limits.minTop, Math.min(y, limits.maxTop)))
  const { x: referenceX, y: referenceY, width: referenceWidth, height: referenceHeight } = rects.reference
  const referenceRect = new DOMRect(referenceX, referenceY, referenceWidth, referenceHeight)

  /** @type {PopupPlacement} */
  const popupPlacement = { left, top, side, placement: result.placement, width, height, maxWidth, maxHeight, limits, bounds, referenceRect }
  if (anchor !== undefined) {
    popupPlacement.style = getAnchoredPosition(anchor, referenceRect, left, top, limits, vertical
      // CSS flips vertical popups while their anchor scrolls, by the same fit check.
      ? { above: side === 'top', gap, bottomMargin: viewportHeight - bounds.bottom }
      : undefined)
  }
  return popupPlacement
}

/**
 * Places a popup again when its reference or the popup resizes, or the window
 * does. Without CSS anchor positioning, popups have fixed coordinates, so they
 * also follow their reference when it scrolls or the layout moves it, instead
 * of observing every mutation in the document. Updates
 * wait for the next frame and run at most once per frame.
 * @param {Element} reference
 * @param {HTMLElement} popup
 * @param {() => void} update Called after changes, not on start
 * @param {object} [options]
 * @param {boolean} [options.elementResize] Whether resizing the reference or
 *   the popup places it again, true by default
 * @param {Element[]} [options.content] Elements whose size changes the size
 *   the popup wants, such as the content of a constrained scroller
 * @param {boolean} [options.ancestorScroll] Whether scrolling places it again,
 *   by default only without CSS anchor positioning
 * @returns {() => void} Stops tracking
 */
export function trackPopupPlacement(reference, popup, update, {
  elementResize = true,
  content = [],
  ancestorScroll = !supportsAnchorPositioning
} = {}) {
  let frame = null
  let started = false
  const schedule = () => {
    // The caller places the popup when it opens.
    if (!started || frame !== null) return
    frame = requestAnimationFrame(() => {
      frame = null
      update()
    })
  }
  const stop = autoUpdate(reference, popup, schedule, {
    elementResize,
    ancestorScroll,
    layoutShift: ancestorScroll
  })
  const contentObserver = content.length > 0 ? new ResizeObserver(schedule) : null
  for (const element of content) contentObserver.observe(element)
  started = true
  return () => {
    stop()
    contentObserver?.disconnect()
    if (frame !== null) cancelAnimationFrame(frame)
  }
}

/**
 * Chromium only snaps text to the pixel grid once it has a background to
 * paint, so text in a popup at a fractional offset visibly shifts when a row
 * is hovered. Popups are placed on the device pixel grid instead.
 * @param {number} value
 */
export function snapToDevicePixels(value) {
  const ratio = window.devicePixelRatio || 1
  return Math.round(value * ratio) / ratio
}

/** @param {number} value */
function floorToDevicePixels(value) {
  const ratio = window.devicePixelRatio || 1
  return Math.floor(value * ratio) / ratio
}
