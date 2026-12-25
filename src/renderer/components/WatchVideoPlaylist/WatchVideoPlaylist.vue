<template>
  <FtCard
    class="relative"
    :class="{ fullscreenPlaylist: fullscreenOverlay, phonePlaylist: phonePanel, isCollapsed: playlistCollapsed }"
  >
    <FtLoader
      v-if="isLoading"
    />
    <template v-else>
      <header
        v-if="fullscreenOverlay"
        class="playlistDockHeader"
      >
        <FtIcon :icon="['fas', 'list']" />
        <h3
          dir="auto"
          :title="playlistTitle"
        >
          {{ playlistTitle }}
        </h3>
        <button
          type="button"
          class="playlistDockClose"
          :aria-label="t('Playlist.Close Playlist')"
          :title="t('Playlist.Close Playlist')"
          @click="emit('close')"
        >
          <FtIcon :icon="['fas', 'xmark']" />
        </button>
      </header>
      <div
        v-overlay-scrollbars="fullscreenOverlay"
        :class="{ fullscreenPlaylistContent: fullscreenOverlay }"
      >
        <div class="playlistHeader">
          <Teleport
            :to="phonePanelHeader || 'body'"
            :disabled="!phonePanelHeader"
          >
            <div
              v-if="!fullscreenOverlay"
              class="playlistTitleRow"
            >
              <h3
                class="playlistTitle"
                :title="playlistTitle"
              >
                <FtIcon
                  v-if="phonePanelHeader"
                  class="phonePanelTitleIcon"
                  :icon="['fas', 'list']"
                  aria-hidden="true"
                />
                <RouterLink
                  class="playlistTitleLink"
                  dir="auto"
                  :to="playlistPageLinkTo"
                  :data-tab-title="playlistTitle"
                >
                  {{ playlistTitle }}
                </RouterLink>
              </h3>
              <button
                v-if="!phonePanel"
                class="playlistButton playlistCollapseButton"
                :aria-label="playlistCollapsed ? t('Video.Expand Playlist') : t('Video.Collapse Playlist')"
                :aria-expanded="!playlistCollapsed"
                :title="playlistCollapsed ? t('Video.Expand Playlist') : t('Video.Collapse Playlist')"
                @click="toggleCollapse"
              >
                <FtIcon
                  class="playlistIcon"
                  :icon="['fas', playlistCollapsed ? 'angle-down' : 'angle-up']"
                />
              </button>
            </div>
          </Teleport>
          <template
            v-if="!playlistCollapsed && channelName !== ''"
          >
            <RouterLink
              v-if="channelId"
              class="channelName"
              dir="auto"
              :to="`/channel/${channelId}`"
              :data-tab-title="channelName"
            >
              {{ channelName }}<span
                class="channelNameSeparator"
                aria-hidden="true"
              > -</span>
            </RouterLink>
            <bdi
              v-else
              class="channelName"
            >
              {{ channelName }}<span
                class="channelNameSeparator"
                aria-hidden="true"
              > -</span>
            </bdi>
          </template>
          <span
            class="playlistIndex"
            :class="{ isCollapsed: playlistCollapsed }"
          >
            <label for="playlistProgressBar">
              {{ currentPlaylistPosition }} / {{ playlistVideoCount }}
            </label>

            <!-- eslint-disable vuejs-accessibility/mouse-events-have-key-events, vuejs-accessibility/click-events-have-key-events -->
            <div
              v-if="!playlistCollapsed"
              class="playlistProgressBarContainer"
              @mouseenter="showProgressBarPreview = true"
              @mouseleave="showProgressBarPreview = false"
              @mousemove="updateProgressBarPreview"
            >
              <div
                ref="playlistProgressBar"
                class="playlistProgressBar"
                :class="{ expanded: showProgressBarPreview }"
                @click="handleProgressBarClick"
              >
                <div
                  class="playlistProgressBarFill"
                  :style="{ width: (currentPlaylistPosition / playlistVideoCount) * 100 + '%' }"
                />
                <div
                  v-if="showProgressBarPreview"
                  ref="progressBarPreview"
                  class="progressBarPreview"
                  :style="previewStyle"
                >
                  <div class="previewTooltip">
                    <FtRetryImage
                      v-if="previewVideoThumbnail"
                      :src="previewVideoThumbnail"
                      sizes="48px"
                      alt=""
                      class="previewThumbnail"
                    />
                    <div class="previewText">
                      {{ previewVideoIndex }} / {{ playlistVideoCount }}
                    </div>
                    <div
                      class="previewVideoTitle"
                      dir="auto"
                    >{{ previewVideoTitle }}</div>
                  </div>
                </div>
              </div>
            </div>
          </span>
          <Teleport
            :to="phonePanelHeader || 'body'"
            :disabled="!phonePanelHeader"
          >
            <div
              v-show="!playlistCollapsed"
              class="playlistButtons"
              :class="{ phonePlaylistActions: phonePanelHeader }"
            >
              <button
                class="playlistButton"
                :class="{ playlistButtonActive: loopEnabled }"
                :aria-label="t('Video.Loop Playlist')"
                :aria-pressed="loopEnabled"
                :title="t('Video.Loop Playlist')"
                @click="toggleLoop"
              >
                <FtIcon
                  class="playlistIcon"
                  :icon="['fas', 'retweet']"
                />
              </button>
              <button
                class="playlistButton"
                :class="{ playlistButtonActive: shuffleEnabled }"
                :aria-label="t('Video.Shuffle Playlist')"
                :aria-pressed="shuffleEnabled"
                :title="t('Video.Shuffle Playlist')"
                @click="toggleShuffle"
              >
                <FtIcon
                  class="playlistIcon"
                  :icon="['fas', 'shuffle']"
                />
              </button>
              <button
                class="playlistButton"
                :class="{ playlistButtonActive: reversePlaylist }"
                :aria-label="t('Video.Reverse Playlist')"
                :aria-pressed="reversePlaylist"
                :title="t('Video.Reverse Playlist')"
                @click="toggleReversePlaylist"
              >
                <FtIcon
                  class="playlistIcon"
                  :icon="['fas', 'right-left']"
                />
              </button>
              <button
                v-if="userPlaylistWatchedVideoCount > 0"
                class="playlistButton"
                :aria-label="t('User Playlists.Remove Watched Videos')"
                :title="t('User Playlists.Remove Watched Videos')"
                @click="showRemoveWatchedVideosPrompt = true"
              >
                <FtIcon
                  class="playlistIcon"
                  :icon="['fas', 'eye-slash']"
                />
              </button>
            </div>
          </Teleport>
        </div>
        <div class="playlistItemsList">
          <component
            :is="playlistItemsWrapperComponent"
            v-if="!isLoading"
            v-show="!playlistCollapsed"
            ref="playlistItemsWrapper"
            v-overlay-scrollbars
            :name="animatePlaylistItems ? 'playlistItem' : undefined"
            :tag="animatePlaylistItems ? 'div' : undefined"
            :data-skip-move="isVideoDragging ? '' : null"
            :data-first-row="renderedRange.start"
            class="playlistItemsWrapper"
            :style="{
              paddingBlockEnd: syncSpace ? `${syncSpace}px` : null,
              '--panel-resize-size': listSize ? `${listSize}px` : null
            }"
            @pointerdown.capture="startVideoDrag"
            @wheel.passive="handleWheel"
            @scrollend="continueToEnd"
            @pointerdown="handlePointerDown"
            @touchstart.passive="handleTouchStart"
            @touchmove.passive="handleTouchMove"
            @keydown="handleKeydown"
          >
            <div
              v-if="renderedRange.start > 0"
              key="rowsBefore"
              class="playlistItemsSpace"
              :style="{ blockSize: `${spaceBefore}px` }"
            />
            <FtListVideoNumbered
              v-for="{ item, index, height } in renderedRows"
              :key="playlistItemKey(item)"
              ref="playlistItem"
              class="playlistItem"
              :data="item"
              :playlist-id="playlistId"
              :playlist-type="playlistType"
              :playlist-sort-order="!isUserPlaylist && remotePlaylistSortOrder !== SORT_BY_VALUES.Custom ? remotePlaylistSortOrder : ''"
              :playlist-index="!isUserPlaylist && typeof item.index === 'number' ? item.index : (reversePlaylist ? playlistItems.length - index - 1 : index)"
              :playlist-item-id="item.playlistItemId"
              :download-id="downloadId"
              :playlist-reverse="reversePlaylist"
              :playlist-shuffle="shuffleEnabled"
              :playlist-loop="loopEnabled"
              :video-index="reversePlaylist ? playlistItems.length - index - 1 : index"
              :is-current-video="playingVideoIndex === index"
              :can-move-video-up="index > 0 && canMoveVideos"
              :can-move-video-down="index < playlistItems.length - 1 && canMoveVideos"
              :can-remove-from-playlist="isUserPlaylist"
              :quick-bookmark-button-enabled="quickBookmarkButtonEnabled"
              :is-sort-order-custom="isSortOrderCustom"
              :is-video-dragging="isVideoDragging"
              appearance="watchPlaylistItem"
              nested-scroller
              :initial-shell-height="height"
              :initial-visible-state="Math.abs(index - currentVideoIndexZeroBased) < 4 || (scrollTargetIndex >= 0 && Math.abs(index - scrollTargetIndex) < 4)"
              @move-video-up="moveVideoUp"
              @move-video-down="moveVideoDown"
              @move-video-to-the-top="moveRowToTheTop"
              @move-video-to-the-bottom="moveRowToTheBottom"
              @remove-from-playlist="removeVideo"
              @pause-player="pausePlayer"
            />
            <div
              v-if="renderedRange.end < playlistItems.length"
              key="rowsAfter"
              class="playlistItemsSpace"
              :style="{ blockSize: `${spaceAfter}px` }"
            />
          </component>
          <WatchPanelSyncButton
            v-model:block-size="syncButtonBlockSize"
            :visible="showJumpToCurrentVideo"
            :themed="!fullscreenOverlay"
            :label="t('Playlist.Jump to Current Video')"
            :icon="['fas', 'location-crosshairs']"
            @sync="jumpToCurrentVideo"
          />
        </div>
        <FtPrompt
          v-if="showRemoveWatchedVideosPrompt"
          autosize
          :label="t('User Playlists.Remove Watched Videos')"
          :extra-labels="[removeWatchedVideosPromptLabel]"
          :option-names="removeWatchedVideosPromptOptionNames"
          :option-values="REMOVE_WATCHED_VIDEOS_PROMPT_VALUES"
          :option-icons="[['fas', 'trash'], ['fas', 'xmark']]"
          is-first-option-destructive
          @click="handleRemoveWatchedVideosPromptAnswer"
        />
        <p
          v-if="playlistUnavailableVideoCount > 0"
          class="unavailableVideos"
        >
          {{ t('Video.Playlist.Unavailable videos are hidden', { count: playlistUnavailableVideoCount }, playlistUnavailableVideoCount) }}
        </p>
      </div>
      <FtPanelResizeHandle
        v-model="listSize"
        :target="playlistScroller"
        :min="180"
        :disabled="fullscreenOverlay || phonePanel || playlistCollapsed"
      />
    </template>
  </FtCard>
