import { nextTick, onBeforeUnmount, watch } from 'vue'
import { applyAnimationSpeed } from '../helpers/animationSpeed'
import { createFrameWrite } from '../helpers/frameWrite'
import { combineAndroidBackPreviews, registerAndroidBackSheet, settleAndroidBackAnimation } from '../helpers/androidBackGesture'
import { createAndroidBackSlidePreview } from '../helpers/androidBackSlide'
import { holdPageGesture } from '../helpers/pageGestures'
import { isReducedMotionEnabled } from '../helpers/reducedMotion'
import { HIDDEN_MODAL_BACKDROP, getModalBackdropStyle, takeOverLeavingModalBackdrop, trackLeavingModalBackdrop } from '../helpers/modalBackdropHandoff'

const BACK_PREVIEW_DURATION = 180

/**
 * The dim and blur behind a sheet: a sibling before the sheet with
 * `data-bottom-sheet-backdrop`, see `.bottomSheetBackdrop`.
 * @param {Element} container The element holding both
 * @returns {HTMLElement}
 */
function getSheetBackdrop(container) {
  return container.querySelector(':scope > [data-bottom-sheet-backdrop]')
}

// Shared by navigation and context sheets. Native upward scrolling remains
// available; downward pulls only take over at the top of the touched scrollport.
// `canDismissOnBack` is false while Back would return to a parent submenu.
// `submenu` slides the submenu's view off the sheet when Back returns from it.
export function useBottomSheetDismiss(sheet, dismiss, { canDismissOnBack = () => true, submenu = null } = {}) {
  let drag = null
  // The sheet follows the latest drag position once per frame.
  const dragWrite = createFrameWrite()
  let suppressClick = false
  let sheetAnimation = null
  let isLeaving = false
  let backPreview = null
  // Background work waits while a drag moves the sheet and until it settles.
  let releasePageGesture = null

  function releaseDragGesture() {
    releasePageGesture?.()
    releasePageGesture = null
  }

  function cancelBackPreview() {
    backPreview?.forEach(animation => animation.cancel())
    backPreview = null
  }

  if (process.env.IS_CAPACITOR && !process.env.IS_IOS) {
    watch(sheet, (element, _previous, onCleanup) => {
      if (!element) return
      const returnPreview = submenu && createAndroidBackSlidePreview({
        getTarget: () => {
          const view = submenu.getElement()
          // Nothing waits behind a submenu, so its view casts no shadow.
          return view && { element: view, area: element, styles: { 'box-shadow': 'none' } }
        },
        back: async () => { await submenu.back() },
        isAvailable: () => sheet.value === element && !isLeaving && !drag?.active && !canDismissOnBack()
      })
      const unregister = registerAndroidBackSheet(element, combineAndroidBackPreviews([returnPreview, {
        begin() {
          if (isLeaving || drag?.active || isReducedMotionEnabled() || !canDismissOnBack()) return false
          const transform = getComputedStyle(element).transform
          sheetAnimation?.cancel()
          const timing = { duration: BACK_PREVIEW_DURATION, fill: 'both' }
          const backdrop = getSheetBackdrop(element.parentElement)
          backPreview = [
            element.animate([{ transform }, { transform: 'translateY(100%)' }], timing),
            backdrop.animate([getModalBackdropStyle(backdrop), HIDDEN_MODAL_BACKDROP], timing)
          ].map(animation => {
            applyAnimationSpeed(animation)
            animation.pause()
            return animation
          })
          return true
        },
        update(progress) {
          backPreview?.forEach(animation => { animation.currentTime = progress * BACK_PREVIEW_DURATION })
        },
        async finish(commit) {
          const current = backPreview
          if (!current) return
          await Promise.all(current.map(animation => settleAndroidBackAnimation(animation, commit)))
          if (backPreview !== current) return
          if (!commit) return cancelBackPreview()
          // The leave transition keeps the finished preview instead of animating again.
          dismiss()
          await nextTick()
          if (backPreview === current) cancelBackPreview()
        },
        cancel: cancelBackPreview,
      }]))
      onCleanup(() => {
        unregister()
        cancelBackPreview()
        returnPreview?.cancel()
      })
    }, { immediate: true, flush: 'post' })
  }

  function clearDrag() {
    dragWrite.cancel()
    drag = null
    window.removeEventListener('pointermove', movePointer, true)
    window.removeEventListener('pointerup', endPointer, true)
    window.removeEventListener('pointercancel', cancelPointer, true)
    window.removeEventListener('touchend', endTouch, true)
    window.removeEventListener('touchcancel', cancelDrag, true)
  }

  function startDrag(event) {
    if (!sheet.value || isLeaving || event.button !== 0 || event.isPrimary === false || drag) return
    suppressClick = false
    const handle = event.target.closest('.bottomSheetHandle')
    // Check the touched content and ancestor scrollports up to the fixed sheet.
    if (!handle) {
      for (let element = event.target; element && element !== sheet.value; element = element.parentElement) {
        if (element.scrollTop > 1) return
      }
    }
    drag = { id: event.pointerId, touch: event.pointerType === 'touch', handle: !!handle, x: event.clientX, y: event.clientY, offset: 0, active: false }
    window.addEventListener('pointermove', movePointer, true)
    window.addEventListener('pointerup', endPointer, true)
    window.addEventListener('pointercancel', cancelPointer, true)
    window.addEventListener('touchend', endTouch, true)
    window.addEventListener('touchcancel', cancelDrag, true)
  }

  function move(x, y, event) {
    const distance = y - drag.y
    if (!drag.active) {
      if (Math.max(Math.abs(distance), Math.abs(x - drag.x)) < 8) return
      if (distance <= 0 || Math.abs(x - drag.x) > distance) {
        // The handle is also the close button, so a cancelled drag must not close the sheet on release.
        if (drag.handle) suppressClick = true
        clearDrag()
        return
      }
      const transform = getComputedStyle(sheet.value).transform
      drag.originOffset = transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42
      sheetAnimation?.cancel()
      drag.active = true
      releasePageGesture ??= holdPageGesture()
      drag.start = performance.now()
      drag.startOffset = distance
      suppressClick = true
    }
    if (event.cancelable) event.preventDefault()
    drag.offset = Math.max(0, distance)
    const position = `translateY(${drag.originOffset + drag.offset}px)`
    dragWrite.schedule(() => {
      if (sheet.value) sheet.value.style.transform = position
    })
  }

  function movePointer(event) {
    if (drag?.id === event.pointerId && !drag.touch) move(event.clientX, event.clientY, event)
  }
  function moveTouch(event) {
    if (!drag?.touch) return
    if (event.touches.length !== 1) return cancelDrag()
    const touch = event.touches[0]
    move(touch.clientX, touch.clientY, event)
  }
  function finish() {
    // Settling starts from where the finger lifted.
    dragWrite.flush()
    const { active, offset, start, startOffset } = drag
    clearDrag()
    if (!active) return
    // Match the timed distance to its first movement sample. A release-only
    // sample has no measured movement and cannot establish flick velocity.
    const elapsed = performance.now() - start
    if (offset > 80 || (offset > 20 && elapsed > 0 && (offset - startOffset) / elapsed > 0.6)) {
      dismiss()
      // The leave transition releases the gesture once the sheet is gone.
      nextTick(() => {
        if (!isLeaving) releaseDragGesture()
      })
    } else {
      const element = sheet.value
      const transform = element.style.transform
      element.style.transform = ''
      const settling = sheetAnimation = animate(element, [
        { transform }, { transform: 'translateY(0)' }
      ], 140)
      const settled = () => {
        if (sheetAnimation === settling && !drag?.active) releaseDragGesture()
      }
      settling.finished.then(settled, settled)
    }
  }
  function endPointer(event) {
    if (drag?.id !== event.pointerId || drag.touch) return
    move(event.clientX, event.clientY, event)
    if (drag) finish()
  }
  function endTouch(event) {
    if (!drag?.touch) return
    // Multiple fingers cancel the single-finger drag; an unrelated release
    // must never advance it using another finger's coordinates.
    if (event.touches.length > 0 || event.changedTouches.length !== 1) return cancelDrag()
    // WebView can coalesce the final move; the release carries its true end.
    const touch = event.changedTouches[0]
    if (touch) move(touch.clientX, touch.clientY, event)
    if (drag) finish()
  }
  function cancelPointer(event) {
    if (drag?.id === event.pointerId) cancelDrag()
  }
  function cancelDrag() {
    clearDrag()
    releaseDragGesture()
    if (sheet.value) sheet.value.style.transform = ''
  }
  function updateScrollAction(event) {
    const viewport = event.target
    if (!viewport.hasAttribute('data-overlayscrollbars-viewport')) return
    const nextAction = viewport.scrollTop > 1 ? 'pan-y' : 'pan-down'
    if (viewport.style.getPropertyValue('--bottom-sheet-scroll-action') !== nextAction) {
      viewport.style.setProperty('--bottom-sheet-scroll-action', nextAction)
    }
  }
  function filterClick(event) {
    if (!suppressClick || event.detail === 0) return
    suppressClick = false
    event.preventDefault()
    event.stopPropagation()
  }
  function animate(element, frames, duration) {
    return applyAnimationSpeed(element.animate(frames, {
      duration: isReducedMotionEnabled() ? 0 : duration,
      easing: 'cubic-bezier(0.2, 0, 0, 1)'
    }))
  }
  function transition(container, done, leaving) {
    dragWrite.flush()
    isLeaving = leaving
    const element = container.querySelector('[data-bottom-sheet]')
    const backdrop = getSheetBackdrop(container)
    if (leaving) {
      const finishLeaving = done
      done = () => {
        releaseDragGesture()
        finishLeaving()
      }
    }
    if (leaving && backPreview) {
      element.style.transform = 'translateY(100%)'
      container.style.opacity = '0'
      cancelBackPreview()
      done()
      return
    }
    const transform = getComputedStyle(element).transform
    clearDrag()
    sheetAnimation?.cancel()
    element.style.transform = ''
    const animation = sheetAnimation = animate(element, leaving
      ? [{ transform }, { transform: 'translateY(100%)' }]
      : [{ transform: 'translateY(100%)' }, { transform: 'translateY(0)' }], leaving ? 140 : 220)
    if (leaving) {
      animate(backdrop, [getModalBackdropStyle(backdrop), HIDDEN_MODAL_BACKDROP], 140)
      const release = trackLeavingModalBackdrop(backdrop)
      animation.finished.finally(release).then(done, done)
    } else {
      const shown = getModalBackdropStyle(backdrop)
      animate(backdrop, [takeOverLeavingModalBackdrop(backdrop) ?? HIDDEN_MODAL_BACKDROP, shown], 220)
      animation.finished.then(done, done)
    }
  }

  onBeforeUnmount(() => {
    clearDrag()
    releaseDragGesture()
    sheetAnimation?.cancel()
    cancelBackPreview()
  })
  return {
    startDrag,
    // Bind before the gesture begins; directional touch-action keeps WebView
    // from taking a downward pull away from the sheet at the scrollport top.
    moveTouch,
    updateScrollAction,
    filterClick,
    enter: (element, done) => transition(element, done, false),
    leave: (element, done) => transition(element, done, true)
  }
}
