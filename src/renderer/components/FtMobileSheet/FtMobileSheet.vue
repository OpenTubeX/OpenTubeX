<template>
  <Teleport
    to=".app"
    defer
    :disabled="(!docked && !(enabled && props.teleport)) || fullscreen"
  >
    <dialog
      v-bind="$attrs"
      ref="dialog"
      class="mobileSheet"
      :class="{
        dockedSheet: docked,
        compactSheet: compact && enabled && !bottomSheet,
        bottomSheetHost: bottomSheet,
        mobileSheetEnabled: enabled,
        handoffSheet: handingOff
      }"
      :style="sheetStyle"
      :inert="handingOff || undefined"
      :role="enabled ? null : 'presentation'"
      :aria-label="enabled ? title : null"
      v-on="enabled && headerSelector ? { pointerdownCapture: startContentHeaderDrag, clickCapture: filterContentHeaderClick } : {}"
      @cancel.prevent="dismiss"
      @keydown.esc="handleEscape"
      @pointerdown.stop
      @click="handleClick"
      @leave-sheet="handoff(() => emit('close'))"
      @dblclick.stop
      @touchstart.stop
      @touchend.stop
    >
      <!-- Bottom sheets share FtBottomSheet with the app's other bottom sheets. -->
      <component
        :is="bottomSheet ? FtBottomSheet : SheetContent"
        v-bind="bottomSheet ? { open: bottomSheetOpen } : {}"
        @dismiss="dismiss"
        @closed="finishBottomSheet"
      >
        <!-- Only filters post-drag clicks; the controls handle keyboard activation. -->
        <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events -->
        <header
          v-if="enabled && !headerSelector"
          class="mobileSheetHeader"
          @pointerdown="startDrag"
          @click.capture="handleHeaderClick"
        >
          <button
            v-if="back"
            type="button"
            :aria-label="$t('Back')"
            @click="emit('back')"
          >
            <FtIcon
              :icon="['fas', 'arrow-left']"
            />
          </button>
          <slot name="heading">
            <h2>
              <FtIcon
                v-if="icon"
                :icon="icon"
              />
              {{ title }}
            </h2>
          </slot>
          <slot name="actions" />
          <!-- Bottom sheets close from their handle, a drag, a tap outside, Escape, or Back. -->
          <button
            v-if="!bottomSheet"
            type="button"
            :aria-label="$t('Close')"
            @click="emit('close')"
          >
            <FtIcon
              :icon="['fas', 'xmark']"
            />
          </button>
        </header>
        <slot />
      </component>
    </dialog>
  </Teleport>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, inject, nextTick, onActivated, onBeforeUnmount, onDeactivated, onUpdated, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { isAppHidden } from '../../helpers/appVisibility'
import { isBackdropClick } from '../../helpers/backdropClick'
import { getReturnFocus } from '../../helpers/menuReturnFocus'
import { getViewportHeight } from '../../helpers/viewport'
import { holdPageGesture } from '../../helpers/pageGestures'
import { createFrameWrite } from '../../helpers/frameWrite'
import { applyAnimationSpeed } from '../../helpers/animationSpeed'
import { isReducedMotionEnabled } from '../../helpers/reducedMotion'
import { motionTiming } from '../../helpers/motionTiming'
import { registerAndroidBackSheet, settleAndroidBackAnimation } from '../../helpers/androidBackGesture'
import { lockBodyScroll, unlockBodyScroll } from '../FtPrompt/scrollLock'
import { updateMobileSheetRootClass } from '../../helpers/rootClasses'
import FtBottomSheet from '../FtBottomSheet/FtBottomSheet.vue'

// Renders the sheet's content directly when it is not a bottom sheet.
const SheetContent = (_props, { slots }) => slots.default?.()
SheetContent.inheritAttrs = false

defineOptions({ inheritAttrs: false })