</template>

<script setup>
import FtRetryImage from '../FtRetryImage.vue'
import { FtIcon } from '@opentubex/icons'
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, toRaw, TransitionGroup, triggerRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import FtLoader from '../FtLoader/FtLoader.vue'
import FtCard from '../ft-card/ft-card.vue'
import FtListVideoNumbered from '../FtListVideoNumbered/FtListVideoNumbered.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtPanelResizeHandle from '../FtPanelResizeHandle/FtPanelResizeHandle.vue'
import WatchPanelSyncButton from '../WatchPanelSyncButton/WatchPanelSyncButton.vue'

import store from '../../store/index'
import { isVideoHiddenByPreferences } from '../../helpers/subscriptions'
import { usesInvidiousApi } from '../../../apiBackends'
import { invidiousFallbackSignal, requestLocalWithFallback } from '../../helpers/api/fallback'

import { getInvidiousApiErrorMessage, showInvidiousFallbackToast, extractNumberFromString, showApiErrorToast, showToast } from '../../helpers/utils'
import {
  getLocalCachedFeedContinuation,
  getLocalPlaylist,
  getLocalPlaylistChannelName,
  getLocalPlaylistContinuation,
  parseLocalPlaylistPage,
} from '../../helpers/api/local'
import { parseInRequestLanguage } from '../../helpers/youtube-text'
import { invidiousGetPlaylistInfo } from '../../helpers/api/invidious'
import { hasMoreInvidiousPlaylistPages, mergeInvidiousPlaylistVideos } from '../../helpers/api/invidious-playlists'
import { navigationDownloadId } from '../../helpers/downloadPlayback'
import { isHistoryEntryWatched } from '../../helpers/history'
import { isExternalMediaHistoryId, savedVideoRoute } from '../../helpers/externalMediaHistory'
import { requestQueuedPlayback } from '../../helpers/queuedPlayback'
import { itemsInOrder, playlistSessionKey, shuffleItems, updateShuffledOrder } from '../../helpers/playlistSession'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { fillMissingPlaylistVideoDurations, getPlaylistSkipAvailability, getPlaylistSortOrder, getSortedPlaylistItems, getSortedRemotePlaylistItems, isDurationSortOrder, isPlaylistSortOrder, isSortedByYouTube, SORT_BY_VALUES } from '../../helpers/playlists'
import { useTabContext } from '../../tabs/TabContext'
import { useGridReorder } from '../../composables/useGridReorder'
import { removeWatchedVideos, usePlaylistItemEditing } from '../../composables/usePlaylistItemEditing'
import { isRendered } from '../../helpers/rendered'
import { updateScrollFade } from '../../helpers/scrollFade'
import { usePlaybackFollow } from '../../composables/usePlaybackFollow'
import { usePanelSize } from '../../composables/usePanelSize'
import { usePlaylistRowWindow } from '../../composables/usePlaylistRowWindow'

const props = defineProps({
  playlistId: {
    type: String,
    required: true,
  },
  playlistType: {
    type: String,
    default: null
  },
  playlistSortOrder: {
    type: String,
    default: ''
  },
  videoId: {
    type: String,
    required: true,
  },
  playlistItemId: {
    type: String,
    default: null,
  },
  // The position of the playing entry in a YouTube playlist, which can list a video more than once
  playlistItemIndex: {
    type: Number,
    default: null,
  },
  downloadId: {
    type: String,
    default: '',
  },
  watchViewLoading: {
    type: Boolean,
    required: true,
  },
  autoSkipUnavailable: {
    type: Boolean,
    default: false,
  },
  /** Whether the entry that an unavailable video skips to starts, as that video was to */
  autoplaySkippedUnavailable: {
    type: Boolean,
    default: false,
  },
  fullscreenOverlay: {
    type: Boolean,
    default: false,
  },
  phonePanel: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['close', 'pause-player', 'restart-current-video', 'skip-availability-change', 'unavailable-video-skipped', 'upcoming-videos-change'])

const { locale, t } = useI18n()
const phonePanelHeader = inject('phonePanelHeader', null)
const router = useRouter()
const { tabId, isTabPresented } = useTabContext()
const playlistCacheTabId = tabId ?? 'web'

// Retry centering once a hidden tab or phone panel has a measurable list.
const needsInitialCenter = ref(false)

const isLoading = ref(false)
const isFetchingPlaylistContinuation = ref(false)
// Later pages exist that have not loaded, including after a failed request.
const hasUnloadedPlaylistVideos = ref(false)
const playlistContinuationFailed = ref(false)
// Set when the panel shows its end or the progress bar picks an unloaded video.
const playlistPanelNearEnd = ref(false)
const requestedPlaylistVideoCount = ref(0)
/** @type {number | null} the progress bar position to scroll to once it loads */
let pendingProgressBarIndex = null
// Rows around the video that the list scrolls to, such as one picked on the
// progress bar, render right away, like those around the current video, so they
// do not grow after centering it.
const scrollTargetIndex = ref(-1)
const isCollapsed = ref(false)
const playlistCollapsed = computed(() => isCollapsed.value && !props.fullscreenOverlay && !props.phonePanel)
let savedScrollTop = 0
let lastScrolledVideoId = null
const shuffleEnabled = ref(false)
const loopEnabled = ref(false)
const reversePlaylist = ref(false)
const showRemoveWatchedVideosPrompt = ref(false)
const channelId = ref('')
const channelName = ref('')
const playlistTitle = ref('')
const playlistTotalVideoCount = ref(0)
const playlistItems = shallowRef([])
const randomizedPlaylistItems = shallowRef([])
const skippedUnavailableItems = new Set()
let expectedAutoSkipItem = null
/** @import { VideoData } from '../../helpers/dragAndDrop' */
const showProgressBarPreview = ref(false)
const previewPositionPixels = ref(0)
const previewVideoIndex = ref(1)

const prevVideoBeforeDeletion = ref(null)
let getPlaylistInfoRun = false
// Bumped per playlist change so a request for an earlier visit of the same
// playlist cannot overwrite a later one.
let playlistLoadGeneration = 0
// Unmounting stops the playlist watcher, so abandon pending page loads here.
onBeforeUnmount(() => { playlistLoadGeneration += 1 })
let previewAnimationFrame = null
let previewPointerClientX = 0

/** @type {import('vue').ComputedRef<'local' | 'invidious' | 'yattee'>} */
const backendPreference = computed(() => store.getters.getBackendPreference)

/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => store.getters.getBackendFallback)

/** @type {import('vue').ComputedRef<string>} */
const currentInvidiousInstanceUrl = computed(() => store.getters.getCurrentInvidiousInstanceUrl)

const isUserPlaylist = computed(() => props.playlistType === 'user')

const playlistReverseStateKey = computed(() => {
  if (props.playlistId == null || props.playlistId === '') { return null }

  return `${props.playlistType ?? 'default'}:${props.playlistId}`
})

const playlistReverseStates = computed(() => store.getters.getPlaylistReverseStates)

const storedReversePlaylist = computed(() => {
  const key = playlistReverseStateKey.value
  if (key == null) { return false }

  return playlistReverseStates.value?.[key] === true
})

/** @type {import('vue').ComputedRef<boolean>} */
const userPlaylistsReady = computed(() => store.getters.getPlaylistsReady)

const selectedUserPlaylist = computed(() => {
  if (props.playlistId == null || props.playlistId === '') { return null }

  return store.getters.getPlaylist(props.playlistId)
})

const quickBookmarkPlaylistId = computed(() => store.getters.getActiveQuickBookmarkTargetPlaylistId)

const quickBookmarkButtonEnabled = computed(() => {
  if (selectedUserPlaylist.value == null) { return true }

  return selectedUserPlaylist.value._id !== quickBookmarkPlaylistId.value
})

/** @type {import('vue').ComputedRef<number | undefined>} */
const selectedUserPlaylistVideoCount = computed(() => selectedUserPlaylist.value?.videos?.length)

/** @type {import('vue').ComputedRef<number | undefined>} */
const selectedUserPlaylistLastUpdatedAt = computed(() => selectedUserPlaylist.value?.lastUpdatedAt)

const userPlaylistWatchedVideoCount = computed(() => {
  if (!isUserPlaylist.value) { return 0 }

  store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  const historyCacheById = toRaw(store.getters.getHistoryCacheById)
  // Playlists replace their video lists, so the raw one is enough to follow them
  return toRaw(selectedUserPlaylist.value?.videos)?.reduce((count, video) => {
    return isHistoryEntryWatched(historyCacheById[video.videoId]) ? count + 1 : count
  }, 0) ?? 0
})

const removeWatchedVideosPromptLabel = computed(() => {
  return t(
    'User Playlists.Are you sure you want to remove {playlistItemCount} watched videos from this playlist? This cannot be undone',
    { playlistItemCount: userPlaylistWatchedVideoCount.value },
    userPlaylistWatchedVideoCount.value
  )
})

const removeWatchedVideosPromptOptionNames = computed(() => [
  t('Yes, Delete'),
  t('Cancel')
])

const REMOVE_WATCHED_VIDEOS_PROMPT_VALUES = ['delete', 'cancel']

const currentVideoIndexZeroBased = computed(() => {
  return findIndexOfCurrentVideoInPlaylist(playlistItems.value)
})

// Unlike the index above, this ignores the stand-in for a removed playing video,
// so the queue does not highlight a video that is not playing.
const playingVideoIndex = computed(() => findIndexOfCurrentVideoInPlaylist(playlistItems.value, null))

const currentVideoIndexOneBased = computed(() => currentVideoIndexZeroBased.value + 1)

// Reversed playlists add later pages at the start, so videos still unloaded come before the loaded ones.
const currentPlaylistPosition = computed(() => currentVideoIndexOneBased.value +
  (reversePlaylist.value ? playlistVideoCount.value - playlistItems.value.length : 0))

const currentVideo = computed(() => playlistItems.value[currentVideoIndexZeroBased.value])

// Later pages load only when needed, so count them towards the progress.
const playlistVideoCount = computed(() => canLoadMorePlaylistVideos.value && Number.isFinite(playlistTotalVideoCount.value)
  ? Math.max(playlistItems.value.length, playlistTotalVideoCount.value)
  : playlistItems.value.length)

const playlistUnavailableVideoCount = computed(() => hasUnloadedPlaylistVideos.value
  ? 0
  : playlistTotalVideoCount.value - playlistItems.value.length)

const videoIndexInPlaylistItems = computed(() => {
  const items = shuffleEnabled.value ? randomizedPlaylistItems.value : playlistItems.value
  return findIndexOfCurrentVideoInPlaylist(items)
})

const videoIsLastPlaylistItem = computed(() => {
  return videoIndexInPlaylistItems.value === (playlistItems.value.length - 1)
})

const videoIsNotPlaylistItem = computed(() => videoIndexInPlaylistItems.value === -1)

// Until the last page loads, the loaded videos are not the whole playlist.
const canLoadMorePlaylistVideos = computed(() => hasUnloadedPlaylistVideos.value && !playlistContinuationFailed.value)

