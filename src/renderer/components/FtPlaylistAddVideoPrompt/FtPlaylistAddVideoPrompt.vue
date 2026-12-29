<template>
  <FtPrompt
    theme="flex-column"
    fixed-layout
    :label="title"
    :inert="showingCreatePlaylistPrompt"
    @click="hide"
  >
    <template #label="{ labelId }">
      <h2
        :id="labelId"
        class="playlistPromptHeading"
      >
        {{ title }}
      </h2>
      <!-- Short landscape windows put these in one row to leave the playlists most of the height -->
      <div class="headerControls">
        <ul class="videoSummary">
          <li
            v-for="(video, index) in previewVideos"
            :key="index"
            class="videoSummaryItem"
          >
            <img
              v-if="video.thumbnail"
              :src="video.thumbnail"
              class="videoSummaryThumbnail"
              alt=""
            >
            <div class="videoSummaryText">
              <span class="videoSummaryTitle">{{ video.title }}</span>
              <span
                v-if="video.author"
                class="videoSummaryAuthor"
              >{{ video.author }}</span>
            </div>
          </li>
          <li
            v-if="hiddenVideoCount > 0"
            class="videoSummaryMore"
          >
            {{ t('User Playlists.AddVideoPrompt.And N more videos', { count: hiddenVideoCount }, hiddenVideoCount) }}
          </li>
        </ul>
        <p class="selected-count">
          {{ t('User Playlists.AddVideoPrompt.N playlists selected', {
            playlistCount: selectedPlaylistCount,
          }, selectedPlaylistCount) }}
        </p>
        <div
          v-if="allPlaylists.length > 1"
          class="controlsRow"
        >
          <FtInput
            ref="searchBar"
            class="searchInput"
            input-type="search"
            :label="t('User Playlists.AddVideoPrompt.Search in Playlists')"
            :icon="['fas', 'magnifying-glass']"
            :placeholder="t('Form Inputs.Search Text Hint')"
            :show-action-button="false"
            :maxlength="255"
            @input="updateQueryDebounce"
          />
          <FtIconButton
            v-if="phoneLayout"
            :title="t('Search Filters.Search Filters')"
            :icon="['fas', 'filter']"
            :aria-expanded="showFilters"
            theme="secondary"
            @click="showFilters = !showFilters"
          />
          <div
            :id="optionsTargetId"
            class="optionsTarget"
          />
        </div>
      </div>
    </template>
    <Teleport
      v-if="allPlaylists.length > 1"
      defer
      :to="`#${optionsTargetId}`"
      :disabled="phoneLayout"
    >
      <!-- Phones hide the filters behind a button, but keep the duplicate switch in view while it applies -->
      <div
        v-show="!filtersHidden || anyPlaylistContainsVideosToBeAdded"
        class="optionsRow"
        :class="{ filtersHidden }"
      >
        <div class="optionToggles">
          <FtToggleSwitch
            class="matchingVideoToggle"
            :label="t('User Playlists.Playlists with Matching Videos')"
            :compact="true"
            :default-value="doSearchPlaylistsWithMatchingVideos"
            @change="doSearchPlaylistsWithMatchingVideos = !doSearchPlaylistsWithMatchingVideos"
          />
          <FtToggleSwitch
            v-if="anyPlaylistContainsVideosToBeAdded"
            class="allowDuplicateToggle"
            :label="t('User Playlists.AddVideoPrompt.Allow Adding Duplicate Video(s)')"
            :compact="true"
            :default-value="addingDuplicateVideosEnabled"
            @change="addingDuplicateVideosEnabled = !addingDuplicateVideosEnabled"
          />
        </div>
        <FtSelect
          class="sortSelect"
          :value="sortBy"
          :select-names="sortBySelectNames"
          :select-values="SORT_BY_SELECT_VALUES"
          :placeholder="t('Global.Sort By')"
          :icon="sortBySelectIcon"
          @change="sortBy = $event"
        />
      </div>
    </Teleport>
    <div
      ref="playlistsContainer"
      class="playlists-container"
      :class="playlistAppearance"
      :style="{ minBlockSize: searchMinHeight === null ? null : `${searchMinHeight}px` }"
    >
      <FtFlexBox>
        <div
          v-for="playlist in activePlaylists"
          :key="playlist._id"
          class="playlist-selector-container"
          :class="{
            disabled: playlistDisabled(playlist._id),
          }"
          :aria-disabled="playlistDisabled(playlist._id)"
        >
          <FtPlaylistSelector
            :tabindex="playlistDisabled(playlist._id) ? -1 : 0"
            :playlist="playlist"
            :appearance="playlistAppearance"
            :selected="selectedPlaylistIdList.includes(playlist._id)"
            :disabled="playlistDisabled(playlist._id)"
            :adding-duplicate-videos-enabled="addingDuplicateVideosEnabled"
            @selected="countSelected"
          />
        </div>
      </FtFlexBox>
    </div>
    <template #footer>
      <div class="actions-container">
        <FtButtonGroup>
          <FtButton
            :label="t('User Playlists.Create New Playlist')"
            :icon="['fas', 'playlist-add']"
            @click="openCreatePlaylistPrompt"
          />
          <FtButton
            theme="primary"
            :label="t('User Playlists.AddVideoPrompt.Save')"
            :icon="['fas', 'floppy-disk']"
            :disabled="saving"
            @click="addSelectedToPlaylists"
          />
          <FtButton
            :label="t('User Playlists.Cancel')"
            :icon="['fas', 'xmark']"
            :text-color="null"
            :background-color="null"
            @click="hide"
          />
        </FtButtonGroup>
      </div>
    </template>
  </FtPrompt>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButtonGroup from '../FtButtonGroup/FtButtonGroup.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtPlaylistSelector from '../FtPlaylistSelector/FtPlaylistSelector.vue'
