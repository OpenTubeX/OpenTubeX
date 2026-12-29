import { computed, nextTick, ref, shallowRef, watch } from 'vue'

import { applyAnimationSpeed } from '../helpers/animationSpeed'
import { findSwipeTab, shouldFinishPageSwipe } from '../helpers/capacitorPageSwipe'
import { getFixedBackgroundContainment } from '../helpers/fixedBackground'
import { createFrameWrite } from '../helpers/frameWrite'
import { holdPageGesture } from '../helpers/pageGestures'
import { withTimeoutFallback } from '../../sharedUtils.js'

/**
 * Swipes on the phone header between the neighboring tabs, and pulls down on
 * it to open the tab organizer. The handlers go on the header's capture phase.
 * @param {object} options
 * @param {import('vuex').Store} options.store
 * @param {import('vue').Ref<{ organizerSwipe?: object } | null>} options.topNav
 * @param {import('vue').Ref<boolean>} options.isAnyPromptOpen
 * @param {import('vue').Ref<string | null>} options.activeTabId
 * @param {import('vue').Ref<string | null>} options.presentedTabId
 * @param {{ activateTab: (tabId: string) => Promise<unknown> } | null} options.capacitorTabService
 */
export function usePageSwipe({ store, topNav, isAnyPromptOpen, activeTabId, presentedTabId, capacitorTabService }) {
  const isCapacitor = process.env.IS_CAPACITOR

  const pageSwipeNeighborIds = computed(() => {
    if (!isCapacitor || activeTabId.value !== presentedTabId.value) return []
    return [-1, 1]
      .map(direction => findSwipeTab(store.getters.getTabs, presentedTabId.value, direction)?.id)
      .filter(Boolean)
  })

  const organizerSwipeActive = ref(false)
  const organizerPrewarming = ref(false)
  const pageSwipe = shallowRef(null)
  // The pages slide out of the viewport sideways, which must not evict their rows.
  let pageSwipeGestureHold = null
  function releasePageSwipeGesture() {
    pageSwipeGestureHold?.()
    pageSwipeGestureHold = null
  }
  watch(() => pageSwipe.value !== null, swiping => {
    if (swiping) {
      pageSwipeGestureHold ??= holdPageGesture()
    } else {
      releasePageSwipeGesture()
    }
  }, { flush: 'sync' })
  let pageSwipePointer = null
  let pageSwipeClickPointerId = null
  let pageSwipeClickTimeout = null
  /**
   * The two tabs a page swipe moves. They follow the finger with a transform set
   * here, so a move neither renders them again nor lays them out.
   * @typedef {{ element: HTMLElement | null, animation: Animation | null, fields: { element: HTMLElement, name: string }[] }} PageSwipePart
   * @type {{ fromId: string, toId: string, from: PageSwipePart, to: PageSwipePart } | null}
   */
  let pageSwipeDom = null
  // The latest position of the finger, which the next frame writes.
  const pageSwipeWrite = createFrameWrite()

  /** @param {string} tabId @returns {PageSwipePart} */
  function createPageSwipePart(tabId) {
    const element = document.querySelector(`.tabContent[data-tab-id="${CSS.escape(tabId)}"]`)
    return { element: element instanceof HTMLElement ? element : null, animation: null, fields: [] }
  }

  /** @param {PageSwipePart} part */
  function resetPageSwipePart(part) {
    part.animation?.cancel()
    part.animation = null
    part.element?.style.removeProperty('transform')
    for (const { element, name } of part.fields) element.style.removeProperty(name)
    part.fields = []
  }

  function clearPageSwipeDom() {
    pageSwipeWrite.cancel()
    if (!pageSwipeDom) return
    resetPageSwipePart(pageSwipeDom.from)
    resetPageSwipePart(pageSwipeDom.to)
    pageSwipeDom = null
  }

  function getPageSwipeTransform(offset) {
    return `translate3d(${offset}px, 0, 0)`
  }

  function applyPageSwipeTransform(fromId, toId, direction, offset, width) {
    if (!pageSwipeDom || pageSwipeDom.fromId !== fromId || pageSwipeDom.toId !== toId) {
      clearPageSwipeDom()
      const dom = { fromId, toId, from: createPageSwipePart(fromId), to: createPageSwipePart(toId) }
      pageSwipeDom = dom
      // The transform makes each tab contain the fixed card fields of themes
      // that paint them, see getFixedBackgroundContainment. Measure them once
      // the render for this swipe has positioned the incoming tab.
      nextTick(() => {
        if (pageSwipeDom !== dom) return
        for (const part of [dom.from, dom.to]) {
          if (!part.element) continue
          part.fields = getFixedBackgroundContainment(part.element)
          for (const { element, name, value } of part.fields) element.style.setProperty(name, value)
        }
      })
    }
    pageSwipeDom.from.element?.style.setProperty('transform', getPageSwipeTransform(offset))
    pageSwipeDom.to.element?.style.setProperty('transform', getPageSwipeTransform(offset + direction * width))
    return pageSwipeDom
  }

  function clearPageSwipeClick() {
    window.clearTimeout(pageSwipeClickTimeout)
    pageSwipeClickTimeout = null
    pageSwipeClickPointerId = null
  }

  function startPageSwipe(event) {
    if (event.isPrimary) clearPageSwipeClick()
    if (!isCapacitor || event.pointerType !== 'touch' || !event.isPrimary ||
        pageSwipe.value || organizerSwipeActive.value || isAnyPromptOpen.value ||
        activeTabId.value !== presentedTabId.value ||
        !event.target.closest('.topNavInner') ||
        event.target.closest('input, textarea, select, [contenteditable], dialog, [role="dialog"], [role="menu"], .dropdownLayer, .ft-input-component .options')) return

    const area = document.querySelector('.app > .routerView')?.getBoundingClientRect()
    if (!area?.width) return
    pageSwipePointer = {
      id: event.pointerId,
      fromId: presentedTabId.value,
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
      width: area.width,
      scrollTop: window.scrollY,
      // Where the tabs' container starts in the document, below the header.
      containerTop: area.top + window.scrollY,
      dragging: false,
      hadMoveFrame: false,
      canceled: false
    }
  }

  function movePageSwipe(event) {
    const pointer = pageSwipePointer
    if (!pointer || pointer.id !== event.pointerId || pointer.canceled) return

    const distance = event.clientX - pointer.x
    const verticalDistance = Math.abs(event.clientY - pointer.y)
    if (!pointer.dragging) {
      if (Math.max(Math.abs(distance), verticalDistance) < 10) return
      if (verticalDistance > Math.abs(distance) * 1.2) {
        const organizer = topNav.value?.organizerSwipe
        if (event.clientY <= pointer.y || !organizer?.begin()) {
          pageSwipePointer = null
          return
        }
        pointer.organizer = organizer
        organizerSwipeActive.value = true
      } else if (Math.abs(distance) < verticalDistance * 1.2) {
        return
      }
    }

    if (isAnyPromptOpen.value || activeTabId.value !== pointer.fromId || presentedTabId.value !== pointer.fromId) {
      // Keep tracking the release so cancellation cannot turn a drag into a click.
      pointer.canceled = true
      clearPageSwipeDom()
      pageSwipe.value = null
      if (pointer.organizer) {
        pointer.organizer.cancel()
        organizerSwipeActive.value = false
      }
      return
    }

    if (!pointer.dragging) {
      pointer.dragging = true
      pageSwipeClickPointerId = event.pointerId
      // A drag that starts with the release has nothing left to capture.
      if (event.type !== 'pointerup') event.currentTarget.setPointerCapture(event.pointerId)
    }
    event.preventDefault()

    if (pointer.organizer) {
      const { organizer } = pointer
      const distance = event.clientY - pointer.y
      pageSwipeWrite.schedule(() => organizer.update(distance))
      return
    }

    const direction = distance < 0 ? 1 : -1
    const target = findSwipeTab(store.getters.getTabs, pointer.fromId, direction)
    if (!target) {
      clearPageSwipeDom()
      if (pageSwipe.value !== null) pageSwipe.value = null
      return
    }
    const offset = Math.max(-pointer.width, Math.min(pointer.width, distance))
    const current = pageSwipe.value
    if (current?.fromId === pointer.fromId && current.toId === target.id && current.direction === direction) {
      // Update the transform imperatively on the DOM so dragging triggers no
      // Vue re-renders, style recalculations, layouts, or repaints.
      current.offset = offset
    } else {
      pageSwipe.value = {
        fromId: pointer.fromId,
        toId: target.id,
        direction,
        offset,
        width: pointer.width,
        scrollTop: pointer.scrollTop,
        containerTop: pointer.containerTop
      }
    }
    const { fromId, width } = pointer
    pageSwipeWrite.schedule(() => applyPageSwipeTransform(fromId, target.id, direction, offset, width))
    if (event.type !== 'pointerup') pointer.hadMoveFrame = true
  }

  function suppressPageSwipeClick(event) {
    if (event.detail === 0 || event.pointerId !== pageSwipeClickPointerId) return
    clearPageSwipeClick()
    event.preventDefault()
    event.stopPropagation()
  }

  async function finishPageSwipe(event, canceled = false) {
    const pointer = pageSwipePointer
    if (!pointer || pointer.id !== event.pointerId) return
    const hadMoveFrame = pointer.hadMoveFrame
    // A busy page can merge its last moves, even the first one past the drag
    // threshold, into the release, so a drag ends where the finger lifted, not
    // at the last move the page handled.
    if (!canceled) movePageSwipe(event)
    // The settle animation starts from the release position.
    pageSwipeWrite.flush()
    pageSwipePointer = null
    // Keep suppression for the click dispatched with pointerup, then expire it
    // even when capture release or cancellation produces no click.
    if (pointer.dragging) pageSwipeClickTimeout = window.setTimeout(clearPageSwipeClick, 0)
    if (pointer.organizer) {
      try {
        await pointer.organizer.finish(event.timeStamp - pointer.time, canceled || pointer.canceled || isAnyPromptOpen.value || activeTabId.value !== pointer.fromId || presentedTabId.value !== pointer.fromId)
      } finally {
        organizerSwipeActive.value = false
      }
      return
    }
    const swipe = pageSwipe.value
    if (!swipe) return

    const commit = !canceled && !isAnyPromptOpen.value && shouldFinishPageSwipe(swipe.offset, swipe.width, event.timeStamp - pointer.time) &&
      findSwipeTab(store.getters.getTabs, swipe.fromId, swipe.direction)?.id === swipe.toId
    const targetOffset = commit ? -swipe.direction * swipe.width : 0
    const reducedMotion = document.documentElement.dataset.reducedMotion === 'reduce'
    if (!reducedMotion && !hadMoveFrame) {
      // All moves merged into the release: let the incoming tab render once first.
      await nextTick()
      await new Promise(resolve => requestAnimationFrame(resolve))
      if (pageSwipe.value !== swipe) return
    }
    const settledSwipe = { ...swipe, offset: targetOffset }
    pageSwipe.value = settledSwipe
    await nextTick()
    if (pageSwipe.value !== settledSwipe) return
    if (reducedMotion) {
      applyPageSwipeTransform(swipe.fromId, swipe.toId, swipe.direction, targetOffset, swipe.width)
    } else {
      const dom = applyPageSwipeTransform(swipe.fromId, swipe.toId, swipe.direction, swipe.offset, swipe.width)
      const timing = { duration: 200, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'forwards' }
      const edge = swipe.direction * swipe.width
      const finished = [[dom.from, 0], [dom.to, edge]].map(([part, start]) => {
        if (!part.element) return null
        part.animation = applyAnimationSpeed(part.element.animate([
          { transform: getPageSwipeTransform(swipe.offset + start) },
          { transform: getPageSwipeTransform(targetOffset + start) }
        ], timing))
        return part.animation.finished.catch(() => {})
      })
      // The timeout covers the slowest 25% animation-speed setting if the page is hidden.
      await withTimeoutFallback(Promise.all(finished), 1000)
    }
    if (pageSwipe.value !== settledSwipe) return
    try {
      if (commit && !isAnyPromptOpen.value && activeTabId.value === swipe.fromId && presentedTabId.value === swipe.fromId &&
          findSwipeTab(store.getters.getTabs, swipe.fromId, swipe.direction)?.id === swipe.toId) {
        // The incoming tab ended where it is laid out. Presenting it moves it and
        // restores its scroll position, which its transform and the card field
        // insets measured for it would no longer match.
        if (pageSwipeDom) resetPageSwipePart(pageSwipeDom.to)
        await capacitorTabService.activateTab(swipe.toId)
      }
    } finally {
      clearPageSwipeDom()
      pageSwipe.value = null
    }
  }

  /** Lets the phone tab organizer draw once before its first opening, see its prewarm(). */
  async function prewarmTabOrganizer() {
    const organizer = topNav.value?.organizerSwipe
    if (!organizer || document.visibilityState !== 'visible' || pageSwipePointer || pageSwipe.value ||
      organizerSwipeActive.value || isAnyPromptOpen.value || activeTabId.value !== presentedTabId.value) return
    organizerPrewarming.value = true
    try {
      await organizer.prewarm()
    } finally {
      organizerPrewarming.value = false
    }
  }

  function cancelPageSwipe(event) {
    if (event) {
      finishPageSwipe(event, true)
      return
    }
    clearPageSwipeClick()
    clearPageSwipeDom()
    topNav.value?.organizerSwipe?.cancel()
    organizerSwipeActive.value = false
    pageSwipePointer = null
    pageSwipe.value = null
  }

  return {
    pageSwipe,
    pageSwipeNeighborIds,
    organizerSwipeActive,
    organizerPrewarming,
    startPageSwipe,
    movePageSwipe,
    finishPageSwipe,
    cancelPageSwipe,
    suppressPageSwipeClick,
    prewarmTabOrganizer,
    releasePageSwipeGesture,
  }
}
