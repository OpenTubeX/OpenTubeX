<template>
  <TransitionGroup
    ref="gridElement"
    tag="div"
    name="feed"
    :appear="appear"
    :css="usesPerItemTransitions()"
    :duration="getTransitionDurations()"
    :move-class="getMoveClass()"
    :data-skip-move="getMoveClass() === 'feed-move-suppressed' ? '' : null"
    :data-feed-enter-together="appear && !reducedMotion ? '' : null"
    :style="{ '--feed-transition-duration': feedTransitionDuration }"
    :class="{
      autoGrid: true,
      grid: grid,
      list: !grid,
      thumbnailSizeReady: grid && thumbnailSizeReady,
      fullWidth: grid && !youtubeStyleShorts && fullWidth,
      youtubeStyleShorts
    }"
    @before-leave="handleBeforeLeave"
    @keydown="moveTileFocus"
  >
    <slot />
  </TransitionGroup>
</template>

<script setup>
import { computed, inject, nextTick, onActivated, onBeforeUnmount, onBeforeUpdate, onDeactivated, onMounted, onUpdated, provide, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useRoute } from 'vue-router'

import store from '../../store/index'

import { getThumbnailGridSizes, getThumbnailGridStyles, getThumbnailListSizes, PHONE_THUMBNAIL_VIEWPORT_WIDTH, TV_GRID_ITEM_SIZE } from '../../constants/thumbnailSize'
import { getUiDensityScale } from '../../constants/uiDensity'
import { thumbnailSizesKey } from '../../helpers/videoThumbnail.js'
import { tabPresentedKey } from '../../tabs/TabContext'
import { GRID_COLUMNS_SETTINGS, getGridColumns, setThumbnailGridVisible, thumbnailSizeSettingKey } from '../../composables/useThumbnailSizeSlider'
import { useViewType } from '../../composables/useListType'
import { applyAnimationSpeed, getAnimationSpeedMultiplier } from '../../helpers/animationSpeed'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { getViewportWidth } from '../../helpers/viewport'
import { measureLeavingItemLayouts } from './leavingItemLayout'
import { findAdjacentTileIndex, focusTile, getPageTiles, getTileDirection, isTileFocusable, tileKeyboardShortcutsKey } from '../../helpers/tileNavigation'
import { isRendered } from '../../helpers/rendered'
import { getRememberedGridWidth, rememberGridWidth } from '../../helpers/windowedList.js'

const props = defineProps({
  appear: {
    type: Boolean,
    default: false
  },
  grid: {
    type: Boolean,
    required: true
  },
  itemCount: {
    type: Number,
    default: 0
  },
  itemKeys: {
    type: Array,
    default: null
  },
  youtubeStyleShorts: {
    type: Boolean,
    default: false
  },
  // Set while a drag positions the items itself and commits their new order.
  disableMoveTransition: {
    type: Boolean,
    default: false
  }
})

// Above this many items the move transition costs more than it conveys. Vue's
// FLIP measures and then writes a transform per child in one loop, so every
// item forces its own layout pass; on a feed of hundreds of cards that stalls
// the very interaction (pagination, filtering) it is meant to smooth over.
const MOVE_TRANSITION_MAX_ITEMS = 50

const gridElement = useTemplateRef('gridElement')
provide(tileKeyboardShortcutsKey, true)
const thumbnailSizeSetting = inject(thumbnailSizeSettingKey, 'thumbnailSize')
const viewType = useViewType(thumbnailSizeSetting)
const isTabPresented = inject(tabPresentedKey, null)
const getCardSizes = styles => getThumbnailGridSizes(Number.parseFloat(styles['--thumbnail-grid-size']))
const animationSpeedMultiplier = computed(() => getAnimationSpeedMultiplier(store.getters.getAnimationSpeed))
const feedTransitionDuration = computed(() => `${300 / animationSpeedMultiplier.value}ms`)

