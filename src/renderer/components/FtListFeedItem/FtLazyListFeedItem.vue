<template>
  <div
    ref="shell"
    v-first-visible="(windowed && !deferWindowing) || windowItemObserved || visible ? false : onFirstVisible"
    :class="{
      grid: layout === 'grid',
      list: layout === 'list',
      placeholder: !visible && !shellHeight,
    }"
    :style="!visible && shellHeight ? { blockSize: `${shellHeight}px` } : undefined"
    :data-feed-item-key="itemKey"
    @focusin="revealNeighbors"
  >
    <FtBlockedItem
      v-if="visible"
      :blocked="blocked"
      :reveal-key="data.url ?? null"
    >
      <FtListFeedItem
        v-bind="$attrs"
        :data="data"
        :layout="layout"
      />
    </FtBlockedItem>
  </div>
</template>

<script setup>
// Feeds of other platforms and RSS feeds can grow to hundreds of items, so
// like FtListLazyWrapper, their rows mount near the viewport and only cheap
// shells that keep the rows' heights stay mounted further away.
import { onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'

import FtListFeedItem from './FtListFeedItem.vue'
import FtBlockedItem from '../FtBlockedItem/FtBlockedItem.vue'

import store from '../../store/index'
import { useBrowsingSuspension } from '../../composables/useBrowsingSuspension'
import { revealFirstVisible, vFirstVisible } from '../../helpers/firstVisible'
import {
  getRememberedListItemHeight,
  observeWindowedListItem,
  rememberListItemHeight,
  WINDOWED_LIST_OVERSCAN_PX
} from '../../helpers/windowedList.js'
import { getViewportHeight } from '../../helpers/viewport'
import { isNextToFocus, onWindowedNeighborFocus, revealWindowedNeighbors } from '../../helpers/windowedNeighbors'

defineOptions({ inheritAttrs: false })

const props = defineProps({
  /** @type {import('vue').PropType<object>} */
  data: {
    type: Object,
    required: true
  },
  layout: {
    type: String,
    default: 'grid'
  },
  /** Rows that can be on screen right away mount with the list, see useFeedFirstScreenItemCount */
  firstScreen: {
    type: Boolean,
    default: false
  },
  /** The row's key in the list, which keeps its height for the next visit and marks it as a lazy tile */
  itemKey: {
    type: String,
    required: true
  },
  /** Whether a block list matches the item, which blurs it */
  blocked: {
    type: Boolean,
    default: false
  }
})

const visible = ref(props.firstScreen)
const windowed = process.env.IS_NATIVE
const deferWindowing = process.env.IS_ELECTRON
const shell = useTemplateRef('shell')
const heightKey = () => `feed:${props.layout}:${props.itemKey}`
const shellHeight = ref(getRememberedListItemHeight(heightKey()))
// A row that has not rendered yet keeps a height measured in the previous layout.
watch(() => props.layout, () => {
  if (!visible.value) shellHeight.value = getRememberedListItemHeight(heightKey())
})
onBeforeUnmount(() => {
  if (!visible.value && !shellHeight.value) return
  // A filter removing many rows unmounts them one by one, and reading each box
  // after the previous removal would force a layout.
  const height = windowItem?.measuredHeight() ||
    (visible.value ? shell.value?.getBoundingClientRect().height : shellHeight.value)
  if (height > 0) rememberListItemHeight(heightKey(), height)
})

const windowItemObserved = ref(false)
let windowItem = null
if (windowed) {
  const isSuspended = useBrowsingSuspension({
    suspend: () => windowItem?.suspend(),
    resume: () => windowItem?.resume()
  })
  function startWindowing(element) {
    windowItem = observeWindowedListItem(element, {
      mount: () => { visible.value = true },
      unmount: height => { shellHeight.value = height; visible.value = false },
      isMounted: () => visible.value,
      isProtected: () => {
        let nearViewport = false
        if (deferWindowing) {
          if (!element.isConnected) return true
          // KeepAlive can report an old intersection as a feed tab reattaches.
          const bounds = element.getBoundingClientRect()
          nearViewport = bounds.bottom > -WINDOWED_LIST_OVERSCAN_PX &&
            bounds.top < getViewportHeight() + WINDOWED_LIST_OVERSCAN_PX
        }
        // Menus, the download prompt and swipes keep their row.
        return nearViewport || element.contains(document.activeElement) || isNextToFocus(element) ||
          !!element.querySelector('[aria-expanded="true"], [role="dialog"], .videoSwipeActive')
      },
      suspended: isSuspended(),
    })
    windowItemObserved.value = true
  }
  let stopNeighborFocus = null
  watch(shell, element => {
    windowItem?.dispose()
    windowItem = null
    windowItemObserved.value = false
    stopNeighborFocus?.()
    stopNeighborFocus = element ? onWindowedNeighborFocus(element, () => { visible.value = true }) : null
    if (element && (!deferWindowing || visible.value)) startWindowing(element)
  }, { flush: 'post' })
  onBeforeUnmount(() => stopNeighborFocus?.())
  if (deferWindowing) {
    watch(visible, isVisible => {
      if (isVisible && shell.value && !windowItem) startWindowing(shell.value)
    }, { flush: 'post' })
  }
  watch(() => [props.data, props.layout], () => windowItem?.refresh(), { flush: 'post' })
  // Title line limits and text settings change row heights without a resize that remeasures shells.
  watch(
    [() => store.getters.getTitleLineLimit, () => store.getters.getFontSize, () => store.getters.getAppFont],
    () => windowItem?.remeasure(),
    { flush: 'post' }
  )
  onBeforeUnmount(() => windowItem?.dispose())
}

function onFirstVisible() {
  visible.value = true
}

// Tab and Shift+Tab skip rows that have not mounted, which leaves the list
// early. Rows below or above the viewport mount next to the focused one.
// Enough for the row above and below in a grid, where a remote moves up and down.
const REVEALED_REMOTE_NEIGHBORS = 8

function revealNeighbors() {
  revealWindowedNeighbors(shell.value)
  let previous = shell.value?.previousElementSibling
  let next = shell.value?.nextElementSibling
  const count = store.getters.getTelevision ? REVEALED_REMOTE_NEIGHBORS : 1
  for (let revealed = 0; revealed < count && (previous || next); revealed++) {
    revealFirstVisible(previous)
    revealFirstVisible(next)
    previous = previous?.previousElementSibling
    next = next?.nextElementSibling
  }
}
</script>

<style scoped>
/* Rows that have not rendered yet are as tall as the shortest rows that
   helpers/listFirstScreen.js counts with, see FtListLazyWrapper.css. Rendered
   and measured rows keep their own height. */
.placeholder.grid {
  min-block-size: 264px;
}

.placeholder.list {
  --list-thumbnail-width: min(var(--thumbnail-list-size, 336px), var(--thumbnail-list-max-size, 25vi));

  min-block-size: calc(var(--list-thumbnail-width) * 9 / 16 + 12px * var(--ui-density));
}

@media only screen and (width <= 680px) {
  .placeholder.list {
    --list-thumbnail-width: min(var(--thumbnail-list-size, 336px), var(--thumbnail-list-mobile-max-size, 30vi));
  }
}
</style>
