<template>
  <div>
    <FtLoader
      v-if="isLoading && !errorMessage"
      :fullscreen="true"
    />
    <ChannelDetails
      v-else-if="(isFamilyFriendly || !showFamilyFriendlyOnly)"
      :id="id"
      :name="channelName"
      :verified="channelVerified"
      :verified-artist="channelVerifiedArtist"
      :banner-url="bannerUrl"
      :has-error-message="!!errorMessage"
      :can-pin="hasLoadedDetails && !errorMessage"
      :thumbnail-url="thumbnailUrl"
      :handle="channelHandle"
      :sub-count="subCount"
      :show-share-menu="showShareMenu"
      :show-search-bar="showSearchBar"
      :is-subscribed="isSubscribed"
      :visible-tabs="tabInfoValues"
      :current-tab="currentTab"
      :query="lastSearchQuery"
      class="card channelDetails"
      @change-tab="handleTabChange"
      @search="newSearchWithStatePersist"
      @subscribed="handleSubscription"
    />
    <FtCard
      v-if="!isLoading && !errorMessage && (isFamilyFriendly || !showFamilyFriendlyOnly)"
      ref="channelContent"
      class="card channelContent"
      :style="loadingTabMinHeight === null ? null : { minBlockSize: `${loadingTabMinHeight}px` }"
    >
      <FtStatusMessage
        v-if="showsSavedChannel"
        class="savedChannelNotice"
        compact
        tone="neutral"
        role="status"
        :icon="['fas', 'clock-rotate-left']"
        :message="$t('Channel.Saved Copy', { date: savedChannelDate })"
      >
        <FtButton
          :label="$t('User Playlists.SinglePlaylistView.Retry')"
          :icon="['fas', 'arrows-rotate']"
          @click="retryChannel"
        />
      </FtStatusMessage>
      <FtStatusMessage
        v-if="currentTabFailed && !isCurrentTabLoading"
        :message="$t('Channel.Tab Load Error')"
      >
        <FtButton
          :label="$t('User Playlists.SinglePlaylistView.Retry')"
          :icon="['fas', 'arrows-rotate']"
          variant="filled"
          theme="primary"
          @click="retryTab(currentTab)"
        />
      </FtStatusMessage>
      <ChannelAbout
        v-if="currentTab === 'about' && !isElementListLoading && !currentTabFailed"
        id="aboutPanel"
        role="tabpanel"
        aria-labelledby="aboutTab"
        :description="description"
        :joined="joined"
        :views="viewCount"
        :videos="videoCount"
        :location="location"
        :links="links"
        :tags="tags"
        :related-channels="relatedChannels"
      />
      <div class="select-container">
        <FtButton
          v-if="showViewAllButton"
          theme="channel-view-all"
          variant="outlined"
          :label="$t('Channel.View All')"
          :icon="['fas', 'arrow-right']"
          :to="currentTabViewAllRoute"
        />
        <FtToggleSwitch
          v-if="showHideWatchedSwitch"
          class="hideWatchedSwitch"
          :label="$t('Channel.Hide Watched')"
          compact
          controlled
          :default-value="hideWatched"
          @change="hideWatchedOverride = $event"
        />
        <!-- Another sort order may still load after one found nothing or failed -->
        <FtSelect
          v-if="showVideoSortBy && currentTab === 'videos' && (showFetchMoreButton || filteredVideos.length > 1 || videoSortBy !== 'newest')"
          :value="videoSortBy"
          :select-names="videoLiveShortSelectNames"
          :select-values="videoLiveShortSelectValues"
          :placeholder="$t('Global.Sort By')"
          :icon="getIconForSortPreference(videoSortBy)"
          @change="videoSortBy = $event"
        />
        <FtSelect
          v-if="!hideChannelShorts && showShortSortBy && currentTab === 'shorts' && (showFetchMoreButton || filteredShorts.length > 1 || shortSortBy !== 'newest')"
          :value="shortSortBy"
          :select-names="videoLiveShortSelectNames"
          :select-values="videoLiveShortSelectValues"
          :placeholder="$t('Global.Sort By')"
          :icon="getIconForSortPreference(shortSortBy)"
          @change="shortSortBy = $event"
        />
        <FtSelect
          v-if="showLiveSortBy && currentTab === 'live' && (showFetchMoreButton || filteredLive.length > 1 || liveSortBy !== 'newest')"
          :value="liveSortBy"
          :select-names="videoLiveShortSelectNames"
          :select-values="videoLiveShortSelectValues"
          :placeholder="$t('Global.Sort By')"
          :icon="getIconForSortPreference(liveSortBy)"
          @change="liveSortBy = $event"
        />
        <FtInput
          v-if="!hideChannelPlaylists && currentTab === 'playlists' && (latestPlaylists.length > 1 || playlistQuery !== '')"
          class="channelListSearch"
          input-type="search"
          :label="$t('User Playlists.Search bar placeholder')"
          :icon="['fas', 'magnifying-glass']"
          :placeholder="$t('Form Inputs.Search Text Hint')"
          :value="playlistQuery"
          :show-action-button="false"
          :maxlength="255"
          @input="playlistQuery = $event"
        />
        <FtSelect
          v-if="!hideChannelPlaylists && currentTab === 'playlists' && latestPlaylists.length > 1"
          :value="playlistLocalSort ?? playlistSortBy"
          :select-names="playlistSortNames"
          :select-values="playlistSortValues"
          :placeholder="$t('Global.Sort By')"
          :icon="getIconForSortPreference(playlistLocalSort ?? playlistSortBy)"
          @change="changePlaylistSort"
        />
        <FtInput
          v-if="!hideChannelCommunity && currentTab === 'community' && (latestCommunityPosts.length > 1 || communityQuery !== '')"
          class="channelListSearch"
          input-type="search"
          :label="$t('Channel.Posts.Search Posts')"
          :icon="['fas', 'magnifying-glass']"
          :placeholder="$t('Form Inputs.Search Text Hint')"
          :value="communityQuery"
          :show-action-button="false"
          :maxlength="255"
          @input="communityQuery = $event"
        />
      </div>
      <!-- The sort sits beside the result types, which keeps the results in view -->
      <div
        v-if="currentTab === 'search'"
        class="channelSearchControls"
      >
        <div
          class="channelSearchFilters"
          role="group"
          :aria-label="$t('Channel.Search Result Types')"
        >
          <button
            v-for="filter in availableChannelSearchFilters"
            :key="filter.value"
            type="button"
            class="channelSearchFilter"
            :class="{ selected: channelSearchFilter === filter.value }"
            :aria-pressed="channelSearchFilter === filter.value"
            @click="channelSearchFilter = filter.value"
          >
            {{ filter.label }}
          </button>
        </div>
        <FtSelect
          v-if="showFetchMoreButton || combinedSearchResults.length > 1"
          class="channelSearchSort"
          :value="searchSortBy"
          :select-names="searchSortNames"
          :select-values="SEARCH_SORT_VALUES"
          :placeholder="$t('Global.Sort By')"
          :icon="getIconForSortPreference(searchSortBy)"
          @change="searchSortBy = $event"
        />
      </div>
      <FtLoader
        v-if="isCurrentTabLoading"
      />
      <div
        v-if="currentTab !== 'about' && !isElementListLoading"
        class="elementList"
      >
        <ChannelHome
          v-show="currentTab === 'home'"
          id="homePanel"
          class="homePanel"
          :shelves="homeData"
          role="tabpanel"
          aria-labelledby="homeTab"
        />
        <FtElementList
          v-if="currentTab === 'videos'"
          id="videoPanel"
          appear
          :data="filteredVideos"
          :use-channels-hidden-preference="false"
          role="tabpanel"
          aria-labelledby="videosTab"
        />
        <FtStatusMessage
          v-if="currentTab === 'videos' && latestVideos.length === 0 && !currentTabFailed"
          tone="neutral"
          :icon="['fas', 'video']"
          :message="showFetchMoreButton
            ? $t('Channel.Videos.This channel has videos but none could be displayed, try fetching more')
            : $t('Channel.Videos.This channel does not currently have any videos')"
        />
        <FtElementList
          v-if="!hideChannelShorts && currentTab === 'shorts'"
          id="shortPanel"
          appear
          :data="filteredShorts"
          :use-channels-hidden-preference="false"
          :youtube-style-shorts="useCustomShortsPlayer"
          role="tabpanel"
          aria-labelledby="shortsTab"
        />
        <FtStatusMessage
          v-if="!hideChannelShorts && currentTab === 'shorts' && latestShorts.length === 0 && !currentTabFailed"
          tone="neutral"
          :icon="['fas', 'play']"
          :message="$t('Channel.Shorts.This channel does not currently have any shorts')"
        />
        <FtElementList
          v-if="currentTab === 'live'"
          id="livePanel"
          appear
          :data="filteredLive"
          :use-channels-hidden-preference="false"
          role="tabpanel"
          aria-labelledby="liveTab"
        />
        <FtStatusMessage
          v-if="currentTab === 'live' && filteredLive.length === 0 && !allLoadedVideosWatched && !currentTabFailed"
          tone="neutral"
          :icon="['fas', 'tower-broadcast']"
          :message="$t('Channel.Live.This channel does not currently have any live streams')"
        />
        <FtStatusMessage
          v-if="allLoadedVideosWatched"
          tone="neutral"
          :icon="['fas', 'check']"
          :message="$t('Channel.All Videos Watched')"
        />
        <FtElementList
          v-if="!hideChannelPodcasts && currentTab === 'podcasts'"
          id="podcastPanel"
          appear
          :data="latestPodcasts"
          :use-channels-hidden-preference="false"
          role="tabpanel"
          aria-labelledby="podcastsTab"
        />
        <FtStatusMessage
          v-if="!hideChannelPodcasts && currentTab === 'podcasts' && latestPodcasts.length === 0 && !currentTabFailed"
          tone="neutral"
          :icon="['fas', 'podcast']"
          :message="$t('Channel.Podcasts.This channel does not currently have any podcasts')"
        />
        <FtElementList
          v-if="!hideChannelReleases && currentTab === 'releases'"
          id="releasePanel"
          appear
          :data="latestReleases"
          :use-channels-hidden-preference="false"
          role="tabpanel"
          aria-labelledby="releasesTab"
        />
        <FtStatusMessage
          v-if="!hideChannelReleases && currentTab === 'releases' && latestReleases.length === 0 && !currentTabFailed"
          tone="neutral"
          :icon="['fas', 'headphones']"
          :message="$t('Channel.Releases.This channel does not currently have any releases')"
        />
        <FtElementList
          v-if="!hideChannelCourses && currentTab === 'courses'"
          id="coursesPanel"
          appear
          :data="latestCourses"
          :use-channels-hidden-preference="false"
          role="tabpanel"
          aria-labelledby="coursesTab"
        />
        <FtStatusMessage
          v-if="!hideChannelCourses && currentTab === 'courses' && latestCourses.length === 0 && !currentTabFailed"
          tone="neutral"
          :icon="['fas', 'book-open']"
          :message="$t('Channel.Courses.This channel does not currently have any courses')"
        />
        <FtElementList
          v-if="!hideChannelShows && currentTab === 'shows'"
          id="showsPanel"
          appear
          :data="latestShows"
          :use-channels-hidden-preference="false"
          role="tabpanel"
          aria-labelledby="showsTab"
        />
        <FtStatusMessage
          v-if="!hideChannelShows && currentTab === 'shows' && latestShows.length === 0 && !currentTabFailed"
          tone="neutral"
          :icon="['fas', 'tv']"
          :message="$t('Channel.Shows.This channel does not currently have any shows')"
        />
        <FtElementList
          v-if="!hideChannelPlaylists && currentTab === 'playlists'"
          id="playlistPanel"
          appear
          :data="displayedPlaylists"
          :use-channels-hidden-preference="false"
          role="tabpanel"
          aria-labelledby="playlistsTab"
        />
        <FtStatusMessage
          v-if="!hideChannelPlaylists && currentTab === 'playlists' && latestPlaylists.length > 0 && displayedPlaylists.length === 0"
          tone="neutral"
          :icon="['fas', 'magnifying-glass']"
          :message="$t('Channel.Your search results have returned 0 results')"
        />
        <FtStatusMessage
          v-if="!hideChannelPlaylists && currentTab === 'playlists' && latestPlaylists.length === 0 && !currentTabFailed"
          tone="neutral"
          :icon="['fas', 'list']"
          :message="$t('Channel.Playlists.This channel does not currently have any playlists')"
        />
        <FtElementList
          v-if="!hideChannelCommunity && currentTab === 'community'"
          id="communityPanel"
          appear
          class="communityPanel"
          :data="displayedCommunityPosts"
          :use-channels-hidden-preference="false"
          role="tabpanel"
          aria-labelledby="communityTab"
          display="list"
        />
        <FtStatusMessage
          v-if="!hideChannelCommunity && currentTab === 'community' && latestCommunityPosts.length > 0 && displayedCommunityPosts.length === 0"
          tone="neutral"
          :icon="['fas', 'magnifying-glass']"
          :message="$t('Channel.Your search results have returned 0 results')"
        />
        <FtStatusMessage
          v-if="!hideChannelCommunity && currentTab === 'community' && latestCommunityPosts.length === 0 && !currentTabFailed"
          tone="neutral"
          :icon="['fas', 'rss']"
          :message="$t('Channel.Posts.This channel currently does not have any posts')"
        />
        <FtElementList
          v-show="currentTab === 'search'"
          class="channelSearchResults"
          :data="filteredSearchResults"
          :use-channels-hidden-preference="false"
        />
        <FtStatusMessage
          v-if="currentTab === 'search' && !isSearchTabLoading && filteredSearchResults.length === 0 && !currentTabFailed && !searchUnavailable"
          tone="neutral"
          :icon="['fas', 'magnifying-glass']"
          :message="$t('Channel.Your search results have returned 0 results')"
        />
        <FtStatusMessage
          v-if="currentTab === 'search' && !isSearchTabLoading && searchUnavailable"
          tone="neutral"
          :icon="['fas', 'magnifying-glass']"
          :message="$t('Channel.This channel does not allow searching')"
        />
        <FtAutoLoadNextPageWrapper
          v-if="showFetchMoreButton && !isFetchMoreLoading"
          :paused="autoLoadPaused"
          @load-next-page="handleFetchMore"
        >
          <div
            class="getNextPage"
            role="button"
            tabindex="0"
            @click="handleFetchMore"
            @keydown.enter.space.prevent="handleFetchMore"
          >
            <FtIcon :icon="['fas', 'magnifying-glass']" /> {{ $t("Search Filters.Fetch more results") }}
          </div>
        </FtAutoLoadNextPageWrapper>
      </div>
    </FtCard>
    <FtStatusMessage
      v-if="errorMessage"
      card
      class="card channelError"
      :tone="channelLoadFailed ? 'error' : 'neutral'"
      :icon="channelLoadFailed ? ['fas', 'circle-exclamation'] : ['fas', 'link-slash']"
      :message="errorMessage"
    >
      <FtButton
        v-if="channelLoadFailed"
        :label="$t('User Playlists.SinglePlaylistView.Retry')"
        :icon="['fas', 'arrows-rotate']"
        variant="filled"
        theme="primary"
        @click="retryChannel"
      />
    </FtStatusMessage>
    <FtAgeRestricted
      v-else-if="!isLoading && (!isFamilyFriendly && showFamilyFriendlyOnly)"
      class="ageRestricted"
      :is-channel="true"
    />
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, toRaw, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isNavigationFailure, NavigationFailureType, useRoute, useRouter } from 'vue-router'
import { useOwnRoute } from '../../composables/useOwnRoute'
import { YTNodes } from 'youtubei.js'

