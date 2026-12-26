import { computed, nextTick, onBeforeUnmount, shallowRef } from 'vue'

import store from '../store/index'

import { getAnimationSpeedMultiplier } from '../helpers/animationSpeed'
import { createFrameWrite } from '../helpers/frameWrite'
import { lightHaptic } from '../helpers/mobileHaptics'
import { isReducedMotionEnabled } from '../helpers/reducedMotion'

/** The card a swipe moves, inside the element that handles its pointer events. */
const CARD_SELECTOR = ':scope > .ft-list-video, :scope > .downloadRow'
const FEEDBACK_SELECTOR = ':scope > .thumbnailSwipeFeedback'

/**
 * Touch-only thumbnail shortcuts; taps and vertical scrolling keep their normal behavior.
 *
 * `swipe` changes only when the gesture's direction, action, or readiness does,
 * so the card renders a few times per gesture. The card and its feedback follow
 * the finger through style writes once per frame instead.
 */
export function useThumbnailSwipe({ getAction, isEnabled, cancelHold, suppressClick }) {
  /** @type {import('vue').ShallowRef<{ direction: 'left' | 'right', action: object, ready: boolean, settling: boolean } | null>} */
  const swipe = shallowRef(null)
  let pointer = null
  let settleTimer = null
  /** The elements the current or settling swipe moves. */
  let target = null
  const swipeWrite = createFrameWrite()
  const enabled = computed(() => isEnabled ? Boolean(isEnabled()) : !!(getAction('left') || getAction('right')))

  /** Moves the card and fades its feedback in, after Vue rendered a changed state. */
  function place(offset, progress) {
    if (!target) return
    target.card ??= target.frame.querySelector(CARD_SELECTOR)
    if (target.card) target.card.style.translate = `${offset}px 0`
    target.frame.querySelector(FEEDBACK_SELECTOR)?.style.setProperty('--video-swipe-progress', String(progress))
  }

  function render(next, offset, progress) {
    const current = swipe.value
    if (next?.direction !== current?.direction || next?.action !== current?.action ||
        next?.ready !== current?.ready || next?.settling !== current?.settling) {
      swipe.value = next
      // A new feedback element appears with the next render, and settling
      // turns the card's transition back on, so the styles follow that render.
      nextTick(() => place(offset, progress))
    } else {
      place(offset, progress)
    }
  }

  function cancelSwipe() {
    swipeWrite.cancel()
    clearTimeout(settleTimer)
    settleTimer = null
    pointer = null
    if (target?.card) target.card.style.translate = ''
    target = null
    swipe.value = null
  }

  function settleSwipe() {
    swipeWrite.cancel()
    pointer = null
    if (!swipe.value || isReducedMotionEnabled()) {
      cancelSwipe()
      return
    }
    render({ ...swipe.value, ready: false, settling: true }, 0, 0)
    settleTimer = setTimeout(cancelSwipe, 200 / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed) + 32)
  }

  function abortSwipe(event) {
    if (pointer?.id === event.pointerId) settleSwipe()
  }

  function startSwipe(event) {
    if (pointer) {
      settleSwipe()
      return
    }
    cancelSwipe()
    const control = event.target.closest('button, [role="button"], .channelName, .grabBar, [role="dialog"], [role="menu"], .iconDropdown')
    if (!enabled.value || event.pointerType !== 'touch' || !event.isPrimary ||
        (control && event.currentTarget.contains(control))) return
    pointer = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      locked: false,
      /** The actions of each direction, resolved once per gesture. */
      actions: new Map(),
    }
  }

  /** @param {'left' | 'right'} direction */
  function actionFor(direction) {
    if (!pointer.actions.has(direction)) pointer.actions.set(direction, getAction(direction))
    return pointer.actions.get(direction)
  }

  function moveSwipe(event) {
    if (!pointer || pointer.id !== event.pointerId) return
    const distance = event.clientX - pointer.x
    const vertical = Math.abs(event.clientY - pointer.y)
    if (!pointer.locked) {
      if (vertical > 10 && vertical >= Math.abs(distance) / 1.5) {
        cancelSwipe()
        return
      }
      if (Math.abs(distance) < 10 || Math.abs(distance) < vertical * 1.5) return
      if (!actionFor(distance < 0 ? 'left' : 'right')) {
        cancelSwipe()
        return
      }
      pointer.locked = true
      cancelHold()
      suppressClick()
      event.currentTarget.setPointerCapture(event.pointerId)
      // Measured only once a swipe starts, so scrolling touches never read layout.
      const width = event.currentTarget.getBoundingClientRect().width
      pointer.threshold = Math.min(96, Math.max(48, width * 0.25))
      pointer.maxOffset = width * 0.55
      target = { frame: event.currentTarget, card: null }
    }
    event.stopPropagation()
    const direction = distance < 0 ? 'left' : 'right'
    const action = actionFor(direction)
    const progress = action ? Math.min(1, Math.abs(distance) / pointer.threshold) : 0
    const offset = action ? Math.max(-pointer.maxOffset, Math.min(pointer.maxOffset, distance)) : 0
    const next = action ? { direction, action, ready: progress === 1, settling: false } : null
    swipeWrite.schedule(() => render(next, offset, progress))
  }

  function finishSwipe(event) {
    if (!pointer || pointer.id !== event.pointerId) return
    // Use the release position as well, including reversals since the last move.
    moveSwipe(event)
    swipeWrite.flush()
    const finished = swipe.value
    const locked = pointer?.locked
    settleSwipe()
    if (locked) {
      event.stopPropagation()
      suppressClick()
    }
    if (finished?.ready) {
      const action = getAction(finished.direction)
      if (!action) return
      lightHaptic()
      action.run()
    }
  }

  onBeforeUnmount(cancelSwipe)
  return { enabled, swipe, startSwipe, moveSwipe, finishSwipe, abortSwipe, cancelSwipe }
}
