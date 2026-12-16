<template>
  <button
    v-if="active"
    type="button"
    class="panelResizeHandle"
    :class="{ resizing }"
    :aria-label="t('Resize Panel')"
    :title="t('Resize Panel')"
    @pointerdown="handlePointerDown"
    @mousedown.prevent
    @pointermove="handlePointerMove"
    @pointerup="finishResize"
    @pointercancel="cancelResize"
    @lostpointercapture="finishResize"
    @keydown="handleKeydown"
    @dblclick.prevent="size = null"
  >
    <span
      class="panelResizeGlyph"
      aria-hidden="true"
    />
  </button>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, ref, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { getViewportHeight } from '../../helpers/viewport'

/**
 * The property the panel's CSS reads its resized height from. The panel binds
 * it to the target from the model; the handle only writes it while dragging.
 */
const SIZE_PROPERTY = '--panel-resize-size'
const KEYBOARD_STEP = 20

const props = defineProps({
  /** The element whose height the handle sets, such as the panel's list. The
      handle shows while it is rendered. */
  target: { type: Object, default: null },
  /** The scroller whose overlay scrollbar ends above the handle, if not the target. */
  scroller: { type: Object, default: null },
  /** The smallest height, in CSS pixels. */
  min: { type: Number, default: 120 },
  /** Hides the handle, such as while the panel is docked. */
  disabled: { type: Boolean, default: false }
})
/** The resized height in CSS pixels, or null for the panel's default. */
const size = defineModel({ type: Number, default: null })
const { t } = useI18n()

const phonePanelEnabled = inject('phonePanelEnabled', null)
const active = computed(() => props.target != null && !props.disabled && !phonePanelEnabled?.value)

// Ends the target's overlay scrollbar above the handle (overlayScrollbars.css).
// An attribute, as the panel's own class and style bindings replace those.
watchEffect((onCleanup) => {
  const scroller = props.scroller ?? props.target
  if (!scroller || !active.value) return
  scroller.setAttribute('data-panel-resize', '')
  onCleanup(() => scroller.removeAttribute('data-panel-resize'))
})

const resizing = ref(false)
/** @type {{ pointerId: number, startY: number, startSize: number, size: number } | null} */
let session = null
let frame = null

/** The target's current height, in the box its height properties apply to. */
function measure(target) {
  const style = getComputedStyle(target)
  let height = target.getBoundingClientRect().height
  if (style.boxSizing !== 'border-box') {
    for (const property of ['paddingBlockStart', 'paddingBlockEnd', 'borderBlockStartWidth', 'borderBlockEndWidth']) {
      height -= Number.parseFloat(style[property]) || 0
    }
  }
  return height
}

function clamp(height) {
  return Math.min(Math.max(height, props.min), Math.max(props.min, getViewportHeight()))
}

function handlePointerDown(event) {
  if (session || !event.isPrimary || event.button !== 0 || !props.target) return
  // Pointer capture keeps the resize cursor. Chromium still starts a text
  // selection from the mousedown that follows, so that is cancelled too.
  event.preventDefault()
  const startSize = measure(props.target)
  session = { pointerId: event.pointerId, startY: event.clientY, startSize, size: startSize }
  event.currentTarget.setPointerCapture(event.pointerId)
  resizing.value = true
}

function handlePointerMove(event) {
  if (session?.pointerId !== event.pointerId) return
  session.size = clamp(session.startSize + event.clientY - session.startY)
  frame ??= requestAnimationFrame(writeLiveSize)
}

function writeLiveSize() {
  frame = null
  if (session) writeSize(session.size)
}

/** @param {number | null} height */
function writeSize(height) {
  if (height === null) {
    props.target?.style.removeProperty(SIZE_PROPERTY)
  } else {
    props.target?.style.setProperty(SIZE_PROPERTY, `${height}px`)
  }
}

function endSession(event, commit) {
  if (!session || (event && session.pointerId !== event.pointerId)) return
  const { size: finalSize, startSize } = session
  session = null
  if (frame !== null) {
    cancelAnimationFrame(frame)
    frame = null
  }
  // A click without movement keeps the panel's default size.
  const changed = commit && Math.abs(finalSize - startSize) >= 1
  const committed = changed ? Math.round(finalSize) : size.value
  if (changed) size.value = committed
  // The panel's binding writes the new size only once it renders again, and
  // not at all for an unchanged one, so write it now.
  writeSize(committed)
  resizing.value = false
}

function finishResize(event) {
  endSession(event, true)
}

function cancelResize(event) {
  endSession(event, false)
}

function handleKeydown(event) {
  if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || !props.target || session) return
  event.preventDefault()
  // Steps from the saved size, which content-sized panels use as a limit and
  // may not fill.
  const current = size.value ?? measure(props.target)
  size.value = clamp(current + (event.key === 'ArrowUp' ? -KEYBOARD_STEP : KEYBOARD_STEP))
}

watch(active, isActive => { if (!isActive) endSession(null, false) })
onBeforeUnmount(() => endSession(null, false))
</script>

<style scoped src="./FtPanelResizeHandle.css" />
