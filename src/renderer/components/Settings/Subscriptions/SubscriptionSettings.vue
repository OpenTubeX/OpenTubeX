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
        v-if="SUPPORTS_LOCAL_API"
        :tooltip="$t('Tooltips.Subscription Settings.Faster Subscription Refresh')"
        :title="$t('Settings.Subscription Settings.Faster Subscription Refresh')"
        :icon="['fas', 'gauge-high']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Faster Subscription Refresh')"
          hide-label
          :default-value="fastSubscriptionRefresh"
          setting-key="fastSubscriptionRefresh"
          @change="updateFastSubscriptionRefresh"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :description="$t('Tooltips.Subscription Settings.Fetch Feeds from RSS')"
        :title="$t('Settings.Subscription Settings.Fetch Feeds from RSS')"
        :icon="['fas', 'rss']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Fetch Feeds from RSS')"
          hide-label
          :default-value="useRssFeeds"
          setting-key="useRssFeeds"
          @change="updateUseRssFeeds"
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
        v-if="!(IS_ELECTRON || IS_CAPACITOR) || store.getters.getNotificationMode !== 'off'"
        :description="$t('Tooltips.Subscription Settings.Notify About Inactive Channels')"
        :title="$t('Settings.Subscription Settings.Notify About Inactive Channels')"
        :icon="['fas', 'clock']"
      >
        <FtSelect
          hide-label
          :placeholder="$t('Settings.Subscription Settings.Notify About Inactive Channels')"
          :value="String(inactiveChannelNotificationDays)"
          setting-key="inactiveChannelNotificationDays"
          :select-names="inactiveChannelNotificationNames"
          :select-values="INACTIVE_CHANNEL_NOTIFICATION_VALUES"
          @change="updateInactiveChannelNotificationDays"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :description="$t('Tooltips.Subscription Settings.Index Subscribed Channels')"
        :title="$t('Settings.Subscription Settings.Index Subscribed Channels')"
        :icon="['fas', 'database']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Index Subscribed Channels')"
          hide-label
          :default-value="indexSubscribedChannels"
          setting-key="indexSubscribedChannels"
          @change="updateIndexSubscribedChannels"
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
        v-if="IS_ELECTRON"
        :tooltip="$t('Tooltips.Subscription Settings.Track Removed Videos')"
        :title="$t('Settings.Subscription Settings.Track Removed Videos')"
        :icon="['fas', 'link-slash']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Track Removed Videos')"
          hide-label
          :default-value="trackRemovedVideos"
          setting-key="trackRemovedVideos"
          @change="updateTrackRemovedVideos"
        />
        <template
          v-if="trackRemovedVideos"
          #details
        >
          <FtButton
            class="showRemovedVideos"
            :label="$t('Settings.Subscription Settings.Show Removed Videos')"
            :icon="['fas', 'link-slash']"
            to="/removed-videos"
            @click="hideSettingsWindow"
          />
        </template>
      </FtSettingsRow>
      <FtSettingsRow
        v-if="IS_ELECTRON && trackRemovedVideos"
        :title="$t('Settings.Subscription Settings.Keep Removed Videos For')"
        :icon="['fas', 'clock-rotate-left']"
      >
        <FtSelect
          hide-label
          :placeholder="$t('Settings.Subscription Settings.Keep Removed Videos For')"
          :value="String(removedVideoRetentionDays)"
          setting-key="removedVideoRetentionDays"
          :select-names="removedVideoRetentionNames"
          :select-values="REMOVED_VIDEO_RETENTION_VALUES"
          @change="updateRemovedVideoRetentionDays"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="IS_ELECTRON && trackRemovedVideos"
        :tooltip="$t('Tooltips.Subscription Settings.Check Older Videos')"
        :title="$t('Settings.Subscription Settings.Check Older Videos')"
        :icon="['fas', 'clock']"
      >
        <FtSelect
          hide-label
          :placeholder="$t('Settings.Subscription Settings.Check Older Videos')"
          :value="String(removedVideoCheckIntervalHours)"
          setting-key="removedVideoCheckIntervalHours"
          :select-names="removedVideoCheckIntervalNames"
          :select-values="REMOVED_VIDEO_CHECK_INTERVAL_VALUES"
          @change="updateRemovedVideoCheckIntervalHours"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="IS_ELECTRON && trackRemovedVideos && store.getters.getNotificationMode !== 'off'"
        :title="$t('Settings.Subscription Settings.Notify About Removed Videos')"
        :icon="['fas', 'bell']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Notify About Removed Videos')"
          hide-label
          :default-value="removedVideoNotifications"
          setting-key="removedVideoNotifications"
          @change="updateRemovedVideoNotifications"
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
          :select-names="subscriptionFeedAutoRefreshIntervalNames"
          :select-values="AUTO_REFRESH_INTERVAL_VALUES"
          :icon="['fas', 'video']"
          @change="updateSubscriptionFeedAutoRefreshInterval"
        />
        <FtSelect
          size-to-content
          :placeholder="$t('Global.Shorts')"
          :value="subscriptionShortsAutoRefreshInterval"
          setting-key="subscriptionShortsAutoRefreshInterval"
          :select-names="subscriptionFeedAutoRefreshIntervalNames"
          :select-values="AUTO_REFRESH_INTERVAL_VALUES"
          :icon="['fas', 'clapperboard']"
          @change="updateSubscriptionShortsAutoRefreshInterval"
        />
        <FtSelect
          size-to-content
          :placeholder="$t('Global.Live')"
          :value="subscriptionLiveAutoRefreshInterval"
          setting-key="subscriptionLiveAutoRefreshInterval"
          :select-names="subscriptionFeedAutoRefreshIntervalNames"
          :select-values="AUTO_REFRESH_INTERVAL_VALUES"
          :icon="['fas', 'tower-broadcast']"
          @change="updateSubscriptionLiveAutoRefreshInterval"
        />
        <FtSelect
          size-to-content
          :placeholder="$t('Global.Posts')"
          :value="subscriptionPostsAutoRefreshInterval"
          setting-key="subscriptionPostsAutoRefreshInterval"
          :select-names="subscriptionFeedAutoRefreshIntervalNames"
          :select-values="AUTO_REFRESH_INTERVAL_VALUES"
          :icon="['fas', 'message']"
          @change="updateSubscriptionPostsAutoRefreshInterval"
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
    <FtFlexBox>
      <FtCheckboxList
        v-model="subscriptionFeedsRefreshedTogether"
        class="checkboxColumns"
        :title="$t('Settings.Subscription Settings.Refresh These Feeds Together')"
        :tooltip="$t('Tooltips.Subscription Settings.Refresh These Feeds Together')"
        :labels="feedNames"
        :values="FEED_VALUES"
        :disabled-values="hiddenFeeds"
        setting-key="subscriptionFeedsRefreshedTogether"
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
  getEnabledSubscriptionFeedSources,
  isNewSubscriptionFeedContentType
} from '../../../helpers/newSubscriptionFeed'
import { getFollowedChannels } from '../../../helpers/platformFeed'
import { supportsYtDlp } from '../../../helpers/ytDlpCapabilities'
import { formatInactivityPeriod, INACTIVITY_PERIODS } from '../../../helpers/lastUploads'

