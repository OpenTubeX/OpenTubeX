<template>
  <div
    v-if="showsOnlyOtherItems"
    v-bind="$attrs"
    ref="otherFeed"
    class="newFeed"
  >
    <FtSkeletonGrid v-if="!clearingVisibleContent && isLoading && shownOtherSections.length === 0" />
    <FtStatusMessage
      v-else-if="clearingVisibleContent || shownOtherSections.length === 0"
      tone="neutral"
      :icon="['fas', 'check']"
      :message="t('Subscriptions.No New Content')"
    />
    <!-- Another category replaces the sections instead of fading them out above its own -->
    <TransitionGroup
      v-if="!clearingVisibleContent"
      :key="activeCategory ?? 'combined'"
      name="new-feed-section"
      :duration="getSectionDurations()"
    >
      <section
        v-for="section in shownOtherSections"
        :key="section.id"
        :class="{ mediaSection: shownOtherSections.length > 1 }"
        :data-new-feed-section="section.id"
      >
        <!-- Headings only tell sources apart -->
        <h3 v-if="shownOtherSections.length > 1">
          {{ section.title }}
        </h3>
        <FtAutoGrid
          :grid="feedItemLayout === 'grid'"
          :item-count="section.items.length"
          :item-keys="section.keys"
        >
          <FtLazyListFeedItem
            v-for="(item, index) in section.items"
            :key="section.keys[index]"
            :item-key="section.keys[index]"
            :first-screen="index < getFirstScreenItemCount()"
            :data="item"
            :layout="feedItemLayout"
            :avatar="section.avatar(item)"
            :seen-marks="section.seenMarks"
            :blocked="isFeedItemBlurred(item)"
            in-new-feed
          />
        </FtAutoGrid>
      </section>
    </TransitionGroup>
  </div>
  <SubscriptionsTabUi
    v-else
    ref="feed"
    v-bind="$attrs"
    class="newFeed"
    :hide-entries="clearingVisibleContent"
    :is-loading="isLoading"
    :video-list="displayedEntries"
    :data-overrides="newFeedDataOverrides"
    :subscription-feed-type="activeCategory ?? 'videos'"
    :error-feeds="errorFeeds"
    :attempted-fetch="attemptedFetch"
    :only-show-new="true"
    :has-additional-content="showCombinedView && (hasAdditionalContent || newRssItems.length > 0 || newPlatformItems.length > 0)"
    :has-other-refresh-sources="rssFeeds.length > 0 || platformChannels.length > 0"
    :is-community="activeCategory === 'posts'"
    :youtube-style-shorts="activeCategory === 'shorts' && useCustomShortsPlayer"
    :track-global-refresh="false"
    :show-loading-placeholder="false"
    stable-item-keys
    @refresh="refreshNewContent"
  >
    <template #before-list="{ hasVisibleContent }">
      <!-- Fades with the last video instead of pulling it up -->
      <Transition
        name="new-feed-section"
        :duration="getSectionDurations()"
      >
        <h3 v-if="showCombinedView && hasVisibleContent">
          {{ $t('Global.Videos') }}
        </h3>
      </Transition>
    </template>
    <Transition
      name="new-feed-section"
      :duration="getSectionDurations()"
    >
      <section
        v-if="showCombinedView && newShorts.length > 0"
        class="mediaSection"
      >
        <h3>{{ $t('Global.Shorts') }}</h3>
        <FtElementList
          :data="newShorts"
          :data-overrides="newFeedDataOverrides"
          subscription-feed-type="shorts"
          :render-all-items-lazily="isElectron || newVideos.length > 0"
          stable-item-keys
          :youtube-style-shorts="useCustomShortsPlayer"
          :use-channels-hidden-preference="false"
          use-videos-hidden-preference
        />
      </section>
    </Transition>
    <Transition
      name="new-feed-section"
      :duration="getSectionDurations()"
    >
      <section
        v-if="showCombinedView && newLive.length > 0"
        class="mediaSection"
      >
        <h3>{{ $t('Global.Live') }}</h3>
        <FtElementList
          :data="newLive"
          :data-overrides="newFeedDataOverrides"
          subscription-feed-type="live"
          :render-all-items-lazily="isElectron || newVideos.length > 0 || newShorts.length > 0"
          stable-item-keys
          :use-channels-hidden-preference="false"
          use-videos-hidden-preference
        />
      </section>
    </Transition>
    <Transition
      name="new-feed-section"
      :duration="getSectionDurations()"
    >
      <section
        v-if="showCombinedView && newPosts.length > 0"
        class="postsSection"
      >
        <h3>{{ $t('Global.Posts') }}</h3>
        <FtElementList
          :data="newPosts"
          :data-overrides="newFeedDataOverrides"
          subscription-feed-type="posts"
          :render-all-items-lazily="isElectron || newVideos.length > 0 || newShorts.length > 0 || newLive.length > 0"
          display="list"
          stable-item-keys
          :use-channels-hidden-preference="false"
        />
      </section>
    </Transition>
    <template
      v-for="section in otherSections"
      :key="section.id"
    >
      <Transition
        name="new-feed-section"
        :duration="getSectionDurations()"
      >
        <section
          v-if="showCombinedView && section.items.length > 0"
          class="mediaSection"
          :data-new-feed-section="section.id"
        >
          <h3>{{ section.title }}</h3>
          <FtAutoGrid
            :grid="feedItemLayout === 'grid'"
            :item-count="section.items.length"
            :item-keys="section.keys"
          >
            <FtLazyListFeedItem
              v-for="(item, index) in section.items"
              :key="section.keys[index]"
              :item-key="section.keys[index]"
              :first-screen="index < getFirstScreenItemCount()"
              :data="item"
              :layout="feedItemLayout"
              :avatar="section.avatar(item)"
              :seen-marks="section.seenMarks"
              :blocked="isFeedItemBlurred(item)"
              in-new-feed
            />
          </FtAutoGrid>
        </section>
      </Transition>
    </template>
  </SubscriptionsTabUi>
  <FtPrompt
    v-if="showRefreshWarning"
    theme="readable-width"
    :label="$t('Subscriptions.New Feed Refresh Warning Title')"
    :extra-labels="[
      $t('Subscriptions.New Feed Refresh Warning', { count: activeSubscriptionIds.size }, activeSubscriptionIds.size),
      $t('Confirmations.Settings Hint')
    ]"
    :option-names="[$t('Yes'), $t('No'), $t('Confirmations.Never Ask Again')]"
    :option-values="['refresh', 'cancel', 'neverAskAgain']"
    :option-icons="[['fas', 'arrows-rotate'], ['fas', 'xmark'], ['fas', 'eye-slash']]"
    autosize
    @click="handleRefreshWarning"
  />
