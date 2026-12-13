<template>
  <div
    ref="shelfElement"
    class="homeShelf"
    :class="{ hasControls: layout.showControls, tvRow: tvLayout }"
    :style="{ '--home-shelf-transition-duration': transitionDuration }"
    data-home-shelf
    data-animation-speed-managed
  >
    <FtIconButton
      v-if="layout.showControls"
      class="shelfArrow"
      :title="t('Home Page.Previous shelf page', { section: label })"
      :icon="['fas', 'angle-left']"
      :disabled="pageIndex === 0"
      theme="base-no-default"
      @click="changePage(-1)"
    />

    <!-- A pointer scrolls the TV layout's rows, which a remote scrolls with its focus. -->
    <template v-if="tvLayout">
      <button
        v-for="direction in [-1, 1]"
        :key="direction"
        type="button"
        class="tvRowArrow"
        :class="direction < 0 ? 'tvRowArrowStart' : 'tvRowArrowEnd'"
        :hidden="direction < 0 ? tvRowEnds.start : tvRowEnds.end"
        tabindex="-1"
        aria-hidden="true"
        @click="tvRowScroll?.page(direction)"
      >
        <FtIcon :icon="['fas', direction < 0 ? 'angle-left' : 'angle-right']" />
      </button>
    </template>
    <div
      ref="shelfViewport"
      class="shelfViewport"
      @focusin="revealMoreTvItems($event.target)"
    >
      <Transition
        :name="slideTransitionName"
        @before-enter="showPage"
        @before-leave="hideLeavingPage"
        @leave-cancelled="showPage"
      >
        <div
          :key="pageIndex"
          class="shelfPage"
          :style="{ '--home-shelf-columns': layout.pageSize }"
          :data-home-shelf-page="pageIndex + 1"
        >
          <slot :items="pageItems" />
        </div>
      </Transition>
    </div>

    <FtIconButton
      v-if="layout.showControls"
      class="shelfArrow"
      :title="t('Home Page.Next shelf page', { section: label })"
      :icon="['fas', 'angle-right']"
      :disabled="pageIndex === pageCount - 1"
      theme="base-no-default"
      @click="changePage(1)"
    />

    <p
      class="shelfStatus"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {{ pageAnnouncement }}
    </p>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { isRendered } from '../../helpers/rendered'
import { useI18n } from 'vue-i18n'

import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import { FtIcon } from '@opentubex/icons'

import { getAnimationSpeedMultiplier } from '../../helpers/animationSpeed'
import { getHomeShelfLayout } from '../../helpers/homeShelfPagination'
import store from '../../store/index'
import { attachTvRowScroll } from '../../helpers/tvRowScroll'

const props = defineProps({
  items: {
    type: Array,
    required: true,
  },
  label: {
    type: String,
    required: true,
  },
  itemMinWidth: {
    type: Number,
    default: 260,
  },
  itemGap: {
    type: Number,
    default: 12,
  },
})

const { t } = useI18n()
const shelfElement = useTemplateRef('shelfElement')
const shelfWidth = ref(0)
const pageIndex = ref(0)
const pageAnnouncement = ref('')
const slideDirection = ref('next')
let resizeObserver = null

// The TV layout's remote moves through the whole shelf, which scrolls along.
const tvLayout = computed(() => store.getters.getTvLayout)
const layout = computed(() => tvLayout.value
  ? { pageSize: Math.max(1, props.items.length), showControls: false }
  : getHomeShelfLayout(shelfWidth.value, props.items.length, props.itemMinWidth, props.itemGap))
const pageCount = computed(() => Math.max(1, Math.ceil(props.items.length / layout.value.pageSize)))
const slideTransitionName = computed(() => `shelf-${slideDirection.value}`)
const transitionDuration = computed(() => {
  return `${240 / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed)}ms`
})
// A TV row renders its items in batches as the focus or a pointer nears its
// end, so long ones, such as hundreds of new videos, render only what is seen.
const TV_ROW_BATCH = 24
// Items that the focus can reach from the last rendered one before the next batch shows.
const TV_ROW_LOOKAHEAD = 6
const tvItemCount = ref(TV_ROW_BATCH)
const pageItems = computed(() => {
  if (tvLayout.value) return props.items.slice(0, tvItemCount.value)
  const start = pageIndex.value * layout.value.pageSize
  return props.items.slice(start, start + layout.value.pageSize)
})

function renderMoreTvItems() {
  if (tvItemCount.value < props.items.length) tvItemCount.value += TV_ROW_BATCH
}

/** @param {EventTarget | null} target the focused element */
function revealMoreTvItems(target) {
  if (!tvLayout.value || !(target instanceof Element)) return
  const item = target.closest('.shelfPage > * > *')
  if (item === null || item.parentElement === null) return
  const index = Array.prototype.indexOf.call(item.parentElement.children, item)
  if (index >= tvItemCount.value - TV_ROW_LOOKAHEAD) renderMoreTvItems()
}

watch([pageCount, () => props.items], () => {
  pageIndex.value = Math.min(pageIndex.value, pageCount.value - 1)
})