// The current video may still be on an unloaded page, and a sorted remote
// playlist may receive a video that belongs before the current next entry,
// so do not select or wrap to the next video while later pages can still load.
const isWaitingForNextVideo = computed(() => canLoadMorePlaylistVideos.value &&
  (videoIsLastPlaylistItem.value || videoIsNotPlaylistItem.value || remotePlaylistSortOrder.value !== SORT_BY_VALUES.Custom))

// A page that is still loading or failed to load may hold the current video;
// wrapping to the first or last entry would jump away from its real neighbors.
const currentVideoMayBeUnloaded = computed(() => hasUnloadedPlaylistVideos.value && videoIsNotPlaylistItem.value)

// Sequential playback loads the next page while this many videos are still ahead.
const PLAYLIST_PRELOAD_DISTANCE = 50

const needsMorePlaylistVideos = computed(() => {
  if (!canLoadMorePlaylistVideos.value) return false
  // Reversed playback starts at the end, shuffle picks from the whole playlist,
  // and a sorted remote playlist needs every page to order its videos accurately.
  if (reversePlaylist.value || shuffleEnabled.value || playlistPanelNearEnd.value || remotePlaylistSortOrder.value !== SORT_BY_VALUES.Custom) return true
  if (playlistItems.value.length < requestedPlaylistVideoCount.value) return true
  const index = currentVideoIndexZeroBased.value
  // -1: the current video is on a later page. Loop steps back from the first video to the last.
  return index === -1 || index >= playlistItems.value.length - PLAYLIST_PRELOAD_DISTANCE ||
    (loopEnabled.value && index === 0)
})

const nextVideo = computed(() => {
  if (isWaitingForNextVideo.value || currentVideoMayBeUnloaded.value) return null
  const targetList = shuffleEnabled.value ? randomizedPlaylistItems.value : playlistItems.value
  const targetVideoIndex = (videoIsNotPlaylistItem.value || videoIsLastPlaylistItem.value)
    ? 0
    : videoIndexInPlaylistItems.value + 1

  return targetList[targetVideoIndex] ?? null
})

const upcomingVideos = computed(() => {
  // Entries before an unloaded current video are not upcoming, so do not preload them.
  if (currentVideoMayBeUnloaded.value) return []
  const targetList = shuffleEnabled.value ? randomizedPlaylistItems.value : playlistItems.value
  const currentIndex = findIndexOfCurrentVideoInPlaylist(targetList)
  const startIndex = currentIndex === -1 ? 0 : currentIndex + 1
  const remainingVideos = targetList.slice(startIndex)

  return loopEnabled.value && !canLoadMorePlaylistVideos.value && currentIndex !== -1
    ? remainingVideos.concat(targetList.slice(0, startIndex))
    : remainingVideos
})

watch([upcomingVideos, isFetchingPlaylistContinuation], ([videos]) => {
  emit('upcoming-videos-change', videos)
}, { immediate: true, flush: 'post' })

const playlistPageLinkTo = computed(() => ({
  path: `/playlist/${props.playlistId}`,
  query: {
    playlistType: isUserPlaylist.value ? 'user' : '',
  }
}))

/** @type {import('vue').ComputedRef<string>} */
const userPlaylistSortOrder = computed(() => store.getters.getUserPlaylistSortOrder)
const remotePlaylistSortOrder = ref(
  !isUserPlaylist.value && isPlaylistSortOrder(props.playlistSortOrder)
    ? props.playlistSortOrder
    : SORT_BY_VALUES.Custom
)

// Playlists without their own sort order follow the setting
const sortOrder = computed(() => {
  if (!isUserPlaylist.value) { return SORT_BY_VALUES.Custom }
  return getPlaylistSortOrder(selectedUserPlaylist.value, userPlaylistSortOrder.value)
})

// Synced playlists are saved in the order YouTube lists them
const appliedSortOrder = computed(() => {
  return isSortedByYouTube(selectedUserPlaylist.value, sortOrder.value) ? SORT_BY_VALUES.Custom : sortOrder.value
})

const isSortOrderCustom = computed(() => sortOrder.value === SORT_BY_VALUES.Custom)

const canMoveVideos = computed(() => {
  // YouTube orders Liked videos by when they were liked.
  return isUserPlaylist.value && isSortOrderCustom.value && playlistItems.value.length > 1 &&
    selectedUserPlaylist.value?.youTube?.playlistId !== 'LL'
})

const MAX_ENHANCED_PLAYLIST_ITEMS = 200
const animatePlaylistItems = computed(() => {
  return canMoveVideos.value && playlistItems.value.length < MAX_ENHANCED_PLAYLIST_ITEMS
})

// TransitionGroup runs FLIP layout measurements for every child whenever this
// component updates. The fullscreen dock changes this component's layout, so a
// large playlist would synchronously measure thousands of items just to open or
// close. Retain move animations only where that cost stays bounded.
const playlistItemsWrapperComponent = computed(() => animatePlaylistItems.value ? TransitionGroup : 'div')

const { draggedId: draggedPlaylistItemId, onPointerDown: startVideoDrag } = useGridReorder({
  itemSelector: '[data-playlist-drag-item]',
  handleSelector: '.videoIndexArea',
  getId: item => item.dataset.playlistItemId,
  commit: (playlistItemId, order) => moveDroppedVideo(playlistItemId, order)
})

const isVideoDragging = computed(() => draggedPlaylistItemId.value != null)

const {
  withPendingOrder,
  moveVideoUp,
  moveVideoDown,
  moveVideoToTheTop,
  moveVideoToTheBottom,
  moveDroppedVideo,
  removeVideo,
} = usePlaylistItemEditing({
  playlistId: () => props.playlistId,
  items: playlistItems,
  // Reversing only changes the order shown
  toSavedOrder: items => reversePlaylist.value ? items.toReversed() : items,
  reload: showSavedUserPlaylist,
})

/**
 * A keyboard move keeps the focus on its row and shows it, so a row that moves
 * past the rendered ones takes them along.
 * @param {string} playlistItemId
 */
function followFocusedRow(playlistItemId) {
  const index = playlistItems.value.findIndex(item => item.playlistItemId === playlistItemId)
  const { start, end } = renderedRange.value
  if (index === -1 || (index >= start && index < end) || !playlistScroller.value?.contains(document.activeElement)) return
  scrollToTarget(index)
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveRowToTheTop(videoId, playlistItemId) {
  moveVideoToTheTop(videoId, playlistItemId)
  followFocusedRow(playlistItemId)
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveRowToTheBottom(videoId, playlistItemId) {
  moveVideoToTheBottom(videoId, playlistItemId)
  followFocusedRow(playlistItemId)
}

const previewStyle = computed(() => ({
  left: `${previewPositionPixels.value}px`,
  transform: 'none'
}))

const previewVideoTitle = computed(() => {
  const index = playlistArrayIndex(previewVideoIndex.value - 1)

  if (index >= 0 && index < playlistItems.value.length) {
    return playlistItems.value[index].title || 'Unknown Title'
  }
  return ''
})

const previewVideoThumbnail = computed(() => {
  const index = playlistArrayIndex(previewVideoIndex.value - 1)

  if (index >= 0 && index < playlistItems.value.length) {
    const item = playlistItems.value[index]
    const videoId = item.videoId

    // Media from other sites keeps the thumbnail saved with it.
    if (isExternalMediaHistoryId(videoId)) return item.thumbnail || null
    if (videoId) {
      const baseUrl = backendPreference.value === 'invidious'
        ? currentInvidiousInstanceUrl.value
        : 'https://i.ytimg.com'
      return `${baseUrl}/vi/${videoId}/default.jpg`
    }
  }

  return null
})

watch(userPlaylistsReady, () => {
  getPlaylistInfoWithDelay()
})

watch([selectedUserPlaylistVideoCount, selectedUserPlaylistLastUpdatedAt], showSavedUserPlaylist)

function showSavedUserPlaylist() {
  // The playlist was deleted, or the profile changed to one without it
  if (selectedUserPlaylist.value == null) return
  // Re-fetch from local store when current user playlist updated
  parseUserPlaylist(selectedUserPlaylist.value)
  // Added or removed videos, also as many added as removed, update the order
  if (shuffleEnabled.value && !haveSamePlaylistItems(randomizedPlaylistItems.value, playlistItems.value)) updateShuffledPlaylistItems()
}

/**
 * Keeps the shuffled order of the videos that stay, so the ones still to come
 * stay ahead of the ones played, and plays added videos after them.
 */
function updateShuffledPlaylistItems() {
  const order = randomizedPlaylistItems.value
  const updated = order.length > 0 &&
    itemsInOrder(playlistItems.value, updateShuffledOrder(order.map(item => item.playlistItemId), playlistItems.value.map(item => item.playlistItemId)))
  if (updated) {
    randomizedPlaylistItems.value = updated
  } else {
    shufflePlaylistItems()
  }
}

/**
 * @param {object[]} first
 * @param {object[]} second
 */
function haveSamePlaylistItems(first, second) {
  if (first.length !== second.length) return false
  const keys = new Set(first.map(playlistItemKey))
  return second.every(item => keys.has(playlistItemKey(item)))
}

watch([() => props.playlistId, sortOrder], ([id], [oldId]) => {
  // Re-sort when the playlist page changes the sort order. Switching playlists loads them separately.
  if (id === oldId && selectedUserPlaylist.value != null) parseUserPlaylist(selectedUserPlaylist.value)
})

const currentItemKey = computed(() => props.playlistItemId ||
  (props.playlistItemIndex == null ? props.videoId : `${props.videoId}@${props.playlistItemIndex}`))

watch([currentItemKey, () => props.videoId], ([newKey], [oldKey, oldVideoId]) => {
  // Check if next video is from the shuffled list or if the user clicked a different video
  // Automatic skips retain one order until playback succeeds or every entry has failed.
  if (shuffleEnabled.value && expectedAutoSkipItem !== newKey) {
    const order = randomizedPlaylistItems.value
    const newVideoIndex = findIndexOfCurrentVideoInPlaylist(order, null)

    // Like the current entry, a route position the playlist no longer has matches the video's first entry.
    // A removed entry continues after the one before it, which the watcher below forgets only after this one.
    const oldEntryIndex = order.findIndex(item => playlistItemKey(item) === oldKey)
    const oldVideoIndex = oldEntryIndex !== -1
      ? oldEntryIndex
      : order.findIndex(item => item.videoId === oldVideoId ||
        (prevVideoBeforeDeletion.value != null && playlistItemKey(item) === playlistItemKey(prevVideoBeforeDeletion.value)))

    // Next and Previous step through the shuffled order, so keep it
    const steppedForward = newVideoIndex - 1 === oldVideoIndex
    const steppedBack = newVideoIndex !== -1 && newVideoIndex + 1 === oldVideoIndex
    if (!steppedForward && !steppedBack) {
      // User clicked a different video than expected. Re-shuffle the list
      shufflePlaylistItems()
    }
  }
})

/**
 * Identifies an entry, as a playlist can list a video more than once. User playlists
 * give each entry an ID, YouTube playlists a position, see `playlistItemRoute`.
 */
function playlistItemKey(item) {
  if (item?.playlistItemId) return item.playlistItemId
  if (!item?.videoId) return null
  return remotePlaylistItemIndex(item) == null ? item.videoId : `${item.videoId}@${item.index}`
}

/** @returns {number | null} */
function remotePlaylistItemIndex(item) {
  return !isUserPlaylist.value && !item.playlistItemId && Number.isInteger(item.index) ? item.index : null
}

function resetUnavailableSkipChain() {
  skippedUnavailableItems.clear()
  expectedAutoSkipItem = null
}

watch(currentItemKey, (currentKey) => {
  if (expectedAutoSkipItem !== currentKey) resetUnavailableSkipChain()
  expectedAutoSkipItem = null
}, { flush: 'post' })

watch(() => props.playlistItemId, () => {
  prevVideoBeforeDeletion.value = null
})

watch(
  [isLoading, () => props.watchViewLoading, currentVideoIndexZeroBased],
  ([playlistLoading, watchViewLoading]) => {
    if (!playlistLoading && !watchViewLoading) {
      // Wait until both the watch view and playlist items are visible before
      // measuring them. The current index also changes when playback advances.
      centerCurrentVideo()
    }
  },
  { flush: 'post' }
)

// A playlist opened in a background tab centers while hidden, so it lands at the
// top. Re-center the current video the first time the tab is presented.
if (isTabPresented != null) {
  watch(isTabPresented, (presented) => {
    if (presented && needsInitialCenter.value) {
      centerCurrentVideo()
    }
  })
}

watch(() => props.playlistId, () => {
  playlistLoadGeneration += 1
  isFetchingPlaylistContinuation.value = false
  setPlaylistPageLoader(null)
  playlistPanelNearEnd.value = false
  lastScrollPosition = null
  requestedPlaylistVideoCount.value = 0
  pendingProgressBarIndex = null
  scrollTargetIndex.value = -1
  resetUnavailableSkipChain()
  remotePlaylistSortOrder.value = !isUserPlaylist.value && isPlaylistSortOrder(props.playlistSortOrder)
    ? props.playlistSortOrder
    : SORT_BY_VALUES.Custom
  reversePlaylist.value = storedReversePlaylist.value
  applyPlaylistSession()

  // A reused watch view must also use the playlist cached by the page that opened it.
  const cachedPlaylist = store.getters.getCachedPlaylist(playlistCacheTabId)

  if (cachedPlaylist?.id === props.playlistId) {
    loadCachedPlaylistInformation(cachedPlaylist)
  } else if (selectedUserPlaylist.value != null) {
    parseUserPlaylist(selectedUserPlaylist.value)
    if (shuffleEnabled.value) shuffleUserPlaylistItems()
  } else if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backendPreference.value)) {
    getPlaylistInformationInvidious()
  } else {
    getPlaylistInformationLocal()
  }
})

