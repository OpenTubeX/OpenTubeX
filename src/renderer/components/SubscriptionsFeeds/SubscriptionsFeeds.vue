<template>
  <div
    ref="panelRef"
    tabindex="-1"
  >
    <!-- Stays mounted so that screen readers announce the banner when it appears -->
    <div
      class="errorStatus"
      role="status"
    >
      <div
        v-if="isBannerShown"
        ref="bannerRef"
        class="errorBanner"
      >
        <FtIcon
          class="errorBannerIcon"
          :icon="['fas', 'triangle-exclamation']"
          aria-hidden="true"
        />
        <p class="errorBannerText">
          {{ t('Subscriptions.RSS Feeds.Refresh Errors', { count: errorFeedUrls.length }, errorFeedUrls.length) }}
        </p>
        <FtIconButton
          :title="t('Close')"
          :icon="['fas', 'xmark']"
          theme="base-no-default"
          :size="16"
          :padding="6"
          @click="dismissErrors"
        />
      </div>
    </div>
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
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtAutoGrid from '../FtAutoGrid/FtAutoGrid.vue'
import FtAutoLoadNextPageWrapper from '../FtAutoLoadNextPageWrapper.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtIcon from '../FtIcon/FtIcon.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtLazyListFeedItem from '../FtListFeedItem/FtLazyListFeedItem.vue'
import FtSkeletonGrid from '../FtSkeletonGrid/FtSkeletonGrid.vue'
import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'

import { useListType } from '../../composables/useListType'
import { useFeedFirstScreenItemCount } from '../FtListFeedItem/feedFirstScreen'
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
import { getExternalMediaHistoryId } from '../../helpers/externalMediaHistory'
import { filterFollowedFeedItems } from '../../helpers/subscriptionFilters'
import { isFeedItemBlurred } from '../../helpers/blockedItems'
import store from '../../store/index'
import { useTabContext } from '../../tabs/TabContext'

const { t } = useI18n()
useKeepAliveEffectScope()

const { feeds, feedUrls, feedAvatars, items: followedItems, cacheLoading } = useFollowedRssFeedItems()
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
const errorFeedUrls = computed(() => rssFeedErrors.value.filter(url => feedUrls.value.has(url)))
// The error banner already explains why failed feeds show no items
const shownFeedsFailed = computed(() => activeRssFeedFilter.value === 'all'
  ? errorFeedUrls.value.length === feeds.value.length
  : errorFeedUrls.value.includes(activeRssFeedFilter.value))
// The feeds that the cache lacks start loading once it loaded, so it doesn't show them empty before
const isLoading = computed(() => rssFeedsRefreshing.value || cacheLoading.value)

const panelRef = useTemplateRef('panelRef')
const bannerRef = useTemplateRef('bannerRef')

const isBannerShown = computed(() => !isLoading.value && errorFeedUrls.value.length > 0 && !rssFeedErrorsDismissed.value)

function dismissErrors() {
  rssFeedErrorsDismissed.value = true
}

// Runs before the banner unmounts, so a focused close button doesn't take the focus with it
watch(isBannerShown, shown => {
  if (!shown && bannerRef.value?.contains(document.activeElement)) {
    panelRef.value?.focus({ preventScroll: true })
  }
})

// Full width is a single-column grid, so its items render as grid cards.
const listType = useListType()
const layout = computed(() => listType.value === 'list' ? 'list' : 'grid')
const getFirstScreenItemCount = useFeedFirstScreenItemCount(() => layout.value)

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

useFeedRefreshShortcut(() => feeds.value.length > 0 && !isLoading.value, refresh)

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

<style scoped src="./SubscriptionsFeeds.css" />
