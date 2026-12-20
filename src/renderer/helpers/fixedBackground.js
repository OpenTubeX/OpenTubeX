/**
 * The size of the window's field, which reaches behind the software keyboard
 * (phoneViewport.js).
 */
function getFieldSize() {
  const { clientWidth, clientHeight, style } = document.documentElement
  return { width: clientWidth, height: clientHeight + (Number.parseFloat(style.getPropertyValue('--page-keyboard-height')) || 0) }
}

/**
 * The custom properties that move the fixed field layers inside an element
 * onto the viewport while the element contains them, as an element with a
 * transform or a transform hint does (see FtFixedBackground). They place the
 * layers from the element's corner, measured from its box without its
 * translation, and give them the viewport's size, so the layers keep their
 * box while the element resizes, like a sidebar whose panel opens.
 * @param {HTMLElement} element
 * @returns {[string, string][]}
 */
export function getFixedBackgroundPlacement(element) {
  const { width, height } = getFieldSize()
  const rect = element.getBoundingClientRect()
  const { m41: translateX, m42: translateY } = new DOMMatrixReadOnly(getComputedStyle(element).transform)
  const left = rect.left - translateX + element.clientLeft
  const top = rect.top - translateY + element.clientTop
  return [
    ['--fixed-background-inset', `${-top}px auto auto ${-left}px`],
    ['--fixed-background-inline-size', `${width}px`],
    ['--fixed-background-block-size', `${height}px`]
  ]
}

/**
 * The styles that keep the card fields of themes that paint them (see
 * FtFixedBackground) on the viewport while a transform hint makes the element
 * contain them, or none when the theme paints none. They go on the fields and
 * their parents only, so the rest of the element is not restyled. Scrolling
 * the element moves the fields with it until it loses the hint.
 * @param {HTMLElement} element
 * @returns {{ element: HTMLElement, name: string, value: string }[]}
 */
export function getFixedBackgroundContainment(element) {
  if (getComputedStyle(element).getPropertyValue('--fixed-background-display').trim() !== 'block') return []
  const layers = [...element.querySelectorAll('.fixedBackgroundLayer')]
  if (layers.length === 0) return []
  const viewportHeight = document.documentElement.clientHeight
  // Background tabs, settled swipe neighbors and off-screen cards paint no
  // pixels during a gesture or morph, and mutating their inline styles would
  // restyle and lay out hidden or clipped content.
  const visibleLayers = layers.filter(layer => {
    if (layer.closest('.backgroundTab, .pageSwipePrewarm, .retainedPage:not(.retainedPagePreview), .watchHidden, .tabContent:not(.hasWatchPreview) > .browsingBehindWatch')) {
      return false
    }
    const host = layer.parentElement
    if (typeof host?.getBoundingClientRect !== 'function') return true
    const rect = host.getBoundingClientRect()
    return rect.height > 0 && rect.bottom > 0 && rect.top < viewportHeight
  })
  if (visibleLayers.length === 0) return []
  const placement = getFixedBackgroundPlacement(element)
  // Without border-area, and in Firefox (see FtFixedBackground), the parent
  // paints the field with a fixed attachment, which a transform hint also
  // makes scroll with it. Show the layer instead, and make the parent a
  // stacking context, which paints the layer above its own background and
  // below its content. Pages render dropdowns outside, so that traps none.
  const layerPaintsField = CSS.supports('background-clip', 'border-area') &&
    !CSS.supports('selector(::-moz-range-track)')
  return visibleLayers.flatMap(layer => [
    ...placement.map(([name, value]) => ({ element: layer, name, value })),
    ...layerPaintsField || !(layer.parentElement instanceof HTMLElement)
      ? []
      : [
          { element: layer, name: 'display', value: 'var(--fixed-background-display, none)' },
          { element: layer.parentElement, name: 'isolation', value: 'isolate' },
          { element: layer.parentElement, name: '--fixed-background-host-attachment', value: 'scroll' }
        ]
  ])
}

/**
 * Places the window's field (body::before), which pages let show through, on
 * a box at this viewport position, so the box matches what it covers.
 * @param {number} left
 * @param {number} top
 */
export function getWindowFieldPlacement(left, top) {
  const { width, height } = getFieldSize()
  return { size: `${width}px ${height}px`, position: `${-left}px ${-top}px` }
}
