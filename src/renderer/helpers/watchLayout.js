import { nextTick } from 'vue'
import { applyAnimationSpeed } from './animationSpeed'
import { normalizeCapacitorLayoutMode } from './capacitorLayout'
import { getFixedBackgroundPlacement } from './fixedBackground'
import { isReducedMotionEnabled } from './reducedMotion'
import { isRendered } from './rendered'
import { getViewportWidth } from './viewport'
import { holdWindowedLists } from './windowedList'

// Shared by the watch and external media pages, which use the same layout
// (scss-partials/_watch-layout.scss).

const THEATRE_MODE_ANIMATION_DURATION = 400
// Desktop windows up to this width force theater mode (scss-partials/_watch-layout.scss).
const RESPONSIVE_THEATRE_MODE_MAX_WIDTH = 1350
// The tablet layout keeps the sidebar whenever the route reaches 1051px, the
// layout's sidebar breakpoint, inside its 10px side margins (App.css).
const TABLET_SIDEBAR_LAYOUT_MIN_WIDTH = 1071

// The sidebar columns come after the info area, whose edges they move with.
const ANIMATED_AREAS = ['.videoPlayer', '.infoArea', '.sidebarArea:not(.startSidebarArea)', '.startSidebarArea', '.commentsArea']
// Areas whose cards change their size with the layout.
const CARD_AREAS = ['infoArea', 'commentsArea']
const CARD_SELECTOR = '.watchVideo, .watchVideoSideBar'
const PINNED_PROPERTIES = ['position', 'box-sizing', 'width', 'left', 'top']
// Set by getFixedBackgroundPlacement.
const FIXED_BACKGROUND_PROPERTIES = ['--fixed-background-inset', '--fixed-background-inline-size', '--fixed-background-block-size']
const ANIMATION_OPTIONS = {
  duration: THEATRE_MODE_ANIMATION_DURATION,
  easing: 'cubic-bezier(0.4, 0, 0.2, 1)'
}
// The inverse of a linearly animated scale is not linear, so counter-scaled
// content samples it. Linear steps between the samples stay within a fraction
// of a pixel.
const COUNTER_SCALE_STEPS = 16
// Enough text runs to tell where an element's text is aligned.
const TEXT_EXTENT_NODES = 8
// How deep stacked parts of a card are split, see counterScaledContent.
const COUNTER_SCALE_DEPTH = 3

/**
 * Whether theater mode is an option rather than forced or impossible.
 * @param {{ getters: Record<string, any> }} store
 */
export function isTheatreLayoutAvailable(store) {
  const width = getViewportWidth()
  // Like App.vue's tablet layout, which only the phone mode leaves at widths
  // beyond its automatic breakpoint.
  const tabletLayout = process.env.IS_CAPACITOR && !store.getters.getTvLayout &&
    normalizeCapacitorLayoutMode(store.getters.getCapacitorLayoutMode) !== 'phone'
  return tabletLayout ? width >= TABLET_SIDEBAR_LAYOUT_MIN_WIDTH : width > RESPONSIVE_THEATRE_MODE_MAX_WIDTH
}

/**
 * Whether the player covers the layout in fullscreen or full window. On
 * Android, the layout itself is the fullscreen element.
 * @param {HTMLElement} layout
 */
function coversLayout(layout) {
  const fullscreen = document.fullscreenElement
  return (fullscreen != null && layout.contains(fullscreen)) || layout.querySelector('.ftVideoPlayer.fullWindow') !== null
}

/**
 * Which columns the layout has beside the player. Only a customized layout
 * (composables/useWatchPageLayout.js) can have one at the start.
 * @param {HTMLElement | null | undefined} layout
 * @returns {Record<'start' | 'end', boolean>}
 */
function getColumns(layout) {
  const classes = layout?.classList
  return {
    start: classes?.contains('startColumn') === true,
    end: classes?.contains('customLayout') ? classes.contains('endColumn') : !classes?.contains('noSidebar'),
  }
}

