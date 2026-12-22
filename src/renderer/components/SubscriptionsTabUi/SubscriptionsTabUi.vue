<template>
  <div>
    <SubscriptionChannelErrors
      v-if="channelErrorFeeds.length > 0"
      :feeds="channelErrorFeeds"
    />
    <FtStatusMessage
      v-if="subscriptionCacheLoadFailed"
      :icon="['fas', 'database']"
      :message="$t('Subscriptions.Cache Load Error')"
    >
      <FtButton
        :label="$t('User Playlists.SinglePlaylistView.Retry')"
        :icon="['fas', 'arrows-rotate']"
        variant="filled"
        theme="primary"
        @click="retrySubscriptionCacheLoad"
      />
    </FtStatusMessage>
    <FtLoader
      v-else-if="showsLoadingPlaceholder && isCommunity"
    />
    <FtSkeletonGrid
      v-else-if="showsLoadingPlaceholder && !isCommunity"
      :youtube-style-shorts="youtubeStyleShorts"
    />
    <FtStatusMessage
      v-if="showsEmptyState"
      tone="neutral"
      :icon="emptyState.icon"
      :message="emptyState.message"
      :description="emptyState.description"
    >
      <template v-if="!activeProfileHasSubscriptions">
        <FtButton
          :label="$t('Settings.Data Settings.Import Subscriptions')"
          :icon="['fas', 'import']"
          @click="openSubscriptionImport"
        />
        <FtButton
          v-if="!store.getters.getHideSearchBar"
          :label="$t('Subscriptions.Find Channels')"
          :icon="['fas', 'magnifying-glass']"
          :text-color="null"
          :background-color="null"
          @click="openSearch"
        />
      </template>
    </FtStatusMessage>
    <template v-if="!hideEntries">
      <slot
        name="before-list"
        :has-visible-content="activeVideoList.length > 0"
      />
      <!-- Another category is another list, so its cards replace the previous
      ones instead of fading out below the new category's content -->
      <FtElementList
        :key="subscriptionFeedType ?? refreshTab"
        :data="activeVideoList"
        :data-overrides="dataOverrides"
        :subscription-feed-type="subscriptionFeedType ?? refreshTab"
        :use-channels-hidden-preference="false"
        use-videos-hidden-preference
        :display="isCommunity ? 'list' : ''"
        :stable-item-keys="stableItemKeys"
        :render-all-items-lazily="isElectron"
        :youtube-style-shorts="youtubeStyleShorts"
      />
      <slot />
      <!-- While the feed shows the startup snapshot, more entries can still be
      in the full cache, which loading more reads -->
      <FtAutoLoadNextPageWrapper
        v-if="(activeVideoList.length > 0 && filteredVideoList.length > dataLimit) || subscriptionCachePartial"
        @load-next-page="increaseLimit"
      >
        <FtFlexBox>
          <FtButton
            :label="isCommunity ? $t('Subscriptions.Load More Posts') : $t('Subscriptions.Load More Videos')"
            :icon="['fas', 'arrow-down']"
            background-color="var(--primary-color)"
            text-color="var(--text-with-main-color)"
            @click="increaseLimit"
          />
        </FtFlexBox>
      </FtAutoLoadNextPageWrapper>
    </template>
  </div>
</template>

<script setup>
import { computed, defineAsyncComponent, reactive, ref, toRaw } from 'vue'
import { useI18n } from 'vue-i18n'

import FtAutoLoadNextPageWrapper from '../FtAutoLoadNextPageWrapper.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtElementList from '../FtElementList/FtElementList.vue'
import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtLoader from '../FtLoader/FtLoader.vue'
import FtSkeletonGrid from '../FtSkeletonGrid/FtSkeletonGrid.vue'

import store from '../../store/index'

import { useFeedRefreshShortcut } from '../../composables/useFeedRefreshShortcut'
import { useKeepAliveEffectScope } from '../../composables/useKeepAliveEffectScope'
import { useSubscriptionEntryVersion } from '../../composables/useSubscriptionEntryVersion'
import { isHistoryEntryWatched } from '../../helpers/history'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../helpers/restricted-playback'
import { isVideoHiddenByPreferences } from '../../helpers/subscriptionFilters'
import { isSubscriptionEntryNew } from '../../helpers/subscription-seen-videos'
import { UNGROUPED_SUBSCRIPTION_GROUP_ID } from '../../helpers/subscription-groups'
import {
  applySubscriptionVideoLimit,
  filterMembersOnlySubscriptionVideos,
  getSubscriptionsForFeed
} from '../../helpers/subscription-channels'
import { useTabContext } from '../../tabs/TabContext'

