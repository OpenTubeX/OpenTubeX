<template>
  <div class="chaptersList">
    <div
      ref="chaptersWrapper"
      v-visibility="observeVisibilityOptions"
      v-overlay-scrollbars
      class="chaptersWrapper"
      :class="{ compact }"
      :style="{ '--panel-resize-size': listSize ? `${listSize}px` : null }"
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
                {{ formatDurationAsTimestamp(chapter.startSeconds) }}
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
            :aria-label="$t('Chapters.Copy Timestamp Link', { timestamp: formatDurationAsTimestamp(chapter.startSeconds) })"
            :title="$t('Chapters.Copy Timestamp Link', { timestamp: formatDurationAsTimestamp(chapter.startSeconds) })"
            @click="copyTimestamp(index)"
          >
            <FtIcon :icon="['fas', 'share-nodes']" />
          </button>
        </div>
      </div>
    </div>
    <WatchPanelSyncButton
      v-model:block-size="syncButtonBlockSize"
      :visible="!followCurrentChapter"
      :themed="themedSyncButton"
      @sync="syncToCurrentChapter"
    />
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { FtIcon } from '@opentubex/icons'
import { vVisibility } from '../../directives/vVisibility.js'

import WatchPanelSyncButton from '../WatchPanelSyncButton/WatchPanelSyncButton.vue'
import { getCenteredChapterScrollTop } from './chapterScroll'
import { usePlaybackFollow } from '../../composables/usePlaybackFollow'
import { formatDurationAsTimestamp } from '../../helpers/durationFormat'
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
  },
  /** Gives the sync button the theme's colors outside the player. */
  themedSyncButton: {
    type: Boolean,
    default: false
  },
  /** The height the sidebar panel's resize handle gave the list, if any. */
  listSize: {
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
const {
  following: followCurrentChapter,
  syncSpace,
  syncButtonBlockSize,
  canScroll,
  stopFollowing,
  continueToEnd,
  handleWheel,
  handleTouchStart,
  handleTouchMove,
  handlePointerDown,
  handleKeydown,
} = usePlaybackFollow(chaptersWrapper)
const resizeObserver = new ResizeObserver(scheduleScrollClamp)

/** @param {boolean} hadFocus */
async function syncToCurrentChapter(hadFocus) {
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
  // Focusing a row scrolls it into view, like scrolling by hand.
  stopFollowing()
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