</template>

<script setup>
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, ref, shallowRef, toRaw, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtAutoGrid from './FtAutoGrid/FtAutoGrid.vue'
import FtElementList from './FtElementList/FtElementList.vue'
import FtLazyListFeedItem from './FtListFeedItem/FtLazyListFeedItem.vue'
import FtPrompt from './FtPrompt/FtPrompt.vue'
import FtSkeletonGrid from './FtSkeletonGrid/FtSkeletonGrid.vue'
import FtStatusMessage from './FtStatusMessage/FtStatusMessage.vue'
import SubscriptionsTabUi from './SubscriptionsTabUi/SubscriptionsTabUi.vue'

import store from '../store/index'
import { filterFollowedFeedItems } from '../helpers/subscriptionFilters'
import { isFeedItemBlurred } from '../helpers/blockedItems'
import { useListType } from '../composables/useListType'
import { useFeedFirstScreenItemCount } from './FtListFeedItem/feedFirstScreen'

import { useFeedRefreshShortcut } from '../composables/useFeedRefreshShortcut'
import { useFollowedRssFeedItems } from '../composables/useFollowedRssFeedItems'
import { useEarlyHistoryEntries } from '../composables/useEarlyHistoryEntries'
import { useKeepAliveEffectScope } from '../composables/useKeepAliveEffectScope'
import { useSubscriptionChannelUpdates } from '../composables/useSubscriptionChannelUpdates'
import { useRefreshAllSubscriptionFeeds } from '../composables/useRefreshAllSubscriptionFeeds'
import { getNewSubscriptionFeedSources, getNewSubscriptionFeedSourcesKey, isNewSubscriptionFeedContentType } from '../helpers/newSubscriptionFeed'
import { getNewSubscriptionFeedOptions, useSubscriptionsNewFeedContent } from '../helpers/sharedNewSubscriptionFeed'
import { afterPageGestures } from '../helpers/pageGestures'
import { MAX_INCREMENTAL_SUBSCRIPTION_FEED_ENTRIES } from '../helpers/subscription-channels'
import { applyAnimationSpeed, getAnimationSpeedMultiplier } from '../helpers/animationSpeed'
import { isReducedMotionEnabled } from '../helpers/reducedMotion'
import { getExternalMediaHistoryId, isExternalMediaWatched } from '../helpers/externalMediaHistory'
import { getRssFeedItemKey, refreshRssFeeds, rssFeedsRefreshing } from '../helpers/rssFeeds'
import { supportsYtDlp } from '../helpers/ytDlpCapabilities'
import {
  getFollowedChannels,
  platformFeed,
  platformFeedCacheReady,
  platformFeedRefreshing,
  platformSeenMarks,
  refreshPlatformFeed,
  refreshPlatformFeedIfNeeded
} from '../helpers/platformFeed'
import { sortNewestFirst } from '../../platforms/normalize'
import { getPlatformChannelKey, getPlatformItemKey } from '../../platforms/routes'

