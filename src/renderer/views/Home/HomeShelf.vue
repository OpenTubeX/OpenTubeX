<template>
  <div
    ref="shelfElement"
    class="homeShelf"
    :class="{ hasControls: layout.showControls, tvRow: tvLayout }"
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
    <!-- A touch swipe pages the shelf too. While it, or the slide of a page
         change, runs, the neighboring page renders beside the current one.
         The click listener only drops the click that ends a swipe. -->
    <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events -->
    <div
      ref="shelfViewport"
      class="shelfViewport"
      @focusin="revealMoreTvItems($event.target)"
      @pointerdown="startSwipe"
      @pointermove="moveSwipe"
      @pointerup="finishSwipe"
      @pointercancel="finishSwipe($event, true)"
      @click.capture="suppressSwipeClick"
    >
      <div
        v-for="page in renderedPages"
        :key="page"
        class="shelfPage"
        :style="{ '--home-shelf-columns': layout.pageSize }"
        :data-home-shelf-page="page + 1"
        :inert="page !== pageIndex"
        :aria-hidden="page !== pageIndex ? 'true' : undefined"
      >
        <slot :items="itemsForPage(page)" />
      </div>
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
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import { FtIcon } from '@opentubex/icons'

import { getAnimationSpeedMultiplier } from '../../helpers/animationSpeed'
import { shouldFinishPageSwipe } from '../../helpers/capacitorPageSwipe'
import { createFrameWrite } from '../../helpers/frameWrite'
import { holdPageGesture } from '../../helpers/pageGestures'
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
const shelfWidth = ref(getRememberedShelfWidth(props.itemMinWidth))
const pageIndex = ref(0)
// The page rendered beside the current one while a swipe or slide moves both.
const companionPage = ref(null)
const pageAnnouncement = ref('')
let resizeObserver = null

// The TV layout's remote moves through the whole shelf, which scrolls along.
const tvLayout = computed(() => store.getters.getTvLayout)
const layout = computed(() => tvLayout.value
  ? { pageSize: Math.max(1, props.items.length), showControls: false }
  : getHomeShelfLayout(shelfWidth.value, props.items.length, props.itemMinWidth, props.itemGap))
const pageCount = computed(() => Math.max(1, Math.ceil(props.items.length / layout.value.pageSize)))
// Sorted, so the pages keep their DOM order when the companion becomes current.
const renderedPages = computed(() => {
  const companion = companionPage.value
  if (companion === null || companion === pageIndex.value || companion >= pageCount.value) return [pageIndex.value]
  return companion < pageIndex.value ? [companion, pageIndex.value] : [pageIndex.value, companion]
})
// A TV row renders its items in batches as the focus or a pointer nears its
// end, so long ones, such as hundreds of new videos, render only what is seen.
const TV_ROW_BATCH = 24
// Items that the focus can reach from the last rendered one before the next batch shows.
const TV_ROW_LOOKAHEAD = 6
const tvItemCount = ref(TV_ROW_BATCH)

/** @param {number} page */
function itemsForPage(page) {
  if (tvLayout.value) return props.items.slice(0, tvItemCount.value)
  const start = page * layout.value.pageSize
  return props.items.slice(start, start + layout.value.pageSize)
}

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

/** Stops a swipe or slide and puts the pages back in place. */
function resetPaging() {
  cancelSwipe()
  endSlide()
  // A slide leaves its outgoing page offscreen, and that page can become current again.
  for (const element of shelfViewport.value?.children ?? []) {
    if (element instanceof HTMLElement) element.style.removeProperty('transform')
  }
}

// Page numbers mean other items once the page size changes.
watch(() => layout.value.pageSize, resetPaging)
// Removed items, such as videos taken out of the queue in another window, can
// remove the current page or the one a swipe or slide moves to.
watch([pageCount, () => props.items], () => {
  const page = Math.min(pageIndex.value, pageCount.value - 1)
  if (page === pageIndex.value && (companionPage.value ?? 0) < pageCount.value) return
  resetPaging()
  pageIndex.value = page
})

/** @param {number} page */
function getPageElement(page) {
  return shelfViewport.value?.querySelector(`:scope > [data-home-shelf-page="${page + 1}"]`) ?? null
}

/** @param {number} offset */
function pageTransform(offset) {
  return `translate3d(${offset}px, 0, 0)`
}