watch(needsMorePlaylistVideos, (needed) => {
  if (needed) continueLoadingPlaylistPages()
})

watch(storedReversePlaylist, (newVal) => {
  if (reversePlaylist.value !== newVal) {
    reversePlaylist.value = newVal
    showReversedPlaylistItems()
  }
})

onMounted(() => {
  reversePlaylist.value = storedReversePlaylist.value

  const cachedPlaylist = store.getters.getCachedPlaylist(playlistCacheTabId)

  if (cachedPlaylist?.id === props.playlistId) {
    applyPlaylistSession()
    loadCachedPlaylistInformation(cachedPlaylist)
  } else {
    getPlaylistInfoWithDelay()
  }
})

/**
 * @param {any[]} videoList
 * @param {any} [removedVideoStandIn] entry to match in place of the playing video once it was removed
 */
function findIndexOfCurrentVideoInPlaylist(videoList, removedVideoStandIn = prevVideoBeforeDeletion.value) {
  const playlistItemId = props.playlistItemId
  const videoId = props.videoId
  const prevVideoBeforeDeletionPlaylistItemId = removedVideoStandIn?.playlistItemId
  const prevVideoBeforeDeletionPlaylistVideoId = removedVideoStandIn?.videoId

  // The entry at the route's position, unless the playlist changed since and moved it.
  // A later page may hold it, even one that failed to load, so don't settle for
  // another copy of the video before every page has loaded.
  if (props.playlistItemIndex != null) {
    const index = videoList.findIndex(item => item.videoId === videoId && remotePlaylistItemIndex(item) === props.playlistItemIndex)
    if (index !== -1 || hasUnloadedPlaylistVideos.value) return index
  }

  return videoList.findIndex((item) => {
    if (item.playlistItemId && (playlistItemId || prevVideoBeforeDeletionPlaylistItemId)) {
      return item.playlistItemId === playlistItemId || item.playlistItemId === prevVideoBeforeDeletionPlaylistItemId
    } else if (item.videoId) {
      return item.videoId === videoId || item.videoId === prevVideoBeforeDeletionPlaylistVideoId
    } else if (item.id) {
      return item.id === videoId || item.id === prevVideoBeforeDeletionPlaylistVideoId
    }

    return false
  })
}

function getPlaylistInfoWithDelay() {
  if (getPlaylistInfoRun) { return }

  isLoading.value = true
  // `selectedUserPlaylist` result accuracy relies on data being ready
  if (isUserPlaylist.value && !userPlaylistsReady.value) { return }

  getPlaylistInfoRun = true

  if (selectedUserPlaylist.value != null) {
    applyPlaylistSession()
    parseUserPlaylist(selectedUserPlaylist.value)
    if (shuffleEnabled.value) shuffleUserPlaylistItems()
  } else if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backendPreference.value)) {
    getPlaylistInformationInvidious()
  } else {
    getPlaylistInformationLocal()
  }
}

// Playlists set to shuffle by default start shuffled; the button still turns it off.
// Shuffle the user turned on stays on across playlists, but a playlist's default
// does not carry over to the next playlist.
let shuffleFromDefault = false

/**
 * The shuffled order this tab played the playlist in, from the session that
 * the media page also continues, see `applyPlaylistSession`.
 * @type {string[] | null}
 */
let sessionOrder = null
const sessionKey = computed(() => props.playlistId ? playlistSessionKey(props.playlistType, props.playlistId) : null)

/**
 * Entries of media from other sites play on the media page, which unmounts
 * this list, so the tab keeps playing the playlist as it did: shuffled, in
 * the same order, and looping. Other playlists start with their defaults.
 */
function applyPlaylistSession() {
  const session = store.getters.getPlaylistSession(playlistCacheTabId)
  sessionOrder = null
  if (session === null || session.key !== sessionKey.value) {
    applyShuffleByDefault()
    return
  }
  shuffleEnabled.value = session.shuffle
  shuffleFromDefault = session.shuffleFromDefault
  loopEnabled.value = session.loop
  sessionOrder = session.order
}

/** Shuffles a user playlist, keeping the order of its session if it still lists exactly its entries */
function shuffleUserPlaylistItems() {
  const ordered = sessionOrder && itemsInOrder(playlistItems.value, sessionOrder)
  sessionOrder = null
  if (ordered) {
    randomizedPlaylistItems.value = ordered
  } else {
    shufflePlaylistItems()
  }
}

watch([sessionKey, shuffleEnabled, loopEnabled, randomizedPlaylistItems], ([key, shuffle, loop, order]) => {
  if (key == null) return
  store.commit('setPlaylistSession', {
    tabId: playlistCacheTabId,
    value: {
      key,
      shuffle,
      shuffleFromDefault,
      loop,
      // The media page plays entries of user playlists, which have IDs.
      order: shuffle && isUserPlaylist.value && order.length > 0 ? order.map(item => item.playlistItemId) : null,
    },
  })
})

function applyShuffleByDefault() {
  if (selectedUserPlaylist.value?.shuffleByDefault === true) {
    if (!shuffleEnabled.value) {
      shuffleEnabled.value = true
      shuffleFromDefault = true
    }
  } else if (shuffleFromDefault) {
    shuffleEnabled.value = false
    shuffleFromDefault = false
  }
}

function saveScrollState() {
  savedScrollTop = getScrollTop()
  lastScrolledVideoId = props.videoId
}

function restoreScrollState() {
  if (lastScrolledVideoId !== props.videoId) {
    centerCurrentVideo()
  } else {
    restoreScrollTop(savedScrollTop)
  }
}

watch(isCollapsed, (collapsed) => {
  if (collapsed) {
    saveScrollState()
  } else {
    restoreScrollState()
  }
})

function toggleCollapse() {
  isCollapsed.value = !isCollapsed.value
}

function toggleLoop() {
  if (loopEnabled.value) {
    loopEnabled.value = false
    showToast({ message: t('Loop is now disabled'), icon: ['fas', 'retweet'] })
  } else {
    loopEnabled.value = true
    showToast({ message: t('Loop is now enabled'), icon: ['fas', 'retweet'] })
  }
}

function toggleShuffle() {
  shuffleFromDefault = false
  if (shuffleEnabled.value) {
    shuffleEnabled.value = false
    showToast({ message: t('Shuffle is now disabled'), icon: ['fas', 'shuffle'] })
  } else {
    shuffleEnabled.value = true
    showToast({ message: t('Shuffle is now enabled'), icon: ['fas', 'shuffle'] })
    shufflePlaylistItems()
  }
}

function toggleReversePlaylist() {
  isLoading.value = true
  showToast({ message: t('The playlist has been reversed'), icon: ['fas', 'right-left'] })

  reversePlaylist.value = !reversePlaylist.value
  persistReversePlaylistState()
  showReversedPlaylistItems()

  nextTick(() => {
    isLoading.value = false
  })
}

/** Shows the playlist in the order that `reversePlaylist` now asks for */
function showReversedPlaylistItems() {
  if (isUserPlaylist.value && selectedUserPlaylist.value != null) {
    // Sorted again, with the durations history has filled in since, like the media page orders it
    playlistItems.value = sortPlaylistItemsForDisplay(withPendingOrder(selectedUserPlaylist.value._id, toRaw(selectedUserPlaylist.value.videos)), appliedSortOrder.value)
  } else {
    // Create a new array to avoid changing array in data store state
    playlistItems.value = playlistItems.value.toReversed()
  }
}

function persistReversePlaylistState() {
  const key = playlistReverseStateKey.value
  if (key == null) { return }

  const updatedPlaylistReverseStates = { ...(playlistReverseStates.value ?? {}) }
  if (reversePlaylist.value) {
    updatedPlaylistReverseStates[key] = true
  } else {
    delete updatedPlaylistReverseStates[key]
  }

  store.dispatch('updatePlaylistReverseStates', updatedPlaylistReverseStates)
}

/**
 * @param {any[]} items
 */
function applyReversePlaylistState(items) {
  return reversePlaylist.value ? items.toReversed() : items
}

/** @param {'delete' | 'cancel' | null} option */
function handleRemoveWatchedVideosPromptAnswer(option) {
  showRemoveWatchedVideosPrompt.value = false
  if (option === 'delete' && selectedUserPlaylist.value != null) removeWatchedVideos(selectedUserPlaylist.value)
}

/**
 * @param {{ autoplay?: boolean }} [options] whether a restart of the current video should play it
 * @returns {string|null} the video ID it navigated to, or null when it did not navigate
 */