import ChannelAbout from '../../components/ChannelAbout/ChannelAbout.vue'
import ChannelDetails from '../../components/ChannelDetails/ChannelDetails.vue'
import ChannelHome from '../../components/ChannelHome/ChannelHome.vue'
import FtAgeRestricted from '../../components/FtAgeRestricted/FtAgeRestricted.vue'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtToggleSwitch from '../../components/FtToggleSwitch/FtToggleSwitch.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtInput from '../../components/FtInput/FtInput.vue'

import store from '../../store/index'
import { loadAccountPostRatings } from '../../helpers/postInteractions'
import { getYouTubeSyncKey } from '../../helpers/youtube-account-state'
import { usesInvidiousApi } from '../../../apiBackends'
import { invidiousFallbackSignal as getInvidiousFallbackSignal, requestLocalWithFallback } from '../../helpers/api/fallback'

import {
  getInvidiousApiErrorMessage,
  showInvidiousFallbackToast,
  extractNumberFromString,
  getChannelPlaylistId,
  getIconForSortPreference,
  removeFromArrayIfExists,
  showApiErrorToast,
  showToast,
} from '../../helpers/utils'
import { formatDateTime } from '../../helpers/dateFormat'
import { isNullOrEmpty } from '../../helpers/strings'
import {
  getInvidiousChannelLive,
  getInvidiousChannelPlaylists,
  getInvidiousChannelPodcasts,
  getInvidiousChannelReleases,
  getInvidiousChannelCourses,
  getInvidiousChannelShows,
  getInvidiousChannelShorts,
  getInvidiousChannelVideos,
  invidiousGetChannelInfo,
  invidiousGetCommunityPosts,
  searchInvidiousChannel,
  youtubeImageUrlToInvidious
} from '../../helpers/api/invidious'
import {
  getLocalChannel,
  getLocalArtistTopicChannelReleases,
  parseLocalChannelHeader,
  parseLocalChannelShorts,
  parseLocalChannelVideos,
  parseLocalCommunityPosts,
  parseLocalListPlaylist,
  parseLocalListPlaylists,
  parseLocalListVideo,
  parseLocalSubscriberCount,
  getLocalArtistTopicChannelReleasesContinuation,
  getLocalPlaylist,
  getLocalPlaylistContinuation,
  parseLocalPlaylistVideos,
  parseChannelHomeTab,
  isLocalPlaylistAlertError
} from '../../helpers/api/local'
import {
  getChannelPlaylistSortFilters,
  selectCreatedChannelPlaylists,
  sortChannelPlaylists
} from '../../helpers/api/local-channel-playlists'
import { parseInRequestLanguage, parseYouTubeDate } from '../../helpers/youtube-text'
import { resolveChannelId } from '../../helpers/channels'
import { isHistoryEntryWatched } from '../../helpers/history'
import { useIncognitoTab, useTabAvatar, useTabContext, useTabTitle } from '../../tabs/TabContext'
import { reportLoadedPageTitle } from '../../helpers/loadedPageTitles'
import { setChannelShortsNavigationContext } from '../../helpers/player/shorts'
import { rememberChannelInfo } from '../../helpers/channel-preferences'
import {
  CHANNEL_SEARCH_FILTERS,
  filterChannelSearchResults,
  getInvidiousChannelSearchResultType,
  getLocalChannelSearchResultType,
} from './channel-search'
import { getChannelAboutLinks } from './channel-about-links'
import { getOriginalChannelProfile } from '../../helpers/api/original-channel-name'
import { showsOriginalText } from '../../helpers/original-text'
import { shouldHideMembersOnlyContent } from '../../helpers/restricted-playback'
import {
  applyIndexedPlaylistCounts,
  filterByIndexSearch,
  loadIndexedChannel,
  loadIndexedPlaylistCounts,
  saveIndexedChannel,
  searchIndexedChannel,
} from '../../helpers/channelIndex'
import { channelIndexItemPublished, compareChannelIndexSearchResults, UNLISTED_VIDEOS } from '../../../channelIndex'
import { useChannelTabIndexing } from './useChannelTabIndexing'
import { connectionEvents, getConnectionState, getWaitingOrigins, retryWaitingRequests } from '../../helpers/networkRecovery'

const { locale, t } = useI18n()
const route = useRoute()
const isOwnRoute = useOwnRoute(route)
const router = useRouter()
const setTabTitle = useTabTitle()
const setTabAvatar = useTabAvatar()
const { isTabPresented } = useTabContext()
const isIncognitoTab = useIncognitoTab()

// Full paths of routes this view is replacing itself, so the route watcher doesn't reload the channel for them.
// A single flag cleared after `router.replace` settles breaks when replacements overlap, e.g. clearing a search right after submitting it.
const ownRouteFullPaths = []
let pendingTabRoute = null
let isReplacingTabRoute = false
let channelRouteGeneration = 0
/** The load whose requests wait for the connection while its saved copy shows, by its route generation */
let savedCopyWaitingGeneration = -1
let autoRefreshOnSortByChangeEnabled = false
/** @type {import('youtubei.js').YT.Channel|null} */
let channelInstance = null
// Tab loads reuse the instance, so its requests are cancelled only once the
// page drops the instance: on another channel, a backend switch, or unmount.
let channelAbortController = null

function abortChannelRequests() {
  channelAbortController?.abort()
  channelAbortController = null
}
/** @type {'local' | 'invidious' | 'saved' | ''} */
let apiUsed = ''
/**
 * The backend that returned each tab's continuation. A tab that falls back to
 * the other backend has to load its next pages from that backend as well.
 * @type {Map<string, 'local' | 'invidious'>}
 */
const tabApiUsed = new Map()
let mayContainContentFromOtherChannels = false
// Every tab is its own request, so a tab's content is fetched the first time it is shown.
const loadedTabs = new Set()
/** @type {Map<string, Promise<void>>} Tab loads that have not finished yet */
const pendingTabs = new Map()
/** Tabs whose first page failed to load on every backend */
const failedTabs = reactive(new Set())

/** Whether the shown tab failed to load and has nothing to show */
const currentTabFailed = computed(() => failedTabs.has(currentTab.value))

/**
 * Loads a tab whose first page failed again.
 * @param {string} tab
 */
function retryTab(tab) {
  failedTabs.delete(tab)
  if (tab === 'search') {
    newSearch(lastSearchQuery.value)
    return
  }
  loadedTabs.delete(tab)
  fetchTab(tab)
}
let channelLoaded = false

const isLoading = ref(true)
const elementListLoadingTabs = ref({})
const elementListRequestIds = {}
const isSearchTabLoading = ref(false)
const isFetchMoreLoading = ref(false)
/** Set when the last page failed, so automatic loading waits for a click instead of retrying it in a loop */
const autoLoadPaused = ref(false)
const currentTab = ref('videos')
const isElementListLoading = computed(() => !!elementListLoadingTabs.value[currentTab.value])

function setElementListLoading(tab, loading) {
  elementListLoadingTabs.value[tab] = loading
}

function startElementListRequest(tab) {
  elementListRequestIds[tab] = (elementListRequestIds[tab] || 0) + 1
  failedTabs.delete(tab)
  // A new list, for example after changing the sort order, loads automatically again.
  if (tab === currentTab.value) {
    autoLoadPaused.value = false
  }
  return currentElementListRequest(tab)
}

function currentElementListRequest(tab) {
  const requestId = elementListRequestIds[tab]
  const routeGeneration = channelRouteGeneration
  const channelId = id.value
  return () => requestId === elementListRequestIds[tab] &&
    routeGeneration === channelRouteGeneration && channelId === id.value
}

const isCurrentTabLoading = computed(() => {
  return currentTab.value === 'search' ? isSearchTabLoading.value : isElementListLoading.value
})

const channelContent = useTemplateRef('channelContent')
/**
 * The height the content keeps while the next tab loads, so that the page
 * does not shrink to its loader and clamp the scroll position to the top.
 * @type {import('vue').Ref<number | null>}
 */
const loadingTabMinHeight = ref(null)
watch(isCurrentTabLoading, (loading) => {
  if (!loading) loadingTabMinHeight.value = null
})

const id = ref('')
const channelName = ref('')
const channelVerified = ref(false)
const channelVerifiedArtist = ref(false)
const bannerUrl = ref('')
const thumbnailUrl = ref('')
/** @type {import('vue').Ref<string | null>} Saved with new subscriptions */
const channelHandle = ref(null)
const subCount = ref(0)
const description = ref('')
const tags = shallowRef([])
const viewCount = ref(0)
const videoCount = ref(0)
const joined = ref(0)
const location = ref(null)
const links = shallowRef([])
const relatedChannels = shallowRef([])
const isArtistTopicChannel = ref(false)
const isFamilyFriendly = ref(false)

// Publish the resolved name or its fallback only after channel loading finishes.
// This keeps a late tab-mount or route projection from restoring the route placeholder.
watch([channelName, isLoading, locale], ([name, loading]) => {
  if (!loading) {
    setTabTitle(name || t('Channel.Channel Name Unavailable'))
    if (name && hasLoadedDetails.value && resolvedChannelUrl?.id === id.value) reportLoadedPageTitle(`channel:${resolvedChannelUrl.url}`, name)
  }
})

// Cache the resolved profile picture so tab previews can fall back to it when no
// screenshot has been captured for this channel's tab yet.
watch(thumbnailUrl, (thumbnail) => {
  if (id.value && thumbnail) {
    store.commit('setChannelThumbnail', { channelId: id.value, thumbnail })
    setTabAvatar(thumbnail)
  }
})

// Settings open over the channel page. Reload so the name, its saved copy and loaded items all follow the preference,
// including the languages whose text stays untranslated.
let preferenceReloads = 0
watch(() => store.getters.getAvoidTranslation === 'entire_app' &&
  (store.getters.getAvoidTranslationLanguages === 'readable'
    ? `readable\n${store.getters.getCommentTranslationIgnoredLanguages}`
    : 'all'), async () => {
  if (apiUsed !== 'local') return

  // The route keeps the query only while the search is shown, and reloading leaves the route alone
  const query = route.query.searchQueryText ?? ''
  const channelId = id.value
  const reload = ++preferenceReloads
  await loadChannelRoute()
  // Not the load generation: a fallback to Invidious starts a new one
  if (query && reload === preferenceReloads && channelId === id.value && route.query.searchQueryText === query && !showsSearch(query)) {
    newSearch(query)
  }
})

const errorMessage = ref('')
const channelLoadFailed = ref(false)

/** Loads the channel again, with the search its route keeps */
async function retryChannel() {
  // A load that waits for the connection to return tries again now instead of
  // after its backoff, and replaces the saved copy once it loads
  if (showsSavedChannel.value && !errorMessage.value && savedCopyWaitingGeneration === channelRouteGeneration) {
    await retryWaitingRequests()
    return
  }
  const query = route.query.searchQueryText ?? ''
  const channelId = id.value
  await loadChannelRoute()
  if (query && !errorMessage.value && channelId === id.value && route.query.searchQueryText === query && !showsSearch(query)) {
    newSearch(query)
  }
}
const hasLoadedDetails = ref(false)
const showSearchBar = ref(true)
const showShareMenu = ref(true)

const PLAYLIST_SELECT_VALUES = ['newest', 'last']
const playlistSelectNames = computed(() => [
  t('Channel.Playlists.Sort Types.Newest'),
  t('Channel.Playlists.Sort Types.Last Video Added')
])

const videoLiveShortSelectValues = computed(() => {
  return isArtistTopicChannel.value
    ? ['newest', 'popular']
    : ['newest', 'popular', 'oldest']
})

const videoLiveShortSelectNames = computed(() => {
  if (isArtistTopicChannel.value) {
    return [
      t('Channel.Videos.Sort Types.Newest'),
      t('Channel.Videos.Sort Types.Most Popular'),
    ]
  }

  return [
    t('Channel.Videos.Sort Types.Newest'),
    t('Channel.Videos.Sort Types.Most Popular'),
    t('Channel.Videos.Sort Types.Oldest')
  ]
})

const SUPPORTED_CHANNEL_TABS = [
  'home',
  'videos',
  'shorts',
  'live',
  'releases',
  'shows',
  'podcasts',
  'courses',
  'playlists',
  'community',
  'about'
]

const channelTabs = shallowRef([
  'videos',
  'shorts',
  'live',
  'releases',
  'shows',
  'podcasts',
  'courses',
  'playlists',
  'community',
  'about'
])

/** @type {import('vue').ComputedRef<'local' | 'invidious' | 'yattee'>} */
const backendPreference = computed(() => store.getters.getBackendPreference)

/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => store.getters.getBackendFallback)

/** For Invidious requests that fall back to the local API when they fail */
const invidiousFallbackSignal = () => getInvidiousFallbackSignal({ backend: backendPreference.value, fallback: backendFallback.value })

/** @type {import('vue').ComputedRef<boolean>} */
const showFamilyFriendlyOnly = computed(() => store.getters.getShowFamilyFriendlyOnly)

const activeProfile = computed(() => store.getters.getActiveProfile)

const subscriptionInfo = computed(() => {
  return activeProfile.value.subscriptions.find((channel) => {
    return channel.id === id.value
  }) ?? null
})

const isSubscribed = computed(() => subscriptionInfo.value !== null)

// The main profile holds every subscription, even ones the active profile lacks.
const savedHandle = computed(() => store.getters.getSubscribedChannelsById.get(id.value)?.handle ?? null)