/**
 * @param {HTMLElement} sidebar
 * @returns {'start' | 'end'}
 */
function getColumn(sidebar) {
  return sidebar.classList.contains('startSidebarArea') ? 'start' : 'end'
}

/**
 * Animates the layout areas from their previous positions and widths after a
 * theater mode change or after a sidebar column appears or disappears.
 * Starting a new change cancels the previous animation.
 */
export function createWatchLayoutAnimator() {
  /** @type {Animation[]} */
  let animations = []
  /** @type {Set<HTMLElement>} */
  const insetElements = new Set()
  /** @type {HTMLElement | null} */
  let clippedLayout = null
  /** @type {HTMLElement[]} */
  let pinnedSidebars = []
  /** @type {HTMLElement | null} */
  let positionedLayout = null
  /** @type {Map<HTMLElement, string>} The clipped cards and their own overflow. */
  const clippedCards = new Map()
  /** @type {(() => void) | null} */
  let releaseWindowedLists = null
  /** @type {HTMLElement[]} */
  let panelsEnteringWithColumn = []

  function cleanUp() {
    releaseWindowedLists?.()
    releaseWindowedLists = null
    panelsEnteringWithColumn.forEach(panel => delete panel.dataset.enteringWithColumn)
    panelsEnteringWithColumn = []
    document.removeEventListener('scroll', placeFixedBackgrounds, { capture: true })
    window.removeEventListener('resize', placeFixedBackgrounds)
    insetElements.forEach(element => FIXED_BACKGROUND_PROPERTIES.forEach(name => element.style.removeProperty(name)))
    insetElements.clear()
    clippedLayout?.style.removeProperty('overflow-x')
    clippedLayout = null
    pinnedSidebars.forEach(sidebar => PINNED_PROPERTIES.forEach(property => sidebar.style.removeProperty(property)))
    pinnedSidebars = []
    positionedLayout?.style.removeProperty('position')
    positionedLayout = null
    clippedCards.forEach((overflow, card) => { card.style.overflow = overflow })
    clippedCards.clear()
  }

  function cancel() {
    animations.forEach(animation => animation.cancel())
    animations = []
    cleanUp()
  }

  /** @param {Animation} animation */
  function track(animation) {
    const end = () => {
      // A cancelled run may still deliver queued events.
      if (!animations.includes(animation)) { return }
      animations = animations.filter(item => item !== animation)
      if (animations.length === 0) {
        cleanUp()
      }
    }
    animation.addEventListener('finish', end)
    animation.addEventListener('cancel', end)
    animations.push(animation)
  }

  /**
   * Covers the viewport with the fixed layers of each animated area, measured
   * from the area's box without its animated translation. Scrolling moves
   * that box and resizing the window changes the viewport, so this runs
   * again on both.
   */
  function placeFixedBackgrounds() {
    // Read every area before writing, so one area's write doesn't force a
    // layout for the next area's read.
    const placements = [...insetElements].map(element => [element, getFixedBackgroundPlacement(element)])
    placements.forEach(([element, placement]) => placement.forEach(([name, value]) => element.style.setProperty(name, value)))
  }

  /**
   * Themes with fixed card backgrounds (FtFixedBackground) paint them in a
   * fixed layer. A transformed area becomes that layer's containing block
   * instead of the viewport, which would move the field with the area and
   * snap it back when the animation ends. Place the layers over the viewport
   * and move them against the area instead.
   * @param {HTMLElement} element
   * @param {number} offsetX
   * @param {number} offsetY
   * @param {number} [endOffsetX] Where the area moves to, instead of its box.
   */
  function keepFixedBackgroundsInPlace(element, offsetX, offsetY, endOffsetX = 0) {
    const layers = element.querySelectorAll('.fixedBackgroundLayer')
    if (layers.length === 0) { return }

    insetElements.add(element)
    layers.forEach(layer => {
      track(applyAnimationSpeed(layer.animate([
        { transform: `translate(${-offsetX}px, ${-offsetY}px)` },
        { transform: `translateX(${-endOffsetX}px)` }
      ], { ...ANIMATION_OPTIONS, pseudoElement: '::before' })))
    })
  }

  /**
   * @param {HTMLElement | null | undefined} layout
   * @param {() => void} [applyChange] Changes the layout. Watchers that run
   * before the render that changes it can omit it.
   */
  async function animate(layout, applyChange) {
    const elements = ANIMATED_AREAS.flatMap(selector => layout?.querySelector(selector) ?? [])
    // A background tab keeps its layout without rendering it, so measuring
    // it would lay out the hidden tab for animations nobody sees. A
    // fullscreen or full-window player covers the layout, which changes
    // behind it when docked panels replace the phone sheets. Transforming
    // its area would make that area the containing block of the fixed
    // player, which then collapses and shows the layout instead.
    const reducedMotion = isReducedMotionEnabled() ||
      (layout != null && (!isRendered(layout) || coversLayout(layout)))
    // Measure before cancelling, so an interrupted animation continues from
    // where the areas are drawn instead of jumping to their final positions.
    const previousRects = reducedMotion ? [] : elements.map(element => element.getBoundingClientRect())
    const previousCardRects = reducedMotion ? new Map() : measureCards(elements)
    const previousColumns = getColumns(layout)
    cancel()
    applyChange?.()
    if (reducedMotion) { return }

    // The areas move and clip windowed lists, such as the sidebar's playlist
    // and queue, which keep their rows until the animation ends.
    const releaseLists = holdWindowedLists()
    releaseWindowedLists = releaseLists
    await nextTick()
    if (!layout?.isConnected) {
      releaseLists()
      return
    }

    // The areas start where they were drawn, and the scaled player can reach
    // past the page, which would flash a horizontal scrollbar.
    if (elements.length > 0) {
      clippedLayout = layout
      layout.style.overflowX = 'clip'
    }

    const columns = getColumns(layout)
    const rtl = getComputedStyle(layout).direction === 'rtl'
    // How far each edge of the info area moves
    const infoOffsets = { start: 0, end: 0 }

    const infoIndex = elements.findIndex(element => element.classList.contains('infoArea'))
    const infoRect = previousRects[infoIndex]
    elements.forEach((element, index) => {
      if (!element.classList.contains('sidebarArea')) { return }
      const column = getColumn(element)
      const rect = previousRects[index]
      // The last panel of a closing sidebar column fades out while the column
      // collapses. Keep it where it was drawn, instead of in the single column
      // that the layout now has, where it would push the areas below it down.
      const wasBesideInfo = infoRect && (rect.left >= infoRect.right || rect.right <= infoRect.left)
      if (previousColumns[column] && !columns[column] && wasBesideInfo && element.offsetHeight > 0) {
        pin(layout, element, rect)
      }
      // The panels that open an appearing sidebar column come in with the
      // column at their full height and only fade in
      // (scss-partials/_watch-layout.scss). Their own transition would start a
      // frame later on the main thread, which can stall while the new layout is
      // drawn, so a panel showed a sliver and then jumped open. Panels opened
      // later still grow. Marked before measuring, as it changes their height.
      if (!previousColumns[column] && columns[column]) {
        const panels = [...element.querySelectorAll('.sidebar-panel-enter-from')]
        panels.forEach(panel => { panel.dataset.enteringWithColumn = '' })
        panelsEnteringWithColumn.push(...panels)
      }
    })

    // Measure every area and card before the first write. Clipping a card or
    // starting an animation between reads forced a page layout per card.
    /** @type {(() => void)[]} */
    const writes = []
    elements.forEach((element, index) => {
      const previousRect = previousRects[index]
      const nextRect = element.getBoundingClientRect()
      const isVideoPlayer = element.classList.contains('videoPlayer')
      if (element.classList.contains('sidebarArea')) {
        const column = getColumn(element)
        // An appearing sidebar has no previous place. It slides in beside the
        // narrowing info area instead.
        const edgeOffset = infoOffsets[column]
        if (!previousColumns[column] && columns[column]) {
          writes.push(() => translate(element, edgeOffset, 0))
        }
        // A closing sidebar slides out with the widening info area.
        if (pinnedSidebars.includes(element) && Math.abs(edgeOffset) >= 0.5) {
          writes.push(() => {
            track(applyAnimationSpeed(element.animate([
              { transform: 'none' },
              { transform: `translateX(${-edgeOffset}px)` }
            ], ANIMATION_OPTIONS)))
            keepFixedBackgroundsInPlace(element, 0, 0, -edgeOffset)
          })
        }
        if (!previousColumns[column] || !columns[column]) { return }
      }

      const offsetX = previousRect.left - nextRect.left
      const offsetY = previousRect.top - nextRect.top
      if (element.classList.contains('infoArea')) {
        const rightOffset = previousRect.right - nextRect.right
        infoOffsets.start = rtl ? rightOffset : offsetX
        infoOffsets.end = rtl ? offsetX : rightOffset
      }
      // Resized cards move and resize on their own, see planMorph.
      const cards = [...previousCardRects].filter(([card]) => element.contains(card))
      const nextCardRects = cards.map(([card]) => card.getBoundingClientRect())
      const cardsResize = cards.some(([, rect], cardIndex) => {
        const nextCardRect = nextCardRects[cardIndex]
        return Math.abs(rect.width - nextCardRect.width) >= 0.5 || Math.abs(rect.height - nextCardRect.height) >= 0.5
      })
      if (cardsResize) {
        cards.forEach(([card, rect], cardIndex) => {
          const write = planMorph(card, rect, nextCardRects[cardIndex], rtl)
          if (write) writes.push(write)
        })
        return
      }
      if (isVideoPlayer) {
        const scaleX = previousRect.width / nextRect.width
        const scaleY = previousRect.height / nextRect.height
        if (offsetX === 0 && offsetY === 0 && scaleX === 1 && scaleY === 1) { return }
        writes.push(() => track(applyAnimationSpeed(element.animate([
          {
            transform: `translate(${offsetX}px, ${offsetY}px) scale(${scaleX}, ${scaleY})`,
            transformOrigin: 'top left'
          },
          { transform: 'none', transformOrigin: 'top left' }
        ], ANIMATION_OPTIONS))))
      } else {
        writes.push(() => translate(element, offsetX, offsetY))
      }
    })
    writes.forEach(write => write())

    // Nothing moved, so no finished animation would restore the overflow.
    if (animations.length === 0) {
      cleanUp()
      return
    }

    if (insetElements.size > 0) {
      placeFixedBackgrounds()
      document.addEventListener('scroll', placeFixedBackgrounds, { capture: true, passive: true })
      window.addEventListener('resize', placeFixedBackgrounds)
    }
  }

  /**
   * Takes the sidebar out of the grid and places it over its previous box.
   * The layout contains it, so it clips it as it slides out.
   * @param {HTMLElement} layout
   * @param {HTMLElement} sidebar
   * @param {DOMRect} rect
   */
  function pin(layout, sidebar, rect) {
    positionedLayout = layout
    layout.style.position = 'relative'
    pinnedSidebars.push(sidebar)
    Object.assign(sidebar.style, { position: 'absolute', boxSizing: 'border-box', width: `${rect.width}px`, left: '0px', top: '0px' })
    const origin = sidebar.getBoundingClientRect()
    sidebar.style.left = `${rect.left - origin.left}px`
    sidebar.style.top = `${rect.top - origin.top}px`
  }

  /**
   * @param {HTMLElement[]} areas
   * @returns {Map<HTMLElement, DOMRect>}
   */
  function measureCards(areas) {
    /** @type {HTMLElement[]} */
    const cards = areas.filter(area => CARD_AREAS.some(name => area.classList.contains(name)))
      .flatMap(area => [...area.querySelectorAll(CARD_SELECTOR)])
      .filter(card => !card.parentElement?.closest(CARD_SELECTOR))
    return new Map(cards.map(card => [card, card.getBoundingClientRect()]))
  }

  /**
   * Moves and resizes a card from where it was drawn to its new box, like the
   * fullscreen docks: its `transform` animates on the compositor, while its
   * children get the inverse scale. The content keeps its size and its final
   * layout, without reflowing on every frame, and the card's moving edges
   * reveal or cover it.
   *
   * Measures now and returns the writes that start the animation, so all
   * cards can be measured before any of them changes.
   * @param {HTMLElement} card
   * @param {DOMRect} from
   * @param {DOMRect} to
   * @param {boolean} rtl
   * @returns {(() => void) | undefined}
   */
  function planMorph(card, from, to, rtl) {
    if (!card.isConnected || to.width < 1 || to.height < 1 || from.width < 1 || from.height < 1) { return }
    const scaleX = from.width / to.width
    const scaleY = from.height / to.height
    const offsetX = from.left - to.left
    const offsetY = from.top - to.top
    if (Math.abs(scaleX - 1) < 0.001 && Math.abs(scaleY - 1) < 0.001) {
      return () => translate(card, offsetX, offsetY)
    }

    // Every transform here applies around its element's top left corner. A
    // child's offset from its anchoring edge keeps it there.
    // Items in a centered row stay centered in it together. Otherwise, text in
    // one half of the card stays at that half's edge, like a like count at the
    // end, and text across the middle, like a comment, stays at the inline
    // start.
    const middle = (to.left + to.right) / 2
    const children = counterScaledContent(card).map(({ child, centeredIn, centerY }) => {
      const rect = child.getBoundingClientRect()
      if (centeredIn) {
        const container = centeredIn.getBoundingClientRect()
        return {
          child,
          x: rect.left - (container.left + container.right) / 2,
          y: rect.top - (centerY ? (container.top + container.bottom) / 2 : to.top),
        }
      }
      const content = textExtent(child) ?? rect
      const atRight = content.left >= middle || (content.right > middle && rtl)
      return { child, x: rect.left - (atRight ? to.right : to.left), y: rect.top - to.top }
    })
    // Cards can hold their layer deeper, like the AI summary, whose closed
    // details render only their summary. A counter-scaled child contains
    // the fixed layers inside it instead of the card.
    const layers = [...card.querySelectorAll('.fixedBackgroundLayer')]
      .filter(layer => !children.some(({ child }) => child.contains(layer)))

    return () => startMorph(card, { scaleX, scaleY, offsetX, offsetY, to, children, layers })
  }

  /**
   * @param {HTMLElement} card
   * @param {{ scaleX: number, scaleY: number, offsetX: number, offsetY: number, to: DOMRect, children: { child: HTMLElement, x: number, y: number }[], layers: Element[] }} plan
   */
  function startMorph(card, { scaleX, scaleY, offsetX, offsetY, to, children, layers }) {
    clippedCards.set(card, card.style.overflow)
    card.style.overflow = 'clip'
    const transformOrigin = '0 0'
    track(applyAnimationSpeed(card.animate([
      { transform: `translate(${offsetX}px, ${offsetY}px) scale(${scaleX}, ${scaleY})`, transformOrigin },
      { transform: 'none', transformOrigin }
    ], ANIMATION_OPTIONS)))

    // Offsets are eased progress, like the card's.
    const samples = Array.from({ length: COUNTER_SCALE_STEPS + 1 }, (_, step) => {
      const progress = step / COUNTER_SCALE_STEPS
      return {
        offset: progress,
        scaleX: scaleX + (1 - scaleX) * progress,
        scaleY: scaleY + (1 - scaleY) * progress,
        offsetX: offsetX * (1 - progress),
        offsetY: offsetY * (1 - progress),
      }
    })
    children.forEach(({ child, x, y }) => {
      track(applyAnimationSpeed(child.animate(samples.map(sample => ({
        offset: sample.offset,
        transform: `translate(${x * (1 / sample.scaleX - 1)}px, ${y * (1 / sample.scaleY - 1)}px) scale(${1 / sample.scaleX}, ${1 / sample.scaleY})`,
        transformOrigin,
      })), ANIMATION_OPTIONS)))
    })

    // The background layer scales with the card and keeps its corners, while
    // its fixed field undoes the card's transform to stay in place. Its
    // coordinates are the viewport's, see placeFixedBackgrounds.
    if (layers.length === 0) { return }
    insetElements.add(card)
    layers.forEach(layer => {
      track(applyAnimationSpeed(layer.animate(samples.map(sample => ({
        offset: sample.offset,
        transform: `scale(${1 / sample.scaleX}, ${1 / sample.scaleY}) translate(${-sample.offsetX}px, ${-sample.offsetY}px)`,
        transformOrigin: `${to.left}px ${to.top}px`,
      })), { ...ANIMATION_OPTIONS, pseudoElement: '::before' })))
    })
  }

  /**
   * The parts of a card that keep their size while it scales. A card's rows,
   * such as a title beside a like count, and stacks, such as a title above
   * its metadata, are split into their parts, so each part stays at the edge
   * its text is closer to, like it would if the card reflowed. Nested rows
   * stay whole, so a group of buttons can't come apart.
   * @param {HTMLElement} element
   * @param {number} [depth]
   * @param {HTMLElement | null} [centeredIn]
   * @param {boolean} [centerY]
   * @returns {{ child: HTMLElement, centeredIn: HTMLElement | null, centerY: boolean }[]}
   */
  function counterScaledContent(element, depth = 0, centeredIn = null, centerY = false) {
    return [...element.children].flatMap(child => {
      if (!(child instanceof HTMLElement) || child.classList.contains('fixedBackgroundLayer')) { return [] }
      const style = getComputedStyle(child)
      const flex = style.display === 'flex' && child.children.length > 1
      const split = (flex || (style.display === 'grid' && child.children.length > 1)) && depth === 0
      const stack = flex && style.flexDirection.startsWith('column') && depth < COUNTER_SCALE_DEPTH
      if (!split && !stack) { return [{ child, centeredIn, centerY }] }
      const column = flex && style.flexDirection.startsWith('column')
      const horizontal = column ? style.alignItems : style.justifyContent
      const vertical = column ? style.justifyContent : style.alignItems
      const centersChildren = !centeredIn && horizontal.split(' ').includes('center')
      return counterScaledContent(
        child,
        depth + 1,
        centersChildren ? child : centeredIn,
        centersChildren ? vertical.split(' ').includes('center') : centerY,
      )
    })
  }

  /**
   * Where the first lines of text in an element are, which can be at either
   * end of a wide element, like a title in another script than the page.
   * @param {HTMLElement} element
   * @returns {{ left: number, right: number } | null}
   */
  function textExtent(element) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    let extent = null
    for (let count = 0, node = walker.nextNode(); node && count < TEXT_EXTENT_NODES; node = walker.nextNode()) {
      if (!node.textContent?.trim()) { continue }
      range.selectNodeContents(node)
      const rect = range.getBoundingClientRect()
      if (rect.width === 0) { continue }
      count++
      extent = extent
        ? { left: Math.min(extent.left, rect.left), right: Math.max(extent.right, rect.right) }
        : { left: rect.left, right: rect.right }
    }
    return extent
  }

  /**
   * @param {HTMLElement} element
   * @param {number} offsetX
   * @param {number} offsetY
   */
  function translate(element, offsetX, offsetY) {
    // A transform would also make the area the containing block of its fixed
    // backgrounds, so leave areas that don't move alone.
    if (Math.abs(offsetX) < 0.5 && Math.abs(offsetY) < 0.5) { return }
    track(applyAnimationSpeed(element.animate([
      { transform: `translate(${offsetX}px, ${offsetY}px)` },
      { transform: 'none' }
    ], ANIMATION_OPTIONS)))
    keepFixedBackgroundsInPlace(element, offsetX, offsetY)
  }

  return { animate, cancel }
}
