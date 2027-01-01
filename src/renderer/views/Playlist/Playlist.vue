<template>
  <div
    ref="playlistPage"
    :class="{
      [pageLayout]: true,
      playlistInEditMode,
      hasNoPlaylistDescription: !playlistDescription,
      oneOrFewer: shownVideoCount < 2
    }"
    class="playlistPage"
  >
    <FtLoader
      v-if="isLoading"
      :fullscreen="true"
    />
    <FtStatusMessage
      v-else-if="playlistError"
      card
      class="playlistErrorState"
      :tone="playlistErrorRetryable ? 'error' : 'neutral'"
      :icon="playlistErrorRetryable ? ['fas', 'circle-exclamation'] : ['fas', 'link-slash']"
      :message="playlistError"
    >
      <FtRetryButton
        v-if="playlistErrorRetryable"
        @click="getPlaylistInfo"
      />
    </FtStatusMessage>
    <div
      v-if="!isLoading && !playlistError"
      class="playlistInfoContainer"
      :class="{
        promptOpen,
      }"
    >
      <PlaylistInfo
        :id="playlistId"
        :first-video-id="startVideoId"
        :first-video-playlist-item-id="firstVideoPlaylistItemId"
        :playlist-thumbnail="playlistThumbnail"
        :title="playlistTitle"
        :channel-name="channelName"
        :channel-thumbnail="channelThumbnail"
        :channel-id="channelId"
        :last-updated="lastUpdated"
        :description="playlistDescription"
        :video-count="shownVideoCount"
        :videos="shownPlaylistItems"
        :sorted-videos="availablePlaylistItems"
        :sort-order="sortOrder"
        :view-count="viewCount"
        :total-playlist-duration="totalPlaylistDuration"
        :total-playlist-duration-at-speed="totalPlaylistDurationAtSpeed"
        :is-duration-approximate="isDurationApproximate"
        :info-source="infoSource"
        :more-video-data-available="moreVideoDataAvailable"
        :is-playlist-bookmarked="isPlaylistBookmarked"
        :playlist-bookmark-pending="playlistBookmarkPending"
        :preload-available="playlistPreloadAvailable"
        :preload-pending="playlistPreloadPending"
        :preload-requires-confirmation="playlistPreloadRequiresConfirmation"
        :preload-complete="playlistPreloadComplete"
        :download-videos-loading="loadingPagesForDownload"
        :lists-season="listedSeason !== ''"
        :search-video-mode-allowed="shownVideoCount > 1 || playlistInVideoSearchMode"
        :search-query-text="searchQueryTextRequested"
        :collapse-controls="stackedLayout"
        :sort-allowed="sortShown || seasonSelectShown"
        :sort-names="sortBySelectNames"
        :sort-values="sortBySelectValues"
        :theme="pageLayout === 'list' ? 'base' : 'top-bar'"
        class="playlistInfo"
        @dragstart.prevent
        @enter-edit-mode="playlistInEditMode = true"
        @exit-edit-mode="playlistInEditMode = false"
        @search-video-query-change="handleVideoSearchQueryChange"
        @sort="updatePlaylistSortOrder"
        @prompt-open="promptOpen = true"
        @prompt-close="promptOpen = false"
        @toggle-playlist-bookmark="togglePlaylistBookmark"
        @preload-playlist="preloadPlaylist"
        @download-video-selection="downloadVideoSelectionOpen = $event"
      >
        <template
          v-if="seasonSelectShown"
          #filters
        >
          <FtIconButton
            class="seasonButton"
            :title="selectedSeason === '' ? t('Playlist.Season') : seasonSelectNames[seasonSelectValues.indexOf(selectedSeason)]"
            :icon="['fas', 'tv']"
            :theme="selectedSeason === '' ? 'secondary' : 'primary'"
            dropdown-portal
            :dropdown-options="seasonOptions"
            :mobile-actions="seasonMobileActions"
            @click="changeSeason"
          />
        </template>
      </PlaylistInfo>
    </div>

    <FtCard
      v-if="!isLoading && !playlistError"
      class="playlistItemsCard"
    >
      <FtFlexBox
        v-if="showUnavailableVideosAlert"
        class="alertBox"
      >
        <p class="alertLabel">
          {{ t("Playlist.Unavailable videos are hidden") }}
        </p>
        <button
          class="alertButton"
          :aria-label="t('Close')"
          :title="t('Close')"
          @click="handleCloseAlert"
        >
          <FtIcon
            :icon="['fas', 'xmark']"
          />
        </button>
      </FtFlexBox>
      <div
        v-if="controlsCollapsed ? loadingPagesForSort : (sortShown || seasonSelectShown)"
        class="sortRow"
      >
        <FtSelect
          v-if="!controlsCollapsed"
          class="sortSelect"
          :value="sortOrder"
          :select-names="sortBySelectNames"
          :select-values="sortBySelectValues"
          :placeholder="t('Global.Sort By')"
          :icon="sortOrderIcon"
          @change="updatePlaylistSortOrder"
        />
        <FtSelect
          v-if="seasonSelectShown && !controlsCollapsed"
          class="seasonSelect"
          :value="selectedSeason"
          :select-names="seasonSelectNames"
          :select-values="seasonSelectValues"
          :placeholder="t('Playlist.Season')"
          :icon="['fas', 'tv']"
          @change="changeSeason"
        />
        <div
          v-if="loadingPagesForSort"
          class="sortLoadingStatus"
          role="progressbar"
          :aria-valuenow="sortLoadingProgress?.loaded"
          :aria-valuemax="sortLoadingProgress?.total"
          :aria-valuetext="sortLoadingProgress?.text"
        >
          <FtLoader
            inline
            size="18px"
            :tab-loading-indicator="false"
          />
          <span
            v-if="sortLoadingProgress"
            aria-hidden="true"
          >{{ sortLoadingProgress.text }}</span>
        </div>
      </div>
      <div
        v-if="seasonLoading"
        class="loadNextPageWrapper"
      >
        <FtLoader />
      </div>
      <FtStatusMessage
        v-else-if="seasonError"
        compact
        class="paginationErrorState"
        :message="seasonError"
      >
        <FtRetryButton @click="listSelectedSeason" />
      </FtStatusMessage>
      <template
        v-else-if="availablePlaylistItems.length > 0 || moreVideoDataAvailable"
      >
        <template v-if="visiblePlaylistItems.length > 0">
          <FtElementList
            v-if="playlistViewType !== 'list'"
            appear
            :data="visiblePlaylistItems"
            data-type="video"
            display="grid"
            :playlist-id="playlistId"
            :playlist-type="infoSource"
            :playlist-sort-order="isUserPlaylistRequested || isSortOrderCustom ? '' : sortOrder"
            :show-video-with-last-viewed-playlist="true"
            :use-channels-hidden-preference="false"
            :use-hide-upcoming-premieres-preference="false"
            :hide-forbidden-titles="false"
            :hide-members-only="false"
            :always-show-add-to-playlist-button="true"
            :quick-bookmark-button-enabled="quickBookmarkButtonEnabled"
            :can-move-video-up="canMoveVideos"
            :can-move-video-down="canMoveVideos"
            :playlist-items-length="shownPlaylistItems.length"
            :can-remove-from-playlist="true"
            :disable-move-transition="isVideoDragging"
            :video-dragging-possible="videoDraggingPossible"
            @pointerdown.capture="startVideoDrag"
            @move-video-up="moveVideoUp"
            @move-video-down="moveVideoDown"
            @move-video-to-the-top="moveVideoToTheTop"
            @move-video-to-the-bottom="moveVideoToTheBottom"
            @remove-from-playlist="removeVideoFromPlaylist"
          />
          <TransitionGroup
            v-else
            appear
            name="playlistItem"
            tag="span"
            class="playlistItems"
            :data-skip-move="isVideoDragging ? '' : null"
            @pointerdown.capture="startVideoDrag"
            @keydown="moveTileFocus"
          >
            <FtListVideoNumbered
              v-for="(item, index) in visiblePlaylistItems"
              :key="`${item.videoId}-${item.playlistItemId ?? item.index ?? index}`"
              class="playlistItem"
              :data="item"
              :playlist-id="playlistId"
              :playlist-type="infoSource"
              :playlist-sort-order="isUserPlaylistRequested || isSortOrderCustom ? '' : sortOrder"
              :playlist-index="listedSeason ? null : (playlistItemPositions.get(isUserPlaylistRequested ? (item.playlistItemId ?? item) : (item.index ?? item)) ?? index)"
              :playlist-item-id="item.playlistItemId"
              appearance="result"
              :always-show-add-to-playlist-button="true"
              :quick-bookmark-button-enabled="quickBookmarkButtonEnabled"
              :can-move-video-up="index > 0 && canMoveVideos"
              :can-move-video-down="index < shownPlaylistItems.length - 1 && canMoveVideos"
              :can-remove-from-playlist="true"
              :video-index="playlistInVideoSearchMode ? shownPlaylistItemIndex(item) : index"
              :initial-visible-state="index < 10"
              :is-sort-order-custom="isSortOrderCustom"
              @move-video-up="moveVideoUp"
              @move-video-down="moveVideoDown"
              @move-video-to-the-top="moveVideoToTheTop"
              @move-video-to-the-bottom="moveVideoToTheBottom"
              @remove-from-playlist="removeVideoFromPlaylist"
            />
          </TransitionGroup>
        </template>
        <FtStatusMessage
          v-else-if="playlistInVideoSearchMode && !nextPageAvailable"
          tone="neutral"
          :icon="['fas', 'magnifying-glass']"
          :message="t(&quot;User Playlists['Empty Search Message']&quot;)"
        />
        <FtStatusMessage
          v-if="nextPageError && nextPageAvailable && !isLoadingMore"
          compact
          class="paginationErrorState"
          :message="nextPageError"
        >
          <FtRetryButton @click="getNextPage" />
        </FtStatusMessage>
        <FtAutoLoadNextPageWrapper
          v-else-if="nextPageAvailable && !isLoadingMore && !loadingPagesForSearch && !loadingPagesForSort"
          @load-next-page="getNextPage"
        >
          <FtFlexBox>
            <FtButton
              :label="t('Subscriptions.Load More Videos')"
              :icon="['fas', 'arrow-down']"
              background-color="var(--primary-color)"
              text-color="var(--text-with-main-color)"
              @click="getNextPage"
            />
          </FtFlexBox>
        </FtAutoLoadNextPageWrapper>
        <div
          v-if="isLoadingMore || loadingPagesForSearch || loadingPagesForSort"
          class="loadNextPageWrapper"
        >
          <FtLoader />
        </div>
      </template>
      <FtStatusMessage
        v-else
        tone="neutral"
        :icon="['fas', 'list']"
        :message="listedSeason ? t('Playlist.Season Empty') : t(&quot;User Playlists['This playlist currently has no videos.']&quot;)"
      />
    </FtCard>
    <p
      class="visuallyHidden"
      role="status"
    >
      {{ moveAnnouncement }}
    </p>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { computed, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, toRaw, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isNavigationFailure, NavigationFailureType, useRoute, useRouter } from 'vue-router'
