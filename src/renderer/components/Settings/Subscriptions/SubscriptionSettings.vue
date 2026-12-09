<template>
  <FtSettingsSection
    :title="$t('Settings.Subscription Settings.Subscription Settings')"
    :icon="['fas', 'subscriptions']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :description="$t('Tooltips.Subscription Settings.Fetch Feed on Startup')"
        :title="$t('Settings.Subscription Settings.Fetch Feed on Startup')"
        :icon="['fas', 'power-off']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Fetch Feed on Startup')"
          hide-label
          :default-value="fetchSubscriptionsAutomatically"
          setting-key="fetchSubscriptionsAutomatically"
          @change="updateFetchSubscriptionsAutomatically"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="(IS_CAPACITOR && !IS_IOS) || IS_ELECTRON"
        :description="$t('Tooltips.Subscription Settings.Refresh Subscriptions While App Is Closed')"
        :title="$t('Settings.Subscription Settings.Refresh Subscriptions While App Is Closed')"
        :icon="['fas', 'clock-rotate-left']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Refresh Subscriptions While App Is Closed')"
          hide-label
          :default-value="enableClosedAppSubscriptionRefresh"
          setting-key="enableClosedAppSubscriptionRefresh"
          @change="updateEnableClosedAppSubscriptionRefresh"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="((IS_CAPACITOR && !IS_IOS) || IS_ELECTRON) && store.getters.getNotificationMode !== 'off'"
        :tooltip="$t('Tooltips.Subscription Settings.Notify About New Uploads')"
        :title="$t('Settings.Subscription Settings.Notify About New Uploads')"
        :icon="['fas', 'bell']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Notify About New Uploads')"
          hide-label
          :default-value="enableUploadNotifications"
          setting-key="enableUploadNotifications"
          @change="updateEnableUploadNotifications"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :description="$t('Tooltips.Subscription Settings.Show New Content Feed')"
        :title="$t('Settings.Subscription Settings.Show New Content Feed')"
        :icon="['fas', 'list']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Show New Content Feed')"
          hide-label
          :default-value="showNewSubscriptionFeed"
          setting-key="showNewSubscriptionFeed"
          @change="updateShowNewSubscriptionFeed"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :description="$t('Tooltips.Subscription Settings.Show New Content Indicators')"
        :title="$t('Settings.Subscription Settings.Show New Content Indicators')"
        :icon="['fas', 'circle']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Show New Content Indicators')"
          hide-label
          :default-value="showNewSubscriptionFeedIndicators"
          setting-key="showNewSubscriptionFeedIndicators"
          @change="updateShowNewSubscriptionFeedIndicators"
        />
      </FtSettingsRow>
      <!-- The TV layout never pins the header -->
      <FtSettingsRow
        v-if="!store.getters.getTvLayout"
        :description="$t('Tooltips.Subscription Settings.Pin Header While Scrolling')"
        :title="$t('Settings.Subscription Settings.Pin Header While Scrolling')"
        :icon="['fas', 'thumbtack']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Pin Header While Scrolling')"
          hide-label
          :default-value="pinSubscriptionsHeader"
          setting-key="pinSubscriptionsHeader"
          @change="updatePinSubscriptionsHeader"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :tooltip="$t('Tooltips.Subscription Settings.Show Scheduled Live Streams / Premieres First')"
        :title="$t('Settings.Subscription Settings.Show Scheduled Live Streams / Premieres First')"
        :icon="['fas', 'calendar-day']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Show Scheduled Live Streams / Premieres First')"
          hide-label
          :default-value="showScheduledLiveStreamsFirst"
          setting-key="showScheduledLiveStreamsFirst"
          @change="updateShowScheduledLiveStreamsFirst"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="SUPPORTS_LOCAL_API"
        :tooltip="$t('Tooltips.Subscription Settings.Show Collaborations From Other Channels')"
        :title="$t('Settings.Subscription Settings.Show Collaborations From Other Channels')"
        :icon="['fas', 'users']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Show Collaborations From Other Channels')"
          hide-label
          :default-value="includeSubscriptionCollaborations"
          setting-key="includeSubscriptionCollaborations"
          @change="updateIncludeSubscriptionCollaborations"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="$t('Settings.Subscription Settings.Confirm Before Unsubscribing')"
        :icon="['fas', 'user-minus']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Confirm Before Unsubscribing')"
          hide-label
          :default-value="unsubscriptionPopupStatus"
          setting-key="unsubscriptionPopupStatus"
          @change="updateUnsubscriptionPopupStatus"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="$t('Settings.Subscription Settings.Limit the number of videos displayed for each channel')"
        :icon="['fas', 'list-ol']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Limit the number of videos displayed for each channel')"
          hide-label
          :default-value="onlyShowLatestFromChannel"
          setting-key="onlyShowLatestFromChannel"
          @change="updateOnlyShowLatestFromChannel"
        />
        <template #details>
          <FtSlider
            v-if="onlyShowLatestFromChannel"
            :label="$t('Settings.Subscription Settings.To')"
            :default-value="onlyShowLatestFromChannelNumber"
            setting-key="onlyShowLatestFromChannelNumber"
            :min-value="1"
            :max-value="useRssFeeds ? 15 : 30"
            :step="1"
            @change="updateOnlyShowLatestFromChannelNumber"
          />
        </template>
      </FtSettingsRow>
    </div>
    <div class="subscriptionChannelSettingsManager">
      <SubscriptionChannelSettings />
      <FtButton
        :label="$t('Settings.Subscription Settings.Open Profile Manager')"
        :icon="['fas', 'users']"
        @click="openProfileManager"
      />
    </div>
    <div
      class="autoRefreshIntervals"
      role="group"
      :aria-labelledby="autoRefreshTitleId"
    >
      <h4
        :id="autoRefreshTitleId"
        class="groupTitle"
      >
        {{ $t('Settings.Subscription Settings.Auto Refresh Interval') }}
        <FtTooltip
          class="selectTooltip"
          position="top"
          :tooltip="$t('Tooltips.Subscription Settings.Auto Refresh Interval')"
        />
      </h4>
      <div class="settingsSelectGrid autoRefreshIntervalSelects">
        <FtSelect
          size-to-content
          :placeholder="$t('Global.Videos')"
          :value="subscriptionFeedAutoRefreshInterval"
          setting-key="subscriptionFeedAutoRefreshInterval"
          :select-names="autoRefreshIntervalNames"
          :select-values="AUTO_REFRESH_INTERVAL_VALUES"
          :icon="['fas', 'video']"
          @change="value => store.dispatch('updateSubscriptionFeedAutoRefreshInterval', value)"
        />
        <FtSelect
          size-to-content
          :placeholder="$t('Global.Shorts')"
          :value="subscriptionShortsAutoRefreshInterval"
          setting-key="subscriptionShortsAutoRefreshInterval"
          :select-names="autoRefreshIntervalNames"
          :select-values="AUTO_REFRESH_INTERVAL_VALUES"
          :icon="['fas', 'clapperboard']"
          @change="value => store.dispatch('updateSubscriptionShortsAutoRefreshInterval', value)"
        />
        <FtSelect
          size-to-content
          :placeholder="$t('Global.Live')"
          :value="subscriptionLiveAutoRefreshInterval"
          setting-key="subscriptionLiveAutoRefreshInterval"
          :select-names="autoRefreshIntervalNames"
          :select-values="AUTO_REFRESH_INTERVAL_VALUES"
          :icon="['fas', 'tower-broadcast']"
          @change="value => store.dispatch('updateSubscriptionLiveAutoRefreshInterval', value)"
        />
        <FtSelect
          size-to-content
          :placeholder="$t('Global.Posts')"
          :value="subscriptionPostsAutoRefreshInterval"
          setting-key="subscriptionPostsAutoRefreshInterval"
          :select-names="autoRefreshIntervalNames"
          :select-values="AUTO_REFRESH_INTERVAL_VALUES"
          :icon="['fas', 'message']"
          @change="value => store.dispatch('updateSubscriptionPostsAutoRefreshInterval', value)"
        />
      </div>
    </div>
    <FtFlexBox v-if="showNewSubscriptionFeed">
      <FtCheckboxList
        v-model="newSubscriptionFeedTypes"
        class="checkboxColumns"
        :title="$t('Settings.Subscription Settings.Show in New Content Feed')"
        :tooltip="$t('Tooltips.Subscription Settings.Show in New Content Feed')"
        :labels="newFeedTypeNames"
        :values="newFeedTypeValues"
        :disabled-values="hiddenFeeds"
        :locked-values="lockedNewFeedTypes"
        setting-key="newSubscriptionFeedExcludedTypes"
      />
    </FtFlexBox>
    <FtRelatedSettings topic="subscriptionFeed" />
  </FtSettingsSection>
