<template>
  <FtMobileSheet
    class="playlistMobileSheet"
    :below-player="belowPlayer"
    :enabled="phoneLayout"
    :bottom="!docked"
    :open="sheetOpen"
    :title="t('User Playlists.Save to')"
    @close="handleSheetClose"
    @closed="closeDropdown"
  >
    <div
      ref="root"
      class="addToPlaylistDropdown"
      :class="{ phonePlaylistPicker: phoneLayout }"
      :style="searchSize && !phoneLayout && { minInlineSize: searchSize.inlineSize }"
      @keydown.esc.stop.prevent="handleSheetClose"
    >
      <p class="dropdownHeader">
        {{ t('User Playlists.Save to') }}
      </p>
      <FtInput
        class="playlistSearch"
        variant="rounded"
        :icon="['fas', 'magnifying-glass']"
        input-type="search"
        :value="search"
        :placeholder="t('User Playlists.AddVideoPrompt.Search in Playlists')"
        :show-label="false"
        :show-action-button="false"
        @input="search = $event"
      />
      <div
        ref="listScroller"
        v-overlay-scrollbars
        data-scrollbar-always-visible
        class="playlistList"
        :style="searchSize && { minBlockSize: searchSize.listBlockSize }"
      >
        <ul
          ref="listContent"
          class="playlistListContent"
          role="listbox"
          :aria-label="t('User Playlists.Add to Playlist')"
        >
          <!-- eslint-disable vuejs-accessibility/no-autofocus -->
          <li
            v-for="playlist in filteredPlaylists"
            :key="playlist._id"
            class="playlistRow"
            :class="{ refused: refusesVideo(playlist) }"
            role="option"
            :aria-selected="containedIds.has(playlist._id)"
            :aria-disabled="refusesVideo(playlist)"
            tabindex="0"
            :autofocus="playlist._id === televisionStartId"
            @click="togglePlaylist(playlist)"
            @keydown.enter.prevent="togglePlaylist(playlist)"
            @keydown.space.prevent="togglePlaylist(playlist)"
          >
            <FtRetryImage
              alt=""
              class="playlistThumbnail"
              :class="{ blur: store.getters.getBlurThumbnails }"
              :src="playlistThumbnail(playlist)"
              sizes="48px"
            />
            <span class="playlistDetails">
              <span class="playlistName">{{ playlist.playlistName }}</span>
              <span
                v-if="refusesVideo(playlist)"
                class="videoCount"
              >{{ t('User Playlists.YouTube Playlists Only Take YouTube Videos') }}</span>
              <span
                v-else
                class="videoCount"
              >{{ t('Global.Counts.Video Count', { count: playlist.videos.length }, playlist.videos.length) }}</span>
            </span>
            <FtIcon
              class="stateIcon"
              :icon="containedIds.has(playlist._id) ? ['fas', 'bookmark'] : ['far', 'bookmark']"
              fixed-width
            />
          </li>
          <!-- eslint-enable vuejs-accessibility/no-autofocus -->
        </ul>
      </div>
      <button
        type="button"
        class="playlistRow createRow"
        @click="openCreatePlaylistPrompt"
      >
        <FtIcon
          :icon="['fas', 'plus']"
          fixed-width
        />
        <span>{{ t('User Playlists.Create New Playlist') }}</span>
      </button>
    </div>
  </FtMobileSheet>
</template>

<script setup>
import FtInput from '../FtInput/FtInput.vue'
import { FtIcon } from '@opentubex/icons'
import { computed, inject, nextTick, onBeforeUnmount, ref, shallowRef, toRaw, useTemplateRef, watch } from 'vue'
import FtMobileSheet from '../FtMobileSheet/FtMobileSheet.vue'
import FtRetryImage from '../FtRetryImage.vue'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useScrollClamp } from '../../composables/useScrollClamp'
import { useI18n } from 'vue-i18n'

import store from '../../store/index'
import { filterPlaylistsBySearch } from '../../helpers/localSearch'
import { getSavedVideoThumbnailUrl } from '../../helpers/utils'
import { removeVideoFromPlaylist, saveVideoInPlaylist } from '../../helpers/playlistVideos'
import { playlistTakesVideo } from '../../helpers/externalMediaHistory'

import thumbnailPlaceholder from '../../assets/img/thumbnail_placeholder.svg'

const props = defineProps({
  belowPlayer: { type: Boolean, default: true },
  forceSheet: { type: Boolean, default: false },
  videoData: {
    type: Object,
    required: true
  },
  /** Loads what playlists save, or null when that failed, for videos whose `videoData` lacks details. */
  loadVideoData: {
    type: Function,
    default: null
  }
})

const { locale, t } = useI18n()
const emit = defineEmits(['closed'])
const compactLayout = usePhoneLayout()
const phoneLayout = computed(() => props.forceSheet || compactLayout.value)
const search = ref('')
const closeIconDropdown = inject('closeIconDropdown', () => {})
function closeDropdown() {
  closeIconDropdown()
  emit('closed')
}
const sheetOpen = ref(true)
// Outside phones the sheet only wraps the dropdown, which closes on its own.
function handleSheetClose() {
  if (phoneLayout.value) {
    sheetOpen.value = false
  } else {
    closeDropdown()
  }
}
// On the watch page the sheet docks below the player like its other panels;
// elsewhere it is a bottom sheet that grows with the playlists
const docked = props.belowPlayer && inject('phonePanelPlayer', null) !== null
const listScroller = useTemplateRef('listScroller')
const listContent = useTemplateRef('listContent')
useScrollClamp(listScroller, listContent)
const processedSearch = computed(() => search.value.trim())
const filteredPlaylists = computed(() => filterPlaylistsBySearch(playlists.value, search.value, locale.value))