/** @type {import('vue').ComputedRef<boolean>} */
const isSubscribedInAnyProfile = computed(() => {
  return store.getters.getSubscribedChannelIdSet.has(id.value)
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideChannelHome = computed(() => store.getters.getHideChannelHome)

/** @type {import('vue').ComputedRef<boolean>} */
const hideChannelShorts = computed(() => store.getters.getHideChannelShorts)

/** @type {import('vue').ComputedRef<boolean>} */
const useCustomShortsPlayer = computed(() => store.getters.getUseCustomShortsPlayer)

/** @type {import('vue').ComputedRef<boolean>} */
const hideLiveStreams = computed(() => store.getters.getHideLiveStreams)

/** @type {import('vue').ComputedRef<boolean>} */
const hideChannelPodcasts = computed(() => store.getters.getHideChannelPodcasts)

/** @type {import('vue').ComputedRef<boolean>} */
const hideChannelReleases = computed(() => store.getters.getHideChannelReleases)

/** @type {import('vue').ComputedRef<boolean>} */
const hideChannelCourses = computed(() => store.getters.getHideChannelCourses)

/** @type {import('vue').ComputedRef<boolean>} */
const hideChannelShows = computed(() => store.getters.getHideChannelShows)

/** @type {import('vue').ComputedRef<boolean>} */
const hideChannelPlaylists = computed(() => store.getters.getHideChannelPlaylists)

/** @type {import('vue').ComputedRef<boolean>} */
const hideChannelCommunity = computed(() => store.getters.getHideChannelCommunity)

// YouTube tells the account's ratings only on the channel's page, for its newest posts.
watch([
  () => !hideChannelCommunity.value && currentTab.value === 'community' ? id.value : '',
  () => store.getters.getYouTubeAccountLoadRatings,
  () => getYouTubeSyncKey(store.getters.getYouTubeAccount)
], ([channelId]) => {
  if (channelId) loadAccountPostRatings(channelId)
}, { immediate: true })

/** @type {import('vue').ComputedRef<boolean>} */
const hideWatchedSubs = computed(() => store.getters.getHideWatchedSubs)

/** @type {import('vue').ComputedRef<boolean>} */
const hideWatched = computed(() => hideWatchedOverride.value ?? hideWatchedSubs.value)

// Counts watched videos too so the switch never hides itself, and shows for a single
// video because the switch may already be on from another channel.
const showHideWatchedSwitch = computed(() => {
  switch (currentTab.value) {
    case 'videos': return showFetchMoreButton.value || latestVideos.value.length > 0
    case 'shorts': return !hideChannelShorts.value && (showFetchMoreButton.value || latestShorts.value.length > 0)
    case 'live': return showFetchMoreButton.value || latestLive.value.length > 0
    default: return false
  }
})

// Hide Watched removed every loaded video of the tab, which would otherwise leave it blank.
const allLoadedVideosWatched = computed(() => {
  if (!hideWatched.value) return false
  switch (currentTab.value) {
    case 'videos': return filteredVideos.value.length === 0 && latestVideos.value.length > 0
    case 'shorts': return !hideChannelShorts.value && filteredShorts.value.length === 0 && latestShorts.value.length > 0
    case 'live': return filteredLive.value.length === 0 && latestLive.value.some(video => !shouldHideLiveStreamVideo(video))
    default: return false
  }
})

/**
 * @param {{
 *  liveNow?: boolean,
 *  isUpcoming?: boolean,
 * }} video
 */
function shouldHideLiveStreamVideo(video) {
  return hideLiveStreams.value && (video.liveNow || video.isUpcoming)
}

const tabInfoValues = computed(() => {
  const values = [...channelTabs.value]

  // remove tabs from the array based on user settings
  if (hideChannelHome.value || !homeData.value || homeData.value.length === 0) {
    removeFromArrayIfExists(values, 'home')
  }

  if (hideChannelShorts.value) {
    removeFromArrayIfExists(values, 'shorts')
  }

  if (hideChannelPlaylists.value) {
    removeFromArrayIfExists(values, 'playlists')
  }

  if (hideChannelCommunity.value) {
    removeFromArrayIfExists(values, 'community')
  }

  if (hideChannelPodcasts.value) {
    removeFromArrayIfExists(values, 'podcasts')
  }

  if (hideChannelReleases.value) {
    removeFromArrayIfExists(values, 'releases')
  }

  if (hideChannelCourses.value) {
    removeFromArrayIfExists(values, 'courses')
  }

  if (hideChannelShows.value) {
    removeFromArrayIfExists(values, 'shows')
  }

  return values
})

const showViewAllButton = computed(() => {
  switch (currentTab.value) {
    case 'videos': return (videoSortBy.value === 'newest' || videoSortBy.value === 'popular') && (showFetchMoreButton.value || filteredVideos.value.length > 1)
    case 'shorts': return (shortSortBy.value === 'newest' || shortSortBy.value === 'popular') && (showFetchMoreButton.value || filteredShorts.value.length > 1)
    case 'live': return (liveSortBy.value === 'newest' || liveSortBy.value === 'popular') && (showFetchMoreButton.value || filteredLive.value.length > 1)
    default: return false
  }
})

const currentTabViewAllRoute = computed(() => {
  switch (currentTab.value) {
    case 'videos': return `/playlist/${getChannelPlaylistId(id.value, 'videos', videoSortBy.value)}`
    case 'shorts': return `/playlist/${getChannelPlaylistId(id.value, 'shorts', shortSortBy.value)}`
    case 'live': return `/playlist/${getChannelPlaylistId(id.value, 'live', liveSortBy.value)}`
    default: return ''
  }
})

watch(route, () => {
  if (!isOwnRoute()) {
    // A late URL resolution must not navigate back to this channel
    channelRouteGeneration += 1
    abortChannelRequests()
    return
  }
  // Search from the end so a batched watcher run consumes every replacement up to the latest copy of this path.
  const ownRouteIndex = ownRouteFullPaths.lastIndexOf(route.fullPath)
  if (ownRouteIndex !== -1) {
    // Earlier replacements were superseded by this one.
    ownRouteFullPaths.splice(0, ownRouteIndex + 1)
    return
  }
  ownRouteFullPaths.length = 0
  loadChannelRoute()
}, { deep: true })

function loadChannelRoute() {
  channelRouteGeneration += 1
  hasLoadedDetails.value = false
  isLoading.value = true

  if (route.query.url) {
    abortChannelRequests()
    channelInstance = null
    resolveChannelUrl(route.query.url, route.params.currentTab)
    return
  }

  // Disable auto refresh on sort value change during state reset
  autoRefreshOnSortByChangeEnabled = false

  id.value = route.params.id
  elementListLoadingTabs.value = {}
  relatedChannels.value = []
  links.value = []
  latestVideos.value = []
  latestShorts.value = []
  latestLive.value = []
  videoSortBy.value = 'newest'
  shortSortBy.value = 'newest'
  liveSortBy.value = 'newest'
  playlistSortBy.value = 'newest'
  latestPlaylists.value = []
  latestPodcasts.value = []
  latestReleases.value = []
  latestCourses.value = []
  latestShows.value = []
  latestCommunityPosts.value = []
  searchResults.value = []
  resetChannelIndexState()
  apiUsed = ''
  abortChannelRequests()
  channelInstance = null
  mayContainContentFromOtherChannels = false
  loadedTabs.clear()
  failedTabs.clear()
  pendingTabs.clear()
  channelLoaded = false
  isArtistTopicChannel.value = false
  resetTabContinuations()
  searchContinuationData.value = null
  autoLoadPaused.value = false
  tabApiUsed.clear()
  showSearchBar.value = true
  // Yattee servers ignore the sort order of channel tabs
  const sortable = backendPreference.value !== 'yattee'
  showVideoSortBy.value = sortable
  showShortSortBy.value = sortable
  showLiveSortBy.value = sortable
  showPlaylistSortBy.value = sortable

  currentTab.value = currentOrFirstTab(route.params.currentTab)

  if (id.value === '@@@') {
    showShareMenu.value = false
    setErrorMessage(t('Channel.This channel does not exist'))
    return
  }

  showShareMenu.value = true
  errorMessage.value = ''

  // Re-enable auto refresh on sort value change AFTER update done
  if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backendPreference.value)) {
    return getChannelInfoInvidious().finally(() => {
      autoRefreshOnSortByChangeEnabled = true
    })
  } else {
    return getChannelLocal().finally(() => {
      autoRefreshOnSortByChangeEnabled = true
    })
  }
}

onMounted(async () => {
  document.addEventListener('keydown', handlePanelTabNavigation)
  connectionEvents.addEventListener('change', showSavedChannelWhileWaiting)
  connectionEvents.addEventListener('waiting', showSavedChannelWhileWaiting)

  if (route.query.url) {
    await resolveChannelUrl(route.query.url, route.params.currentTab)
    return
  }

  id.value = route.params.id

  currentTab.value = currentOrFirstTab(route.params.currentTab)

  if (id.value === '@@@') {
    showShareMenu.value = false
    setErrorMessage(t('Channel.This channel does not exist'))
    return
  }

  // Enable auto refresh on sort value change AFTER initial update done
  if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backendPreference.value)) {
    await getChannelInfoInvidious().finally(() => {
      autoRefreshOnSortByChangeEnabled = true
    })
  } else {
    await getChannelLocal().finally(() => {
      autoRefreshOnSortByChangeEnabled = true
    })
  }

  // Unless the saved copy or the load after it restored it already
  restoreRouteSearch()
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', handlePanelTabNavigation)
  connectionEvents.removeEventListener('change', showSavedChannelWhileWaiting)
  connectionEvents.removeEventListener('waiting', showSavedChannelWhileWaiting)
  // Leaving for another view stops the route watcher, so invalidate pending
  // loads here as well; a late URL resolution must not navigate back.
  channelRouteGeneration += 1
  abortChannelRequests()
})

/**
 * @param {string} url
 * @param {string|undefined} tab
 */
/** The pasted link that opened this channel, whose search history entry waits for the channel name. */
let resolvedChannelUrl = null

async function resolveChannelUrl(url, tab = undefined) {
  const expectedRouteGeneration = channelRouteGeneration
  let id = await resolveChannelId(url, { preference: backendPreference.value, fallback: backendFallback.value })

  // The tab moved on while the URL was resolving; replacing the route now
  // would yank the user back to this channel.
  if (expectedRouteGeneration !== channelRouteGeneration) return

  if (id === null) {
    // the channel page shows an error about the channel not existing when the id is @@@
    id = '@@@'
  }
  resolvedChannelUrl = { url, id }

  // use router.replace to replace the current history entry
  // with the one with the resolved channel id
  // that way if you navigate back or forward in the history to this entry
  // we don't need to resolve the URL again as we already know it
  if (tab) {
    router.replace({ path: `/channel/${id}/${tab}` })
  } else {
    router.replace({ path: `/channel/${id}` })
  }
}

/**
 * @param {string} currentTab
 */
function currentOrFirstTab(currentTab) {
  return tabInfoValues.value.includes(currentTab) ? currentTab : tabInfoValues.value[0]
}

/**
 * @param {object} [options]
 * @param {boolean} [options.failOver] for the channel's first load, which falls back to Invidious when it
 *   fails, so it fails at once when YouTube is unreachable. The session's later requests, such as the tabs'
 *   pages, wait for YouTube, as a tab's failure would switch the whole channel and reset the other tabs.
 */
async function ensureChannelInstance({ failOver = false } = {}) {
  if (channelInstance) {
    return
  }

  const expectedId = id.value
  const expectedRouteGeneration = channelRouteGeneration
  channelAbortController ??= new AbortController()
  const instance = failOver
    ? await requestLocalWithFallback({ backend: backendPreference.value, fallback: backendFallback.value }, channelAbortController.signal, signal => getLocalChannel(expectedId, signal))
    : await getLocalChannel(expectedId, channelAbortController.signal)

  // The route watcher clears the instance when the channel changes. A slow
  // response for the previous channel must not become the current one.
  if (expectedId === id.value && expectedRouteGeneration === channelRouteGeneration) {
    channelInstance = instance
  }
}

// Refresh saved details only from API responses, never from retained display state.
function updateChannelDetails({ channelId, channelName, channelThumbnailUrl, channelHandle }) {
  hasLoadedDetails.value = true
  rememberChannelInfo(channelId, { name: channelName, thumbnail: channelThumbnailUrl ?? '' })
  store.dispatch('updateSubscriptionDetails', { channelId, channelName, channelThumbnailUrl, channelHandle })
  store.dispatch('refreshPinnedChannelMetadata', {
    id: channelId,
    name: channelName,
    thumbnail: channelThumbnailUrl?.replace(/^https?:\/\/[^/]+\/ggpht/, 'https://yt3.googleusercontent.com')
  })
}

/**
 * Loading the channel again reloads its tabs, possibly from the other backend,
 * so their continuations must not carry over. The search tab keeps its own.
 */
function resetTabContinuations() {
  videoContinuationData.value = null
  shortContinuationData.value = null
  liveContinuationData.value = null
  playlistContinuationData.value = null
  podcastContinuationData.value = null
  releaseContinuationData.value = null
  coursesContinuationData.value = null
  showsContinuationData.value = null
  communityContinuationData.value = null
}

async function getChannelLocal() {
  // Tab requests from an earlier load, such as one falling back to another
  // backend, must not land in this one.
  channelRouteGeneration += 1
  // Those requests stop without clearing their loading state.
  elementListLoadingTabs.value = {}
  apiUsed = 'local'
  resetTabContinuations()
  loadedTabs.clear()
  failedTabs.clear()
  pendingTabs.clear()
  channelLoaded = false
  isLoading.value = true
  const expectedId = id.value
  const expectedRouteGeneration = channelRouteGeneration
  // Requests to an origin that is already unreachable wait without a new event
  setTimeout(showSavedChannelWhileWaiting)

  try {
    await ensureChannelInstance({ failOver: true })

    // Bail out if the channel changed while we were resolving this instance, so a
    // delayed response can't update the tab title (including the age-gate branch).
    if (expectedId !== id.value || expectedRouteGeneration !== channelRouteGeneration) {
      return
    }

    let channelName_
    let channelThumbnailUrl

    if (channelInstance.alert) {
      setErrorMessage(channelInstance.alert)
      return
    } else if (channelInstance.memo.has('ChannelAgeGate')) {
      /** @type {import('youtubei.js').YTNodes.ChannelAgeGate} */
      const ageGate = channelInstance.memo.get('ChannelAgeGate')[0]

      channelName_ = getOriginalChannelText().name ?? ageGate.channel_title
      channelThumbnailUrl = ageGate.avatar[0].url

      channelName.value = channelName_
      thumbnailUrl.value = channelThumbnailUrl

      updateChannelDetails({ channelThumbnailUrl, channelName: channelName_, channelId: id.value })

      setErrorMessage(t('Channel["This channel is age-restricted and currently cannot be viewed in OpenTubeX."]'), true)
      return
    }

    errorMessage.value = ''

    const parsedHeader = parseLocalChannelHeader(channelInstance)

    const channelId = parsedHeader.id ?? id.value
    const subscriberText = parsedHeader.subscriberText ?? null
    let tags_ = parsedHeader.tags

    channelThumbnailUrl = parsedHeader.thumbnailUrl ?? subscriptionInfo.value?.thumbnail
    const pageName = parsedHeader.name ?? subscriptionInfo.value?.name
    channelName_ = getOriginalChannelText().name ?? pageName

    if (channelThumbnailUrl?.startsWith('//')) {
      channelThumbnailUrl = `https:${channelThumbnailUrl}`
    }

    channelName.value = channelName_
    channelVerified.value = parsedHeader.authorVerified
    channelVerifiedArtist.value = parsedHeader.authorVerifiedArtist
    thumbnailUrl.value = channelThumbnailUrl
    channelHandle.value = parsedHeader.handle ?? savedHandle.value
    bannerUrl.value = parsedHeader.bannerUrl ?? null
    isFamilyFriendly.value = !!channelInstance.metadata.is_family_safe
    // Only artist topic channels name their artist. Their "- Topic" suffix is translated.
    isArtistTopicChannel.value = !!channelInstance.metadata.music_artist_name

    mayContainContentFromOtherChannels = isArtistTopicChannel.value ||
      !!channelInstance.header?.is(YTNodes.CarouselHeader, YTNodes.InteractiveTabbedHeader) ||
      !!(channelInstance.header?.is(YTNodes.PageHeader) && channelInstance.header.content?.animated_image)

    if (channelInstance.metadata.tags) {
      tags_.push(...channelInstance.metadata.tags)
    }

    // deduplicate tags
    // a Set can only ever contain unique elements,
    // so this is an easy way to get rid of duplicates
    if (tags_.length > 0) {
      tags_ = Array.from(new Set(tags_))
    }
    tags.value = tags_

    if (subscriberText) {
      const subCount_ = parseInRequestLanguage(channelInstance, () => parseLocalSubscriberCount(subscriberText))

      if (isNaN(subCount_)) {
        subCount.value = null
      } else {
        subCount.value = subCount_
      }
    } else {
      subCount.value = null
    }

    updateChannelDetails({ channelThumbnailUrl, channelName: channelName_, channelId, channelHandle: parsedHeader.handle })

    if (!channelInstance.has_about) {
      loadedTabs.add('about')
      description.value = ''
      viewCount.value = null
      videoCount.value = null
      joined.value = 0
      location.value = null
      links.value = []
    }
    const tabs = ['about']

    // we'll count it as home page if it's not video. This will help us support some special channels
    const firstTabUrl = channelInstance.page.contents_memo?.getType(YTNodes.Tab)?.[0]?.endpoint?.metadata?.url
    if (channelInstance.has_home || !firstTabUrl?.endsWith('/videos')) {
      if (!hideChannelHome.value) {
        tabs.push('home')
      }
      // we still parse the home page so we can set related channels
      getChannelHomeLocal()
      loadedTabs.add('home')
    }

    if (channelInstance.has_videos || isArtistTopicChannel.value) {
      tabs.push('videos')
    }

    if (!hideChannelShorts.value && channelInstance.has_shorts) {
      tabs.push('shorts')
    }

    if (channelInstance.has_live_streams) {
      tabs.push('live')
    }

    if (!hideChannelPodcasts.value && channelInstance.has_podcasts) {
      tabs.push('podcasts')
    }

    if (!hideChannelReleases.value && (channelInstance.has_releases || isArtistTopicChannel.value)) {
      tabs.push('releases')
    }

    if (!hideChannelShows.value && channelInstance.has_shows) {
      tabs.push('shows')
    }

    if (!hideChannelCourses.value && channelInstance.has_courses) {
      tabs.push('courses')
    }

    if (!hideChannelPlaylists.value && channelInstance.has_playlists) {
      tabs.push('playlists')
    }

    if (!hideChannelCommunity.value && channelInstance.has_community) {
      tabs.push('community')
    }

    channelTabs.value = SUPPORTED_CHANNEL_TABS.filter(tab => {
      return tabs.includes(tab)
    })

    const leftSavedChannel = leaveSavedChannel('local')
    currentTab.value = currentOrFirstTab(route.params.currentTab)
    showSearchBar.value = channelInstance.has_search

    channelLoaded = true
    fetchTab(currentTab.value)

    isLoading.value = false
    if (leftSavedChannel) restoreRouteSearch()
  } catch (err) {
    // A failure for a channel we already left must not show its error or start
    // the Invidious fallback for the channel that replaced it.
    if (expectedId !== id.value || expectedRouteGeneration !== channelRouteGeneration) {
      return
    }
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      // Callers that restore a search wait for the channel that replaces this one
      return getChannelInfoInvidious()
    } else {
      return showSavedChannel(t('Subscriptions.Platforms.Channel Could Not Be Loaded'))
    }
  }
}

