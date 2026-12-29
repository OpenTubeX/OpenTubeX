import { getFullscreenLayer } from './fullscreenLayer'

export const supportsAnchorPositioning = CSS.supports('position-anchor', '--popup')

/**
 * Firefox resolves anchor() against the anchor's untransformed box, as if its
 * scroll containers were unscrolled, and subtracts their scroll offset from the
 * whole value afterwards. Offsets from the rendered trigger then miss by any
 * ancestor transform, such as the settings window's translate, and clamp()
 * limits the wrong position once the page is scrolled. There the offsets start
 * where anchor() resolves, the position is clamped when it is measured, and
 * useAnchoredViewportBounds keeps the popup inside the viewport afterwards.
 */
const anchorsMatchRenderedBoxes = supportsAnchorPositioning && (() => {
  const scroller = document.createElement('div')
  scroller.style.cssText = 'position: fixed; inset: 0 auto auto 0; translate: 0 20px; inline-size: 1px; block-size: 1px; overflow: hidden; visibility: hidden'
  const anchor = document.createElement('div')
  anchor.style.cssText = 'margin-block-start: 100px; block-size: 1px; anchor-name: --anchor-box-probe'
  const popup = document.createElement('div')
  popup.style.cssText = 'position: fixed; position-anchor: --anchor-box-probe; top: clamp(-100px, anchor(top), 50px); visibility: hidden'
  scroller.append(anchor)
  document.documentElement.append(scroller)
  scroller.scrollTop = 100
  document.documentElement.append(popup)
  const matches = Math.abs(popup.getBoundingClientRect().top - anchor.getBoundingClientRect().top) < 1
  scroller.remove()
  popup.remove()
  return matches
})()

/**
 * @param {string} anchor
 * @returns {DOMRect} where anchor(left) and anchor(top) place a fixed popup
 */
function measureAnchorBox(anchor) {
  const probe = document.createElement('div')
  probe.style.cssText = 'position: fixed; left: anchor(left); top: anchor(top); visibility: hidden'
  probe.style.positionAnchor = anchor
  ;(getFullscreenLayer() ?? document.body).append(probe)
  const rect = probe.getBoundingClientRect()
  probe.remove()
  return rect
}

/**
 * Keep measured placement and viewport limits while CSS follows the trigger.
 * Browsers without anchors retain the measured, fixed coordinates.
 * Give the trigger its anchor-name only while the popup is rendered: Chromium
 * relayouts the whole document on every frame that a translated ancestor of a
 * named anchor moves, such as a dragged settings window.
 * @param {string} anchor
 * @param {DOMRect} triggerRect
 * @param {number} left
 * @param {number} top
 * @param {{minLeft: number, maxLeft: number, minTop: number, maxTop: number}} [limits]
 * @param {{above: boolean, gap: number, bottomMargin: number}} [placement]
 * @returns {Record<string, string|null>}
 */
export function getAnchoredPosition(anchor, triggerRect, left, top, limits, placement) {
  if (limits && !anchorsMatchRenderedBoxes) {
    left = Math.max(limits.minLeft, Math.min(left, limits.maxLeft))
    top = Math.max(limits.minTop, Math.min(top, limits.maxTop))
  }
  if (!supportsAnchorPositioning) {
    return { positionAnchor: null, left: `${left}px`, top: `${top}px` }
  }

  const anchorBox = anchorsMatchRenderedBoxes ? triggerRect : measureAnchorBox(anchor)
  const anchoredLeft = `calc(anchor(left) + ${left - anchorBox.left}px)`
  const anchoredTop = `calc(anchor(top) + ${top - anchorBox.top}px)`
  return {
    positionAnchor: anchor,
    bottom: null,
    marginTop: null,
    marginBottom: null,
    positionTryFallbacks: null,
    '--anchor-gap': null,
    '--anchor-bottom-margin': null,
    '--anchor-shift-y': null,
    ...(limits
      ? {
          '--anchor-min-left': `${limits.minLeft}px`,
          '--anchor-max-left': `${limits.maxLeft}px`,
          '--anchor-min-top': `${limits.minTop}px`,
          '--anchor-max-top': `${limits.maxTop}px`
        }
      : {}),
    left: limits && anchorsMatchRenderedBoxes ? `clamp(${limits.minLeft}px, ${anchoredLeft}, ${limits.maxLeft}px)` : anchoredLeft,
    top: limits && anchorsMatchRenderedBoxes ? `clamp(${limits.minTop}px, ${anchoredTop}, ${limits.maxTop}px)` : anchoredTop,
    ...(placement && limits
      ? {
          '--anchor-gap': `${placement.gap}px`,
          '--anchor-bottom-margin': `${placement.bottomMargin}px`,
          '--anchor-shift-y': `${triggerRect.top - anchorBox.top}px`,
          marginTop: 'var(--anchor-min-top)',
          marginBottom: 'var(--anchor-bottom-margin)',
          top: placement.above ? 'auto' : 'calc(anchor(bottom) + var(--anchor-gap) - var(--anchor-min-top) + var(--anchor-shift-y))',
          bottom: placement.above ? 'calc(anchor(top) + var(--anchor-gap) - var(--anchor-bottom-margin) - var(--anchor-shift-y))' : 'auto',
          positionTryFallbacks: placement.above ? '--anchored-popup-below' : '--anchored-popup-above'
        }
      : {})
  }
}

