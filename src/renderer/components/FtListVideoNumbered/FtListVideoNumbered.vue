<template>
  <div
    ref="row"
    :style="!visible && shellHeight ? { blockSize: `${shellHeight}px` } : undefined"
    :class="{
      placeholder: !visible,
      draggable: canBecomeDraggable,
    }"
    :data-playlist-drag-item="canBecomeDraggable ? '' : null"
    :data-video-id="data.videoId"
    :data-playlist-item-id="playlistItemId"
    @keydown="canBecomeDraggable && moveRowWithKeyboard(emit, $event, videoData)"
    @focusin="revealWindowedNeighbors(row)"
  >
    <template
      v-if="visible"
    >
      <p
        class="videoIndexArea"
        :role="canBecomeDraggable ? 'button' : null"
        :tabindex="canBecomeDraggable ? 0 : null"
        :aria-label="canBecomeDraggable ? t('User Playlists.Reorder Hint') : null"
        :title="canBecomeDraggable ? t('User Playlists.Reorder Hint') : null"
        :aria-keyshortcuts="canBecomeDraggable ? 'ArrowUp ArrowDown Home End' : null"
      >
        <FtIcon
          v-if="isCurrentVideo"
          class="videoIndexIcon"
          :icon="['fas', 'play']"
        />

        <FtIcon
          v-else-if="canBecomeDraggable"
          class="grabBar"
          :icon="['fas', 'bars']"
        />
        <FtIcon
          v-if="downloadAvailable"
          class="downloadAvailableIcon"
          :icon="['fas', 'download']"
          :title="t('Downloads.Available Offline')"
        />
      </p>
      <!-- Media from other sites plays on its media page, like in the history -->
      <FtListFeedItem
        v-if="externalMediaItem"
        ref="listVideo"
        :data="externalMediaItem"
        layout="list"
        :thumbnail-index="videoIndex"
        :appearance="appearance"
        :avatar="data.authorThumbnail ?? null"
        :seen-actions="false"
        :playlist-id="playlistId"
        :playlist-type="playlistType"
        :playlist-item-id="playlistItemId"
        :always-show-add-to-playlist-button="alwaysShowAddToPlaylistButton"
        :quick-bookmark-button-enabled="quickBookmarkButtonEnabled"
        :playlist-row-menu="playlistRowMenu"
        :row-menu-items="playlistItemContextMenuItems"
        :can-move-video-up="canMoveVideoUp"
        :can-move-video-down="canMoveVideoDown"
        :can-remove-from-playlist="canRemoveFromPlaylist"
        @pause-player="pausePlayer"
        @move-video-up="moveVideoUp"
        @move-video-down="moveVideoDown"
        @move-video-to-the-top="moveVideoToTheTop"
        @move-video-to-the-bottom="moveVideoToTheBottom"
        @remove-from-playlist="removeFromPlaylist"
      />
      <FtListVideo
        v-else
        ref="listVideo"
        :data="data"
        :playlist-id="playlistId"
        :playlist-type="playlistType"
        :playlist-sort-order="playlistSortOrder"
        :playlist-index="playlistIndex"
        :thumbnail-index="videoIndex"
        :playlist-reverse="playlistReverse"
        :playlist-shuffle="playlistShuffle"
        :playlist-loop="playlistLoop"
        :playlist-item-id="playlistItemId"
        :download-id="downloadId"
        force-list-type="list"
        :appearance="appearance"
        :always-show-add-to-playlist-button="alwaysShowAddToPlaylistButton"
        :quick-bookmark-button-enabled="quickBookmarkButtonEnabled"
        :playlist-row-menu="playlistRowMenu"
        :row-menu-items="playlistItemContextMenuItems"
        :can-move-video-up="canMoveVideoUp"
        :can-move-video-down="canMoveVideoDown"
        :can-remove-from-playlist="canRemoveFromPlaylist"
        @pause-player="pausePlayer"
        @move-video-up="moveVideoUp"
        @move-video-down="moveVideoDown"
        @move-video-to-the-top="moveVideoToTheTop"
        @move-video-to-the-bottom="moveVideoToTheBottom"
        @remove-from-playlist="removeFromPlaylist"
      />
      <FtIconButton
        v-if="showPlaylistItemMenu"
        ref="playlistItemMenuButton"
        class="playlistItemMenu"
        :title="t('Video.More Options')"
        theme="base-no-default"
        :size="18"
        :padding="touchLayout ? 15 : 6"
        :aria-expanded="false"
        @click="openPlaylistItemMenu"
      />
    </template>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, inject, nextTick, onBeforeUnmount, provide, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { moveRowWithKeyboard } from '../../composables/usePlaylistDrag'