const props = defineProps({
  enabled: { type: Boolean, default: true },
  open: { type: Boolean, default: true },
  title: { type: String, required: true },
  icon: { type: Array, default: null },
  back: { type: Boolean, default: false },
  // A dialog in the middle of the window, for short pickers
  compact: { type: Boolean, default: false },
  // A bottom sheet with a drag handle, for short menus
  bottom: { type: Boolean, default: false },
  belowPlayer: { type: Boolean, default: false },
  fullscreen: { type: Boolean, default: false },
  // Teleports non-docked sheets to .app so non-modal handoffs escape ancestor
  // containing blocks (such as TopNav's container query) and stack under overlays.
  teleport: { type: Boolean, default: false },
  headerSelector: { type: String, default: '' },
  // Content read from its bottom edge, such as a chat and its message box. A
  // drag holds the sheet's layout taller than the sheet shows, which would
  // push that edge below the window, so these elements move against the sheet
  // until it settles. Each needs an ancestor below the header that clips it.
  anchorSelector: { type: String, default: '' }
})
const emit = defineEmits(['close', 'back', 'closed', 'suspend', 'resume'])
const dialog = useTemplateRef('dialog')
let locked = false
let previousFocus = null

const getPlayer = inject('phonePanelPlayer', null)
const getInlinePlayer = inject('phonePanelInlinePlayer', null)
const landscape = usePhoneLayout('(orientation: landscape)')
const expanded = ref(false)
// A moving sheet holds its layout at this top edge and follows the gesture
// with transforms alone, so it does not lay out its content on every frame.
const motionTop = ref(null)
const fullscreenElement = shallowRef(document.fullscreenElement)
const playerCoversWindow = ref(false)
const playerDragging = ref(false)
const shortsPlayer = ref(false)
const appHidden = ref(isAppHidden())
const pictureInPicture = ref(document.body.classList.contains('androidPictureInPicture'))
const docked = computed(() => props.enabled && (props.fullscreen || (props.belowPlayer && getPlayer !== null)))
const bottomSheet = computed(() => props.enabled && props.bottom && !docked.value)
// Shows the bottom sheet inside the open dialog, and plays its enter and leave transitions.
// A sheet that mounts open renders its content right away, so the content's
// mounted hooks find their elements, as in the other sheets.
const bottomSheetOpen = ref(bottomSheet.value && props.open)
const suspended = computed(() => docked.value &&
  ((!props.fullscreen && (!!fullscreenElement.value || playerCoversWindow.value)) ||
    playerDragging.value || appHidden.value || pictureInPicture.value))
function updateVisibility() {
  appHidden.value = isAppHidden()
}
const pictureInPictureObserver = new MutationObserver(updatePresentation)
let observedPlayer = null
let presentationObserver = null
function updatePresentation() {
  if (!props.enabled) return
  fullscreenElement.value = document.fullscreenElement
  pictureInPicture.value = document.body.classList.contains('androidPictureInPicture')
  const player = getPlayer?.() ?? null
  if (player !== observedPlayer) {
    presentationObserver?.disconnect()
    observedPlayer = player
    if (player) {
      presentationObserver = new MutationObserver(updatePresentation)
      presentationObserver.observe(player, { attributes: true, attributeFilter: ['class', 'data-inline-mini-drag'] })
    }
  }
  playerCoversWindow.value = player?.classList.contains('fullWindow') ?? false
  playerDragging.value = player?.hasAttribute('data-inline-mini-drag') ?? false
  shortsPlayer.value = player?.classList.contains('shortsPlayer') ?? false
}
function stopObservingPresentation() {
  document.removeEventListener('fullscreenchange', updatePresentation)
  document.removeEventListener('visibilitychange', updateVisibility)
  pictureInPictureObserver.disconnect()
  presentationObserver?.disconnect()
  observedPlayer = null
}
// Disabled panels, such as every one on desktop, have nothing to follow.
watch(() => props.enabled, (enabled) => {
  if (!enabled) {
    stopObservingPresentation()
    return
  }
  document.addEventListener('fullscreenchange', updatePresentation)
  document.addEventListener('visibilitychange', updateVisibility)
  pictureInPictureObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] })
  updateVisibility()
  updatePresentation()
}, { immediate: true, flush: 'sync' })
// Options API $refs are not reactive; refresh the observed player when opening.
watch([dialog, () => props.open], updatePresentation, { flush: 'post' })
onUpdated(updatePresentation)
const sheetTop = ref(0)
// The highest top edge, below the status bar
const TOP_EDGE = 'max(var(--app-safe-area-inset-top, 0px), 0px)'
// The resting top edge
const restingTop = computed(() => {
  if (expanded.value && !(shortsPlayer.value && !landscape.value)) return TOP_EDGE
  const top = !expanded.value ? `${sheetTop.value}px` : 'calc(var(--phone-viewport-height, 100dvh) * 0.3)'
  return `max(var(--app-safe-area-inset-top, 0px), ${top})`
})
const sheetStyle = computed(() => {
  if (!docked.value) return null
  const inset = motionTop.value ?? restingTop.value
  return {
    insetBlockStart: inset,
    blockSize: `calc(var(--phone-viewport-height, 100dvh) - ${inset})`
  }
})
let resize
let observedInlinePlayer = null
let drag = null
// The sheet follows the latest drag position once per frame.
const dragWrite = createFrameWrite()
let suppressDragClick = false
let animation
let closing = false
let openingSequence = 0
let presentationSuspended = false
let backAnimation = null
const handingOff = ref(false)
let handoffToken = 0

