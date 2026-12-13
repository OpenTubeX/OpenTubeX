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
      <FtButton
        v-if="playlistErrorRetryable"
        :label="t('User Playlists.SinglePlaylistView.Retry')"
        :icon="['fas', 'arrows-rotate']"
        variant="filled"
        theme="primary"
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
        :theme="pageLayout === 'list' ? 'base' : 'top-bar'"
        class="playlistInfo"
        @dragstart.prevent
        @enter-edit-mode="playlistInEditMode = true"
        @exit-edit-mode="playlistInEditMode = false"
        @search-video-query-change="handleVideoSearchQueryChange"
        @prompt-open="promptOpen = true"
        @prompt-close="promptOpen = false"
        @toggle-playlist-bookmark="togglePlaylistBookmark"
        @preload-playlist="preloadPlaylist"
        @download-video-selection="downloadVideoSelectionOpen = $event"
      />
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
            aria-hidden="true"
          />
        </button>
      </FtFlexBox>
      <div
        v-if="seasonSelectShown || ((availablePlaylistItems.length > 0 || moreVideoDataAvailable) && (isUserPlaylistRequested ? shownPlaylistItems.length > 1 : (availablePlaylistItems.length > 1 || !isSortOrderCustom)))"
        class="sortRow"
      >
        <FtSelect
          class="sortSelect"
          :value="sortOrder"
          :select-names="sortBySelectNames"
          :select-values="sortBySelectValues"
          :placeholder="t('Global.Sort By')"
          :icon="sortOrderIcon"
          @change="updatePlaylistSortOrder"
        />
        <FtSelect
          v-if="seasonSelectShown"
          class="seasonSelect"
          :value="selectedSeason"
          :select-names="seasonSelectNames"
          :select-values="seasonSelectValues"
          :placeholder="t('Playlist.Season')"
          :icon="['fas', 'tv']"
          @change="updateSelectedSeason"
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
        <FtButton
          :label="t('User Playlists.SinglePlaylistView.Retry')"
          :icon="['fas', 'arrows-rotate']"
          variant="filled"
          theme="primary"
          @click="listSelectedSeason"
        />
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
            :is-video-dragging="isVideoDragging"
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
              :is-video-dragging="isVideoDragging"
              @move-video-up="moveVideoUp"
              @move-video-down="moveVideoDown"
              @move-video-to-the-top="moveVideoToTheTop"
              @move-video-to-the-bottom="moveVideoToTheBottom"
              @remove-from-playlist="removeVideoFromPlaylist"
            />
          </TransitionGroup>
        </template>
        <FtStatusMessage
          v-else-if="playlistInVideoSearchMode && !moreVideoDataAvailable"
          tone="neutral"
          :icon="['fas', 'magnifying-glass']"
          :message="t(&quot;User Playlists['Empty Search Message']&quot;)"
        />
        <FtStatusMessage
          v-if="nextPageError && moreVideoDataAvailable && !isLoadingMore"
          compact
          class="paginationErrorState"
          :message="nextPageError"
        >
          <FtButton
            :label="t('User Playlists.SinglePlaylistView.Retry')"
            :icon="['fas', 'arrows-rotate']"
            variant="filled"
            theme="primary"
            @click="getNextPage"
          />
        </FtStatusMessage>
        <FtAutoLoadNextPageWrapper
          v-else-if="moreVideoDataAvailable && !isLoadingMore && !loadingPagesForSearch && !loadingPagesForSort"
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
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, toRaw, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isNavigationFailure, NavigationFailureType, onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { useOwnRoute } from '../../composables/useOwnRoute'

import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import PlaylistInfo from '../../components/PlaylistInfo/PlaylistInfo.vue'
import FtListVideoNumbered from '../../components/FtListVideoNumbered/FtListVideoNumbered.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'

