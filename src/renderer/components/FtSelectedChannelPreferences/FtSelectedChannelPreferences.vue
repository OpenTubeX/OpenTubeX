<template>
  <div>
    <p
      v-if="showsHeadings"
      :id="`${id}-youtube`"
      class="platformHeading"
    >
      <span><FtIcon :icon="['fab', 'youtube']" /> YouTube</span>
    </p>
    <FtSubscriptionPreferences
      v-if="subscriptions.length > 0"
      :role="showsHeadings ? 'group' : null"
      :aria-labelledby="showsHeadings ? `${id}-youtube` : null"
      :feed-type-states="selectedFeedTypeStates"
      :notification-feed-type-states="uploadNotificationsAvailable ? selectedNotificationFeedTypeStates : null"
      :daily-video-limit="selectedDailyVideoLimit"
      :show-members-only="restrictedPlaybackConfigured ? selectedMembersOnlyState : null"
      :track-removed-videos="removedVideoTrackingEnabled ? selectedTrackRemovedVideosState : null"
      @toggle-feed-type="updateSelectedFeedType"
      @update-daily-video-limit="updateSelectedChannelLimit"
      @update-show-members-only="updateSelectedShowMembersOnly"
      @update-track-removed-videos="updateSelectedTrackRemovedVideos"
    />
    <p
      v-if="showsHeadings"
      :id="`${id}-platforms`"
      class="platformHeading"
    >
      <span
        v-for="platform in platforms"
        :key="platform.id"
      ><FtIcon :icon="PLATFORM_ICONS[platform.id]" /> {{ platform.name }}</span>
    </p>
    <PlatformFollowPreferences
      v-if="followedChannels.length > 0"
      :role="showsHeadings ? 'group' : null"
      :aria-labelledby="showsHeadings ? `${id}-platforms` : null"
      :channels="followedChannels"
    />
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, useId } from 'vue'

import FtSubscriptionPreferences from '../FtSubscriptionPreferences/FtSubscriptionPreferences.vue'
import PlatformFollowPreferences from '../PlatformFollowPreferences/PlatformFollowPreferences.vue'

import store from '../../store/index'
import { useSubscriptionChannelSettings } from '../../composables/useSubscriptionChannelSettings'
import { getFollowedChannels } from '../../helpers/platformFeed'
import { getPlatformChannelKey, PLATFORM_ICONS, PLATFORM_METADATA } from '../../../platforms/routes'

const props = defineProps({
  /** The keys that the channels have in subscription groups */
  channelIds: {
    /** @type {import('vue').PropType<Set<string>>} */
    type: Set,
    required: true
  }
})

const id = useId()

// The settings are saved with the subscriptions of All Channels or a separate profile
const subscriptions = computed(() => store.getters.getSubscriptionRootProfile.subscriptions.filter(channel => props.channelIds.has(channel.id)))
const followedChannels = computed(() => getFollowedChannels().filter(channel => props.channelIds.has(getPlatformChannelKey(channel))))

/** Channels on YouTube have other settings, so the headings tell which ones each part changes */
const showsHeadings = computed(() => subscriptions.value.length > 0 && followedChannels.value.length > 0)
const platforms = computed(() => {
  const ids = new Set(followedChannels.value.map(channel => channel.platform))
  return PLATFORM_METADATA.filter(platform => ids.has(platform.id))
})

const {
  uploadNotificationsAvailable,
  restrictedPlaybackConfigured,
  removedVideoTrackingEnabled,
  selectedFeedTypeStates,
  selectedNotificationFeedTypeStates,
  selectedMembersOnlyState,
  selectedTrackRemovedVideosState,
  selectedDailyVideoLimit,
  updateSelectedFeedType,
  updateSelectedShowMembersOnly,
  updateSelectedTrackRemovedVideos,
  updateSelectedChannelLimit,
} = useSubscriptionChannelSettings(subscriptions)
</script>

<style scoped>
.platformHeading {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 0;
  padding-block: 4px;
  padding-inline: 6px;
  font-weight: 600;
}

.platformHeading:not(:first-child) {
  margin-block-start: 4px;
  border-block-start: 1px solid var(--divider-color);
  padding-block-start: 12px;
}
</style>
