<template>
  <div
    ref="shell"
    :class="{ windowedListShell: !visible }"
    :style="!visible && shellHeight ? { blockSize: `${shellHeight}px` } : undefined"
    :data-feed-item-key="data.videoId"
    @focusin="revealWindowedNeighbors(shell)"
  >
    <slot v-if="visible" />
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

import store from '../../store/index'
import { useBrowsingSuspension } from '../../composables/useBrowsingSuspension'
import { hasOpenPopup, observeWindowedListItem, WINDOWED_LIST_OVERSCAN_PX } from '../../helpers/windowedList.js'
import { getViewportHeight } from '../../helpers/viewport'
import { isNextToFocus, onWindowedNeighborFocus, revealWindowedNeighbors } from '../../helpers/windowedNeighbors'
import { observeRecommendationImpressions } from './recommendationImpressions'

// A recommendation card. Like the rows of other feeds, cards far from the
// viewport keep only an empty shell with their measured size, marked as a lazy
// tile so keyboard navigation scrolls to it and focuses it once it mounts. Cards start
// rendered, as Home mounts the feeds in batches or pages already.
const props = defineProps({
  // Changes to the video or the layout rebuild the card, whose size can change.
  data: {
    type: Object,
    required: true
  },
  layout: {
    type: String,
    required: true
  },
  // Local recommendations learn from the cards that were seen.
  impressions: {
    type: Boolean,
    default: false
  },
})

const emit = defineEmits(['impression'])

const shell = useTemplateRef('shell')
const visible = ref(true)
const shellHeight = ref(0)

let stopImpressions = null
onMounted(() => {
  if (props.impressions) {
    stopImpressions = observeRecommendationImpressions(shell.value, entry => emit('impression', entry))
  }
})
onBeforeUnmount(() => stopImpressions?.())

let windowItem = null
let stopNeighborFocus = null
function mount() {
  visible.value = true
}
const isSuspended = useBrowsingSuspension({
  suspend: () => windowItem?.suspend(),
  resume: () => windowItem?.resume()
})
watch(shell, element => {
  windowItem?.dispose()
  windowItem = null
  stopNeighborFocus?.()
  stopNeighborFocus = element ? onWindowedNeighborFocus(element, mount) : null
  if (!element) return
  windowItem = observeWindowedListItem(element, {
    mount,
    unmount: height => { shellHeight.value = height; visible.value = false },
    isMounted: () => visible.value,
    isProtected: () => {
      if (!element.isConnected) return true
      // KeepAlive can report an old intersection as Home reattaches.
      const bounds = element.getBoundingClientRect()
      return (bounds.bottom > -WINDOWED_LIST_OVERSCAN_PX && bounds.top < getViewportHeight() + WINDOWED_LIST_OVERSCAN_PX) ||
        element.contains(document.activeElement) || isNextToFocus(element) ||
        hasOpenPopup(element)
    },
    suspended: isSuspended(),
  })
}, { flush: 'post' })
watch(() => [props.data, props.layout], () => windowItem?.refresh(), { flush: 'post' })
// Title line limits, text settings and the recommendation details change
// card heights without a resize that remeasures shells.
watch(
  [
    () => store.getters.getTitleLineLimit,
    () => store.getters.getFontSize,
    () => store.getters.getAppFont,
    () => store.getters.getHideRecommendationDetails
  ],
  () => windowItem?.remeasure(),
  { flush: 'post' }
)
onBeforeUnmount(() => {
  windowItem?.dispose()
  stopNeighborFocus?.()
})
</script>