function playNextVideo({ autoplay = false } = {}) {
  if (isWaitingForNextVideo.value || currentVideoMayBeUnloaded.value) return null
  const videoIndex = videoIndexInPlaylistItems.value
  const targetVideoIndex = (videoIsNotPlaylistItem.value || videoIsLastPlaylistItem.value) ? 0 : videoIndex + 1

  const targetList = shuffleEnabled.value ? randomizedPlaylistItems.value : playlistItems.value

  const targetPlaylistItem = targetList[targetVideoIndex]

  if (!targetPlaylistItem?.videoId) {
    return null
  }

  const routerPushPayload = playlistItemRoute(targetPlaylistItem)
  const staysOnRoute = staysOnCurrentRoute(routerPushPayload)
  const navigate = () => {
    if (staysOnRoute) {
      emit('restart-current-video', autoplay)
      return
    }
    if (keepsCurrentMedia(routerPushPayload)) {
      router.push(routerPushPayload)
      emit('restart-current-video', autoplay)
      return
    }
    if (autoplay) requestPlaybackOnOtherPage(routerPushPayload)
    router.push(routerPushPayload)
  }

  if (shuffleEnabled.value) {
    let doShufflePlaylistItems = false

    if (videoIsLastPlaylistItem.value && !loopEnabled.value) {
      showToast({ message: t('The playlist has ended. Enable loop to continue playing'), icon: ['fas', 'retweet'] })
      return null
    }
    // loopEnabled = true. Elsewhere, as after the playing video was removed, the order continues.
    if (videoIsLastPlaylistItem.value) {
      doShufflePlaylistItems = true
    }

    navigate()

    showToast({ message: t('Playing Next Video'), icon: ['fas', 'forward-step'] })

    if (doShufflePlaylistItems && expectedAutoSkipItem === null) {
      shufflePlaylistItems()
    }
  } else {
    const stopDueToLoopDisabled = videoIsLastPlaylistItem.value && !loopEnabled.value

    if (stopDueToLoopDisabled) {
      showToast({ message: t('The playlist has ended. Enable loop to continue playing'), icon: ['fas', 'retweet'] })
      return null
    }

    navigate()
    showToast({ message: t('Playing Next Video'), icon: ['fas', 'forward-step'] })
  }
  return staysOnRoute ? null : targetPlaylistItem.videoId
}

/** @param {{ videoId: string, playlistItemId?: string }} item */
function playlistItemRoute(item) {
  // Media from other sites plays on its media page, which continues the playlist.
  if (isExternalMediaHistoryId(item.videoId)) {
    return {
      ...savedVideoRoute(item.videoId, { playlistId: props.playlistId, playlistType: props.playlistType, playlistItemId: item.playlistItemId }),
      ...(item.title ? { state: { tabTitle: item.title } } : {})
    }
  }
  const downloadId = navigationDownloadId(store.getters, item.videoId, props.downloadId)
  return {
    path: `/watch/${item.videoId}`,
    query: {
      playlistId: props.playlistId,
      playlistType: props.playlistType,
      playlistItemId: item.playlistItemId,
      // Without it, the watch view would find the first entry of a repeated video
      playlistItemIndex: remotePlaylistItemIndex(item) ?? undefined,
      ...(!isUserPlaylist.value && remotePlaylistSortOrder.value !== SORT_BY_VALUES.Custom
        ? { playlistSortOrder: remotePlaylistSortOrder.value }
        : {}),
      ...(downloadId ? { downloadId } : {})
    },
    // The tab shows the video's title until its page loads
    ...(item.title ? { state: { tabTitle: item.title } } : {})
  }
}

/** Where autoplay would continue after the current video, or null at the end of the playlist */
function getNextVideoRoute() {
  return shouldStopDueToPlaylistEnd.value || !nextVideo.value?.videoId ? null : playlistItemRoute(nextVideo.value)
}

/**
 * Looping a single-item playlist can keep the current route, where a push loads
 * nothing. The watch view also ignores a change that only drops the timestamp.
 * @param {ReturnType<typeof playlistItemRoute>} route
 */
function staysOnCurrentRoute(route) {
  const withoutTimestamp = ({ path, query }) => router.resolve({ path, query: { ...query, timestamp: undefined } }).fullPath
  return withoutTimestamp(router.resolve(route)) === withoutTimestamp(router.currentRoute.value)
}

/**
 * Another entry of the playing media, as when a playlist lists a file twice in a
 * row, opens on the media page, which keeps the media loaded and so restarts it.
 * @param {ReturnType<typeof playlistItemRoute>} route
 */
function keepsCurrentMedia(route) {
  const current = router.currentRoute.value
  return route.path === '/external-media' && current.path === '/external-media' && route.query?.url === current.query.url
}

/**
 * Like queued media, an entry that plays on another page than the playing one
 * starts once its page opens: the media page of an entry from another site, or
 * the watch page that the media page opens. The watch page starts its own next
 * video itself.
 * @param {ReturnType<typeof playlistItemRoute>} route
 */
function requestPlaybackOnOtherPage(route) {
  if (route.path === '/external-media' || router.currentRoute.value.path === '/external-media') {
    requestQueuedPlayback(tabId, router.resolve(route).fullPath)
  }
}

/**
 * @param {{ autoplay?: boolean }} [options] whether to start the previous entry, which manual skips only do while one plays
 * @returns {string|null} the video ID it navigated to, or null when it did not navigate
 */
function playPreviousVideo({ autoplay = false } = {}) {
  if (currentVideoMayBeUnloaded.value) return null
  // At the start of the playlist there is nothing to go back to, unless loop wraps us around
  if (!canPlayPreviousVideo.value) {
    showToast({ message: t('The playlist is at the beginning. Enable loop to continue playing'), icon: ['fas', 'retweet'] })
    return null
  }

  const videoIndex = previousVideoSourceIndex.value

  // Wrap around to the end of the playlist only if there are no remaining earlier videos
  const targetVideoIndex = (videoIndex === 0 || videoIsNotPlaylistItem.value) ? playlistItems.value.length - 1 : videoIndex - 1

  const targetList = shuffleEnabled.value ? randomizedPlaylistItems.value : playlistItems.value

  const targetPlaylistItem = targetList[targetVideoIndex]

  if (!targetPlaylistItem?.videoId) {
    return null
  }

  showToast({ message: t('Playing Previous Video'), icon: ['fas', 'backward-step'] })

  const route = playlistItemRoute(targetPlaylistItem)
  // Like Next, restarting plays only when asked to, and else keeps the play state
  if (staysOnCurrentRoute(route)) {
    emit('restart-current-video', autoplay)
    return null
  }
  if (keepsCurrentMedia(route)) {
    router.push(route)
    emit('restart-current-video', autoplay)
    return targetPlaylistItem.videoId
  }
  if (autoplay) requestPlaybackOnOtherPage(route)
  router.push(route)
  return targetPlaylistItem.videoId
}

/**
 * YouTube playlists follow the channels' members-only settings
 * @param {object[]} videos
 */
function filterVisiblePlaylistVideos(videos) {
  const membersOnlyChannelIds = store.getters.getMembersOnlyChannelIdSet
  return videos.filter(video => !isVideoHiddenByPreferences(video, { membersOnlyChannelIds }))
}

/**
 * @param {object[]} items
 * @param {number} [offset]
 */
function parseVisibleLocalPlaylistVideos(items, offset = 0) {
  return filterVisiblePlaylistVideos(parseLocalPlaylistPage(items, offset))
}

/**
 * The visible videos of a remote playlist in the order its pages returned
 * them, see `appendPlaylistVideos`
 * @type {VideoData[]}
 */
let remotePlaylistVideosInLoadOrder = []

/**
 * Adds the visible videos of the next page. The list grows in place, as copying
 * it for every page would take quadratic time on long playlists. Sorting after
 * each page would reorder the list every time, so a sorted remote playlist
 * collects them in load order until the last one is in, or loading stops, and
 * sorts them all once. Sorting the shown list again would not work, as an
 * uploads list sorts oldest first by reversing its own order.
 * @param {object[]} newVideos
 * @param {boolean} hasMore
 */
function appendPlaylistVideos(newVideos, hasMore) {
  remotePlaylistVideosInLoadOrder.push(...newVideos)
  if (remotePlaylistSortOrder.value !== SORT_BY_VALUES.Custom) {
    if (hasMore) return
    newVideos = remotePlaylistVideosInLoadOrder.slice(playlistItems.value.length)
    if (newVideos.length === 0) return
    playlistItems.value = sortPlaylistItemsForDisplay(remotePlaylistVideosInLoadOrder, remotePlaylistSortOrder.value)
  } else if (newVideos.length === 0) {
    return
  } else if (reversePlaylist.value) {
    playlistItems.value = newVideos.toReversed().concat(playlistItems.value)
  } else {
    playlistItems.value.push(...newVideos)
    triggerRef(playlistItems)
  }
  if (!shuffleEnabled.value) return
  const order = randomizedPlaylistItems.value
  const start = findIndexOfCurrentVideoInPlaylist(order) + 1
  if (start === 0) {
    // The current video may be on this page; restart the order from it.
    shufflePlaylistItems()
    return
  }
  // Keep entries up to the current video and mix new ones into the unplayed rest.
  for (const video of newVideos) {
    const target = start + Math.floor(Math.random() * (order.length - start + 1))
    order.push(order[target] ?? video)
    order[target] = video
  }
  triggerRef(randomizedPlaylistItems)
}

/** @type {{ generation: number, loadNextPage: () => Promise<{ videos: object[], hasMore: boolean }>, errorMessage: string } | null} */
let playlistPageLoader = null

/**
 * @param {(() => Promise<{ videos: object[], hasMore: boolean }>) | null} loadNextPage
 * @param {string} [errorMessage]
 */
function setPlaylistPageLoader(loadNextPage, errorMessage = '') {
  playlistPageLoader = loadNextPage && { generation: playlistLoadGeneration, loadNextPage, errorMessage }
  remotePlaylistVideosInLoadOrder = []
  hasUnloadedPlaylistVideos.value = loadNextPage != null
  playlistContinuationFailed.value = false
}

// Requests later pages one at a time while `needsMorePlaylistVideos` holds.
async function continueLoadingPlaylistPages() {
  const loader = playlistPageLoader
  if (loader == null || loader.generation !== playlistLoadGeneration || isFetchingPlaylistContinuation.value) return

  isFetchingPlaylistContinuation.value = true
  try {
    while (needsMorePlaylistVideos.value) {
      const { videos, hasMore } = await loader.loadNextPage()
      if (loader.generation !== playlistLoadGeneration) return
      appendPlaylistVideos(videos, hasMore)
      hasUnloadedPlaylistVideos.value = hasMore
      // Measure the panel with the new videos before deciding on another page.
      await nextTick()
      if (loader.generation !== playlistLoadGeneration) return
      updatePlaylistPanelNearEnd()
    }
  } catch (err) {
    // Keep the pages already shown instead of replacing them through the fallback.
    if (loader.generation !== playlistLoadGeneration) return
    // Sort and show the pages that were waiting for the last one
    appendPlaylistVideos([], false)
    playlistContinuationFailed.value = true
    console.error(err)
    showApiErrorToast(loader.errorMessage, err)
  } finally {
    if (loader.generation === playlistLoadGeneration) isFetchingPlaylistContinuation.value = false
  }
}

