<template>
  <div tabindex="-1">
    <RefreshErrors
      :rows="errorRows"
      :summary="t('Subscriptions.Platforms.Refresh Errors', { count: errorRows.length }, errorRows.length)"
      :refreshing="isLoading"
      hideable
      @retry="retryPlatformChannels"
      @hide="row => setPlatformErrorsShown(row.channel, false)"
      @dismiss="platformFeedErrorsDismissed = true"
    >
      <template #unavailable="{ row }">
        <FtButton
          :label="t('Subscriptions.Platforms.Unfollow')"
          :icon="['fas', 'user-minus']"
          theme="primary"
          variant="tonal"
          @click="unfollow(row.channel)"
        />
      </template>
    </RefreshErrors>
    <FtStatusMessage
      v-if="channels.length > 0 && shownFollowedChannels.length === 0"
      tone="neutral"
      v-bind="getEmptyGroupState(t)"
    />
    <FtSkeletonGrid v-else-if="isLoading && !hasItems" />
    <!-- Generic, as the tabbed view shows it for each kind of item -->
    <FtStatusMessage
      v-else-if="!isLoading && !hasItems && errorRows.length === 0"
      tone="neutral"
      :icon="['fas', 'box-archive']"
      :message="t('Platforms.Empty Tab')"
    />
    <section
      v-for="section in sections"
      :key="section.id"
      class="mediaSection"
      :data-platform-section="section.id"
    >
      <h3 v-if="activeCategory === null">
        {{ section.title }}
      </h3>
      <FtAutoGrid
        :grid="layout === 'grid'"
        :item-count="section.items.length"
        :item-keys="section.keys"
      >
        <FtLazyListFeedItem
          v-for="(item, index) in section.items"
          :key="section.keys[index]"
          :item-key="section.keys[index]"
          :first-screen="index < getFirstScreenItemCount()"
          :data="item"
          :layout="layout"
          :avatar="avatars.get(getPlatformChannelKey({ platform: item.platform, id: item.channelId }))"
          :seen-actions="section.id !== 'clips'"
          :set-seen="setPlatformItemsSeen"
          :blocked="isFeedItemBlurred(item)"
          can-hide-video
        />
      </FtAutoGrid>
    </section>
  </div>
</template>