defineOptions({ inheritAttrs: false })

const props = defineProps({
  activeCategory: {
    type: String,
    default: null,
    validator: value => value === null || ['videos', 'shorts', 'live', 'posts', 'feeds', 'platforms'].includes(value)
  }
})

const { t } = useI18n()
const isElectron = process.env.IS_ELECTRON
const feed = useTemplateRef('feed')
const otherFeed = useTemplateRef('otherFeed')
const clearingVisibleContent = ref(false)
let removalAnimation = null

function cancelRemovalAnimation() {
  removalAnimation?.cancel()
  removalAnimation = null
  clearingVisibleContent.value = false
}

watch(() => props.activeCategory, cancelRemovalAnimation)
onDeactivated(cancelRemovalAnimation)
onBeforeUnmount(cancelRemovalAnimation)

/** @param {() => Promise<unknown>} markSeen */
async function markAllAsSeen(markSeen) {
  try {
    const element = showsOnlyOtherItems.value ? otherFeed.value : feed.value?.$el
    if (element && !isReducedMotionEnabled()) {
      const animation = applyAnimationSpeed(element.animate([
        { opacity: 1, transform: 'translateY(0)' },
        { opacity: 0, transform: 'translateY(-10px)' }
      ], { duration: 200, easing: 'ease-in', fill: 'forwards' }))
      removalAnimation = animation
      await animation.finished.catch(() => {})
      // Switching categories or leaving the page cancels the presentation,
      // but the requested seen marks still need to be saved.
      if (removalAnimation === animation) {
        clearingVisibleContent.value = true
        // The feed stays mounted to show the empty message, which would
        // otherwise enter hidden and appear only after saving.
        animation.cancel()
      }
    } else {
      clearingVisibleContent.value = true
    }
    // Dispose the whole list before updating its entries. Hundreds of
    // individual Vue leave hooks otherwise each force their own reflow.
    await nextTick()
    await markSeen()
  } finally {
    cancelRemovalAnimation()
  }
}

/** Vue would otherwise end a section's fade after its CSS duration, before a slowed fade finishes */
function getSectionDurations() {
  return { enter: 0, leave: isReducedMotionEnabled() ? 0 : 200 / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed) }
}

const newFeedDataOverrides = {
  hideNewSubscriptionFeedIndicator: true,
  isInNewSubscriptionFeed: true,
}
useKeepAliveEffectScope()
const {
  activeSubscriptionIds,
  attemptedFetch,
  enabledFeeds,
  handleRefreshWarning,
  isRefreshing,
  refresh,
  showRefreshWarning
} = useRefreshAllSubscriptionFeeds()
/** The refresh covers every enabled feed, but the New feed shows only the types the user includes */
const newFeedSources = computed(() => getNewSubscriptionFeedSources(store.getters))
const errorFeeds = computed(() => newFeedSources.value.map(feed => feed.category))
const includesRssFeeds = computed(() => isNewSubscriptionFeedContentType(store.getters, 'feeds'))
const includesPlatforms = computed(() => isNewSubscriptionFeedContentType(store.getters, 'platforms'))