/**
 * @param {import('youtubei.js').YT.Playlist | null} playlist the last loaded page
 * @param {string} [cachedContinuation] the next page of a playlist the Playlist page loaded
 * @param {number} [offset] the number of raw playlist entries before the next page
 */
function localPlaylistPageLoader(playlist, cachedContinuation, offset = 0) {
  return async () => {
    playlist = playlist == null
      ? await getLocalCachedFeedContinuation('playlist', cachedContinuation)
      : await getLocalPlaylistContinuation(playlist)
    if (playlist == null) return { videos: [], hasMore: false }
    const pageOffset = offset
    offset += playlist.items.length
    return { videos: parseInRequestLanguage(playlist, () => parseVisibleLocalPlaylistVideos(playlist.items, pageOffset)), hasMore: playlist.has_continuation }
  }
}

/**
 * Invidious pages overlap, so each later page adds only the videos not seen yet.
 * @param {string} playlistId
 * @param {object[]} loaded every video the instance returned so far
 * @param {{ videoCount: number, pageNumber: number }} position
 */
function invidiousPlaylistPageLoader(playlistId, loaded, { videoCount, pageNumber }) {
  return async () => {
    const page = await invidiousGetPlaylistInfo(playlistId, ++pageNumber)
    const merged = mergeInvidiousPlaylistVideos(loaded, page.videos)
    const videos = filterVisiblePlaylistVideos(merged.slice(loaded.length))
    loaded = merged
    return { videos, hasMore: hasMoreInvidiousPlaylistPages(videoCount, pageNumber, loaded.length, page.pageVideoCount) }
  }
}

/**
 * Sorts playlist items for playback and display, falling back to history
 * durations when sorting by length so the watch page matches the playlist page.
 * @param {VideoData[]} videos
 * @param {string} order
 */
function sortPlaylistItemsForDisplay(videos, order) {
  const items = isDurationSortOrder(order)
    ? fillMissingPlaylistVideoDurations(videos, toRaw(store.getters.getHistoryCacheById)).items
    : videos
  return isUserPlaylist.value
    ? getSortedPlaylistItems(items, order, locale.value, reversePlaylist.value)
    : getSortedRemotePlaylistItems(props.playlistId, items, order, locale.value, reversePlaylist.value)
}

/**
 * Orders the first videos of a remote playlist for display and keeps them in
 * load order for sorting again once later pages load.
 * @param {VideoData[]} videos
 */
function showFirstRemotePlaylistVideos(videos) {
  remotePlaylistVideosInLoadOrder = videos.slice()
  return remotePlaylistSortOrder.value === SORT_BY_VALUES.Custom
    ? applyReversePlaylistState(videos.slice())
    : sortPlaylistItemsForDisplay(videos, remotePlaylistSortOrder.value)
}

/**
 * @param {{ id: string, title: string, channelName: string, channelId: string, items: VideoData[], sortOrder?: string, continuationData: string | null, nextInvidiousPage?: number | null }} cachedPlaylist
 */
function loadCachedPlaylistInformation(cachedPlaylist) {
  getPlaylistInfoRun = true
  store.commit('setCachedPlaylist', { tabId: playlistCacheTabId, value: null })

  playlistTitle.value = cachedPlaylist.title
  playlistTotalVideoCount.value = cachedPlaylist.totalVideoCount
  channelName.value = cachedPlaylist.channelName
  channelId.value = cachedPlaylist.channelId
  remotePlaylistSortOrder.value = !isUserPlaylist.value && isPlaylistSortOrder(cachedPlaylist.sortOrder)
    ? cachedPlaylist.sortOrder
    : (!isUserPlaylist.value && isPlaylistSortOrder(props.playlistSortOrder) ? props.playlistSortOrder : SORT_BY_VALUES.Custom)

  const nextInvidiousPage = cachedPlaylist.nextInvidiousPage ?? null
  const videos = toRaw(cachedPlaylist.items).slice()
  if (nextInvidiousPage !== null) {
    setPlaylistPageLoader(invidiousPlaylistPageLoader(cachedPlaylist.id, videos, {
      videoCount: cachedPlaylist.totalVideoCount, pageNumber: nextInvidiousPage - 1,
    }), getInvidiousApiErrorMessage(backendPreference.value))
  } else if (process.env.SUPPORTS_LOCAL_API && cachedPlaylist.continuationData !== null) {
    // The local API caches continuations, including when it was the fallback
    setPlaylistPageLoader(
      localPlaylistPageLoader(null, cachedPlaylist.continuationData, cachedPlaylist.fetchedLocalPlaylistItemCount ?? videos.length),
      t('Local API Error (Click to copy)')
    )
  } else {
    setPlaylistPageLoader(null)
  }

  // Playback must not wait for later pages when the next video is already cached.
  // The page hands over its videos in load order, and a sort preference can
  // finish saving after the page cached its previous order, so sort them here.
  playlistItems.value = isUserPlaylist.value
    ? sortPlaylistItemsForDisplay(videos, appliedSortOrder.value)
    : showFirstRemotePlaylistVideos(videos)
  // Shuffle stays enabled across playlists, so rebuild the order from this one,
  // or keep the tab's order of a user playlist.
  if (shuffleEnabled.value) {
    if (isUserPlaylist.value) shuffleUserPlaylistItems()
    else shufflePlaylistItems()
  }
  isLoading.value = false

  return continueLoadingPlaylistPages()
}

async function getPlaylistInformationLocal() {
  const playlistId = props.playlistId
  const generation = playlistLoadGeneration
  isLoading.value = true

  try {
    const playlist = await requestLocalWithFallback({ backend: backendPreference.value, fallback: backendFallback.value }, undefined, signal => getLocalPlaylist(playlistId, signal))
    if (generation !== playlistLoadGeneration) return

    playlistTitle.value = playlist.info.title
    playlistTotalVideoCount.value = extractNumberFromString(playlist.info.total_items)
    channelName.value = getLocalPlaylistChannelName(playlist.info)
    channelId.value = playlist.info.author?.id

    setPlaylistPageLoader(playlist.has_continuation ? localPlaylistPageLoader(playlist, undefined, playlist.items.length) : null, t('Local API Error (Click to copy)'))

    // Show the first page right away; later pages load as playback approaches them.
    if (isPlaylistSortOrder(props.playlistSortOrder)) {
      remotePlaylistSortOrder.value = props.playlistSortOrder
    }
    const firstPageVideos = parseInRequestLanguage(playlist, () => parseVisibleLocalPlaylistVideos(playlist.items, 0))
    playlistItems.value = showFirstRemotePlaylistVideos(firstPageVideos)
    if (shuffleEnabled.value) shufflePlaylistItems()
    isLoading.value = false
  } catch (err) {
    if (generation !== playlistLoadGeneration) return
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      getPlaylistInformationInvidious()
    } else {
      isLoading.value = false
    }
    return
  }

  return continueLoadingPlaylistPages()
}

async function getPlaylistInformationInvidious() {
  const playlistId = props.playlistId
  const generation = playlistLoadGeneration
  isLoading.value = true

  try {
    const result = await invidiousGetPlaylistInfo(playlistId, undefined, invidiousFallbackSignal({ backend: backendPreference.value, fallback: backendFallback.value }))
    if (generation !== playlistLoadGeneration) return

    playlistTitle.value = result.title
    playlistTotalVideoCount.value = result.videoCount
    channelName.value = result.author
    channelId.value = result.authorId

    const position = { videoCount: result.videoCount, pageNumber: 1 }
    setPlaylistPageLoader(
      hasMoreInvidiousPlaylistPages(position.videoCount, position.pageNumber, result.videos.length, result.pageVideoCount)
        ? invidiousPlaylistPageLoader(playlistId, result.videos, position)
        : null,
      getInvidiousApiErrorMessage(backendPreference.value)
    )

    // Show the first page right away; later pages load as playback approaches them.
    if (isPlaylistSortOrder(props.playlistSortOrder)) {
      remotePlaylistSortOrder.value = props.playlistSortOrder
    }
    const firstPageVideos = filterVisiblePlaylistVideos(result.videos)
    playlistItems.value = showFirstRemotePlaylistVideos(firstPageVideos)
    if (shuffleEnabled.value) shufflePlaylistItems()
    isLoading.value = false
  } catch (err) {
    if (generation !== playlistLoadGeneration) return
    console.error(err)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)
    if (process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backendPreference.value) && backendFallback.value) {
      showInvidiousFallbackToast(backendPreference.value)
      getPlaylistInformationLocal()
    } else {
      isLoading.value = false
    }
    return
  }

  return continueLoadingPlaylistPages()
}

function parseUserPlaylist(playlist) {
  playlistTitle.value = playlist.playlistName
  // A YouTube playlist shown before must not count this one's videos as unavailable
  // Raw, as sorting and searching thousands of videos through reactive proxies is many times slower
  const videos = toRaw(playlist.videos)
  playlistTotalVideoCount.value = videos.length
  channelName.value = ''
  channelId.value = ''

  const isCurrentVideoInParsedPlaylist = findIndexOfCurrentVideoInPlaylist(videos) !== -1
  if (!isCurrentVideoInParsedPlaylist) {
    // grab 2nd video if the 1st one is current & deleted
    // or the prior video in the order the playlist plays before the current video's deletion
    const order = shuffleEnabled.value ? randomizedPlaylistItems.value : playlistItems.value
    const targetVideoIndex = findIndexOfCurrentVideoInPlaylist(order) - 1
    prevVideoBeforeDeletion.value = targetVideoIndex >= 0 ? order[targetVideoIndex] : null
  }

  // Without undoing moves that are still being saved
  playlistItems.value = sortPlaylistItemsForDisplay(withPendingOrder(playlist._id, videos), appliedSortOrder.value)

  isLoading.value = false
}

function shufflePlaylistItems() {
  // Prevents the array from affecting the original object
  const items = playlistItems.value.slice()

  let cachedCurrentVideos

  if (currentVideo.value != null) {
    cachedCurrentVideos = items.splice(currentVideoIndexZeroBased.value, 1)
    // There is no else case
    // If current video is absent in (removed from) the playlist, nothing should be changed
  }

  shuffleItems(items)

  if (cachedCurrentVideos && cachedCurrentVideos.length > 0) {
    items.unshift(cachedCurrentVideos[0])
  }

  randomizedPlaylistItems.value = items
}

const playlistItemsWrapper = useTemplateRef('playlistItemsWrapper')
const playlistScroller = computed(() => playlistItemsWrapper.value?.$el ?? playlistItemsWrapper.value ?? null)

