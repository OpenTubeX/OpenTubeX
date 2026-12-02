<template>
  <!-- Mounted once the card was hovered long enough, so idle cards add nothing to the page -->
  <Teleport
    v-if="paragraphs.length > 0"
    to="body"
  >
    <div
      ref="popover"
      class="videoSummaryPopover"
      popover="manual"
      role="tooltip"
      data-tab-preview-overlay
      :data-placement="placement"
    >
      <p class="popoverHeading">
        <FtIcon
          :icon="['fas', 'robot']"
          aria-hidden="true"
        />
        {{ t('Video.AI-generated video summary') }}
      </p>
      <p
        v-for="(paragraph, index) in paragraphs"
        :key="index"
        class="popoverParagraph"
        dir="auto"
      >
        {{ paragraph }}
      </p>
      <p class="popoverDisclaimer">
        {{ t('Video.Quality and accuracy may vary') }}
      </p>
    </div>
  </Teleport>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { getLocalVideoSummary } from '../../helpers/api/local'

// Longer than title tooltips, so moving the pointer across a feed requests nothing
const SHOW_DELAY_MS = 800
const GAP_PX = 8
const VIEWPORT_MARGIN_PX = 8

const props = defineProps({
  /** The card that shows the summary while the pointer rests on it */
  target: {
    type: Object,
    default: null
  },
  videoId: {
    type: String,
    required: true
  }
})

const { t } = useI18n()

/** @type {import('vue').Ref<string[]>} */
const paragraphs = ref([])
const placement = ref('right')
const popover = useTemplateRef('popover')

let hovered = false
let showTimer = 0
// Invalidates lookups that finish after the pointer left or the card changed videos
let generation = 0

/**
 * @param {PointerEvent} event
 */
function handlePointerEnter(event) {
  if (event.pointerType === 'touch') return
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
 * Only scrolling the card away hides the summary, not other scrollers on the page.
 * @param {Event} event
 */
function handleScroll(event) {
  if (event.target instanceof Node && event.target.contains(props.target)) dismiss()
}

async function show() {
  showTimer = 0
  const videoId = props.videoId
  const lookup = ++generation
  let summary
  try {
    summary = await getLocalVideoSummary(videoId)
  } catch (error) {
    console.warn(`Failed to load the AI summary of ${videoId}`, error)
    return
  }
  if (lookup !== generation || !hovered || summary.length === 0 || !props.target?.isConnected) return

  paragraphs.value = summary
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

watch(() => props.target, (target, previousTarget) => {
  if (previousTarget) {
    previousTarget.removeEventListener('pointerenter', handlePointerEnter)
    previousTarget.removeEventListener('pointerleave', dismiss)
    previousTarget.removeEventListener('pointerdown', dismiss)
    previousTarget.removeEventListener('wheel', dismiss)
    dismiss()
  }
  if (target) {
    target.addEventListener('pointerenter', handlePointerEnter)
    target.addEventListener('pointerleave', dismiss)
    // A press opens the video or a menu, which the summary would cover
    target.addEventListener('pointerdown', dismiss)
    target.addEventListener('wheel', dismiss, { passive: true })
  }
}, { immediate: true })

// Recycled cards of virtualized lists show another video
watch(() => props.videoId, () => {
  dismiss()
  paragraphs.value = []
})

onBeforeUnmount(() => {
  dismiss()
  const target = props.target
  target?.removeEventListener('pointerenter', handlePointerEnter)
  target?.removeEventListener('pointerleave', dismiss)
  target?.removeEventListener('pointerdown', dismiss)
  target?.removeEventListener('wheel', dismiss)
})
</script>

<style scoped src="./FtVideoSummaryPopover.css" />
