<template>
  <FtSettingsSection
    :title="$t('Settings.Subscription Settings.Advanced')"
    :icon="['fas', 'sliders']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :tooltip="$t('Tooltips.Subscription Settings.Fetch Feeds from RSS')"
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
        :description="$t('Tooltips.Subscription Settings.Save Channel Data')"
        :title="$t('Settings.Subscription Settings.Save Channel Data')"
        :icon="['fas', 'floppy-disk']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Subscription Settings.Save Channel Data')"
          hide-label
          :default-value="saveChannelData"
          setting-key="saveChannelData"
          @change="updateSaveChannelData"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="saveChannelData"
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
        <template
          v-if="indexSubscribedChannels && completeIndexedChannels !== null"
          #details
        >
          <p class="indexProgress">
            {{ $t('Settings.Subscription Settings.Index Subscribed Channels Progress', {
              saved: completeIndexedChannels.toLocaleString(locale),
              total: indexedChannelIds.length.toLocaleString(locale)
            }) }}
          </p>
        </template>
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
    </div>
    <FtFlexBox>
      <FtCheckboxList
        v-model="subscriptionFeedsRefreshedTogether"
        class="checkboxColumns"
        :title="$t('Settings.Subscription Settings.Refresh These Feeds Together')"
        :tooltip="$t('Tooltips.Subscription Settings.Refresh These Feeds Together')"
        :labels="feedNames"
        :values="SUBSCRIPTION_FEED_CATEGORIES"
        :disabled-values="hiddenFeeds"
        setting-key="subscriptionFeedsRefreshedTogether"
      />
    </FtFlexBox>
  </FtSettingsSection>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtCheckboxList from '../../FtCheckboxList/FtCheckboxList.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtButton from '../../FtButton/FtButton.vue'

import store from '../../../store/index'
import { SUBSCRIPTION_FEED_CATEGORIES, getHiddenSubscriptionFeeds } from '../../../helpers/newSubscriptionFeed'
import { formatInactivityPeriod, INACTIVITY_PERIODS } from '../../../helpers/lastUploads'
import { getIndexedChannels, onChannelIndexCleared, onIndexedChannelCrawled } from '../../../helpers/channelIndex'
import { indexedSubscriptionIds } from '../../../helpers/channelIndexCrawler'
import { hasCompleteChannelIndexVideos } from '../../../../channelIndex'

const { locale, t } = useI18n()
const IS_CAPACITOR = !!process.env.IS_CAPACITOR
const IS_ELECTRON = !!process.env.IS_ELECTRON
const SUPPORTS_LOCAL_API = !!process.env.SUPPORTS_LOCAL_API

/** @type {import('vue').ComputedRef<boolean>} */
const useRssFeeds = computed(() => store.getters.getUseRssFeeds)

/**
 * @param {boolean} value
 */
function updateUseRssFeeds(value) {
  store.dispatch('updateUseRssFeeds', value)
  const max = value ? 15 : 30
  // RSS feeds list fewer videos per channel
  if (store.getters.getOnlyShowLatestFromChannelNumber > max) {
    store.dispatch('updateOnlyShowLatestFromChannelNumber', max)
  }
}

/** @type {import('vue').ComputedRef<boolean>} */
const fastSubscriptionRefresh = computed(() => store.getters.getFastSubscriptionRefresh)

/**
 * @param {boolean} value
 */
function updateFastSubscriptionRefresh(value) {
  store.dispatch('updateFastSubscriptionRefresh', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const saveChannelData = computed(() => store.getters.getSaveChannelData)

/** @param {boolean} value */
function updateSaveChannelData(value) {
  store.dispatch('updateSaveChannelData', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const indexSubscribedChannels = computed(() => store.getters.getIndexSubscribedChannels)

/**
 * @param {boolean} value
 */
function updateIndexSubscribedChannels(value) {
  store.dispatch('updateIndexSubscribedChannels', value)
}

const indexedChannelIds = computed(() => indexedSubscriptionIds(store.getters.getAllRootSubscriptions))
/** How many subscribed channels have all their videos saved, null until read */
const completeIndexedChannels = ref(/** @type {number | null} */ (null))

// Read once, then only the channels the background indexer finishes, while
// the settings window shows. It stays mounted while closed.
const progressShown = computed(() => saveChannelData.value && indexSubscribedChannels.value &&
  store.getters.getSettingsWindowOpen && !store.getters.getSettingsWindowMinimized)
watch([progressShown, indexedChannelIds], ([shown, channelIds], _previous, onCleanup) => {
  completeIndexedChannels.value = null
  if (!shown) return
  let stopped = false
  const subscribed = new Set(channelIds)
  const complete = new Set()
  const apply = (docs) => {
    for (const doc of docs) {
      if (hasCompleteChannelIndexVideos(doc)) complete.add(doc.channelId)
      else complete.delete(doc.channelId)
    }
    completeIndexedChannels.value = complete.size
  }
  // One after another, so an earlier read can't undo a later one, and none
  // from before the index was cleared
  let reads = Promise.resolve()
  let clears = 0
  const read = (ids) => {
    const cleared = clears
    reads = reads.then(() => getIndexedChannels(ids)).then((docs) => {
      if (!stopped && cleared === clears) apply(docs)
    }).catch(error => console.error(error))
  }
  const stopWatchingCrawls = onIndexedChannelCrawled((channelId) => {
    if (subscribed.has(channelId)) read([channelId])
  })
  const stopWatchingClears = onChannelIndexCleared(() => {
    clears++
    complete.clear()
    completeIndexedChannels.value = 0
  })
  onCleanup(() => {
    stopped = true
    stopWatchingCrawls()
    stopWatchingClears()
  })
  read(channelIds)
}, { immediate: true })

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

const feedNames = computed(() => [t('Global.Videos'), t('Global.Shorts'), t('Global.Live'), t('Global.Posts')])
const hiddenFeeds = computed(() => getHiddenSubscriptionFeeds(store.getters))

const subscriptionFeedsRefreshedTogether = computed({
  get: () => store.getters.getSubscriptionFeedsRefreshedTogether,
  set: (value) => store.dispatch('updateSubscriptionFeedsRefreshedTogether', value)
})
</script>

<style scoped src="./SubscriptionAdvancedSettings.css" />
