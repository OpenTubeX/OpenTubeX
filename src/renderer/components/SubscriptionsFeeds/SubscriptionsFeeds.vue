<template>
  <div tabindex="-1">
    <RefreshErrors
      :rows="rssFeedErrorsDismissed ? [] : errorRows"
      :summary="t('Subscriptions.RSS Feeds.Refresh Errors', { count: errorRows.length }, errorRows.length)"
      :refreshing="isLoading"
      :fallback-icon="['fas', 'rss']"
      @retry="retryRssFeeds"
      @dismiss="rssFeedErrorsDismissed = true"
    />
    <FtStatusMessage
      v-if="feeds.length === 0"
      tone="neutral"
      :icon="['fas', 'rss']"
      :message="t('Subscriptions.RSS Feeds.No Feeds')"
    >
      <FtButton
        :label="t('Settings.Subscription Settings.Manage RSS Feeds')"
        :icon="['fas', 'rss']"
        variant="filled"
        theme="primary"
        @click="openRssFeedManager"
      />
    </FtStatusMessage>
    <FtStatusMessage
      v-else-if="shownFeeds.length === 0"
      tone="neutral"
      v-bind="getEmptyGroupState(t)"
    />
    <FtSkeletonGrid v-else-if="isLoading && items.length === 0" />
    <FtStatusMessage
      v-else-if="!isLoading && items.length === 0 && (!shownFeedsFailed || rssFeedErrorsDismissed)"
      tone="neutral"
      :icon="['fas', 'rss']"
      :message="activeRssFeedFilter === 'all' ? t('Subscriptions.RSS Feeds.Empty Items') : t('Subscriptions.RSS Feeds.Empty Feed Items')"
    />
    <FtAutoGrid
      :grid="layout === 'grid'"
      :item-count="shownItems.length"
      :item-keys="itemKeys"
    >
      <FtLazyListFeedItem
        v-for="(item, index) in shownItems"
        :key="itemKeys[index]"
        :item-key="itemKeys[index]"
        :first-screen="index < getFirstScreenItemCount()"
        :data="item"
        :layout="layout"
        :avatar="feedAvatars.get(item.feedUrl)"
        :blocked="isFeedItemBlurred(item)"
        can-hide-video
      />
    </FtAutoGrid>
    <FtAutoLoadNextPageWrapper
      v-if="items.length > dataLimit"
      @load-next-page="loadMore"
    >
      <FtFlexBox>
        <FtButton
          :label="t('Subscriptions.RSS Feeds.Load More Items')"
          :icon="['fas', 'arrow-down']"
          background-color="var(--primary-color)"
          text-color="var(--text-with-main-color)"
          @click="loadMore"
        />
      </FtFlexBox>
    </FtAutoLoadNextPageWrapper>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtAutoGrid from '../FtAutoGrid/FtAutoGrid.vue'
import FtAutoLoadNextPageWrapper from '../FtAutoLoadNextPageWrapper.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtLazyListFeedItem from '../FtListFeedItem/FtLazyListFeedItem.vue'
import FtSkeletonGrid from '../FtSkeletonGrid/FtSkeletonGrid.vue'
import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'
import RefreshErrors from '../RefreshErrors/RefreshErrors.vue'