/**
 * Positions a fixed popup that is placed again whenever its trigger moves. CSS
 * keeps it at its trigger, since scripts trail behind scrolling. Where the
 * window's edges push it away, it gets fixed coordinates, so unlike with
 * useAnchoredViewportBounds it needs no transform, which would become the
 * containing block of fixed descendants.
 * @param {HTMLElement} popup
 * @param {HTMLElement} trigger Gets the anchor-name, which the caller removes
 * @param {string} anchor
 * @param {import('./popupPlacement').PopupPlacement} placement
 * @param {number} gap
 * @returns {Record<string, string|null>|null} null while CSS already keeps it there
 */
export function getFollowingPosition(popup, trigger, anchor, { left, top, height, side, referenceRect }, gap) {
  const distance = side === 'top' ? referenceRect.top - top - height : top - referenceRect.bottom
  // CSS only finds anchors that come before the popup in the document.
  const anchored = supportsAnchorPositioning && Math.abs(distance - gap) <= 1 &&
    (trigger.compareDocumentPosition(popup) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
  if (!anchored) return { positionAnchor: null, left: `${left}px`, top: `${top}px` }

  if (popup.style.positionAnchor === anchor && trigger.style.anchorName === anchor) {
    const rect = getUntransformedRect(popup)
    if (Math.abs(rect.left - left) <= 1 && Math.abs(rect.top - top) <= 1) return null
  }
  trigger.style.anchorName = anchor
  return getAnchoredPosition(anchor, referenceRect, left, top)
}

/**
 * Keeps a closing popup where it is once its trigger loses its anchor-name.
 * @param {HTMLElement} popup
 */
export function freezeFollowingPosition(popup) {
  if (!popup.style.positionAnchor) return
  const { left, top } = getUntransformedRect(popup)
  Object.assign(popup.style, { positionAnchor: '', left: `${left}px`, top: `${top}px` })
}

/**
 * The translate that moves an anchored popup inside the viewport limits from
 * getAnchoredPosition, which useAnchoredViewportBounds applies.
 * @param {HTMLElement} popup
 * @returns {{x: number, y: number}|null} null without limits
 */
export function getAnchoredViewportCorrection(popup) {
  const minLeft = Number.parseFloat(popup.style.getPropertyValue('--anchor-min-left'))
  const maxLeft = Number.parseFloat(popup.style.getPropertyValue('--anchor-max-left'))
  const minTop = Number.parseFloat(popup.style.getPropertyValue('--anchor-min-top'))
  const maxTop = Number.parseFloat(popup.style.getPropertyValue('--anchor-max-top'))
  if (![minLeft, maxLeft, minTop, maxTop].every(Number.isFinite)) return null

  const [tx = 0, ty = 0] = popup.style.translate.split(' ').map(Number.parseFloat)
  const rect = getUntransformedRect(popup)
  const left = rect.left - (tx || 0)
  const top = rect.top - (ty || 0)
  return {
    x: Math.max(minLeft, Math.min(left, maxLeft)) - left,
    y: Math.max(minTop, Math.min(top, maxTop)) - top
  }
}

/**
 * Measures a popup's box without its own transform, such as the scale of an
 * open animation, so it is placed where it ends up once the animation ends.
 * Handles the translate and scale such animations use.
 * @param {Element} element
 * @returns {DOMRect}
 */
export function getUntransformedRect(element) {
  const rect = element.getBoundingClientRect()
  const style = getComputedStyle(element)
  if (style.transform === 'none') return rect

  const { a, d, e, f } = new DOMMatrixReadOnly(style.transform)
  if (a === 0 || d === 0) return rect
  const [originX, originY] = style.transformOrigin.split(' ').map(Number.parseFloat)
  return new DOMRect(
    rect.left - e - originX * (1 - a),
    rect.top - f - originY * (1 - d),
    rect.width / a,
    rect.height / d
  )
}

/**
 * The bottom edge of the app chrome above the page, which popups stay below.
 * In fullscreen the chrome is not on screen.
 * @returns {number}
 */
export function getTopChromeBottom() {
  if (getFullscreenLayer() !== null) return 0

  let bottom = 0
  for (const selector of ['.topNav', '.tabBar.position-top']) {
    const element = document.querySelector(selector)
    if (element !== null) bottom = Math.max(bottom, element.getBoundingClientRect().bottom)
  }
  return bottom
}