import { useOwnRoute } from '../../composables/useOwnRoute'

import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import PlaylistInfo from '../../components/PlaylistInfo/PlaylistInfo.vue'
import FtListVideoNumbered from '../../components/FtListVideoNumbered/FtListVideoNumbered.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtRetryButton from '../../components/FtRetryButton.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'

import { getDataScope } from '../../../datastores/handlers/dataScope.js'
import store from '../../store/index'
import { isVideoHiddenByPreferences } from '../../helpers/subscriptionFilters'
import { moveTileFocus } from '../../helpers/tileFocus'
import { addNewSourceVideosToPlaylist } from '../../helpers/playlistTasks'
import { refreshYouTubePlaylist } from '../../helpers/youtube-sync'
import { usesInvidiousApi } from '../../../apiBackends'
import { invidiousFallbackSignal, requestLocalWithFallback } from '../../helpers/api/fallback'
import { getThumbnailListStyles } from '../../constants/thumbnailSize'
import { thumbnailSizeSettingKey } from '../../composables/useThumbnailSizeSlider'

import { parseViewCountText } from '../../helpers/feed-metadata'
import {
  extractLocalCacheablePlaylistContinuation,
  getLocalPlaylist,
  getLocalShowSeason,
  getLocalPlaylistChannelName,
  getLocalPlaylistContinuation,
  getOriginalChannelName,
  isLocalPlaylistAlertError,
  parseLocalPlaylistPage,
  parseIndexedPlaylistPage,
} from '../../helpers/api/local'
import { parseInRequestLanguage } from '../../helpers/youtube-text'
import {
  debounce,
  extractNumberFromString,
  formatNumber,
  getIconForSortPreference,
  showInvidiousFallbackToast,
} from '../../helpers/utils'
import { invidiousGetPlaylistInfo, youtubeImageUrlToInvidious } from '../../helpers/api/invidious'
import { saveIndexedPlaylist } from '../../helpers/channelIndex'
import { filterBySearchAsync, readSearchFields, VIDEO_SEARCH_FIELDS } from '../../helpers/localSearch'
import { hasMoreInvidiousPlaylistPages, mergeInvidiousPlaylistVideos } from '../../helpers/api/invidious-playlists'
import { formatDate } from '../../helpers/dateFormat'
import {
  createPlaylistBookmark,
  parseLocalPlaylistLastUpdated,
  updatePlaylistBookmarkMetadata,
} from '../../helpers/playlist-bookmarks'
import { fillMissingPlaylistVideoDurations, getPlaylistSortOrder, getRemotePlaylistSortOrderValues, getSortedPlaylistItems, getSortedRemotePlaylistItems, isDurationSortOrder, isEndlessMix, isSortedByYouTube, SORT_BY_VALUES } from '../../helpers/playlists'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../helpers/restricted-playback'
import { runAt } from '../../../sharedUtils.js'
import { usesYtDlpCookiesFor } from '../../../ytDlpCookieUses'
import {
  getYtDlpPlaybackSource,
  getStoredYtDlpPlaybackSourcesUsableUntil,
  getYtDlpPlaybackSourcesUsableUntil,
  onYtDlpPlaybackSourceCacheChange,
  reserveYtDlpPlaybackSourceCache,
} from '../../helpers/player/ytDlpPlayback'
import { buildYtDlpPlaybackCacheKey, preloadYtDlpPlaybackSources } from '../../helpers/player/ytDlpPlaybackPreload'
import { startProgressBarOperation } from '../../helpers/progressBar'
import { MOBILE_WIDTH_THRESHOLD, PLAYLIST_HEIGHT_COMPACT_THRESHOLD, PLAYLIST_PRELOAD_CONFIRM_THRESHOLD } from '../../../constants'
import { useIncognitoTab, useTabContext, useTabLifecycle, useTabTitle } from '../../tabs/TabContext'
import { keepTabLoaded } from '../../tabs/TabResidency'
import { useStartingSpeed } from '../../composables/useStartingSpeed'
import { useTabToast } from '../../composables/useTabToast'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useSortMenu } from '../../composables/useSortMenu'
import { useGridReorder } from '../../composables/useGridReorder'
import { usePlaylistItemEditing } from '../../composables/usePlaylistItemEditing'

provide(thumbnailSizeSettingKey, 'playlistThumbnailSize')
const playlistPage = useTemplateRef('playlistPage')
// Update CSS directly so dragging the slider does not re-render every row.
watch([playlistPage, () => store.getters.getPlaylistThumbnailSize], ([element, size]) => {
  if (!element) return
  for (const [property, value] of Object.entries(getThumbnailListStyles(size))) {
    element.style.setProperty(property, value)
  }
})

const { locale, t } = useI18n()
const route = useRoute()
const isOwnRoute = useOwnRoute(route)
const router = useRouter()
const { tabId } = useTabContext()
const isIncognitoTab = useIncognitoTab()
const setTabTitle = useTabTitle()
const showTabToast = useTabToast()

const isLoading = ref(true)
const playlistError = ref('')
const playlistErrorRetryable = ref(false)
const playlistTitle = ref('')
const playlistDescription = ref('')
const firstVideoId = ref('')
const firstVideoPlaylistItemId = ref('')
// YouTube playlists start at their first video that the members-only settings show
const startVideoId = computed(() => {
  if (isUserPlaylistRequested.value) return firstVideoId.value
  const membersOnlyChannelIds = store.getters.getMembersOnlyChannelIdSet
  return shownPlaylistItems.value.find(video => !isVideoHiddenByPreferences(video, { membersOnlyChannelIds }))?.videoId ?? ''
})
const playlistThumbnail = ref('')
const viewCount = ref(0)
const videoCount = ref(0)
/** @type {import('vue').Ref<string | undefined>} */
const lastUpdated = ref(undefined)
const lastUpdatedDate = ref(null)
/** The local API's last update, read in the language it was requested in */
let localLastUpdatedAt = null
const dateFormat = computed(() => store.getters.getDateFormat)