const sortBy = computed(() => {
  return store.getters.getNewSubscriptionFeedSortBy === 'oldest' ? 'oldest' : 'newest'
})
const cachedContentDuringRefresh = shallowRef(null)
let isLargeCachedFeed = false
// Shared with later mounts, so returning to the page reuses the built feed.
const currentContent = useSubscriptionsNewFeedContent()
const getCurrentContentByCategory = () => currentContent.value
const newContentByCategory = computed(() => cachedContentDuringRefresh.value ?? getCurrentContentByCategory())

const isSubscriptionRefreshOrImportActive = computed(() => (
  store.getters.getSubscriptionFeedRefreshInProgress ||
  store.getters.getSubscriptionFeedImportTab !== null
))

watch([
  isSubscriptionRefreshOrImportActive,
  () => store.getters.getSubscriptionFeedRefreshTab,
  () => store.getters.getSubscriptionFeedImportTab
], ([refreshing]) => {
  if (!refreshing) {
    isLargeCachedFeed = false
    // Showing the whole refreshed feed blocks the page for a moment
    afterPageGestures(() => {
      if (!isSubscriptionRefreshOrImportActive.value) cachedContentDuringRefresh.value = null
    })
    return
  }

  let cachedEntryCount = 0
  for (const { cache, entriesKey } of enabledFeeds.value) {
    for (const channel of Object.values(cache)) {
      cachedEntryCount += channel?.[entriesKey]?.length ?? 0
      if (cachedEntryCount > MAX_INCREMENTAL_SUBSCRIPTION_FEED_ENTRIES) break
    }
    if (cachedEntryCount > MAX_INCREMENTAL_SUBSCRIPTION_FEED_ENTRIES) break
  }
  isLargeCachedFeed = cachedEntryCount > MAX_INCREMENTAL_SUBSCRIPTION_FEED_ENTRIES
  // Snapshot every refresh and closed-app import so incoming responses cannot each rebuild the DOM.
  // Small feeds publish coalesced updates; large feeds publish in batches.
  cachedContentDuringRefresh.value = getCurrentContentByCategory()
}, { immediate: true, flush: 'sync' })

for (const feedType of ['videos', 'shorts', 'live', 'posts']) {
  useSubscriptionChannelUpdates(feedType, () => {
    if (cachedContentDuringRefresh.value === null) return
    cachedContentDuringRefresh.value = getCurrentContentByCategory()
  }, () => isLargeCachedFeed)
}

// Cache updates are batched during large refreshes, but local filtering and
// sort choices should affect the list immediately.
watch([
  () => getNewSubscriptionFeedOptions(store.getters.getActiveFeedSubscriptions),
  () => store.getters.getSubscriptionSeenVideos,
  () => store.getters.getSubscriptionSeenPosts,
  () => getNewSubscriptionFeedSourcesKey(store.getters)
], () => {
  if (cachedContentDuringRefresh.value !== null) {
    cachedContentDuringRefresh.value = getCurrentContentByCategory()
  }
})

// Watched-state changes must reach the refresh snapshot. The revision skips
// playback progress updates and avoids rescanning history on every publish.
watch(() => store.state.history.historyEntriesRevision, () => {
  if (cachedContentDuringRefresh.value !== null) {
    cachedContentDuringRefresh.value = getCurrentContentByCategory()
  }
})

const newVideos = computed(() => newContentByCategory.value.videos)
const newShorts = computed(() => newContentByCategory.value.shorts)
const newLive = computed(() => newContentByCategory.value.live)
const newPosts = computed(() => newContentByCategory.value.posts)
const useCustomShortsPlayer = computed(() => store.getters.getUseCustomShortsPlayer)
const showCombinedView = computed(() => props.activeCategory === null)
const displayedEntries = computed(() => {
  switch (props.activeCategory) {
    case 'shorts':
      return newShorts.value
    case 'live':
      return newLive.value
    case 'posts':
      return newPosts.value
    default:
      return newVideos.value
  }
})