/**
 * Measures the viewport once per gesture or slide.
 * @returns {{ width: number, sign: 1 | -1 }} `sign` is the side of the screen
 * that the next page comes from: 1 for the right, -1 for the left.
 */
function measureViewport() {
  const viewport = shelfViewport.value
  if (!viewport) return { width: 0, sign: 1 }
  return {
    width: viewport.getBoundingClientRect().width,
    sign: getComputedStyle(viewport).direction === 'rtl' ? -1 : 1,
  }
}

function announcePage() {
  pageAnnouncement.value = t('Home Page.Shelf page status', {
    section: props.label,
    page: pageIndex.value + 1,
    total: pageCount.value,
  })
}

/**
 * The running slide, which ends early when another page change or a swipe starts.
 * @type {{ end: () => void } | null}
 */
let slide = null

function endSlide() {
  const running = slide
  slide = null
  running?.end()
}

/**
 * Slides the page that was current from `from` to its end position, and the
 * companion page beside it, which becomes current when `commit` is set.
 * @param {{ from: number, side: 1 | -1, width: number, commit: boolean, release?: () => void }} options
 * `side` is the side of the screen where the companion page is.
 */
async function slidePages({ from, side, width, commit, release = () => {} }) {
  const startPage = pageIndex.value
  const otherPage = companionPage.value
  commit &&= otherPage !== null
  if (commit) {
    pageIndex.value = otherPage
    companionPage.value = startPage
    announcePage()
  }
  /** @type {Animation[]} */
  const animations = []
  const running = {
    end() {
      const startElement = getPageElement(startPage)
      const otherElement = otherPage === null ? null : getPageElement(otherPage)
      // Keep the page that leaves where it ended until Vue removes it.
      const leaving = commit ? startElement : otherElement
      if (leaving) leaving.style.transform = pageTransform(commit ? -side * width : side * width)
      const staying = commit ? otherElement : startElement
      staying?.style.removeProperty('transform')
      for (const animation of animations) animation.cancel()
      companionPage.value = null
      release()
    },
  }
  slide = running
  // A page change renders the companion page first.
  await nextTick()
  if (slide !== running) return
  const reducedMotion = document.documentElement.dataset.reducedMotion === 'reduce'
  const duration = 240 / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed)
  const to = commit ? -side * width : 0
  for (const [page, start] of [[startPage, 0], [otherPage, side * width]]) {
    const element = page === null ? null : getPageElement(page)
    if (!element) continue
    element.style.removeProperty('transform')
    if (reducedMotion || width <= 0) continue
    animations.push(element.animate(
      [{ transform: pageTransform(from + start) }, { transform: pageTransform(to + start) }],
      { duration, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'forwards' }
    ))
  }
  await Promise.all(animations.map(animation => animation.finished.catch(() => {})))
  if (slide === running) endSlide()
}

/** @param {number} offset */
function changePage(offset) {
  const targetPage = Math.min(pageCount.value - 1, Math.max(0, pageIndex.value + offset))
  if (targetPage === pageIndex.value) { return }

  cancelSwipe()
  endSlide()
  const { width, sign } = measureViewport()
  companionPage.value = targetPage
  slidePages({ from: 0, side: offset > 0 ? sign : -sign, width, commit: true, release: holdPageGesture() })
}

/**
 * The touch that may swipe the shelf, from its pointerdown on.
 * @type {{ id: number, x: number, y: number, time: number, dragging: boolean,
 *   width: number, sign: 1 | -1, offset: number, side: 1 | -1, target: number | null,
 *   release: (() => void) | null } | null}
 */
let swipe = null
let swipeClickPointerId = null
let swipeClickTimeout = null
// The latest position of the finger, which the next frame writes.
const swipeWrite = createFrameWrite()

function clearSwipeClick() {
  clearTimeout(swipeClickTimeout)
  swipeClickTimeout = null
  swipeClickPointerId = null
}

/** @param {PointerEvent} event */
function startSwipe(event) {
  if (event.isPrimary) clearSwipeClick()
  if (event.pointerType !== 'touch' || !event.isPrimary || !layout.value.showControls || tvLayout.value) return
  cancelSwipe()
  swipe = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    time: event.timeStamp,
    dragging: false,
    width: 0,
    sign: 1,
    offset: 0,
    side: 1,
    target: null,
    release: null,
  }
}