// The thumbnail size custom properties are written straight to the element
// instead of through a reactive `:style` binding, and the measured width is
// kept out of the reactive graph: TransitionGroup's render function calls
// getBoundingClientRect() on every child, so any re-render of this component
// costs a layout pass over the whole feed. Dragging the thumbnail size slider
// emits an event per step, which turned that into hundreds of forced layouts.
// Back restores the page's scroll offset before the grid is measured. In the
// default columns, a page that fits more or fewer cards per row would place it
// on other cards, or past the end of a page that was shorter, so the grid
// starts at the width it last had on the same page.
const route = useRoute()
const getGridWidthKey = () => `${thumbnailSizeSetting}:${route.path}`
let gridWidth = getRememberedGridWidth(getGridWidthKey())
let measured = false
// A page that stays mounted for another path, such as another channel, keeps
// its grid and the width it has.
watch(() => route.path, () => {
  if (measured) rememberGridWidth(getGridWidthKey(), gridWidth)
})
let active = true
let hidden = false
// A hidden grid has nothing to measure, so it applies the change once shown.
let phoneWidthChangedWhileHidden = false

/**
 * A grid in a background tab keeps its layout without rendering it, and
 * reports no resize while its tab hides or shows.
 * @param {Element} element
 */
function isGridRendered(element) {
  return !hidden && isTabPresented?.value !== false && isRendered(element)
}

function updateGridSliderLimit(knownRendered = false) {
  const element = gridElement.value?.$el
  if (!element) return
  const visible = active && props.grid && gridWidth > 0 && !hidden && isTabPresented?.value !== false &&
    (knownRendered || isRendered(element))
  setThumbnailGridVisible(element, visible, thumbnailSizeSetting)
}

watch(() => props.grid, updateGridSliderLimit)
// Mirrors whether the grid's page is presented without making renders depend
// on it: a render for that alone would measure every card.
let pagePresented = isTabPresented?.value !== false
watch(() => isTabPresented?.value, presented => { pagePresented = presented !== false }, { flush: 'sync' })
watch(() => isTabPresented?.value, () => {
  updateGridSliderLimit()
  if (phoneWidthChangedWhileHidden) handlePhoneWidthChange()
}, { flush: 'post' })
onActivated(() => {
  active = true
  updateGridSliderLimit()
})
onDeactivated(() => {
  keepBottomGeneration++
  active = false
  updateGridSliderLimit()
})

// Only whether the width is known needs to reach the template, and that flips
// at most once, right after mount.
const thumbnailSizeReady = ref(gridWidth > 0)

// While the container itself is being sized or resized (initial layout or
// window resize), the FLIP move transition must not run — it should only
// animate actual list changes. 'feed-move-suppressed' has no transition, so
// the TransitionGroup skips the move handling entirely. Only renders during
// the resize read this. Rendering again just to lift it would have
// TransitionGroup measure every card, which ran 100 ms after each grid
// mounted, such as while its page was still opening.
let suppressMoveTransition = false
let suppressResetTimeout = null

const systemReducedMotion = usePhoneLayout('(prefers-reduced-motion: reduce)')
const reducedMotion = computed(() => store.getters.getReducedMotion === 'on' ||
  (store.getters.getReducedMotion === 'system' && systemReducedMotion.value))

// Only the New feed fades departing cards; other lists remove them immediately.
// Cards only leave in later renders, so this is known by then. Reading the
// template ref while rendering instead rendered every grid a second time once
// it mounted, and TransitionGroup measures each card for that render.
let inNewFeed = false

// Vue otherwise infers timing with getComputedStyle for every entering card,
// interleaving style reads with class writes across the whole incoming batch.
function getTransitionDurations() {
  return {
    enter: reducedMotion.value ? 0 : 300 / animationSpeedMultiplier.value,
    leave: reducedMotion.value || !inNewFeed ? 0 : 200 / animationSpeedMultiplier.value
  }
}

let hasMounted = false

// Skip per-item CSS transition classes and timers when the whole grid fades in
// together (initial appear or filling an empty grid) or motion is reduced.
// Otherwise TransitionGroup mutates classes and schedules a timer on every card
// even though CSS suppresses them under data-feed-enter-together.
function usesPerItemTransitions() {
  return !reducedMotion.value && !fillingEmptyGrid && (hasMounted || !props.appear)
}