function getOriginalChannelText() {
  if (store.getters.getAvoidTranslation !== 'entire_app') return {}
  return getOriginalChannelProfile(channelInstance.page.microformat)
}

async function getChannelAboutLocal() {
  const expectedId = id.value
  const expectedRouteGeneration = channelRouteGeneration
  const isCurrentRoute = () => expectedId === id.value && expectedRouteGeneration === channelRouteGeneration
  setElementListLoading('about', true)

  try {
    await ensureChannelInstance()
    if (!isCurrentRoute()) return

    const about = await channelInstance.getAbout()
    if (!isCurrentRoute()) return

    links.value = getChannelAboutLinks(about)

    let aboutDescription
    if (about.is(YTNodes.ChannelAboutFullMetadata)) {
      aboutDescription = about.description.isEmpty() ? '' : about.description.text

      const viewCount_ = extractNumberFromString(about.view_count.text)
      viewCount.value = isNaN(viewCount_) ? null : viewCount_

      videoCount.value = null

      joined.value = about.joined_date.isEmpty() ? 0 : parseInRequestLanguage(channelInstance, () => parseYouTubeDate(about.joined_date.text)) ?? 0

      location.value = about.country.isEmpty() ? null : about.country.text
    } else {
      aboutDescription = about.metadata.description

      const viewCount_ = extractNumberFromString(about.metadata.view_count)
      viewCount.value = isNaN(viewCount_) ? null : viewCount_

      const videoCount_ = extractNumberFromString(about.metadata.video_count)
      videoCount.value = isNaN(videoCount_) ? null : videoCount_

      joined.value = about.metadata.joined_date && !about.metadata.joined_date.isEmpty()
        ? parseInRequestLanguage(channelInstance, () => parseYouTubeDate(about.metadata.joined_date.text)) ?? 0
        : 0

      location.value = about.metadata.country ?? null
    }

    const originalDescription = getOriginalChannelText().description
    if (originalDescription) {
      const showsOriginal = await showsOriginalText(originalDescription, aboutDescription)
      if (!isCurrentRoute()) return
      if (showsOriginal) aboutDescription = originalDescription
    }
    description.value = aboutDescription ?? ''
    setElementListLoading('about', false)
  } catch (err) {
    if (!isCurrentRoute()) return

    setElementListLoading('about', false)
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      getChannelInfoInvidious()
    } else {
      failedTabs.add('about')
      isLoading.value = false
    }
  }
}

const homeData = shallowRef([])

function getChannelHomeLocal() {
  setElementListLoading('home', true)
  const expectedId = id.value

  try {
    const homeTab = channelInstance //  await channel.getHome()

    if (expectedId !== id.value) {
      return
    }

    let homeData_

    if (mayContainContentFromOtherChannels) {
      homeData_ = parseInRequestLanguage(homeTab, () => parseChannelHomeTab(homeTab))
    } else {
      homeData_ = parseInRequestLanguage(homeTab, () => parseChannelHomeTab(homeTab, id.value, channelName.value))
    }

    const homeShorts = []
    homeData_ = homeData_.map(shelf => ({
      ...shelf,
      content: shelf.content.map(item => {
        if (!item.isShort) {
          return item
        }

        const short = {
          ...item,
          shortSource: 'channel',
          shortChannelId: id.value,
        }
        homeShorts.push(short)
        return short
      })
    }))
    if (homeShorts.length > 0 && latestShorts.value.length === 0) {
      setChannelShortsNavigationContext(id.value, homeShorts)
    }

    if (!hideChannelHome.value) {
      homeData.value = homeData_
    }

    // parse related channels from home page data
    const relatedChannels_ = []
    /** @type {Set<string>} */
    const knownChannelIds = new Set()

    for (const shelf of homeData_) {
      for (const item of shelf.content) {
        if (item.type === 'channel' && !knownChannelIds.has(item.id)) {
          knownChannelIds.add(item.id)
          relatedChannels_.push({
            name: item.name,
            id: item.id,
            thumbnailUrl: item.thumbnail
          })
        }
      }
    }
    relatedChannels.value = relatedChannels_

    setElementListLoading('home', false)
  } catch (err) {
    setElementListLoading('home', false)
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
  }
}

async function getChannelInfoInvidious() {
  // Tab requests from an earlier load, such as the local one falling back to
  // this backend, must not land in this one.
  channelRouteGeneration += 1
  // Those requests stop without clearing their loading state.
  elementListLoadingTabs.value = {}
  isLoading.value = true
  apiUsed = 'invidious'
  resetTabContinuations()
  loadedTabs.clear()
  failedTabs.clear()
  pendingTabs.clear()
  channelLoaded = false
  abortChannelRequests()
  channelInstance = null

  const expectedId = id.value
  const expectedRouteGeneration = channelRouteGeneration
  const isCurrentLoad = () => expectedId === id.value && expectedRouteGeneration === channelRouteGeneration
  // Requests to an origin that is already unreachable wait without a new event
  setTimeout(showSavedChannelWhileWaiting)
  try {
    const response = await invidiousGetChannelInfo(id.value, invidiousFallbackSignal())

    if (!isCurrentLoad()) {
      return
    }

    const channelName_ = response.author
    const channelId = response.authorId
    channelName.value = channelName_
    channelVerified.value = response.authorVerified === true
    channelVerifiedArtist.value = false
    id.value = channelId
    isFamilyFriendly.value = response.isFamilyFriendly
    subCount.value = response.subCount
    const thumbnail = response.authorThumbnails.at(-1)?.url ?? null
    thumbnailUrl.value = youtubeImageUrlToInvidious(thumbnail)
    // Invidious channel responses have no handle.
    channelHandle.value = savedHandle.value
    updateChannelDetails({ channelThumbnailUrl: thumbnail, channelName: channelName_, channelId })
    description.value = response.description ?? ''
    links.value = []
    viewCount.value = response.totalViews
    videoCount.value = null
    joined.value = response.joined * 1000
    relatedChannels.value = response.relatedChannels.map((channel) => {
      const thumbnailUrl = channel.authorThumbnails.at(-1)?.url ?? null

      return {
        name: channel.author,
        id: channel.authorId,
        thumbnailUrl: youtubeImageUrlToInvidious(thumbnailUrl)
      }
    })

    if (Array.isArray(response.authorBanners) && response.authorBanners.length > 0) {
      bannerUrl.value = youtubeImageUrlToInvidious(response.authorBanners[0].url)
    } else {
      bannerUrl.value = null
    }

    errorMessage.value = ''

    // some channels only have a few tabs
    // here are all possible values: home, videos, shorts, streams, playlists, podcasts, releases, courses, shows, community, channels, about

    const tabs = ['about', ...response.tabs]

    channelTabs.value = SUPPORTED_CHANNEL_TABS.filter(tab => {
      return tabs.includes(tab) && tab !== 'home'
    })

    const leftSavedChannel = leaveSavedChannel('invidious')
    currentTab.value = currentOrFirstTab(route.params.currentTab)
    channelLoaded = true
    fetchTab(currentTab.value)

    isLoading.value = false
    if (leftSavedChannel) restoreRouteSearch()
  } catch (err) {
    // A newer load owns the page now; its own errors and fallbacks apply.
    if (!isCurrentLoad()) return
    console.error(err)

    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)

    if (process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backendPreference.value) && backendFallback.value) {
      showInvidiousFallbackToast(backendPreference.value)
      // Still loading, without the error and its Retry, until the fallback
      // settles, which callers wait for before restoring the search
      return getChannelLocal()
    } else {
      return showSavedChannel(err instanceof Error ? err.message : String(err))
    }
  }
}

const latestVideos = shallowRef([])
const videoContinuationData = shallowRef(null)
const showVideoSortBy = ref(backendPreference.value !== 'yattee')
const videoSortBy = ref('newest')

const filteredVideos = computed(() => {
  if (hideWatched.value) {
    return filterWatchedArray(latestVideos.value)
  } else {
    return latestVideos.value
  }
})

const filteredShorts = computed(() => {
  if (hideWatched.value) {
    return filterWatchedArray(latestShorts.value)
  } else {
    return latestShorts.value
  }
})

const filteredLive = computed(() => {
  let videos = latestLive.value

  if (hideWatched.value) {
    videos = filterWatchedArray(videos)
  }

  if (hideLiveStreams.value) {
    videos = videos.filter(video => !shouldHideLiveStreamVideo(video))
  }

  return videos
})

watch(videoSortBy, () => {
  if (!autoRefreshOnSortByChangeEnabled) { return }

  setElementListLoading('videos', true)
  latestVideos.value = []
  videoContinuationData.value = null

  if (process.env.SUPPORTS_LOCAL_API && apiUsed === 'local') {
    getChannelVideosLocal()
  } else {
    channelInvidiousVideos(true)
  }
})

async function getChannelVideosLocal() {
  const isCurrentRequest = startElementListRequest('videos')
  setElementListLoading('videos', true)

  try {
    if (isArtistTopicChannel.value) {
      // Artist topic channels don't have a videos tab.
      // Interestingly the auto-generated uploads playlists do exist for those channels,
      // so we'll use them instead.

      const playlistId = getChannelPlaylistId(id.value, 'videos', videoSortBy.value)
      const playlist = await getLocalPlaylist(playlistId)

      if (!isCurrentRequest()) {
        return
      }

      showVideoSortBy.value = true
      latestVideos.value = parseInRequestLanguage(playlist, () => parseLocalPlaylistVideos(playlist.items, id.value))
      videoContinuationData.value = playlist.has_continuation ? playlist : null
      tabApiUsed.set('videos', 'local')
      setElementListLoading('videos', false)
    } else {
      await ensureChannelInstance()
      if (!isCurrentRequest()) {
        return
      }

      let videosTab = await channelInstance.getVideos()
      if (!isCurrentRequest()) {
        return
      }

      showVideoSortBy.value = videosTab.filters.length > 1

      if (showVideoSortBy.value && videoSortBy.value !== 'newest') {
        const index = videoLiveShortSelectValues.value.indexOf(videoSortBy.value)
        videosTab = await videosTab.applyFilter(videosTab.filters[index])
      }

      if (!isCurrentRequest()) {
        return
      }

      latestVideos.value = parseInRequestLanguage(videosTab, () => parseLocalChannelVideos(videosTab.videos, id.value, channelName.value))
      videoContinuationData.value = videosTab.has_continuation ? videosTab : null
      tabApiUsed.set('videos', 'local')
      setElementListLoading('videos', false)
    }

    if (isSubscribedInAnyProfile.value && latestVideos.value.length > 0 && videoSortBy.value === 'newest') {
      store.dispatch('updateSubscriptionVideosCacheByChannel', {
        channelId: id.value,
        // useChannelTabIndexing already saves the lists this page loads
        indexed: false,
        videos: latestVideos.value
      })
    }
  } catch (err) {
    if (!isCurrentRequest()) {
      return
    }
    setElementListLoading('videos', false)
    if (isArtistTopicChannel.value && isLocalPlaylistAlertError(err)) {
      // If this artist topic channel doesn't have any videos, ignore the error.
      return
    }

    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      getChannelInfoInvidious()
    } else {
      failedTabs.add('videos')
      isLoading.value = false
    }
  }
}

async function getChannelVideosLocalMore() {
  const isCurrentRequest = currentElementListRequest('videos')
  try {
    if (isArtistTopicChannel.value) {
      /** @type {import('youtubei.js').YT.Playlist} */
      const continuation = await getLocalPlaylistContinuation(videoContinuationData.value)
      if (!isCurrentRequest()) return

      if (continuation) {
        latestVideos.value = latestVideos.value.concat(parseInRequestLanguage(continuation, () => parseLocalPlaylistVideos(continuation.items, id.value)))
        videoContinuationData.value = continuation.has_continuation ? continuation : null
      } else {
        videoContinuationData.value = null
      }
    } else {
      /**
       * @type {import('youtubei.js').YT.ChannelListContinuation|import('youtubei.js').YT.FilteredChannelList}
       */
      const continuation = await videoContinuationData.value.getContinuation()
      if (!isCurrentRequest()) return

      latestVideos.value = latestVideos.value.concat(parseInRequestLanguage(continuation, () => parseLocalChannelVideos(continuation.videos, id.value, channelName.value)))
      videoContinuationData.value = continuation.has_continuation ? continuation : null
    }
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
  }
}

/**
 * @param {boolean} sortByChanged
 */
async function channelInvidiousVideos(sortByChanged = false) {
  const isCurrentRequest = startElementListRequest('videos')
  if (sortByChanged) {
    videoContinuationData.value = null
  }

  let more = false
  if (videoContinuationData.value) {
    more = true
  } else {
    setElementListLoading('videos', true)
  }

  try {
    const response = await getInvidiousChannelVideos(id.value, videoSortBy.value, videoContinuationData.value)
    if (!isCurrentRequest()) {
      return
    }
    if (more) {
      latestVideos.value = latestVideos.value.concat(response.videos)
    } else {
      latestVideos.value = response.videos
    }
    videoContinuationData.value = response.continuation || null
    tabApiUsed.set('videos', 'invidious')
    setElementListLoading('videos', false)

    if (isSubscribedInAnyProfile.value && !more && latestVideos.value.length > 0 && videoSortBy.value === 'newest') {
      store.dispatch('updateSubscriptionVideosCacheByChannel', {
        channelId: id.value,
        // useChannelTabIndexing already saves the lists this page loads
        indexed: false,
        videos: latestVideos.value
      })
    }
  } catch (err) {
    if (!isCurrentRequest()) {
      return
    }
    setElementListLoading('videos', false)
    console.error(err)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)
    if (!more) failedTabs.add('videos')
  }
}

const latestShorts = shallowRef([])
const shortContinuationData = shallowRef(null)
const showShortSortBy = ref(backendPreference.value !== 'yattee')
const shortSortBy = ref('newest')

watch(filteredShorts, shorts => {
  setChannelShortsNavigationContext(id.value, shorts)
}, { immediate: true })