import FtInput from '../FtInput/FtInput.vue'
import FtSelect from '../FtSelect/FtSelect.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../store/index'
import { getDataScope } from '../../../datastores/handlers/dataScope'
import { useLocalSearch } from '../../composables/useLocalSearch'
import { filterPlaylistsBySearchAsync, readPlaylistSearchFields } from '../../helpers/localSearch'
import { usePhoneLayout } from '../../composables/usePhoneLayout'

import {
  debounce,
  showToast,
  getIconForSortPreference,
  getSavedVideoThumbnailUrl
} from '../../helpers/utils'
import { playlistTakesVideo } from '../../helpers/externalMediaHistory'

// Startup reads the playlists after the first paint, so the list may still be empty.
store.dispatch('ensurePlaylistsLoaded').catch(console.error)

const { locale, t } = useI18n()

// Phones keep the playlist options in the scrolling content and preview fewer videos, so the fixed header leaves room for the playlists
const phoneLayout = usePhoneLayout()
const optionsTargetId = useId()
const showFilters = ref(false)
const filtersHidden = computed(() => phoneLayout.value && !showFilters.value)

// Grid tiles take a whole phone screen each, so phones always list the playlists as rows
const playlistAppearance = computed(() => {
  return phoneLayout.value || store.getters.getListType === 'list' ? 'list' : 'grid'
})

const SORT_BY_VALUES = {
  NameAscending: 'name_ascending',
  NameDescending: 'name_descending',

  LatestCreatedFirst: 'latest_created_first',
  EarliestCreatedFirst: 'earliest_created_first',

  LatestUpdatedFirst: 'latest_updated_first',
  EarliestUpdatedFirst: 'earliest_updated_first',
}

const SORT_BY_SELECT_VALUES = Object.values(SORT_BY_VALUES)

const sortBySelectNames = computed(() => {
  return SORT_BY_SELECT_VALUES.map((k) => {
    switch (k) {
      case SORT_BY_VALUES.NameAscending:
        return t('User Playlists.Sort By.NameAscending')
      case SORT_BY_VALUES.NameDescending:
        return t('User Playlists.Sort By.NameDescending')
      case SORT_BY_VALUES.LatestCreatedFirst:
        return t('User Playlists.Sort By.LatestCreatedFirst')
      case SORT_BY_VALUES.EarliestCreatedFirst:
        return t('User Playlists.Sort By.EarliestCreatedFirst')
      case SORT_BY_VALUES.LatestUpdatedFirst:
        return t('User Playlists.Sort By.LatestUpdatedFirst')
      case SORT_BY_VALUES.EarliestUpdatedFirst:
        return t('User Playlists.Sort By.EarliestUpdatedFirst')
      default:
        console.error(`Unknown sortBy: ${k}`)
        return k
    }
  })
})

