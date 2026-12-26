import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'

import store from '../../store/index'
import { getAnimationSpeedMultiplier } from '../../helpers/animationSpeed'
import { createFrameWrite } from '../../helpers/frameWrite'
import { computeReorderOffsets } from '../../helpers/reorderOffsets'
import { lightHaptic } from '../../helpers/mobileHaptics.js'
import { AUTO_SCROLL_EDGE, createEdgeAutoScroll, edgeScrollSpeed } from '../../helpers/edgeAutoScroll'
import { DRAG_HOLD_DELAY, startPointerHold } from '../../helpers/pointerHold'
import { getCapacitorTabService } from '../../tabs/CapacitorTabService'
import { buildShiftedTabIds, getTabIndexShift } from './tabReorder'

/** Hold for actions, then drag along the tablet strip using desktop tab geometry. */
export function useTabletTabReorder({ tabs, viewport, openActions, closeActions, clampScroll }) {
  const heldTabId = ref(null)
  const dragging = ref(false)
  const settling = ref(false)
  const suppressClick = ref(false)
  const holding = computed(() => heldTabId.value !== null)
  let session = null
  /** @type {ReturnType<typeof startPointerHold> | null} */
  let hold = null
  let dropTimer = null
  let clickTimer = null
  // The tabs follow the latest pointer position once per frame.
  const moveWrite = createFrameWrite()

  function reset() {
    moveWrite.cancel()
    hold?.cancel()
    hold = null
    clearTimeout(dropTimer)
    dropTimer = null
    dragAutoScroll.stop()
    const moved = session?.applied?.size > 0 ? session.elements : null
    session = null
    heldTabId.value = null
    dragging.value = settling.value = false
    if (moved) {
      // Drop the offsets without animating back to where the tabs were.
      for (const element of moved.values()) {
        element.style.transition = 'none'
        element.style.removeProperty('translate')
      }
      nextTick(() => {
        clampScroll()
        requestAnimationFrame(() => {
          for (const element of moved.values()) element.style.removeProperty('transition')
        })
      })
    }
  }

  // Offsets change on every move, so they are written to the tabs directly
  // instead of rendering the strip again.
  function applyOffsets(offsets) {
    const { elements, applied, direction } = session
    for (const [id, element] of elements) {
      const offset = offsets[id] ?? 0
      if ((applied.get(id) ?? 0) === offset) continue
      applied.set(id, offset)
      element.style.translate = `${offset * direction}px`
    }
  }

  function releaseClickSuppression() {
    clearTimeout(clickTimer)
    clickTimer = setTimeout(() => { suppressClick.value = false }, 0)
  }

  function cancel() {
    if (holding.value) closeActions()
    reset()
    releaseClickSuppression()
  }

  function start(event, tabId) {
    if (!event.isPrimary || event.button !== 0 || settling.value || event.target.closest('.capacitorTabletTabClose')) return
    reset()
    clearTimeout(clickTimer)
    suppressClick.value = false
    session = { tabId, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, currentX: event.clientX }
    const target = event.target.closest('.capacitorTabletTabTarget')
    // Moving further than the drag threshold resets the session, see move.
    hold = startPointerHold(event, {
      delay: DRAG_HOLD_DELAY,
      onHold: () => {
        const element = viewport.value
        const content = element.querySelector('.capacitorTabletTabs')
        const direction = getComputedStyle(element).direction === 'rtl' ? -1 : 1
        const pinned = new Map(tabs.value.map(tab => [tab.id, tab.isPinned === true]))
        const elements = new Map()
        const rects = Array.from(content.children).map(tab => {
          const rect = tab.getBoundingClientRect()
          const id = tab.querySelector('[data-tab-id]').dataset.tabId
          elements.set(id, tab)
          return { id, start: direction === 1 ? rect.left : -rect.right, size: rect.width, isPinned: pinned.get(id) }
        })
        Object.assign(session, {
          rects,
          elements,
          applied: new Map(),
          direction,
          sourceIndex: rects.findIndex(rect => rect.id === tabId),
          scrollStart: element.scrollLeft,
          maximumScroll: Math.max(0, content.getBoundingClientRect().width - element.clientWidth),
          gap: Number.parseFloat(getComputedStyle(content).columnGap) || 0,
          draggedIds: new Set([tabId]),
          targetIndex: rects.findIndex(rect => rect.id === tabId),
        })
        heldTabId.value = tabId
        suppressClick.value = true
        target.setPointerCapture(event.pointerId)
        openActions(tabId)
        lightHaptic()
      }
    })
  }

  function updatePosition() {
    const { rects, sourceIndex, direction, draggedIds, gap } = session
    const source = rects[sourceIndex]
    const delta = (session.currentX - session.startX + viewport.value.scrollLeft - session.scrollStart) * direction
    const first = rects.findIndex(rect => rect.isPinned === source.isPinned)
    const last = rects.findLastIndex(rect => rect.isPinned === source.isPinned)
    const shift = getTabIndexShift(rects, draggedIds, sourceIndex, source.start + source.size / 2 + delta, first, last)
    session.targetIndex = sourceIndex + shift
    session.order = buildShiftedTabIds(rects.map(rect => rect.id), [session.tabId], shift)
    applyOffsets(computeReorderOffsets(rects, session.order, gap, draggedIds, delta))
  }

  const dragAutoScroll = createEdgeAutoScroll({
    getSpeed: () => {
      const bounds = viewport.value.getBoundingClientRect()
      return edgeScrollSpeed(session.currentX, bounds.left, bounds.right, AUTO_SCROLL_EDGE)
    },
    scrollBy: distance => {
      const element = viewport.value
      const before = element.scrollLeft
      const minimum = session.direction === 1 ? 0 : -session.maximumScroll
      const maximum = session.direction === 1 ? session.maximumScroll : 0
      // A translated tab can enlarge scrollWidth, so retain the real strip's range.
      element.scrollLeft = Math.max(minimum, Math.min(maximum, before + distance))
      if (element.scrollLeft !== before) updatePosition()
    },
  })

  function move(event) {
    if (!session || session.pointerId !== event.pointerId || settling.value) return
    const moved = Math.hypot(event.clientX - session.startX, event.clientY - session.startY) > 8
    if (!holding.value) {
      if (moved) reset()
      return
    }
    if (!moved && !dragging.value) return
    event.preventDefault()
    if (!dragging.value) closeActions()
    dragging.value = true
    session.currentX = event.clientX
    moveWrite.schedule(updatePosition)
    dragAutoScroll.start()
  }

  function finish(event) {
    if (!session || session.pointerId !== event.pointerId || settling.value) return
    dragAutoScroll.stop()
    // The drop uses the order at the last position.
    moveWrite.flush()
    if (!dragging.value) {
      reset()
      releaseClickSuppression()
      return
    }
    dragging.value = false
    settling.value = true
    const active = session
    // Move the dropped tab once its dragging class, which turns off its
    // transition, is gone.
    nextTick(() => {
      if (session === active) applyOffsets(computeReorderOffsets(active.rects, active.order, active.gap))
    })
    dropTimer = setTimeout(() => {
      const { tabId, sourceIndex, targetIndex } = session
      reset()
      if (targetIndex !== sourceIndex && getCapacitorTabService().moveTab(tabId, targetIndex)) lightHaptic()
      releaseClickSuppression()
    }, document.documentElement.dataset.reducedMotion === 'reduce' ? 0 : 160 / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed))
  }

  function preventHoldScroll(event) {
    // A quick swipe scrolls normally; after a hold, the pointer owns the drag.
    if (holding.value && event.touches.length === 1) event.preventDefault()
  }

  function contextMenu(event, tabId) {
    if (session?.tabId === tabId || (event.pointerType === 'touch' && suppressClick.value)) return
    openActions(tabId)
  }

  watch(() => tabs.value.map(tab => `${tab.id}:${tab.isPinned}`).join(','), cancel)
  onBeforeUnmount(() => {
    reset()
    clearTimeout(clickTimer)
  })

  return {
    heldTabId,
    holding,
    dragging,
    settling,
    suppressClick,
    start,
    move,
    finish,
    cancel,
    preventHoldScroll,
    contextMenu,
  }
}
