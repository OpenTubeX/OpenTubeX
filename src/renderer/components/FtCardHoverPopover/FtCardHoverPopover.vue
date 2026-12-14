<template>
  <!-- Opens once the card was hovered long enough, so idle cards add nothing to the page -->
  <Teleport
    v-if="paragraphs.length > 0"
    to="body"
  >
    <div
      ref="popover"
      class="cardHoverPopover"
      popover="manual"
      role="tooltip"
      data-tab-preview-overlay
      :data-placement="placement"
    >
      <p class="popoverHeading">
        <FtIcon
          :icon="icon"
          aria-hidden="true"
        />
        {{ heading }}
      </p>
      <p
        v-for="(paragraph, index) in paragraphs"
        :key="index"
        class="popoverParagraph"
        :class="{ popoverText: preformatted }"
        dir="auto"
      >
        {{ paragraph }}
      </p>
      <p
        v-if="disclaimer"
        class="popoverDisclaimer"
      >
        {{ disclaimer }}
      </p>
    </div>
  </Teleport>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

// Longer than title tooltips, so moving the pointer across a feed shows and loads nothing
const SHOW_DELAY_MS = 800
const GAP_PX = 8
const VIEWPORT_MARGIN_PX = 8

const props = defineProps({
  /** The card that shows the popover while the pointer rests on it */
  target: {
    type: Object,
    default: null
  },
  /** Identifies what the card shows. Recycled cards of virtualized lists show other items. */
  contentKey: {
    type: String,
    required: true
  },
  /**
   * Reads the paragraphs once the pointer rested on the card
   * @type {import('vue').PropType<() => Promise<string[]> | string[]>}
   */
  load: {
    type: Function,
    required: true
  },
  heading: {
    type: String,
    required: true
  },
  icon: {
    type: Array,
    required: true
  },
  disclaimer: {
    type: String,
    default: ''
  },
  /** Keeps the line breaks of plain text, and ends long text after a few paragraphs */
  preformatted: {
    type: Boolean,
    default: false
  }
})

/** @type {import('vue').Ref<string[]>} */
const paragraphs = ref([])
const placement = ref('right')
const popover = useTemplateRef('popover')

let hovered = false
let showTimer = 0
// Invalidates lookups that finish after the pointer left or the card changed items
let generation = 0

/**
 * @param {PointerEvent} [event]
 */
function handlePointerEnter(event) {
  if (event?.pointerType === 'touch') return
  hovered = true
  window.clearTimeout(showTimer)
  showTimer = window.setTimeout(show, SHOW_DELAY_MS)
  // Listen from the start of the delay, so dismissing cancels a pending lookup too.
  // Only hovered cards listen globally, so long feeds add no document listeners.
  window.addEventListener('blur', dismiss)
  // The placement was measured for the old viewport
  window.addEventListener('resize', dismiss)
  document.addEventListener('scroll', handleScroll, { capture: true, passive: true })
  document.addEventListener('keydown', dismiss, { capture: true })
}

function dismiss() {
  hovered = false
  generation++
  window.clearTimeout(showTimer)
  showTimer = 0
  if (popover.value?.matches(':popover-open')) popover.value.hidePopover()
  window.removeEventListener('blur', dismiss)
  window.removeEventListener('resize', dismiss)
  document.removeEventListener('scroll', handleScroll, { capture: true })
  document.removeEventListener('keydown', dismiss, { capture: true })
}

/**
 * Only scrolling the card away hides the popover, not other scrollers on the page.
 * @param {Event} event
 */
function handleScroll(event) {
  if (event.target instanceof Node && event.target.contains(props.target)) dismiss()
}

async function show() {
  showTimer = 0
  const contentKey = props.contentKey
  const lookup = ++generation
  let content
  try {
    content = await props.load()
  } catch (error) {
    console.warn(`Failed to load the popover of ${contentKey}`, error)
    return
  }
  if (lookup !== generation || !hovered || content.length === 0 || !props.target?.isConnected) return

  paragraphs.value = content
  await nextTick()
  if (lookup !== generation || !popover.value) return
  // Reopen to move above dialogs and fullscreen elements shown since the last time
  if (popover.value.matches(':popover-open')) popover.value.hidePopover()
  popover.value.showPopover()
  position()
}

/**
 * Beside the card where there is room, as in grids, and otherwise below or
 * above it, as for list cards that span the window.
 */
function position() {
  const element = popover.value
  // A fixed box shrinks to the space right of its left edge, so measure it at the origin
  element.style.left = '0px'
  element.style.top = '0px'
  const rect = props.target.getBoundingClientRect()
  const width = element.offsetWidth
  const height = element.offsetHeight
  const maxLeft = window.innerWidth - width - VIEWPORT_MARGIN_PX
  const maxTop = window.innerHeight - height - VIEWPORT_MARGIN_PX
  const clamp = (value, max) => Math.max(VIEWPORT_MARGIN_PX, Math.min(value, max))
  const rtl = getComputedStyle(props.target).direction === 'rtl'
  const after = rtl ? rect.left - GAP_PX - width : rect.right + GAP_PX
  const before = rtl ? rect.right + GAP_PX : rect.left - GAP_PX - width
  const fits = left => left >= VIEWPORT_MARGIN_PX && left <= maxLeft

  let left
  let top
  if (fits(after) || fits(before)) {
    left = fits(after) ? after : before
    placement.value = left > rect.left ? 'right' : 'left'
    top = clamp(rect.top, maxTop)
  } else {
    const below = rect.bottom + GAP_PX
    placement.value = below <= maxTop ? 'below' : 'above'
    left = clamp(rtl ? rect.right - width : rect.left, maxLeft)
    top = clamp(placement.value === 'below' ? below : rect.top - GAP_PX - height, maxTop)
  }

  element.style.left = `${Math.round(left)}px`
  element.style.top = `${Math.round(top)}px`
}

/** @param {Element | null} target */
function removeTargetListeners(target) {
  target?.removeEventListener('pointerenter', handlePointerEnter)
  target?.removeEventListener('pointerleave', dismiss)
  target?.removeEventListener('pointerdown', dismiss)
  target?.removeEventListener('wheel', dismiss)
}

watch(() => props.target, (target, previousTarget) => {
  if (previousTarget) {
    removeTargetListeners(previousTarget)
    dismiss()
  }
  if (target) {
    target.addEventListener('pointerenter', handlePointerEnter)
    target.addEventListener('pointerleave', dismiss)
    // A press opens the item or a menu, which the popover would cover
    target.addEventListener('pointerdown', dismiss)
    target.addEventListener('wheel', dismiss, { passive: true })
  }
}, { immediate: true })

// Cards can mount this once the pointer entered them
onMounted(() => {
  if (props.target?.matches(':hover')) handlePointerEnter()
})

watch(() => props.contentKey, () => {
  dismiss()
  paragraphs.value = []
})

onBeforeUnmount(() => {
  dismiss()
  removeTargetListeners(props.target)
})
</script>

<style scoped src="./FtCardHoverPopover.css" />
