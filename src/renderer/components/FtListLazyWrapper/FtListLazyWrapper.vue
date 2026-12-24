<template>
  <div
    v-if="showResult"
    ref="shell"
    v-first-visible="(windowed && !deferWindowing) || windowItemObserved || visible ? false : onFirstVisible"
    :style="!visible && shellHeight ? { blockSize: `${shellHeight}px` } : undefined"
    :class="{
      grid: layout === 'grid',
      list: layout === 'list',
      thumbnailRow: finalDataType === 'video' || finalDataType === 'shortVideo' || finalDataType === 'playlist',
      channelRow: finalDataType === 'channel',
      draggable: isDraggable,
    }"
    :data-playlist-drag-item="isDraggable ? '' : null"
    :data-video-id="videoData.videoId"
    :data-playlist-item-id="videoData.playlistItemId"
    @keydown="isDraggable && moveWithKeyboard($event, videoData)"
    @focusin="revealNeighbors"
  >
    <template
      v-if="visible"
    >
      <component
        :is="blurBlockedItems ? FtBlockedItem : UnwrappedItem"
        v-bind="blurBlockedItems ? { blocked, revealKey: blockedRevealKey } : null"
      >
        <FtListFeedItem
          v-if="externalMediaItem"
          :data="externalMediaItem"
          :layout="layout"
          :avatar="displayedData.authorThumbnail ?? null"
          :seen-actions="false"
          :show-watched-style="playlistId ? true : showWatchedStyleInHistory"
          :exact-dates="!playlistId"
          :appearance="appearance"
          :playlist-id="playlistId"
          :playlist-type="playlistType"
          :playlist-item-id="playlistItemId ?? displayedData.playlistItemId ?? null"
          :always-show-add-to-playlist-button="alwaysShowAddToPlaylistButton"
          :quick-bookmark-button-enabled="quickBookmarkButtonEnabled"
          :can-move-video-up="canMoveVideoUp"
          :can-move-video-down="canMoveVideoDown"
          :can-remove-from-playlist="canRemoveFromPlaylist"
          :show-grab-bar="showGrabBar && layout === 'grid'"
          :grab-bar-enabled="isDraggable && layout === 'grid'"
          @move-video-up="moveVideoUp"
          @move-video-down="moveVideoDown"
          @move-video-to-the-top="moveVideoToTheTop"
          @move-video-to-the-bottom="moveVideoToTheBottom"
          @remove-from-playlist="removeFromPlaylist"
        />
        <FtListVideo
          v-else-if="finalDataType === 'video' || finalDataType === 'shortVideo'"
          :appearance="appearance"
          :data="displayedData"
          :playlist-id="playlistId"
          :playlist-type="playlistType"
          :playlist-item-id="playlistItemId"
          :show-video-with-last-viewed-playlist="showVideoWithLastViewedPlaylist"
          :show-watched-style-in-history="showWatchedStyleInHistory"
          :always-show-add-to-playlist-button="alwaysShowAddToPlaylistButton"
          :quick-bookmark-button-enabled="quickBookmarkButtonEnabled"
          :can-move-video-up="canMoveVideoUp"
          :can-move-video-down="canMoveVideoDown"
          :can-remove-from-playlist="canRemoveFromPlaylist"
          :can-hide-video="useVideosHidden"
          :force-list-type="layout"
          :show-grab-bar="showGrabBar && layout === 'grid'"
          :grab-bar-enabled="isDraggable && layout === 'grid'"
          @move-video-up="moveVideoUp"
          @move-video-down="moveVideoDown"
          @move-video-to-the-top="moveVideoToTheTop"
          @move-video-to-the-bottom="moveVideoToTheBottom"
          @remove-from-playlist="removeFromPlaylist"
        />
        <FtListChannel
          v-else-if="finalDataType === 'channel'"
          :appearance="appearance"
          :data="displayedData"
        />
        <FtListPlaylist
          v-else-if="finalDataType === 'playlist'"
          :appearance="appearance"
          :data="displayedData"
          :search-query-text="searchQueryText"
          :show-grab-bar="isDraggable"
        />
        <FtCommunityPost
          v-else-if="finalDataType === 'community'"
          :hide-forbidden-titles="hideForbiddenTitles"
          :appearance="appearance"
          :data="displayedData"
        />
        <FtListHashtag
          v-else-if="data.type === 'hashtag'"
          :appearance="appearance"
          :data="displayedData"
        />
      </component>
    </template>
  </div>
</template>

