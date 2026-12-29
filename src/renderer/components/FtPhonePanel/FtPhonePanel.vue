<template>
  <div
    class="phonePanelHost"
    :class="{ hiddenPanel: enabled && !panelRendered }"
  >
    <FtMobileSheet
      :enabled="enabled"
      :open="open"
      :title="title"
      :icon="icon"
      :anchor-selector="anchorBottom && fill ? '.anchoredPanelContent' : ''"
      below-player
      @close="emit('close')"
      @closed="handleClosed"
      @suspend="suspendReadingPosition"
      @resume="resumeReadingPosition"
    >
      <template
        v-if="customHeader"
        #heading
      >
        <div
          ref="panelHeader"
          class="phonePanelHeaderContent"
        />
      </template>
      <div
        ref="scroller"
        v-overlay-scrollbars="enabled && !fill"
        :class="{ phonePanelScroller: enabled && !fill, phonePanelFrame: enabled && fill }"
      >
        <div
          ref="content"
          class="panelContent"
          :class="{ phonePanelContent: enabled, fillPanel: enabled && fill, anchoredPanelContent: enabled && fill && anchorBottom }"
          :style="fieldHeight === null ? null : { '--panel-field-height': `${fieldHeight}px` }"
        >
          <slot />
        </div>
      </div>
    </FtMobileSheet>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, provide, ref, useTemplateRef, watch } from 'vue'
import FtMobileSheet from '../FtMobileSheet/FtMobileSheet.vue'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useScrollClamp } from '../../composables/useScrollClamp'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { getPhoneKeyboardHeight } from '../../helpers/phoneViewport'

const props = defineProps({
  enabled: { type: Boolean, default: false },
  open: { type: Boolean, default: false },
  customHeader: { type: Boolean, default: false },
  fill: { type: Boolean, default: false },
  // Keeps the bottom of a filled panel in view while its sheet is dragged, for chats.
  anchorBottom: { type: Boolean, default: false },
  title: { type: String, required: true },
  icon: { type: Array, default: null }
})
const emit = defineEmits(['close'])
const panelRendered = ref(props.open)
const panelHeader = useTemplateRef('panelHeader')
provide('phonePanelHeader', computed(() => props.enabled ? panelHeader.value : null))
// The sheet sizes its panel, so resize handles inside it hide.
provide('phonePanelEnabled', computed(() => props.enabled))
const scroller = useTemplateRef('scroller')
const content = useTemplateRef('content')
const clamp = useScrollClamp(scroller, content)

// The software keyboard shortens the sheet, both directly and through its
// safe-area padding and a top edge that follows the viewport. A filled panel
// paints its card's field at the height it has without the keyboard instead,
// so the gradients don't shift when the keyboard opens. The keyboard's resize
// event runs before resize observers, so the shrink it causes is never kept.
const fieldHeight = ref(null)
let frameObserver = null
watch([scroller, () => props.enabled && props.fill], ([element, fill]) => {
  frameObserver?.disconnect()
  frameObserver = null
  fieldHeight.value = null
  if (!element || !fill) return
  frameObserver = new ResizeObserver(([entry]) => {
    const height = entry.contentRect.height
    if (height > 0 && getPhoneKeyboardHeight() === 0) fieldHeight.value = height
  })
  frameObserver.observe(element)
}, { flush: 'post' })
onBeforeUnmount(() => frameObserver?.disconnect())
let readingPosition = 0
watch(() => props.open, async (open) => {
  if (open) panelRendered.value = true
  if (!open) {
    readingPosition = scroller.value?.scrollTop ?? 0
  } else {
    await nextTick()
    const element = scroller.value
    if (!props.open || !element) return
    restoreOverlayScrollTop(element, readingPosition)
    clamp()
  }
}, { flush: 'pre' })

// An open sheet closes once the page has room for its panel, which then stays
// where it was read. This runs before the render that moves it. Fullscreen docks
// also disable the sheet, but keep their own positions.
const phoneLayout = usePhoneLayout()
watch(() => props.enabled, async enabled => {
  if (enabled || !props.open || phoneLayout.value) return
  suspendReadingPosition()
  await nextTick()
  resumeReadingPosition()
})

let suspendedScrollPositions = []
function suspendReadingPosition() {
  const element = scroller.value
  if (!element) return
  suspendedScrollPositions = [element, ...element.querySelectorAll('[data-overlayscrollbars-viewport]')]
    .map(viewport => [viewport, viewport.scrollTop])
}

function resumeReadingPosition() {
  for (const [element, position] of suspendedScrollPositions) {
    if (!element.isConnected) continue
    restoreOverlayScrollTop(element, position)
    clampOverlayScrollTop(element, element === scroller.value ? content.value : null)
  }
  suspendedScrollPositions = []
  clamp()
}

function handleClosed() {
  panelRendered.value = false
  // The sheet closed without being dismissed, for example because it was
  // disabled. Pages can tell this from a user closing the panel.
  if (props.open) emit('close', 'presentation')
}
</script>

<style scoped src="./FtPhonePanel.css" />