// 'feed-move-suppressed' has no transition, and data-skip-move tells the
// patched TransitionGroup not to measure every child before each update.
function getMoveClass() {
  // Measuring the cards of a background tab would lay out the hidden tab.
  const suppressed = suppressMoveTransition ||
    props.disableMoveTransition ||
    reducedMotion.value ||
    props.itemCount > MOVE_TRANSITION_MAX_ITEMS ||
    !pagePresented ||
    hidden ||
    (isTabPresented == null && gridElement.value?.$el != null && !isRendered(gridElement.value.$el))

  return suppressed ? 'feed-move-suppressed' : undefined
}

const fullWidth = computed(() => viewType.value === 'fullWidth')

function getGridStyles() {
  return getThumbnailGridStyles(
    store.state.settings[thumbnailSizeSetting],
    gridWidth,
    getViewportWidth(),
    gridWidth,
    getGridColumns(thumbnailSizeSetting, viewType.value),
    getUiDensityScale(store.state.settings.uiDensity),
    store.state.settings.tvLayout ? TV_GRID_ITEM_SIZE : undefined
  )
}

// Only the thumbnails read this, so a new card width does not re-render the
// grid. Until the grid is measured, cards have the width the grid last had on
// the page, or else their default width.
const gridThumbnailSizes = shallowRef(getCardSizes(getGridStyles()))
provide(thumbnailSizesKey, computed(() => props.grid ? gridThumbnailSizes.value : getThumbnailListSizes(store.state.settings[thumbnailSizeSetting])))

function applyThumbnailSizeStyles() {
  const element = gridElement.value?.$el

  if (!element) {
    return
  }

  const styles = getGridStyles()
  for (const [property, value] of Object.entries(styles)) {
    element.style.setProperty(property, value)
  }
  gridThumbnailSizes.value = getCardSizes(styles)
}

watch(() => [
  store.state.settings[thumbnailSizeSetting],
  viewType.value,
  store.state.settings[GRID_COLUMNS_SETTINGS[thumbnailSizeSetting]],
  store.state.settings.uiDensity,
  store.state.settings.tvLayout
], applyThumbnailSizeStyles)

// Items that fill an empty grid all fade in at once, so the grid fades in
// for them: one animated element instead of one per card. Chromium restyles
// every animated element on each frame the page renders around them, which
// on a feed of hundreds of cards slows the page that is opening.
const ENTER_TOGETHER_ATTRIBUTE = 'data-feed-enter-together'
let fillingEmptyGrid = false
/** @type {Animation | null} */
let enterTogetherAnimation = null

/** @param {Element} grid */
function enterTogether(grid) {
  if (grid.childElementCount === 0 || reducedMotion.value) {
    grid.removeAttribute(ENTER_TOGETHER_ATTRIBUTE)
    return
  }
  enterTogetherAnimation?.cancel()
  const animation = applyAnimationSpeed(grid.animate(
    { opacity: [0, 1], translate: ['0 10px', '0 0'] },
    { duration: 300, easing: 'ease' }
  ))
  enterTogetherAnimation = animation
  animation.finished.then(() => {
    if (enterTogetherAnimation !== animation) return
    enterTogetherAnimation = null
    grid.removeAttribute(ENTER_TOGETHER_ATTRIBUTE)
  }, () => {})
}

onUpdated(() => {
  const grid = gridElement.value?.$el
  if (fillingEmptyGrid && grid instanceof Element) enterTogether(grid)
  fillingEmptyGrid = false
})

