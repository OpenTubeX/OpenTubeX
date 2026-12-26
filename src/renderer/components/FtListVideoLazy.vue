<template>
  <div
    v-first-visible="visible ? false : onFirstVisible"
    :style="{ display }"
  >
    <FtBlockedItem
      v-if="visible"
      :blocked="blocked"
      :reveal-key="data.videoId"
    >
      <FtListVideo
        :data="data"
        :playlist-id="playlistId"
        :playlist-type="playlistType"
        :playlist-index="playlistIndex"
        :playlist-reverse="playlistReverse"
        :playlist-shuffle="playlistShuffle"
        :playlist-loop="playlistLoop"
        :playlist-item-id="playlistItemId"
        :force-list-type="forceListType"
        :appearance="appearance"
        :always-show-add-to-playlist-button="alwaysShowAddToPlaylistButton"
        :quick-bookmark-button-enabled="quickBookmarkButtonEnabled"
        :can-move-video-up="canMoveVideoUp"
        :can-move-video-down="canMoveVideoDown"
        :can-remove-from-playlist="canRemoveFromPlaylist"
        :can-hide-video="useChannelsHiddenPreference"
        @move-video-to-the-top="moveVideoToTheTop"
        @move-video-to-the-bottom="moveVideoToTheBottom"
        @pause-player="pausePlayer"
        @move-video-up="moveVideoUp"
        @move-video-down="moveVideoDown"
        @remove-from-playlist="removeFromPlaylist"
      />
    </FtBlockedItem>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { vFirstVisible } from '../helpers/firstVisible'

import FtBlockedItem from './FtBlockedItem/FtBlockedItem.vue'
import FtListVideo from './FtListVideo/FtListVideo.vue'

import store from '../store/index'
import { isVideoHiddenByPreferences } from '../helpers/subscriptionFilters'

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
  forceListType: {
    type: String,
    default: null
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
  useChannelsHiddenPreference: {
    type: Boolean,
    default: false,
  },
  hideForbiddenTitles: {
    type: Boolean,
    default: true
  }
})

const EMPTY_SET = new Set()

/** @type {import('vue').ComputedRef<Set<string>>} */
const channelsHiddenNames = computed(() => {
  // Some component users like channel view will have this disabled
  if (!props.useChannelsHiddenPreference) { return EMPTY_SET }

  return store.getters.getActiveChannelsHiddenNames
})

/** Hidden videos apply where hidden channels do. @type {import('vue').ComputedRef<Set<string>>} */
const hiddenVideoIds = computed(() => {
  if (!props.useChannelsHiddenPreference) { return EMPTY_SET }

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

/** Lists keep block list matches and blur them instead of removing them */
const blurBlockedItems = computed(() => store.getters.getBlurBlockedItemsActive)

const shouldBeVisible = computed(() => {
  return !isVideoHiddenByPreferences(props.data, {
    hiddenChannelNames: blurBlockedItems.value ? EMPTY_SET : channelsHiddenNames.value,
    hiddenVideoIds: blurBlockedItems.value ? EMPTY_SET : hiddenVideoIds.value,
    aiSlopChannels: aiSlopChannels.value,
    forbiddenTitles: blurBlockedItems.value ? [] : forbiddenTitles.value,
    hideChannelsBasedOnText: false,
    membersOnlyChannelIds: store.getters.getMembersOnlyChannelIdSet,
  })
})

const blocked = computed(() => {
  return blurBlockedItems.value && isVideoHiddenByPreferences(props.data, {
    hiddenChannelNames: channelsHiddenNames.value,
    hiddenVideoIds: hiddenVideoIds.value,
    forbiddenTitles: forbiddenTitles.value,
    hideChannelsBasedOnText: false,
  })
})

const visible = ref(props.initialVisibleState && shouldBeVisible.value)
const display = ref(shouldBeVisible.value ? 'block' : 'none')
const loadedByVisibilityObserver = ref(false)

watch(
  [() => props.initialVisibleState, shouldBeVisible],
  ([initialVisibleState, isAllowed]) => {
    if (!isAllowed) {
      visible.value = false
      display.value = 'none'
      return
    }

    display.value = 'block'
    visible.value = initialVisibleState || loadedByVisibilityObserver.value
  }
)

function onFirstVisible() {
  if (shouldBeVisible.value) {
    loadedByVisibilityObserver.value = true
    visible.value = true
  } else {
    display.value = 'none'
  }
}

const emit = defineEmits([
  'pause-player',
  'move-video-up',
  'move-video-down',
  'move-video-to-the-top',
  'move-video-to-the-bottom',
  'remove-from-playlist'
])

function pausePlayer() {
  emit('pause-player')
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
function removeFromPlaylist(videoId, playlistItemId) {
  emit('remove-from-playlist', videoId, playlistItemId)
}
</script>
