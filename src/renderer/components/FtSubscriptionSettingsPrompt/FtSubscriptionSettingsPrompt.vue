<template>
  <FtPrompt
    :label="t('Channel.Subscription settings')"
    autosize
    @click="emit('close')"
  >
    <p class="description">
      {{ description }}
    </p>
    <FtSubscriptionPreferences
      class="preferences"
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
    <FtFlexBox>
      <FtButton
        :label="t('Close')"
        :icon="['fas', 'xmark']"
        @click="emit('close')"
      />
    </FtFlexBox>
  </FtPrompt>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtSubscriptionPreferences from '../FtSubscriptionPreferences/FtSubscriptionPreferences.vue'

import store from '../../store/index'
import { useSubscriptionChannelSettings } from '../../composables/useSubscriptionChannelSettings'

const props = defineProps({
  /** @type {import('vue').PropType<string[]>} */
  channelIds: {
    type: Array,
    required: true
  },
  /** How many channels the settings change */
  description: {
    type: String,
    required: true
  }
})

const emit = defineEmits(['close'])

const { t } = useI18n()

// The settings are saved with the subscriptions of All Channels or a separate profile
const channels = computed(() => {
  const channelIds = new Set(props.channelIds)
  return store.getters.getSubscriptionRootProfile.subscriptions.filter(channel => channelIds.has(channel.id))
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
} = useSubscriptionChannelSettings(channels)
</script>

<style scoped>
.description {
  margin-block: 0 16px;
  color: var(--secondary-text-color);
  text-align: center;
}

.preferences {
  margin-block-end: 16px;
  text-align: start;
}
</style>