<script setup>
import { computed, effectScope, onBeforeUnmount, reactive, ref, useAttrs, useTemplateRef, watch } from 'vue'
import {
  getRememberedListItemHeight,
  observeWindowedListItem,
  remeasureAllWindowedLists,
  rememberListItemHeight,
  WINDOWED_LIST_OVERSCAN_PX
} from '../../helpers/windowedList.js'
import { revealFirstVisible, vFirstVisible } from '../../helpers/firstVisible'

import { usePlaylistDrag } from '../../composables/usePlaylistDrag'
import { useBrowsingSuspension } from '../../composables/useBrowsingSuspension'

import FtBlockedItem from '../FtBlockedItem/FtBlockedItem.vue'
import FtListVideo from '../FtListVideo/FtListVideo.vue'
import FtListFeedItem from '../FtListFeedItem/FtListFeedItem.vue'
import {
  FtCommunityPost,
  FtListChannel,
  FtListHashtag,
  FtListPlaylist,
} from './lazyListComponents'

import store from '../../store/index'
import { isOnAiSlopList } from '../../helpers/aiSlopList'
import { isVideoHiddenByPreferences } from '../../helpers/subscriptionFilters'
import { externalMediaHistoryItem, isExternalMediaHistoryId } from '../../helpers/externalMediaHistory'

// Functional pass-through avoids mounting a full FtBlockedItem component
// instance on every card when blocked items are not blurred. While they are,
// FtBlockedItem stays mounted to cover items that become blocked again.
const UnwrappedItem = (_props, { slots }) => slots.default?.()
UnwrappedItem.inheritAttrs = false

