<template>
  <div class="chaptersList">
    <div
      ref="chaptersWrapper"
      v-observe-visibility="observeVisibilityOptions"
      v-overlay-scrollbars
      class="chaptersWrapper"
      :class="{ compact }"
      role="list"
      @wheel.passive="handleWheel"
      @scrollend="continueToEnd"
      @pointerdown="handlePointerDown"
      @touchstart.passive="handleTouchStart"
      @touchmove.passive="handleTouchMove"
      @keydown="handleKeydown"
      @keydown.arrow-up.stop.prevent="navigateChapters('up')"
      @keydown.arrow-down.stop.prevent="navigateChapters('down')"
    >
      <div
        ref="chaptersContent"
        class="chaptersContent"
        :style="syncSpace ? { marginBlockEnd: `${syncSpace}px` } : null"
        role="presentation"
      >
        <div
          v-for="(chapter, index) in chaptersWithThumbnails"
          :key="index"
          class="chapter"
          :class="{ current: index === currentIndex }"
          role="listitem"
        >
          <button
            class="chapterSeek"
            type="button"
            :aria-current="index === currentIndex ? 'true' : null"
            @click="changeChapter(index)"
          >
            <span
              v-if="!compact"
              aria-hidden="true"
              class="chapterThumbnail"
              :style="getThumbnailStyle(chapter.displayThumbnail)"
            />
            <span class="chapterInfo">
              <span
                class="chapterTitle"
                dir="auto"
              >
                {{ chapter.title }}
              </span>
              <span class="chapterTimestamp">
                {{ chapter.timestamp }}
              </span>
            </span>
          </button>
          <button
            v-if="loopedChapterIndex !== null"
            class="chapterAction loopChapter"
            :class="{ active: index === loopedChapterIndex }"
            type="button"
            :aria-label="$t('Chapters.Loop Chapter', { chapter: chapter.title })"
            :aria-pressed="index === loopedChapterIndex ? 'true' : 'false'"
            :title="$t('Chapters.Loop Chapter', { chapter: chapter.title })"
            @click="emit('loop-chapter', index)"
          >
            <FtIcon :icon="['fas', 'retweet']" />
          </button>
          <button
            class="chapterAction copyTimestamp"
            type="button"
            :aria-label="$t('Chapters.Copy Timestamp Link', { timestamp: chapter.timestamp })"
            :title="$t('Chapters.Copy Timestamp Link', { timestamp: chapter.timestamp })"
            @click="copyTimestamp(index)"
          >
            <FtIcon :icon="['fas', 'share-nodes']" />
          </button>
        </div>
      </div>
    </div>
    <Transition name="chaptersSync">
      <button
        v-if="!followCurrentChapter"
        :ref="observeSyncButton"
        class="chaptersSync"
        type="button"
        @click="syncToCurrentChapter"
        @keydown.space.stop
      >
        <FtIcon
          class="chaptersSyncIcon"
          :icon="['fas', 'clock']"
          aria-hidden="true"
        />
        {{ $t('Chapters.Sync to Video Time') }}
      </button>
    </Transition>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { FtIcon } from '@opentubex/icons'
import { ObserveVisibility as vObserveVisibility } from 'vue-observe-visibility'