const { locale, t } = useI18n()
const IS_IOS = !!process.env.IS_IOS
const IS_CAPACITOR = !!process.env.IS_CAPACITOR
const IS_ELECTRON = !!process.env.IS_ELECTRON
const SUPPORTS_LOCAL_API = !!process.env.SUPPORTS_LOCAL_API

const autoRefreshTitleId = useId()

/** @type {import('vue').ComputedRef<boolean>} */
const fetchSubscriptionsAutomatically = computed(() => store.getters.getFetchSubscriptionsAutomatically)

const subscriptionFeedAutoRefreshIntervalNames = computed(() => getAutoRefreshIntervalNames(t))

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

/** Removed videos need the metadata history, which keeps what they looked like. */
const trackRemovedVideos = computed(() => store.getters.getTrackRemovedVideos && store.getters.getEnableVideoMetadataCache)

/**
 * @param {boolean} value
 */
function updateTrackRemovedVideos(value) {
  store.dispatch('updateTrackRemovedVideos', value)
  if (value && !store.getters.getEnableVideoMetadataCache) store.dispatch('updateEnableVideoMetadataCache', true)
}

/** @type {import('vue').ComputedRef<boolean>} */
const removedVideoNotifications = computed(() => store.getters.getRemovedVideoNotifications)

/**
 * @param {boolean} value
 */
function updateRemovedVideoNotifications(value) {
  store.dispatch('updateRemovedVideoNotifications', value)
}

const REMOVED_VIDEO_RETENTION_VALUES = ['30', '90', '365', '0']
const removedVideoRetentionNames = computed(() => {
  const days = new Intl.NumberFormat(locale.value, { style: 'unit', unit: 'day', unitDisplay: 'long' })
  return [
    ...REMOVED_VIDEO_RETENTION_VALUES.slice(0, -1).map(value => days.format(Number(value))),
    t('Settings.Privacy Settings.Keep Forever Placeholder')
  ]
})

/** @type {import('vue').ComputedRef<number>} */
const removedVideoRetentionDays = computed(() => store.getters.getRemovedVideoRetentionDays)

/**
 * @param {string} value
 */
function updateRemovedVideoRetentionDays(value) {
  store.dispatch('updateRemovedVideoRetentionDays', Number(value))
}

const REMOVED_VIDEO_CHECK_INTERVAL_VALUES = ['0', '6', '12', '24', '72', '168']
const removedVideoCheckIntervalNames = computed(() => {
  const hours = new Intl.NumberFormat(locale.value, { style: 'unit', unit: 'hour', unitDisplay: 'long' })
  const days = new Intl.NumberFormat(locale.value, { style: 'unit', unit: 'day', unitDisplay: 'long' })
  return REMOVED_VIDEO_CHECK_INTERVAL_VALUES.map(value => {
    const count = Number(value)
    if (count === 0) return t('Settings.General Settings.Avoid translation.Disabled')
    return count < 24 ? hours.format(count) : days.format(count / 24)
  })
})