import { useBrowsingSuspension } from '../../composables/useBrowsingSuspension'
import { hasOpenPopup, observeNestedWindowedListItem, observeWindowedListItem } from '../../helpers/windowedList'
import { isNextToFocus, onWindowedNeighborFocus, revealWindowedNeighbors } from '../../helpers/windowedNeighbors'
import store from '../../store/index'
import { restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { openButtonMenu } from '../../helpers/buttonMenu'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { thumbnailSizeSettingKey } from '../../composables/useThumbnailSizeSlider'
import { getThumbnailListSizes } from '../../constants/thumbnailSize'
import { thumbnailSizesKey } from '../../helpers/videoThumbnail.js'

import FtListVideo from '../FtListVideo/FtListVideo.vue'
import FtListFeedItem from '../FtListFeedItem/FtListFeedItem.vue'
import { externalMediaHistoryItem, isExternalMediaHistoryId } from '../../helpers/externalMediaHistory'
import FtIconButton from '../FtIconButton/FtIconButton.vue'

const props = defineProps({
  data: {
    type: Object,
    required: true
  },
  playlistId: {
    type: String,
    default: null
  },
  playlistType: {
    type: String,
    default: null
  },
  playlistSortOrder: {
    type: String,
    default: ''
  },
  playlistIndex: {
    type: Number,
    default: null
  },
  playlistReverse: {
    type: Boolean,
    default: false
  },
  playlistShuffle: {
    type: Boolean,
    default: false
  },
  playlistLoop: {
    type: Boolean,
    default: false
  },
  playlistItemId: {
    type: String,
    default: null,
  },
  downloadId: {
    type: String,
    default: '',
  },
  appearance: {
    type: String,
    required: true
  },
  initialVisibleState: {
    type: Boolean,
    default: false,
  },
  alwaysShowAddToPlaylistButton: {
    type: Boolean,
    default: false,
  },
  quickBookmarkButtonEnabled: {
    type: Boolean,
    default: true,
  },
  canMoveVideoUp: {
    type: Boolean,
    default: false,
  },
  canMoveVideoDown: {
    type: Boolean,
    default: false,
  },
  canRemoveFromPlaylist: {
    type: Boolean,
    default: false,
  },
  isSortOrderCustom: {
    type: Boolean,
    default: null
  },
  isVideoDragging: {
    type: Boolean,
    default: false,
  },
  videoIndex: {
    type: Number,
    default: null
  },
  isCurrentVideo: {
    type: Boolean,
    default: false
  },
  nestedScroller: {
    type: Boolean,
    default: false
  },
  /** The height the row had before its list stopped rendering it, or 0 */
  initialShellHeight: {
    type: Number,
    default: 0
  }
})

const emit = defineEmits([
  'move-video-down',
  'move-video-up',
  'move-video-to-the-top',
  'move-video-to-the-bottom',
  'pause-player',
  'remove-from-playlist'
])
const visible = ref(props.initialVisibleState)
const { t } = useI18n()
const downloadAvailable = computed(() => {
  if (!props.downloadId) return false
  const download = store.getters.getYtDlpDownloads[props.downloadId]
  return download?.files?.some(file => file.videoId === props.data.videoId && file.available !== false) ?? false
})

const externalMediaItem = computed(() => isExternalMediaHistoryId(props.data.videoId) ? externalMediaHistoryItem(props.data) : null)
const inUserPlaylist = props.playlistType === 'user'
// Watch page rows keep their actions in a row menu instead of more thumbnail shortcuts.
const playlistRowMenu = inUserPlaylist && props.appearance === 'watchPlaylistItem'
const showPlaylistItemMenu = computed(() => playlistRowMenu && store.getters.getShowWatchPlaylistMenuButtons)
const touchLayout = usePhoneLayout('(width <= 600px), (pointer: coarse)')
const playlistItemMenuButton = useTemplateRef('playlistItemMenuButton')
const listVideo = useTemplateRef('listVideo')
const playlistItemMenuItems = computed(() => [
  ...(store.getters.getHidePlaylists
    ? []
    : [{ label: t('User Playlists.Add to Playlist'), icon: ['fac', 'playlist-add'], enabled: true, run: () => listVideo.value.openAddToPlaylistPrompt() }]),
  { label: t('User Playlists.Move Video Up'), icon: ['fas', 'arrow-up'], enabled: props.canMoveVideoUp, run: () => moveVideoUp(props.data.videoId, props.playlistItemId) },
  { label: t('User Playlists.Move Video Down'), icon: ['fas', 'arrow-down'], enabled: props.canMoveVideoDown, run: () => moveVideoDown(props.data.videoId, props.playlistItemId) },
  { label: t('User Playlists.Remove from Playlist'), icon: ['fas', 'trash'], enabled: props.canRemoveFromPlaylist, run: () => removeFromPlaylist(props.data.videoId, props.playlistItemId) },
])

// Without the button, the video's own menu takes these actions.
const playlistItemContextMenuItems = computed(() =>
  playlistRowMenu && !showPlaylistItemMenu.value ? playlistItemMenuItems.value : [])

function openPlaylistItemMenu() {
  openButtonMenu(playlistItemMenuButton.value.$el.querySelector('button'), playlistItemMenuItems, props.data.title)
}

function closePlaylistItemMenu() {
  window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail: playlistItemMenuItems }))
}