// Items from other platforms open through yt-dlp
const enableRssFeeds = computed(() => supportsYtDlp && store.getters.getEnableRssFeeds)
const { feeds: rssFeeds, feedAvatars: rssFeedAvatars, items: rssItems, cacheLoading: rssCacheLoading } = useFollowedRssFeedItems(() => enableRssFeeds.value)
const newRssItems = computed(() => {
  if (!includesRssFeeds.value) return []
  store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  const historyCache = toRaw(store.getters.getHistoryCacheById)
  const items = filterFollowedFeedItems(
    rssItems.value.filter(item => item.isNew === true && !isExternalMediaWatched(item.url, historyCache)),
    store.getters,
    item => item.feedUrl
  )
  return sortBy.value === 'oldest' ? items.toReversed() : items
})
const newRssItemKeys = computed(() => newRssItems.value.map(getRssFeedItemKey))

const platformChannels = computed(() => getFollowedChannels())
const platformAvatars = computed(() => new Map(platformChannels.value.map(channel => [getPlatformChannelKey(channel), channel.avatar ?? null])))
// Clips come from viewers, so only live streams and uploads are new content
const newPlatformItems = computed(() => {
  if (!includesPlatforms.value) return []
  store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  const historyCache = toRaw(store.getters.getHistoryCacheById)
  const keys = new Set(platformChannels.value.map(getPlatformChannelKey))
  const { live, videos } = platformFeed.value
  const items = filterFollowedFeedItems(sortNewestFirst([...live, ...videos].filter(item => (
    item.isNew === true && keys.has(getPlatformChannelKey({ platform: item.platform, id: item.channelId })) &&
    // Every broadcast of a channel shares its address, so live streams are never watched
    (item.isLive === true || !isExternalMediaWatched(item.url, historyCache))
  ))), store.getters, item => getPlatformChannelKey({ platform: item.platform, id: item.channelId }))
  return sortBy.value === 'oldest' ? items.toReversed() : items
})
// Watched items leave the list, also before startup has read the whole history
useEarlyHistoryEntries(() => [
  ...includesRssFeeds.value ? rssItems.value.filter(item => item.isNew === true) : [],
  ...includesPlatforms.value ? [...platformFeed.value.live, ...platformFeed.value.videos].filter(item => item.isNew === true && !item.isLive) : []
].map(item => getExternalMediaHistoryId(item.url)))
// The New feed lists the new items of followed channels without opening their tab first
watch(platformChannels, refreshPlatformFeedIfNeeded, { immediate: true })
onActivated(refreshPlatformFeedIfNeeded)

// Full width is a single-column grid, so its items render as grid cards.
const listType = useListType()
const feedItemLayout = computed(() => listType.value === 'list' ? 'list' : 'grid')
const getFirstScreenItemCount = useFeedFirstScreenItemCount(() => feedItemLayout.value)
/** Items from other platforms, after the subscription feeds */
const otherSections = computed(() => [
  {
    id: 'platforms',
    title: t('Subscriptions.Platforms.Tab'),
    items: newPlatformItems.value,
    keys: newPlatformItems.value.map(getPlatformItemKey),
    avatar: item => platformAvatars.value.get(getPlatformChannelKey({ platform: item.platform, id: item.channelId })),
    seenMarks: platformSeenMarks
  },
  {
    id: 'feeds',
    title: t('Subscriptions.RSS Feeds.Tab'),
    items: newRssItems.value,
    keys: newRssItemKeys.value,
    avatar: item => rssFeedAvatars.value.get(item.feedUrl),
    seenMarks: null
  }
])
// The tab of another platform, or the combined feed while it includes no subscription feed
const showsOnlyOtherItems = computed(() => {
  return props.activeCategory === 'feeds' || props.activeCategory === 'platforms' ||
    (showCombinedView.value && newFeedSources.value.length === 0 &&
      ((enableRssFeeds.value && includesRssFeeds.value) || (platformChannels.value.length > 0 && includesPlatforms.value)))
})
const shownOtherSections = computed(() => otherSections.value.filter(section => (
  section.items.length > 0 && (showCombinedView.value || section.id === props.activeCategory)
)))

const hasAdditionalContent = computed(() => {
  return newShorts.value.length > 0 || newLive.value.length > 0 || newPosts.value.length > 0
})