const SubscriptionChannelErrors = defineAsyncComponent(() => import('../SubscriptionChannelErrors/SubscriptionChannelErrors.vue'))

const { tabId } = useTabContext()
const isElectron = process.env.IS_ELECTRON
useKeepAliveEffectScope()

const { t } = useI18n()

const props = defineProps({
  dataOverrides: {
    type: Object,
    default: null
  },
  subscriptionFeedType: {
    type: String,
    default: null
  },
  isLoading: {
    type: Boolean,
    default: false
  },
  videoList: {
    type: Array,
    default: () => []
  },
  isCommunity: {
    type: Boolean,
    default: false
  },
  /** The feeds whose channel errors are listed, by default the one of `refreshTab` */
  errorFeeds: {
    type: Array,
    default: null
  },
  attemptedFetch: {
    type: Boolean,
    default: false
  },
  initialDataLimit: {
    type: Number,
    default: 100
  },
  onlyShowNew: {
    type: Boolean,
    default: false
  },
  trackGlobalRefresh: {
    type: Boolean,
    default: true
  },
  refreshTab: {
    type: String,
    default: null
  },
  stableItemKeys: {
    type: Boolean,
    default: true
  },
  hasAdditionalContent: {
    type: Boolean,
    default: false
  },
  /** The refresh also covers sources besides the subscriptions, such as RSS feeds */
  hasOtherRefreshSources: {
    type: Boolean,
    default: false
  },
  youtubeStyleShorts: {
    type: Boolean,
    default: false
  },
  /**
   * Removes the entries and slot content at once and shows the empty state,
   * such as while the entries are marked as seen. Removing the whole list
   * skips the leave transition of each card.
   */
  hideEntries: {
    type: Boolean,
    default: false
  },
  /**
   * Shows a skeleton instead of the empty state while an empty feed loads.
   * Without it, the empty state stays visible during refreshes.
   */
  showLoadingPlaceholder: {
    type: Boolean,
    default: true
  }
})

const emit = defineEmits(['refresh'])

const paginationKey = props.refreshTab ?? (props.onlyShowNew ? 'new' : 'subscriptions')
const subscriptionLimitStorageKey = tabId
  ? `Subscriptions/${tabId}/${paginationKey}/dataLimit`
  : `subscriptionLimit/${paginationKey}`
const subscriptionLimit = sessionStorage.getItem(subscriptionLimitStorageKey)

const dataLimit = ref(subscriptionLimit !== null ? parseInt(subscriptionLimit) : props.initialDataLimit)
const subscriptionEntryVersion = useSubscriptionEntryVersion()

const activeVideoList = computed(() => {
  let activeEntries
  if (filteredVideoList.value.length < dataLimit.value) {
    activeEntries = filteredVideoList.value
  } else {
    activeEntries = filteredVideoList.value.slice(0, dataLimit.value)
  }

  // Only the rendered page needs field-level reactivity. Tracking every field
  // in a large cached feed makes mounting the tab scale with the full cache.
  return activeEntries.map(entry => reactive(entry))
})

const activeProfileHasSubscriptions = computed(() => {
  return store.getters.getActiveProfile.subscriptions.length > 0
})

const channelErrorFeeds = computed(() => props.errorFeeds ?? (props.refreshTab === null ? [] : [props.refreshTab]))

const activeGroupIsEmpty = computed(() => {
  return store.getters.getActiveSubscriptionGroupId !== null && store.getters.getActiveFeedSubscriptions.length === 0
})

const allFeedHiddenByGroups = computed(() => {
  return store.getters.getActiveSubscriptionGroupId === null && store.getters.getActiveFeedSubscriptions.length === 0
})

/** @type {import('vue').ComputedRef<boolean>} */
const subscriptionCacheLoadFailed = computed(() => store.getters.getSubscriptionCacheLoadFailed)

function retrySubscriptionCacheLoad() {
  store.dispatch('grabAllSubscriptions')
}

