import { nextTick, onBeforeUnmount, ref, watch } from 'vue'

import { moveItemByVisibleOffset } from '../../orderedItems'
import { computeReorderOffsets } from '../helpers/reorderOffsets'
import { isReducedMotionEnabled } from '../helpers/reducedMotion'

/**
 * Saves a step of a row's move buttons. Vue can take the row out of the document to move it,
 * which drops the button's focus, so this restores it for the next step.
 *
 * @param {() => Promise<boolean>} save
 * @returns {Promise<boolean>} whether the new order was saved
 */
export async function saveMoveStep(save) {
  const button = document.activeElement
  const saved = await save()
  await nextTick()
  if (document.activeElement === document.body) button?.focus()
  return saved
}

/**
 * Reorders sibling rows in place, using the same geometry as the tab strip.
 * Only commits on release; nested lists remain independent reorder groups.
 *
 * @param {object} options
 * @param {import('vue').ComputedRef<string[]>} options.items
 * @param {string} options.rowSelector
 * @param {string} options.itemIdAttribute
 * @param {(items: string[], movedId: string) => Promise<boolean>} options.updateItems
 * @param {(itemId: string, position: number, total: number) => void} options.announceMoved
 */
export function useOrderedItemReorder({ items, rowSelector, itemIdAttribute, updateItems, announceMoved }) {
  const draggedItemId = ref(null)
  const settling = ref(false)
  let session = null
  let scrollFrame = null

  // Offsets change on every move. Writing them to the rows directly keeps the
  // list's template, which can hold a long queue, from rendering again.
  function applyOffsets(offsets) {
    const { rows, ids, applied } = session
    rows.forEach((row, index) => {
      const offset = offsets[ids[index]] ?? 0
      if ((applied[index] ?? 0) === offset) return
      applied[index] = offset
      row.style.transform = `translateY(${offset}px)`
    })
  }

  function rowStyle(id) {
    if (!session || !session.ids.includes(id)) return undefined
    const dragged = draggedItemId.value === id
    return {
      transition: session.reducedMotion || (dragged && !settling.value) ? 'none' : 'transform 160ms ease',
      zIndex: dragged ? 2 : 1,
      position: 'relative',
      backgroundColor: 'var(--reorder-row-color, var(--card-bg-color))',
      boxShadow: dragged ? '0 4px 12px rgb(0 0 0 / 18%)' : undefined,
    }
  }

  function startPointerDrag(event, itemId) {
    if (!event.isPrimary || event.button !== 0 || session) return
    const handle = event.currentTarget
    const row = handle.closest(rowSelector)
    const list = row?.parentElement
    if (!list) return
    const rows = [...list.children].filter(element => element.matches(rowSelector))
    const rects = rows.map(element => {
      const bounds = element.getBoundingClientRect()
      return { id: element.getAttribute(itemIdAttribute), start: bounds.top, size: bounds.height }
    })
    const ids = rects.map(rect => rect.id)
    const sourceIndex = ids.indexOf(itemId)
    if (sourceIndex < 0) return
    let scroller = list
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
    session = {
      handle,
      rows,
      rects,
      ids,
      sourceIndex,
      scroller,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      currentX: event.clientX,
      currentY: event.clientY,
      scrollStart: scroller?.scrollTop ?? 0,
      gap: rects.length > 1 ? rects[1].start - rects[0].start - rects[0].size : 0,
      order: ids,
      applied: [],
      lastScrollTime: null,
      reducedMotion: isReducedMotionEnabled(),
    }
    handle.setPointerCapture(event.pointerId)
    scroller?.addEventListener('scroll', scheduleFrame)
    window.addEventListener('resize', stopDragging)
    window.addEventListener('blur', stopDragging)
    document.addEventListener('keydown', cancelFromKeyboard, true)
    // A responsive reflow invalidates the geometry, but fractional dimensions do not.
    const sizes = rows.map(element => element.getBoundingClientRect())
    session.observer = new ResizeObserver(() => {
      if (rows.some((element, index) => {
        const bounds = element.getBoundingClientRect()
        return Math.abs(bounds.width - sizes[index].width) > 0.01 || Math.abs(bounds.height - sizes[index].height) > 0.01
      })) stopDragging()
    })
    rows.forEach(element => session.observer.observe(element))
  }

  function movePointerDrag(event) {
    if (!session || event.pointerId !== session.pointerId || settling.value) return
    session.currentX = event.clientX
    session.currentY = event.clientY
    if (!draggedItemId.value && Math.hypot(event.clientX - session.startX, event.clientY - session.startY) < 4) return
    event.preventDefault()
    draggedItemId.value = session.ids[session.sourceIndex]
    scheduleFrame()
  }

  // Pointer moves and scrolls only record what changed. One frame reads the
  // layout and then writes the offsets, instead of reading after each write.
  function scheduleFrame() {
    if (scrollFrame === null && session) scrollFrame = requestAnimationFrame(dragFrame)
  }

  function updatePosition() {
    if (!session || !draggedItemId.value || settling.value) return
    const { rects, ids, sourceIndex, gap, scroller } = session
    const source = rects[sourceIndex]
    const delta = session.currentY - session.startY + (scroller?.scrollTop ?? 0) - session.scrollStart
    const offset = Math.max(rects[0].start - source.start, Math.min(
      rects.at(-1).start + rects.at(-1).size - source.start - source.size, delta
    ))
    const draggedIds = new Set([draggedItemId.value])
    // Use each possible resting position, so a tall category can move past a
    // shorter one without its dragged bounds escaping the list's scroll range.
    let targetIndex = sourceIndex
    let nearest = Math.abs(offset)
    for (let index = 0; index < rects.length; index++) {
      const destination = index > sourceIndex
        ? rects[index].start + rects[index].size - source.size
        : rects[index].start
      const distance = Math.abs(source.start + offset - destination)
      if (distance < nearest) {
        targetIndex = index
        nearest = distance
      }
    }
    const order = ids.filter(id => id !== draggedItemId.value)
    order.splice(targetIndex, 0, draggedItemId.value)
    session.order = order
    applyOffsets(computeReorderOffsets(rects, order, gap, draggedIds, offset))
  }

  function dragFrame(time) {
    scrollFrame = null
    if (!session || settling.value || !draggedItemId.value) return
    const { scroller, currentX, currentY } = session
    let speed = 0
    if (scroller) {
      const bounds = scroller.getBoundingClientRect()
      const edge = Math.min(40, bounds.height / 3)
      speed = currentX < bounds.left || currentX > bounds.right
        ? 0
        : currentY < bounds.top + edge
          ? -Math.min(1, (bounds.top + edge - currentY) / edge)
          : Math.max(0, Math.min(1, (currentY - bounds.bottom + edge) / edge))
    }
    if (speed === 0) {
      session.lastScrollTime = null
    } else {
      const elapsed = session.lastScrollTime === null ? 16 : Math.min(time - session.lastScrollTime, 32)
      scroller.scrollBy({ top: speed * 600 * elapsed / 1000, behavior: 'instant' })
      session.lastScrollTime = time
    }
    updatePosition()
    // Keep scrolling while the pointer rests near an edge.
    if (speed !== 0) scrollFrame = requestAnimationFrame(dragFrame)
  }

  async function endPointerDrag(event) {
    if (!session || event.pointerId !== session.pointerId || settling.value) return
    movePointerDrag(event)
    // Apply the last position now, as the pending frame is cancelled below.
    updatePosition()
    if (!draggedItemId.value) {
      stopDragging()
      return
    }
    const active = session
    const id = draggedItemId.value
    settling.value = true
    cancelAnimationFrame(scrollFrame)
    scrollFrame = null
    // Let the dragged row's transition apply before it moves to its slot.
    await nextTick()
    if (session !== active) return
    applyOffsets(computeReorderOffsets(active.rects, active.order, active.gap))
    // Wait for the actual transitions, including the user's animation speed.
    await Promise.allSettled(active.rows.flatMap(row => row.getAnimations().map(animation => animation.finished)))
    if (session !== active) return
    const position = active.order.indexOf(id)
    if (position !== active.sourceIndex) {
      const reordered = moveItemByVisibleOffset(items.value, active.ids, id, position - active.sourceIndex)
      stopDragging()
      if (await updateItems(reordered, id)) announceMoved(id, position, active.ids.length)
    } else {
      stopDragging()
    }
  }

  function cancelPointerDrag(event) {
    if (session?.pointerId === event.pointerId && !settling.value) stopDragging()
  }

  function cancelFromKeyboard(event) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    stopDragging()
  }

  function stopDragging() {
    const active = session
    if (!active) return
    session = null
    cancelAnimationFrame(scrollFrame)
    scrollFrame = null
    active.observer.disconnect()
    active.scroller?.removeEventListener('scroll', scheduleFrame)
    window.removeEventListener('resize', stopDragging)
    window.removeEventListener('blur', stopDragging)
    document.removeEventListener('keydown', cancelFromKeyboard, true)
    // Clear transitions together with offsets to avoid animating back after commit.
    active.rows.forEach((row, index) => {
      if (active.applied[index] === undefined) return
      row.style.removeProperty('transition')
      row.style.removeProperty('transform')
    })
    draggedItemId.value = null
    settling.value = false
    if (active.handle.hasPointerCapture(active.pointerId)) active.handle.releasePointerCapture(active.pointerId)
  }

  watch(items, stopDragging)
  onBeforeUnmount(stopDragging)

  return { draggedItemId, rowStyle, startPointerDrag, movePointerDrag, endPointerDrag, cancelPointerDrag, stopDragging }
}