</template>

<script setup>
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import FtRelatedSettings from '../../FtRelatedSettings/FtRelatedSettings.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtTooltip from '../../FtTooltip/FtTooltip.vue'
import FtCheckboxList from '../../FtCheckboxList/FtCheckboxList.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtButton from '../../FtButton/FtButton.vue'
import SubscriptionChannelSettings from './SubscriptionChannelSettings.vue'

import store from '../../../store/index'
import { AUTO_REFRESH_INTERVAL_VALUES, getAutoRefreshIntervalNames } from '../../../helpers/autoRefreshIntervals'
import {
  NEW_SUBSCRIPTION_FEED_CONTENT_TYPES,
  SUBSCRIPTION_FEED_CATEGORIES,
  getHiddenSubscriptionFeeds,
  isNewSubscriptionFeedContentType
} from '../../../helpers/newSubscriptionFeed'
import { getFollowedChannels } from '../../../helpers/platformFeed'
import { supportsYtDlp } from '../../../helpers/ytDlpCapabilities'

const { t } = useI18n()
const IS_IOS = !!process.env.IS_IOS
const IS_CAPACITOR = !!process.env.IS_CAPACITOR
const IS_ELECTRON = !!process.env.IS_ELECTRON
const SUPPORTS_LOCAL_API = !!process.env.SUPPORTS_LOCAL_API