/**
 * Stamps the shorts player context once per fetch, so filtering the list later does not copy every short.
 * @template {object[]} T
 * @param {T} shorts
 * @returns {T}
 */
function withChannelShortsContext(shorts) {
  for (const short of shorts) {
    short.shortSource = 'channel'
    short.shortChannelId = id.value
  }
  return shorts
}

watch(shortSortBy, () => {
  if (!autoRefreshOnSortByChangeEnabled) { return }

  setElementListLoading('shorts', true)
  latestShorts.value = []
  shortContinuationData.value = null

  if (process.env.SUPPORTS_LOCAL_API && apiUsed === 'local') {
    getChannelShortsLocal()
  } else {
    channelInvidiousShorts(true)
  }
})

async function getChannelShortsLocal() {
  const isCurrentRequest = startElementListRequest('shorts')
  setElementListLoading('shorts', true)

  try {
    await ensureChannelInstance()
    if (!isCurrentRequest()) return

    let shortsTab = await channelInstance.getShorts()
    if (!isCurrentRequest()) return

    showShortSortBy.value = shortsTab.filters.length > 1

    if (showShortSortBy.value && shortSortBy.value !== 'newest') {
      const index = videoLiveShortSelectValues.value.indexOf(shortSortBy.value)
      shortsTab = await shortsTab.applyFilter(shortsTab.filters[index])
    }

    if (!isCurrentRequest()) {
      return
    }

    let parsedShorts

    if (mayContainContentFromOtherChannels) {
      parsedShorts = parseInRequestLanguage(shortsTab, () => parseLocalChannelShorts(shortsTab.videos))
    } else {
      parsedShorts = parseInRequestLanguage(shortsTab, () => parseLocalChannelShorts(shortsTab.videos, id.value, channelName.value))
    }

    latestShorts.value = withChannelShortsContext(parsedShorts)
    shortContinuationData.value = shortsTab.has_continuation ? shortsTab : null
    tabApiUsed.set('shorts', 'local')
    setElementListLoading('shorts', false)

    if (isSubscribedInAnyProfile.value && latestShorts.value.length > 0 && shortSortBy.value === 'newest') {
      // As the shorts tab API response doesn't include the published dates,
      // we can't just write the results to the subscriptions cache like we do with videos and live (can't sort chronologically without the date).
      // However we can still update the metadata in the cache such as the view count and title that might have changed since it was cached
      store.dispatch('updateSubscriptionShortsCacheWithChannelPageShorts', {
        channelId: id.value,
        videos: latestShorts.value
      })
    }
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('shorts', false)
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      getChannelInfoInvidious()
    } else {
      failedTabs.add('shorts')
      isLoading.value = false
    }
  }
}

async function getChannelShortsLocalMore() {
  const isCurrentRequest = currentElementListRequest('shorts')
  try {
    /**
     * @type {import('youtubei.js').YT.ChannelListContinuation|import('youtubei.js').YT.FilteredChannelList}
     */
    const continuation = await shortContinuationData.value.getContinuation()
    if (!isCurrentRequest()) return

    let parsedShorts

    if (mayContainContentFromOtherChannels) {
      parsedShorts = parseInRequestLanguage(continuation, () => parseLocalChannelShorts(continuation.videos))
    } else {
      parsedShorts = parseInRequestLanguage(continuation, () => parseLocalChannelShorts(continuation.videos, id.value, channelName.value))
    }

    latestShorts.value = latestShorts.value.concat(withChannelShortsContext(parsedShorts))
    shortContinuationData.value = continuation.has_continuation ? continuation : null
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
  }
}

/**
 * @param {boolean} sortByChanged
 */
async function channelInvidiousShorts(sortByChanged = false) {
  const isCurrentRequest = startElementListRequest('shorts')
  if (sortByChanged) {
    shortContinuationData.value = null
  }

  let more = false
  if (shortContinuationData.value) {
    more = true
  } else {
    setElementListLoading('shorts', true)
  }

  try {
    const response = await getInvidiousChannelShorts(id.value, shortSortBy.value, shortContinuationData.value)
    if (!isCurrentRequest()) return
    withChannelShortsContext(response.videos)
    if (more) {
      latestShorts.value = latestShorts.value.concat(response.videos)
    } else {
      latestShorts.value = response.videos
    }
    shortContinuationData.value = response.continuation || null
    tabApiUsed.set('shorts', 'invidious')
    setElementListLoading('shorts', false)

    if (isSubscribedInAnyProfile.value && !more && latestShorts.value.length > 0 && shortSortBy.value === 'newest') {
      // As the shorts tab API response doesn't include the published dates,
      // we can't just write the results to the subscriptions cache like we do with videos and live (can't sort chronologically without the date).
      // However we can still update the metadata in the cache e.g. adding the duration, as that isn't included in the RSS feeds
      // and updating the view count and title that might have changed since it was cached
      store.dispatch('updateSubscriptionShortsCacheWithChannelPageShorts', {
        channelId: id.value,
        videos: latestShorts.value
      })
    }
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('shorts', false)
    console.error(err)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)
    if (!more) failedTabs.add('shorts')
  }
}

const latestLive = shallowRef([])
const liveContinuationData = shallowRef(null)
const showLiveSortBy = ref(backendPreference.value !== 'yattee')
const liveSortBy = ref('newest')

watch(liveSortBy, () => {
  if (!autoRefreshOnSortByChangeEnabled) { return }

  setElementListLoading('live', true)
  latestLive.value = []
  liveContinuationData.value = null

  if (process.env.SUPPORTS_LOCAL_API && apiUsed === 'local') {
    getChannelLiveLocal()
  } else {
    channelInvidiousLive(true)
  }
})

async function getChannelLiveLocal() {
  const isCurrentRequest = startElementListRequest('live')
  setElementListLoading('live', true)

  try {
    await ensureChannelInstance()
    if (!isCurrentRequest()) return

    let liveTab = await channelInstance.getLiveStreams()
    if (!isCurrentRequest()) return

    showLiveSortBy.value = liveTab.filters.length > 1

    if (showLiveSortBy.value && liveSortBy.value !== 'newest') {
      const index = videoLiveShortSelectValues.value.indexOf(liveSortBy.value)
      liveTab = await liveTab.applyFilter(liveTab.filters[index])
    }

    if (!isCurrentRequest()) {
      return
    }

    // work around YouTube bug where it will return a bunch of responses with only continuations in them
    // e.g. https://www.youtube.com/@TWLIVES/streams

    let videos = liveTab.videos
    while (videos.length === 0 && liveTab.has_continuation) {
      liveTab = await liveTab.getContinuation()
      if (!isCurrentRequest()) return
      videos = liveTab.videos
    }

    latestLive.value = parseInRequestLanguage(liveTab, () => parseLocalChannelVideos(videos, id.value, channelName.value))
    liveContinuationData.value = liveTab.has_continuation ? liveTab : null
    tabApiUsed.set('live', 'local')
    setElementListLoading('live', false)

    if (isSubscribedInAnyProfile.value && latestLive.value.length > 0 && liveSortBy.value === 'newest') {
      store.dispatch('updateSubscriptionLiveCacheByChannel', {
        channelId: id.value,
        // useChannelTabIndexing already saves the lists this page loads
        indexed: false,
        videos: latestLive.value
      })
    }
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('live', false)
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      getChannelInfoInvidious()
    } else {
      failedTabs.add('live')
      isLoading.value = false
    }
  }
}

async function getChannelLiveLocalMore() {
  const isCurrentRequest = currentElementListRequest('live')
  try {
    /**
     * @type {import('youtubei.js').YT.ChannelListContinuation|import('youtubei.js').YT.FilteredChannelList}
     */
    const continuation = await liveContinuationData.value.getContinuation()
    if (!isCurrentRequest()) return

    latestLive.value = latestLive.value.concat(parseInRequestLanguage(continuation, () => parseLocalChannelVideos(continuation.videos, id.value, channelName.value)))
    liveContinuationData.value = continuation.has_continuation ? continuation : null
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
  }
}

/**
 * @param {boolean} sortByChanged
 */
async function channelInvidiousLive(sortByChanged) {
  const isCurrentRequest = startElementListRequest('live')
  if (sortByChanged) {
    liveContinuationData.value = null
  }

  let more = false
  if (liveContinuationData.value) {
    more = true
  } else {
    setElementListLoading('live', true)
  }

  try {
    const response = await getInvidiousChannelLive(id.value, liveSortBy.value, liveContinuationData.value)
    if (!isCurrentRequest()) return
    if (more) {
      latestLive.value = latestLive.value.concat(response.videos)
    } else {
      latestLive.value = response.videos
    }
    liveContinuationData.value = response.continuation || null
    tabApiUsed.set('live', 'invidious')
    setElementListLoading('live', false)

    if (isSubscribedInAnyProfile.value && !more && latestLive.value.length > 0 && liveSortBy.value === 'newest') {
      store.dispatch('updateSubscriptionLiveCacheByChannel', {
        channelId: id.value,
        // useChannelTabIndexing already saves the lists this page loads
        indexed: false,
        videos: latestLive.value
      })
    }
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('live', false)
    console.error(err)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)
    if (!more) failedTabs.add('live')
  }
}

const latestPlaylists = shallowRef([])
const playlistContinuationData = shallowRef(null)
const showPlaylistSortBy = ref(backendPreference.value !== 'yattee')
const playlistSortBy = ref('newest')

watch(playlistSortBy, () => {
  if (!autoRefreshOnSortByChangeEnabled) { return }

  setElementListLoading('playlists', true)
  latestPlaylists.value = []
  playlistContinuationData.value = null

  if (process.env.SUPPORTS_LOCAL_API && apiUsed === 'local') {
    getChannelPlaylistsLocal()
  } else {
    getPlaylistsInvidious(true)
  }
})

function parseChannelPlaylists(playlists) {
  return parseLocalListPlaylists(playlists, id.value, channelName.value)
}

async function getChannelPlaylistsLocal() {
  const isCurrentRequest = startElementListRequest('playlists')
  setElementListLoading('playlists', true)

  try {
    await ensureChannelInstance()
    if (!isCurrentRequest()) return

    // Only the channel's own playlists, without the categories of other ones
    let playlistsTab = await selectCreatedChannelPlaylists(await channelInstance.getPlaylists())
    if (!isCurrentRequest()) return

    // YouTube seems to allow the playlists tab to be sorted even if it only has one playlist
    // as it doesn't make sense to sort a list with a single playlist in it, we'll hide the sort by element if there is a single playlist
    const sortFilters = getChannelPlaylistSortFilters(playlistsTab)
    showPlaylistSortBy.value = sortFilters.length > 1 && playlistsTab.playlists.length > 1

    if (showPlaylistSortBy.value && playlistSortBy.value !== 'newest') {
      const index = PLAYLIST_SELECT_VALUES.indexOf(playlistSortBy.value)
      playlistsTab = await sortChannelPlaylists(playlistsTab, sortFilters[index])
    }

    if (!isCurrentRequest()) {
      return
    }

    latestPlaylists.value = parseChannelPlaylists(playlistsTab.playlists)
    playlistContinuationData.value = playlistsTab.has_continuation ? playlistsTab : null
    tabApiUsed.set('playlists', 'local')
    setElementListLoading('playlists', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('playlists', false)
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      getPlaylistsInvidious()
    } else {
      failedTabs.add('playlists')
      isLoading.value = false
    }
  }
}

async function getChannelPlaylistsLocalMore() {
  const isCurrentRequest = currentElementListRequest('playlists')
  try {
    /**
     * @type {import('youtubei.js').YT.ChannelListContinuation}
     */
    const continuation = await playlistContinuationData.value.getContinuation()
    if (!isCurrentRequest()) return

    const parsedPlaylists = parseChannelPlaylists(continuation.playlists)
    latestPlaylists.value = latestPlaylists.value.concat(parsedPlaylists)
    playlistContinuationData.value = continuation.has_continuation ? continuation : null
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
  }
}

async function getPlaylistsInvidious() {
  const isCurrentRequest = startElementListRequest('playlists')
  setElementListLoading('playlists', true)

  try {
    const response = await getInvidiousChannelPlaylists(id.value, playlistSortBy.value, undefined, invidiousFallbackSignal())
    if (!isCurrentRequest()) return
    playlistContinuationData.value = response.continuation || null
    tabApiUsed.set('playlists', 'invidious')
    latestPlaylists.value = response.playlists
    setElementListLoading('playlists', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('playlists', false)
    console.error(err)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)
    if (process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backendPreference.value) && backendFallback.value) {
      showInvidiousFallbackToast(backendPreference.value)
      getChannelPlaylistsLocal()
    } else {
      failedTabs.add('playlists')
      isLoading.value = false
    }
  }
}

async function getPlaylistsInvidiousMore() {
  const isCurrentRequest = currentElementListRequest('playlists')
  try {
    const response = await getInvidiousChannelPlaylists(id.value, playlistSortBy.value, playlistContinuationData.value)
    if (!isCurrentRequest()) return
    playlistContinuationData.value = response.continuation || null
    latestPlaylists.value = latestPlaylists.value.concat(response.playlists)
    setElementListLoading('playlists', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)

    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)
  }
}

const latestReleases = shallowRef([])
const releaseContinuationData = shallowRef(null)

async function getChannelReleasesLocal() {
  const isCurrentRequest = startElementListRequest('releases')
  setElementListLoading('releases', true)

  try {
    await ensureChannelInstance()
    if (!isCurrentRequest()) return
    if (isArtistTopicChannel.value) {
      const { releases, continuationData } = await getLocalArtistTopicChannelReleases(channelInstance)

      if (!isCurrentRequest()) {
        return
      }

      latestReleases.value = releases
      releaseContinuationData.value = continuationData
      tabApiUsed.set('releases', 'local')
    } else {
      const releaseTab = await channelInstance.getReleases()

      if (!isCurrentRequest()) {
        return
      }

      latestReleases.value = parseChannelPlaylists(releaseTab.playlists)
      releaseContinuationData.value = releaseTab.has_continuation ? releaseTab : null
      tabApiUsed.set('releases', 'local')
    }

    setElementListLoading('releases', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('releases', false)
    console.error(err)

    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)

    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      channelInvidiousReleases()
    } else {
      failedTabs.add('releases')
      isLoading.value = false
    }
  }
}

async function getChannelReleasesLocalMore() {
  const isCurrentRequest = currentElementListRequest('releases')
  try {
    if (isArtistTopicChannel.value) {
      await ensureChannelInstance()
      if (!isCurrentRequest()) return

      const { releases, continuationData } = await getLocalArtistTopicChannelReleasesContinuation(
        channelInstance, releaseContinuationData.value
      )
      if (!isCurrentRequest()) return

      latestReleases.value = latestReleases.value.concat(releases)
      releaseContinuationData.value = continuationData
    } else {
      /**
       * @type {import('youtubei.js').YT.ChannelListContinuation}
       */
      const continuation = await releaseContinuationData.value.getContinuation()
      if (!isCurrentRequest()) return

      const parsedReleases = parseChannelPlaylists(continuation.playlists)
      latestReleases.value = latestReleases.value.concat(parsedReleases)
      releaseContinuationData.value = continuation.has_continuation ? continuation : null
    }
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
  }
}

async function channelInvidiousReleases() {
  const isCurrentRequest = startElementListRequest('releases')
  setElementListLoading('releases', true)

  try {
    const response = await getInvidiousChannelReleases(id.value, undefined, invidiousFallbackSignal())
    if (!isCurrentRequest()) return
    releaseContinuationData.value = response.continuation || null
    tabApiUsed.set('releases', 'invidious')
    latestReleases.value = response.playlists
    setElementListLoading('releases', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('releases', false)
    console.error(err)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)
    if (process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backendPreference.value) && backendFallback.value) {
      showInvidiousFallbackToast(backendPreference.value)
      getChannelReleasesLocal()
    } else {
      failedTabs.add('releases')
      isLoading.value = false
    }
  }
}