function updateLastUpdatedDate() {
  if (lastUpdatedDate.value === null) return

  lastUpdated.value = formatDate(lastUpdatedDate.value, locale.value, dateFormat.value, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

watch([locale, dateFormat], updateLastUpdatedDate)
const channelName = ref('')
const channelThumbnail = ref('')
const channelId = ref('')
const infoSource = ref('local')
const showUnavailableVideosAlert = ref(false)
// Always replaced, never changed in place, so sorting and searching large
// playlists reads the videos without a reactive proxy for each
const playlistItems = shallowRef([])
const userPlaylistVisibleLimit = ref(100)
/** @type {import('vue').ShallowRef<import('youtubei.js').YT.Playlist | null>} */
const continuationData = shallowRef(null)
/** @type {import('vue').ShallowRef<import('../../helpers/api/local-feed-parsers').ShowSeason[]>} */
const showSeasons = shallowRef([])
// The season whose episodes the list shows, or '' for the whole playlist
const listedSeason = ref('')
const seasonLoading = ref(false)
const seasonError = ref('')
// Whether the seasons of the shown playlist were requested, which only shows have
let showSeasonsRequested = false
/** @type {import('vue').Ref<number | null>} */
const nextInvidiousPlaylistPage = ref(null)
const isLoadingMore = ref(false)
const nextPageError = ref('')
const playlistInEditMode = ref(false)
// Unloading the tab under memory pressure would discard unsaved edits.
watch(playlistInEditMode, editing => keepTabLoaded(tabId, 'unsavedEdits', editing))
onBeforeUnmount(() => keepTabLoaded(tabId, 'unsavedEdits', false))
const compactLayout = ref(false)
let alreadyShownNotice = false
let fetchedLocalPlaylistItemCount = 0
let playlistRequestGeneration = 0
const videoSearchQuery = ref('')
const promptOpen = ref(false)
const playlistBookmarkPending = ref(false)
const playlistPreloadPending = ref(false)
const playlistPreloadComplete = ref(false)
/** @type {(() => void) | null} */
let cancelPlaylistPreloadExpiryTimer = null
// Discards disk cache checks that a newer refresh replaced.
let playlistPreloadCompleteGeneration = 0
let playlistPreloadRun = null

const { draggedId: draggedPlaylistItemId, onPointerDown: startVideoDrag } = useGridReorder({
  itemSelector: '[data-playlist-drag-item]',
  handleSelector: '.grabBar:not(.grabBarDisabled), .videoIndexArea',
  getId: item => item.dataset.playlistItemId,
  // The grid leaves out videos hidden by preferences or removed with undo, which keep their places.
  commit: (playlistItemId, order) => moveDroppedVideo(playlistItemId, order)
})

/** @type {import('vue').ComputedRef<boolean>} */
const isVideoDragging = computed(() => draggedPlaylistItemId.value != null)

const {
  withPendingOrder,
  moveAnnouncement,
  moveVideoUp,
  moveVideoDown,
  moveVideoToTheTop,
  moveVideoToTheBottom,
  moveDroppedVideo,
  toBeDeletedPlaylistItemIds,
  pendingDeletionRemovalInProgress,
  removeVideoWithUndo: removeVideoFromPlaylist,
  removePendingVideos: removeToBeDeletedVideosSometimes,
} = usePlaylistItemEditing({
  playlistId: () => playlistId.value,
  items: playlistItems,
  shownItems: () => shownPlaylistItems.value,
  reload: () => getPlaylistInfo(),
  isLoading: () => isLoading.value,
  isDragging: isVideoDragging,
})

/** @type {import('vue').ComputedRef<'local' | 'invidious' | 'yattee'>} */
const backendPreference = computed(() => store.getters.getBackendPreference)

/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => store.getters.getBackendFallback)

const playlistPreloadAvailable = computed(() => {
  return supportsYtDlp && store.getters.getVideoPlaybackEngine === 'yt-dlp'
})

const playlistPreloadVideoIds = computed(() => [...new Set(toRaw(playlistItems.value)
  .map(video => video.videoId)
  .filter(videoId => typeof videoId === 'string' && videoId !== ''))])
// Remote playlists only load their first page before preloading, so also use their reported total
const playlistPreloadRequiresConfirmation = computed(() => {
  return store.getters.getConfirmLargePlaylistPreload && Math.max(shownVideoCount.value, playlistPreloadVideoIds.value.length) > PLAYLIST_PRELOAD_CONFIRM_THRESHOLD
})
const playlistPreloadVideoIdsKey = computed(() => playlistPreloadVideoIds.value.join('\0'))
const ytDlpPlaybackCacheKey = computed(() => buildYtDlpPlaybackCacheKey(store.getters))
const ytDlpPlaybackUseAuthentication = computed(() =>
  usesYtDlpCookiesFor(store.getters.getYtDlpCookieUses, 'playback') &&
  hasConfiguredRestrictedPlaybackAuthentication(store.getters)
)

function clearPlaylistPreloadComplete() {
  cancelPlaylistPreloadExpiryTimer?.()
  cancelPlaylistPreloadExpiryTimer = null
  playlistPreloadCompleteGeneration++
  playlistPreloadComplete.value = false
}

async function refreshPlaylistPreloadComplete() {
  cancelPlaylistPreloadExpiryTimer?.()
  cancelPlaylistPreloadExpiryTimer = null
  const generation = ++playlistPreloadCompleteGeneration

  if (isLoading.value || remainingPagesAvailable.value) {
    playlistPreloadComplete.value = false
    return
  }

  const videoIds = playlistPreloadVideoIds.value
  const cacheKey = ytDlpPlaybackCacheKey.value
  const useAuthentication = ytDlpPlaybackUseAuthentication.value
  // A running preload changes the cache for every video, so it only checks
  // the disk cache once it finishes.
  const usableUntil = playlistPreloadAvailable.value && !playlistPreloadPending.value
    ? await getStoredYtDlpPlaybackSourcesUsableUntil(videoIds, cacheKey, useAuthentication)
    : getYtDlpPlaybackSourcesUsableUntil(videoIds, cacheKey, useAuthentication)
  if (generation !== playlistPreloadCompleteGeneration) return

  playlistPreloadComplete.value = usableUntil !== null
  if (usableUntil === null) return

  cancelPlaylistPreloadExpiryTimer = runAt(refreshPlaylistPreloadComplete, usableUntil + 1)
}

const removePlaybackSourceCacheChangeListener = onYtDlpPlaybackSourceCacheChange(() => {
  refreshPlaylistPreloadComplete()
})

const noPlaylistItemsPendingDeletion = computed(() => toBeDeletedPlaylistItemIds.value.length === 0)

const pendingDeletionIds = computed(() => new Set(toBeDeletedPlaylistItemIds.value))

/**
 * Leaves out the videos whose removal can still be undone.
 * @param {object[]} items
 */
function withoutPendingDeletions(items) {
  if (noPlaylistItemsPendingDeletion.value) return items
  const ids = pendingDeletionIds.value
  return items.filter((v) => !ids.has(v.playlistItemId))
}

const shownPlaylistItems = computed(() => withoutPendingDeletions(playlistItems.value))

const hasPublishedDates = computed(() =>
  shownPlaylistItems.value.some(video => typeof video.published === 'number' && !isNaN(video.published) && video.published !== 0)
)

const remoteSortOrderValues = computed(() => getRemotePlaylistSortOrderValues(hasPublishedDates.value, playlistId.value))

/** @type {import('vue').ComputedRef<string>} */
const userPlaylistSortOrder = computed(() => store.getters.getUserPlaylistSortOrder)
const remoteSortOrder = ref(SORT_BY_VALUES.Custom)

// Playlists without their own sort order follow the setting; remote playlists start in YouTube's order
const sortOrder = computed(() => {
  if (!isUserPlaylistRequested.value) {
    return remoteSortOrderValues.value.includes(remoteSortOrder.value)
      ? remoteSortOrder.value
      : SORT_BY_VALUES.Custom
  }
  return getPlaylistSortOrder(selectedUserPlaylist.value, userPlaylistSortOrder.value)
})

const playlistId = computed(() => route.params.id)

const linkedPlaylistThumbnail = computed(() => {
  return typeof route.query.playlistThumbnail === 'string'
    ? route.query.playlistThumbnail
    : ''
})

/** @type {import('vue').ComputedRef<'grid' | 'fullWidth' | 'list'>} */
const playlistViewType = computed(() => store.getters.getPlaylistViewType)

// A sticky top bar would cover too much of small windows, so they show the
// playlist info like list view does. This never changes the item layout.
/** @type {import('vue').ComputedRef<'grid' | 'list'>} */
// The TV layout keeps the playlist's details beside its videos, so the videos
// start on the first screen.
const pageLayout = computed(() => store.getters.getTvLayout || compactLayout.value || playlistViewType.value === 'list' ? 'list' : 'grid')

// Matches the media query in Playlist.scss that puts the playlist info above the videos
const stackedLayout = usePhoneLayout('(max-width: 850px)')
const controlsCollapsed = computed(() => stackedLayout.value && !playlistInEditMode.value)

/** @type {import('vue').ComputedRef<boolean>} */
const userPlaylistsReady = computed(() => store.getters.getPlaylistsReady)

const selectedUserPlaylist = computed(() => {
  const playlistId_ = playlistId.value

  if (
    !isUserPlaylistRequested.value ||
    playlistId_ == null ||
    playlistId_ === ''
  ) {
    return null
  }

  return store.getters.getPlaylist(playlistId_)
})

/** @type {import('vue').ComputedRef<number | undefined>} */
const selectedUserPlaylistLastUpdatedAt = computed(() => selectedUserPlaylist.value?.lastUpdatedAt)

/** @type {import('vue').ComputedRef<any[]>} */
const selectedUserPlaylistVideos = computed(() => selectedUserPlaylist.value?.videos ?? [])

const selectedUserPlaylistVideoCount = computed(() => selectedUserPlaylistVideos.value.length)

const moreVideoDataAvailable = computed(() => {
  if (isUserPlaylistRequested.value) {
    return userPlaylistVisibleLimit.value < filteredPlaylistItems.value.length
  }
  if (infoSource.value === 'invidious') {
    return nextInvidiousPlaylistPage.value !== null
  }
  return continuationData.value !== null
})

const processedVideoSearchQuery = computed(() => videoSearchQuery.value.trim())

const playlistInVideoSearchMode = computed(() => processedVideoSearchQuery.value !== '')

/** @type {import('vue').ComputedRef<string>} */
const searchQueryTextRequested = computed(() => route.query.searchQueryText ?? '')
const searchQueryTextPresent = computed(() => {
  const searchQueryText = searchQueryTextRequested.value
  return typeof searchQueryText === 'string' && searchQueryText !== ''
})

const isUserPlaylistRequested = computed(() => route.query.playlistType === 'user')

// Shows are playlists whose episodes YouTube also lists by season
const isShowRequested = computed(() => route.query.show === '1')

/** @type {import('vue').ComputedRef<string>} */
const requestedSeason = computed(() => typeof route.query.season === 'string' ? route.query.season : '')

function findRequestedSeason() {
  return showSeasons.value.find(season => season.season === requestedSeason.value)
}

const selectedSeason = computed(() => findRequestedSeason()?.season ?? '')

// A show with one season would list the same episodes either way
const seasonSelectShown = computed(() => showSeasons.value.length > 1)

const seasonSelectValues = computed(() => ['', ...showSeasons.value.map(season => season.season)])

const seasonSelectNames = computed(() => [t('Playlist.All Seasons'), ...showSeasons.value.map(season => season.title)])

/** @param {string} season */
function changeSeason(season) {
  replaceRouteParameter('season', season)
}

const { options: seasonOptions, mobileActions: seasonMobileActions } = useSortMenu(seasonSelectValues, seasonSelectNames, selectedSeason, changeSeason)

const isMix = computed(() => !isUserPlaylistRequested.value && isEndlessMix(playlistId.value))

// The pages that searching, sorting, preloading, and selecting downloads load
// first. A mix has no last page, so those cover only the videos loaded so far.
const remainingPagesAvailable = computed(() => !isUserPlaylistRequested.value && !isMix.value && moreVideoDataAvailable.value)

watch(
  [
    playlistPreloadVideoIdsKey,
    ytDlpPlaybackCacheKey,
    ytDlpPlaybackUseAuthentication,
    isLoading,
    remainingPagesAvailable,
  ],
  refreshPlaylistPreloadComplete
)

const isPlaylistBookmarked = computed(() => {
  return !isUserPlaylistRequested.value && store.getters.getPlaylistBookmark(playlistId.value) != null
})

// Invidious sends a timestamp, the local API the text shown in the header
function remotePlaylistUpdatedAt() {
  return lastUpdatedDate.value?.getTime() ?? localLastUpdatedAt
}

let bookmarkMetadataSave = Promise.resolve()

function playlistBookmarkMetadata() {
  return {
    title: playlistTitle.value,
    description: playlistDescription.value,
    thumbnailUrl: playlistThumbnail.value || (firstVideoId.value
      ? `https://i.ytimg.com/vi/${firstVideoId.value}/mqdefault.jpg`
      : null),
    videoCount: videoCount.value,
    uploaderId: channelId.value || playlistId.value,
    uploaderName: channelName.value || playlistTitle.value,
    uploaderAvatar: channelThumbnail.value,
    updatedAt: remotePlaylistUpdatedAt(),
    isShow: isShowRequested.value,
  }
}

function refreshPlaylistBookmarkMetadata() {
  const id = playlistId.value
  const metadata = playlistBookmarkMetadata()
  const scope = getDataScope()

  // The original owner name can arrive while an earlier save is still running.
  // Saving in order compares each refresh against what the previous one saved.
  const save = bookmarkMetadataSave.then(async () => {
    // Another profile has its own bookmarks.
    if (getDataScope() !== scope) return
    const bookmark = store.getters.getPlaylistBookmark(id)
    if (bookmark == null) return

    const updated = updatePlaylistBookmarkMetadata(bookmark, metadata)
    if (updated !== bookmark) await store.dispatch('savePlaylistBookmark', updated)
  })
  bookmarkMetadataSave = save.catch(() => {})
  return save
}

async function togglePlaylistBookmark() {
  if (playlistBookmarkPending.value || isUserPlaylistRequested.value) return

  playlistBookmarkPending.value = true
  try {
    const metadata = playlistBookmarkMetadata()
    const saved = isPlaylistBookmarked.value
      ? await store.dispatch('removePlaylistBookmark', playlistId.value)
      : await store.dispatch('savePlaylistBookmark', createPlaylistBookmark({
          ...metadata,
          id: playlistId.value,
          thumbnailUrl: linkedPlaylistThumbnail.value || metadata.thumbnailUrl,
        }))

    if (!saved) {
      showTabToast({
        message: t('User Playlists.SinglePlaylistView.Toast["There was an issue with updating this playlist."]'),
        icon: ['fas', 'circle-exclamation'],
      })
    }
  } finally {
    playlistBookmarkPending.value = false
  }
}

async function preloadPlaylist() {
  if (!playlistPreloadAvailable.value || playlistPreloadPending.value || playlistPreloadComplete.value) return

  const requestGeneration = playlistRequestGeneration
  playlistPreloadPending.value = true
  const progressOperation = startProgressBarOperation(store, {
    icon: ['fas', 'forward'],
    message: t('Playlist.Preloading Playlist'),
    percentage: 0,
  })
  const preloadRun = { progressOperation }
  playlistPreloadRun = preloadRun
  try {
    while (remainingPagesAvailable.value && nextPageError.value === '') {
      if (isLoadingMore.value) {
        await new Promise(resolve => {
          const stop = watch(isLoadingMore, loading => {
            if (!loading) {
              stop()
              resolve()
            }
          })
        })
        if (requestGeneration !== playlistRequestGeneration) return
        if (!remainingPagesAvailable.value || nextPageError.value !== '') break
      }

      await getNextPage()
      if (requestGeneration !== playlistRequestGeneration) return
    }

    if (remainingPagesAvailable.value) {
      showTabToast({
        message: t('Playlist.Playlist Preload Pagination Failed'),
        icon: ['fas', 'circle-exclamation'],
      })
      return
    }

    const videoIds = playlistPreloadVideoIds.value
    progressOperation.update({
      message: t('Playlist.Playlist Preload Progress', {
        completed: 0,
        requested: videoIds.length,
      }),
    })
    reserveYtDlpPlaybackSourceCache(videoIds.length)

    const result = await preloadYtDlpPlaybackSources(videoIds, {
      concurrency: store.getters.getYtDlpPreloadConcurrency,
      loadSource: videoId => getYtDlpPlaybackSource(
        videoId,
        ytDlpPlaybackCacheKey.value,
        ytDlpPlaybackUseAuthentication.value,
        false,
        true,
        false,
        false,
        !isIncognitoTab.value
      ),
      onProgress: preloadProgress => {
        if (requestGeneration !== playlistRequestGeneration) return

        progressOperation.update({
          message: t('Playlist.Playlist Preload Progress', preloadProgress),
          percentage: preloadProgress.requested === 0
            ? 0
            : preloadProgress.completed / preloadProgress.requested * 100,
        })
      },
    })
    if (requestGeneration !== playlistRequestGeneration) return

    if (result.requested > 0 && result.failed === 0) {
      refreshPlaylistPreloadComplete()
    } else {
      clearPlaylistPreloadComplete()
    }

    showTabToast({
      message: result.failed === 0
        ? t('Playlist.Playlist Preload Complete', { count: result.preloaded })
        : t('Playlist.Playlist Preload Partial', result),
      icon: result.failed === 0 ? ['fas', 'check'] : ['fas', 'circle-exclamation'],
    })
  } finally {
    progressOperation.finish()
    if (playlistPreloadRun === preloadRun) {
      playlistPreloadRun = null
      playlistPreloadPending.value = false
    }
  }
}

function releasePlaylistPreloadUi() {
  if (playlistPreloadRun === null) return

  playlistPreloadRun.progressOperation.finish()
  playlistPreloadRun = null
  playlistPreloadPending.value = false
}

/** @type {import('vue').ComputedRef<string | undefined>} */
const quickBookmarkPlaylistId = computed(() => store.getters.getActiveQuickBookmarkTargetPlaylistId)

const quickBookmarkButtonEnabled = computed(() => {
  if (selectedUserPlaylist.value == null) { return true }

  return selectedUserPlaylist.value?._id !== quickBookmarkPlaylistId.value
})

// User playlists keep their members-only videos, YouTube playlists follow the channel settings
function filterAvailablePlaylistItems(items) {
  if (isUserPlaylistRequested.value) return items

  const membersOnlyChannelIds = store.getters.getMembersOnlyChannelIdSet
  return items.filter(video => !isVideoHiddenByPreferences(video, { membersOnlyChannelIds }))
}

const availablePlaylistItems = computed(() => filterAvailablePlaylistItems(sortedPlaylistItems.value))

/**
 * The videos that matched the last finished search, or null before one finished
 * @type {import('vue').ShallowRef<any[] | null>}
 */
const searchedPlaylistItems = shallowRef(null)
let playlistItemSearchGeneration = 0

// Searching a long playlist can take longer than a frame, so the search runs in
// batches between which input stays responsive. The search runs again when a
// title or channel it searched changes, and its last results stay until then.
watch(() => {
  const query = processedVideoSearchQuery.value
  if (query === '') return null
  const items = availablePlaylistItems.value
  readSearchFields(items, VIDEO_SEARCH_FIELDS)
  return [items, query, locale.value]
}, async (search) => {
  const generation = ++playlistItemSearchGeneration
  if (search === null) {
    searchedPlaylistItems.value = null
    return
  }
  const [items, query, locale_] = search
  const matches = await filterBySearchAsync(items, query, VIDEO_SEARCH_FIELDS, { locale: locale_ }, () => generation !== playlistItemSearchGeneration)
  if (matches !== null) searchedPlaylistItems.value = matches
}, { immediate: true })

const filteredPlaylistItems = computed(() => {
  if (processedVideoSearchQuery.value === '') return availablePlaylistItems.value
  return searchedPlaylistItems.value ?? availablePlaylistItems.value
})

const isSortOrderCustom = computed(() => sortOrder.value === SORT_BY_VALUES.Custom)

/** The list as last shown, kept while a sort order waits for the remaining pages */
let lastSortedPlaylistItems = []

// Including the videos whose removal is pending, so the list does not sort
// again for each removal and its undo.
const sortedPlaylistItemsWithPendingDeletions = computed(() => {
  if (isSortedByYouTube(selectedUserPlaylist.value, sortOrder.value)) {
    return playlistItems.value
  }
  const videos = isDurationSortOrder(sortOrder.value) ? getPlaylistItemsWithDuration() : playlistItems.value
  return isUserPlaylistRequested.value
    ? getSortedPlaylistItems(videos, sortOrder.value, locale.value)
    : getSortedRemotePlaylistItems(playlistId.value, videos, sortOrder.value, locale.value)
})

// Sorting the loaded pages after each one would reorder the list on every page,
// so until the last one is in, the list stays as it was and sorts once.
const sortedPlaylistItems = computed(() => {
  if (loadingPagesForSort.value) return lastSortedPlaylistItems
  const items = withoutPendingDeletions(sortedPlaylistItemsWithPendingDeletions.value)
  lastSortedPlaylistItems = items
  return items
})

const visiblePlaylistItems = computed(() => {
  if (!isUserPlaylistRequested.value) return filteredPlaylistItems.value
  // Only the rendered cards follow edits of the saved videos themselves
  return filteredPlaylistItems.value.slice(0, userPlaylistVisibleLimit.value).map(video => reactive(video))
})

// The search only sees loaded videos, so YouTube playlists load their remaining pages while searching
const loadingPagesForSearch = computed(() =>
  playlistInVideoSearchMode.value && remainingPagesAvailable.value && nextPageError.value === ''
)

// Sorting only sees loaded videos, so YouTube playlists load their remaining pages while sorted
const loadingPagesForSort = computed(() =>
  !isSortOrderCustom.value && remainingPagesAvailable.value && nextPageError.value === ''
)

// Another page would keep reordering a sorted mix, and a search without results
// would keep the end of the list in view and load page after page.
const nextPageAvailable = computed(() =>
  moreVideoDataAvailable.value && !(isMix.value && (playlistInVideoSearchMode.value || !isSortOrderCustom.value))
)

const sortLoadingProgress = computed(() => {
  // A season's episode count is only known once all of them are loaded
  if (listedSeason.value !== '') return null

  const loadedVideos = playlistItems.value.length
  // Like the playlist's video count, the raw local entry count includes hidden entries.
  // It changes together with the loaded videos, which makes this update.
  const loaded = infoSource.value === 'local' ? fetchedLocalPlaylistItemCount : loadedVideos
  const total = Math.max(loaded, videoCount.value)
  return {
    loaded,
    total,
    text: t('Playlist.Sort Loading Progress', { loaded: formatNumber(loaded), total: formatNumber(total) }),
  }
})

// The download prompt's video selection lists every video, so it loads the remaining pages too
const downloadVideoSelectionOpen = ref(false)
const loadingPagesForDownload = computed(() =>
  downloadVideoSelectionOpen.value && remainingPagesAvailable.value && nextPageError.value === ''
)

watch([loadingPagesForSearch, loadingPagesForSort, loadingPagesForDownload, isLoadingMore, isLoading], () => {
  if ((loadingPagesForSearch.value || loadingPagesForSort.value || loadingPagesForDownload.value) && !isLoadingMore.value && !isLoading.value) getNextPage()
})

const sortShown = computed(() => {
  if (availablePlaylistItems.value.length === 0 && !moreVideoDataAvailable.value) return false
  return isUserPlaylistRequested.value
    ? shownPlaylistItems.value.length > 1
    : availablePlaylistItems.value.length > 1 || !isSortOrderCustom.value
})

const sortOrderIcon = computed(() => getIconForSortPreference(sortOrder.value))

const USER_SORT_BY_SELECT_VALUES = Object.values(SORT_BY_VALUES)

const sortBySelectValues = computed(() =>
  isUserPlaylistRequested.value ? USER_SORT_BY_SELECT_VALUES : remoteSortOrderValues.value
)

const sortBySelectNames = computed(() => {
  return sortBySelectValues.value.map((k) => {
    switch (k) {
      case SORT_BY_VALUES.Custom:
        return isUserPlaylistRequested.value ? t('Playlist.Sort By.Custom') : t('Playlist.Sort By.Default')
      case SORT_BY_VALUES.DateAddedNewest:
        return t('Playlist.Sort By.DateAddedNewest')
      case SORT_BY_VALUES.DateAddedOldest:
        return t('Playlist.Sort By.DateAddedOldest')
      case SORT_BY_VALUES.PublishedNewest:
        return t('Playlist.Sort By.PublishedNewest')
      case SORT_BY_VALUES.PublishedOldest:
        return t('Playlist.Sort By.PublishedOldest')
      case SORT_BY_VALUES.VideoTitleAscending:
        return t('Playlist.Sort By.VideoTitleAscending')
      case SORT_BY_VALUES.VideoTitleDescending:
        return t('Playlist.Sort By.VideoTitleDescending')
      case SORT_BY_VALUES.AuthorAscending:
        return t('Playlist.Sort By.AuthorAscending')
      case SORT_BY_VALUES.AuthorDescending:
        return t('Playlist.Sort By.AuthorDescending')
      case SORT_BY_VALUES.VideoDurationAscending:
        return t('Playlist.Sort By.VideoDurationAscending')
      case SORT_BY_VALUES.VideoDurationDescending:
        return t('Playlist.Sort By.VideoDurationDescending')
      default:
        console.error(`Unknown sort: ${k}`)
        return k
    }
  })
})

/**
 * @param {string} value
 */
function updatePlaylistSortOrder(value) {
  if (!isUserPlaylistRequested.value) {
    remoteSortOrder.value = value
    return
  }
  store.dispatch('updatePlaylistSortOrder', { _id: playlistId.value, sortOrder: value })
}

/** @type {import('vue').ComputedRef<number>} */
const totalPlaylistDuration = computed(() => sumDurations(video => video.lengthSeconds))

const { getSecondsAtStartingSpeed } = useStartingSpeed(() => selectedUserPlaylist.value)

/** @type {import('vue').ComputedRef<number>} */
const totalPlaylistDurationAtSpeed = computed(() => sumDurations(getSecondsAtStartingSpeed))

/** @param {(video: object) => unknown} getSeconds */
function sumDurations(getSeconds) {
  return shownPlaylistItems.value.reduce((sum, video) => {
    const seconds = getSeconds(video)
    return typeof seconds === 'number' ? sum + seconds : sum
  }, 0)
}

const isDurationApproximate = computed(() => {
  return shownPlaylistItems.value.some((video) => typeof video.lengthSeconds !== 'number')
})

// User playlist search results keep their playlist position. YouTube ones keep the number they
// have without a search, which skips hidden videos. Duration sorting copies user playlist items,
// so those are matched by their unique playlistItemId
const shownPlaylistItemIndexes = computed(() => {
  const items = isUserPlaylistRequested.value ? shownPlaylistItems.value : availablePlaylistItems.value
  return new Map(items.map((item, index) => [item.playlistItemId ?? item, index]))
})

// Items without a position show no thumbnail number.
function shownPlaylistItemIndex(item) {
  return shownPlaylistItemIndexes.value.get(item.playlistItemId ?? item) ?? null
}

// The external player loads the whole YouTube playlist, so its start counts hidden videos too.
// Duration sorting can copy items missing a length, so match by stable item identity
const playlistItemPositions = computed(() => new Map(
  shownPlaylistItems.value.map((item, index) => [
    isUserPlaylistRequested.value ? (item.playlistItemId ?? item) : (item.index ?? item),
    index,
  ])
))

const shownPlaylistItemCount = computed(() => shownPlaylistItems.value)

// YouTube doesn't say how many videos a mix has, so the loaded ones count
const shownVideoCount = computed(() => isUserPlaylistRequested.value || !Number.isFinite(videoCount.value)
  ? shownPlaylistItemCount.value.length
  : videoCount.value)

function getPlaylistInfo() {
  isLoading.value = true
  playlistError.value = ''
  playlistErrorRetryable.value = false
  nextPageError.value = ''

  if (isUserPlaylistRequested.value) {
    if (!userPlaylistsReady.value) { return }

    if (selectedUserPlaylist.value != null) {
      parseUserPlaylist(selectedUserPlaylist.value)
    } else {
      isLoading.value = false
      playlistError.value = t('User Playlists.SinglePlaylistView.Toast.This playlist does not exist')
      showTabToast({
        message: t('User Playlists.SinglePlaylistView.Toast.This playlist does not exist'),
        icon: ['fas', 'circle-exclamation'],
      })
    }
  } else {
    if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backendPreference.value)) {
      return getPlaylistInvidious()
    } else {
      return getPlaylistLocal()
    }
  }
}