import { getCenteredChapterScrollTop } from './chapterScroll'
import { clampOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { useTabContext } from '../../tabs/TabContext'
import { isRendered } from '../../helpers/rendered'
import { isReducedMotionEnabled } from '../../helpers/reducedMotion'

const props = defineProps({
  chapters: {
    type: Array,
    required: true
  },
  currentChapterIndex: {
    type: Number,
    required: true
  },
  chapterThumbnails: {
    type: Array,
    default: () => []
  },
  fallbackThumbnail: {
    type: String,
    default: ''
  },
  /** The looped chapter, -1 for none, or null to hide the loop buttons. */
  loopedChapterIndex: {
    type: Number,
    default: null
  }
})

const emit = defineEmits(['copy-timestamp', 'loop-chapter', 'timestamp-event'])

const chaptersWrapper = useTemplateRef('chaptersWrapper')
// The scroll container, which the sidebar panel resizes.
defineExpose({ chaptersWrapper })

const chaptersContent = useTemplateRef('chaptersContent')
let scrollFrame = null
let hasAlignedCurrentChapter = false
// Scrolling the list by hand stops it from following playback until the
// sync button, a chapter click, or reopening the list brings it back.
const followCurrentChapter = ref(true)
const resizeObserver = new ResizeObserver(scheduleScrollClamp)

/** A remaining range up to this size is rounding at fractional UI scales. */
const SCROLL_RANGE_TOLERANCE = 1

function canScroll() {
  const container = chaptersWrapper.value
  // The room left below the last chapter for the sync button is not a range
  // worth syncing.
  return !!container && container.scrollHeight - container.clientHeight - syncSpace.value > SCROLL_RANGE_TOLERANCE
}

/** The sync button's inset from the list's bottom, also kept above it. */
const SYNC_BUTTON_INSET = 12
const syncButtonBlockSize = ref(0)
const syncButtonObserver = new ResizeObserver(([entry]) => {
  syncButtonBlockSize.value = entry.borderBoxSize[0].blockSize
})

let observedSyncButton = null

/** @param {HTMLElement | null} button */
function observeSyncButton(button) {
  // Function refs run on every render, not only when the button changes.
  if (button === observedSyncButton) return
  observedSyncButton = button
  syncButtonObserver.disconnect()
  if (button) syncButtonObserver.observe(button)
}

// Lets the last chapter scroll up past the sync button. The button's height
// follows the Font Size setting and wrapped translations, so measure it.
const syncSpace = computed(() => {
  if (followCurrentChapter.value) return 0
  // Its minimum height, until the first measurement.
  return (syncButtonBlockSize.value || 40) + SYNC_BUTTON_INSET * 2
})

/**
 * Whether the list can scroll further down (positive) or up (negative).
 *
 * @param {number} direction
 */
function canScrollToward(direction) {
  const container = chaptersWrapper.value
  if (!container || direction === 0) return false
  return direction < 0
    ? container.scrollTop > SCROLL_RANGE_TOLERANCE
    : container.scrollHeight - container.clientHeight - container.scrollTop > SCROLL_RANGE_TOLERANCE
}

function stopFollowing() {
  if (followCurrentChapter.value && canScroll()) followCurrentChapter.value = false
}

// The browser can apply a wheel against the list's range before the sync
// button's room that the wheel's listener adds, so a wheel that reaches the end
// stops short of the room. Such a wheel continues to the end once it settles,
// also when the button's measured height replaces its minimum, so the last
// chapter clears the button. Any other input releases the end.
let keepAtEnd = false

function continueToEnd() {
  const container = chaptersWrapper.value
  if (!keepAtEnd || !container) return
  const remaining = container.scrollHeight - container.clientHeight - container.scrollTop
  if (remaining <= SCROLL_RANGE_TOLERANCE || remaining > syncSpace.value + SCROLL_RANGE_TOLERANCE) return
  if (isReducedMotionEnabled()) {
    container.scrollTop = container.scrollHeight
  } else {
    container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' })
  }
}

watch(syncSpace, space => {
  if (space === 0) keepAtEnd = false
  else continueToEnd()
}, { flush: 'post' })

/** @param {WheelEvent} event */
function handleWheel(event) {
  keepAtEnd = false
  const container = chaptersWrapper.value
  if (!followCurrentChapter.value || !canScroll()) return
  keepAtEnd = event.deltaY > 0 &&
    event.deltaY >= container.scrollHeight - container.clientHeight - container.scrollTop - SCROLL_RANGE_TOLERANCE
  followCurrentChapter.value = false
}

// A swipe the list cannot scroll toward chains to the page, so it must not add
// the sync button's room to the list's range and keep the swipe in the list.
// Like the browser, which picks the scroller a swipe moves from its first
// movement, only that movement decides; the list has barely moved by then.
// Wheels skip this check: they can scroll before their passive listeners run,
// and the list contains them anyway unless the primary pointer is coarse.
let touchStartY = null

/** @param {TouchEvent} event */
function handleTouchStart(event) {
  keepAtEnd = false
  touchStartY = event.touches.length === 1 ? event.touches[0].clientY : null
}

/** @param {TouchEvent} event */
function handleTouchMove(event) {
  if (touchStartY === null || event.touches.length !== 1) return
  // A finger moving up scrolls the list down.
  const direction = touchStartY - event.touches[0].clientY
  if (direction === 0) return
  touchStartY = null
  if (followCurrentChapter.value && canScrollToward(direction)) followCurrentChapter.value = false
}

/** @param {MouseEvent} event */
async function syncToCurrentChapter(event) {
  const hadFocus = event.currentTarget === document.activeElement
  followCurrentChapter.value = true
  // Measure without the sync button's room below the last chapter.
  await nextTick()
  scrollToCurrentChapter()
  // The button goes away, so keep focus in the list rather than losing it to
  // the page. The smooth scroll above brings the chapter into view.
  if (hadFocus) {
    chaptersContent.value?.children[currentIndex.value]
      ?.querySelector('.chapterSeek')
      ?.focus({ preventScroll: true })
  }
}

/** @param {PointerEvent} event */
function handlePointerDown(event) {
  keepAtEnd = false
  if (event.button === 1 || event.target.closest('.os-scrollbar')) {
    stopFollowing()
  }
}

/** @param {KeyboardEvent} event */
function handleKeydown(event) {
  keepAtEnd = false
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) {
    stopFollowing()
  }
}