watch(visible, isVisible => {
  if (!isVisible) closePlaylistItemMenu()
})
onBeforeUnmount(closePlaylistItemMenu)

// The list drags its rows with useGridReorder; rows only take keyboard moves here.
const canBecomeDraggable = computed(() => inUserPlaylist && props.isSortOrderCustom && (props.canMoveVideoUp || props.canMoveVideoDown))

let stopWatchingInitialVisibleState = null

if (!props.initialVisibleState) {
  stopWatchingInitialVisibleState = watch(() => props.initialVisibleState, (newValue) => {
    visible.value = newValue
    stopWatchingInitialVisibleState()
    stopWatchingInitialVisibleState = null
  })
}

// Long playlists release distant rows to measured shells. Mounted rows would
// otherwise accumulate while scrolling and slow down every style update.
const row = useTemplateRef('row')
const shellHeight = ref(props.initialShellHeight)
const thumbnailSizeSetting = inject(thumbnailSizeSettingKey, 'thumbnailSize')
// Playlist page rows show 60% of the list thumbnail width. Watch page rows set their own.
provide(thumbnailSizesKey, computed(() => getThumbnailListSizes(store.state.settings[thumbnailSizeSetting], 0.6)))
let windowItem = null
let stopNeighborFocus = null
const isSuspended = useBrowsingSuspension({
  suspend: () => windowItem?.suspend(),
  resume: () => windowItem?.resume()
})
watch(row, element => {
  windowItem?.dispose()
  windowItem = null
  stopNeighborFocus?.()
  stopNeighborFocus = element ? onWindowedNeighborFocus(element, onFirstVisible) : null
  if (!element) return
  const observe = props.nestedScroller ? observeNestedWindowedListItem : observeWindowedListItem
  windowItem = observe(element, {
    mount: onFirstVisible,
    unmount: height => { shellHeight.value = height; visible.value = false },
    isMounted: () => visible.value,
    isProtected: () => props.isVideoDragging ||
      element.contains(document.activeElement) || isNextToFocus(element) ||
      hasOpenPopup(element),
    suspended: isSuspended(),
    height: shellHeight.value,
  })
}, { flush: 'post' })
// Title line limits, text settings, and list thumbnail sizes change row
// heights without the width change that remeasures shells.
watch(
  [
    () => store.getters.getTitleLineLimit,
    () => store.getters.getFontSize,
    () => store.getters.getAppFont,
    () => store.state.settings[thumbnailSizeSetting]
  ],
  () => windowItem?.remeasure(),
  { flush: 'post' }
)
onBeforeUnmount(() => {
  windowItem?.dispose()
  stopNeighborFocus?.()
})

