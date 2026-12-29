<template>
  <div
    class="ft-playlist-selector"
    :class="[appearance, { selected }]"
    role="checkbox"
    tabindex="0"
    :aria-checked="selected"
    :aria-disabled="disabled"
    @click="toggleSelection"
    @keydown.enter.space.prevent="toggleSelection"
  >
    <div
      class="thumbnail"
    >
      <FtIcon
        v-if="selected"
        class="selectedIcon"
        :icon="['fas', 'check']"
      />
      <FtRetryImage
        alt=""
        :src="thumbnail"
        :sizes="appearance === 'list' ? '112px' : '245px'"
        class="thumbnailImage"
        :class="{ blur: store.getters.getBlurThumbnails }"
      />
      <div
        class="videoCountContainer"
      >
        <div class="background" />
        <div class="inner">
          <div>{{ playlist.videos.length }}</div>
          <div><FtIcon :icon="['fas', 'list']" /></div>
        </div>
      </div>
    </div>
    <div
      v-first-visible="showVideoPresenceCount"
      class="info"
    >
      <div
        class="title"
        dir="auto"
      >
        {{ titleForDisplay }}
      </div>
      <div
        v-if="refusesSomeVideos"
        class="videoPresenceCount"
      >
        {{ t('User Playlists.YouTube Playlists Only Take YouTube Videos') }}
      </div>
      <div
        v-if="videoPresenceCountInPlaylistTextVisible"
        class="videoPresenceCount"
      >
        {{ videoPresenceCountInPlaylistText }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, ref, toRaw } from 'vue'
import { useI18n } from 'vue-i18n'
import { vFirstVisible } from '../../helpers/firstVisible'

import store from '../../store/index'
import FtRetryImage from '../FtRetryImage.vue'
import { getSavedVideoThumbnailUrl } from '../../helpers/utils'
import { playlistTakesVideo } from '../../helpers/externalMediaHistory'

import thumbnailPlaceholder from '../../assets/img/thumbnail_placeholder.svg'

const props = defineProps({
  playlist: {
    type: Object,
    required: true,
  },
  appearance: {
    type: String,
    default: 'grid',
    validator: (value) => ['grid', 'list'].includes(value),
  },
  selected: {
    type: Boolean,
    required: true,
  },
  disabled: {
    type: Boolean,
    required: true,
  },
  addingDuplicateVideosEnabled: {
    type: Boolean,
    required: true,
  },
})

const emit = defineEmits(['selected'])

const { t } = useI18n()

const videoPresenceCountInPlaylistTextShouldBeVisible = ref(false)

/** @type {import('vue').ComputedRef<'local' | 'invidious'>} */
const backendPreference = computed(() => store.getters.getBackendPreference)

/** @type {import('vue').ComputedRef<string>} */
const currentInvidiousInstanceUrl = computed(() => store.getters.getCurrentInvidiousInstanceUrl)

/** @type {import('vue').ComputedRef<object[]>} */
const toBeAddedToPlaylistVideoList = computed(() => store.getters.getToBeAddedToPlaylistVideoList)

// Playlists synced with YouTube leave out media from other sites.
/** @type {import('vue').ComputedRef<object[]>} */
const takenVideoList = computed(() => props.playlist.youTube == null
  ? toBeAddedToPlaylistVideoList.value
  : toBeAddedToPlaylistVideoList.value.filter(video => playlistTakesVideo(props.playlist, video.videoId)))
const refusesSomeVideos = computed(() => takenVideoList.value.length < toBeAddedToPlaylistVideoList.value.length)

const titleForDisplay = computed(() => {
  const title = props.playlist.playlistName

  if (typeof title !== 'string') {
    return ''
  } else if (title.length <= 255) {
    return title
  } else {
    return `${title.substring(0, 255)}...`
  }
})

/** @type {import('vue').ComputedRef<number>} */
const loneVideoPresenceCountInPlaylist = computed(() => {
  if (toBeAddedToPlaylistVideoList.value.length !== 1) { return 0 }

  const loneToBeAddedToPlaylistVideoVideoId = toBeAddedToPlaylistVideoList.value[0].videoId

  // Playlists replace their video lists, so scan the raw one instead of tracking every video
  return toRaw(props.playlist.videos).reduce((accumulator, video) => {
    return video.videoId === loneToBeAddedToPlaylistVideoVideoId
      ? accumulator + 1
      : accumulator
  }, 0)
})

const loneVideoPresenceCountInPlaylistText = computed(() => {
  const count = loneVideoPresenceCountInPlaylist.value

  if (count === 0) { return null }

  return t('User Playlists.AddVideoPrompt.Added {count} Times', {
    count: count,
  }, count)
})

/** @type {import('vue').ComputedRef<number>} */
const multiVideoPresenceCountInPlaylist = computed(() => {
  if (toBeAddedToPlaylistVideoList.value.length < 2) { return 0 }

  // Count of to be added videos already present in this playlist
  const presentIds = new Set(toRaw(props.playlist.videos).map(video => video.videoId))
  return takenVideoList.value.reduce((accumulator, toBeAddedToVideo) => {
    return presentIds.has(toBeAddedToVideo.videoId)
      ? accumulator + 1
      : accumulator
  }, 0)
})

const multiVideoPresenceCountInPlaylistText = computed(() => {
  if (multiVideoPresenceCountInPlaylist.value === 0) { return null }

  if (
    props.addingDuplicateVideosEnabled ||
    takenVideoList.value.length === multiVideoPresenceCountInPlaylist.value
  ) {
    return t('User Playlists.AddVideoPrompt.{videoCount}/{totalVideoCount} Videos Already Added', {
      videoCount: multiVideoPresenceCountInPlaylist.value,
      totalVideoCount: toBeAddedToPlaylistVideoList.value.length,
    })
  } else {
    return t('User Playlists.AddVideoPrompt.{videoCount}/{totalVideoCount} Videos Will Be Added', {
      videoCount: takenVideoList.value.length - multiVideoPresenceCountInPlaylist.value,
      totalVideoCount: toBeAddedToPlaylistVideoList.value.length,
    })
  }
})

const videoPresenceCountInPlaylistText = computed(() => {
  return loneVideoPresenceCountInPlaylistText.value ?? multiVideoPresenceCountInPlaylistText.value
})

const videoPresenceCountInPlaylistTextVisible = computed(() => {
  return videoPresenceCountInPlaylistTextShouldBeVisible.value &&
    videoPresenceCountInPlaylistText.value != null
})

const thumbnail = computed(() => {
  if (store.getters.getThumbnailPreference === 'hidden') return thumbnailPlaceholder
  if (props.playlist.customThumbnail) return props.playlist.customThumbnail
  return props.playlist.videos.length > 0
    ? getSavedVideoThumbnailUrl(props.playlist.videos[0], backendPreference.value, currentInvidiousInstanceUrl.value) ?? thumbnailPlaceholder
    : thumbnailPlaceholder
})

function toggleSelection() {
  if (!props.disabled) {
    emit('selected', props.playlist._id)
  }
}

// Shows the count once the row first scrolls into view.
function showVideoPresenceCount() {
  videoPresenceCountInPlaylistTextShouldBeVisible.value = true
}
</script>

<style scoped lang="scss" src="./FtPlaylistSelector.scss" />