// The dropdown and bottom sheet size themselves to their rows, so keep the size they had before
// searching instead of letting them shrink and move around while typing. The docked sheet has a
// fixed size already.
const root = useTemplateRef('root')
/** @type {import('vue').Ref<{ inlineSize: string, listBlockSize: string } | null>} */
const lockedSearchSize = ref(null)
const searchSize = computed(() => phoneLayout.value && docked ? null : lockedSearchSize.value)

// The kept size no longer fits a resized window
function releaseSearchSize() {
  lockedSearchSize.value = null
}
window.addEventListener('resize', releaseSearchSize)
onBeforeUnmount(() => window.removeEventListener('resize', releaseSearchSize))

// The watcher runs before the DOM updates, so this measures the rows shown before searching
watch(processedSearch, (processedSearch_) => {
  if (processedSearch_ === '') {
    lockedSearchSize.value = null
  } else if (lockedSearchSize.value === null && root.value && listScroller.value) {
    lockedSearchSize.value = {
      inlineSize: getComputedStyle(root.value).inlineSize,
      listBlockSize: getComputedStyle(listScroller.value).blockSize,
    }
  }
})

const allPlaylists = computed(() => store.getters.getAllPlaylists)

// Freeze the row order while the dropdown is open,
// otherwise toggling a playlist bumps its lastUpdatedAt and makes the rows jump around
const sortedPlaylistIds = () => allPlaylists.value
  .slice()
  .sort((a, b) => (b.lastUpdatedAt ?? 0) - (a.lastUpdatedAt ?? 0))
  .map((playlist) => playlist._id)
const initialOrder = shallowRef(sortedPlaylistIds())
// Startup reads the playlists after the first paint, so the order is frozen once they are read.
if (store.state.playlists.playlistsDeferred) {
  store.dispatch('ensurePlaylistsLoaded')
    .then(async () => {
      initialOrder.value = sortedPlaylistIds()
      // The picker may have opened before it had a playlist to start on. Leave
      // the focus alone once it moved into the picker, such as to the search.
      await nextTick()
      if (root.value?.contains(document.activeElement)) return
      listContent.value?.querySelector('[autofocus]')?.focus({ preventScroll: true })
    })
    .catch(console.error)
}

const playlists = computed(() => {
  const playlistsById = new Map(allPlaylists.value.map((playlist) => [playlist._id, playlist]))

  const rows = []
  for (const id of initialOrder.value) {
    const playlist = playlistsById.get(id)
    if (playlist != null) {
      rows.push(playlist)
      playlistsById.delete(id)
    }
  }

  // Playlists created while the dropdown is open go at the end
  rows.push(...playlistsById.values())

  return rows
})

const videoThumbnail = computed(() => {
  return getSavedVideoThumbnailUrl(
    props.videoData,
    store.getters.getBackendPreference,
    store.getters.getCurrentInvidiousInstanceUrl,
    store.getters.getThumbnailPreference
  )
})

const containedIds = computed(() => {
  const videoId = props.videoData.videoId

  return new Set(
    allPlaylists.value
      // Reading the list tracks its replacement; its raw videos skip a proxy for each
      .filter((playlist) => toRaw(playlist.videos).some((video) => video.videoId === videoId))
      .map((playlist) => playlist._id)
  )
})

/**
 * @param {object} playlist
 */
function playlistThumbnail(playlist) {
  if (store.getters.getThumbnailPreference === 'hidden') return thumbnailPlaceholder
  if (playlist.customThumbnail) return playlist.customThumbnail
  if (playlist.videos.length === 0) {
    return thumbnailPlaceholder
  }

  return getSavedVideoThumbnailUrl(playlist.videos[0], store.getters.getBackendPreference, store.getters.getCurrentInvidiousInstanceUrl) ?? thumbnailPlaceholder
}

/**
 * Playlists synced with YouTube only take YouTube videos. A copy saved there
 * already can still be removed.
 * @param {object} playlist
 */
function refusesVideo(playlist) {
  return !containedIds.value.has(playlist._id) && !playlistTakesVideo(playlist, props.videoData.videoId)
}

/** A TV remote starts on the first playlist, as typing a search takes it many presses. */
const televisionStartId = computed(() => store.getters.getTelevision
  ? filteredPlaylists.value.find(playlist => !refusesVideo(playlist))?._id
  : null)

/**
 * @param {object} playlist
 */
async function togglePlaylist(playlist) {
  if (refusesVideo(playlist)) return
  if (containedIds.value.has(playlist._id)) {
    await removeVideoFromPlaylist(playlist, { videoId: props.videoData.videoId }, videoThumbnail.value)
  } else {
    // Concurrent activations are collapsed by the store, so a rapid second
    // click (or the quick bookmark button) cannot append a duplicate entry
    const image = videoThumbnail.value
    const videoData = await getVideoData()
    if (videoData) await saveVideoInPlaylist(playlist, videoData, image)
  }
}

async function getVideoData() {
  return props.loadVideoData ? await props.loadVideoData() : props.videoData
}

async function openCreatePlaylistPrompt() {
  closeDropdown()
  const videoData = await getVideoData()
  if (!videoData) return
  store.dispatch('showCreatePlaylistPrompt', {
    title: store.getters.getNewPlaylistDefaultProperties.title || '',
    // The new playlist is created with this video already in it
    videos: [{ ...videoData }],
  })
}
</script>

<style scoped lang="scss" src="./FtAddToPlaylistDropdown.scss" />