const getPlaylistInfoDebounce = debounce(getPlaylistInfo, 100)

function resetState() {
  playlistRequestGeneration++
  releasePlaylistPreloadUi()
  clearPlaylistPreloadComplete()
  isLoading.value = true
  playlistTitle.value = ''
  playlistDescription.value = ''
  firstVideoId.value = ''
  playlistThumbnail.value = ''
  viewCount.value = 0
  videoCount.value = 0
  lastUpdated.value = undefined
  lastUpdatedDate.value = null
  localLastUpdatedAt = null
  channelName.value = ''
  channelThumbnail.value = ''
  channelId.value = ''
  infoSource.value = 'local'
  showUnavailableVideosAlert.value = false
  playlistItems.value = []
  continuationData.value = null
  showSeasons.value = []
  showSeasonsRequested = false
  listedSeason.value = ''
  seasonLoading.value = false
  seasonError.value = ''
  nextInvidiousPlaylistPage.value = null
  isLoadingMore.value = false
  nextPageError.value = ''
  playlistError.value = ''
  playlistErrorRetryable.value = false
  fetchedLocalPlaylistItemCount = 0
  flushPlaylistIndexSave()
  indexedPlaylistVideos = []
  playlistIndexSaved = false
  downloadVideoSelectionOpen.value = false
  remoteSortOrder.value = SORT_BY_VALUES.Custom
  alreadyShownNotice = false
}