async function channelInvidiousReleasesMore() {
  const isCurrentRequest = currentElementListRequest('releases')
  try {
    const response = await getInvidiousChannelReleases(id.value, releaseContinuationData.value)
    if (!isCurrentRequest()) return
    releaseContinuationData.value = response.continuation || null
    latestReleases.value = latestReleases.value.concat(response.playlists)
    setElementListLoading('releases', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)
  }
}

const latestPodcasts = shallowRef([])
const podcastContinuationData = shallowRef(null)

async function getChannelPodcastsLocal() {
  const isCurrentRequest = startElementListRequest('podcasts')
  setElementListLoading('podcasts', true)

  try {
    await ensureChannelInstance()
    if (!isCurrentRequest()) return

    const podcastTab = await channelInstance.getPodcasts()

    if (!isCurrentRequest()) {
      return
    }

    latestPodcasts.value = parseChannelPlaylists(podcastTab.playlists)
    podcastContinuationData.value = podcastTab.has_continuation ? podcastTab : null
    tabApiUsed.set('podcasts', 'local')
    setElementListLoading('podcasts', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('podcasts', false)
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      channelInvidiousPodcasts()
    } else {
      failedTabs.add('podcasts')
      isLoading.value = false
    }
  }
}

async function getChannelPodcastsLocalMore() {
  const isCurrentRequest = currentElementListRequest('podcasts')
  try {
    /**
     * @type {import('youtubei.js').YT.ChannelListContinuation}
     */
    const continuation = await podcastContinuationData.value.getContinuation()
    if (!isCurrentRequest()) return

    const parsedPodcasts = parseChannelPlaylists(continuation.playlists)
    latestPodcasts.value = latestPodcasts.value.concat(parsedPodcasts)
    podcastContinuationData.value = continuation.has_continuation ? continuation : null
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
  }
}

async function channelInvidiousPodcasts() {
  const isCurrentRequest = startElementListRequest('podcasts')
  setElementListLoading('podcasts', true)

  try {
    const response = await getInvidiousChannelPodcasts(id.value, undefined, invidiousFallbackSignal())
    if (!isCurrentRequest()) return
    podcastContinuationData.value = response.continuation || null
    tabApiUsed.set('podcasts', 'invidious')
    latestPodcasts.value = response.playlists
    setElementListLoading('podcasts', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('podcasts', false)
    console.error(err)

    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)

    if (process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backendPreference.value) && backendFallback.value) {
      showInvidiousFallbackToast(backendPreference.value)
      getChannelPodcastsLocal()
    } else {
      failedTabs.add('podcasts')
      isLoading.value = false
    }
  }
}

async function channelInvidiousPodcastsMore() {
  const isCurrentRequest = currentElementListRequest('podcasts')
  try {
    const response = await getInvidiousChannelPodcasts(id.value, podcastContinuationData.value)
    if (!isCurrentRequest()) return
    podcastContinuationData.value = response.continuation || null
    latestPodcasts.value = latestPodcasts.value.concat(response.playlists)
    setElementListLoading('podcasts', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)
  }
}

const latestCourses = shallowRef([])
const coursesContinuationData = shallowRef(null)

async function getChannelCoursesLocal() {
  const isCurrentRequest = startElementListRequest('courses')
  setElementListLoading('courses', true)

  try {
    await ensureChannelInstance()
    if (!isCurrentRequest()) return

    const coursesTab = await channelInstance.getCourses()

    if (!isCurrentRequest()) {
      return
    }

    latestCourses.value = parseChannelPlaylists(coursesTab.playlists)
    coursesContinuationData.value = coursesTab.has_continuation ? coursesTab : null
    tabApiUsed.set('courses', 'local')
    setElementListLoading('courses', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('courses', false)
    console.error(err)

    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)

    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      channelInvidiousCourses()
    } else {
      failedTabs.add('courses')
      isLoading.value = false
    }
  }
}

async function getChannelCoursesLocalMore() {
  const isCurrentRequest = currentElementListRequest('courses')
  try {
    /**
     * @type {import('youtubei.js').YT.ChannelListContinuation}
     */
    const continuation = await coursesContinuationData.value.getContinuation()
    if (!isCurrentRequest()) return

    const parsedCourses = parseChannelPlaylists(continuation.playlists)
    latestCourses.value = latestCourses.value.concat(parsedCourses)
    coursesContinuationData.value = continuation.has_continuation ? continuation : null
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
  }
}

async function channelInvidiousCourses() {
  const isCurrentRequest = startElementListRequest('courses')
  setElementListLoading('courses', true)

  try {
    const response = await getInvidiousChannelCourses(id.value, undefined, invidiousFallbackSignal())
    if (!isCurrentRequest()) return
    coursesContinuationData.value = response.continuation || null
    tabApiUsed.set('courses', 'invidious')
    latestCourses.value = response.playlists
    setElementListLoading('courses', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('courses', false)
    console.error(err)

    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)

    if (process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backendPreference.value) && backendFallback.value) {
      showInvidiousFallbackToast(backendPreference.value)
      getChannelCoursesLocal()
    } else {
      failedTabs.add('courses')
      isLoading.value = false
    }
  }
}

async function channelInvidiousCoursesMore() {
  const isCurrentRequest = currentElementListRequest('courses')
  try {
    const response = await getInvidiousChannelCourses(id.value, coursesContinuationData.value)
    if (!isCurrentRequest()) return
    coursesContinuationData.value = response.continuation || null
    latestCourses.value = latestCourses.value.concat(response.playlists)
    setElementListLoading('courses', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)
  }
}

const latestShows = shallowRef([])
const showsContinuationData = shallowRef(null)

async function getChannelShowsLocal() {
  const isCurrentRequest = startElementListRequest('shows')
  setElementListLoading('shows', true)

  try {
    await ensureChannelInstance()
    if (!isCurrentRequest()) return

    const showsTab = await channelInstance.getShows()

    if (!isCurrentRequest()) {
      return
    }

    latestShows.value = parseChannelPlaylists(showsTab.playlists)
    showsContinuationData.value = showsTab.has_continuation ? showsTab : null
    tabApiUsed.set('shows', 'local')
    setElementListLoading('shows', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('shows', false)
    console.error(err)

    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)

    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      channelInvidiousShows()
    } else {
      failedTabs.add('shows')
      isLoading.value = false
    }
  }
}

async function getChannelShowsLocalMore() {
  const isCurrentRequest = currentElementListRequest('shows')
  try {
    /**
     * @type {import('youtubei.js').YT.ChannelListContinuation}
     */
    const continuation = await showsContinuationData.value.getContinuation()
    if (!isCurrentRequest()) return

    const parsedShows = parseChannelPlaylists(continuation.playlists)
    latestShows.value = latestShows.value.concat(parsedShows)
    showsContinuationData.value = continuation.has_continuation ? continuation : null
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
  }
}

async function channelInvidiousShows() {
  const isCurrentRequest = startElementListRequest('shows')
  setElementListLoading('shows', true)

  try {
    const response = await getInvidiousChannelShows(id.value, undefined, invidiousFallbackSignal())
    if (!isCurrentRequest()) return
    showsContinuationData.value = response.continuation || null
    tabApiUsed.set('shows', 'invidious')
    latestShows.value = response.playlists
    setElementListLoading('shows', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('shows', false)
    console.error(err)

    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)

    if (process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backendPreference.value) && backendFallback.value) {
      showInvidiousFallbackToast(backendPreference.value)
      getChannelShowsLocal()
    } else {
      failedTabs.add('shows')
      isLoading.value = false
    }
  }
}

async function channelInvidiousShowsMore() {
  const isCurrentRequest = currentElementListRequest('shows')
  try {
    const response = await getInvidiousChannelShows(id.value, showsContinuationData.value)
    if (!isCurrentRequest()) return
    showsContinuationData.value = response.continuation || null
    latestShows.value = latestShows.value.concat(response.playlists)
    setElementListLoading('shows', false)
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)
  }
}

const latestCommunityPosts = shallowRef([])
const communityContinuationData = shallowRef(null)

async function getCommunityPostsLocal() {
  const isCurrentRequest = startElementListRequest('community')
  setElementListLoading('community', true)

  try {
    await ensureChannelInstance()
    if (!isCurrentRequest()) return

    /**
     * @type {import('youtubei.js').YT.Channel|import('youtubei.js').YT.ChannelListContinuation}
     */
    let communityTab = await channelInstance.getCommunity()
    if (!isCurrentRequest()) {
      return
    }

    // work around YouTube bug where it will return a bunch of responses with only continuations in them
    // e.g. https://www.youtube.com/@TheLinuxEXP/community

    let posts = communityTab.posts
    while (posts.length === 0 && communityTab.has_continuation) {
      communityTab = await communityTab.getContinuation()
      if (!isCurrentRequest()) return
      posts = communityTab.posts
    }

    latestCommunityPosts.value = parseInRequestLanguage(communityTab, () => parseLocalCommunityPosts(communityTab, channelInstance))
    communityContinuationData.value = communityTab.has_continuation ? communityTab : null
    tabApiUsed.set('community', 'local')
    setElementListLoading('community', false)

    if (isSubscribedInAnyProfile.value && latestCommunityPosts.value.length > 0) {
      store.dispatch('updateSubscriptionPostsCacheByChannel', {
        channelId: id.value,
        // useChannelTabIndexing already saves the lists this page loads
        indexed: false,
        posts: latestCommunityPosts.value
      })
    }
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('community', false)
    console.error(err)

    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)

    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      getCommunityPostsInvidious()
    } else {
      failedTabs.add('community')
      isLoading.value = false
    }
  }
}

async function getCommunityPostsLocalMore() {
  const isCurrentRequest = currentElementListRequest('community')
  try {
    /**
     * @type {import('youtubei.js').YT.ChannelListContinuation}
     */
    let continuation = await communityContinuationData.value.getContinuation()
    if (!isCurrentRequest()) return

    // work around YouTube bug where it will return a bunch of responses with only continuations in them
    // e.g. https://www.youtube.com/@TheLinuxEXP/community
    let posts = continuation.posts
    while (posts.length === 0 && continuation.has_continuation) {
      continuation = await continuation.getContinuation()
      if (!isCurrentRequest()) return
      posts = continuation.posts
    }

    latestCommunityPosts.value = latestCommunityPosts.value.concat(parseInRequestLanguage(continuation, () => parseLocalCommunityPosts(continuation, channelInstance)))
    communityContinuationData.value = continuation.has_continuation ? continuation : null
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
  }
}

async function getCommunityPostsInvidious() {
  const isCurrentRequest = startElementListRequest('community')
  const more = !isNullOrEmpty(communityContinuationData.value)
  if (!more) {
    setElementListLoading('community', true)
  }

  try {
    // Only the first page falls back
    const { posts, continuation } = await invidiousGetCommunityPosts(id.value, communityContinuationData.value, more ? undefined : invidiousFallbackSignal())
    if (!isCurrentRequest()) return
    if (more) {
      latestCommunityPosts.value = latestCommunityPosts.value.concat(posts)
    } else {
      latestCommunityPosts.value = posts
    }
    communityContinuationData.value = continuation
    tabApiUsed.set('community', 'invidious')
    setElementListLoading('community', false)

    if (isSubscribedInAnyProfile.value && !more && latestCommunityPosts.value.length > 0) {
      store.dispatch('updateSubscriptionPostsCacheByChannel', {
        channelId: id.value,
        // useChannelTabIndexing already saves the lists this page loads
        indexed: false,
        posts: latestCommunityPosts.value
      })
    }
  } catch (err) {
    if (!isCurrentRequest()) return
    setElementListLoading('community', false)
    console.error(err)

    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)

    // Another backend can only start over at its first page, which would
    // replace the loaded posts, so a later page fails here and can be fetched again.
    if (more) return
    if (process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backendPreference.value) && backendFallback.value) {
      showInvidiousFallbackToast(backendPreference.value)
      // Returned, so the community tab stays pending until the fallback finishes.
      return getCommunityPostsLocal()
    }
    failedTabs.add('community')
  }
}

const lastSearchQuery = ref('')
/** Whether the channel doesn't allow searching it, with no other backend to search */
const searchUnavailable = ref(false)
const searchResults = shallowRef([])
/** The local API's search result, or the next page for Invidious, as a new object per page so pages of different searches never match */
const searchContinuationData = shallowRef(null)
const channelSearchFilter = ref(CHANNEL_SEARCH_FILTERS.ALL)

const filteredSearchResults = computed(() => {
  return filterChannelSearchResults(combinedSearchResults.value, channelSearchFilter.value)
})

const availableChannelSearchFilters = computed(() => {
  const filters = [{
    value: CHANNEL_SEARCH_FILTERS.ALL,
    label: t('Channel.All Results'),
  }]

  if (channelTabs.value.includes('videos')) {
    filters.push({
      value: CHANNEL_SEARCH_FILTERS.VIDEOS,
      label: t('Global.Videos'),
    })
  }

  if (channelTabs.value.includes('shorts') && !hideChannelShorts.value) {
    filters.push({
      value: CHANNEL_SEARCH_FILTERS.SHORTS,
      label: t('Global.Shorts'),
    })
  }

  if (channelTabs.value.includes('live')) {
    filters.push({
      value: CHANNEL_SEARCH_FILTERS.LIVE,
      label: t('Global.Live'),
    })
  }

  if (channelTabs.value.includes('playlists') && !hideChannelPlaylists.value) {
    filters.push({
      value: CHANNEL_SEARCH_FILTERS.PLAYLISTS,
      label: t('Channel.Playlists.Playlists'),
    })
  }

  if (combinedSearchResults.value.some(result => result.channelSearchResultType === CHANNEL_SEARCH_FILTERS.UNLISTED)) {
    filters.push({
      value: CHANNEL_SEARCH_FILTERS.UNLISTED,
      label: t('Video.Unlisted'),
    })
  }

  return filters
})

async function searchChannelLocal() {
  const isNewSearch = searchContinuationData.value === null
  const isCurrentRequest = currentElementListRequest('search')

  try {
    await ensureChannelInstance()
    if (!isCurrentRequest()) return

    let result
    let contents

    if (isNewSearch) {
      if (!channelInstance.has_search) {
        showToast({
          message: t('Channel.This channel does not allow searching'),
          time: 5000,
          icon: ['fas', 'magnifying-glass'],
        })
        isSearchTabLoading.value = false
        // After a failed Invidious search, which a retry tries again
        if (apiUsed !== 'local') {
          failedTabs.add('search')
        } else {
          showSearchBar.value = false
          searchUnavailable.value = true
        }
        return
      }
      result = await channelInstance.search(lastSearchQuery.value)
      contents = result.current_tab.content.contents
    } else {
      result = await searchContinuationData.value.getContinuation()
      contents = result.contents.contents
    }
    if (!isCurrentRequest()) return

    const results = parseInRequestLanguage(result, () => contents
      .filter(node => node.type === 'ItemSection')
      .flatMap(itemSection => itemSection.contents)
      .filter(item => item.type === 'Video' || (!hideChannelPlaylists.value && item.type === 'Playlist'))
      .map(item => {
        const channelSearchResultType = getLocalChannelSearchResultType(item)

        if (item.type === 'Video') {
          return {
            ...parseLocalListVideo(item),
            channelSearchResultType,
          }
        } else {
          return {
            ...parseLocalListPlaylist(item, id.value, channelName.value),
            channelSearchResultType,
          }
        }
      }))

    if (isNewSearch) {
      searchResults.value = results
    } else {
      searchResults.value = searchResults.value.concat(results)
    }

    searchContinuationData.value = result.has_continuation ? result : null
    tabApiUsed.set('search', 'local')
    isSearchTabLoading.value = false
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)
    const errorMessage = t('Local API Error (Click to copy)')

    showApiErrorToast(errorMessage, err)

    if (isNewSearch && backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      searchChannelInvidious()
    } else {
      if (isNewSearch) failedTabs.add('search')
      isSearchTabLoading.value = false
    }
  }
}

