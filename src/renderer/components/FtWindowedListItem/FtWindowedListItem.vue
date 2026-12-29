<template>
  <component
    :is="tag"
    ref="row"
    :class="{ windowedListShell: !visible }"
    :style="visible ? undefined : { boxSizing: 'border-box', blockSize: shellHeight ? `${shellHeight}px` : undefined }"
    @focusin="revealWindowedNeighbors(row)"
  >
    <slot v-if="visible" />
  </component>
</template>

<script setup>
import { onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'

import { hasOpenPopup, observeNestedWindowedListItem } from '../../helpers/windowedList'
import { isNextToFocus, onWindowedNeighborFocus, revealWindowedNeighbors } from '../../helpers/windowedNeighbors'

// A row of a long list inside its own scroller, such as the watch queue.
// Distant rows keep only an empty shell with their measured border box, or
// the size the list estimates for rows that never mounted.
const props = defineProps({
  tag: { type: String, default: 'div' },
  // Rows that are visible when the list opens, so it doesn't flash empty.
  initiallyVisible: { type: Boolean, default: false },
  // Mounts the row and keeps it, for example while it is dragged or holds
  // the element the list scrolls to.
  keepMounted: { type: Boolean, default: false },
  // Holds every row as it is, for example while another row is dragged,
  // because a row that mounts or unmounts changes the measured layout.
  frozen: { type: Boolean, default: false },
})

const visible = ref(props.initiallyVisible || props.keepMounted)
const shellHeight = ref(0)
const row = useTemplateRef('row')

let windowItem = null
let stopNeighborFocus = null
let mountWhenThawed = false
function mount() {
  if (props.frozen) mountWhenThawed = true
  else visible.value = true
}
watch(row, element => {
  windowItem?.dispose()
  windowItem = null
  stopNeighborFocus?.()
  stopNeighborFocus = element ? onWindowedNeighborFocus(element, mount) : null
  if (!element) return
  windowItem = observeNestedWindowedListItem(element, {
    mount,
    unmount: height => { shellHeight.value = height; visible.value = false },
    isMounted: () => visible.value,
    isProtected: () => props.keepMounted || props.frozen || element.contains(document.activeElement) ||
      isNextToFocus(element) || hasOpenPopup(element),
  })
}, { flush: 'post' })
onBeforeUnmount(() => {
  windowItem?.dispose()
  stopNeighborFocus?.()
})
watch(() => props.keepMounted, keep => { if (keep) visible.value = true })
watch(() => props.frozen, frozen => {
  if (frozen || !mountWhenThawed) return
  mountWhenThawed = false
  windowItem?.mountIfNear()
})
</script>