/**
 * The videos of the shown playlist from its first one, for the channel
 * index, which keeps the members-only videos the page leaves out.
 * @type {object[]}
 */
let indexedPlaylistVideos = []

/**
 * Saves the videos loaded so far to the channel index, see src/channelIndex.js.
 * Uploads lists and mixes are not playlists of the channel's Playlists tab,
 * and incognito tabs leave no trace.
 * @param {object[]} videos
 * @param {boolean} complete
 */
function savePlaylistToChannelIndex(videos, complete) {
  if (isIncognitoTab.value || !store.getters.getSaveChannelData || /^(UU|RD|LL$|WL$)/.test(playlistId.value)) return
  clearTimeout(pendingPlaylistIndexSave?.timer)
  const args = [playlistId.value, channelId.value || null, videos, complete, videoCount.value]
  // Each save sends the whole list, so pages loaded back to back, such as for
  // searching or sorting, save once they stop instead of each time.
  if (complete || !playlistIndexSaved) {
    pendingPlaylistIndexSave = null
    playlistIndexSaved = true
    saveIndexedPlaylist(...args)
  } else {
    pendingPlaylistIndexSave = { args, timer: setTimeout(flushPlaylistIndexSave, 1500) }
  }
}

/** @type {{ args: Parameters<typeof saveIndexedPlaylist>, timer: ReturnType<typeof setTimeout> } | null} */
let pendingPlaylistIndexSave = null
let playlistIndexSaved = false