import store from '../../store/index'
import { isVideoHiddenByPreferences } from '../../helpers/subscriptions'
import { refreshYouTubePlaylist } from '../../helpers/youtube-sync'
import { usesInvidiousApi } from '../../../apiBackends'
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
  getVideoThumbnailUrl,
  showToast,
  showInvidiousFallbackToast,
} from '../../helpers/utils'
import { invidiousGetPlaylistInfo, youtubeImageUrlToInvidious } from '../../helpers/api/invidious'
import { saveIndexedPlaylist } from '../../helpers/channelIndex'
import { hasMoreInvidiousPlaylistPages, mergeInvidiousPlaylistVideos } from '../../helpers/api/invidious-playlists'
import { runRetryablePlaylistRequest } from '../../helpers/playlist-pagination'
import { formatDate } from '../../helpers/dateFormat'
import {
  createPlaylistBookmark,
  parseLocalPlaylistLastUpdated,
  updatePlaylistBookmarkMetadata,
} from '../../helpers/playlist-bookmarks'
import { fillMissingPlaylistVideoDurations, getPlaylistSortOrder, getRemotePlaylistSortOrderValues, getSortedPlaylistItems, getSortedRemotePlaylistItems, isDurationSortOrder, isSortedByYouTube, SORT_BY_VALUES } from '../../helpers/playlists'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../helpers/restricted-playback'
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
import { useTabToast } from '../../composables/useTabToast'
import { droppedIndex, useGridReorder } from '../../composables/useGridReorder'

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
const playlistCacheTabId = tabId ?? 'web'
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
/** @type {import('vue').ComputedRef<any[] | null>} */
const tempShownPlaylistItems = shallowRef(null)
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
/** @type {import('vue').Ref<string[]>} */
const toBeDeletedPlaylistItemIds = ref([])
/** @type {import('vue').Ref<string[]>} */
const videosWithPlaylistToUnset = ref([])
const pendingDeletionRemovalInProgress = ref(false)
const playlistBookmarkPending = ref(false)
const playlistPreloadPending = ref(false)
const playlistPreloadComplete = ref(false)
let playlistPreloadExpiryTimer = null
// Discards disk cache checks that a newer refresh replaced.
let playlistPreloadCompleteGeneration = 0
let playlistPreloadRun = null
/** @type {AbortController | null} */
let undoToastAbortController = null
let removePendingVideosAfterDrag = false
/** The playlist the pending removals belong to, which may be left before they run */
let pendingRemovalPlaylistId = null
let pendingRemovalTimeout = null
/** @type {Set<string>} Pending removals that are being saved */
const savingPlaylistItemIds = new Set()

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
  return store.getters.getConfirmLargePlaylistPreload && Math.max(videoCount.value, playlistPreloadVideoIds.value.length) > PLAYLIST_PRELOAD_CONFIRM_THRESHOLD
})
const playlistPreloadVideoIdsKey = computed(() => playlistPreloadVideoIds.value.join('\0'))
const ytDlpPlaybackCacheKey = computed(() => buildYtDlpPlaybackCacheKey(store.getters))
const ytDlpPlaybackUseAuthentication = computed(() =>
  usesYtDlpCookiesFor(store.getters.getYtDlpCookieUses, 'playback') &&
  hasConfiguredRestrictedPlaybackAuthentication(store.getters)
)

function clearPlaylistPreloadComplete() {
  clearTimeout(playlistPreloadExpiryTimer)
  playlistPreloadExpiryTimer = null
  playlistPreloadCompleteGeneration++
  playlistPreloadComplete.value = false
}