// The feeds that their caches lack start loading once they loaded, so they don't show them empty before
const rssFeedsLoading = computed(() => rssFeedsRefreshing.value || rssCacheLoading.value)
const platformFeedLoading = computed(() => (
  platformFeedRefreshing.value || (platformChannels.value.length > 0 && !platformFeedCacheReady.value)
))

const isLoading = computed(() => {
  if (props.activeCategory === 'platforms') {
    return platformFeedLoading.value
  }

  if (showsOnlyOtherItems.value) {
    return rssFeedsLoading.value || (showCombinedView.value && platformFeedLoading.value)
  }

  if (!store.getters.getSubscriptionCacheReady) {
    return true
  }

  // A category tab only waits for its own feed, not for every feed that the
  // refresh still has to fetch before or after it
  if (!showCombinedView.value) {
    return store.getters.getSubscriptionFeedRefreshInProgress &&
      store.getters.getSubscriptionFeedRefreshTab === props.activeCategory
  }

  return isRefreshing.value || rssFeedsLoading.value || platformFeedLoading.value
})

const hasNewContent = computed(() => {
  if (showsOnlyOtherItems.value) {
    return shownOtherSections.value.length > 0
  }

  if (!showCombinedView.value) {
    return displayedEntries.value.length > 0
  }

  return newVideos.value.length > 0 || hasAdditionalContent.value || newRssItems.value.length > 0 ||
    newPlatformItems.value.length > 0
})

const hasNewContentByCategory = computed(() => ({
  videos: newVideos.value.length > 0,
  shorts: newShorts.value.length > 0,
  live: newLive.value.length > 0,
  posts: newPosts.value.length > 0,
  feeds: newRssItems.value.length > 0,
  platforms: newPlatformItems.value.length > 0
}))

function refreshNewContent() {
  if (props.activeCategory === 'platforms') {
    if (platformChannels.value.length > 0) refreshPlatformFeed()
  } else if (props.activeCategory === 'feeds') {
    if (rssFeeds.value.length > 0) refreshRssFeeds(rssFeeds.value)
  } else {
    // Refreshes the RSS feeds and the channels on other platforms too
    refresh()
  }
}

// The subscription feeds handle the shortcut themselves
useFeedRefreshShortcut(
  () => showsOnlyOtherItems.value && (rssFeeds.value.length > 0 || platformChannels.value.length > 0) && !isLoading.value,
  refreshNewContent
)

defineExpose({
  markAllAsSeen,
  refresh: refreshNewContent,
  isLoading,
  lastRefreshTimestamp: '',
  nextAutoRefreshTimestamp: '',
  refreshTitle: computed(() => t('Subscriptions.New Content')),
  hasNewContent,
  hasNewContentByCategory
})
</script>

<style scoped>
.mediaSection,
.postsSection {
  margin-block-start: 8px;
}

.mediaSection h3,
.postsSection h3 {
  margin-block-start: 0;
  letter-spacing: -0.01em;
}

.newFeed :deep(.autoGrid) {
  position: relative;
}

.newFeed :deep(.feed-leave-active) {
  position: absolute;
  inset-block-start: var(--feed-leave-top);
  /* stylelint-disable-next-line liberty/use-logical-spec -- measured from getBoundingClientRect(), a physical offset */
  left: var(--feed-leave-left);
  z-index: 1;
  inline-size: var(--feed-leave-width);
  block-size: var(--feed-leave-height);
  pointer-events: none;
  transition: opacity 200ms ease;
}

/* The last entries leave like the whole feed does for Mark all as seen */
.newFeed :deep(.feed-leave-active[data-feed-leave-in-flow]) {
  position: static;
  transition: opacity 200ms ease-in, translate 200ms ease-in;
}

.newFeed :deep(.feed-leave-to[data-feed-leave-in-flow]) {
  translate: 0 -10px;
}

.newFeed :deep(.feed-leave-to) {
  opacity: 0;
}

/* The empty message waits for the last entries to fade out, which it would
   otherwise push down. */
.newFeed:has(.feed-leave-active, .new-feed-section-leave-active) > :deep(.statusMessage) {
  display: none;
}

.new-feed-section-leave-active {
  transition: opacity 200ms ease-in, translate 200ms ease-in;
}

.new-feed-section-leave-to {
  opacity: 0;
  translate: 0 -10px;
}
</style>