function flushPlaylistIndexSave() {
  if (pendingPlaylistIndexSave === null) return
  const { args, timer } = pendingPlaylistIndexSave
  pendingPlaylistIndexSave = null
  clearTimeout(timer)
  saveIndexedPlaylist(...args)
}

async function getPlaylistLocal() {
  const requestGeneration = playlistRequestGeneration
  const requestedPlaylistId = playlistId.value
  const requestIsCurrent = () => requestGeneration === playlistRequestGeneration && requestedPlaylistId === playlistId.value

  try {
    // Without its seasons, a show is still a playlist
    showSeasonsRequested = isShowRequested.value
    const showRequest = showSeasonsRequested
      ? getLocalShowSeason(requestedPlaylistId).catch((error) => {
          console.error(error)
          return null
        })
      : null
    const [result, show] = await Promise.all([requestLocalWithFallback({ backend: backendPreference.value, fallback: backendFallback.value }, undefined, signal => getLocalPlaylist(requestedPlaylistId, signal)), showRequest])
    if (!requestIsCurrent()) return

    showSeasons.value = show?.seasons ?? []
    // A later link to the show tries again
    if (show == null) showSeasonsRequested = false
    const season = findRequestedSeason()
    const listResult = season ? (await getLocalShowSeason(requestedPlaylistId, season.params)).playlist : result
    if (!requestIsCurrent()) return
    listedSeason.value = season?.season ?? ''

    const channelName_ = getLocalPlaylistChannelName(result.info)
    // A season's episodes take the playlist's channel
    channelName.value = channelName_ ?? ''
    channelId.value = result.info.author?.id

    const playlistItems_ = parseListedLocalPlaylistPage(listResult, 0)
    fetchedLocalPlaylistItemCount = listResult.items.length

    playlistTitle.value = result.info.title
    playlistDescription.value = result.info.description ?? ''
    firstVideoId.value = playlistItems_[0]?.videoId ?? ''
    playlistThumbnail.value = result.info.thumbnails[0]?.url ?? ''
    viewCount.value = parseInRequestLanguage(result, () => parseViewCountText(result.info.views))
    videoCount.value = extractNumberFromString(result.info.total_items)
    // YouTube.js names a missing date N/A
    lastUpdated.value = result.info.last_updated !== 'N/A' ? (result.info.last_updated ?? '') : ''
    localLastUpdatedAt = parseInRequestLanguage(result, () => parseLocalPlaylistLastUpdated(lastUpdated.value))
    lastUpdatedDate.value = null
    channelThumbnail.value = result.info.author?.best_thumbnail?.url ?? ''
    infoSource.value = 'local'
    // The menu item's text is translated, but its browse parameters aren't
    showUnavailableVideosAlert.value = result.menu?.items?.some((item) => item.text === 'Show unavailable videos' ||
      ['wgYCCAA%3D', 'wgYCCAA='].includes(item.endpoint?.payload?.params))

    // YouTube translates the owner's name; the original one comes from the channel's feed.
    const preferOriginalChannelName = store.getters.getAvoidTranslation === 'entire_app'
    store.dispatch('updateSubscriptionDetails', {
      channelThumbnailUrl: channelThumbnail.value,
      channelName: preferOriginalChannelName ? undefined : channelName_,
      channelId: channelId.value
    })
    if (preferOriginalChannelName && channelId.value) {
      const ownerId = channelId.value
      getOriginalChannelName(ownerId).then(originalName => {
        if (!originalName || !requestIsCurrent()) return
        channelName.value = originalName
        store.dispatch('updateSubscriptionDetails', { channelId: ownerId, channelName: originalName })
        updatePageTitle()
        refreshPlaylistBookmarkMetadata().catch(error => console.error(error))
      })
    }

    playlistItems.value = playlistItems_
    indexedPlaylistVideos = []
    indexListedLocalPlaylistPage(listResult)

    await refreshPlaylistBookmarkMetadata()
    if (!requestIsCurrent()) return

    continueListedLocalPlaylist(listResult)

    updatePageTitle()

    isLoading.value = false
    // The route can have named another season, or the playlist as a show, in the meantime
    reconcileListedSeason()
  } catch (err) {
    if (!requestIsCurrent()) return

    if (err?.message?.includes('This playlist type is unviewable') || isLocalPlaylistAlertError(err)) {
      showUnviewablePlaylistError()
      return
    }

    console.error(err)

    if (backendPreference.value === 'local' && backendFallback.value) {
      console.warn('Falling back to Invidious API')
      return getPlaylistInvidious()
    } else {
      updatePageTitle()
      isLoading.value = false
      playlistError.value = t("User Playlists.SinglePlaylistView['This playlist could not be loaded.']")
      playlistErrorRetryable.value = true
    }
  }
}

/**
 * A page of the playlist or of the listed season. A season's episodes have no
 * position in the playlist, so the watch page finds them by their video, and no
 * byline, so they name the show's channel.
 * @param {import('youtubei.js').YT.Playlist} result
 * @param {number} offset the number of entries before this page
 */
function parseListedLocalPlaylistPage(result, offset) {
  if (listedSeason.value === '') {
    return parseInRequestLanguage(result, () => parseLocalPlaylistPage(result.items, offset))
  }

  const author = channelName.value || undefined
  const authorId = channelId.value || null
  return parseInRequestLanguage(result, () => parseLocalPlaylistPage(result.items, null))
    .map(video => video.author == null && video.authorId == null ? { ...video, author, authorId } : video)
}

/**
 * Saves the playlist's videos to the channel index, which a season's would replace.
 * @param {import('youtubei.js').YT.Playlist} result
 */
function indexListedLocalPlaylistPage(result) {
  if (listedSeason.value !== '') return

  indexedPlaylistVideos = indexedPlaylistVideos.concat(parseInRequestLanguage(result, () => parseIndexedPlaylistPage(result.items)))
  savePlaylistToChannelIndex(indexedPlaylistVideos, !result.has_continuation)
}