async function onFirstVisible() {
  if (visible.value) return

  // A slow renderer can report a row after its list already scrolled past it,
  // for example after centering the current video. Without native scroll
  // anchoring (phone panels disable it), the growing row would push the visible
  // rows down, so keep them in place ourselves.
  const element = row.value
  const scroller = element?.parentElement
  const placeholderBounds = scroller != null && getComputedStyle(scroller).overflowAnchor === 'none'
    ? element.getBoundingClientRect()
    : null
  const aboveViewport = placeholderBounds != null &&
    placeholderBounds.bottom <= scroller.getBoundingClientRect().top
  // Rows that mount together, such as after a title setting change, share one
  // adjustment from the offset before any of them grew or shrank. Adding each
  // change to the current offset would count a shrink twice once the browser
  // has already clamped the offset to the shorter range.
  let batch = null
  if (aboveViewport) {
    batch = mountBatches.get(scroller)
    if (!batch) {
      // The browser rounds the offset to whole device pixels. Continue from the
      // previous adjustment's exact offset so the rounding does not add up.
      const previous = adjustedScrollTops.get(scroller)
      const scrollTop = previous !== undefined && Math.abs(previous - scroller.scrollTop) < 1
        ? previous
        : scroller.scrollTop
      batch = { scrollTop, growth: 0, pending: 0 }
      mountBatches.set(scroller, batch)
    }
    batch.pending++
  }

  visible.value = true

  if (stopWatchingInitialVisibleState) {
    stopWatchingInitialVisibleState()
    stopWatchingInitialVisibleState = null
  }

  if (batch) {
    await nextTick()
    batch.growth += element.getBoundingClientRect().height - placeholderBounds.height
    if (--batch.pending === 0) {
      mountBatches.delete(scroller)
      if (batch.growth !== 0) {
        adjustedScrollTops.set(scroller, batch.scrollTop + batch.growth)
        restoreOverlayScrollTop(scroller, batch.scrollTop + batch.growth)
      }
    }
  }
}

function pausePlayer() {
  emit('pause-player')
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveVideoUp(videoId, playlistItemId) {
  emit('move-video-up', videoId, playlistItemId)
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveVideoDown(videoId, playlistItemId) {
  emit('move-video-down', videoId, playlistItemId)
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveVideoToTheTop(videoId, playlistItemId) {
  emit('move-video-to-the-top', videoId, playlistItemId)
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveVideoToTheBottom(videoId, playlistItemId) {
  emit('move-video-to-the-bottom', videoId, playlistItemId)
}

const videoData = {
  videoId: props.data.videoId,
  playlistItemId: props.playlistItemId,
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function removeFromPlaylist(videoId, playlistItemId) {
  emit('remove-from-playlist', videoId, playlistItemId)
}
</script>

<script>
// Shared by every row, so rows that mount together adjust their list once.
/** @type {WeakMap<HTMLElement, { scrollTop: number, growth: number, pending: number }>} */
const mountBatches = new WeakMap()
/** @type {WeakMap<HTMLElement, number>} */
const adjustedScrollTops = new WeakMap()
</script>

<style scoped src="./FtListVideoNumbered.css" />
