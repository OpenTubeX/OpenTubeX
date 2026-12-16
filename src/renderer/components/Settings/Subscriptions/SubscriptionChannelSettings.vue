<template>
  <div class="manageButton">
    <FtButton
      :label="t('Channel.Subscription settings')"
      :icon="['fas', 'sliders']"
      @click="showManager = true"
    />
    <FtSyncedSettingIndicator :setting-keys="[SUBSCRIPTION_CHANNEL_SETTINGS_SYNC_KEY]" />
  </div>
  <FtSettingsSubpage
    :open="showManager"
    :title="t('Channel.Subscription settings')"
    :icon="['fas', 'sliders']"
    @close="showManager = false"
  >
    <template #breadcrumb-action>
      <FtSyncedSettingIndicator :setting-keys="[SUBSCRIPTION_CHANNEL_SETTINGS_SYNC_KEY]" />
    </template>
    <div class="channelSettingsHeader">
      <FtInput
        input-type="search"
        :label="t('Settings.Channel Settings.Search Channels')"
        :icon="['fas', 'magnifying-glass']"
        :placeholder="t('Form Inputs.Search Text Hint')"
        :show-action-button="false"
        :value="searchQuery"
        @input="searchQuery = $event"
      />
      <div
        v-if="channels.length > 0"
        class="channelSelectionToolbar"
      >
        <div class="channelSelectionSummary">
          <p
            :id="`${id}-selection-summary`"
            aria-live="polite"
          >
            {{ selectedChannelCountText }}
          </p>
          <div class="channelSelectionActions">
            <FtButton
              :disabled="visibleChannels.length === 0 || allVisibleChannelsSelected"
              @click="selectAllVisibleChannels"
            >
              <span>{{ t('Profile.Select All') }}</span>
              <FtIcon
                class="channelSelectionActionIcon"
                :icon="['fas', 'check']"
                aria-hidden="true"
              />
            </FtButton>
            <FtButton
              :disabled="selectedChannelIds.size === 0"
              @click="clearChannelSelection"
            >
              <span>{{ t('Profile.Select None') }}</span>
              <FtIcon
                class="channelSelectionActionIcon"
                :icon="['fas', 'xmark']"
                aria-hidden="true"
              />
            </FtButton>
          </div>
        </div>
        <div
          v-if="selectedChannelIds.size > 0"
          class="bulkFeedTypeSettings"
          role="group"
          :aria-labelledby="`${id}-selection-summary`"
        >
          <FtSubscriptionPreferences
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
        </div>
      </div>
    </div>
    <div
      ref="channelSettingsScroller"
      v-overlay-scrollbars
      class="channelSettingsScroller"
    >
      <div ref="channelSettingsContent">
        <FtStatusMessage
          v-if="channels.length === 0"
          class="emptyState"
          compact
          tone="neutral"
          :icon="['fas', 'users']"
          :message="t('Home Page.Nothing here yet')"
        />
        <FtStatusMessage
          v-else-if="visibleChannels.length === 0"
          class="emptyState"
          compact
          tone="neutral"
          :icon="['fas', 'magnifying-glass']"
          :message="t('Settings.Channel Settings.No Matching Channels')"
        />
        <ul
          v-else
          class="channelSettingsList"
        >
          <li
            v-for="(channel, index) in displayedChannels"
            :key="channel.id"
            class="channelSettings"
            :class="{ selected: isChannelSelected(channel.id) }"
            role="group"
            :aria-labelledby="`${id}-channel-${index}`"
          >
            <div class="channelIdentity">
              <button
                type="button"
                class="channelSelectionOption"
                :class="{ selected: isChannelSelected(channel.id) }"
                role="checkbox"
                :aria-checked="isChannelSelected(channel.id)"
                :aria-labelledby="`${id}-channel-${index}`"
                @click="toggleChannelSelection(channel.id)"
              >
                <FtIcon
                  v-if="isChannelSelected(channel.id)"
                  :icon="['fas', 'check']"
                  aria-hidden="true"
                />
              </button>
              <FtRetryImage
                v-if="channel.thumbnail"
                :fallback-icon="['fas', 'circle-user']"
                class="channelThumbnail"
                :src="channel.thumbnail"
                alt=""
              />
              <span
                v-else
                class="channelThumbnail channelThumbnailPlaceholder"
              >
                <FtIcon :icon="['fas', 'circle-user']" />
              </span>
              <p
                :id="`${id}-channel-${index}`"
                class="channelName"
                dir="auto"
              >
                {{ channel.name || channel.id }}
              </p>
            </div>
            <FtSubscriptionPreferences
              :feed-type-states="channelFeedTypeStates(channel)"
              :notification-feed-type-states="uploadNotificationsAvailable ? channelFeedTypeStates(channel, 'notificationFeedTypes') : null"
              :daily-video-limit="channelSettings(channel).dailyVideoLimit"
              :show-members-only="restrictedPlaybackConfigured ? channelSettings(channel).showMembersOnly : null"
              :refresh-errors-hidden="!channelSettings(channel).showRefreshErrors"
              :track-removed-videos="removedVideoTrackingEnabled ? channelSettings(channel).trackRemovedVideos : null"
              @toggle-feed-type="(feedType, key) => updateFeedType(channel, feedType, !isFeedTypeEnabled(channel, feedType, key), key)"
              @update-daily-video-limit="value => updateChannelLimit(channel, value)"
              @update-show-members-only="value => updateShowMembersOnly(channel, value)"
              @update-track-removed-videos="value => persistChannelSettings(channel, { trackRemovedVideos: value })"
              @show-refresh-errors="persistChannelSettings(channel, { showRefreshErrors: true })"
            />
          </li>
        </ul>
        <FtAutoLoadNextPageWrapper
          v-if="hasMoreChannels"
          :key="channelPage"
          @load-next-page="channelPage++"
        >
          <FtFlexBox>
            <FtButton
              :label="t('Channels.Load More Channels')"
              :icon="['fas', 'arrow-down']"
              background-color="var(--primary-color)"
              text-color="var(--text-with-main-color)"
              @click="loadMoreChannels"
            />
          </FtFlexBox>
        </FtAutoLoadNextPageWrapper>
      </div>
    </div>
  </FtSettingsSubpage>