const {
  range: renderedRange,
  spaceBefore,
  spaceAfter,
  rememberedRowHeight,
  renderRow,
  renderVisibleRows,
  rowElement,
  rowElements,
  firstRow,
} = usePlaylistRowWindow({
  items: playlistItems,
  getKey: playlistItemKey,
  scroller: playlistScroller,
  rowSelector: '.playlistItem',
  currentIndex: () => currentVideoIndexZeroBased.value,
  // A drag only reaches the rendered rows, so it gets more of them.
  margin: () => canMoveVideos.value ? 500 : 100,
  isFrozen: () => isVideoDragging.value,
})

const renderedRows = computed(() => {
  const { start, end } = renderedRange.value
  // Metadata repairs edit the saved videos in place, which only the rendered rows follow
  return playlistItems.value.slice(start, end).map((item, offset) => ({
    item: isUserPlaylist.value ? reactive(item) : item,
    index: start + offset,
    height: rememberedRowHeight(start + offset),
  }))
})

/** The list's height from the panel's resize handle, shared by later playlists */
const listSize = usePanelSize('opentubex-playlist-panel-height')
let playlistItemsObserver = null
let playlistItemsResizeObserver = null
let playlistItemsClampFrame = null
let playlistItemsScrollListener = null

// Scrolling the list by hand offers a button back to the current video while
// it is out of view, until the button or a new current video centers it.
const {
  following: followingCurrentVideo,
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
} = usePlaybackFollow(playlistScroller)
const currentVideoInView = ref(true)
/** @type {IntersectionObserver | null} */
let currentVideoObserver = null
/** @type {Element | null} */
let observedCurrentVideoRow = null

const showJumpToCurrentVideo = computed(() => !followingCurrentVideo.value && !currentVideoInView.value &&
  !playlistCollapsed.value && playingVideoIndex.value >= 0)

function observeCurrentVideoRow() {
  // Unlike the current index, this skips the stand-in for a removed playing video.
  const row = rowElement(playingVideoIndex.value)
  if (row === observedCurrentVideoRow) return
  if (observedCurrentVideoRow) currentVideoObserver?.unobserve(observedCurrentVideoRow)
  observedCurrentVideoRow = row
  if (row) {
    currentVideoObserver?.observe(row)
  } else {
    // A row that is not rendered is far from the ones in view
    currentVideoInView.value = playingVideoIndex.value === -1
  }
}

watch([playingVideoIndex, renderedRange], () => observeCurrentVideoRow(), { flush: 'post' })

/** @param {boolean} hadFocus */
async function jumpToCurrentVideo(hadFocus) {
  followingCurrentVideo.value = true
  const index = playingVideoIndex.value
  renderRow(index)
  // Measure without the button's room below the last video.
  await nextTick()
  const row = rowElement(index)
  // Rows mounting on the way correct the offset, which would stop a smooth
  // scroll halfway, so jump like opening the video does.
  if (!row || !scrollToVideo(index)) return
  requestAnimationFrame(() => scrollToVideo(index))
  // The button goes away, so keep focus in the list rather than losing it to
  // the page. A distant row can still be a shell without focusable content.
  if (hadFocus) {
    const target = row.querySelector('a[href], button:not(:disabled), [tabindex="0"]')
    if (target) {
      target.focus({ preventScroll: true })
    } else {
      row.tabIndex = -1
      row.addEventListener('blur', () => row.removeAttribute('tabindex'), { once: true })
      row.focus({ preventScroll: true })
    }
  }
}

function stopObservingPlaylistItems() {
  playlistItemsObserver?.disconnect()
  playlistItemsObserver = null
  currentVideoObserver?.disconnect()
  currentVideoObserver = null
  observedCurrentVideoRow = null
  playlistItemsScrollListener?.abort()
  playlistItemsScrollListener = null
  playlistItemsResizeObserver?.disconnect()
  playlistItemsResizeObserver = null
  if (playlistItemsClampFrame !== null) {
    cancelAnimationFrame(playlistItemsClampFrame)
    playlistItemsClampFrame = null
  }
}

watch(playlistItemsWrapper, (wrapper) => {
  stopObservingPlaylistItems()
  const container = wrapper?.$el ?? wrapper
  if (container == null) {
    return
  }

  currentVideoObserver = new IntersectionObserver(entries => {
    const entry = entries.findLast(entry => entry.target === observedCurrentVideoRow)
    if (entry) currentVideoInView.value = entry.isIntersecting
  }, { root: container })
  observeCurrentVideoRow()

  let wasScrollContainer = getComputedStyle(container).overflowY !== 'visible'
  const scheduleClamp = () => {
    playlistItemsClampFrame ??= requestAnimationFrame(() => {
      playlistItemsClampFrame = null
      // The browser keeps the raw offset while a stacked fullscreen panel makes the
      // whole dock scroll, but rows above can be remeasured meanwhile.
      const scrollContainer = getComputedStyle(container).overflowY !== 'visible'
      if (scrollContainer && !wasScrollContainer && lastScrollPosition != null) {
        // The dock can have scrolled to other rows meanwhile
        const position = lastScrollPosition
        renderRow(position.index)
        nextTick(() => applyScrollPosition(container, position))
      } else if (!scrollContainer) {
        // The dock starts at its top, away from the rows that the list showed
        renderVisibleRows()
      }
      wasScrollContainer = scrollContainer
      clampOverlayScrollTop(
        container,
        [...container.querySelectorAll(':scope > :is(.playlistItem, .playlistItemsSpace)')].at(-1) ?? null
      )
      observeCurrentVideoRow()
      // Nothing is left to scroll away from, so there is nothing to jump back to.
      if (!followingCurrentVideo.value && isRendered(container) && container.clientHeight > 0 && !canScroll()) {
        followingCurrentVideo.value = true
      }
      if (needsInitialCenter.value && isRendered(container) && container.clientHeight > 0) {
        centerCurrentVideo()
      }
      updateScrollFade(container)
      updatePlaylistPanelNearEnd()
    })
  }
  playlistItemsScrollListener = new AbortController()
  container.addEventListener('scroll', updatePlaylistPanelNearEnd, { passive: true, signal: playlistItemsScrollListener.signal })
  container.addEventListener('scroll', () => updateScrollFade(container), { passive: true, signal: playlistItemsScrollListener.signal })
  container.addEventListener('scroll', rememberScrollPosition, { passive: true, signal: playlistItemsScrollListener.signal })
  // Windowed rows shrink to measured shells after layout changes without any
  // child list mutation, so watch each row's size as well as the viewport.
  const resizeObserver = playlistItemsResizeObserver = new ResizeObserver(scheduleClamp)
  resizeObserver.observe(container)
  for (const item of container.querySelectorAll(':scope > .playlistItem')) resizeObserver.observe(item)
  playlistItemsObserver = new MutationObserver(records => {
    for (const { addedNodes, removedNodes } of records) {
      for (const node of removedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) resizeObserver.unobserve(node)
      }
      for (const node of addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE && node.classList.contains('playlistItem')) resizeObserver.observe(node)
      }
    }
    scheduleClamp()
  })
  playlistItemsObserver.observe(container, { childList: true })
}, { flush: 'post' })

onBeforeUnmount(stopObservingPlaylistItems)

// Load later pages before the end of the panel scrolls into view.
function updatePlaylistPanelNearEnd() {
  const container = playlistItemsWrapper.value?.$el ?? playlistItemsWrapper.value
  playlistPanelNearEnd.value = canLoadMorePlaylistVideos.value && container != null && isRendered(container) && container.clientHeight > 0 &&
    container.scrollHeight - container.scrollTop - container.clientHeight < container.clientHeight * 2
}

function getScrollTop() {
  const container = playlistItemsWrapper.value?.$el ?? playlistItemsWrapper.value
  return container?.scrollTop ?? 0
}

/** @param {number} scrollTop */
function setScrollTop(scrollTop) {
  const container = playlistItemsWrapper.value?.$el ?? playlistItemsWrapper.value
  if (container != null) {
    container.scrollTop = scrollTop
  }
}

/** @param {number} scrollTop */
function restoreScrollTop(scrollTop) {
  nextTick(() => {
    requestAnimationFrame(() => {
      const container = playlistItemsWrapper.value?.$el ?? playlistItemsWrapper.value
      if (container != null) {
        restoreOverlayScrollTop(container, scrollTop)
      }
    })
  })
}

// Distant rows keep the heights they had in the previous layout until they are
// remeasured, so the same offset would show other rows after moving between the
// sidebar and the fullscreen dock. Keep the first visible row in place instead.
// Leaving fullscreen restyles the dock before it closes, so remember the row
// whenever the list scrolls rather than measuring it then.
/** @type {{ index: number, offset: number } | null} */
let lastScrollPosition = null

function rememberScrollPosition() {
  const container = playlistItemsWrapper.value?.$el ?? playlistItemsWrapper.value
  // A stacked fullscreen panel can make the whole dock scroll instead of the list.
  if (container != null && getComputedStyle(container).overflowY !== 'visible') {
    lastScrollPosition = measureScrollPosition()
  }
}

/**
 * Whether the list follows the playing video belongs to the position, so a
 * layout that was scrolled away from it offers the jump again when restored.
 *
 * @returns {{ index: number, offset: number, following: boolean } | null}
 */
function getScrollPosition() {
  const position = lastScrollPosition ?? measureScrollPosition()
  return position && { ...position, following: followingCurrentVideo.value }
}

function measureScrollPosition() {
  const container = playlistItemsWrapper.value?.$el ?? playlistItemsWrapper.value
  const rows = rowElements()
  if (rows.length === 0) return null
  // Layout offsets ignore the transforms of rows that are moving into place.
  // Overlay scrollbars keep the list positioned, so it is the rows' offset parent.
  const scrollTop = container.scrollTop
  let low = 0
  let high = rows.length - 1
  while (low < high) {
    const middle = (low + high) >> 1
    if (rows[middle].offsetTop + rows[middle].offsetHeight > scrollTop) high = middle
    else low = middle + 1
  }
  return { index: firstRow() + low, offset: rows[low].offsetTop - scrollTop }
}

/** @param {{ index: number, offset: number, following: boolean }} position */
function restoreScrollPosition(position) {
  // Before the offset, which can depend on the room kept for the jump button.
  followingCurrentVideo.value = position.following
  renderRow(position.index)
  nextTick(() => {
    requestAnimationFrame(() => {
      const container = playlistItemsWrapper.value?.$el ?? playlistItemsWrapper.value
      if (container == null) return
      applyScrollPosition(container, position)
      // Reordering the list in the other layout can leave a followed position
      // away from the playing video, which must offer the jump back to it.
      if (followingCurrentVideo.value && playingVideoIndex.value !== -1 && isRendered(container) && container.clientHeight > 0) {
        // Without a row, the video is far from the ones in view
        const rowBounds = rowElement(playingVideoIndex.value)?.getBoundingClientRect()
        const listBounds = container.getBoundingClientRect()
        if (!rowBounds || rowBounds.bottom <= listBounds.top || rowBounds.top >= listBounds.bottom) stopFollowing()
      }
    })
  })
}

/**
 * @param {HTMLElement} container
 * @param {{ index: number, offset: number }} position
 */
function applyScrollPosition(container, { index, offset }) {
  const row = rowElement(index)
  if (row != null) restoreOverlayScrollTop(container, row.offsetTop - offset)
}