/** @type {import('vue').ComputedRef<boolean>} */
const subscriptionFeedRefreshInProgress = computed(() => {
  return store.getters.getSubscriptionFeedRefreshInProgress
})

const subscriptionFeedRefreshTab = computed(() => {
  return store.getters.getSubscriptionFeedRefreshTab
})

const displayIsLoading = computed(() => {
  const isRelevantGlobalRefresh = props.trackGlobalRefresh &&
    subscriptionFeedRefreshInProgress.value &&
    (props.refreshTab === null || subscriptionFeedRefreshTab.value === props.refreshTab)

  return props.isLoading || isRelevantGlobalRefresh
})

/**
 * No channel can fill the feed, such as without subscriptions or when no
 * channel shows this feed type, so it shows why at once instead of a
 * placeholder while the refresh finds nothing
 */
const hasNoChannels = computed(() => {
  if (props.hasOtherRefreshSources) return false
  if (props.refreshTab !== null) {
    return getSubscriptionsForFeed(store.getters.getActiveFeedSubscriptions, props.refreshTab).length === 0
  }
  return !activeProfileHasSubscriptions.value || activeGroupIsEmpty.value || allFeedHiddenByGroups.value
})

const showsLoadingPlaceholder = computed(() => {
  return props.showLoadingPlaceholder && displayIsLoading.value && activeVideoList.value.length === 0 && !hasNoChannels.value
})

/** Why the feed is empty */
const emptyState = computed(() => {
  if (!activeProfileHasSubscriptions.value) {
    return { icon: ['fas', 'users'], message: t('Subscriptions.No Subscriptions'), description: t('Subscriptions.No Subscriptions Description') }
  } else if (activeGroupIsEmpty.value) {
    return store.getters.getActiveSubscriptionGroupId === UNGROUPED_SUBSCRIPTION_GROUP_ID
      ? { icon: ['fas', 'check'], message: t('Subscription Groups.No Ungrouped Channels') }
      : { icon: ['fas', 'layer-group'], message: t('Subscription Groups.Empty Group') }
  } else if (allFeedHiddenByGroups.value) {
    return { icon: ['fas', 'eye-slash'], message: t('Subscription Groups.All Hidden From All') }
  } else if (props.onlyShowNew) {
    return { icon: ['fas', 'check'], message: t('Subscriptions.No New Content') }
  } else if (!fetchSubscriptionsAutomatically.value && !props.attemptedFetch) {
    return { icon: ['fas', 'arrows-rotate'], message: t('Subscriptions.Disabled Automatic Fetching') }
  }
  return props.isCommunity
    ? { icon: ['fas', 'rss'], message: t('Subscriptions.Empty Posts') }
    : { icon: ['fas', 'video'], message: t('Subscriptions.Empty Channels') }
})

function openSubscriptionImport() {
  store.commit('setSettingsWindowSection', { section: 'data', tab: 'data' })
  store.dispatch('showSettingsWindow')
}

function openSearch() {
  window.dispatchEvent(new Event('opentubex:focus-search'))
}

const showsEmptyState = computed(() => {
  // A failed cache load says nothing about whether the channels have content
  return !subscriptionCacheLoadFailed.value && (props.hideEntries || (
    activeVideoList.value.length === 0 &&
    !props.hasAdditionalContent &&
    (props.showLoadingPlaceholder ? !displayIsLoading.value || hasNoChannels.value : store.getters.getSubscriptionCacheReady)
  ))
})

/** @type {import('vue').ComputedRef<boolean>} */
const fetchSubscriptionsAutomatically = computed(() => {
  return store.getters.getFetchSubscriptionsAutomatically
})

const historyCacheById = computed(() => {
  return store.getters.getHistoryCacheById
})

const hideWatchedSubs = computed(() => {
  return store.getters.getHideWatchedSubs
})

const globalVideoLimit = computed(() => (
  store.getters.getOnlyShowLatestFromChannel
    ? store.getters.getOnlyShowLatestFromChannelNumber
    : null
))

const hideLiveStreams = computed(() => store.getters.getHideLiveStreams)
const hideUpcomingPremieres = computed(() => store.getters.getHideUpcomingPremieres)
const forbiddenTitles = computed(() => store.getters.getForbiddenTitlesToRemove)
const hiddenVideoIds = computed(() => store.getters.getVideosHiddenIdsToRemove)
const restrictedPlaybackConfigured = computed(() => (
  hasConfiguredRestrictedPlaybackAuthentication(store.getters)
))