/**
 * Keeps the first page's continuation, and fills that page when unplayable entries were
 * filtered out. The raw item count bounds automatic continuation loading to the playlist size.
 * @param {import('youtubei.js').YT.Playlist} result
 */
function continueListedLocalPlaylist(result) {
  if (!result.has_continuation) return

  continuationData.value = result
  if (playlistItems.value.length < 100 && fetchedLocalPlaylistItemCount < videoCount.value) {
    getNextPageLocal()
  }
}

/**
 * Lists the episodes of the season the route names, or the whole playlist.
 */
async function listSelectedSeason() {
  const season = findRequestedSeason()
  const requestGeneration = ++playlistRequestGeneration
  const requestedPlaylistId = playlistId.value
  const requestIsCurrent = () => requestGeneration === playlistRequestGeneration && requestedPlaylistId === playlistId.value

  releasePlaylistPreloadUi()
  flushPlaylistIndexSave()
  listedSeason.value = season?.season ?? ''
  playlistItems.value = []
  continuationData.value = null
  fetchedLocalPlaylistItemCount = 0
  indexedPlaylistVideos = []
  playlistIndexSaved = false
  isLoadingMore.value = false
  nextPageError.value = ''
  seasonError.value = ''
  seasonLoading.value = true

  try {
    const result = season
      ? (await getLocalShowSeason(requestedPlaylistId, season.params)).playlist
      : await getLocalPlaylist(requestedPlaylistId)
    if (!requestIsCurrent()) return

    playlistItems.value = parseListedLocalPlaylistPage(result, 0)
    fetchedLocalPlaylistItemCount = result.items.length
    indexListedLocalPlaylistPage(result)
    continueListedLocalPlaylist(result)
  } catch (error) {
    if (!requestIsCurrent()) return

    console.error(error)
    seasonError.value = season
      ? t('Playlist.Season Load Failed')
      : t("User Playlists.SinglePlaylistView['This playlist could not be loaded.']")
  } finally {
    if (requestIsCurrent()) seasonLoading.value = false
  }
}

function showUnviewablePlaylistError() {
  updatePageTitle()
  isLoading.value = false
  playlistError.value = t("User Playlists['This playlist is private or does not exist.']")
}

async function getPlaylistInvidious() {
  const requestGeneration = playlistRequestGeneration
  const requestedPlaylistId = playlistId.value
  const requestIsCurrent = () => requestGeneration === playlistRequestGeneration && requestedPlaylistId === playlistId.value

  try {
    const result = await invidiousGetPlaylistInfo(requestedPlaylistId, undefined, invidiousFallbackSignal({ backend: backendPreference.value, fallback: backendFallback.value }))
    if (!requestIsCurrent()) return

    playlistTitle.value = result.title
    playlistDescription.value = result.description
    firstVideoId.value = result.videos[0]?.videoId ?? ''
    viewCount.value = result.viewCount
    videoCount.value = result.videoCount
    channelName.value = result.author
    const authorThumbnail = result.authorThumbnails.at(-1)?.url ?? null
    channelThumbnail.value = youtubeImageUrlToInvidious(authorThumbnail)
    channelId.value = result.authorId
    infoSource.value = 'invidious'

    store.dispatch('updateSubscriptionDetails', {
      channelThumbnailUrl: authorThumbnail,
      channelName: channelName.value,
      channelId: channelId.value
    })

    lastUpdatedDate.value = result.updated == null ? null : new Date(result.updated * 1000)
    updateLastUpdatedDate()

    playlistItems.value = result.videos
    await refreshPlaylistBookmarkMetadata()
    if (!requestIsCurrent()) return
    const hasMorePages = hasMoreInvidiousPlaylistPages(
      result.videoCount,
      1,
      result.videos.length,
      result.pageVideoCount
    )
    savePlaylistToChannelIndex(result.videos, !hasMorePages)
    nextInvidiousPlaylistPage.value = hasMorePages
      ? 2
      : null

    updatePageTitle()

    isLoading.value = false
  } catch (err) {
    if (!requestIsCurrent()) return

    console.error(err)

    if (err?.message?.includes('Could not extract playlistSidebarRenderer')) {
      showUnviewablePlaylistError()
      return
    }

    if (process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backendPreference.value) && backendFallback.value) {
      showInvidiousFallbackToast(backendPreference.value)
      return getPlaylistLocal()
    } else {
      updatePageTitle()
      isLoading.value = false
      playlistError.value = t("User Playlists.SinglePlaylistView['This playlist could not be loaded.']")
      playlistErrorRetryable.value = true
    }
  }
}

function parseUserPlaylist(playlist) {
  playlistTitle.value = playlist.playlistName
  playlistDescription.value = playlist.description ?? ''

  if (playlist.videos.length > 0) {
    firstVideoId.value = playlist.videos[0].videoId
    firstVideoPlaylistItemId.value = playlist.videos[0].playlistItemId
  } else {
    firstVideoId.value = ''
    firstVideoPlaylistItemId.value = ''
  }

  lastUpdatedDate.value = new Date(playlist.lastUpdatedAt)
  updateLastUpdatedDate()
  viewCount.value = 0
  channelName.value = ''
  channelThumbnail.value = ''
  channelId.value = ''
  infoSource.value = 'user'

  // Without undoing moves that are still being saved. Raw, as sorting and
  // adding up thousands of videos through reactive proxies is many times slower.
  playlistItems.value = withPendingOrder(playlist._id, toRaw(playlist.videos))

  updatePageTitle()

  isLoading.value = false
}

// react to route changes...
watch(playlistId, () => {
  if (!isOwnRoute()) {
    // Responses for the playlist the page is leaving are no longer shown
    playlistRequestGeneration++
    return
  }
  // Another playlist opens in the same page, which runs no navigation hook
  removeToBeDeletedVideosSometimes()
  resetState()
  // The search box and edit mode start fresh for the next playlist, so their state must too.
  videoSearchQuery.value = searchQueryTextPresent.value ? searchQueryTextRequested.value : ''
  playlistInEditMode.value = false
  getPlaylistInfoDebounce()
})

/**
 * Lists the season the route names, after loading the seasons when a link
 * opened the shown playlist again as a show.
 */
async function reconcileListedSeason() {
  if (!isOwnRoute() || isLoading.value || playlistError.value || infoSource.value !== 'local') return

  if (isShowRequested.value && !showSeasonsRequested) {
    showSeasonsRequested = true
    const requestGeneration = playlistRequestGeneration
    const requestedPlaylistId = playlistId.value
    try {
      const { seasons } = await getLocalShowSeason(requestedPlaylistId)
      if (requestGeneration !== playlistRequestGeneration || requestedPlaylistId !== playlistId.value) return
      showSeasons.value = seasons
      // A saved playlist opened as a show reopens as one
      refreshPlaylistBookmarkMetadata().catch(error => console.error(error))
    } catch (error) {
      console.error(error)
      // Without its seasons, a show is still a playlist; a later link to it tries again
      if (requestGeneration === playlistRequestGeneration && requestedPlaylistId === playlistId.value) showSeasonsRequested = false
      return
    }
  }

  if (selectedSeason.value !== listedSeason.value || seasonError.value) listSelectedSeason()
}

// Choosing a season, or going back to the previous one, lists its episodes
watch([requestedSeason, isShowRequested], reconcileListedSeason)

watch(userPlaylistsReady, () => {
  // Fetch from local store when playlist data ready
  if (!isUserPlaylistRequested.value) { return }

  getPlaylistInfoDebounce()
})

// Opening a synced playlist brings in changes on YouTube, also moved videos,
// which the sync does not see, and opening a copied one can add new videos of
// its source.
watch([playlistId, userPlaylistsReady], () => {
  if (!isUserPlaylistRequested.value || !selectedUserPlaylist.value) return
  if (selectedUserPlaylist.value.youTube) refreshYouTubePlaylist(selectedUserPlaylist.value._id)
  addNewSourceVideosToPlaylist(selectedUserPlaylist.value._id, { ifOlderThan: 60_000 })
}, { immediate: true })

// Fetch from local store when current user playlist changed
watch(selectedUserPlaylist, () => {
  if (!isUserPlaylistRequested.value) { return }

  getPlaylistInfoDebounce()
})

// Re-fetch from local store when current user playlist updated
watch(selectedUserPlaylistLastUpdatedAt, () => {
  if (!isUserPlaylistRequested.value) { return }

  getPlaylistInfoDebounce()
})

watch(selectedUserPlaylistVideoCount, async () => {
  if (!isUserPlaylistRequested.value) { return }

  // Monitoring `selectedUserPlaylistVideos` makes this function called
  // Even when the same array object is returned
  // So length is monitored instead
  // Assuming in user playlist video cannot be swapped without length change

  // Re-fetch from local store when current user playlist videos updated
  // MUST NOT use `getPlaylistInfoDebounce` as it will cause delay in data update
  // Causing deleted videos to reappear for one frame
  getPlaylistInfo()
})