<script setup>
import { computed, onActivated, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtAutoGrid from '../FtAutoGrid/FtAutoGrid.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtLazyListFeedItem from '../FtListFeedItem/FtLazyListFeedItem.vue'
import FtSkeletonGrid from '../FtSkeletonGrid/FtSkeletonGrid.vue'
import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'
import RefreshErrors from '../RefreshErrors/RefreshErrors.vue'

import { useFeedItemLayout } from '../FtListFeedItem/feedFirstScreen'
import { useFeedRefreshShortcut } from '../../composables/useFeedRefreshShortcut'
import { useEarlyHistoryEntries } from '../../composables/useEarlyHistoryEntries'
import { useKeepAliveEffectScope } from '../../composables/useKeepAliveEffectScope'
import { useFeedRefreshStatus } from '../../composables/useSubscriptionFeedStatus'
import { refreshFeedTogether } from '../../helpers/feedsRefreshedTogether'
import {
  activePlatformFeedFilter,
  followedChannelsIdentity,
  getFollowedChannels,
  getPlatformFeedAutoRefreshInterval,
  platformFeed,
  platformFeedErrorsDismissed,
  platformFeedNextAutoRefresh,
  platformFeedLastRefresh,
  platformFeedLoading,
  refreshPlatformFeed,
  refreshPlatformFeedIfNeeded,
  setPlatformItemsSeen,
  shownFollowedChannels,
  unfollowPlatformChannel
} from '../../helpers/platformFeed'
import { confirmUnsubscription } from '../../helpers/contextMenuPrompts'
import { getPlatformErrorRows, retryPlatformChannels, setPlatformErrorsShown } from '../../helpers/followedFeedErrorRows'
import { getEmptyGroupState } from '../../helpers/emptyGroup'
import { getExternalMediaHistoryId } from '../../helpers/externalMediaHistory'
import { filterFollowedFeedItems } from '../../helpers/subscriptionFilters'
import { isFeedItemBlurred } from '../../helpers/blockedItems'
import store from '../../store/index'
import { getPlatformChannelKey } from '../../../platforms/routes'

const props = defineProps({
  /**
   * The kind of items that the tabbed view shows, or null for all of them
   * @type {import('vue').PropType<'videos' | 'live' | 'clips' | null>}
   */
  activeCategory: {
    type: String,
    default: null
  }
})

const { t } = useI18n()
useKeepAliveEffectScope()

const channels = computed(() => getFollowedChannels())
const avatars = computed(() => new Map(channels.value.map(channel => [getPlatformChannelKey(channel), channel.avatar ?? null])))
/** @param {import('../../../platforms/types').PlatformItem} item */
const itemChannelKey = item => getPlatformChannelKey({ platform: item.platform, id: item.channelId })
const allSections = computed(() => {
  // Unfollowed channels disappear right away
  const keys = new Set(shownFollowedChannels.value.map(getPlatformChannelKey))
  const { live, videos, clips } = platformFeed.value
  return [
    { id: 'live', title: t('Global.Live'), items: live },
    { id: 'videos', title: t('Global.Videos'), items: videos },
    { id: 'clips', title: t('Subscriptions.Platforms.Clips'), items: clips }
  ].flatMap((section) => {
    const items = filterFollowedFeedItems(section.items.filter(item => (
      keys.has(getPlatformChannelKey({ platform: item.platform, id: item.channelId })) &&
      (activePlatformFeedFilter.value === 'all' || item.platform === activePlatformFeedFilter.value)
    )), store.getters, itemChannelKey)
    return items.length === 0 ? [] : [{ ...section, items, keys: items.map(item => `${section.id}:${item.platform}:${item.id}`) }]
  })
})
/** What the panel shows: every section, or that of the current tab */
const sections = computed(() => props.activeCategory === null
  ? allSections.value
  : allSections.value.filter(section => section.id === props.activeCategory))
const hasItems = computed(() => sections.value.length > 0)
useEarlyHistoryEntries(() => sections.value.flatMap(section => section.items.map(item => getExternalMediaHistoryId(item.url))))
// Clips come from viewers, so only live streams and uploads are new content
const hasNewContentByCategory = computed(() => Object.fromEntries(allSections.value.map(section => [
  section.id,
  section.id !== 'clips' && section.items.some(item => item.isNew === true)
])))
/** The new items that the panel shows, which Mark all as seen marks */
const shownNewItems = computed(() => sections.value.flatMap(section => section.id === 'clips' ? [] : section.items.filter(item => item.isNew === true)))
const hasNewContent = computed(() => shownNewItems.value.length > 0)
const isLoading = platformFeedLoading

const errorRows = computed(() => platformFeedErrorsDismissed.value ? [] : getPlatformErrorRows(shownFollowedChannels.value))

/** @param {import('../../helpers/platformFeed').FollowedChannel} channel */
async function unfollow(channel) {
  if (await confirmUnsubscription(t('Channels.Unsubscribe Prompt', { channelName: channel.name }))) await unfollowPlatformChannel(channel)
}

const { layout, getFirstScreenItemCount } = useFeedItemLayout()

const { lastRefreshTimestamp, nextAutoRefreshTimestamp } = useFeedRefreshStatus({
  lastRefresh: platformFeedLastRefresh,
  nextAutoRefresh: platformFeedNextAutoRefresh,
  getAutoRefreshInterval: getPlatformFeedAutoRefreshInterval
})

function refresh() {
  return refreshFeedTogether('platforms', refreshPlatformFeed)
}

// Also for channels followed on another device
watch(followedChannelsIdentity, refreshPlatformFeedIfNeeded, { immediate: true })
onActivated(refreshPlatformFeedIfNeeded)

useFeedRefreshShortcut(() => shownFollowedChannels.value.length > 0 && !isLoading.value, refresh)

defineExpose({
  refresh,
  isLoading,
  lastRefreshTimestamp,
  nextAutoRefreshTimestamp,
  refreshTitle: computed(() => t('Subscriptions.Platforms.Tab')),
  hasNewContent,
  hasNewContentByCategory,
  shownNewItems
})
</script>

<style scoped src="./SubscriptionsPlatforms.css" />