function cancelBackGesture() {
  backAnimation?.cancel()
  backAnimation = null
  updatePlayerCover()
}

// A sheet resting at full height hides the player behind it. Its controls
// then skip layout and paint for their playback updates, such as the seek
// bar and the time, until the sheet moves or closes.
let coveredPlayer = null
function updatePlayerCover() {
  const element = dialog.value
  const covering = !!element?.open && docked.value && !props.fullscreen && expanded.value &&
    !(shortsPlayer.value && !landscape.value) && !suspended.value && !closing && !drag?.active &&
    motionTop.value === null && backAnimation === null && animation?.playState !== 'running'
  const player = covering ? getPlayer?.() : null
  const target = player?.hasAttribute('data-phone-panel-video') ? player : null
  if (target === coveredPlayer) return
  coveredPlayer?.removeAttribute('data-phone-panel-covered')
  target?.setAttribute('data-phone-panel-covered', '')
  coveredPlayer = target
}
watch([expanded, docked, suspended, shortsPlayer, landscape], updatePlayerCover, { flush: 'post' })

function finishHandoff(emitClosed = true) {
  if (!handingOff.value) return
  handoffToken++
  handingOff.value = false
  const element = dialog.value
  if (element) {
    element.inert = false
    element.classList.remove('handoffSheet')
    if (element.open) element.close()
  }
  updateMobileSheetRootClass()
  if (emitClosed) emit('closed')
}

/**
 * Closes a modal sheet immediately without playing its dismiss animation or
 * returning focus to its trigger, so a destination overlay can open right away.
 * When `waitUntilCovered` is provided (and motion is enabled), keeps the sheet
 * non-modally behind the destination (z-index: 8) until it finishes entering.
 *
 * @param {() => void} openDestination
 * @param {{ waitUntilCovered?: () => Promise<void> }} [options]
 */
function handoff(openDestination, { waitUntilCovered } = {}) {
  openingSequence++
  const element = dialog.value
  cancelBackGesture()
  animation?.cancel()
  closing = false
  if (!element || !element.open) {
    release(false, { restoreFocus: false })
    openDestination()
    emit('closed')
    return
  }
  // Prevent native <dialog>.close() from returning focus to the trigger button
  // while handing off to another overlay.
  const trigger = previousFocus instanceof HTMLElement ? previousFocus : null
  const triggerWasInert = trigger?.inert ?? false
  if (trigger) trigger.inert = true
  try {
    if (document.activeElement instanceof HTMLElement && element.contains(document.activeElement)) {
      document.activeElement.blur()
    }
    element.close()
  } finally {
    if (trigger) trigger.inert = triggerWasInert
  }
  release(false, { restoreFocus: false })
  if (waitUntilCovered && !isReducedMotionEnabled() && !docked.value) {
    const token = ++handoffToken
    handingOff.value = true
    // Set inert synchronously before show() so dialog focusing steps cannot
    // focus a control inside the retained sheet before Vue flushes :inert.
    element.inert = true
    element.classList.add('handoffSheet')
    element.show()
    updateMobileSheetRootClass()
    openDestination()
    Promise.resolve(waitUntilCovered()).finally(() => {
      if (token !== handoffToken) return
      finishHandoff(true)
    })
    return
  }
  updateMobileSheetRootClass()
  openDestination()
  emit('closed')
}

defineExpose({ handoff })

