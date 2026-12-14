import { nextTick, onBeforeUnmount, ref } from 'vue'

import { lightHaptic } from '../helpers/mobileHaptics.js'
import { createFrameWrite } from '../helpers/frameWrite'
import { computeReorderOffsets } from '../helpers/reorderOffsets'
import { getViewportHeight } from '../helpers/viewport'

export { droppedIndex } from '../../orderedItems'

const DRAG_THRESHOLD = 4
// Touch picks up clickable handles after a still hold, like the tablet tab strip.
const TOUCH_HOLD_DELAY = 400
const TOUCH_SLOP = 8
const SCROLL_EDGE = 64
// CSS pixels per second with the pointer at the scroller's edge.
const SCROLL_SPEED = 900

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
 * @param {(id: string, order: string[]) => void} options.commit Receives the rendered items' new order and must render it on the next tick
 * @param {boolean} [options.clickableHandles] For handles that are links or buttons themselves: a press
 *   still focuses and clicks them, and the pointer is only captured once it moves. Touch scrolls as usual and
 *   picks a handle up after a still hold; bind the returned `onTouchMove` on the list so the hold can stop scrolling.
 */
export function useGridReorder({ itemSelector, handleSelector, getId, commit, clickableHandles = false }) {
  /** @type {import('vue').Ref<string | null>} Set while a card is dragged or settles */
  const draggedId = ref(null)
  let session = null
  let scrollFrame = null
  // The cards follow the latest pointer position once per frame.
  const moveWrite = createFrameWrite()
  let lastScrollTime = null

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
      session.holdTimer = setTimeout(() => {
        begin()
        if (session?.started) lightHaptic()
      }, TOUCH_HOLD_DELAY)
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
    Object.assign(session, { started: true, items, ids, indexById: new Map(ids.map((id, index) => [id, index])), sourceIndex })
    if (clickableHandles) {
      list.setPointerCapture(session.pointerId)
      suppressReleaseClick(session.pointerId)
    }
    measure()
    const { origin } = session
    const source = session.slots[sourceIndex]
    // Keep the card's grab point under the pointer.
    session.grabX = session.startX - origin.left - source.left
    session.grabY = session.startY - origin.top - source.top
    // The list can scroll itself, like the watch page playlist.
    let scroller = list
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
    session.scroller = scroller ?? document.scrollingElement
    // Cards that render or reflow during the drag move the slots.
    session.observer = new ResizeObserver(() => {
      measure()
      update()
    })
    items.forEach(element => session.observer.observe(element))
    session.mutationObserver = new MutationObserver(addItems)
    session.mutationObserver.observe(list, { childList: true })
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    document.addEventListener('keydown', cancelFromKeyboard, true)
    list.classList.add('reorderActive')
    item.classList.add('reorderDragged')
    draggedId.value = session.ids[sourceIndex]
  }

  /**
   * Takes in the items a next page appends. Any other change, such as another
   * window removing an item, no longer matches the measured items.
   * @param {MutationRecord[]} records
   */
  function addItems(records) {
    if (session.dropping) return
    const items = [...session.list.children].filter(element => element.matches(itemSelector))
    if (records.some(record => record.removedNodes.length > 0) || session.items.some((element, index) => items[index] !== element)) {
      cancel()
      return
    }
    const ids = items.map(getId)
    items.slice(session.items.length).forEach(element => session.observer.observe(element))
    Object.assign(session, { items, ids, indexById: new Map(ids.map((id, index) => [id, index])) })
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
    if (scrollFrame === null) scrollFrame = requestAnimationFrame(autoScroll)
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

  function onScroll() {
    if (!session?.started || session.dropping) return
    session.origin = null
    update()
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
      const translate = x === 0 && y === 0 ? '' : `${x}px ${y}px`
      // Long lists only restyle the cards that move.
      if (element.style.translate !== translate) element.style.translate = translate
    })
  }

  function autoScroll(time) {
    scrollFrame = null
    if (!session?.started || session.dropping) return
    const { scroller, y } = session
    const view = scroller === document.scrollingElement
      ? { top: 0, bottom: getViewportHeight() }
      : scroller.getBoundingClientRect()
    const edge = Math.min(SCROLL_EDGE, (view.bottom - view.top) / 4)
    const speed = y < view.top + edge
      ? -Math.min(1, (view.top + edge - y) / edge)
      : Math.min(1, Math.max(0, (y - view.bottom + edge) / edge))
    if (speed === 0) {
      lastScrollTime = null
      return
    }
    const elapsed = lastScrollTime === null ? 16 : Math.min(time - lastScrollTime, 32)
    lastScrollTime = time
    scroller.scrollBy({ top: speed * SCROLL_SPEED * elapsed / 1000, behavior: 'instant' })
    scrollFrame = requestAnimationFrame(autoScroll)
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
        commit(active.ids[active.sourceIndex], proposedOrder())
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
    clearTimeout(session.holdTimer)
    moveWrite.cancel()
    cancelAnimationFrame(scrollFrame)
    scrollFrame = null
    lastScrollTime = null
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
    document.removeEventListener('keydown', cancelFromKeyboard, true)
    active.list.classList.remove('reorderActive', 'reorderGrid')
    active.item.classList.remove('reorderDragged', 'reorderDropping')
    active.items.forEach(element => { element.style.translate = '' })
  }

  onBeforeUnmount(finish)

  return { draggedId, onPointerDown, onTouchMove }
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

/**
 * Releasing a drag, even a cancelled one, would otherwise click the handle it started on.
 * @param {number} pointerId
 */
export function suppressReleaseClick(pointerId) {
  const suppress = event => {
    // Keyboard activations are never the release's click.
    if (event.detail === 0) return
    event.preventDefault()
    event.stopPropagation()
  }
  const stop = () => {
    window.removeEventListener('click', suppress, true)
    window.removeEventListener('blur', stop)
    window.removeEventListener('pointerdown', stop, true)
    window.removeEventListener('pointerup', release, true)
    window.removeEventListener('pointercancel', release, true)
  }
  const release = event => {
    if (event.pointerId !== pointerId) return
    // The click follows the pointerup in the same task.
    setTimeout(stop)
  }
  window.addEventListener('click', suppress, true)
  // The release can go to another window, which a later press or losing focus reveals.
  window.addEventListener('blur', stop)
  window.addEventListener('pointerdown', stop, true)
  window.addEventListener('pointerup', release, true)
  window.addEventListener('pointercancel', release, true)
}

/** @param {Event} event */
function preventDefault(event) {
  event.preventDefault()
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max)
}