const filteredVideoList = computed(() => {
  // Seen marks change cached entries in place, which their cards observe
  // through their reactive data. Only the New feed filters by them, so other
  // feeds keep their list: rendering it again updates every card.
  let videoList = props.onlyShowNew && subscriptionEntryVersion.value !== 0
    ? props.videoList.slice()
    : props.videoList

  if (!props.isCommunity) {
    videoList = filterMembersOnlySubscriptionVideos(
      videoList,
      store.getters.getActiveProfile.subscriptions,
      restrictedPlaybackConfigured.value
    )
  }

  // Subscription feeds intentionally ignore the general hidden-channel list,
  // but not single hidden videos.
  // In-place edits of cached metadata, such as Shorts titles from the channel
  // page, bump `channelMetadataVersion`, so the filters track that instead of
  // wrapping every cached entry in a reactive proxy.
  if (hideLiveStreams.value || hideUpcomingPremieres.value || forbiddenTitles.value.length > 0 || hiddenVideoIds.value.size > 0) {
    store.state.subscriptionCache.channelMetadataVersion // eslint-disable-line no-unused-expressions
    const filterPreferences = {
      hideLiveStreams: hideLiveStreams.value,
      hideUpcomingPremieres: hideUpcomingPremieres.value,
      hiddenVideoIds: hiddenVideoIds.value,
      forbiddenTitles: forbiddenTitles.value,
      now: Date.now()
    }
    videoList = videoList.filter(video => !isVideoHiddenByPreferences(video, filterPreferences))
  }

  // The New feed already leaves out watched entries, and rebuilds its refresh
  // snapshot when history changes. Looking each entry up again here tracked
  // every key of the history cache whenever the feed mounted.
  if (props.onlyShowNew) {
    videoList = videoList.filter(entry => entry.isNewInSubscriptionFeed === true)
  } else if (!props.isCommunity && hideWatchedSubs.value) {
    store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
    const historyCache = toRaw(historyCacheById.value)
    videoList = videoList.filter((video) => {
      return video.videoId == null || !isHistoryEntryWatched(historyCache[video.videoId])
    })
  }

  if (!props.isCommunity) {
    // Collaborations count toward a collaborator in the feed, so channels
    // outside the active group must not take them
    videoList = applySubscriptionVideoLimit(
      videoList,
      store.getters.getActiveFeedSubscriptions,
      globalVideoLimit.value
    )
  }

  return videoList
})

const hasNewContent = computed(() => {
  // The entries' seen state changes in place, outside this computed's tracking,
  // and the feeds other than New show raw cache entries without the seen marks.
  subscriptionEntryVersion.value // eslint-disable-line no-unused-expressions
  store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  const historyCache = toRaw(historyCacheById.value)
  // Every merge replaces the marks object, so this tracks one dependency
  // instead of one per entry of the feed.
  const seenMarks = props.isCommunity
    ? store.getters.getSubscriptionSeenPosts
    : store.getters.getSubscriptionSeenVideos
  const seenById = toRaw(seenMarks.byId)
  const scope = store.getters.getActiveDataScope
  const idKey = props.isCommunity ? 'postId' : 'videoId'
  return filteredVideoList.value.some(entry => {
    return isSubscriptionEntryNew(entry, seenById, scope, idKey) &&
      (entry.videoId == null || !isHistoryEntryWatched(historyCache[entry.videoId]))
  })
})

const subscriptionCachePartial = computed(() => store.getters.getSubscriptionCachePartial)

function increaseLimit() {
  if (subscriptionCachePartial.value) {
    store.dispatch('ensureFullSubscriptionCacheLoaded').catch(console.error)
  }
  dataLimit.value += props.initialDataLimit
  sessionStorage.setItem(subscriptionLimitStorageKey, dataLimit.value.toFixed(0))
}

useFeedRefreshShortcut(
  () => !displayIsLoading.value && (activeProfileHasSubscriptions.value || props.hasOtherRefreshSources),
  refresh
)

function refresh() {
  emit('refresh')
}

defineExpose({ hasNewContent })
</script>