function scheduleScrollClamp() {
  if (scrollFrame !== null) return
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = null
    // A hidden list has no scroll range to judge. A background tab keeps its
    // layout without rendering it, and measuring it would lay out the hidden
    // tab, so the list catches up once the tab shows again.
    if (chaptersWrapper.value && isRendered(chaptersWrapper.value) && chaptersWrapper.value.clientHeight > 0 && chaptersContent.value) {
      clampOverlayScrollTop(chaptersWrapper.value, chaptersContent.value)
      // Nothing is left to scroll away from, so there is nothing to sync back to.
      if (!canScroll()) followCurrentChapter.value = true
      if (followCurrentChapter.value) scrollToCurrentChapter(0)
    }
  })
}

const { isTabPresented } = useTabContext()
watch(() => isTabPresented?.value, presented => {
  if (presented) scheduleScrollClamp()
})

onMounted(() => {
  resizeObserver.observe(chaptersWrapper.value)
  resizeObserver.observe(chaptersContent.value)
})
onBeforeUnmount(() => {
  resizeObserver.disconnect()
  syncButtonObserver.disconnect()
  if (scrollFrame !== null) cancelAnimationFrame(scrollFrame)
})
const currentIndex = ref(props.currentChapterIndex)

watch(() => props.currentChapterIndex, (value) => {
  if (currentIndex.value !== value) {
    currentIndex.value = value
    scrollToCurrentChapter()
  }
})

const chaptersWithThumbnails = computed(() => {
  return props.chapters.map((chapter, index) => {
    let displayThumbnail = chapter.thumbnail?.url ? chapter.thumbnail : props.chapterThumbnails[index]

    if (!displayThumbnail && props.fallbackThumbnail) {
      displayThumbnail = {
        url: props.fallbackThumbnail,
        width: 16,
        height: 9
      }
    }

    return { ...chapter, displayThumbnail }
  })
})

watch(chaptersWithThumbnails, scheduleScrollClamp, { flush: 'post' })

/** @type {import('vue').ComputedRef<boolean>} */
const compact = computed(() => {
  return !chaptersWithThumbnails.value.some(chapter => chapter.displayThumbnail)
})

/**
 * @param {{ url: string, width?: number, height?: number, imageWidth?: number, imageHeight?: number, positionX?: number, positionY?: number, sprite?: boolean } | null} thumbnail
 * @returns {Record<string, string>}
 */