/** @type {import('vue').Ref<'name_ascending' | 'name_descending' | 'latest_created_first' | 'earliest_created_first' | 'latest_updated_first' | 'earliest_updated_first'>} */
const sortBy = ref(SORT_BY_VALUES.LatestUpdatedFirst)

const sortBySelectIcon = computed(() => getIconForSortPreference(sortBy.value))

/** @type {Set<string>} */
const createdSincePromptShownPlaylistIdList = new Set()

/** @type {import('vue').Ref<string[]>} */
const selectedPlaylistIdList = ref([])
const query = ref('')
const doSearchPlaylistsWithMatchingVideos = ref(false)
const lastShownAt = Date.now()
const addingDuplicateVideosEnabled = ref(false)

const title = computed(() => {
  return t('User Playlists.AddVideoPrompt.Select a playlist to add your N videos to', {
    videoCount: toBeAddedToPlaylistVideoCount.value,
  }, toBeAddedToPlaylistVideoCount.value)
})

const selectedPlaylistCount = computed(() => selectedPlaylistIdList.value.length)

const backendPreference = computed(() => store.getters.getBackendPreference)

const currentInvidiousInstanceUrl = computed(() => store.getters.getCurrentInvidiousInstanceUrl)

const thumbnailPreference = computed(() => store.getters.getThumbnailPreference)

/** @type {import('vue').ComputedRef<{ videoId: string, [key: string]: any }[]>} */
const toBeAddedToPlaylistVideoList = computed(() => store.getters.getToBeAddedToPlaylistVideoList)

/** @type {import('vue').ComputedRef<{ promise: Promise<object[] | null>, videoCount: number, previewVideos: object[] } | null>} */
const pendingVideos = computed(() => store.getters.getToBeAddedToPlaylistPendingVideos)

// While the videos load, the prompt shows the count and preview of the playlist they come from
const toBeAddedToPlaylistVideoCount = computed(() => pendingVideos.value?.videoCount ?? toBeAddedToPlaylistVideoList.value.length)

// Phones only preview one video, so the playlists keep enough room
const maxPreviewVideos = computed(() => phoneLayout.value ? 1 : 3)

const previewVideos = computed(() => {
  const videos = pendingVideos.value?.previewVideos ?? toBeAddedToPlaylistVideoList.value
  return videos.slice(0, maxPreviewVideos.value).map((video) => ({
    title: video.title,
    author: video.author,
    thumbnail: getSavedVideoThumbnailUrl(video, backendPreference.value, currentInvidiousInstanceUrl.value, thumbnailPreference.value),
  }))
})

const hiddenVideoCount = computed(() => Math.max(0, toBeAddedToPlaylistVideoCount.value - maxPreviewVideos.value))

const toBeAddedToPlaylistVideoIdList = computed(() => {
  return toBeAddedToPlaylistVideoList.value.map((v) => v.videoId)
})

const cachedCollator = computed(() => new Intl.Collator([locale.value, 'en'], { sensitivity: 'base' }))

/** @type {import('vue').ComputedRef<object[]>} */
const allPlaylists = computed(() => {
  const collator = cachedCollator.value

  return store.getters.getAllPlaylists.toSorted((a, b) => {
    switch (sortBy.value) {
      case SORT_BY_VALUES.NameAscending:
        return collator.compare(a.playlistName, b.playlistName)
      case SORT_BY_VALUES.NameDescending:
        return collator.compare(b.playlistName, a.playlistName)
      case SORT_BY_VALUES.LatestCreatedFirst: {
        if (a.createdAt > b.createdAt) { return -1 }
        if (a.createdAt < b.createdAt) { return 1 }

        return collator.compare(a.playlistName, b.playlistName)
      }
      case SORT_BY_VALUES.EarliestCreatedFirst: {
        if (a.createdAt < b.createdAt) { return -1 }
        if (a.createdAt > b.createdAt) { return 1 }

        return collator.compare(a.playlistName, b.playlistName)
      }
      case SORT_BY_VALUES.LatestUpdatedFirst: {
        if (a.lastUpdatedAt > b.lastUpdatedAt) { return -1 }
        if (a.lastUpdatedAt < b.lastUpdatedAt) { return 1 }

        return collator.compare(a.playlistName, b.playlistName)
      }
      case SORT_BY_VALUES.EarliestUpdatedFirst: {
        if (a.lastUpdatedAt < b.lastUpdatedAt) { return -1 }
        if (a.lastUpdatedAt > b.lastUpdatedAt) { return 1 }

        return collator.compare(a.playlistName, b.playlistName)
      }
      default:
        console.error(`Unknown sortBy: ${sortBy.value}`)
        return 0
    }
  })
})