const IN_FLOW_LEAVE_ATTRIBUTE = 'data-feed-leave-in-flow'
let leavingItemLayouts = null
let pendingLeavingItems = []
/** Leaving cards that keep their place, which a later card that enters needs back */
let inFlowLeavingItems = []
onBeforeUpdate(() => {
  leavingItemLayouts = null
  pendingLeavingItems = []
  const grid = gridElement.value?.$el
  fillingEmptyGrid = grid instanceof Element && grid.childElementCount === 0 && !reducedMotion.value
  if (fillingEmptyGrid) grid.setAttribute(ENTER_TOGETHER_ATTRIBUTE, '')
  // Measuring a background tab's cards would lay out the hidden tab.
  if (!props.itemKeys || !(grid instanceof Element) || grid.closest('.newFeed') === null || !isRendered(grid)) return
  const retainedKeys = new Set(props.itemKeys)
  const leaving = Array.from(grid.children).filter(element => (
    !retainedKeys.has(element.getAttribute('data-feed-item-key')) &&
    !element.classList.contains('feed-leave-active')
  ))
  // With no cards left to take their places, the last cards stay in flow, so
  // the content around the grid waits for them instead of moving under them.
  // Cards that left earlier stay out of flow, or they would push these down.
  if (props.itemKeys.length > 0) {
    // Out of flow, their measured position already includes the offset.
    for (const element of inFlowLeavingItems) {
      element.removeAttribute(IN_FLOW_LEAVE_ATTRIBUTE)
      element.style.transform = ''
    }
    inFlowLeavingItems = []
  } else {
    // The leave transition stops a card's move, which would snap it to its
    // end. It fades where it is instead. Read every offset before writing.
    const offsets = leaving.map(element => getComputedStyle(element).transform)
    leaving.forEach((element, index) => {
      if (offsets[index] !== 'none') element.style.transform = offsets[index]
      element.setAttribute(IN_FLOW_LEAVE_ATTRIBUTE, '')
    })
    inFlowLeavingItems = [...inFlowLeavingItems.filter(element => element.isConnected), ...leaving]
  }
  if (leaving.length === 0) return
  leavingItemLayouts = measureLeavingItemLayouts(grid, leaving)
  pendingLeavingItems = leaving
  nextTick(() => { leavingItemLayouts = null })
})

function applyLeavingItemLayout(element) {
  const layout = leavingItemLayouts.get(element)
  if (!layout) return
  for (const [dimension, value] of Object.entries(layout)) {
    element.style.setProperty(`--feed-leave-${dimension}`, `${value}px`)
  }
}

function captureLeavingItemLayout(element) {
  // Only the New feed takes leaving items out of flow and consumes these
  // geometry variables. Measuring every removed card in other feeds forces
  // repeated layouts during a large subscription refresh.
  if (!(element instanceof Element) || element.closest('.newFeed') === null || !isRendered(element)) {
    return
  }

  if (leavingItemLayouts === null) {
    leavingItemLayouts = measureLeavingItemLayouts(gridElement.value.$el)
    nextTick(() => { leavingItemLayouts = null })
  }
  // TransitionGroup has now captured the retained cards' original positions.
  // Vue forces a reflow in each leave hook. Position the entire departing
  // batch first so those reflows see no intervening layout-changing writes.
  for (const leaving of pendingLeavingItems) {
    applyLeavingItemLayout(leaving)
    leaving.classList.add('feed-leave-active')
  }
  pendingLeavingItems = []
  applyLeavingItemLayout(element)
}

/**
 * Moves focus between tiles with the arrow keys once a tile has focus.
 * @param {KeyboardEvent} event
 */
function moveTileFocus(event) {
  // The TV layout moves by what lies in the direction, so left reaches its rail instead of the previous row.
  if (store.getters.getTvLayout) return
  const grid = gridElement.value?.$el
  if (!(grid instanceof Element) || !(event.target instanceof Element)) return
  const direction = getTileDirection(event, getComputedStyle(grid).direction === 'rtl')
  if (direction === null) return

  const tiles = getPageTiles(grid).filter(isTileFocusable)
  const index = tiles.findIndex(tile => tile.contains(event.target))
  if (index === -1) return

  // Left and right follow the tile order, so only up and down need geometry.
  const horizontal = direction === 'previous' || direction === 'next'
  const rects = tiles.map(tile => horizontal ? null : tile.getBoundingClientRect())
  const adjacentIndex = findAdjacentTileIndex(rects, index, direction)
  // Without a tile in that direction, the key keeps scrolling the page.
  if (adjacentIndex === -1) return
  event.preventDefault()
  focusTile(tiles[adjacentIndex])
  store.dispatch('showOutlines')
}