</template>

<script setup>
import FtRetryImage from '../../FtRetryImage.vue'
import { FtIcon } from '@opentubex/icons'
import { computed, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSyncedSettingIndicator from '../../FtSyncedSettingIndicator/FtSyncedSettingIndicator.vue'
import { SUBSCRIPTION_CHANNEL_SETTINGS_SYNC_KEY } from '../../../helpers/subscription-settings-sync'
import FtButton from '../../FtButton/FtButton.vue'
import FtAutoLoadNextPageWrapper from '../../FtAutoLoadNextPageWrapper.vue'
import { useListPagination } from '../../../composables/useListPagination'
import { useScrollClamp } from '../../../composables/useScrollClamp'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtSettingsSubpage from '../../FtSettingsSubpage/FtSettingsSubpage.vue'
import FtSubscriptionPreferences from '../../FtSubscriptionPreferences/FtSubscriptionPreferences.vue'
import FtStatusMessage from '../../FtStatusMessage/FtStatusMessage.vue'

import store from '../../../store/index'
import { CHANNEL_SEARCH_FIELDS, filterBySearch } from '../../../helpers/localSearch'
import { useSubscriptionChannelSettings } from '../../../composables/useSubscriptionChannelSettings'

const { locale, t } = useI18n()
const id = useId()
const showManager = ref(false)
const searchQuery = ref('')
// Mount editors in batches so large subscription lists open quickly.
const channelsPerPage = 24
const channelSettingsScroller = useTemplateRef('channelSettingsScroller')
const channelSettingsContent = useTemplateRef('channelSettingsContent')
useScrollClamp(channelSettingsScroller, channelSettingsContent)
const selectedChannelIds = shallowRef(new Set())

watch(showManager, (open) => {
  if (open) resetChannelPage()
})

const channels = computed(() => {
  const subscriptions = store.getters.getSubscriptionRootProfile?.subscriptions ?? []
  const collator = new Intl.Collator([locale.value, 'en'], { sensitivity: 'base' })

  return [...subscriptions].sort((a, b) => (
    collator.compare(a.name || a.id, b.name || b.id)
  ))
})

const visibleChannels = computed(() => filterBySearch(channels.value, searchQuery.value, CHANNEL_SEARCH_FIELDS, { locale: locale.value }))

const { page: channelPage, hasMore: hasMoreChannels, displayedItems: displayedChannels, reset: resetChannelPage, loadMore: loadMoreChannels } = useListPagination(visibleChannels, {
  pageSize: channelsPerPage,
  append: true,
  resetOn: searchQuery,
  scrollTarget: channelSettingsScroller,
  focusItem: index => channelSettingsContent.value?.querySelectorAll('.channelSelectionOption')[index]?.focus()
})

const selectedChannels = computed(() => channels.value.filter(channel => (
  selectedChannelIds.value.has(channel.id)
)))
const selectedChannelCountText = computed(() => t('Profile.{number} selected', {
  number: selectedChannelIds.value.size
}))
const allVisibleChannelsSelected = computed(() => (
  visibleChannels.value.length > 0 &&
  visibleChannels.value.every(channel => selectedChannelIds.value.has(channel.id))
))

const {
  uploadNotificationsAvailable,
  restrictedPlaybackConfigured,
  removedVideoTrackingEnabled,
  channelSettings,
  channelFeedTypeStates,
  isFeedTypeEnabled,
  persistChannelSettings,
  updateFeedType,
  updateChannelLimit,
  updateShowMembersOnly,
  selectedFeedTypeStates,
  selectedNotificationFeedTypeStates,
  selectedMembersOnlyState,
  selectedTrackRemovedVideosState,
  selectedDailyVideoLimit,
  updateSelectedFeedType,
  updateSelectedShowMembersOnly,
  updateSelectedTrackRemovedVideos,
  updateSelectedChannelLimit,
} = useSubscriptionChannelSettings(selectedChannels)

watch(channels, (channelList) => {
  const channelIds = new Set(channelList.map(channel => channel.id))
  const nextSelection = new Set(
    [...selectedChannelIds.value].filter(channelId => channelIds.has(channelId))
  )

  if (nextSelection.size !== selectedChannelIds.value.size) {
    selectedChannelIds.value = nextSelection
  }
})

/**
 * @param {string} channelId
 */
function isChannelSelected(channelId) {
  return selectedChannelIds.value.has(channelId)
}

/**
 * @param {string} channelId
 */
function toggleChannelSelection(channelId) {
  const nextSelection = new Set(selectedChannelIds.value)
  if (nextSelection.has(channelId)) {
    nextSelection.delete(channelId)
  } else {
    nextSelection.add(channelId)
  }
  selectedChannelIds.value = nextSelection
}

function selectAllVisibleChannels() {
  selectedChannelIds.value = new Set([
    ...selectedChannelIds.value,
    ...visibleChannels.value.map(channel => channel.id)
  ])
}

function clearChannelSelection() {
  selectedChannelIds.value = new Set()
}
</script>

<style scoped src="./SubscriptionChannelSettings.css" />