async function refreshPlaylistPreloadComplete() {
  clearTimeout(playlistPreloadExpiryTimer)
  playlistPreloadExpiryTimer = null
  const generation = ++playlistPreloadCompleteGeneration

  if (isLoading.value || playlistPreloadHasUnknownVideos.value) {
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

  const delay = Math.min(
    Math.max(usableUntil - Date.now() + 1, 0),
    2_147_483_647
  )
  playlistPreloadExpiryTimer = setTimeout(refreshPlaylistPreloadComplete, delay)
}

const removePlaybackSourceCacheChangeListener = onYtDlpPlaybackSourceCacheChange(() => {
  refreshPlaylistPreloadComplete()
})

/** @type {import('vue').ComputedRef<string>} */
const currentInvidiousInstanceUrl = computed(() => store.getters.getCurrentInvidiousInstanceUrl)

const thumbnailPreference = computed(() => store.getters.getThumbnailPreference)

const noPlaylistItemsPendingDeletion = computed(() => toBeDeletedPlaylistItemIds.value.length === 0)

const pendingDeletionIds = computed(() => new Set(toBeDeletedPlaylistItemIds.value))

/**
 * Leaves out the videos whose removal can still be undone.
 * @param {object[]} items
 */
function withoutPendingDeletions(items) {
  if (tempShownPlaylistItems.value != null || noPlaylistItemsPendingDeletion.value) return items
  const ids = pendingDeletionIds.value
  return items.filter((v) => !ids.has(v.playlistItemId))
}

// Including the videos whose removal is pending, so the sorted list does not
// sort again for each removal and its undo.
const shownPlaylistItemsWithPendingDeletions = computed(() => tempShownPlaylistItems.value ?? playlistItems.value)

const shownPlaylistItems = computed(() => withoutPendingDeletions(shownPlaylistItemsWithPendingDeletions.value))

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

const processedVideoSearchQuery = computed(() => videoSearchQuery.value.trim().toLowerCase())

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

const playlistPreloadHasUnknownVideos = computed(() =>
  !isUserPlaylistRequested.value && (
    infoSource.value === 'invidious'
      ? nextInvidiousPlaylistPage.value !== null
      : continuationData.value !== null
  )
)

watch(
  [
    playlistPreloadVideoIdsKey,
    ytDlpPlaybackCacheKey,
    ytDlpPlaybackUseAuthentication,
    isLoading,
    playlistPreloadHasUnknownVideos,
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

function refreshPlaylistBookmarkMetadata() {
  const id = playlistId.value
  const metadata = {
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

  // The original owner name can arrive while an earlier save is still running.
  // Saving in order compares each refresh against what the previous one saved.
  const save = bookmarkMetadataSave.then(async () => {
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
    const saved = isPlaylistBookmarked.value
      ? await store.dispatch('removePlaylistBookmark', playlistId.value)
      : await store.dispatch('savePlaylistBookmark', createPlaylistBookmark({
          id: playlistId.value,
          title: playlistTitle.value,
          description: playlistDescription.value,
          thumbnailUrl: linkedPlaylistThumbnail.value || playlistThumbnail.value || (firstVideoId.value
            ? `https://i.ytimg.com/vi/${firstVideoId.value}/mqdefault.jpg`
            : null),
          videoCount: videoCount.value,
          uploaderId: channelId.value || playlistId.value,
          uploaderName: channelName.value || playlistTitle.value,
          uploaderAvatar: channelThumbnail.value,
          updatedAt: remotePlaylistUpdatedAt(),
          isShow: isShowRequested.value,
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
    while (!isUserPlaylistRequested.value && moreVideoDataAvailable.value && nextPageError.value === '') {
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
        if (!moreVideoDataAvailable.value || nextPageError.value !== '') break
      }

      await getNextPage()
      if (requestGeneration !== playlistRequestGeneration) return
    }

    if (!isUserPlaylistRequested.value && moreVideoDataAvailable.value) {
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

    const cacheKey = ytDlpPlaybackCacheKey.value
    const result = await preloadYtDlpPlaybackSources(videoIds, {
      concurrency: store.getters.getYtDlpPreloadConcurrency,
      loadSource: videoId => getYtDlpPlaybackSource(
        videoId,
        cacheKey,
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

const filteredPlaylistItems = computed(() => {
  const processedVideoSearchQuery_ = processedVideoSearchQuery.value
  if (processedVideoSearchQuery_ === '') return availablePlaylistItems.value

  return availablePlaylistItems.value.filter((v) => {
    return (typeof v.title === 'string' && v.title.toLowerCase().includes(processedVideoSearchQuery_)) ||
      (typeof v.author === 'string' && v.author.toLowerCase().includes(processedVideoSearchQuery_))
  })
})

const isSortOrderCustom = computed(() => sortOrder.value === SORT_BY_VALUES.Custom)

/** The list as last shown, kept while a sort order waits for the remaining pages */
let lastSortedPlaylistItems = []

const sortedPlaylistItemsWithPendingDeletions = computed(() => {
  if (isSortedByYouTube(selectedUserPlaylist.value, sortOrder.value)) {
    return shownPlaylistItemsWithPendingDeletions.value
  }
  const videos = isDurationSortOrder(sortOrder.value) ? getPlaylistItemsWithDuration() : shownPlaylistItemsWithPendingDeletions.value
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
  if (isUserPlaylistRequested.value && userPlaylistVisibleLimit.value < filteredPlaylistItems.value.length) {
    return filteredPlaylistItems.value.slice(0, userPlaylistVisibleLimit.value)
  }
  return filteredPlaylistItems.value
})

// The search only sees loaded videos, so YouTube playlists load their remaining pages while searching
const loadingPagesForSearch = computed(() =>
  playlistInVideoSearchMode.value && !isUserPlaylistRequested.value && moreVideoDataAvailable.value && nextPageError.value === ''
)

// Sorting only sees loaded videos, so YouTube playlists load their remaining pages while sorted
const loadingPagesForSort = computed(() =>
  !isSortOrderCustom.value && !isUserPlaylistRequested.value && moreVideoDataAvailable.value && nextPageError.value === ''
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
  downloadVideoSelectionOpen.value && !isUserPlaylistRequested.value && moreVideoDataAvailable.value && nextPageError.value === ''
)

watch([loadingPagesForSearch, loadingPagesForSort, loadingPagesForDownload, isLoadingMore, isLoading], () => {
  if ((loadingPagesForSearch.value || loadingPagesForSort.value || loadingPagesForDownload.value) && !isLoadingMore.value && !isLoading.value) getNextPage()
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
const totalPlaylistDuration = computed(() => {
  return shownPlaylistItems.value.reduce((acc, video) => {
    return typeof video.lengthSeconds === 'number' ? acc + video.lengthSeconds : acc
  }, 0)
})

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

const shownVideoCount = computed(() => isUserPlaylistRequested.value ? shownPlaylistItemCount.value.length : videoCount.value)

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
    const [result, show] = await Promise.all([getLocalPlaylist(requestedPlaylistId), showRequest])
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

/**
 * @param {string} season
 */
async function updateSelectedSeason(season) {
  const routeQuery = { ...route.query }
  delete routeQuery.season
  if (season !== '') routeQuery.season = season

  try {
    // Like the search, choosing a season keeps the scroll position
    await router.replace({
      path: `/playlist/${playlistId.value}`,
      query: routeQuery,
      state: { preserveScroll: true },
    })
  } catch (failure) {
    if (!isNavigationFailure(failure, NavigationFailureType.duplicated)) throw failure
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
    const result = await invidiousGetPlaylistInfo(requestedPlaylistId)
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

  playlistItems.value = toRaw(playlist.videos)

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
  // Route parameter changes, such as on the web build, leave the playlist without a leave guard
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
// which the sync does not see.
watch([playlistId, userPlaylistsReady], () => {
  if (isUserPlaylistRequested.value && selectedUserPlaylist.value?.youTube) refreshYouTubePlaylist(selectedUserPlaylist.value._id)
}, { immediate: true })

// Fetch from local store when current user playlist changed
watch(selectedUserPlaylist, () => {
  // A queued move or drag would be undone; the last save reloads the playlist
  if (!isUserPlaylistRequested.value || draggedOrderSave) { return }

  getPlaylistInfoDebounce()
})

// Re-fetch from local store when current user playlist updated
watch(selectedUserPlaylistLastUpdatedAt, () => {
  if (!isUserPlaylistRequested.value || draggedOrderSave) { return }

  getPlaylistInfoDebounce()
})

watch(selectedUserPlaylistVideoCount, async () => {
  if (!isUserPlaylistRequested.value || draggedOrderSave) { return }

  // Monitoring `selectedUserPlaylistVideos` makes this function called
  // Even when the same array object is returned
  // So length is monitored instead
  // Assuming in user playlist video cannot be swapped without length change

  // Re-fetch from local store when current user playlist videos updated
  // MUST NOT use `getPlaylistInfoDebounce` as it will cause delay in data update
  // Causing deleted videos to reappear for one frame
  getPlaylistInfo()
})

const historyCacheById = computed(() => store.getters.getHistoryCacheById)

function getPlaylistItemsWithDuration() {
  store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  const { items, anyVideoMissingDuration } = fillMissingPlaylistVideoDurations(
    shownPlaylistItemsWithPendingDeletions.value,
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

async function getNextPageLocal() {
  if (isLoadingMore.value || continuationData.value == null) return

  const requestGeneration = playlistRequestGeneration
  const requestedPlaylistId = playlistId.value
  const requestIsCurrent = () => requestGeneration === playlistRequestGeneration && requestedPlaylistId === playlistId.value

  await runRetryablePlaylistRequest({
    request: async () => {
      let shouldGetNextPage
      do {
        shouldGetNextPage = false
        const result = await getLocalPlaylistContinuation(continuationData.value)
        if (!requestIsCurrent()) return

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
    },
    setLoading: (loading) => {
      if (requestIsCurrent()) {
        isLoadingMore.value = loading
      }
    },
    setError: (error) => {
      if (!requestIsCurrent()) return

      if (error == null) {
        nextPageError.value = ''
      } else {
        console.error(error)
        nextPageError.value = t("User Playlists.SinglePlaylistView['More videos could not be loaded.']")
      }
    },
  })
}

async function getNextPageInvidious() {
  if (isLoadingMore.value || nextInvidiousPlaylistPage.value == null) return

  const requestGeneration = playlistRequestGeneration
  const requestedPlaylistId = playlistId.value
  const requestedPage = nextInvidiousPlaylistPage.value
  const requestIsCurrent = () => requestGeneration === playlistRequestGeneration && requestedPlaylistId === playlistId.value

  await runRetryablePlaylistRequest({
    request: async () => {
      const result = await invidiousGetPlaylistInfo(requestedPlaylistId, requestedPage)
      if (!requestIsCurrent()) return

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
    },
    setLoading: (loading) => {
      if (requestIsCurrent()) {
        isLoadingMore.value = loading
      }
    },
    setError: (error) => {
      if (!requestIsCurrent()) return

      if (error == null) {
        nextPageError.value = ''
      } else {
        console.error(error)
        nextPageError.value = t("User Playlists.SinglePlaylistView['More videos could not be loaded.']")
      }
    },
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

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveVideoUp(videoId, playlistItemId) {
  const playlistItems_ = playlistItems.value.slice()
  const shownIndex = shownPlaylistItems.value.findIndex((video) => {
    return video.videoId === videoId && video.playlistItemId === playlistItemId
  })

  if (shownIndex === -1) {
    return
  }

  if (shownIndex === 0) {
    showToast({
      message: t('User Playlists.SinglePlaylistView.Toast["This video cannot be moved up."]'),
      icon: ['fas', 'circle-exclamation'],
    })
    return
  }

  const previousPlaylistItemId = shownPlaylistItems.value[shownIndex - 1].playlistItemId
  const index = playlistItems_.findIndex(video => video.playlistItemId === playlistItemId)
  const previousIndex = playlistItems_.findIndex(video => video.playlistItemId === previousPlaylistItemId)
  const video = playlistItems_[index]

  playlistItems_[index] = playlistItems_[previousIndex]
  playlistItems_[previousIndex] = video

  saveMovedVideos(playlistItems_)
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveVideoDown(videoId, playlistItemId) {
  const playlistItems_ = playlistItems.value.slice()
  const shownIndex = shownPlaylistItems.value.findIndex((video) => {
    return video.videoId === videoId && video.playlistItemId === playlistItemId
  })

  if (shownIndex === -1) {
    return
  }

  if (shownIndex + 1 >= shownPlaylistItems.value.length) {
    showToast({
      message: t('User Playlists.SinglePlaylistView.Toast["This video cannot be moved down."]'),
      icon: ['fas', 'circle-exclamation'],
    })
    return
  }

  const nextPlaylistItemId = shownPlaylistItems.value[shownIndex + 1].playlistItemId
  const index = playlistItems_.findIndex(video => video.playlistItemId === playlistItemId)
  const nextIndex = playlistItems_.findIndex(video => video.playlistItemId === nextPlaylistItemId)
  const video = playlistItems_[index]

  playlistItems_[index] = playlistItems_[nextIndex]
  playlistItems_[nextIndex] = video

  saveMovedVideos(playlistItems_)
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveVideoToTheTop(videoId, playlistItemId) {
  const playlistItems_ = playlistItems.value.slice()

  const index = playlistItems_.findIndex((video) => {
    return video.videoId === videoId && video.playlistItemId === playlistItemId
  })

  if (index === -1) {
    return
  }

  if (index === 0) {
    showToast({
      message: t('User Playlists.SinglePlaylistView.Toast["This video cannot be moved up."]'),
      icon: ['fas', 'circle-exclamation'],
    })
    return
  }

  const videoObject = playlistItems_[index]
  playlistItems_.splice(index, 1)
  playlistItems_.unshift(videoObject)

  saveMovedVideos(playlistItems_)
}

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function moveVideoToTheBottom(videoId, playlistItemId) {
  const playlistItems_ = playlistItems.value.slice()

  const index = playlistItems_.findIndex((video) => {
    return video.videoId === videoId && video.playlistItemId === playlistItemId
  })

  if (index === -1) {
    return
  }

  if (index === playlistItems_.length - 1) {
    showToast({
      message: t('User Playlists.SinglePlaylistView.Toast["This video cannot be moved down."]'),
      icon: ['fas', 'circle-exclamation'],
    })
    return
  }

  const videoObject = playlistItems_[index]
  playlistItems_.splice(index, 1)
  playlistItems_.push(videoObject)

  saveMovedVideos(playlistItems_)
}

const { draggedId: draggedPlaylistItemId, onPointerDown: startVideoDrag } = useGridReorder({
  itemSelector: '[data-playlist-drag-item]',
  handleSelector: '.grabBar:not(.grabBarDisabled), .videoIndexArea',
  getId: item => item.dataset.playlistItemId,
  commit: moveDraggedVideo
})

/** @type {import('vue').ComputedRef<boolean>} */
const isVideoDragging = computed(() => draggedPlaylistItemId.value != null)

/** @type {Promise<void> | null} */
let draggedOrderSave = null

/**
 * @param {string} playlistItemId
 * @param {string[]} order
 */
function moveDraggedVideo(playlistItemId, order) {
  const items = shownPlaylistItems.value.slice()
  const from = items.findIndex(video => video.playlistItemId === playlistItemId)
  // The grid leaves out videos hidden by preferences, which keep their places.
  const index = droppedIndex(items.map(video => video.playlistItemId), playlistItemId, order)
  if (from === -1 || index === -1 || from === index) return
  items.splice(index, 0, ...items.splice(from, 1))
  // Show the new order right away, while the saved one is updated.
  tempShownPlaylistItems.value = items
  // A later drag can start before this save finishes, so save in order.
  queueOrderSave(items)
}

/**
 * Shows the order from a move button right away and saves it after earlier moves and drags.
 * @param {any[]} items
 */
function saveMovedVideos(items) {
  playlistItems.value = items
  queueOrderSave(items)
}

/**
 * Saves an order after the earlier moves and drags, in the playlist open now.
 * @param {any[]} items
 */
function queueOrderSave(items) {
  const id = playlistId.value
  const save = (draggedOrderSave ?? Promise.resolve()).then(() => saveDraggedOrder(id, items, () => draggedOrderSave === save)).finally(() => {
    if (draggedOrderSave === save) draggedOrderSave = null
  })
  draggedOrderSave = save
}

/**
 * @param {string} id The playlist the drag or move happened in, which may no longer be the open one
 * @param {any[]} items
 * @param {() => boolean} isLatest whether no later move or drag waits to be saved
 */
async function saveDraggedOrder(id, items, isLatest) {
  try {
    // Apply the shown order to the saved entries, so videos another window
    // added or removed in the meantime stay that way.
    const saved = await store.dispatch('reorderPlaylistVideos', {
      _id: id,
      playlistItemIds: items.map(video => video.playlistItemId),
    })
    if (!saved) throw new Error('Could not update playlist')
  } catch (e) {
    showToast({
      message: t('User Playlists.SinglePlaylistView.Toast["There was an issue with updating this playlist."]'),
      icon: ['fas', 'circle-exclamation'],
    })
    console.error(e)
  } finally {
    // Show the saved playlist, which drops an order that failed to save and
    // brings in changes from other windows. Until then, a later move builds on
    // the order shown now.
    if (playlistId.value === id && isLatest()) getPlaylistInfo()
    // The ref holds a reactive copy, so compare the original array.
    if (toRaw(tempShownPlaylistItems.value) === items) tempShownPlaylistItems.value = null
  }
}

// Videos removed during a drag wait until it ends and every order it saves is saved.
watch(isVideoDragging, async dragging => {
  if (dragging || !removePendingVideosAfterDrag) return
  for (let save = draggedOrderSave; save; save = draggedOrderSave) await save
  // A later drag can start meanwhile and handle the removal once it ends.
  if (isVideoDragging.value || !removePendingVideosAfterDrag) return
  removePendingVideosAfterDrag = false
  await removeToBeDeletedVideosSometimes()
})

/**
 * @param {string} videoId
 * @param {string} playlistItemId
 */
function removeVideoFromPlaylist(videoId, playlistItemId) {
  try {
    const foundVideo = playlistItems.value.some((video) => {
      return video.videoId === videoId && video.playlistItemId === playlistItemId
    })

    if (foundVideo) {
      pendingRemovalPlaylistId = playlistId.value
      toBeDeletedPlaylistItemIds.value.push(playlistItemId)
      videosWithPlaylistToUnset.value.push(videoId)

      // Only show toast when no existing toast shown
      if (undoToastAbortController == null) {
        undoToastAbortController = new AbortController()

        const timeoutMs = 5000
        pendingRemovalTimeout = setTimeout(() => {
          pendingRemovalTimeout = null
          removeToBeDeletedVideosSometimes()
        }, timeoutMs)

        showToast({
          message: t('User Playlists.SinglePlaylistView.Toast["Video has been removed. Click here to undo."]'),
          time: timeoutMs,
          action: () => {
            clearTimeout(pendingRemovalTimeout)
            pendingRemovalTimeout = null
            // Removals an earlier toast already saves stay hidden
            const saving = toBeDeletedPlaylistItemIds.value.map(id => savingPlaylistItemIds.has(id))
            toBeDeletedPlaylistItemIds.value = toBeDeletedPlaylistItemIds.value.filter((_, index) => saving[index])
            videosWithPlaylistToUnset.value = videosWithPlaylistToUnset.value.filter((_, index) => saving[index])
            undoToastAbortController = null
          },
          abortSignal: undoToastAbortController.signal,
          image: getVideoThumbnailUrl(videoId, backendPreference.value, currentInvidiousInstanceUrl.value, thumbnailPreference.value),
          icon: ['fas', 'trash'],
        })
      }
    }
  } catch (e) {
    showToast({
      message: t('User Playlists.SinglePlaylistView.Toast.There was a problem with removing this video'),
      icon: ['fas', 'circle-exclamation'],
    })
    console.error(e)
  }
}

async function removeToBeDeletedVideosSometimes() {
  const removalPlaylistId = pendingRemovalPlaylistId
  if (isLoading.value && removalPlaylistId === playlistId.value) { return }
  if (isVideoDragging.value) {
    removePendingVideosAfterDrag = true
    return
  }

  // Create new non-reactive arrays to avoid Electron erroring about Proxy objects not being clonable
  const playlistItemIds = []
  const videoIds = []
  toBeDeletedPlaylistItemIds.value.forEach((playlistItemId, index) => {
    if (savingPlaylistItemIds.has(playlistItemId)) return
    playlistItemIds.push(playlistItemId)
    videoIds.push(videosWithPlaylistToUnset.value[index])
  })

  if (playlistItemIds.length > 0) {
    for (const id of playlistItemIds) savingPlaylistItemIds.add(id)
    // Videos removed while this batch saves get their own undo toast
    clearTimeout(pendingRemovalTimeout)
    pendingRemovalTimeout = null
    undoToastAbortController?.abort()
    undoToastAbortController = null
    pendingDeletionRemovalInProgress.value = true

    try {
      await store.dispatch('removeVideos', {
        _id: removalPlaylistId,
        playlistItemIds,
        videoIds,
      })
    } catch (e) {
      showToast({
        message: t('User Playlists.SinglePlaylistView.Toast.There was a problem with removing this video'),
        icon: ['fas', 'circle-exclamation'],
      })
      console.error(e)
    } finally {
      for (const id of playlistItemIds) savingPlaylistItemIds.delete(id)
      pendingDeletionRemovalInProgress.value = savingPlaylistItemIds.size > 0
      // Both lists hold one entry per removed item, in the same order
      const saved = new Set(playlistItemIds)
      const pending = toBeDeletedPlaylistItemIds.value.map(id => !saved.has(id))
      toBeDeletedPlaylistItemIds.value = toBeDeletedPlaylistItemIds.value.filter((_, index) => pending[index])
      videosWithPlaylistToUnset.value = videosWithPlaylistToUnset.value.filter((_, index) => pending[index])
    }
  }
}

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

  saveStateInRouter(value)
}

/**
 * @param {string} query
 */
async function saveStateInRouter(query) {
  // Keep the other parameters, such as the linked thumbnail of YouTube playlists
  const routeQuery = { ...route.query }
  delete routeQuery.searchQueryText

  if (query !== '') {
    routeQuery.searchQueryText = query
  }

  try {
    // Searching keeps the scroll position like other filters instead of jumping to the top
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
      store.commit('setCachedPlaylist', { tabId: playlistCacheTabId, value: null })
      return
    }

    store.commit('setCachedPlaylist', {
      tabId: playlistCacheTabId,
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

// Fallback for browser navigation (web build) where no logical tab context
// exists, so useTabLifecycle is a no-op. vue-router only runs leave guards on
// actual route-record departures, so query-only replaces are already excluded.
if (!tabId) {
  onBeforeRouteLeave((to) => {
    cachePlaylistForWatchTransition(to)
    removeToBeDeletedVideosSometimes()
  })
}
</script>

<style scoped src="./Playlist.scss" lang="scss" />