/**
 * Hands focus to the next tile, or else the previous one, when the focused
 * tile leaves, such as after it was marked as seen in the New feed.
 * @param {Element} element
 */
function keepFocusOnTiles(element) {
  const grid = gridElement.value?.$el
  if (!(grid instanceof Element) || !element.contains(document.activeElement)) return
  const tiles = getPageTiles(grid)
  const index = tiles.indexOf(element)
  const candidates = [...tiles.slice(index + 1), ...tiles.slice(0, index).reverse()]
  // Wait until every tile that leaves in this update has been marked.
  nextTick(() => {
    const activeElement = document.activeElement
    if (activeElement !== null && activeElement !== document.body && !element.contains(activeElement)) return
    const tile = candidates.find(isTileFocusable)
    if (tile) focusTile(tile)
  })
}

/** @param {Element} element */
function handleBeforeLeave(element) {
  captureLeavingItemLayout(element)
  keepFocusOnTiles(element)
}

let resizeObserver = null
let phoneWidthQuery = null
let pageAtBottom = false

// A newer measurement, deactivation or unmount cancels pending settle frames.
let keepBottomGeneration = 0

function keepPageAtBottom(frames, generation) {
  if (generation !== keepBottomGeneration) return
  window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
  const target = window.scrollY
  if (frames > 0) {
    requestAnimationFrame(() => {
      if (generation !== keepBottomGeneration) return
      // Growing rows leave the position in place and shrinking ones keep it at
      // the end. A position above both means the page was scrolled away.
      const root = document.documentElement
      const atBottom = root.scrollHeight - root.clientHeight - window.scrollY <= 2
      if (window.scrollY < target - 2 && !atBottom) return
      keepPageAtBottom(frames - 1, generation)
    })
  }
}

function updatePageAtBottom() {
  // Only a scrolled page can be at its end.
  const scrollY = window.scrollY
  if (scrollY <= 0) {
    pageAtBottom = false
    return
  }
  const root = document.documentElement
  pageAtBottom = root.scrollHeight - root.clientHeight - scrollY <= 2
}

let scrollBottomCheckTimer = null
let scrollBottomCheckFrame = null

function checkPageAtBottom() {
  if (!hidden && isTabPresented?.value !== false) updatePageAtBottom()
}

function handleWindowScroll() {
  // A grid in a hidden tab, a page kept behind Watch or a page swipe neighbor
  // doesn't own the window's scroll position. Reading whether the page is at
  // its end lays out a page that changed since the last layout, such as one
  // mounting windowed rows, so check once scrolling settles.
  if (hidden || isTabPresented?.value === false) return
  if (scrollBottomCheckTimer !== null) clearTimeout(scrollBottomCheckTimer)
  scrollBottomCheckTimer = setTimeout(() => {
    scrollBottomCheckTimer = null
    checkPageAtBottom()
  }, 150)
  // A page leaving its end must not be kept there by a resize meanwhile.
  if (pageAtBottom && scrollBottomCheckFrame === null) {
    scrollBottomCheckFrame = requestAnimationFrame(() => {
      scrollBottomCheckFrame = null
      checkPageAtBottom()
    })
  }
}

/**
 * @param {number} contentWidth
 * @param {boolean} [viewportCrossedPhoneWidth]
 */
