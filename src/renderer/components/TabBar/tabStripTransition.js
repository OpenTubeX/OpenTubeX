import { applyAnimationSpeed } from '../../helpers/animationSpeed'
import { isReducedMotionEnabled } from '../../helpers/reducedMotion'

// Opening tabs wipe open from their leading edge while their neighbors make
// room; closing tabs wipe shut toward it while their neighbors close the gap.
// The wipe and the slides share their timing, so the gap between the tabs
// stays even.
//
// Tabs that open or close together, such as the tabs of a group that expands
// or collapses, wipe as one block, so the group's line grows and shrinks in
// one piece from its header.
//
// Every frame of these animations runs on the compositor: the strip takes its
// final layout at once, a clip path draws the opening or closing tab, and the
// other tabs slide from where they were with `translate`. Animating sizes or
// margins instead would lay out, paint and commit the whole window on each
// frame, which slows the page opening beside the strip.
//
// The clip paths can fall behind the slides when the page is busy, as Chromium
// may draw them on the main thread. Closing tabs therefore close inside a
// window whose edge slides with the item after them on the compositor, so
// they never draw over it, also when they close before they finished opening.
const OPEN_TIMING = { duration: 200, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
const CLOSE_TIMING = { duration: 150, easing: 'cubic-bezier(0.3, 0, 1, 1)' }
// The content fades over these parts of the wipe of its tab.
const CONTENT_FADE_IN = [0.3, 0.9]
const CONTENT_FADE_OUT = [0, 0.47]

/**
 * The box an element lays out to, without its `translate`, transform and
 * scale, also while they animate.
 * @param {HTMLElement} element
 */
export function getLayoutRect(element) {
  const rect = element.getBoundingClientRect()
  const style = getComputedStyle(element)
  const matrix = new DOMMatrixReadOnly(style.transform === 'none' ? undefined : style.transform)
  const [translateX = 0, translateY = 0] = style.translate === 'none' ? [] : style.translate.split(' ').map(parseFloat)
  const [originX, originY] = style.transformOrigin.split(' ').map(parseFloat)
  return {
    left: rect.left - translateX - matrix.e - originX * (1 - matrix.a),
    top: rect.top - translateY - matrix.f - originY * (1 - matrix.d),
    width: rect.width / (matrix.a || 1),
    height: rect.height / (matrix.d || 1)
  }
}

/**
 * @typedef {object} Clips
 * @property {string} open shows the whole element
 * @property {string} shut hides it against its leading edge along the strip
 * @property {number} lead how far the open clip reaches before the element's
 * leading edge
 * @property {number} trail how far it reaches past its trailing edge
 */

/**
 * Enter and leave hooks for the strip's `TransitionGroup`. Each strip item is a
 * `display: contents` wrapper, so the hooks animate the tab inside it.
 * @param {object} options
 * @param {() => boolean} options.isVertical
 * @param {() => boolean} options.shouldAnimateEnter false while the strip shows
 * its initial tabs, which should appear at once
 * @param {() => HTMLElement | null} options.getStrip the element holding the strip items
 * @param {() => HTMLElement[]} [options.getTrailingItems] elements after the
 * strip that slide with its items
 * @param {() => HTMLElement | null} options.getGhostLayer a clipping layer over
 * the strip's viewport, outside its scroll range, that shows closing tabs
 * @param {(item: HTMLElement) => void} options.onEnter runs once an opening tab
 * has its final layout, before the strip is measured for the animation
 * @param {(item: HTMLElement) => void} options.onEntered
 * @param {() => void} options.onLeft runs after a closed item is removed
 * @param {() => void} [options.onSettled] runs once the strip items have slid
 * to their layout. Their slides extend the strip's scroll range while they run,
 * and Web Animations fire no events for scroll containers to remeasure it.
 * @param {(item: HTMLElement) => boolean} [options.leadsRun] whether the line
 * an item draws with ::after starts the run of tabs that open or close after
 * it, as a group header's does when the group expands or collapses
 */
export function useTabStripTransition({ isVertical, shouldAnimateEnter, getStrip, getTrailingItems = () => [], getGhostLayer, onEnter: onEnterLayout, onEntered, onLeft, onSettled = () => {}, leadsRun = () => false }) {
  /** @type {Map<Element, { tab: HTMLElement, animations: Animation[], done: () => void }>} */
  const running = new Map()
  /** Slides of strip items toward their new positions. @type {Map<Element, Animation>} */
  const slides = new Map()
  /** @type {Set<{ ghost: HTMLElement, frame: HTMLElement | null, animations: Animation[] }>} */
  const ghosts = new Set()
  /** Strip item positions before the current update inserted items. @type {Map<Element, DOMRect> | null} */
  let positionsBeforeEnter = null
  /** The wrappers the current update inserts. @type {Set<Element>} */
  const entering = new Set()
  /** The wipes of the tabs the current update inserts. @type {Map<HTMLElement, { clipPath: Keyframe[], fade: Keyframe[] }>} */
  const enterWipes = new Map()
  /**
   * Copies of the tabs the current update closes, which close together after
   * the item before them.
   * @type {Array<{ ghost: HTMLElement, clips: Clips, previous: HTMLElement | undefined, next: { before: DOMRect, after: DOMRect } | null, vertical: boolean, rtl: boolean, interruptedClip: string | null, start: [number, number], follow: [number, number] }>}
   */
  let pendingLeaves = []

  /**
   * @param {Element | null} strip
   * @returns {HTMLElement[]}
   */
  function getItems(strip) {
    if (!strip) return []
    return [
      ...Array.from(strip.children, wrapper => wrapper.firstElementChild)
        .filter(item => item instanceof HTMLElement),
      ...getTrailingItems()
    ]
  }

  /** @param {HTMLElement[]} items */
  function measure(items) {
    return new Map(items.map(item => [item, item.getBoundingClientRect()]))
  }

  /** @param {Element} strip */
  function isRightToLeft(strip) {
    return getComputedStyle(strip).direction === 'rtl'
  }

  /**
   * The line an element draws with ::after, if any. A collapsed group header
   * keeps its line hidden, so it can shrink into the header as the group
   * collapses.
   * @param {Element} element
   * @param {boolean} [hidden] whether to include a hidden line
   */
  function getLine(element, hidden = false) {
    const line = getComputedStyle(element, '::after')
    const drawn = line.position === 'absolute' && line.content !== 'none' && line.content !== 'normal'
    return drawn && (hidden || line.visibility !== 'hidden') ? line : null
  }

  /**
   * Keyframes that show a hidden line while they wipe it.
   * @param {Keyframe[]} keyframes
   */
  function showLine(keyframes) {
    return keyframes.map(frame => ({ ...frame, visibility: 'visible' }))
  }

  /**
   * Clips that show the whole tab, and hide it against its leading edge along
   * the strip. They include the group line, which the tab's ::after draws
   * outside its border box, so the line opens and closes with the tab.
   * @param {HTMLElement} tab
   * @param {boolean} vertical
   * @param {boolean} rtl
   * @returns {Clips}
   */
  function getClips(tab, vertical, rtl) {
    const style = getComputedStyle(tab)
    const radius = style.borderTopLeftRadius || '0px'
    const line = getLine(tab)
    /** How far the line reaches past each side of the border box, or -1 where it stays inside. */
    const reaches = ['Top', 'Right', 'Bottom', 'Left'].map(side => {
      if (!line) return -1
      const inset = Number.parseFloat(line[side.toLowerCase()])
      if (Number.isNaN(inset)) return -1
      return -inset - (Number.parseFloat(style[`border${side}Width`]) || 0)
    })
    const [top, right, bottom, left] = reaches.map(reach => Math.max(0, reach))
    const extents = [top, right, bottom, left]
    // A corner stays square where the line runs through it, along both of its
    // sides, or next to a side that it reaches further than an outline, as
    // the corner's rounding would cut into the line there.
    const corner = (a, b) => (reaches[a] >= 0 && reaches[b] >= 0) || reaches[a] > 1 || reaches[b] > 1
      ? '0px'
      : `calc(${radius} + ${Math.max(extents[a], extents[b])}px)`
    const round = `round ${corner(0, 3)} ${corner(0, 1)} ${corner(2, 1)} ${corner(2, 3)}`
    const insets = [-top, -right, -bottom, -left].map(inset => `${inset}px`)
    const trailing = vertical ? 2 : rtl ? 3 : 1
    const lead = vertical ? top : rtl ? right : left
    const shutInsets = [...insets]
    shutInsets[trailing] = `calc(100% + ${lead}px)`
    return {
      open: `inset(${insets.join(' ')} ${round})`,
      shut: `inset(${shutInsets.join(' ')} ${round})`,
      lead,
      trail: extents[trailing]
    }
  }

  /**
   * Clips for a line an element draws with ::after.
   * @param {boolean} vertical
   * @param {boolean} rtl
   * @returns {Clips}
   */
  function getLineClips(vertical, rtl) {
    const shutInsets = ['0px', '0px', '0px', '0px']
    shutInsets[vertical ? 2 : rtl ? 3 : 1] = '100%'
    return { open: 'inset(0px)', shut: `inset(${shutInsets.join(' ')})`, lead: 0, trail: 0 }
  }

  /**
   * Where a box lies along the strip, from its leading to its trailing edge.
   * @param {{ left: number, top: number, width: number, height: number }} rect
   * @param {boolean} vertical
   * @param {boolean} rtl
   * @returns {[number, number]}
   */
  function getSpan(rect, vertical, rtl) {
    if (vertical) return [rect.top, rect.top + rect.height]
    if (rtl) return [-rect.left - rect.width, -rect.left]
    return [rect.left, rect.left + rect.width]
  }

  /**
   * Where the line an element draws with ::after lies along the strip.
   * @param {CSSStyleDeclaration} line
   * @param {{ left: number, top: number, width: number, height: number }} rect the element's box
   * @param {boolean} vertical
   * @param {boolean} rtl
   */
  function getLineSpan(line, rect, vertical, rtl) {
    const inset = side => Number.parseFloat(line[side]) || 0
    const left = rect.left + inset('left')
    const top = rect.top + inset('top')
    return getSpan({
      left,
      top,
      width: rect.left + rect.width - inset('right') - left,
      height: rect.top + rect.height - inset('bottom') - top
    }, vertical, rtl)
  }

  /**
   * Keyframes that wipe the parts of a run open as one: an edge sweeps from
   * the run's leading end to its trailing end and shows each part as it
   * passes it, so lines across the parts grow unbroken. Closing runs them
   * backwards.
   * @param {Array<{ span: [number, number], clips: Clips }>} parts
   * @param {boolean} opening
   * @returns {Array<{ clipPath: Keyframe[], fade: Keyframe[] }>}
   */
  function getRunWipes(parts, opening) {
    const start = Math.min(...parts.map(({ span, clips }) => span[0] - clips.lead))
    const end = Math.max(...parts.map(({ span, clips }) => span[1] + clips.trail))
    const length = end - start || 1
    return parts.map(({ span, clips }) => {
      const from = Math.min(1, Math.max(0, (span[0] - clips.lead - start) / length))
      const to = Math.min(1, Math.max(from, (span[1] + clips.trail - start) / length))
      const at = fraction => from + (to - from) * fraction
      const clipPath = [
        { offset: 0, clipPath: clips.shut },
        { offset: from, clipPath: clips.shut },
        { offset: to, clipPath: clips.open },
        { offset: 1, clipPath: clips.open }
      ]
      const [fadeStart, fadeEnd] = opening ? CONTENT_FADE_IN : CONTENT_FADE_OUT
      const fade = opening
        ? [
            { offset: 0, filter: 'opacity(0)' },
            { offset: at(fadeStart), filter: 'opacity(0)' },
            { offset: at(fadeEnd), filter: 'opacity(1)' },
            { offset: 1, filter: 'opacity(1)' }
          ]
        : [
            { offset: 0, filter: 'opacity(1)' },
            { offset: 1 - at(1 - fadeStart), filter: 'opacity(1)' },
            { offset: 1 - at(1 - fadeEnd), filter: 'opacity(0)' },
            { offset: 1, filter: 'opacity(0)' }
          ]
      return {
        clipPath: opening
          ? clipPath
          : clipPath.map(frame => ({ ...frame, offset: 1 - frame.offset })).reverse(),
        fade
      }
    })
  }

  /** Stop the slides, which returns the strip items to their layout. */
  function stopSlides() {
    slides.forEach(animation => animation.cancel())
    slides.clear()
  }

  /**
   * Slide the strip items from where they were drawn to their new layout.
   * @param {Map<Element, DOMRect>} before
   * @param {HTMLElement[]} items
   * @param {(distance: string) => Keyframe[]} keyframes from the distance to
   * cover to the item's place
   * @param {KeyframeAnimationOptions} timing
   */
  function slide(before, items, keyframes, timing) {
    for (const [item, after] of measure(items)) {
      const position = before.get(item)
      if (!position) continue
      const x = position.left - after.left
      const y = position.top - after.top
      if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) continue
      const animation = applyAnimationSpeed(item.animate(keyframes([x, y]), timing))
      slides.set(item, animation)
      animation.finished.then(() => {
        if (slides.get(item) !== animation) return
        slides.delete(item)
        animation.cancel()
        if (slides.size === 0) onSettled()
      }, () => {})
    }
  }

  /**
   * @param {Element} wrapper
   * @param {HTMLElement} tab
   * @param {Animation[]} animations
   * @param {() => void} done
   */
  function track(wrapper, tab, animations, done) {
    const entry = { tab, animations: animations.map(applyAnimationSpeed), done }
    running.set(wrapper, entry)
    Promise.all(animations.map(animation => animation.finished)).then(() => {
      if (running.get(wrapper) !== entry) return
      running.delete(wrapper)
      entry.animations.forEach(animation => animation.cancel())
      done()
    }, () => {})
  }

  /**
   * Hold the current frame of an interrupted animation, so the next one
   * starts where it stopped.
   * @param {Element} wrapper
   */
  function freeze(wrapper) {
    const entry = running.get(wrapper)
    if (!entry) return
    running.delete(wrapper)
    for (const animation of entry.animations) {
      try {
        animation.commitStyles()
      } catch {
        // Unrendered elements have no frame to keep.
      }
      animation.cancel()
    }
  }

  /**
   * Record where the strip items are before the update inserts new ones.
   * @param {Element} wrapper
   */
  function onBeforeEnter(wrapper) {
    if (!shouldAnimateEnter() || isReducedMotionEnabled()) return
    entering.add(wrapper)
    if (positionsBeforeEnter) return
    positionsBeforeEnter = measure(getItems(getStrip()))
    // The enter hooks of the same update run before this.
    queueMicrotask(() => {
      positionsBeforeEnter = null
      entering.clear()
      enterWipes.clear()
    })
  }

  /**
   * Plan the wipes of the opening tabs from `first` to `last`, which open as
   * one, and open the line of the item before them if it starts the run.
   * @param {HTMLElement[]} items
   * @param {number} first
   * @param {number} last
   * @param {boolean} vertical
   * @param {boolean} rtl
   * @returns {Animation[]} the animation of the line before the run
   */
  function planEnterRun(items, first, last, vertical, rtl) {
    const run = items.slice(first, last + 1)
    const parts = run.map(item => ({
      span: getSpan(getLayoutRect(item), vertical, rtl),
      clips: getClips(item, vertical, rtl)
    }))
    const previous = items[first - 1]
    const line = previous && leadsRun(previous) ? getLine(previous) : null
    if (line) {
      parts.unshift({
        span: getLineSpan(line, getLayoutRect(previous), vertical, rtl),
        clips: getLineClips(vertical, rtl)
      })
    }
    const wipes = getRunWipes(parts, true)
    const lineWipe = line ? wipes.shift() : null
    run.forEach((item, index) => enterWipes.set(item, wipes[index]))
    return lineWipe
      ? [previous.animate(showLine(lineWipe.clipPath), { ...OPEN_TIMING, fill: 'backwards', pseudoElement: '::after' })]
      : []
  }

  /**
   * @param {Element} wrapper
   * @param {() => void} done
   */
  function onEnter(wrapper, done) {
    const tab = wrapper.firstElementChild
    const strip = wrapper.parentElement
    if (!(tab instanceof HTMLElement) || !strip || !positionsBeforeEnter ||
      !shouldAnimateEnter() || isReducedMotionEnabled()) {
      done()
      return
    }

    const items = getItems(strip)
    // Items inserted by the same update start where they are drawn now.
    const before = new Map([...measure(items), ...positionsBeforeEnter])
    stopSlides()
    onEnterLayout(tab)

    // Tabs that open next to each other open as one run.
    const index = items.indexOf(tab)
    const isEntering = item => entering.has(item.parentElement)
    let first = index
    while (first > 0 && isEntering(items[first - 1])) first--
    let lineAnimations = []
    if (!enterWipes.has(tab)) {
      let last = index
      while (last < items.length - 1 && isEntering(items[last + 1])) last++
      lineAnimations = planEnterRun(items, first, last, isVertical(), isRightToLeft(strip))
    }
    const wipe = enterWipes.get(tab)
    const rect = tab.getBoundingClientRect()

    // The new tabs move with the item before them, which moves only when the
    // strip scrolls to reveal them.
    const previous = items[first - 1]
    const previousBefore = previous && before.get(previous)
    if (previousBefore) {
      const previousAfter = previous.getBoundingClientRect()
      before.set(tab, {
        left: rect.left + previousBefore.left - previousAfter.left,
        top: rect.top + previousBefore.top - previousAfter.top
      })
    }
    slide(before, items, ([x, y]) => [{ translate: `${x}px ${y}px` }, { translate: '0px 0px' }], OPEN_TIMING)

    const animations = [
      ...lineAnimations,
      // The clip's size follows the tab's, so the tab keeps opening toward its
      // current size when its title changes while it opens.
      tab.animate(wipe.clipPath, { ...OPEN_TIMING, fill: 'backwards' }),
      // A filter fades the content without overriding the opacity of controls
      // that are hidden until hover.
      ...Array.from(tab.children, child => child.animate(wipe.fade, { ...OPEN_TIMING, fill: 'backwards' }))
    ]
    track(wrapper, tab, animations, () => {
      done()
      onEntered(tab)
    })
  }

  /**
   * @param {Element} wrapper
   */
  function onEnterCancelled(wrapper) {
    freeze(wrapper)
  }

  /**
   * A copy of a closing tab in the ghost layer, drawn where the tab is.
   * @param {HTMLElement} tab
   * @param {ReturnType<typeof getLayoutRect>} box
   * @param {HTMLElement} layer
   */
  function createGhost(tab, box, layer) {
    const translate = getComputedStyle(tab).translate
    const layerRect = layer.getBoundingClientRect()
    const ghost = /** @type {HTMLElement} */ (tab.cloneNode(true))
    for (const element of [ghost, ...ghost.querySelectorAll('[id]')]) element.removeAttribute('id')
    ghost.removeAttribute('data-reorder-id')
    ghost.inert = true
    Object.assign(ghost.style, {
      position: 'absolute',
      left: `${box.left - layerRect.left}px`,
      top: `${box.top - layerRect.top}px`,
      inlineSize: `${box.width}px`,
      blockSize: `${box.height}px`,
      minInlineSize: '0px',
      maxInlineSize: 'none',
      margin: '0px',
      translate,
      transition: 'none'
    })
    layer.append(ghost)
    return ghost
  }

  /**
   * @param {Element} wrapper
   * @param {() => void} done
   */
  function onLeave(wrapper, done) {
    const tab = wrapper.firstElementChild
    const strip = wrapper.parentElement
    const layer = getGhostLayer()
    if (!(tab instanceof HTMLElement) || !strip || !layer || isReducedMotionEnabled()) {
      done()
      return
    }

    const items = getItems(strip)
    const index = items.indexOf(tab)
    freeze(wrapper)
    const before = measure(items)
    const box = getLayoutRect(tab)
    const ghost = createGhost(tab, box, layer)
    const ghostStyle = getComputedStyle(ghost)
    const vertical = isVertical()
    const rtl = isRightToLeft(strip)
    const clips = getClips(ghost, vertical, rtl)
    stopSlides()

    // The tab leaves the strip at once; its copy closes in the ghost layer,
    // which keeps it out of the strip's scroll range.
    done()
    onLeft()

    const remaining = items.filter(item => item !== tab)
    // The copy moves with the item before it, which moves only when the
    // strip's scroll position shrinks with its range. Measure it before its
    // slide draws it where it was.
    const previous = remaining[index - 1]
    const previousBefore = previous && before.get(previous)
    const previousAfter = previous?.getBoundingClientRect()
    // The item after it, which slides into its place.
    const next = remaining[index]
    const nextBefore = next && before.get(next)
    const nextAfter = next?.getBoundingClientRect()
    slide(before, remaining, ([x, y]) => [{ translate: `${x}px ${y}px` }, { translate: '0px 0px' }], CLOSE_TIMING)
    const [startX = 0, startY = 0] = ghostStyle.translate === 'none' ? [] : ghostStyle.translate.split(' ').map(parseFloat)
    const followX = previousBefore ? previousAfter.left - previousBefore.left : 0
    const followY = previousBefore ? previousAfter.top - previousBefore.top : 0

    if (pendingLeaves.length === 0) queueMicrotask(closeGhosts)
    pendingLeaves.push({
      ghost,
      clips,
      previous,
      next: nextBefore ? { before: nextBefore, after: nextAfter } : null,
      vertical,
      rtl,
      // A tab closed while it opens shuts from its current clip.
      interruptedClip: ghostStyle.clipPath === 'none' ? null : ghostStyle.clipPath,
      start: [startX, startY],
      follow: [followX, followY]
    })
  }

  /**
   * A window in the ghost layer that shows the copies of a closing run up to
   * the leading edge of the item after them, and slides with that item. The
   * window moves on the compositor and its content moves back by as much, so
   * the copies stay in place while the window's edge cuts them off.
   * @param {HTMLElement} layer
   * @param {{ before: DOMRect, after: DOMRect }} next
   * @param {boolean} vertical
   * @param {boolean} rtl
   */
  function createGhostWindow(layer, next, vertical, rtl) {
    const layerRect = layer.getBoundingClientRect()
    const { width, height } = layerRect
    const shift = vertical ? next.after.top - next.before.top : next.after.left - next.before.left
    // The window reaches past the layer before the run, so its leading edge
    // stays outside the layer while it slides.
    const margin = (vertical ? height : width) + Math.abs(shift)
    let box
    if (vertical) {
      const edge = next.before.top - layerRect.top
      box = { left: 0, top: -margin, width, height: edge + margin }
    } else if (rtl) {
      const edge = next.before.right - layerRect.left
      box = { left: edge, top: 0, width: width - edge + margin, height }
    } else {
      const edge = next.before.left - layerRect.left
      box = { left: -margin, top: 0, width: edge + margin, height }
    }
    const frame = document.createElement('div')
    Object.assign(frame.style, {
      position: 'absolute',
      left: `${box.left}px`,
      top: `${box.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
      overflow: 'clip'
    })
    const content = document.createElement('div')
    Object.assign(content.style, {
      position: 'absolute',
      left: `${-box.left}px`,
      top: `${-box.top}px`
    })
    frame.append(content)
    layer.append(frame)
    const [x, y] = vertical ? [0, shift] : [shift, 0]
    const animations = [
      frame.animate({ translate: ['0px 0px', `${x}px ${y}px`] }, { ...CLOSE_TIMING, fill: 'both' }),
      content.animate({ translate: ['0px 0px', `${-x}px ${-y}px`] }, { ...CLOSE_TIMING, fill: 'both' })
    ]
    return { frame, content, animations }
  }

  /**
   * Remove a closed copy, and its window once that is empty.
   * @param {{ ghost: HTMLElement, frame: HTMLElement | null }} entry
   */
  function removeGhost({ ghost, frame }) {
    ghost.remove()
    if (frame && !frame.firstElementChild?.hasChildNodes()) frame.remove()
  }

  /**
   * Close the copies of the tabs the last update closed. Tabs that closed next
   * to each other close as one run, as they have the same item before them
   * once they left.
   */
  function closeGhosts() {
    const leaves = pendingLeaves
    pendingLeaves = []
    /** @type {Map<HTMLElement | undefined, typeof leaves>} */
    const runs = new Map()
    for (const leave of leaves) {
      const run = runs.get(leave.previous)
      if (run) run.push(leave)
      else runs.set(leave.previous, [leave])
    }

    for (const [previous, run] of runs) {
      const { vertical, rtl } = run[0]
      // The last closed tab measured the item before them in its final place.
      const [followX, followY] = run.at(-1).follow
      const parts = run.map(({ ghost, clips }) => ({ span: getSpan(ghost.getBoundingClientRect(), vertical, rtl), clips }))
      const line = previous && leadsRun(previous) ? getLine(previous, true) : null
      if (line) {
        parts.unshift({
          span: getLineSpan(line, previous.getBoundingClientRect(), vertical, rtl),
          clips: getLineClips(vertical, rtl)
        })
      }
      const wipes = getRunWipes(parts, false)
      const lineWipe = line ? wipes.shift() : null
      // The last closed tab measured the item after them in its final place.
      const { next } = run.at(-1)
      const layer = run[0].ghost.parentElement
      const ghostWindow = next && layer ? createGhostWindow(layer, next, vertical, rtl) : null
      if (ghostWindow) run.forEach(({ ghost }) => ghostWindow.content.append(ghost))

      run.forEach((leave, index) => {
        const { ghost, clips, interruptedClip, start: [startX, startY] } = leave
        const wipe = wipes[index]
        // A tab closed while it opens keeps its current clip until the edge
        // reaches it.
        const clipPath = interruptedClip
          ? wipe.clipPath.map(frame => frame.clipPath === clips.open ? { ...frame, clipPath: interruptedClip } : frame)
          : wipe.clipPath
        const animations = [
          ghost.animate(clipPath, { ...CLOSE_TIMING, fill: 'both' }),
          ghost.animate(
            { translate: [`${startX}px ${startY}px`, `${startX + followX}px ${startY + followY}px`] },
            { ...CLOSE_TIMING, fill: 'both' }
          ),
          ...Array.from(ghost.children, child => {
            const filter = getComputedStyle(child).filter
            const fade = interruptedClip
              ? wipe.fade.map(frame => frame.filter === 'opacity(1)' ? { ...frame, filter } : frame)
              : wipe.fade
            return child.animate(fade, { ...CLOSE_TIMING, fill: 'forwards' })
          })
        ]
        if (index === 0 && lineWipe) {
          animations.push(previous.animate(showLine(lineWipe.clipPath), { ...CLOSE_TIMING, pseudoElement: '::after' }))
        }
        if (index === 0 && ghostWindow) animations.push(...ghostWindow.animations)
        animations.forEach(applyAnimationSpeed)
        const entry = { ghost, frame: ghostWindow?.frame ?? null, animations }
        ghosts.add(entry)
        Promise.all(animations.map(animation => animation.finished)).then(() => {
          if (!ghosts.delete(entry)) return
          removeGhost(entry)
        }, () => {})
      })
    }
  }

  /**
   * Complete every running animation at once, so the strip can be measured in
   * its final layout.
   */
  function finishAll() {
    // The strip takes its layout before completing openings, which may scroll
    // to the opened tab.
    const slid = slides.size > 0
    slides.forEach(animation => animation.cancel())
    slides.clear()
    for (const [wrapper, entry] of [...running]) {
      running.delete(wrapper)
      entry.animations.forEach(animation => animation.cancel())
      entry.done()
    }
    for (const entry of ghosts) {
      entry.animations.forEach(animation => animation.cancel())
      removeGhost(entry)
    }
    ghosts.clear()
    pendingLeaves.forEach(leave => leave.ghost.remove())
    pendingLeaves = []
    if (slid) onSettled()
  }

  return { onBeforeEnter, onEnter, onEnterCancelled, onLeave, finishAll }
}
