<template>
  <FtSettingsSection
    :title="$t('Settings.Subscription Settings.Subscription Settings')"
    :icon="['fas', 'subscriptions']"
  >
    <div class="settingsRows">
      <FtSettingSwitchRow
        setting="fetchSubscriptionsAutomatically"
        :description="$t('Tooltips.Subscription Settings.Fetch Feed on Startup')"
        :title="$t('Settings.Subscription Settings.Fetch Feed on Startup')"
        :icon="['fas', 'power-off']"
      />
      <FtSettingSwitchRow
        v-if="(IS_CAPACITOR && !IS_IOS) || IS_ELECTRON"
        setting="enableClosedAppSubscriptionRefresh"
        :description="$t('Tooltips.Subscription Settings.Refresh Subscriptions While App Is Closed')"
        :title="$t('Settings.Subscription Settings.Refresh Subscriptions While App Is Closed')"
        :icon="['fas', 'clock-rotate-left']"
      />
      <FtSettingSwitchRow
        setting="showNewSubscriptionFeed"
        :description="$t('Tooltips.Subscription Settings.Show New Content Feed')"
        :title="$t('Settings.Subscription Settings.Show New Content Feed')"
        :icon="['fas', 'list']"
      />
      <FtSettingSwitchRow
        setting="showNewSubscriptionFeedIndicators"
        :description="$t('Tooltips.Subscription Settings.Show New Content Indicators')"
        :title="$t('Settings.Subscription Settings.Show New Content Indicators')"
        :icon="['fas', 'circle']"
      />
      <!-- The TV layout never pins the header -->
      <FtSettingSwitchRow
        v-if="!store.getters.getTvLayout"
        setting="pinSubscriptionsHeader"
        :description="$t('Tooltips.Subscription Settings.Pin Header While Scrolling')"
        :title="$t('Settings.Subscription Settings.Pin Header While Scrolling')"
        :icon="['fas', 'thumbtack']"
      />
      <InterfaceCustomizer
        subpage="customize-subscription-tabs"
        :title="t('Settings.Subscription Tabs.Customize')"
        :icon="['fas', 'subscriptions']"
        :tab-ids="['subscriptionTabs']"
      />
      <FtSettingSwitchRow
        setting="showScheduledLiveStreamsFirst"
        :tooltip="$t('Tooltips.Subscription Settings.Show Scheduled Live Streams / Premieres First')"
        :title="$t('Settings.Subscription Settings.Show Scheduled Live Streams / Premieres First')"
        :icon="['fas', 'calendar-day']"
      />
      <FtSettingSwitchRow
        v-if="SUPPORTS_LOCAL_API"
        setting="includeSubscriptionCollaborations"
        :tooltip="$t('Tooltips.Subscription Settings.Show Collaborations From Other Channels')"
        :title="$t('Settings.Subscription Settings.Show Collaborations From Other Channels')"
        :icon="['fas', 'users']"
      />
      <FtSettingSwitchRow
        setting="unsubscriptionPopupStatus"
        :title="$t('Settings.Subscription Settings.Confirm Before Unsubscribing')"
        :icon="['fas', 'user-minus']"
      />
      <FtSettingSwitchRow
        setting="onlyShowLatestFromChannel"
        :title="$t('Settings.Subscription Settings.Limit the number of videos displayed for each channel')"
        :icon="['fas', 'list-ol']"
      >
        <template #details>
          <FtSlider
            v-if="onlyShowLatestFromChannel"
            :label="$t('Settings.Subscription Settings.To')"
            :default-value="onlyShowLatestFromChannelNumber"
            setting-key="onlyShowLatestFromChannelNumber"
            :min-value="1"
            :max-value="useRssFeeds ? 15 : 30"
            :step="1"
            @change="onlyShowLatestFromChannelNumber = $event"
          />
        </template>
      </FtSettingSwitchRow>
    </div>
    <FtFlexBox>
      <FtButton
        :label="$t('Settings.Subscription Settings.Open Profile Manager')"
        :icon="['fas', 'users']"
        @click="openProfileManager"
      />
    </FtFlexBox>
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
          v-for="{ setting, label, icon } in autoRefreshSelects"
          :key="setting"
          size-to-content
          :placeholder="label"
          :value="store.getters[defaultGetterId(setting)]"
          :setting-key="setting"
          :select-names="autoRefreshIntervalNames"
          :select-values="AUTO_REFRESH_INTERVAL_VALUES"
          :icon="icon"
          @change="value => store.dispatch(defaultUpdaterId(setting), value)"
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
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtTooltip from '../../FtTooltip/FtTooltip.vue'
import FtCheckboxList from '../../FtCheckboxList/FtCheckboxList.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtButton from '../../FtButton/FtButton.vue'
import InterfaceCustomizer from '../Appearance/InterfaceCustomizer/InterfaceCustomizer.vue'

import store from '../../../store/index'
import { defaultGetterId, defaultUpdaterId } from '../../../store/modules/settings'
import { useSetting } from '../../../composables/useSetting'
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

const autoRefreshSelects = computed(() => [
  { setting: 'subscriptionFeedAutoRefreshInterval', label: t('Global.Videos'), icon: ['fas', 'video'] },
  { setting: 'subscriptionShortsAutoRefreshInterval', label: t('Global.Shorts'), icon: ['fas', 'clapperboard'] },
  { setting: 'subscriptionLiveAutoRefreshInterval', label: t('Global.Live'), icon: ['fas', 'tower-broadcast'] },
  { setting: 'subscriptionPostsAutoRefreshInterval', label: t('Global.Posts'), icon: ['fas', 'message'] }
])

/** @type {import('vue').ComputedRef<boolean>} */
const useRssFeeds = computed(() => store.getters.getUseRssFeeds)

/** @type {import('vue').ComputedRef<boolean>} */
const showNewSubscriptionFeed = computed(() => store.getters.getShowNewSubscriptionFeed)

/** @type {import('vue').ComputedRef<boolean>} */
const onlyShowLatestFromChannel = computed(() => store.getters.getOnlyShowLatestFromChannel)

const onlyShowLatestFromChannelNumber = useSetting('onlyShowLatestFromChannelNumber')

function openProfileManager() {
  store.dispatch('showSettingsViewFromSettings', 'profile')
}
</script>

<style scoped src="./SubscriptionSettings.css" />
