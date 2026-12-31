import { nextTick, onBeforeUnmount, ref } from 'vue'

import { createEdgeAutoScroll, edgeScrollSpeed } from '../helpers/edgeAutoScroll'
import { lightHaptic } from '../helpers/mobileHaptics.js'
import { createFrameWrite } from '../helpers/frameWrite'
import { getPinnedBarsEdge } from '../helpers/pinnedBars'
import { DRAG_HOLD_DELAY, startPointerHold, suppressReleaseClick } from '../helpers/pointerHold'
import { computeReorderOffsets } from '../helpers/reorderOffsets'

const DRAG_THRESHOLD = 4
// Touch picks up clickable handles after a still hold, like the tablet tab strip.
const TOUCH_SLOP = 8
// Cards are taller than tabs, so the edge zones are wider than the tab strips'.
const SCROLL_EDGE = 64
// CSS pixels per millisecond with the pointer at the scroller's edge.
const SCROLL_SPEED = 0.9
// Holding there crosses a playlist of hundreds of videos in seconds.
const SCROLL_HOLD_BOOST = 4

/**
 * Saves a step of a row's move buttons. Vue can take the row out of the document to move it,
 * which drops the button's focus, so this restores it for the next step.
 *
 * @template T
 * @param {() => Promise<T>} save
 * @returns {Promise<T>} the result of the save
 */
export async function saveMoveStep(save) {
  const button = document.activeElement
  const saved = await save()
  await nextTick()
  if (document.activeElement === document.body) button?.focus()
  return saved
}

/**
 * Reorders the cards of a grid, or of a single-column list, by dragging their
 * handles with any pointer type. Cards keep their DOM order during the drag
 * and slide into the proposed order with `translate`. Targets are measured
 * against the layout from before the drag, so a card sliding away under the
 * pointer cannot change the target. The order is committed once the dropped
 * card has settled into its slot; Escape cancels the drag.
 *
 * Bind `onPointerDown` as a capturing pointerdown listener on the list. The
 * classes it sets are styled in helpers/gridReorder.css.
 *
 * @param {object} options
 * @param {string} options.itemSelector Matches the list's reorderable children
 * @param {string} options.handleSelector
 * @param {(item: HTMLElement) => string} options.getId
 * @param {(id: string, order: string[], offset: number) => void} options.commit Receives the rendered items' new
 *   order and how far the item moved in it, and must render the order on the next tick
 * @param {boolean} [options.clickableHandles] For handles that are links or buttons themselves: a press
 *   still focuses and clicks them, and the pointer is only captured once it moves. Touch scrolls as usual and
 *   picks a handle up after a still hold; bind the returned `onTouchMove` on the list so the hold can stop scrolling.
 */