function getThumbnailStyle(thumbnail) {
  if (!thumbnail) {
    return {}
  }

  const width = thumbnail.width || 16
  const height = thumbnail.height || 9
  const style = {
    aspectRatio: `${width} / ${height}`,
    backgroundImage: `url(${JSON.stringify(thumbnail.url)})`
  }

  if (thumbnail.sprite && thumbnail.imageWidth && thumbnail.imageHeight) {
    const horizontalRange = thumbnail.imageWidth - width
    const verticalRange = thumbnail.imageHeight - height
    const horizontalPosition = horizontalRange > 0 ? (thumbnail.positionX ?? 0) / horizontalRange * 100 : 0
    const verticalPosition = verticalRange > 0 ? (thumbnail.positionY ?? 0) / verticalRange * 100 : 0

    style.backgroundPosition = `${horizontalPosition}% ${verticalPosition}%`
    style.backgroundSize = `${thumbnail.imageWidth / width * 100}% ${thumbnail.imageHeight / height * 100}%`
  }

  return style
}

const observeVisibilityOptions = {
  callback: (isVisible, _entry) => {
    if (isVisible) {
      // Wait for the panel/dock layout to settle; centering with a zero-height
      // container would scroll by half a row and clip the first chapter.
      // A list the user scrolled keeps its position, for example after the
      // page scrolled it out of view; reopening the list mounts it anew.
      requestAnimationFrame(() => scrollToCurrentChapter())
    }
  },
  intersection: {
    rootMargin: '0% 0% 0% 0%',
  },
  once: false,
}

/**
 * @param {number} index
 */
function changeChapter(index) {
  followCurrentChapter.value = true
  currentIndex.value = index
  emit('timestamp-event', props.chapters[index].startSeconds)
}

/**
 * @param {number} index
 */
function copyTimestamp(index) {
  emit('copy-timestamp', props.chapters[index].startSeconds)
}

/**
 * @param {'up' | 'down'} direction
 */
function navigateChapters(direction) {
  const chapterRows = Array.from(chaptersContent.value.children)
  const focusedRow = document.activeElement?.closest('.chapter')
  const focusedIndex = chapterRows.indexOf(focusedRow)
  const offset = direction === 'up' ? -1 : 1
  let newIndex

  if (focusedIndex === -1) {
    newIndex = direction === 'up' ? chapterRows.length - 1 : 0
  } else {
    newIndex = (focusedIndex + offset + chapterRows.length) % chapterRows.length
  }

  chapterRows[newIndex].querySelector('.chapterSeek')?.focus()
}

/**
 * @param {number} [remainingAttempts]
 */
function scrollToCurrentChapter(remainingAttempts = 5) {
  const container = chaptersWrapper.value
  const currentItem = chaptersContent.value?.children[currentIndex.value]

  // Deferred and retried calls run a frame later; a manual scroll in between
  // wins. A background tab catches up once it shows again.
  if (!followCurrentChapter.value || !container || !currentItem || !isRendered(container)) {
    return
  }

  clampOverlayScrollTop(container, chaptersContent.value)
  const containerRect = container.getBoundingClientRect()
  const currentItemRect = currentItem.getBoundingClientRect()

  if (containerRect.height < currentItemRect.height && remainingAttempts > 0) {
    requestAnimationFrame(() => scrollToCurrentChapter(remainingAttempts - 1))
    return
  }

  const maxScrollTop = container.scrollHeight - container.clientHeight
  let top = getCenteredChapterScrollTop(
    container.scrollTop + (currentItemRect.top - containerRect.top),
    currentItemRect.height,
    containerRect.height,
    maxScrollTop
  )

  if (top == null) {
    if (remainingAttempts > 0) {
      requestAnimationFrame(() => scrollToCurrentChapter(remainingAttempts - 1))
    }
    return
  }

  // At fractional UI scales the real end can lie past the rounded maximum.
  // Stopping short of it lets the next touch swipe latch onto the list
  // instead of chaining to the page, so let the browser clamp to its end.
  if (top >= maxScrollTop) top = container.scrollHeight
  // Opening mid-video jumps straight to the active chapter so rows do not
  // animate while the panel itself enters; later chapter changes scroll smoothly.
  if (!hasAlignedCurrentChapter || isReducedMotionEnabled()) {
    hasAlignedCurrentChapter = true
    container.scrollTop = top
  } else {
    // Writing scrollTop here would stop a composited smooth scroll that's still
    // running, and with it the new one.
    container.scrollTo({ top, behavior: 'smooth' })
  }
}

</script>

<style scoped src="./WatchVideoChapters.css" />