import { useFeedItemLayout } from '../FtListFeedItem/feedFirstScreen'
import { useFeedRefreshShortcut } from '../../composables/useFeedRefreshShortcut'
import { useFollowedRssFeedItems } from '../../composables/useFollowedRssFeedItems'
import { useEarlyHistoryEntries } from '../../composables/useEarlyHistoryEntries'
import { useKeepAliveEffectScope } from '../../composables/useKeepAliveEffectScope'
import { useFeedRefreshStatus } from '../../composables/useSubscriptionFeedStatus'
import { refreshFeedTogether } from '../../helpers/feedsRefreshedTogether'
import {
  activeRssFeedFilter,
  getRssFeedItemKey,
  getRssFeedsAutoRefreshInterval,
  openRssFeedManager,
  refreshRssFeeds,
  rssFeedErrors,
  rssFeedErrorsDismissed,
  rssFeedsLastRefresh,
  rssFeedsNextAutoRefresh,
  rssFeedsRefreshing
} from '../../helpers/rssFeeds'
import { getRssErrorRows, retryRssFeeds } from '../../helpers/followedFeedErrorRows'
import { getEmptyGroupState } from '../../helpers/emptyGroup'
import { getExternalMediaHistoryId } from '../../helpers/externalMediaHistory'
import { filterFollowedFeedItems } from '../../helpers/subscriptionFilters'
import { isFeedItemBlurred } from '../../helpers/blockedItems'
import store from '../../store/index'
import { useTabContext } from '../../tabs/TabContext'

const { t } = useI18n()
useKeepAliveEffectScope()

const { feeds, shownFeeds, feedAvatars, items: followedItems, cacheLoading } = useFollowedRssFeedItems()
// The items of the feed that the header's filter picks
const items = computed(() => filterFollowedFeedItems(activeRssFeedFilter.value === 'all'
  ? followedItems.value
  : followedItems.value.filter(item => item.feedUrl === activeRssFeedFilter.value), store.getters, item => item.feedUrl))

// Like the other subscription tabs, the items show a page at a time, and
// each tab keeps how many it shows while it is open
const PAGE_SIZE = 100
const { tabId } = useTabContext()
const dataLimitStorageKey = tabId ? `Subscriptions/${tabId}/rss/dataLimit` : 'subscriptionLimit/rss'
const storedDataLimit = Number.parseInt(sessionStorage.getItem(dataLimitStorageKey) ?? '', 10)
const dataLimit = ref(storedDataLimit > 0 ? storedDataLimit : PAGE_SIZE)
const shownItems = computed(() => items.value.length > dataLimit.value ? items.value.slice(0, dataLimit.value) : items.value)
const itemKeys = computed(() => shownItems.value.map(getRssFeedItemKey))
useEarlyHistoryEntries(() => shownItems.value.map(item => getExternalMediaHistoryId(item.url)))

function loadMore() {
  dataLimit.value += PAGE_SIZE
  sessionStorage.setItem(dataLimitStorageKey, String(dataLimit.value))
}
const errorRows = computed(() => getRssErrorRows(shownFeeds.value))
// The error banner already explains why failed feeds show no items
const shownFeedsFailed = computed(() => activeRssFeedFilter.value === 'all'
  ? errorRows.value.length === shownFeeds.value.length
  : rssFeedErrors.value.has(activeRssFeedFilter.value))
// The feeds that the cache lacks start loading once it loaded, so it doesn't show them empty before
const isLoading = computed(() => rssFeedsRefreshing.value || cacheLoading.value)

const { layout, getFirstScreenItemCount } = useFeedItemLayout()

const { lastRefreshTimestamp, nextAutoRefreshTimestamp } = useFeedRefreshStatus({
  lastRefresh: rssFeedsLastRefresh,
  nextAutoRefresh: rssFeedsNextAutoRefresh,
  getAutoRefreshInterval: getRssFeedsAutoRefreshInterval
})

/** The new items that the panel shows, which Mark all as seen marks */
const shownNewItems = computed(() => items.value.filter(item => item.isNew === true))
const hasNewContent = computed(() => shownNewItems.value.length > 0)

function refresh() {
  return refreshFeedTogether('feeds', () => refreshRssFeeds(feeds.value))
}

useFeedRefreshShortcut(() => shownFeeds.value.length > 0 && !isLoading.value, refresh)

defineExpose({
  refresh,
  isLoading,
  lastRefreshTimestamp,
  nextAutoRefreshTimestamp,
  refreshTitle: computed(() => t('Subscriptions.RSS Feeds.Tab')),
  hasNewContent,
  shownNewItems
})
</script>