watch(dialog, (element, _previous, onCleanup) => {
  if (!process.env.IS_ANDROID || !element) return
  const unregister = registerAndroidBackSheet(element, {
    begin() {
      // A sheet's nested Back action changes its view instead of dismissing it.
      if (!props.enabled || !props.open || !element.open || props.back || props.compact || bottomSheet.value ||
        suspended.value || closing || drag || isReducedMotionEnabled()) return false
      animation?.cancel()
      resetMotion()
      backAnimation = applyAnimationSpeed(element.animate([
        { transform: 'translateY(0)' },
        { transform: 'translateY(100%)' }
      ], { duration: 180, fill: 'both' }))
      backAnimation.pause()
      updatePlayerCover()
      return true
    },
    update(progress) {
      if (backAnimation) backAnimation.currentTime = progress * Number(backAnimation.effect.getTiming().duration)
    },
    async finish(commit) {
      const current = backAnimation
      if (!current) return
      await settleAndroidBackAnimation(current, commit)
      if (backAnimation !== current) return
      if (commit && element.open) {
        // The gesture already completed the exit animation.
        element.close()
        release()
        emit('close')
        emit('closed')
      }
      cancelBackGesture()
    },
    cancel: cancelBackGesture,
  })
  onCleanup(() => {
    unregister()
    cancelBackGesture()
  })
}, { immediate: true, flush: 'post' })

function measurePlayer(event) {
  if (event?.type === 'scroll' && event.target && dialog.value?.contains?.(event.target)) {
    return
  }
  if (!docked.value || !props.open || suspended.value) return
  if (props.fullscreen) {
    sheetTop.value = getViewportHeight() * 0.3
    return
  }
  const player = getInlinePlayer?.() ?? getPlayer?.()
  if (!player) return
  sheetTop.value = Math.max(0, player.getBoundingClientRect().bottom)
}

function observeInlinePlayer(inlinePlayer = getInlinePlayer?.()) {
  if (!resize || !dialog.value?.open || !docked.value || inlinePlayer === observedInlinePlayer) return
  const player = getPlayer?.()
  if (observedInlinePlayer && observedInlinePlayer !== player) resize.unobserve(observedInlinePlayer)
  observedInlinePlayer = inlinePlayer
  if (inlinePlayer && inlinePlayer !== player) resize.observe(inlinePlayer)
  measurePlayer()
}
watch(() => getInlinePlayer?.(), observeInlinePlayer, { flush: 'post' })