const allPlaylistsLength = computed(() => allPlaylists.value.length)

const processedQuery = computed(() => query.value.trim())

/** The playlists that match the search */
const activePlaylists = shallowRef(allPlaylists.value)
let playlistSearchGeneration = 0

// Searching the videos of every playlist can take longer than a frame in large
// libraries, so it runs in batches between which input stays responsive. The
// search runs again when a field it searches changes, such as a video title.
watch(() => {
  const playlists = allPlaylists.value
  if (processedQuery.value !== '') readPlaylistSearchFields(playlists, doSearchPlaylistsWithMatchingVideos.value)
  return [playlists, processedQuery.value, doSearchPlaylistsWithMatchingVideos.value, locale.value]
}, async ([playlists, query_, matchVideos, locale_]) => {
  const generation = ++playlistSearchGeneration
  if (query_ === '') {
    activePlaylists.value = playlists
    return
  }
  const matches = await filterPlaylistsBySearchAsync(playlists, query_, { matchVideos, locale: locale_ }, () => generation !== playlistSearchGeneration)
  if (matches !== null) activePlaylists.value = matches
})

const getPlaylistIdsFiltered = (filter) => {
  /** @type {Set<string>} */
  const ids = new Set()

  const toBeAddedToPlaylistVideoIdList_ = toBeAddedToPlaylistVideoIdList.value
  // Nothing is known about videos that are still loading
  if (toBeAddedToPlaylistVideoIdList_.length === 0) return ids

  allPlaylists.value.forEach((playlist) => {
    // Playlists replace their video lists, so scan the raw one instead of tracking every video
    const playlistVideoIdSet = new Set(toRaw(playlist.videos).map(video => video.videoId))
    // Playlists synced with YouTube leave out media from other sites.
    const videoIds = playlist.youTube ? toBeAddedToPlaylistVideoIdList_.filter(videoId => playlistTakesVideo(playlist, videoId)) : toBeAddedToPlaylistVideoIdList_

    if (filter(videoIds, playlistVideoIdSet)) {
      ids.add(playlist._id)
    }
  })

  return ids
}

const playlistIdsContainingVideosToBeAdded = computed(() => {
  return getPlaylistIdsFiltered((videoIdsToAdd, playlistVideoIds) =>
    videoIdsToAdd.some((videoId) => playlistVideoIds.has(videoId))
  )
})

const playlistIdsContainingAllVideosToBeAdded = computed(() => {
  return getPlaylistIdsFiltered((videoIdsToAdd, playlistVideoIds) =>
    videoIdsToAdd.every((videoId) => playlistVideoIds.has(videoId))
  )
})

const anyPlaylistContainsVideosToBeAdded = computed(() => {
  return playlistIdsContainingVideosToBeAdded.value.size > 0
})

const searchBar = useTemplateRef('searchBar')
const playlistsContainer = useTemplateRef('playlistsContainer')

/**
 * User might want to search first if they have many playlists. A TV remote
 * starts on the first playlist instead, as typing a search takes it many presses.
 */
function focusStart() {
  const firstPlaylist = store.getters.getTelevision
    ? playlistsContainer.value?.querySelector('.playlist-selector-container:not(.disabled) .ft-playlist-selector')
    : null
  if (firstPlaylist) {
    firstPlaylist.focus()
  } else {
    searchBar.value?.focus()
  }
}

/**
 * Keeps the prompt from shrinking and jumping while search results filter the playlists.
 * @type {import('vue').Ref<number | null>}
 */