export function useGridReorder({ itemSelector, handleSelector, getId, commit, clickableHandles = false }) {
  /** @type {import('vue').Ref<string | null>} Set while a card is dragged or settles */
  const draggedId = ref(null)
  let session = null
  // The cards follow the latest pointer position once per frame.
  const moveWrite = createFrameWrite()
  const autoScroll = createEdgeAutoScroll({
    pixelsPerMs: SCROLL_SPEED,
    holdBoost: SCROLL_HOLD_BOOST,
    getSpeed: () => {
      if (!session?.started || session.dropping) return 0
      if (session.scrollers.length === 0) return 0
      const areas = visibleAreas()
      const { top, bottom } = areas[0]
      const speed = edgeScrollSpeed(session.y, top, bottom, Math.max(1, Math.min(SCROLL_EDGE, (bottom - top) / 4)))
      if (speed !== 0) session.scroll = findScroll(areas, speed)
      return speed
    },
    scrollBy: distance => {
      if (!session.scroll) return
      const { scroller, limit } = session.scroll
      scroller.scrollBy({ top: Math.max(-limit, Math.min(limit, distance)), behavior: 'instant' })
    },
  })

  /**
   * What shows of the drag's scrollers, innermost first: the page's bars can
   * cover the start or end of the list, and so can the scrollers around it.
   */
  function visibleAreas() {
    const { list, scrollers, bounds } = session
    if (!session.uncovered) {
      const x = getOrigin().left + (bounds.left + bounds.right) / 2
      session.uncovered = { top: getPinnedBarsEdge(list, x), bottom: getPinnedBarsEdge(list, x, 'bottom') }
    }
    let { top, bottom } = session.uncovered
    return scrollers.toReversed().map(scroller => {
      if (scroller === document.scrollingElement) return { scroller, top, bottom, hiddenStart: 0, hiddenEnd: 0 }
      const rect = scroller.getBoundingClientRect()
      const hiddenStart = top - rect.top
      const hiddenEnd = rect.bottom - bottom
      top = Math.max(top, rect.top)
      bottom = Math.min(bottom, rect.bottom)
      return { scroller, top, bottom, hiddenStart, hiddenEnd }
    }).reverse()
  }

  /**
   * The list scrolls first. Once it reaches its end, the scroller around it
   * reveals the part of the list that is still hidden.
   * @param {ReturnType<typeof visibleAreas>} areas
   * @param {number} speed
   * @returns {{ scroller: Element, limit: number } | null}
   */
  function findScroll(areas, speed) {
    let limit = Infinity
    for (const { scroller, hiddenStart, hiddenEnd } of areas) {
      const { scrollTop, scrollHeight, clientHeight } = scroller
      if (speed < 0 ? scrollTop > 0 : scrollTop + clientHeight < scrollHeight - 1) return { scroller, limit }
      limit = speed < 0 ? hiddenStart : hiddenEnd
      // Fractional UI Scale values can leave less than a pixel hidden.
      if (limit <= 1) return null
    }
    return null
  }

  /** @param {PointerEvent} event */
  function onPointerDown(event) {
    if (session || !event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return
    const item = event.target.closest(handleSelector)?.closest(itemSelector)
    // Overlay scrollbars can wrap the rows in their own elements inside the bound list.
    const list = item?.parentElement
    const host = /** @type {Element} */ (event.currentTarget)
    if (!list || !host.contains(list)) return
    if (!clickableHandles) {
      // Keep the pointer from selecting text, focusing the handle or opening the card's long-press menu.
      event.preventDefault()
      event.stopPropagation()
    }
    session = {
      list,
      item,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      started: false,
      dropping: false,
      touch: clickableHandles && event.pointerType === 'touch',
      // Until the pointer is captured, its events can reach any element.
      events: clickableHandles ? window : list
    }
    if (!clickableHandles) list.setPointerCapture(event.pointerId)
    session.events.addEventListener('pointermove', onPointerMove)
    session.events.addEventListener('pointerup', onPointerUp)
    session.events.addEventListener('pointercancel', onPointerCancel)
    session.events.addEventListener('lostpointercapture', onPointerCancel)
    // Ahead of the app's long-press link menu, which listens on the document.
    window.addEventListener('contextmenu', preventContextMenu, true)
    // Links and images would start a native drag instead.
    list.addEventListener('dragstart', preventDefault)
    // An uncaptured press can be released in another window.
    window.addEventListener('blur', cancel)
    if (session.touch) {
      // Moving further than TOUCH_SLOP cancels the session, see onPointerMove.
      session.hold = startPointerHold(event, {
        delay: DRAG_HOLD_DELAY,
        onHold: () => {
          begin()
          if (session?.started) lightHaptic()
        },
      })
    }
  }

  /**
   * Once a touch holds a handle, its moves drag instead of scrolling.
   * @param {TouchEvent} event
   */
  function onTouchMove(event) {
    if (session?.touch && session.started && event.touches.length === 1 && event.cancelable) event.preventDefault()
  }

  function begin() {
    const { list, item } = session
    const items = [...list.children].filter(element => element.matches(itemSelector))
    const sourceIndex = items.indexOf(item)
    if (items.length < 2 || sourceIndex === -1) {
      cancel()
      return
    }
    const ids = items.map(getId)
    Object.assign(session, { started: true, offsets: new Map(), items, ids, indexById: new Map(ids.map((id, index) => [id, index])), sourceIndex })
    if (clickableHandles) {
      list.setPointerCapture(session.pointerId)
      suppressReleaseClick()
    }
    measure()
    const { origin } = session
    const source = session.slots[sourceIndex]
    // Keep the card's grab point under the pointer.
    session.grabX = session.startX - origin.left - source.left
    session.grabY = session.startY - origin.top - source.top
    session.scrollers = findScrollers(list)
    // Cards that render or reflow during the drag move the slots.
    session.observer = new ResizeObserver(() => {
      measure()
      update()
    })
    items.forEach(element => session.observer.observe(element))
    session.mutationObserver = new MutationObserver(addItems)
    session.mutationObserver.observe(list, { childList: true })
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    window.addEventListener('resize', onResize)
    document.addEventListener('keydown', cancelFromKeyboard, true)
    list.classList.add('reorderActive')
    item.classList.add('reorderDragged')
    draggedId.value = session.ids[sourceIndex]
  }

  /**
   * Takes in the items that join at either end, such as from a next page. Any
   * other change, such as another window removing an item, no longer matches the
   * measured items, so it also cancels a drop that still settles.
   * @param {MutationRecord[]} records
   */
  function addItems(records) {
    const items = [...session.list.children].filter(element => element.matches(itemSelector))
    const prepended = items.indexOf(session.items[0])
    const isItem = node => node instanceof Element && node.matches(itemSelector)
    if (prepended === -1 || records.some(record => [...record.removedNodes].some(isItem)) ||
        session.items.some((element, index) => items[prepended + index] !== element)) {
      finish()
      return
    }
    if (session.dropping) return
    const ids = items.map(getId)
    const known = new Set(session.items)
    items.forEach(element => { if (!known.has(element)) session.observer.observe(element) })
    Object.assign(session, { items, ids, indexById: new Map(ids.map((id, index) => [id, index])), sourceIndex: session.sourceIndex + prepended })
    measure()
    update()
  }

  /** Layout positions relative to the list, without any translation applied to the cards. */
  function measure() {
    const { list, items } = session
    session.origin = null
    const origin = getOrigin()
    const slots = items.map(element => {
      const bounds = element.getBoundingClientRect()
      const [x, y] = currentTranslation(element)
      return { left: bounds.left - x - origin.left, top: bounds.top - y - origin.top, width: bounds.width, height: bounds.height }
    })
    session.slots = slots
    session.linear = slots.every(slot => Math.abs(slot.left - slots[0].left) < 1)
    list.classList.toggle('reorderGrid', !session.linear)
    session.gap = slots[1].top - slots[0].top - slots[0].height
    session.bounds = {
      left: Math.min(...slots.map(slot => slot.left)),
      top: slots[0].top,
      right: Math.max(...slots.map(slot => slot.left + slot.width)),
      bottom: Math.max(...slots.map(slot => slot.top + slot.height))
    }
  }

  /** @param {PointerEvent} event */
  function onPointerMove(event) {
    if (event.pointerId !== session?.pointerId) return
    session.x = event.clientX
    session.y = event.clientY
    if (!session.started) {
      // The button was released where this window could not see it.
      if (!session.touch && event.buttons === 0) {
        cancel()
        return
      }
      const distance = Math.hypot(session.x - session.startX, session.y - session.startY)
      // A touch that moves before its hold scrolls instead.
      if (session.touch) {
        if (distance > TOUCH_SLOP) cancel()
        return
      }
      if (distance < DRAG_THRESHOLD) return
      begin()
      if (!session) return
    }
    moveWrite.schedule(update)
    autoScroll.start()
  }

  // Measuring the list on every move would also recalculate the styles the
  // previous move changed, so keep its position for the rest of the frame.
  // Scrolls and layout changes around the list, such as a section appearing
  // above it, can move it, so measure it again in the next frame.
  function getOrigin() {
    if (session.origin == null) {
      session.origin = contentOrigin(session.list)
      const active = session
      requestAnimationFrame(() => { active.origin = null })
    }
    return session.origin
  }

  /** @param {Event} event */
  function onScroll(event) {
    if (!session?.started || session.dropping) return
    session.origin = null
    // Bars can stick or hide as the page scrolls, but not as the list scrolls itself.
    if (event.target !== session.scrollers[0]) session.uncovered = null
    update()
  }

  function onResize() {
    if (session.dropping) return
    session.origin = null
    session.uncovered = null
    update()
    // The edge can reach a pointer that rests.
    autoScroll.start()
  }

  function update() {
    if (!session?.started || session.dropping) return
    const { slots, sourceIndex, bounds } = session
    const origin = getOrigin()
    const source = slots[sourceIndex]
    const left = clamp(session.x - origin.left - session.grabX, bounds.left, bounds.right - source.width)
    const top = clamp(session.y - origin.top - session.grabY, bounds.top, bounds.bottom - source.height)

    let targetIndex = sourceIndex
    let nearest = Infinity
    slots.forEach((slot, index) => {
      // Lists compare where the card would rest at each index, so a tall card
      // can pass a shorter one. Grids compare card and cell centers.
      const distance = session.linear
        ? Math.abs(top - (index > sourceIndex ? slot.top + slot.height - source.height : slot.top))
        : Math.hypot(left + source.width / 2 - slot.left - slot.width / 2, top + source.height / 2 - slot.top - slot.height / 2)
      if (distance < nearest) {
        targetIndex = index
        nearest = distance
      }
    })
    session.targetIndex = targetIndex
    applyOffsets([left - source.left, top - source.top])
  }

  function proposedOrder() {
    const { ids, sourceIndex, targetIndex } = session
    const order = ids.filter((_, index) => index !== sourceIndex)
    order.splice(targetIndex, 0, ids[sourceIndex])
    return order
  }

  /** @param {[number, number] | null} draggedOffset Null places the dragged card in its target slot */
  function applyOffsets(draggedOffset) {
    const { items, ids, indexById, slots, sourceIndex } = session
    const draggedItemId = ids[sourceIndex]
    const order = proposedOrder()
    const offsets = new Map()
    if (session.linear) {
      const rects = slots.map((slot, index) => ({ id: ids[index], start: slot.top, size: slot.height }))
      for (const [id, y] of Object.entries(computeReorderOffsets(rects, order, session.gap))) offsets.set(id, [0, y])
    } else {
      order.forEach((id, index) => {
        const from = slots[indexById.get(id)]
        offsets.set(id, [slots[index].left - from.left, slots[index].top - from.top])
      })
    }
    if (draggedOffset) offsets.set(draggedItemId, draggedOffset)
    items.forEach((element, index) => {
      const [x, y] = offsets.get(ids[index]) ?? [0, 0]
      // Long lists only restyle the cards that move. The offsets are sums, whose
      // rounding errors change with every measurement.
      const [previousX, previousY] = session.offsets.get(element) ?? [0, 0]
      if (Math.abs(x - previousX) < 0.01 && Math.abs(y - previousY) < 0.01) return
      session.offsets.set(element, [x, y])
      element.style.translate = x === 0 && y === 0 ? '' : `${x}px ${y}px`
    })
  }

  /** @param {PointerEvent} event */
  function onPointerUp(event) {
    if (event.pointerId !== session?.pointerId) return
    if (!session.started) {
      cancel()
      return
    }
    session.x = event.clientX
    session.y = event.clientY
    moveWrite.cancel()
    update()
    settle(true)
  }

  /**
   * Glides the dragged card into its target slot, or back into its own one,
   * before the DOM order changes underneath it.
   * @param {boolean} drop
   */
  async function settle(drop) {
    const active = session
    releasePointer()
    active.dropping = true
    if (!drop) active.targetIndex = active.sourceIndex
    active.item.classList.add('reorderDropping')
    applyOffsets(null)
    await Promise.allSettled(active.items.flatMap(element => element.getAnimations().map(animation => animation.finished)))
    if (session !== active) return
    try {
      if (active.targetIndex !== active.sourceIndex) {
        commit(active.ids[active.sourceIndex], proposedOrder(), active.targetIndex - active.sourceIndex)
        await nextTick()
      }
    } finally {
      // The cards already show the new order, so clearing their offsets after
      // the DOM update changes nothing on screen. A failed commit must not
      // leave the drag session behind either.
      finish()
    }
  }

  /** @param {KeyboardEvent} event */
  function cancelFromKeyboard(event) {
    if (event.key !== 'Escape' || session?.dropping) return
    event.preventDefault()
    event.stopPropagation()
    settle(false)
  }

  function preventContextMenu(event) {
    event.preventDefault()
    event.stopPropagation()
  }

  /** @param {PointerEvent} event */
  function onPointerCancel(event) {
    // Capturing on the list releases a touch or pen's implicit capture on the pressed element.
    if (event.type === 'lostpointercapture' && event.target !== session?.list) return
    if (event.pointerId === session?.pointerId) cancel()
  }

  function cancel() {
    if (session?.dropping) return
    finish()
  }

  function releasePointer() {
    const { list, pointerId, events } = session
    events.removeEventListener('pointermove', onPointerMove)
    events.removeEventListener('pointerup', onPointerUp)
    events.removeEventListener('pointercancel', onPointerCancel)
    events.removeEventListener('lostpointercapture', onPointerCancel)
    if (list.hasPointerCapture(pointerId)) list.releasePointerCapture(pointerId)
    session.hold?.cancel()
    moveWrite.cancel()
    autoScroll.stop()
  }

  function finish() {
    if (!session) return
    const active = session
    releasePointer()
    session = null
    draggedId.value = null
    window.removeEventListener('contextmenu', preventContextMenu, true)
    active.list.removeEventListener('dragstart', preventDefault)
    window.removeEventListener('blur', cancel)
    if (!active.started) return
    active.observer.disconnect()
    active.mutationObserver.disconnect()
    document.removeEventListener('scroll', onScroll, { capture: true })
    window.removeEventListener('resize', onResize)
    document.removeEventListener('keydown', cancelFromKeyboard, true)
    active.list.classList.remove('reorderActive', 'reorderGrid')
    active.item.classList.remove('reorderDragged', 'reorderDropping')
    active.items.forEach(element => { element.style.translate = '' })
  }

  onBeforeUnmount(finish)

  return { draggedId, onPointerDown, onTouchMove }
}

/**
 * What can scroll the list, innermost first. The list can scroll itself, like
 * the watch page playlist.
 * @param {Element} list
 */
function findScrollers(list) {
  const scrollers = []
  for (let element = list; element && element !== document.body; element = element.parentElement) {
    const { overflowY, position } = getComputedStyle(element)
    if (/auto|scroll/.test(overflowY)) scrollers.push(element)
    // The page behind a dialog doesn't move it.
    if (position === 'fixed') return scrollers
  }
  return [...scrollers, document.scrollingElement]
}

/**
 * Where the list's content starts on screen, so positions stay put when the list scrolls itself.
 * @param {Element} list
 */
function contentOrigin(list) {
  const bounds = list.getBoundingClientRect()
  return { left: bounds.left - list.scrollLeft, top: bounds.top - list.scrollTop }
}

/** @param {Element} element */
function currentTranslation(element) {
  const style = getComputedStyle(element)
  const [x = 0, y = 0] = style.translate === 'none' ? [] : style.translate.split(' ').map(Number.parseFloat)
  // Covers a move transition that is still running from an earlier reorder.
  const matrix = style.transform === 'none' ? null : new DOMMatrixReadOnly(style.transform)
  return [x + (matrix?.m41 ?? 0), y + (matrix?.m42 ?? 0)]
}

/** @param {Event} event */
function preventDefault(event) {
  event.preventDefault()
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max)
}