watch([dialog, () => props.enabled, () => props.open, docked, fullscreenElement, suspended], async ([element, enabled, open], previous) => {
  const sequence = ++openingSequence
  if (!element) return
  if (handingOff.value) {
    if (enabled && !open && !suspended.value) return
    finishHandoff(false)
  }
  if (!enabled || !open || suspended.value) cancelBackGesture()
  if (suspended.value && enabled && open) {
    if (element.open) {
      emit('suspend')
      element.close()
      release(true)
      presentationSuspended = true
    }
    return
  }
  if (presentationSuspended && (!enabled || !open)) {
    presentationSuspended = false
    expanded.value = false
    emit('closed')
  }
  if (element.open && (docked.value !== previous[3] || fullscreenElement.value !== previous[4])) {
    element.close()
    release()
    if (!enabled || !open) {
      emit('closed')
      return
    }
  }
  if (enabled && open && closing) {
    closing = false
    animation?.cancel()
    resetMotion()
    if (bottomSheet.value) bottomSheetOpen.value = true
  }
  if (enabled && open && !element.open) {
    previousFocus = getReturnFocus()
    if (docked.value) {
      const player = getPlayer?.()
      if (!player?.classList.contains('scrollMiniPlayer')) player?.setAttribute('data-phone-panel-video', '')
      if (!presentationSuspended) {
        expanded.value = landscape.value || shortsPlayer.value
      }
      measurePlayer()
      element.show()
      if (!presentationSuspended) {
        // Docked sheets sit on the bottom edge, so an overshoot would open a gap below them.
        animation = applyAnimationSpeed(element.animate([
          { transform: 'translateY(100%)' },
          { transform: 'translateY(0)' }
        ], motionTiming('--motion-slow-effects', 220, 'ease-out')))
        animation.finished.then(updatePlayerCover, () => {})
      }
      resize = new ResizeObserver(measurePlayer)
      if (player) resize.observe(player)
      observeInlinePlayer()
      window.addEventListener('resize', measurePlayer)
      window.addEventListener('scroll', measurePlayer, { capture: true, passive: true })
      window.visualViewport?.addEventListener('resize', measurePlayer)
    } else if (bottomSheet.value) {
      // Renders the sheet first, so opening the dialog focuses it like the other bottom sheets.
      bottomSheetOpen.value = true
      await nextTick()
      if (sequence !== openingSequence || element.open) return
      element.showModal()
    } else {
      element.showModal()
      animation = applyAnimationSpeed(element.animate([
        { transform: 'translateY(24px)', opacity: 0 },
        { transform: 'translateY(0)', opacity: 1 }
      ], motionTiming('--motion-slow-spatial', 220, 'ease-out')))
    }
    lockBodyScroll()
    locked = true
    await nextTick()
    if (sequence !== openingSequence || !element.open) return
    if (presentationSuspended) {
      presentationSuspended = false
      // A resumed sheet skips the opening animation that would cover the player after it.
      updatePlayerCover()
      emit('resume')
    }
    if (docked.value) {
      const start = element.querySelector('[autofocus]') ?? element.querySelector('button')
      start?.focus({ preventScroll: true })
    }
  } else if ((!enabled || !open) && !element.open && bottomSheetOpen.value) {
    // Closed again before the bottom sheet's dialog opened.
    bottomSheetOpen.value = false
    emit('closed')
  } else if ((!enabled || !open) && element.open) {
    if (bottomSheet.value) {
      // finishBottomSheet closes the dialog after the sheet's leave transition.
      if (!closing) {
        closing = true
        bottomSheetOpen.value = false
      }
      return
    }
    if (!closing) {
      closing = true
      updatePlayerCover()
      animation?.cancel()
      animation = applyAnimationSpeed(element.animate([
        { transform: getComputedStyle(element).transform, opacity: getComputedStyle(element).opacity },
        { transform: docked.value ? 'translateY(100%)' : 'translateY(24px)', opacity: docked.value ? 1 : 0 }
      ], { ...motionTiming('--motion-default-effects', 180, 'ease-in'), fill: 'forwards' }))
      try { await animation.finished } catch { return }
      // A reopen can flip props.open back to true before the post-flush watcher
      // clears `closing`; do not let a finished close animation dismiss it.
      if (!closing || sequence !== openingSequence || (props.enabled && props.open)) return
    }
    element.close()
    release()
    emit('closed')
  }
}, { flush: 'post' })

watch(landscape, (value) => {
  if (value && props.open && docked.value && !suspended.value && !expanded.value) {
    expanded.value = true
  }
})