function updateGridWidth(contentWidth, viewportCrossedPhoneWidth = false) {
  const element = gridElement.value?.$el
  if (!element) return
  // A grid without a width, such as in a hidden page, has not been measured.
  const firstMeasurement = !measured
  if (contentWidth > 0) {
    measured = true
    rememberGridWidth(getGridWidthKey(), contentWidth)
  }

  if (contentWidth !== gridWidth) {
    // Scroll anchoring keeps the top visible card in place, which leaves a
    // page that was scrolled to its end above the new end. This includes the
    // first measurement, when a grid replaces a list at the end of the page.
    // Resize observations run after layout and any restored scroll position.
    if (firstMeasurement) updatePageAtBottom()
    const keepBottom = pageAtBottom && contentWidth > 0 && !element.closest('[inert], [aria-hidden="true"]')
    suppressMoveTransition = true
    clearTimeout(suppressResetTimeout)
    suppressResetTimeout = setTimeout(() => {
      suppressMoveTransition = false
    }, 100)

    gridWidth = contentWidth
    updateGridSliderLimit(contentWidth > 0 && (isTabPresented != null || element.closest('.backgroundTab') === null))
    applyThumbnailSizeStyles()
    thumbnailSizeReady.value = gridWidth > 0
    // thumbnailSizeReady resizes the cards once Vue renders it, and windowed
    // rows settle their measured size over the following frames.
    if (keepBottom) {
      const generation = ++keepBottomGeneration
      nextTick(() => keepPageAtBottom(2, generation))
    }
    // The cards resize with the new width, and the observation for that
    // updates whether the page is at its end.
    return
  }
  // A grid that started at its remembered width shows the slider limit now.
  if (firstMeasurement) {
    updateGridSliderLimit(contentWidth > 0 && (isTabPresented != null || element.closest('.backgroundTab') === null))
  }
  if (viewportCrossedPhoneWidth) {
    // Applies the phone column minimum to a constrained grid.
    applyThumbnailSizeStyles()
  }
  if (firstMeasurement) updatePageAtBottom()
  else schedulePageAtBottomCheck()
}

// A grid whose width stays the same still changes its phone column minimum.
// The stored width belongs to the previous layout, so measure the new one.
function handlePhoneWidthChange() {
  const element = gridElement.value?.$el
  if (!element || gridWidth === 0) return
  if (!isGridRendered(element)) {
    phoneWidthChangedWhileHidden = true
    return
  }
  phoneWidthChangedWhileHidden = false
  const style = getComputedStyle(element)
  const horizontalInsets = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth']
    .reduce((total, property) => total + (Number.parseFloat(style[property]) || 0), 0)
  updateGridWidth(element.getBoundingClientRect().width - horizontalInsets, true)
}

onMounted(() => {
  hasMounted = true
  inNewFeed = gridElement.value.$el.closest('.newFeed') !== null
  phoneWidthQuery = window.matchMedia(`(width <= ${PHONE_THUMBNAIL_VIEWPORT_WIDTH}px)`)
  phoneWidthQuery.addEventListener('change', handlePhoneWidthChange)
  if (gridWidth > 0) applyThumbnailSizeStyles()

  resizeObserver = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width
    // A grid in a hidden tab has no width. Keep the cards sized for the last
    // one: resizing them for it rendered every card again when a link opened
    // in a new tab, and once more when switching back.
    const nowHidden = width === 0 && gridWidth > 0
    if (nowHidden !== hidden) {
      hidden = nowHidden
      updateGridSliderLimit()
    }
    if (hidden) return
    updateGridWidth(width, phoneWidthChangedWhileHidden)
    phoneWidthChangedWhileHidden = false
  })
  resizeObserver.observe(gridElement.value.$el)
  window.addEventListener('scroll', handleWindowScroll, { passive: true })
  if (props.appear) enterTogether(gridElement.value.$el)
})

onBeforeUnmount(() => {
  // A New feed category unmounts its whole grid once its last tile leaves.
  const focusedTile = Array.from(gridElement.value?.$el?.children ?? [])
    .find(tile => tile.contains(document.activeElement))
  if (focusedTile) keepFocusOnTiles(focusedTile)
  keepBottomGeneration++
  active = false
  updateGridSliderLimit()
  resizeObserver?.disconnect()
  phoneWidthQuery?.removeEventListener('change', handlePhoneWidthChange)
  window.removeEventListener('scroll', handleWindowScroll)
  if (scrollBottomCheckTimer !== null) {
    clearTimeout(scrollBottomCheckTimer)
    scrollBottomCheckTimer = null
  }
  if (scrollBottomCheckFrame !== null) {
    cancelAnimationFrame(scrollBottomCheckFrame)
    scrollBottomCheckFrame = null
  }
  clearTimeout(suppressResetTimeout)
})
</script>

<style scoped src="./FtAutoGrid.css" />