const props = defineProps({
  dataOverrides: {
    type: Object,
    default: null
  },
  data: {
    type: Object,
    required: true
  },
  dataType: {
    type: String,
    default: null,
  },
  appearance: {
    type: String,
    required: true
  },
  firstScreen: {
    type: Boolean,
    required: true
  },
  layout: {
    type: String,
    default: 'grid'
  },
  showVideoWithLastViewedPlaylist: {
    type: Boolean,
    default: false
  },
  showWatchedStyleInHistory: {
    type: Boolean,
    default: false,
  },
  useChannelsHiddenPreference: {
    type: Boolean,
    default: true,
  },
  /** Applies the hidden videos where the hidden channels don't apply */
  useVideosHiddenPreference: {
    type: Boolean,
    default: false,
  },
  useHideUpcomingPremieresPreference: {
    type: Boolean,
    default: true,
  },
  hideForbiddenTitles: {
    type: Boolean,
    default: true
  },
  hideMembersOnly: {
    type: Boolean,
    default: true
  },
  searchQueryText: {
    type: String,
    required: false,
    default: '',
  },
  playlistId: {
    type: String,
    default: null
  },
  playlistType: {
    type: String,
    default: null
  },
  playlistItemId: {
    type: String,
    default: null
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
  isVideoDragging: {
    type: Boolean,
    default: false,
  },
  videoDraggingPossible: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits([
  'move-video-down',
  'move-video-up',
  'move-video-to-the-top',
  'move-video-to-the-bottom',
  'remove-from-playlist'
])

const inUserPlaylist = props.playlistType === 'user'
// Playlist cards reorder with the same events, keyed by their playlist ID.
const isPlaylistCard = (props.data.type ?? props.dataType) === 'playlist'
const showGrabBar = computed(() => (inUserPlaylist || isPlaylistCard) && props.videoDraggingPossible)
const isDraggable = computed(() => showGrabBar.value && (props.canMoveVideoUp || props.canMoveVideoDown))
// The list drags its items with useGridReorder; items only take keyboard moves here.
const { moveWithKeyboard } = usePlaylistDrag(emit)

/** @type {import('vue').ComputedRef<'video' | 'shortVideo' | 'channel' | 'playlist' | 'community'>} */
const finalDataType = computed(() => {
  return props.data.type ?? props.dataType
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideLiveStreams = computed(() => {
  return store.getters.getHideLiveStreams
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideUpcomingPremieres = computed(() => {
  if (!props.useHideUpcomingPremieresPreference) { return false }

  return store.getters.getHideUpcomingPremieres
})

const EMPTY_SET = new Set()

/** Lists keep block list matches and blur them instead of removing them */
const blurBlockedItems = computed(() => store.getters.getBlurBlockedItemsActive)

/** @type {import('vue').ComputedRef<Set<string>>} */
const channelsHiddenNames = computed(() => {
  // Some component users like channel view will have this disabled
  if (!props.useChannelsHiddenPreference) { return EMPTY_SET }

  return store.getters.getActiveChannelsHiddenNames
})

/** Hidden videos apply where hidden channels do, and in subscription feeds */
const useVideosHidden = computed(() => props.useChannelsHiddenPreference || props.useVideosHiddenPreference)

/** @type {import('vue').ComputedRef<Set<string>>} */
const hiddenVideoIds = computed(() => {
  if (!useVideosHidden.value) { return EMPTY_SET }

  return store.getters.getActiveVideosHiddenIds
})

/** @type {import('vue').ComputedRef<Set<string>>} */
const aiSlopChannels = computed(() => {
  if (!props.useChannelsHiddenPreference) { return EMPTY_SET }

  return store.getters.getAiSlopBlockedChannels
})

/** @type {import('vue').ComputedRef<string[]>} */
const forbiddenTitles = computed(() => {
  if (!props.hideForbiddenTitles) { return [] }
  return store.getters.getActiveForbiddenTitles
})

/**
 * @param {{
 *   hiddenChannelNames: Set<string>,
 *   hiddenVideoIds: Set<string>,
 *   forbiddenTitles: string[],
 *   otherFilters: boolean,
 * }} filters `otherFilters` adds the filters that always remove items
 */
function isHidden({ hiddenChannelNames, hiddenVideoIds, forbiddenTitles, otherFilters }) {
  const dataType = finalDataType.value

  if (dataType === 'video' || dataType === 'shortVideo') {
    return isVideoHiddenByPreferences(props.data, {
      hideLiveStreams: otherFilters && hideLiveStreams.value,
      hideUpcomingPremieres: otherFilters && hideUpcomingPremieres.value,
      hiddenChannelNames,
      hiddenVideoIds,
      aiSlopChannels: otherFilters ? aiSlopChannels.value : EMPTY_SET,
      forbiddenTitles,
      membersOnlyChannelIds: otherFilters && props.hideMembersOnly ? store.getters.getMembersOnlyChannelIdSet : null
    })
  } else if (dataType === 'channel') {
    const attrsToCheck = [
      // Local API
      props.data.id,
      props.data.name,
      // Invidious API
      // https://docs.invidious.io/api/common_types/#channelobject
      props.data.author,
      props.data.authorId,
    ]

    const lowerCaseName = props.data.name?.toLowerCase()

    // hide channels by author
    return attrsToCheck.some(a => a != null && hiddenChannelNames.has(a)) ||
      (otherFilters && isOnAiSlopList(aiSlopChannels.value, { authorId: props.data.id ?? props.data.authorId })) ||
      (lowerCaseName != null && forbiddenTitles.some((text) => lowerCaseName.includes(text)))
  } else if (dataType === 'playlist') {
    const lowerCaseTitle = props.data.title?.toLowerCase()
    const lowerCaseChannelName = props.data.channelName?.toLowerCase()

    if ((lowerCaseTitle != null && forbiddenTitles.some((text) => lowerCaseTitle.includes(text))) ||
      (lowerCaseChannelName != null && forbiddenTitles.some((text) => lowerCaseChannelName.includes(text)))) {
      return true
    }

    const attrsToCheck = [
      // Local API
      props.data.channelId,
      props.data.channelName,
      // Invidious API
      // https://docs.invidious.io/api/common_types/#playlistobject
      props.data.author,
      props.data.authorId,
    ]

    // hide playlists by author
    return attrsToCheck.some(a => a != null && hiddenChannelNames.has(a))
  }
  return false
}

const showResult = computed(() => {
  if (!finalDataType.value) {
    return false
  }

  return !isHidden({
    hiddenChannelNames: blurBlockedItems.value ? EMPTY_SET : channelsHiddenNames.value,
    hiddenVideoIds: blurBlockedItems.value ? EMPTY_SET : hiddenVideoIds.value,
    forbiddenTitles: blurBlockedItems.value ? [] : forbiddenTitles.value,
    otherFilters: true,
  })
})

const blocked = computed(() => {
  if (!blurBlockedItems.value) {
    return false
  }

  // Feeds remove posts by blocked authors themselves when blocked items are hidden
  if (finalDataType.value === 'community') {
    const lowerCaseAuthor = props.data.author?.toLowerCase()
    return lowerCaseAuthor != null && forbiddenTitles.value.some((text) => lowerCaseAuthor.includes(text))
  }

  return isHidden({
    hiddenChannelNames: channelsHiddenNames.value,
    hiddenVideoIds: hiddenVideoIds.value,
    forbiddenTitles: forbiddenTitles.value,
    otherFilters: false,
  })
})

const blockedRevealKey = computed(() => {
  const data = props.data
  return data.videoId ?? data.playlistId ?? data.postId ?? data.id ?? data.authorId ?? null
})

const visible = ref(props.firstScreen)
// Evaluate only when the card mounts. Metadata edits remain reactive without
// copying every cached entry before pagination or lazy rendering.
const displayedData = computed(() => props.dataOverrides
  ? { ...reactive(props.data), ...props.dataOverrides }
  : props.data)
// History records of media from other sites play on the external media page.
const externalMediaItem = computed(() => finalDataType.value === 'video' && isExternalMediaHistoryId(displayedData.value.videoId)
  ? externalMediaHistoryItem(displayedData.value)
  : null)
// Community cards contain expandable text/media whose local state must survive scrolling.
const windowed = process.env.IS_NATIVE && finalDataType.value !== 'community'
const deferWindowing = process.env.IS_ELECTRON
const shell = useTemplateRef('shell')
// Lists key their rows so a row rendered on an earlier visit keeps its height.
const itemKey = useAttrs()['data-feed-item-key']
const heightKey = computed(() => itemKey == null ? null : `${props.layout}:${props.appearance}:${itemKey}`)
const shellHeight = ref(heightKey.value === null ? 0 : getRememberedListItemHeight(heightKey.value))
// A row that has not rendered yet keeps a height measured in the previous
// layout or appearance, so it takes the one remembered for the new key.
watch(heightKey, key => {
  if (!visible.value) shellHeight.value = key === null ? 0 : getRememberedListItemHeight(key)
})
onBeforeUnmount(() => {
  // Skip rows that never rendered, whose shell only has its minimum height.
  if (heightKey.value === null || (!visible.value && !shellHeight.value)) return
  // Prefer a height measured earlier. A filter removing many rows unmounts them
  // one by one, and reading each box after the previous removal forces a layout.
  const height = windowItem?.measuredHeight() ||
    (visible.value ? shell.value?.getBoundingClientRect().height : shellHeight.value)
  if (height > 0) rememberListItemHeight(heightKey.value, height)
})
const windowItemObserved = ref(false)
let windowItem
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
      isProtected: (reportBounds = null) => {
        let nearViewport = false
        if (deferWindowing) {
          if (!element.isConnected) return true
          // KeepAlive can report an old intersection as a feed tab reattaches.
          const bounds = element.getBoundingClientRect()
          reportBounds?.(bounds)
          nearViewport = bounds.bottom > -WINDOWED_LIST_OVERSCAN_PX &&
            bounds.top < window.innerHeight + WINDOWED_LIST_OVERSCAN_PX
        }
        return nearViewport || props.isVideoDragging ||
          element.contains(document.activeElement) ||
          !!element.querySelector('[aria-expanded="true"], [role="dialog"], [contenteditable="true"]')
      },
      suspended: isSuspended(),
    })
    windowItemObserved.value = true
  }
  watch(shell, element => {
    windowItem?.dispose()
    windowItem = null
    windowItemObserved.value = false
    if (element && (!deferWindowing || visible.value)) startWindowing(element)
  }, { flush: 'post' })
  if (deferWindowing) {
    watch(visible, isVisible => {
      if (isVisible && shell.value && !windowItem) startWindowing(shell.value)
    }, { flush: 'post' })
  }
  watch(() => [props.data, props.layout, props.appearance], () => windowItem?.refresh(), { flush: 'post' })
  ensureTypographyRemeasureWatch()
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

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function removeFromPlaylist(videoId, playlistItemId) {
  emit('remove-from-playlist', videoId, playlistItemId)
}

/** @import { VideoData } from '../../helpers/dragAndDrop' */

/** @type {VideoData} */
const videoData = isPlaylistCard
  ? { videoId: props.data._id ?? props.data.playlistId, playlistItemId: props.data._id ?? props.data.playlistId }
  : { videoId: props.data.videoId, playlistItemId: props.playlistItemId }

</script>

<script>
let typographyRemeasureWatched = false
function ensureTypographyRemeasureWatch() {
  if (typographyRemeasureWatched || typeof store.watch !== 'function') return
  typographyRemeasureWatched = true
  // One shared watcher replaces a per-row watcher on every feed card shell. Its
  // detached scope keeps it running after the row that created it unmounts.
  effectScope(true).run(() => store.watch(
    (_state, getters) => [getters.getTitleLineLimit, getters.getFontSize, getters.getAppFont],
    () => remeasureAllWindowedLists(),
    { flush: 'post' }
  ))
}
</script>

<style scoped src="./FtListLazyWrapper.css" />