/** @param {PointerEvent} event */
function moveSwipe(event) {
  const pointer = swipe
  if (!pointer || pointer.id !== event.pointerId) return
  const distance = event.clientX - pointer.x
  if (!pointer.dragging) {
    const vertical = Math.abs(event.clientY - pointer.y)
    if (Math.max(Math.abs(distance), vertical) < 10) return
    // Vertical drags scroll the page.
    if (vertical * 1.2 >= Math.abs(distance)) {
      swipe = null
      return
    }
    // A finger that catches a sliding page ends its slide.
    endSlide()
    pointer.dragging = true
    pointer.release = holdPageGesture()
    Object.assign(pointer, measureViewport())
    swipeClickPointerId = event.pointerId
    // A drag that starts with the release has nothing left to capture.
    if (event.type !== 'pointerup') shelfViewport.value?.setPointerCapture(event.pointerId)
  }

  // Dragging toward the left reveals the page on the right.
  const side = distance < 0 ? 1 : -1
  const page = pageIndex.value + side * pointer.sign
  const target = page >= 0 && page < pageCount.value ? page : null
  if (companionPage.value !== target) companionPage.value = target
  // Past the first and last page, the page resists the finger.
  const offset = target === null
    ? distance / 4
    : Math.max(-pointer.width, Math.min(pointer.width, distance))
  Object.assign(pointer, { offset, side, target })
  const { width } = pointer
  swipeWrite.schedule(() => {
    const current = getPageElement(pageIndex.value)
    if (current) current.style.transform = pageTransform(offset)
    const companion = target === null ? null : getPageElement(target)
    if (companion) companion.style.transform = pageTransform(offset + side * width)
  })
}

/**
 * @param {PointerEvent} event
 * @param {boolean} [canceled]
 */
function finishSwipe(event, canceled = false) {
  const pointer = swipe
  if (!pointer || pointer.id !== event.pointerId) return
  // A busy page can merge its last moves into the release.
  if (!canceled) moveSwipe(event)
  swipeWrite.cancel()
  swipe = null
  if (!pointer.dragging) return
  // Keep suppressing the click that pointerup dispatches, then expire it even
  // when none follows.
  swipeClickTimeout = setTimeout(clearSwipeClick, 0)
  const commit = !canceled && pointer.target !== null &&
    shouldFinishPageSwipe(pointer.offset, pointer.width, event.timeStamp - pointer.time)
  slidePages({ from: pointer.offset, side: pointer.side, width: pointer.width, commit, release: pointer.release ?? undefined })
}

/** Ends a swipe without moving the pages, such as when their size changes. */
function cancelSwipe() {
  swipeWrite.cancel()
  const pointer = swipe
  swipe = null
  if (!pointer?.dragging) return
  for (const page of renderedPages.value) getPageElement(page)?.style.removeProperty('transform')
  companionPage.value = null
  pointer.release?.()
}

/** @param {MouseEvent} event */
function suppressSwipeClick(event) {
  if (swipeClickPointerId === null || event.detail === 0) return
  clearSwipeClick()
  event.preventDefault()
  event.stopPropagation()
}

onMounted(() => {
  resizeObserver = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width
    const element = shelfElement.value
    if (width <= 0 || !element || element.closest('.backgroundTab')) return
    rememberShelfWidth(props.itemMinWidth, width)
    if (shelfWidth.value !== width) shelfWidth.value = width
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
  cancelSwipe()
  endSlide()
  clearSwipeClick()
  resizeObserver?.disconnect()
  tvRowScroll.value?.dispose()
})
</script>

<script>
/** @type {Map<number, number>} */
const rememberedShelfWidths = new Map()

function getRememberedShelfWidth(itemMinWidth) {
  return rememberedShelfWidths.get(itemMinWidth) ?? 0
}

function rememberShelfWidth(itemMinWidth, width) {
  rememberedShelfWidths.set(itemMinWidth, width)
}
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

/* A horizontal touch drag swipes between the pages. */
.hasControls .shelfViewport {
  touch-action: pan-y pinch-zoom;
}

/* Pages that a swipe or a page change can move stay promoted. */
.hasControls .shelfPage {
  will-change: transform;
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
</style>