/**
 * @param {number} index
 * @returns {boolean} whether the scroll could actually be applied. It cannot
 * when the list is hidden, such as in a background tab, which keeps its layout
 * without rendering it.
 */
function scrollToVideo(index) {
  const container = playlistItemsWrapper.value?.$el ?? playlistItemsWrapper.value

  if (container == null || !isRendered(container) || container.clientHeight === 0) {
    return false
  }

  const currentVideoItemEl = rowElement(index)

  if (currentVideoItemEl == null) {
    return false
  }

  const containerRect = container.getBoundingClientRect()
  const itemRect = currentVideoItemEl.getBoundingClientRect()
  const itemOffset = itemRect.top - containerRect.top - container.clientTop + container.scrollTop
  const centeredOffset = (container.clientHeight - itemRect.height) / 2

  restoreOverlayScrollTop(container, Math.max(0, itemOffset - centeredOffset))
  return true
}

function scrollToCurrentVideo() {
  return scrollToVideo(currentVideoIndexZeroBased.value)
}

function centerCurrentVideo() {
  // The list stays under a dragged row and centers once it is dropped
  if (isVideoDragging.value) {
    needsInitialCenter.value = true
    return
  }
  followingCurrentVideo.value = true
  renderRow(currentVideoIndexZeroBased.value)
  nextTick(() => {
    requestAnimationFrame(async () => {
      const item = rowElement(currentVideoIndexZeroBased.value)
      // Move transitions can temporarily place a newly visible row outside the list.
      await Promise.allSettled((item?.getAnimations() ?? []).map(animation => animation.finished))
      if (scrollToCurrentVideo()) {
        needsInitialCenter.value = false
        requestAnimationFrame(scrollToCurrentVideo)
      } else {
        // Retry once the tab or phone panel becomes visible.
        needsInitialCenter.value = true
      }
    })
  })
}

watch(isVideoDragging, dragging => {
  if (dragging) return
  if (needsInitialCenter.value) centerCurrentVideo()
  else renderVisibleRows()
}, { flush: 'post' })

function pausePlayer() {
  emit('pause-player')
}

const playlistProgressBar = useTemplateRef('playlistProgressBar')
const progressBarPreview = useTemplateRef('progressBarPreview')

/**
 * @param {MouseEvent} event
 */
function updateProgressBarPreview(event) {
  if (!showProgressBarPreview.value) return
  previewPointerClientX = event.clientX
  if (previewAnimationFrame !== null) return
  previewAnimationFrame = requestAnimationFrame(renderProgressBarPreview)
}

async function renderProgressBarPreview() {
  previewAnimationFrame = null
  if (!showProgressBarPreview.value || !playlistProgressBar.value) return

  const rect = playlistProgressBar.value.getBoundingClientRect()
  const clientX = previewPointerClientX
  const mouseX = clientX - rect.left
  const progressBarWidth = rect.width
  const percentage = Math.max(0, Math.min(100, (mouseX / progressBarWidth) * 100))

  previewVideoIndex.value = Math.max(1, Math.min(playlistVideoCount.value, Math.ceil((percentage / 100) * playlistVideoCount.value)))
  await nextTick()
  if (!showProgressBarPreview.value || !playlistProgressBar.value) return

  const boundary = playlistProgressBar.value.closest('.watchVideoPlaylist')
  if (boundary && progressBarPreview.value) {
    const boundaryRect = boundary.getBoundingClientRect()
    const margin = 8
    const availableWidth = Math.max(0, boundaryRect.width - (margin * 2))
    const maxInlineSize = `${availableWidth}px`
    if (progressBarPreview.value.style.getPropertyValue?.('--playlist-preview-max-inline-size') !== maxInlineSize) {
      progressBarPreview.value.style.setProperty('--playlist-preview-max-inline-size', maxInlineSize)
    }
    const previewWidth = Math.min(progressBarPreview.value.offsetWidth, availableWidth)
    const minimumViewportLeft = boundaryRect.left + margin
    const maximumViewportLeft = boundaryRect.right - margin - previewWidth
    const centeredViewportLeft = clientX - (previewWidth / 2)
    const viewportLeft = Math.max(
      minimumViewportLeft,
      Math.min(maximumViewportLeft, centeredViewportLeft)
    )
    previewPositionPixels.value = viewportLeft - rect.left
  }
}

watch(showProgressBarPreview, shown => {
  if (!shown) cancelProgressBarPreview()
})

function cancelProgressBarPreview() {
  if (previewAnimationFrame !== null) cancelAnimationFrame(previewAnimationFrame)
  previewAnimationFrame = null
}

onBeforeUnmount(cancelProgressBarPreview)

/**
 * @param {PointerEvent} event
 */
function handleProgressBarClick(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  const clickX = event.clientX - rect.left
  const progressBarWidth = rect.width
  const clickPercentage = clickX / progressBarWidth

  const targetVideoIndex = Math.max(1, Math.min(playlistVideoCount.value, Math.ceil(clickPercentage * playlistVideoCount.value)))
  const targetArrayIndex = playlistArrayIndex(targetVideoIndex - 1)

  if (targetArrayIndex >= 0 && targetArrayIndex < playlistItems.value.length) {
    pendingProgressBarIndex = null
    // Stop loading towards an unloaded video chosen before.
    requestedPlaylistVideoCount.value = 0
    scrollToTarget(targetArrayIndex)
  } else {
    // Load the pages up to the chosen video, then show it.
    pendingProgressBarIndex = targetVideoIndex - 1
    requestedPlaylistVideoCount.value = targetVideoIndex
  }
}

/**
 * The index in the loaded videos of a position in the whole playlist. Reversed
 * playlists add later pages at the start, so their loaded videos fill its end.
 * @param {number} position
 */
function playlistArrayIndex(position) {
  return reversePlaylist.value ? position - (playlistVideoCount.value - playlistItems.value.length) : position
}

watch([() => playlistItems.value.length, canLoadMorePlaylistVideos], ([length, canLoadMore]) => {
  if (pendingProgressBarIndex === null) return
  const arrayIndex = playlistArrayIndex(pendingProgressBarIndex)
  if ((arrayIndex < 0 || arrayIndex >= length) && canLoadMore) return
  // Hidden or unavailable videos can leave the playlist shorter than its total.
  const index = Math.max(0, Math.min(arrayIndex, length - 1))
  pendingProgressBarIndex = null
  scrollToTarget(index)
}, { flush: 'post' })

/** @param {number} index */
function scrollToTarget(index) {
  scrollTargetIndex.value = index
  // Like scrolling by hand, this can leave the current video out of view.
  stopFollowing()
  renderRow(index)
  nextTick(() => {
    requestAnimationFrame(() => {
      scrollToVideo(index)
      requestAnimationFrame(() => scrollToVideo(index))
    })
  })
}

const videoIsLastInInPlaylistItems = computed(() => {
  if (shuffleEnabled.value) {
    return videoIndexInPlaylistItems.value === randomizedPlaylistItems.value.length - 1
  } else {
    return videoIndexInPlaylistItems.value === playlistItems.value.length - 1
  }
})

const shouldStopDueToPlaylistEnd = computed(() => {
  // Loop enabled = should not stop
  return videoIsLastInInPlaylistItems.value && !loopEnabled.value && !canLoadMorePlaylistVideos.value
})

/**
 * Index that `playPreviousVideo` steps back from.
 *
 * When the current video being watched in the playlist is deleted,
 * the previous video in the order the playlist plays stands in for the "current" one.
 * So if we want to play the previous video, in this case,
 * we actually want to play that stand-in video.
 */
const previousVideoSourceIndex = computed(() => {
  const videoIndex = videoIndexInPlaylistItems.value

  return prevVideoBeforeDeletion.value ? videoIndex + 1 : videoIndex
})

const skipAvailability = computed(() => {
  if (currentVideoMayBeUnloaded.value) return { canPlayNext: false, canPlayPrevious: false }
  const items = shuffleEnabled.value ? randomizedPlaylistItems.value : playlistItems.value

  return getPlaylistSkipAvailability({
    itemCount: items.length,
    currentIndex: videoIndexInPlaylistItems.value,
    loopEnabled: loopEnabled.value && !canLoadMorePlaylistVideos.value,
    previousVideoSourceIndex: previousVideoSourceIndex.value
  })
})

const canPlayNextVideo = computed(() => skipAvailability.value.canPlayNext)

const canPlayPreviousVideo = computed(() => skipAvailability.value.canPlayPrevious)

/** The key of the entry to skip to from an unavailable one, or null if none is left to try. */
function getUnavailableSkipKey() {
  if (!canPlayNextVideo.value) return null
  const currentKey = currentItemKey.value
  const nextKey = playlistItemKey(nextVideo.value)
  return nextKey && nextKey !== currentKey && !skippedUnavailableItems.has(currentKey) &&
    !skippedUnavailableItems.has(nextKey)
    ? nextKey
    : null
}

/** Whether an unavailable video gets skipped, now or once the rest of the playlist has loaded. */
function maySkipUnavailableVideo() {
  return isLoading.value || canLoadMorePlaylistVideos.value || getUnavailableSkipKey() !== null
}

watch(
  [() => props.autoSkipUnavailable, isLoading, () => props.watchViewLoading, nextVideo, canPlayNextVideo],
  ([shouldSkip, playlistLoading, watchViewLoading]) => {
    if (!shouldSkip || playlistLoading || watchViewLoading) return

    const currentKey = currentItemKey.value
    const nextKey = getUnavailableSkipKey()
    if (nextKey === null) return

    skippedUnavailableItems.add(currentKey)
    expectedAutoSkipItem = nextKey
    // An entry from another site starts on its media page, which needs to know.
    const nextVideoId = playNextVideo({ autoplay: props.autoplaySkippedUnavailable })
    if (nextVideoId) emit('unavailable-video-skipped', nextVideoId)
  },
  { flush: 'post' }
)

// The watch view owns the skip actions, as it also knows about the watch queue
watch([canPlayNextVideo, canPlayPreviousVideo], ([canPlayNext, canPlayPrevious]) => {
  emit('skip-availability-change', { canPlayNext, canPlayPrevious })
}, { immediate: true })

defineExpose({
  centerCurrentVideo,
  getScrollPosition,
  restoreScrollPosition,
  setScrollTop,
  playNextVideo,
  getNextVideoRoute,
  resetUnavailableSkipChain,
  maySkipUnavailableVideo,
  playPreviousVideo,
  nextVideo,
  shouldStopDueToPlaylistEnd,
  isFetchingPlaylistContinuation,
  isWaitingForNextVideo,
  getPlayingItem: () => playlistItems.value[playingVideoIndex.value] ?? null,
  isSameEntry: (first, second) => playlistItemKey(first) === playlistItemKey(second),
  isRoutedEntry: item => playlistItemKey(item) === currentItemKey.value,
  getState: () => ({
    index: reversePlaylist.value
      ? playlistItems.value.length - currentVideoIndexOneBased.value
      : currentVideoIndexZeroBased.value,
    reverse: reversePlaylist.value,
    shuffle: shuffleEnabled.value,
    loop: loopEnabled.value
  })
})
</script>

<style scoped src="./WatchVideoPlaylist.css" />