const autoRefreshTitleId = useId()

/** @type {import('vue').ComputedRef<boolean>} */
const fetchSubscriptionsAutomatically = computed(() => store.getters.getFetchSubscriptionsAutomatically)

/**
 * @param {boolean} value
 */
function updateFetchSubscriptionsAutomatically(value) {
  store.dispatch('updateFetchSubscriptionsAutomatically', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const enableClosedAppSubscriptionRefresh = computed(() => store.getters.getEnableClosedAppSubscriptionRefresh)

/**
 * @param {boolean} value
 */
function updateEnableClosedAppSubscriptionRefresh(value) {
  store.dispatch('updateEnableClosedAppSubscriptionRefresh', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const enableUploadNotifications = computed(() => store.getters.getEnableUploadNotifications)

/**
 * @param {boolean} value
 */
function updateEnableUploadNotifications(value) {
  store.dispatch('updateEnableUploadNotifications', value)
}

/** Hidden feeds have no content for the New feed */
const hiddenFeeds = computed(() => getHiddenSubscriptionFeeds(store.getters))

/** The types the New feed can show, with RSS feeds and other platforms once the user follows them */
const newFeedTypeValues = computed(() => [
  ...SUBSCRIPTION_FEED_CATEGORIES,
  ...(getFollowedChannels().length > 0 ? ['platforms'] : []),
  // Items from other platforms open through yt-dlp
  ...(supportsYtDlp && store.getters.getEnableRssFeeds ? ['feeds'] : [])
])
const newFeedTypeNames = computed(() => newFeedTypeValues.value.map(type => ({
  videos: t('Global.Videos'),
  shorts: t('Global.Shorts'),
  live: t('Global.Live'),
  posts: t('Global.Posts'),
  platforms: t('Subscriptions.Platforms.Tab'),
  feeds: t('Subscriptions.RSS Feeds.Tab')
})[type]))

const newSubscriptionFeedTypes = computed({
  get: () => newFeedTypeValues.value.filter(type => isNewSubscriptionFeedContentType(store.getters, type)),
  // Types that aren't listed right now keep their choice
  set: (value) => store.dispatch('updateNewSubscriptionFeedExcludedTypes', NEW_SUBSCRIPTION_FEED_CONTENT_TYPES.filter(type => (
    newFeedTypeValues.value.includes(type) ? !value.includes(type) : !isNewSubscriptionFeedContentType(store.getters, type)
  )))
})

/** The New feed needs at least one type with content, so the last one can't be unchecked */
const lockedNewFeedTypes = computed(() => {
  const shownTypes = newSubscriptionFeedTypes.value.filter(type => !hiddenFeeds.value.includes(type))
  return shownTypes.length === 1 ? shownTypes : []
})

const autoRefreshIntervalNames = computed(() => getAutoRefreshIntervalNames(t))

/** @type {import('vue').ComputedRef<string>} */
const subscriptionFeedAutoRefreshInterval = computed(() => store.getters.getSubscriptionFeedAutoRefreshInterval)
/** @type {import('vue').ComputedRef<string>} */
const subscriptionShortsAutoRefreshInterval = computed(() => store.getters.getSubscriptionShortsAutoRefreshInterval)
/** @type {import('vue').ComputedRef<string>} */
const subscriptionLiveAutoRefreshInterval = computed(() => store.getters.getSubscriptionLiveAutoRefreshInterval)
/** @type {import('vue').ComputedRef<string>} */
const subscriptionPostsAutoRefreshInterval = computed(() => store.getters.getSubscriptionPostsAutoRefreshInterval)

/** @type {import('vue').ComputedRef<boolean>} */
const useRssFeeds = computed(() => store.getters.getUseRssFeeds)

/** @type {import('vue').ComputedRef<boolean>} */
const includeSubscriptionCollaborations = computed(() => store.getters.getIncludeSubscriptionCollaborations)

/**
 * @param {boolean} value
 */
function updateIncludeSubscriptionCollaborations(value) {
  store.dispatch('updateIncludeSubscriptionCollaborations', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const showNewSubscriptionFeedIndicators = computed(() => store.getters.getShowNewSubscriptionFeedIndicators)

/** @type {import('vue').ComputedRef<boolean>} */
const showNewSubscriptionFeed = computed(() => store.getters.getShowNewSubscriptionFeed)

/** @type {import('vue').ComputedRef<boolean>} */
const showScheduledLiveStreamsFirst = computed(() => store.getters.getShowScheduledLiveStreamsFirst)

/**
 * @param {boolean} value
 */
function updateShowNewSubscriptionFeed(value) {
  store.dispatch('updateShowNewSubscriptionFeed', value)
}

/**
 * @param {boolean} value
 */
function updateShowScheduledLiveStreamsFirst(value) {
  store.dispatch('updateShowScheduledLiveStreamsFirst', value)
}

/**
 * @param {boolean} value
 */
function updateShowNewSubscriptionFeedIndicators(value) {
  store.dispatch('updateShowNewSubscriptionFeedIndicators', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const pinSubscriptionsHeader = computed(() => store.getters.getPinSubscriptionsHeader)

/**
 * @param {boolean} value
 */
function updatePinSubscriptionsHeader(value) {
  store.dispatch('updatePinSubscriptionsHeader', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const unsubscriptionPopupStatus = computed(() => store.getters.getUnsubscriptionPopupStatus)

/**
 * @param {boolean} value
 */
function updateUnsubscriptionPopupStatus(value) {
  store.dispatch('updateUnsubscriptionPopupStatus', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const onlyShowLatestFromChannel = computed(() => store.getters.getOnlyShowLatestFromChannel)

/**
 * @param {boolean} value
 */
function updateOnlyShowLatestFromChannel(value) {
  store.dispatch('updateOnlyShowLatestFromChannel', value)
}

/** @type {import('vue').ComputedRef<number>} */
const onlyShowLatestFromChannelNumber = computed(() => store.getters.getOnlyShowLatestFromChannelNumber)

/**
 * @param {number} value
 */
function updateOnlyShowLatestFromChannelNumber(value) {
  store.dispatch('updateOnlyShowLatestFromChannelNumber', value)
}

function openProfileManager() {
  store.dispatch('showSettingsViewFromSettings', 'profile')
}
</script>

<style scoped src="./SubscriptionSettings.css" />