// Repairs edit the saved videos in place, which can change their order and total duration
watch(() => store.getters.getPlaylistMetadataVersion, () => {
  if (isUserPlaylistRequested.value) playlistItems.value = playlistItems.value.slice()
})

const historyCacheById = computed(() => store.getters.getHistoryCacheById)

function getPlaylistItemsWithDuration() {
  store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  const { items, anyVideoMissingDuration } = fillMissingPlaylistVideoDurations(
    playlistItems.value,
    toRaw(historyCacheById.value)
  )

  // Show notice if not already shown before returning playlist items
  if (anyVideoMissingDuration && !alreadyShownNotice) {
    showTabToast({
      message: t('User Playlists.SinglePlaylistView.Toast.This playlist has a video with a duration error'),
      time: 5000,
      icon: ['fas', 'circle-exclamation'],
    })
    alreadyShownNotice = true
  }

  return items
}

async function getNextPage() {
  if (isLoadingMore.value) return

  if (process.env.SUPPORTS_LOCAL_API && infoSource.value === 'local') {
    return await getNextPageLocal()
  } else if (infoSource.value === 'user') {
    // Stop users from spamming the load more button, by replacing it with a loading symbol until the newly added items are renderered
    isLoadingMore.value = true

    nextTick(() => {
      if (userPlaylistVisibleLimit.value + 100 < shownVideoCount.value) {
        userPlaylistVisibleLimit.value += 100
      } else {
        userPlaylistVisibleLimit.value = shownVideoCount.value
      }

      isLoadingMore.value = false
    })
  } else if (infoSource.value === 'invidious') {
    return await getNextPageInvidious()
  }
}

/**
 * Loads the next page, or shows why it failed, so it can be tried again.
 * @param {(isCurrent: () => boolean) => Promise<void>} loadPage
 */
async function loadNextPage(loadPage) {
  const requestGeneration = playlistRequestGeneration
  const requestedPlaylistId = playlistId.value
  const isCurrent = () => requestGeneration === playlistRequestGeneration && requestedPlaylistId === playlistId.value

  isLoadingMore.value = true
  nextPageError.value = ''
  try {
    await loadPage(isCurrent)
  } catch (error) {
    if (!isCurrent()) return
    console.error(error)
    nextPageError.value = t("User Playlists.SinglePlaylistView['More videos could not be loaded.']")
  } finally {
    if (isCurrent()) isLoadingMore.value = false
  }
}

async function getNextPageLocal() {
  if (isLoadingMore.value || continuationData.value == null) return

  await loadNextPage(async (isCurrent) => {
    let shouldGetNextPage
    do {
      shouldGetNextPage = false
      const result = await getLocalPlaylistContinuation(continuationData.value)
      if (!isCurrent()) return

      if (result) {
        const parsedVideos = parseListedLocalPlaylistPage(result, fetchedLocalPlaylistItemCount)
        fetchedLocalPlaylistItemCount += result.items.length
        playlistItems.value = playlistItems.value.concat(parsedVideos)
        indexListedLocalPlaylistPage(result)

        if (result.has_continuation) {
          continuationData.value = result

          // Keep crossing pages that contain filtered entries until this page is
          // full or every advertised playlist item has been fetched.
          shouldGetNextPage = parsedVideos.length < 100 && fetchedLocalPlaylistItemCount < videoCount.value
        } else {
          continuationData.value = null
        }
      } else {
        continuationData.value = null
      }
    } while (shouldGetNextPage)
  })
}

async function getNextPageInvidious() {
  if (isLoadingMore.value || nextInvidiousPlaylistPage.value == null) return

  const requestedPage = nextInvidiousPlaylistPage.value
  await loadNextPage(async (isCurrent) => {
    const result = await invidiousGetPlaylistInfo(playlistId.value, requestedPage)
    if (!isCurrent()) return

    const mergedVideos = mergeInvidiousPlaylistVideos(playlistItems.value, result.videos)
    playlistItems.value = mergedVideos
    firstVideoId.value ||= mergedVideos[0]?.videoId ?? ''
    const hasMorePages = hasMoreInvidiousPlaylistPages(
      videoCount.value,
      requestedPage,
      mergedVideos.length,
      result.pageVideoCount
    )
    nextInvidiousPlaylistPage.value = hasMorePages
      ? requestedPage + 1
      : null
    savePlaylistToChannelIndex(mergedVideos, !hasMorePages)
  })
}

// YouTube orders Liked videos by when they were liked.
const isYouTubeLikedVideos = computed(() => selectedUserPlaylist.value?.youTube?.playlistId === 'LL')

const canMoveVideos = computed(() => {
  return isUserPlaylistRequested.value && !playlistInVideoSearchMode.value && isSortOrderCustom.value &&
    !pendingDeletionRemovalInProgress.value && !isYouTubeLikedVideos.value
})

const videoDraggingPossible = computed(() => {
  return canMoveVideos.value && shownPlaylistItems.value.length >= 2
})

function updatePageTitle() {
  const playlistTitle_ = playlistTitle.value
  const channelName_ = channelName.value

  let titleText = ''

  if (playlistTitle_) {
    titleText = playlistTitle_
  }

  if (channelName_) {
    if (titleText.length > 0) {
      titleText += ` | ${channelName_}`
    } else {
      titleText = channelName_
    }
  }

  // Not the route, which tabs show until a page names itself
  setTabTitle(titleText || (playlistError.value ? t('Playlist.Playlist Title Unavailable') : titleText))
}

watch(playlistError, error => {
  if (error) updatePageTitle()
})

/**
 * @param {string} value
 */
function handleVideoSearchQueryChange(value) {
  videoSearchQuery.value = value

  replaceRouteParameter('searchQueryText', value)
}

/**
 * @param {'season' | 'searchQueryText'} name
 * @param {string} value
 */
async function replaceRouteParameter(name, value) {
  // Keep the other parameters, such as the linked thumbnail of YouTube playlists
  const routeQuery = { ...route.query }
  delete routeQuery[name]

  if (value !== '') {
    routeQuery[name] = value
  }

  try {
    // Searching and choosing a season keep the scroll position like other filters instead of jumping to the top
    await router.replace({
      path: `/playlist/${playlistId.value}`,
      query: routeQuery,
      state: { preserveScroll: true },
    })
  } catch (failure) {
    if (isNavigationFailure(failure, NavigationFailureType.duplicated)) {
      return
    }

    throw failure
  }
}

if (searchQueryTextPresent.value) {
  handleVideoSearchQueryChange(searchQueryTextRequested.value)
}

function handleResize() {
  compactLayout.value = window.innerWidth <= MOBILE_WIDTH_THRESHOLD || window.innerHeight <= PLAYLIST_HEIGHT_COMPACT_THRESHOLD
}

function handleCloseAlert() {
  showUnavailableVideosAlert.value = false
}

onMounted(() => {
  getPlaylistInfoDebounce()
  handleResize()
  window.addEventListener('resize', handleResize)
})

onBeforeUnmount(() => {
  playlistRequestGeneration++
  playlistItemSearchGeneration++
  // A load scheduled just before leaving would otherwise fetch the playlist,
  // update subscription details and set the tab title for a disposed view.
  getPlaylistInfoDebounce.cancel()
  flushPlaylistIndexSave()
  releasePlaylistPreloadUi()
  clearPlaylistPreloadComplete()
  removePlaybackSourceCacheChangeListener()
  window.removeEventListener('resize', handleResize)
})

// Cache the playlist only when transitioning to one of its videos, so returning
// from the watch page can reuse it without a refetch.
function cachePlaylistForWatchTransition(to) {
  if (!isLoading.value && to.path.startsWith('/watch') && to.query.playlistId === playlistId.value) {
    // Watch pages play the whole show, also in new tabs and when they keep playing
    // while another season is chosen, so they load it themselves.
    if (listedSeason.value !== '') {
      store.commit('setCachedPlaylist', { tabId, value: null })
      return
    }

    store.commit('setCachedPlaylist', {
      tabId,
      value: {
        id: playlistId.value,
        title: playlistTitle.value,
        totalVideoCount: videoCount.value,
        channelName: channelName.value,
        channelId: channelId.value,
        // In load order, as the watch page sorts them itself and an uploads
        // list sorts oldest first by reversing it
        items: filterAvailablePlaylistItems(shownPlaylistItems.value),
        sortOrder: isUserPlaylistRequested.value ? undefined : sortOrder.value,
        fetchedLocalPlaylistItemCount,
        continuationData: continuationData.value
          ? extractLocalCacheablePlaylistContinuation(continuationData.value)
          : null,
        nextInvidiousPage: nextInvidiousPlaylistPage.value,
      }
    })
  }
}

// A query-only router.replace (e.g. updating the search query) keeps us on this
// same playlist route and must not flush pending deletions before the undo
// window elapses.
function isDepartureFromThisPlaylist(to) {
  return to.path !== `/playlist/${playlistId.value}`
}

useTabLifecycle({
  beforeNavigate: ({ to }) => {
    cachePlaylistForWatchTransition(to)

    if (isDepartureFromThisPlaylist(to)) {
      removeToBeDeletedVideosSometimes()
    }
  },
  beforeDispose: removeToBeDeletedVideosSometimes
})
</script>

<style scoped src="./Playlist.scss" lang="scss" />