function changePage(offset) {
  const targetPage = Math.min(pageCount.value - 1, Math.max(0, pageIndex.value + offset))
  if (targetPage === pageIndex.value) { return }

  slideDirection.value = offset > 0 ? 'next' : 'previous'
  pageIndex.value = targetPage
  pageAnnouncement.value = t('Home Page.Shelf page status', {
    section: props.label,
    page: pageIndex.value + 1,
    total: pageCount.value,
  })
}

function hideLeavingPage(element) {
  element.inert = true
  element.setAttribute('aria-hidden', 'true')
}

function showPage(element) {
  element.inert = false
  element.removeAttribute('aria-hidden')
}

onMounted(() => {
  resizeObserver = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width
    if (width <= 0 || !isRendered(shelfElement.value)) return
    shelfWidth.value = width
  })
  resizeObserver.observe(shelfElement.value)
})

const shelfViewport = useTemplateRef('shelfViewport')
/** @type {import('vue').ShallowRef<ReturnType<typeof attachTvRowScroll> | null>} */
const tvRowScroll = shallowRef(null)
const tvRowEnds = shallowRef({ start: true, end: true })
watch([tvLayout, shelfViewport], ([enabled, viewport]) => {
  tvRowScroll.value?.dispose()
  tvRowScroll.value = enabled && viewport ? attachTvRowScroll(viewport, updateTvRowEnds) : null
}, { flush: 'post' })

/** @param {{ start: boolean, end: boolean }} ends */
function updateTvRowEnds(ends) {
  tvRowEnds.value = ends
  // A pointer pages the row with its arrows.
  if (ends.end) renderMoreTvItems()
}
watch([() => props.items, tvItemCount], () => tvRowScroll.value?.refresh(), { flush: 'post' })
// Items added while the focus is near the end, such as videos queued in
// another window, show without moving the focus first.
watch(() => props.items, () => {
  if (shelfViewport.value?.contains(document.activeElement)) revealMoreTvItems(document.activeElement)
}, { flush: 'post' })

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  tvRowScroll.value?.dispose()
})
</script>

<style scoped>
.homeShelf {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: center;
}

.homeShelf.hasControls {
  grid-template-columns: 44px minmax(0, 1fr) 44px;
  gap: 8px;
}

.shelfPage {
  grid-area: 1 / 1;
  min-inline-size: 0;
}

.shelfViewport {
  display: grid;
  min-inline-size: 0;
  overflow: hidden;
}

/* Room for the focused item to grow, which the row would clip otherwise. */
.tvRow .shelfViewport {
  margin-block: -16px;
  margin-inline: -16px;
  padding-block: 16px;
  padding-inline: 16px;
  scroll-padding-inline: 64px;
}

.shelf-next-enter-active,
.shelf-next-leave-active,
.shelf-previous-enter-active,
.shelf-previous-leave-active {
  transition: transform var(--home-shelf-transition-duration) cubic-bezier(0.2, 0, 0, 1);
  will-change: transform;
}

.shelf-next-enter-from,
.shelf-previous-leave-to {
  transform: translateX(100%);
}

.shelf-next-leave-to,
.shelf-previous-enter-from {
  transform: translateX(-100%);
}

.homeShelf:dir(rtl) .shelf-next-leave-to,
.homeShelf:dir(rtl) .shelf-previous-enter-from {
  transform: translateX(100%);
}

.homeShelf:dir(rtl) .shelf-next-enter-from,
.homeShelf:dir(rtl) .shelf-previous-leave-to {
  transform: translateX(-100%);
}

.homeShelf:dir(rtl) .shelfArrow :deep(.icon) {
  transform: scaleX(-1);
}

.shelfArrow :deep(.iconButton) {
  min-inline-size: 44px;
  min-block-size: 44px;
}

/* Arrows for a pointer, at the ends of the TV layout's rows */
.tvRowArrow {
  position: absolute;
  z-index: 2;
  inset-block-start: 50%;
  display: none;
  place-items: center;
  inline-size: 44px;
  block-size: 44px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background-color: var(--card-bg-color);
  box-shadow: 0 2px 8px rgb(0 0 0 / 40%);
  color: var(--primary-text-color);
  font-size: 20px;
  cursor: pointer;
  translate: 0 -50%;
}

.tvRowArrowStart {
  inset-inline-start: 0;
}

.tvRowArrowEnd {
  inset-inline-end: 0;
}

@media (hover: hover) {
  .tvRow:hover .tvRowArrow:not([hidden]) {
    display: grid;
  }
}

.tvRow:dir(rtl) .tvRowArrow :deep(.icon) {
  transform: scaleX(-1);
}

.shelfStatus {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

:root[data-reduced-motion='reduce'] .shelf-next-enter-from,
:root[data-reduced-motion='reduce'] .shelf-next-leave-to,
:root[data-reduced-motion='reduce'] .shelf-previous-enter-from,
:root[data-reduced-motion='reduce'] .shelf-previous-leave-to {
  transform: none;
}
</style>