async function searchChannelInvidious() {
  const isCurrentRequest = currentElementListRequest('search')
  const page = searchContinuationData.value?.page ?? 1

  try {
    // Only the first page falls back
    const response = await searchInvidiousChannel(id.value, lastSearchQuery.value, page, page === 1 ? invidiousFallbackSignal() : undefined)
    if (!isCurrentRequest()) return
    const typedResponse = response.map(item => ({
      ...item,
      channelSearchResultType: getInvidiousChannelSearchResultType(item),
    }))

    if (hideChannelPlaylists.value) {
      searchResults.value = searchResults.value.concat(typedResponse.filter(item => item.type !== 'playlist'))
    } else {
      searchResults.value = searchResults.value.concat(typedResponse)
    }

    // Invidious has no continuation token; the last page is the first empty one.
    // Yattee servers return the first page for every page number.
    const hasMorePages = response.length > 0 && backendPreference.value !== 'yattee'
    searchContinuationData.value = hasMorePages ? { page: page + 1 } : null
    isSearchTabLoading.value = false
    tabApiUsed.set('search', 'invidious')
  } catch (err) {
    if (!isCurrentRequest()) return
    console.error(err)

    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)

    if (page === 1 && process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backendPreference.value) && backendFallback.value) {
      showInvidiousFallbackToast(backendPreference.value)
      searchChannelLocal()
    } else {
      if (page === 1) failedTabs.add('search')
      isSearchTabLoading.value = false
    }
  }
}

/**
 * @param {string} query
 */
function newSearch(query) {
  if (query === '') {
    clearSearch()
    return
  }

  lastSearchQuery.value = query
  searchUnavailable.value = false
  searchContinuationData.value = null
  isSearchTabLoading.value = true
  searchResults.value = []
  // Supersede any search still in flight so its results cannot land in this one.
  startElementListRequest('search')
  channelSearchFilter.value = CHANNEL_SEARCH_FILTERS.ALL
  savedSearchMatches.value = []
  changeTab('search')

  const savedSearch = searchSavedItems()
  if (apiUsed === 'saved') {
    savedSearch.finally(() => {
      if (lastSearchQuery.value === query) isSearchTabLoading.value = false
    })
  } else if (process.env.SUPPORTS_LOCAL_API && apiUsed === 'local') {
    searchChannelLocal()
  } else {
    searchChannelInvidious()
  }
}

/**
 * @param {string} query
 */
function newSearchWithStatePersist(query) {
  saveStateInRouter(query)
  newSearch(query)
}

function clearSearch() {
  lastSearchQuery.value = ''
  searchUnavailable.value = false
  searchContinuationData.value = null
  isSearchTabLoading.value = false
  searchResults.value = []
  savedSearchMatches.value = []
  savedSearchRequest++
  startElementListRequest('search')
  channelSearchFilter.value = CHANNEL_SEARCH_FILTERS.ALL
  changeTab(currentOrFirstTab(undefined))
}

async function saveStateInRouter(query) {
  let location

  if (query === '') {
    location = { path: `/channel/${id.value}` }
  } else {
    location = {
      path: `/channel/${id.value}`,
      params: {
        currentTab: 'search',
      },
      query: {
        searchQueryText: query,
      },
    }
  }

  try {
    await replaceOwnRoute(location)
  } catch (failure) {
    if (isNavigationFailure(failure, NavigationFailureType.duplicated)) {
      return
    }

    throw failure
  }
}

/**
 * Replaces the route without letting the route watcher reload the channel.
 * @param {import('vue-router').RouteLocationRaw} location
 */
async function replaceOwnRoute(location) {
  const fullPath = router.resolve(location).fullPath
  ownRouteFullPaths.push(fullPath)
  const forget = () => {
    const index = ownRouteFullPaths.indexOf(fullPath)
    if (index !== -1) ownRouteFullPaths.splice(index, 1)
  }
  try {
    // A failed navigation leaves the route unchanged, so the watcher won't consume the path.
    // Switching tabs or searching keeps the channel header where it is.
    if (await router.replace({ ...location, state: { preserveScroll: true } })) forget()
  } catch (failure) {
    forget()
    throw failure
  }
}

/**
 * @param {string} message
 * @param {boolean} responseHasNameAndThumbnail
 * @param {boolean} loadFailed whether loading failed, so retrying can help
 */
function setErrorMessage(message, responseHasNameAndThumbnail = false, loadFailed = false) {
  isLoading.value = false
  errorMessage.value = message
  channelLoadFailed.value = loadFailed

  if (!responseHasNameAndThumbnail) {
    channelName.value = subscriptionInfo.value?.name
    thumbnailUrl.value = subscriptionInfo.value?.thumbnail
  }

  channelHandle.value = savedHandle.value
  bannerUrl.value = null
  subCount.value = null
  channelVerified.value = false
  channelVerifiedArtist.value = false
}

/**
 * @param {string} tab
 */
function tabContinuation(tab) {
  switch (tab) {
    case 'videos':
      return videoContinuationData.value
    case 'shorts':
      return shortContinuationData.value
    case 'live':
      return liveContinuationData.value
    case 'releases':
      return releaseContinuationData.value
    case 'podcasts':
      return podcastContinuationData.value
    case 'courses':
      return coursesContinuationData.value
    case 'shows':
      return showsContinuationData.value
    case 'playlists':
      return playlistContinuationData.value
    case 'community':
      return communityContinuationData.value
    case 'search':
      return searchContinuationData.value
    default:
      return null
  }
}

const showFetchMoreButton = computed(() => !isNullOrEmpty(tabContinuation(currentTab.value)))

async function handleFetchMore() {
  if (isFetchMoreLoading.value) return

  isFetchMoreLoading.value = true
  const tab = currentTab.value
  const continuation = tabContinuation(tab)
  const useLocalApi = process.env.SUPPORTS_LOCAL_API && tabApiUsed.get(currentTab.value) === 'local'

  switch (currentTab.value) {
    case 'videos':
      if (useLocalApi) {
        await getChannelVideosLocalMore()
      } else {
        await channelInvidiousVideos()
      }
      break
    case 'shorts':
      if (useLocalApi) {
        await getChannelShortsLocalMore()
      } else {
        await channelInvidiousShorts()
      }
      break
    case 'live':
      if (useLocalApi) {
        await getChannelLiveLocalMore()
      } else {
        await channelInvidiousLive()
      }
      break
    case 'releases':
      if (useLocalApi) {
        await getChannelReleasesLocalMore()
      } else {
        await channelInvidiousReleasesMore()
      }
      break
    case 'podcasts':
      if (useLocalApi) {
        await getChannelPodcastsLocalMore()
      } else {
        await channelInvidiousPodcastsMore()
      }
      break
    case 'courses':
      if (useLocalApi) {
        await getChannelCoursesLocalMore()
      } else {
        await channelInvidiousCoursesMore()
      }
      break
    case 'shows':
      if (useLocalApi) {
        await getChannelShowsLocalMore()
      } else {
        await channelInvidiousShowsMore()
      }
      break
    case 'playlists':
      if (useLocalApi) {
        await getChannelPlaylistsLocalMore()
      } else {
        await getPlaylistsInvidiousMore()
      }
      break
    case 'search':
      if (useLocalApi) {
        await searchChannelLocal()
      } else {
        await searchChannelInvidious()
      }
      break
    case 'community':
      if (useLocalApi) {
        await getCommunityPostsLocalMore()
      } else {
        await getCommunityPostsInvidious()
      }
      break
    default:
      console.error(currentTab.value)
  }

  // A page that failed to load keeps its continuation. Leave the pause alone for a tab selected meanwhile.
  if (currentTab.value === tab) {
    autoLoadPaused.value = tabContinuation(tab) === continuation
  }
  isFetchMoreLoading.value = false
}

/**
 * Handles a user-initiated tab change from the tab bar.
 * Replaces the current route so the selected tab is preserved without
 * adding every tab change to the navigation history.
 * @param {string} tab
 * @param {boolean} moveFocus
 */
async function handleTabChange(tab, moveFocus = true) {
  if (tab !== currentTab.value) {
    changeTab(tab, moveFocus)
    await replaceTabRoute(tab)
  } else {
    changeTab(tab, moveFocus)
  }
}

/**
 * Coalesces rapid tab changes so their route replacements cannot race the
 * route watcher and reload the channel.
 * @param {string} tab
 */
async function replaceTabRoute(tab) {
  pendingTabRoute = tab

  if (isReplacingTabRoute) {
    return
  }

  isReplacingTabRoute = true

  try {
    while (pendingTabRoute !== null) {
      const nextTab = pendingTabRoute
      pendingTabRoute = null

      // We already have the data and only need to switch the visible tab.
      try {
        await replaceOwnRoute({ path: `/channel/${id.value}/${nextTab}` })
      } catch (failure) {
        if (!isNavigationFailure(failure, NavigationFailureType.duplicated)) {
          throw failure
        }
      }
    }
  } finally {
    isReplacingTabRoute = false
  }
}

/**
 * @param {KeyboardEvent} event
 */