function startContentHeaderDrag(event) {
  const header = props.headerSelector && event.target.closest(props.headerSelector)
  if (header) startDrag(event, header)
}
function filterContentHeaderClick(event) {
  if (props.headerSelector && event.target.closest(props.headerSelector)) handleHeaderClick(event)
}
function startDrag(event, header = event.currentTarget) {
  if (!docked.value || event.button !== 0 || event.isPrimary === false || drag) return
  suppressDragClick = false
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, start: performance.now(), distance: 0, active: false, header }
  // A mouse can leave the header before crossing the drag threshold.
  window.addEventListener('pointermove', moveDrag, true)
  window.addEventListener('pointerup', endDrag, true)
  window.addEventListener('pointercancel', cancelDrag, true)
  window.addEventListener('dragstart', preventDragStart, true)
}
// Chromium can start dragging a link scrolled behind the header, such as a
// queued video's title, which cancels the pointer and leaves the sheet in place.
// Drags that another pointer starts outside the sheet go ahead.
function preventDragStart(event) {
  if (dialog.value?.contains(event.target)) event.preventDefault()
}
// Resolves a top edge in CSS to pixels through the transform, which needs no layout.
function resolveTop(element, top) {
  element.style.transform = `translateY(${top})`
  const transform = getComputedStyle(element).transform
  return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42
}
let motionLayoutTop = 0
// Background work waits while a drag moves the sheet and until it settles.
let releasePageGesture = null
function releaseDragGesture() {
  releasePageGesture?.()
  releasePageGesture = null
}
function holdLayout(top, pixels) {
  motionTop.value = top
  motionLayoutTop = pixels
}
// The elements that keep their bottom edge in place while the sheet moves, see anchorSelector
let anchors = []
let anchorOffset = 0
let anchorAnimations = []
let animateAnchor = null
let anchorObserver = null
function anchorTransform() {
  return anchorOffset > 0 ? `translateY(${-anchorOffset}px)` : ''
}
function moveAnchors(offset) {
  anchorOffset = offset
  const transform = anchorTransform()
  for (const anchor of anchors) anchor.style.transform = transform
}
function selectAnchors() {
  anchors = props.anchorSelector ? [...dialog.value.querySelectorAll(props.anchorSelector)] : []
  if (anchors.length === 0) return
  // Content that replaces an anchor while the sheet moves, such as loaded chat, moves with it.
  anchorObserver ??= new MutationObserver(refreshAnchors)
  for (const parent of new Set(anchors.map(anchor => anchor.parentNode))) {
    anchorObserver.observe(parent, { childList: true })
  }
}
function refreshAnchors() {
  if (!dialog.value) return
  const previous = new Set(anchors)
  anchors = [...dialog.value.querySelectorAll(props.anchorSelector)]
  const transform = anchorTransform()
  for (const anchor of anchors) {
    if (previous.delete(anchor)) continue
    anchor.style.transform = transform
    if (animateAnchor) anchorAnimations.push(animateAnchor(anchor))
  }
  for (const removed of previous) removed.style.transform = ''
}
function resetAnchors() {
  anchorObserver?.disconnect()
  animateAnchor = null
  for (const anchorAnimation of anchorAnimations) anchorAnimation.cancel()
  anchorAnimations = []
  moveAnchors(0)
  anchors = []
}
function moveDrag(event) {
  if (drag?.id !== event.pointerId) return
  drag.distance = event.clientY - drag.y
  const element = dialog.value
  if (!drag.active) {
    const horizontalDistance = Math.abs(event.clientX - drag.x)
    if (Math.max(Math.abs(drag.distance), horizontalDistance) < 8) return
    if (horizontalDistance > Math.abs(drag.distance)) {
      clearDrag()
      return
    }
    // A sheet that is still settling continues from where it is on screen.
    const transform = getComputedStyle(element).transform
    const offset = transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42
    const held = motionTop.value !== null
    cancelBackGesture()
    animation?.cancel()
    drag.restingTop = resolveTop(element, restingTop.value)
    drag.startTop = (held ? motionLayoutTop : drag.restingTop) + offset
    drag.minTop = resolveTop(element, TOP_EDGE)
    if (motionTop.value === null) holdLayout(restingTop.value, drag.restingTop)
    resetAnchors()
    selectAnchors()
    drag.active = true
    releasePageGesture ??= holdPageGesture()
    updatePlayerCover()
    suppressDragClick = true
    // Keep taps targeted at the control; capture only after a vertical drag.
    drag.header.setPointerCapture(event.pointerId)
  }
  drag.top = Math.max(drag.minTop, drag.startTop + drag.distance)
  // Pulled above its layout, the sheet reaches the top, which lays it out once.
  if (drag.top < motionLayoutTop) holdLayout(TOP_EDGE, drag.minTop)
  const offset = drag.top - motionLayoutTop
  dragWrite.schedule(() => {
    element.style.transform = `translateY(${offset}px)`
    moveAnchors(offset)
  })
}
function endDrag(event) {
  if (drag?.id !== event.pointerId) return
  // Closing and settling start from the last position.
  dragWrite.flush()
  const { distance, start, active, top: from, minTop } = drag
  clearDrag()
  if (!active) return
  const expand = !expanded.value && distance < -60
  const collapse = expanded.value && !shortsPlayer.value && distance > 80
  const close = !collapse && (distance > 80 || (distance > 20 && distance / (performance.now() - start) > 0.6))
  if (close) {
    emit('close')
    // Closing releases the gesture after its animation, see resetMotion.
    nextTick(() => {
      if (!closing && props.enabled && props.open) releaseDragGesture()
    })
    return
  }
  const element = dialog.value
  if (expand) expanded.value = true
  else if (collapse) expanded.value = false
  // Settle in the held layout, and lay out at the resting size afterward.
  const to = resolveTop(element, restingTop.value)
  if (to < motionLayoutTop) holdLayout(TOP_EDGE, minTop)
  const timing = motionTiming('--motion-default-effects', 180, 'ease-out')
  element.style.transform = `translateY(${to - motionLayoutTop}px)`
  const settling = animation = applyAnimationSpeed(element.animate([
    { transform: `translateY(${from - motionLayoutTop}px)` },
    { transform: `translateY(${to - motionLayoutTop}px)` }
  ], timing))
  moveAnchors(to - motionLayoutTop)
  const anchorKeyframes = [
    { transform: `translateY(${motionLayoutTop - from}px)` },
    { transform: `translateY(${motionLayoutTop - to}px)` }
  ]
  animateAnchor = (anchor) => {
    const anchorAnimation = applyAnimationSpeed(anchor.animate(anchorKeyframes, timing))
    anchorAnimation.currentTime = settling.currentTime
    return anchorAnimation
  }
  anchorAnimations = anchors.map(animateAnchor)
  const anchorsSettling = anchorAnimations
  settling.finished.then(() => {
    if (animation === settling) resetMotion()
  }, () => {
    // Stopped, for example by the next drag, the anchors stop with the sheet.
    for (const anchorAnimation of anchorsSettling) anchorAnimation.cancel()
  })
}
function clearDrag() {
  dragWrite.cancel()
  drag = null
  window.removeEventListener('pointermove', moveDrag, true)
  window.removeEventListener('pointerup', endDrag, true)
  window.removeEventListener('pointercancel', cancelDrag, true)
  window.removeEventListener('dragstart', preventDragStart, true)
}
function cancelDrag(event) {
  if (event && drag?.id !== event.pointerId) return
  const moved = drag?.active
  clearDrag()
  if (moved) resetMotion()
}
// Returns a moved sheet to its resting layout without a transform.
function resetMotion() {
  dragWrite.cancel()
  releaseDragGesture()
  resetAnchors()
  motionTop.value = null
  if (dialog.value) dialog.value.style.transform = ''
  updatePlayerCover()
}