const searchMinHeight = ref(null)

// The watcher runs before the DOM updates, so this measures the playlists shown before searching
watch(processedQuery, (processedQuery_) => {
  if (processedQuery_ === '') {
    searchMinHeight.value = null
  } else if (searchMinHeight.value === null && playlistsContainer.value) {
    const container = playlistsContainer.value
    const scroller = container.closest('.promptContentScroller')
    const { height, bottom } = container.getBoundingClientRect()
    // Only keep the part that fits in the scroll viewport, so the list cannot leave empty space to scroll through
    const overflow = scroller ? Math.max(0, bottom + scroller.scrollTop - scroller.getBoundingClientRect().bottom) : 0
    searchMinHeight.value = height - overflow
  }
})

// The kept height no longer fits a resized window
function releaseSearchMinHeight() {
  searchMinHeight.value = null
}

watch(allPlaylistsLength, (val, oldVal) => {
  const allPlaylistIds = new Set()

  // Add new playlists to selected
  allPlaylists.value.forEach((playlist) => {
    allPlaylistIds.add(playlist._id)

    if (
      // Old playlists don't have `createdAt`
      playlist.createdAt == null ||
      // Only playlists created after this prompt shown should be considered
      playlist.createdAt < lastShownAt ||
      // Only playlists not auto added to selected yet should be considered
      createdSincePromptShownPlaylistIdList.has(playlist._id)
    ) {
      return
    }

    // Add newly created playlists to selected ONCE
    createdSincePromptShownPlaylistIdList.add(playlist._id)
    selectedPlaylistIdList.value.push(playlist._id)
  })

  // Remove  deleted playlist from deleted
  selectedPlaylistIdList.value = selectedPlaylistIdList.value.filter(playlistId => {
    return allPlaylistIds.has(playlistId)
  })

  if (val > oldVal) {
    // Only move focus back to search input when a playlist was added,
    // to allow searching for and deselecting the new created playlist more easily.
    nextTick(focusStart)
  }
})

/** @type {import('vue').ComputedRef<boolean>} */
const showingCreatePlaylistPrompt = computed(() => store.getters.getShowCreatePlaylistPrompt)

watch(showingCreatePlaylistPrompt, (val) => {
  if (!val) {
    // Only care when CreatePlaylistPrompt hidden
    // Shift focus from button to prevent unwanted click event
    // due to enter key press in CreatePlaylistPrompt
    nextTick(focusStart)
  }
})

// Videos that finish loading can disable playlists selected in the meantime
watch([addingDuplicateVideosEnabled, toBeAddedToPlaylistVideoList], async () => {
  selectedPlaylistIdList.value = selectedPlaylistIdList.value.filter(playlistId => !playlistDisabled(playlistId))
  await nextTick()
  // Such as the one a TV remote started on, where its center would do nothing
  if (store.getters.getTelevision && document.activeElement?.closest('.playlist-selector-container.disabled')) focusStart()
})

function hide() {
  store.dispatch('hideAddToPlaylistPrompt')
}

/**
 * @param {string} playlistId
 */
function countSelected(playlistId) {
  const index = selectedPlaylistIdList.value.indexOf(playlistId)

  if (index !== -1) {
    selectedPlaylistIdList.value.splice(index, 1)
  } else {
    selectedPlaylistIdList.value.push(playlistId)
  }
}

const saving = ref(false)

async function addSelectedToPlaylists() {
  if (saving.value) return

  if (selectedPlaylistIdList.value.length === 0) {
    showToast({
      message: t('User Playlists.AddVideoPrompt.Toast["You haven\'t selected any playlist yet."]'),
      icon: ['fas', 'circle-exclamation'],
    })
    return
  }

  const playlistIds = [...selectedPlaylistIdList.value]
  const allowDuplicates = addingDuplicateVideosEnabled.value
  const pending = pendingVideos.value
  if (pending) {
    // Hand the loading videos over to the save, so closing the prompt does not cancel them
    store.commit('setToBeAddedToPlaylistPendingVideos', null)
    hide()
    const scope = getDataScope()
    const videos = await pending.promise
    if (!videos) return
    // A profile switch meanwhile shows other playlists, which can have the same IDs.
    if (getDataScope() === scope) await addVideosToPlaylists(playlistIds, videos, allowDuplicates)
    else showSaveFailedToast(null)
    return
  }

  saving.value = true
  try {
    await addVideosToPlaylists(playlistIds, toBeAddedToPlaylistVideoList.value, allowDuplicates)
    hide()
  } finally {
    saving.value = false
  }
}