function handlePanelTabNavigation(event) {
  // The TV layout's remote moves the focus left and right, such as to its rail.
  if (store.getters.getTvLayout) return
  // Tiles in the panel take the arrow keys while another tile lies that way.
  if (
    event.defaultPrevented ||
    (isTabPresented && !isTabPresented.value) ||
    event.altKey ||
    (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
  ) {
    return
  }

  const target = event.target
  const isDocumentTarget = target === document.body || target === document.documentElement
  const isPanelTarget = target instanceof Element && target.closest('[role="tabpanel"]') !== null
  const isPointerFocusedAppTab =
    store.getters.getOutlinesHidden &&
    target instanceof Element &&
    target.closest('.tab[data-tab-id]') !== null

  if (!isDocumentTarget && !isPanelTarget && !isPointerFocusedAppTab) {
    return
  }

  if (target instanceof HTMLElement && (
    target.matches('input, textarea, select') || target.isContentEditable
  )) {
    return
  }

  const visibleTabs = tabInfoValues.value
  const currentIndex = visibleTabs.indexOf(currentTab.value)

  if (currentIndex === -1) {
    return
  }

  const offset = (event.key === 'ArrowLeft') !== (document.body.dir === 'rtl') ? -1 : 1
  const nextIndex = (currentIndex + offset + visibleTabs.length) % visibleTabs.length

  event.preventDefault()
  handleTabChange(visibleTabs[nextIndex], false)
}

// Channel index, see src/channelIndex.js

const hideMembersOnly = computed(() => shouldHideMembersOnlyContent(true, store.getters))

/** The lists of the tabs the channel index keeps */
const tabLists = {
  videos: latestVideos,
  shorts: latestShorts,
  live: latestLive,
  releases: latestReleases,
  podcasts: latestPodcasts,
  courses: latestCourses,
  shows: latestShows,
  playlists: latestPlaylists,
  community: latestCommunityPosts,
}

/** @param {import('vue').Ref<string>} sortBy */
function listOrder(sortBy) {
  return () => sortBy.value === 'newest' || sortBy.value === 'oldest' ? sortBy.value : 'other'
}

// Incognito tabs, and every tab while saving channel data is off, leave no trace in the index
useChannelTabIndexing({
  channelId: () => id.value,
  enabled: () => apiUsed !== 'saved' && !isIncognitoTab.value && store.getters.getSaveChannelData,
  tabs: [
    { tab: 'videos', list: latestVideos, continuation: videoContinuationData, order: listOrder(videoSortBy) },
    { tab: 'shorts', list: latestShorts, continuation: shortContinuationData, order: listOrder(shortSortBy) },
    { tab: 'live', list: latestLive, continuation: liveContinuationData, order: listOrder(liveSortBy) },
    { tab: 'releases', list: latestReleases, continuation: releaseContinuationData },
    { tab: 'podcasts', list: latestPodcasts, continuation: podcastContinuationData },
    { tab: 'courses', list: latestCourses, continuation: coursesContinuationData },
    { tab: 'shows', list: latestShows, continuation: showsContinuationData },
    { tab: 'playlists', list: latestPlaylists, continuation: playlistContinuationData, order: listOrder(playlistSortBy) },
    { tab: 'community', list: latestCommunityPosts, continuation: communityContinuationData },
  ],
})

// Saves the details once the channel loaded, and its About tab once that did,
// or once saving is turned on
watch([isLoading, channelTabs, channelName, thumbnailUrl, bannerUrl, subCount, description, joined, links, relatedChannels, () => store.getters.getSaveChannelData], () => {
  if (isLoading.value || errorMessage.value || apiUsed === 'saved' || apiUsed === '' || !hasLoadedDetails.value || !id.value || isIncognitoTab.value || !store.getters.getSaveChannelData) return
  const aboutLoaded = apiUsed === 'invidious' || (loadedTabs.has('about') && !elementListLoadingTabs.value.about && !failedTabs.has('about'))
  saveIndexedChannel({
    channelId: id.value,
    name: channelName.value,
    thumbnailUrl: thumbnailUrl.value,
    bannerUrl: bannerUrl.value,
    handle: channelHandle.value,
    subCount: subCount.value,
    verified: channelVerified.value,
    verifiedArtist: channelVerifiedArtist.value,
    isFamilyFriendly: isFamilyFriendly.value,
    isArtistTopicChannel: isArtistTopicChannel.value,
    tabs: channelTabs.value,
    ...(aboutLoaded
      ? {
          about: {
            description: description.value,
            joined: joined.value,
            viewCount: viewCount.value,
            videoCount: videoCount.value,
            location: location.value,
            links: toRaw(links.value),
            tags: toRaw(tags.value),
            relatedChannels: toRaw(relatedChannels.value),
          },
        }
      : {}),
  })
}, { flush: 'post' })

/**
 * What the index holds about the shown channel, read for searches and the
 * filters, or when the page shows the saved copy.
 * @type {import('vue').ShallowRef<import('../../helpers/channelIndex').IndexedChannel | null>}
 */
const indexedChannel = shallowRef(null)
/** Whether the page shows the saved copy because the channel could not be loaded */
const showsSavedChannel = ref(false)

async function refreshIndexedChannel() {
  const channelId = id.value
  const indexed = await loadIndexedChannel(channelId)
  if (channelId === id.value) indexedChannel.value = indexed
  return indexed
}

const savedChannelDate = computed(() => {
  const savedAt = indexedChannel.value?.channel?.savedAt
  return showsSavedChannel.value && savedAt
    ? formatDateTime(savedAt, locale.value, store.getters.getDateFormat, { dateStyle: 'medium' }, { timeStyle: 'short' }, store.getters.getTimeFormat)
    : ''
})

/**
 * Shows the saved copy of a channel that could not be loaded, or the error
 * when there is none.
 * @param {string | null} message null while the load waits for the connection,
 *   which keeps loading without a saved copy
 */
async function showSavedChannel(message) {
  // A load that failed doesn't wait anymore, also when there is no saved copy
  if (message !== null) savedCopyWaitingGeneration = -1
  const channelId = id.value
  const routeGeneration = channelRouteGeneration
  const indexed = await loadIndexedChannel(channelId)
  if (channelId !== id.value || routeGeneration !== channelRouteGeneration) return
  // The load finished meanwhile
  if (message === null && !isLoading.value) return
  const channel = indexed?.channel
  if (!channel?.name) {
    if (message !== null) setErrorMessage(message, false, true)
    return
  }

  apiUsed = 'saved'
  savedCopyWaitingGeneration = message === null ? routeGeneration : -1
  indexedChannel.value = indexed
  showsSavedChannel.value = true
  errorMessage.value = ''
  channelName.value = channel.name
  thumbnailUrl.value = channel.thumbnailUrl ?? subscriptionInfo.value?.thumbnail ?? ''
  bannerUrl.value = channel.bannerUrl ?? null
  channelHandle.value = channel.handle ?? savedHandle.value
  subCount.value = channel.subCount ?? null
  channelVerified.value = channel.verified === true
  channelVerifiedArtist.value = channel.verifiedArtist === true
  isFamilyFriendly.value = channel.isFamilyFriendly !== false
  isArtistTopicChannel.value = channel.isArtistTopicChannel === true
  const about = channel.about ?? {}
  description.value = about.description ?? ''
  joined.value = about.joined ?? 0
  viewCount.value = about.viewCount ?? null
  videoCount.value = about.videoCount ?? null
  location.value = about.location ?? null
  links.value = about.links ?? []
  tags.value = about.tags ?? []
  relatedChannels.value = about.relatedChannels ?? []

  const savedTabs = Array.isArray(channel.tabs) ? channel.tabs : []
  channelTabs.value = SUPPORTED_CHANNEL_TABS.filter(tab => (
    savedTabs.includes(tab) && (tab === 'about' ? channel.about !== undefined : indexed.tabs[tab]?.length > 0)
  ))
  // Sorting would need YouTube
  showVideoSortBy.value = false
  showShortSortBy.value = false
  showLiveSortBy.value = false
  showPlaylistSortBy.value = false
  showSearchBar.value = true
  currentTab.value = currentOrFirstTab(route.params.currentTab)
  channelLoaded = true
  fetchTab(currentTab.value)
  isLoading.value = false
  // The search the route keeps, also on a retry, which would otherwise wait for the live request
  const query = route.query.searchQueryText ?? ''
  if (query !== '') newSearch(query)
}

/**
 * Shows the channel as it loaded after the saved copy, whose tabs load again.
 * @param {'local' | 'invidious'} api
 * @returns {boolean} whether the saved copy showed
 */
function leaveSavedChannel(api) {
  if (!showsSavedChannel.value) return false
  showsSavedChannel.value = false
  apiUsed = api
  loadedTabs.clear()
  failedTabs.clear()
  resetTabContinuations()
  const sortable = backendPreference.value !== 'yattee'
  showVideoSortBy.value = sortable
  showShortSortBy.value = sortable
  showLiveSortBy.value = sortable
  showPlaylistSortBy.value = sortable
  return true
}

/**
 * Whether the search tab shows the results of `query`
 * @param {string} query
 */
function showsSearch(query) {
  return currentTab.value === 'search' && lastSearchQuery.value === query
}

/** Searches the live channel for the search its route keeps, such as one the saved copy showed */
function restoreRouteSearch() {
  const query = route.query.searchQueryText ?? ''
  if (query !== '' && !showsSearch(query)) newSearch(query)
}

/** The origin the channel loads from, whose requests wait while it is unreachable */
function channelRequestOrigin() {
  try {
    // Yattee servers answer Invidious requests too
    return apiUsed === 'invidious' ? new URL(store.getters.getApiServerUrl).origin : 'https://www.youtube.com'
  } catch {
    return null
  }
}

/** Shows the saved copy while the channel's requests wait for the connection to return */
function showSavedChannelWhileWaiting() {
  if (isLoading.value && !showsSavedChannel.value && !errorMessage.value && id.value &&
    (getConnectionState() === 'offline' || getWaitingOrigins().includes(channelRequestOrigin()))) {
    showSavedChannel(null)
  }
}

/** Shows a tab's saved items, see `showSavedChannel` */
function loadSavedTab(tab) {
  if (tab === 'about') return
  const items = (indexedChannel.value?.tabs[tab] ?? [])
    .map(doc => doc.item)
    .filter(item => !(hideMembersOnly.value && item.isMembersOnly))
  tabLists[tab].value = tab === 'shorts' ? withChannelShortsContext(items.map(item => ({ ...item }))) : items
}

// Search

const SEARCH_SORT_VALUES = ['relevance', 'newest', 'oldest']
const searchSortNames = computed(() => [
  t('Search Filters.Prioritize.Most Relevant'),
  t('Channel.Videos.Sort Types.Newest'),
  t('Channel.Videos.Sort Types.Oldest'),
])
const searchSortBy = ref('relevance')

/** The saved items that match the search, newest first */
const savedSearchMatches = shallowRef([])

const SEARCH_RESULT_TYPES = { videos: 'videos', shorts: 'shorts', live: 'live', [UNLISTED_VIDEOS]: 'unlisted' }

let savedSearchRequest = 0

async function searchSavedItems() {
  const request = ++savedSearchRequest
  const query = lastSearchQuery.value
  const channelId = id.value
  const indexed = await refreshIndexedChannel()
  // Another search, or another channel's, may have started meanwhile
  if (request !== savedSearchRequest || channelId !== id.value || query !== lastSearchQuery.value) return
  const tabs = ['videos', 'shorts', 'live', ...(hideChannelPlaylists.value ? [] : ['playlists', 'releases', 'podcasts', 'courses', 'shows'])]
  savedSearchMatches.value = indexed === null
    ? []
    : searchIndexedChannel(indexed, query, locale.value, tabs)
        .filter(doc => !(hideMembersOnly.value && doc.item.isMembersOnly))
        .map(doc => ({
          ...doc,
          item: { ...doc.item, channelSearchResultType: SEARCH_RESULT_TYPES[doc.tab] ?? CHANNEL_SEARCH_FILTERS.PLAYLISTS },
        }))
}

/** @param {Record<string, any>} item */
function searchResultKey(item) {
  return item.videoId ?? item.playlistId
}

/** YouTube's results with the saved matches it did not return */
const combinedSearchResults = computed(() => {
  const online = searchResults.value
  const onlineKeys = new Set(online.map(searchResultKey))
  const saved = savedSearchMatches.value.filter(doc => !onlineKeys.has(searchResultKey(doc.item)))
  if (searchSortBy.value === 'relevance') {
    // After YouTube's results, which can still have more pages
    return searchContinuationData.value || isSearchTabLoading.value ? online : online.concat(saved.map(doc => doc.item))
  }
  const savedByKey = new Map(savedSearchMatches.value.map(doc => [searchResultKey(doc.item), doc]))
  const sorted = [
    // The saved copy only places YouTube's result, which can be newer
    ...online.map((item) => {
      const saved = savedByKey.get(searchResultKey(item))
      return { tab: null, rank: null, ...saved, published: channelIndexItemPublished(item) ?? saved?.published ?? null, item }
    }),
    ...saved,
  ].sort(compareChannelIndexSearchResults).map(doc => doc.item)
  return searchSortBy.value === 'oldest' ? sorted.reverse() : sorted
})

// Playlists

const PLAYLIST_LOCAL_SORT_VALUES = ['name_ascending', 'name_descending', 'most_videos', 'fewest_videos']
// Without YouTube's sorting, such as on the saved copy, its order stays selectable
const playlistSortValues = computed(() => [
  ...(showPlaylistSortBy.value ? PLAYLIST_SELECT_VALUES : PLAYLIST_SELECT_VALUES.slice(0, 1)),
  ...PLAYLIST_LOCAL_SORT_VALUES,
])
const playlistSortNames = computed(() => [
  ...(showPlaylistSortBy.value ? playlistSelectNames.value : playlistSelectNames.value.slice(0, 1)),
  t('User Playlists.Sort By.NameAscending'),
  t('User Playlists.Sort By.NameDescending'),
  t('Channel.Playlists.Sort Types.Most Videos'),
  t('Channel.Playlists.Sort Types.Fewest Videos'),
])
/** A sort of the loaded and saved playlists, or null for YouTube's order */
const playlistLocalSort = ref(null)
const playlistQuery = ref('')
const playlistCounts = shallowRef(new Map())

/** @param {string} value */
function changePlaylistSort(value) {
  if (PLAYLIST_LOCAL_SORT_VALUES.includes(value)) {
    playlistLocalSort.value = value
  } else {
    playlistLocalSort.value = null
    playlistSortBy.value = value
  }
}

/**
 * The items of `loaded` followed by the saved ones it lacks
 * @param {Record<string, any>[]} loaded
 * @param {string} tab
 * @param {string} idKey
 */
function withSavedItems(loaded, tab, idKey) {
  const saved = indexedChannel.value?.tabs[tab]
  if (!saved?.length) return loaded
  const ids = new Set(loaded.map(item => item[idKey]))
  return loaded.concat(saved.map(doc => doc.item).filter(item => !ids.has(item[idKey]) && !(hideMembersOnly.value && item.isMembersOnly)))
}

const displayedPlaylists = computed(() => {
  const local = playlistLocalSort.value !== null || playlistQuery.value.trim() !== ''
  let playlists = local ? withSavedItems(latestPlaylists.value, 'playlists', 'playlistId') : latestPlaylists.value
  playlists = applyIndexedPlaylistCounts(filterByIndexSearch(playlists, playlistQuery.value, locale.value), playlistCounts.value, hideMembersOnly.value)
  // localeCompare() with options would set up a new collator for every comparison
  const collator = new Intl.Collator(locale.value, { sensitivity: 'base', numeric: true })
  const compareNames = (first, second) => collator.compare(first.title, second.title)
  const videoCount = playlist => Number.isFinite(playlist.videoCount) ? playlist.videoCount : -1
  switch (playlistLocalSort.value) {
    case 'name_ascending': return playlists.toSorted(compareNames)
    case 'name_descending': return playlists.toSorted((first, second) => compareNames(second, first))
    case 'most_videos': return playlists.toSorted((first, second) => videoCount(second) - videoCount(first))
    case 'fewest_videos': return playlists.toSorted((first, second) => videoCount(first) - videoCount(second))
    default: return playlists
  }
})

watch([latestPlaylists, indexedChannel], async ([loaded, indexed]) => {
  const ids = [...loaded, ...(indexed?.tabs.playlists ?? []).map(doc => doc.item)].map(playlist => playlist.playlistId)
  const channelId = id.value
  const counts = await loadIndexedPlaylistCounts([...new Set(ids)])
  if (channelId === id.value) playlistCounts.value = counts
})

// Posts

const communityQuery = ref('')

const displayedCommunityPosts = computed(() => (
  communityQuery.value.trim() === ''
    ? latestCommunityPosts.value
    : filterByIndexSearch(withSavedItems(latestCommunityPosts.value, 'community', 'postId'), communityQuery.value, locale.value)
))

// The filters look through the saved items as well
watch(() => playlistLocalSort.value !== null || playlistQuery.value !== '' || communityQuery.value !== '', (filtering) => {
  if (filtering && !showsSavedChannel.value) refreshIndexedChannel()
})

function resetChannelIndexState() {
  indexedChannel.value = null
  showsSavedChannel.value = false
  savedSearchMatches.value = []
  savedSearchRequest++
  searchSortBy.value = 'relevance'
  playlistLocalSort.value = null
  playlistQuery.value = ''
  communityQuery.value = ''
  playlistCounts.value = new Map()
}

const localTabLoaders = {
  about: getChannelAboutLocal,
  videos: getChannelVideosLocal,
  shorts: getChannelShortsLocal,
  live: getChannelLiveLocal,
  podcasts: getChannelPodcastsLocal,
  releases: getChannelReleasesLocal,
  courses: getChannelCoursesLocal,
  shows: getChannelShowsLocal,
  playlists: getChannelPlaylistsLocal,
  community: getCommunityPostsLocal,
}

const invidiousTabLoaders = {
  videos: channelInvidiousVideos,
  shorts: channelInvidiousShorts,
  live: channelInvidiousLive,
  podcasts: channelInvidiousPodcasts,
  releases: channelInvidiousReleases,
  courses: channelInvidiousCourses,
  shows: channelInvidiousShows,
  playlists: getPlaylistsInvidious,
  community: getCommunityPostsInvidious,
}

/**
 * Fetches a tab's content the first time it is shown. While the channel itself
 * is still loading, the load fetches whichever tab is current once it finishes.
 * @param {string} tab
 */
function fetchTab(tab) {
  if (!channelLoaded || loadedTabs.has(tab)) return

  if (apiUsed === 'saved') {
    if (tab !== 'about' && !Object.hasOwn(tabLists, tab)) return
    loadedTabs.add(tab)
    loadSavedTab(tab)
    return
  }

  const loaders = process.env.SUPPORTS_LOCAL_API && apiUsed === 'local' ? localTabLoaders : invidiousTabLoaders
  if (!Object.hasOwn(loaders, tab)) return

  loadedTabs.add(tab)
  const load = Promise.resolve(loaders[tab]()).finally(() => {
    if (pendingTabs.get(tab) === load) pendingTabs.delete(tab)
  })
  pendingTabs.set(tab, load)
}

/**
 * A loaded tab has content to cache. A pending one caches its own content when
 * it finishes, so subscribing meanwhile must not cache its list.
 * @param {string} tab
 */
function hasFetchedTab(tab) {
  // Sort changes reload a tab without going through fetchTab, so also skip
  // tabs whose list is still loading.
  return loadedTabs.has(tab) && !pendingTabs.has(tab) && !elementListLoadingTabs.value[tab]
}

function changeTab(tab, moveFocus = true) {
  // `newTabNode` can be `null` when `tab` === "search"
  const newTabNode = document.getElementById(`${tab}Tab`)
  const contentHeight = channelContent.value?.$el.getBoundingClientRect().height ?? null
  currentTab.value = tab
  autoLoadPaused.value = false
  fetchTab(tab)
  loadingTabMinHeight.value = isCurrentTabLoading.value ? contentHeight : null

  if (moveFocus && newTabNode != null) {
    newTabNode.focus()
  }
}

function handleSubscription() {
  // We can't cache the shorts data as YouTube doesn't return published dates on the shorts channel tab

  // Tabs that were never shown, or are still loading, have nothing fetched to
  // cache. As in the tab loaders, an empty list (such as after a failed load)
  // never replaces the cached feed.
  if (videoSortBy.value === 'newest' && hasFetchedTab('videos') && latestVideos.value.length > 0) {
    store.dispatch('updateSubscriptionVideosCacheByChannel', {
      channelId: id.value,
      // useChannelTabIndexing already saves the lists this page loads
      indexed: false,
      videos: latestVideos.value
    })
  }

  if (liveSortBy.value === 'newest' && hasFetchedTab('live') && latestLive.value.length > 0) {
    store.dispatch('updateSubscriptionLiveCacheByChannel', {
      channelId: id.value,
      // useChannelTabIndexing already saves the lists this page loads
      indexed: false,
      videos: latestLive.value
    })
  }

  if (hasFetchedTab('community') && latestCommunityPosts.value.length > 0) {
    store.dispatch('updateSubscriptionPostsCacheByChannel', {
      channelId: id.value,
      // useChannelTabIndexing already saves the lists this page loads
      indexed: false,
      posts: latestCommunityPosts.value
    })
  }
}

function filterWatchedArray(videos) {
  store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  const historyCache = toRaw(store.getters.getHistoryCacheById)
  return videos.filter(video => !isHistoryEntryWatched(historyCache[video.videoId]))
}
</script>

<script>
// Shared by every channel page so the switch stays put while browsing channels.
/** @type {import('vue').Ref<boolean | null>} */
const hideWatchedOverride = ref(null)

// Changing the setting makes it the default again, even while no channel page is open.
watch(() => store.getters.getHideWatchedSubs, () => {
  hideWatchedOverride.value = null
})
</script>

<style scoped src="./Channel.css" />