function handleHeaderClick(event) {
  if (!suppressDragClick || event.detail === 0) return
  suppressDragClick = false
  event.preventDefault()
  event.stopPropagation()
}

/**
 * While it is off, the sheet only wraps its content in the page or a dock,
 * which handle the key themselves.
 * @param {KeyboardEvent} event
 */
function handleEscape(event) {
  if (!props.enabled) return
  event.preventDefault()
  event.stopPropagation()
  dismiss()
}

function dismiss() {
  emit(props.back ? 'back' : 'close')
}

function finishBottomSheet() {
  const element = dialog.value
  if (!closing || (props.enabled && props.open) || !element?.open) return
  element.close()
  release()
  emit('closed')
}

function handleClick(event) {
  if (props.enabled && props.compact && isBackdropClick(event)) dismiss()
  if (props.enabled) event.stopPropagation()
}

function release(preservePresentation = false, { restoreFocus = true } = {}) {
  cancelBackGesture()
  closing = false
  bottomSheetOpen.value = false
  if (!preservePresentation) expanded.value = false
  updatePlayerCover()
  if (!locked) return
  const anotherPanelOpen = document.querySelector('.dockedSheet[open]') !== null
  if (!anotherPanelOpen) getPlayer?.()?.removeAttribute('data-phone-panel-video')
  resize?.disconnect()
  resize = null
  observedInlinePlayer = null
  window.removeEventListener('resize', measurePlayer)
  window.removeEventListener('scroll', measurePlayer, true)
  window.visualViewport?.removeEventListener('resize', measurePlayer)
  animation?.cancel()
  cancelDrag()
  resetMotion()
  unlockBodyScroll()
  locked = false
  if (!preservePresentation && restoreFocus && !anotherPanelOpen && previousFocus?.isConnected) {
    previousFocus.focus({ preventScroll: true })
  }
}
// KeepAlive moves an open sheet in and out of the document without closing it.
// Vue caches a KeepAlive hook's wrapper on the function, which would retain
// the first sheet that registered a shared function. Pass a new one each time.
onActivated(() => updateMobileSheetRootClass())
onDeactivated(() => updateMobileSheetRootClass())

onBeforeUnmount(() => {
  openingSequence++
  handoffToken++
  handingOff.value = false
  stopObservingPresentation()
  if (dialog.value) {
    dialog.value.inert = false
    dialog.value.classList.remove('handoffSheet')
    dialog.value.close()
  }
  release()
  clearDrag()
  anchorObserver?.disconnect()
  releaseDragGesture()
})
</script>

<style scoped src="./FtMobileSheet.css" />