/**
 * Runs after the prompt has closed when the videos were still loading, so it
 * only relies on the store.
 * @param {string[]} playlistIds
 * @param {object[]} videos
 * @param {boolean} allowDuplicates
 */
async function addVideosToPlaylists(playlistIds, videos, allowDuplicates) {
  const addedPlaylistIds = new Set()
  const failedPlaylistNames = []

  for (const playlistId of playlistIds) {
    const playlist = store.getters.getPlaylist(playlistId)
    if (playlist == null) {
      failedPlaylistNames.push(null)
      continue
    }

    // Playlists synced with YouTube only take YouTube videos.
    let videosToBeAdded = videos.filter(video => playlistTakesVideo(playlist, video.videoId))

    if (!allowDuplicates) {
      const playlistVideoIds = new Set(toRaw(playlist.videos).map((v) => v.videoId))
      videosToBeAdded = videosToBeAdded.filter((v) => !playlistVideoIds.has(v.videoId))
    }

    if (videosToBeAdded.length === 0) continue

    const saved = await store.dispatch('addVideos', {
      _id: playlist._id,
      videos: videosToBeAdded,
    })
    if (saved) addedPlaylistIds.add(playlist._id)
    else failedPlaylistNames.push(playlist.playlistName)
  }

  if (addedPlaylistIds.size > 0) {
    showToast({
      message: t('User Playlists.AddVideoPrompt.Toast.Video(s) added to {playlistCount} playlists', {
        playlistCount: addedPlaylistIds.size,
      }, addedPlaylistIds.size),
      // Show the thumbnail when a single video was added
      image: videos.length === 1
        ? getSavedVideoThumbnailUrl(videos[0], store.getters.getBackendPreference, store.getters.getCurrentInvidiousInstanceUrl, store.getters.getThumbnailPreference)
        : null,
      icon: ['fac', 'playlist-check'],
    })
  }
  failedPlaylistNames.forEach(showSaveFailedToast)
}

/** @param {string | null} playlistName null when the playlist is gone */
function showSaveFailedToast(playlistName) {
  const message = t('User Playlists.SinglePlaylistView.Toast["There was an issue with updating this playlist."]')
  showToast({
    message: playlistName == null ? message : `${playlistName}: ${message}`,
    icon: ['fas', 'circle-exclamation'],
  })
}

/** @type {import('vue').ComputedRef<object>} */
const newPlaylistDefaultProperties = computed(() => store.getters.getNewPlaylistDefaultProperties)

function openCreatePlaylistPrompt() {
  store.dispatch('showCreatePlaylistPrompt', {
    title: newPlaylistDefaultProperties.value.title || '',
    description: newPlaylistDefaultProperties.value.description || '',
    sourcePlaylistId: newPlaylistDefaultProperties.value.sourcePlaylistId,
  })
}

const updateQueryDebounce = debounce(/** @param {string} query_ */(query_) => {
  query.value = query_
}, 250)

onMounted(() => {
  window.addEventListener('resize', releaseSearchMinHeight)

  nextTick(focusStart)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', releaseSearchMinHeight)
  playlistSearchGeneration++
})

useLocalSearch(searchBar)

/**
 * @param {string} playlistId
 */
function playlistDisabled(playlistId) {
  // Playlists synced with YouTube only take YouTube videos.
  const playlist = store.getters.getPlaylist(playlistId)
  const videos = toBeAddedToPlaylistVideoList.value
  if (videos.length > 0 && videos.every(video => !playlistTakesVideo(playlist, video.videoId))) {
    return true
  }

  if (addingDuplicateVideosEnabled.value) {
    return false
  }

  return playlistIdsContainingAllVideosToBeAdded.value.has(playlistId)
}
</script>

<style scoped src="./FtPlaylistAddVideoPrompt.css" />