/** @type {import('vue').ComputedRef<number>} */
const removedVideoCheckIntervalHours = computed(() => store.getters.getRemovedVideoCheckIntervalHours)

/**
 * @param {string} value
 */
function updateRemovedVideoCheckIntervalHours(value) {
  store.dispatch('updateRemovedVideoCheckIntervalHours', Number(value))
}

function hideSettingsWindow() {
  store.dispatch('hideSettingsWindow')
}

const FEED_VALUES = ['videos', 'shorts', 'live', 'posts']
const feedNames = computed(() => [t('Global.Videos'), t('Global.Shorts'), t('Global.Live'), t('Global.Posts')])

/** Hidden feeds don't refresh, so they can't be refreshed together with others */
const hiddenFeeds = computed(() => {
  const shownFeeds = new Set(getEnabledSubscriptionFeedSources(store.getters).map(feed => feed.category))
  return FEED_VALUES.filter(feed => !shownFeeds.has(feed))
})

/** The types the New feed can show, with RSS feeds and other platforms once the user follows them */
const newFeedTypeValues = computed(() => [
  ...FEED_VALUES,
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

const subscriptionFeedsRefreshedTogether = computed({
  get: () => store.getters.getSubscriptionFeedsRefreshedTogether,
  set: (value) => store.dispatch('updateSubscriptionFeedsRefreshedTogether', value)
})

/** @type {import('vue').ComputedRef<boolean>} */
const fastSubscriptionRefresh = computed(() => store.getters.getFastSubscriptionRefresh)

/**
 * @param {boolean} value
 */
function updateFastSubscriptionRefresh(value) {
  store.dispatch('updateFastSubscriptionRefresh', value)
}

const INACTIVE_CHANNEL_NOTIFICATION_VALUES = ['0', ...INACTIVITY_PERIODS.map(String)]
const inactiveChannelNotificationNames = computed(() => [
  t('Global.Off'),
  ...INACTIVITY_PERIODS.map(days => t('Channels.Inactive For', { period: formatInactivityPeriod(days, locale.value) })),
])
/** @type {import('vue').ComputedRef<number>} */
const inactiveChannelNotificationDays = computed(() => store.getters.getInactiveChannelNotificationDays)

/**
 * @param {string} value
 */
function updateInactiveChannelNotificationDays(value) {
  store.dispatch('updateInactiveChannelNotificationDays', Number(value))
}

/** @type {import('vue').ComputedRef<boolean>} */
const indexSubscribedChannels = computed(() => store.getters.getIndexSubscribedChannels)

/**
 * @param {boolean} value
 */
function updateIndexSubscribedChannels(value) {
  store.dispatch('updateIndexSubscribedChannels', value)
}

/** @type {import('vue').ComputedRef<string>} */
const subscriptionFeedAutoRefreshInterval = computed(() => store.getters.getSubscriptionFeedAutoRefreshInterval)

/**
 * @param {string} value
 */
function updateSubscriptionFeedAutoRefreshInterval(value) {
  store.dispatch('updateSubscriptionFeedAutoRefreshInterval', value)
}

/** @type {import('vue').ComputedRef<string>} */
const subscriptionShortsAutoRefreshInterval = computed(() => store.getters.getSubscriptionShortsAutoRefreshInterval)

/**
 * @param {string} value
 */
function updateSubscriptionShortsAutoRefreshInterval(value) {
  store.dispatch('updateSubscriptionShortsAutoRefreshInterval', value)
}

/** @type {import('vue').ComputedRef<string>} */
const subscriptionLiveAutoRefreshInterval = computed(() => store.getters.getSubscriptionLiveAutoRefreshInterval)

/**
 * @param {string} value
 */
function updateSubscriptionLiveAutoRefreshInterval(value) {
  store.dispatch('updateSubscriptionLiveAutoRefreshInterval', value)
}

/** @type {import('vue').ComputedRef<string>} */
const subscriptionPostsAutoRefreshInterval = computed(() => store.getters.getSubscriptionPostsAutoRefreshInterval)

/**
 * @param {string} value
 */
function updateSubscriptionPostsAutoRefreshInterval(value) {
  store.dispatch('updateSubscriptionPostsAutoRefreshInterval', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const useRssFeeds = computed(() => store.getters.getUseRssFeeds)

/**
 * @param {boolean} value
 */
function updateUseRssFeeds(value) {
  store.dispatch('updateUseRssFeeds', value)
  const max = value ? 15 : 30
  if (onlyShowLatestFromChannelNumber.value > max) {
    updateOnlyShowLatestFromChannelNumber(max)
  }
}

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
