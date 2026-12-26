<template>
  <FtAutoGrid
    :appear="appear"
    :grid="effectiveDisplayValue !== 'list'"
    :item-count="data.length"
    :item-keys="resultKeys"
    :youtube-style-shorts="youtubeStyleShorts"
    :disable-move-transition="disableMoveTransition"
  >
    <FtListLazyWrapper
      v-for="(result, index) in data"
      :key="resultKeys[index]"
      :data-feed-item-key="resultKeys[index]"
      :appearance="youtubeStyleShorts ? 'youtubeShort' : 'result'"
      :data="reactive(result)"
      :data-overrides="dataOverrides"
      :data-type="dataType || result.type"
      :first-screen="index < firstScreenItemCount"
      :layout="effectiveDisplayValue"
      :show-video-with-last-viewed-playlist="showVideoWithLastViewedPlaylist"
      :show-watched-style-in-history="showWatchedStyleInHistory"
      :use-channels-hidden-preference="useChannelsHiddenPreference"
      :use-videos-hidden-preference="useVideosHiddenPreference"
      :use-hide-upcoming-premieres-preference="useHideUpcomingPremieresPreference"
      :hide-forbidden-titles="hideForbiddenTitles"
      :hide-members-only="hideMembersOnly"
      :always-show-add-to-playlist-button="alwaysShowAddToPlaylistButton"
      :quick-bookmark-button-enabled="quickBookmarkButtonEnabled"
      :can-move-video-up="canMoveVideoUp && index > 0"
      :can-move-video-down="canMoveVideoDown && index < playlistItemsLength - 1"
      :can-remove-from-playlist="canRemoveFromPlaylist"
      :search-query-text="searchQueryText"
      :playlist-id="playlistId"
      :playlist-type="playlistType"
      :playlist-sort-order="playlistSortOrder"
      :playlist-item-id="result.playlistItemId"
      :is-video-dragging="isVideoDragging"
      :video-dragging-possible="videoDraggingPossible"
      @move-video-up="moveVideoUp"
      @move-video-down="moveVideoDown"
      @move-video-to-the-top="moveVideoToTheTop"
      @move-video-to-the-bottom="moveVideoToTheBottom"
      @remove-from-playlist="removeFromPlaylist"
    />
  </FtAutoGrid>
</template>

<script setup>
import { computed, inject, onBeforeUpdate, provide, reactive } from 'vue'
import { subscriptionFeedTypeKey } from '../../composables/useHideSubscriptionFeedType'
import { getGridColumns, thumbnailSizeSettingKey } from '../../composables/useThumbnailSizeSlider'
import { useListType, useViewType } from '../../composables/useListType'
import { getUiDensityScale } from '../../constants/uiDensity'
import { getFirstScreenItemCount } from '../../helpers/listFirstScreen'
import { TV_GRID_ITEM_SIZE } from '../../constants/thumbnailSize'

import FtAutoGrid from '../FtAutoGrid/FtAutoGrid.vue'
import FtListLazyWrapper from '../FtListLazyWrapper/FtListLazyWrapper.vue'

import store from '../../store/index'

const props = defineProps({
  dataOverrides: {
    type: Object,
    default: null
  },
  subscriptionFeedType: {
    type: String,
    default: null
  },
  appear: {
    type: Boolean,
    default: false
  },
  data: {
    type: Array,
    required: true
  },
  dataType: {
    type: String,
    default: null,
  },
  stableItemKeys: {
    type: Boolean,
    default: false
  },
  renderAllItemsLazily: {
    type: Boolean,
    default: false
  },
  display: {
    type: String,
    required: false,
    default: ''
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
  playlistItemsLength: {
    type: Number,
    default: 0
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
  isVideoDragging: {
    type: Boolean,
    default: false,
  },
  videoDraggingPossible: {
    type: Boolean,
    default: false,
  },
  youtubeStyleShorts: {
    type: Boolean,
    default: false,
  },
  disableMoveTransition: {
    type: Boolean,
    default: false,
  },
  // For grid cards shorter than video cards, see listFirstScreen.js.
  thumbnailRows: {
    type: Function,
    default: null,
  },
})

provide(subscriptionFeedTypeKey, computed(() => props.subscriptionFeedType))

const emit = defineEmits([
  'move-video-down',
  'move-video-up',
  'move-video-to-the-top',
  'move-video-to-the-bottom',
  'remove-from-playlist',
])

const listType = useListType()

/** @type {import('vue').ComputedRef<'grid' | 'fullWidth' | 'list'>} */
const displayValue = computed(() => {
  return props.display === '' ? listType.value : props.display
})

// Full width is a single-column grid, so its items render as grid cards.
/** @type {import('vue').ComputedRef<'grid' | 'list'>} */
const effectiveDisplayValue = computed(() => {
  return props.youtubeStyleShorts || displayValue.value !== 'list' ? 'grid' : 'list'
})

const thumbnailSizeSetting = inject(thumbnailSizeSettingKey, 'thumbnailSize')
const viewType = useViewType(thumbnailSizeSetting)

/**
 * Video cards add at least their paddings, one line of the title and one of
 * the views and date to their thumbnail, as _ft-list-item.scss sizes them. The
 * grid is at least this wide on every page, see getFeedGridRows.
 * @type {import('../../helpers/listFirstScreen').ThumbnailRows}
 */
function getVideoGridRows({ contentWidth, viewportWidth, densityScale }) {
  const fontScale = store.getters.getFontSize / 100
  return {
    minGridWidth: Math.min(contentWidth, viewportWidth) * 0.8 - 2 * 16 * densityScale,
    thumbnailInset: 2 * 6 * densityScale,
    textHeight: (6 + 12 + 8) * densityScale + 16 + (18 + 13) * fontScale,
    mixed: true
  }
}

// Rows mount right away while they can be on screen, later rows once they come
// near it. Only rows that mount read this, so it is computed for each render
// instead of re-rendering the whole list on resizes and setting changes.
let firstScreenItemCount = 0
function updateFirstScreenItemCount() {
  firstScreenItemCount = props.renderAllItemsLazily
    ? 0
    : getFirstScreenItemCount({
        grid: effectiveDisplayValue.value !== 'list',
        youtubeStyleShorts: props.youtubeStyleShorts,
        thumbnailSize: store.state.settings[thumbnailSizeSetting],
        columns: getGridColumns(thumbnailSizeSetting, viewType.value),
        densityScale: getUiDensityScale(store.state.settings.uiDensity),
        thumbnailRows: props.thumbnailRows ?? getVideoGridRows,
        itemSize: store.state.settings.tvLayout ? TV_GRID_ITEM_SIZE : undefined,
      })
}
updateFirstScreenItemCount()
onBeforeUpdate(updateFirstScreenItemCount)

function getResultKey(result, index) {
  const type = props.dataType || result.type
  const id = result.videoId || result.playlistId || result.postId || result.id || result._id || result.authorId || result.title
  const occurrence = props.stableItemKeys ? '' : result.playlistItemId || index

  return `${type}-${id}-${occurrence}-${result.lastUpdatedAt || 0}`
}

const resultKeys = computed(() => props.data.map(getResultKey))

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
</script>

<style scoped src="./FtElementList.css" />
