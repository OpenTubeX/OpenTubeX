<template>
  <FtSettingsSection
    v-if="USING_ELECTRON || IS_CAPACITOR"
    :title="t('Settings.General Settings.Sections.System Notifications')"
    :icon="['fas', 'display']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :tooltip="t('Tooltips.General Settings.Notifications')"
        :title="t('Settings.General Settings.Notifications.Notifications')"
        :icon="['fas', 'bell']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Notifications.Notifications')"
          :value="store.getters.getNotificationMode"
          setting-key="notificationMode"
          :select-names="notificationModeNames"
          :select-values="NOTIFICATION_MODE_VALUES"
          @change="store.dispatch('updateNotificationMode', $event)"
        />
      </FtSettingsRow>
    </div>
  </FtSettingsSection>
  <FtSettingsSection
    :title="t('Settings.General Settings.Sections.In-App Notifications')"
    :icon="['fas', 'message']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :title="t('Settings.Theme Settings.Toast Position.Toast Position')"
        :icon="['fas', 'message']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.Theme Settings.Toast Position.Toast Position')"
          :value="toastPosition"
          setting-key="toastPosition"
          :select-names="toastPositionNames"
          :select-values="TOAST_POSITION_VALUES"
          :option-icons="getOptionIcons(TOAST_POSITION_VALUES, TOAST_POSITION_ICONS)"
          @change="updateToastPosition"
        />
        <template #details>
          <FtButton
            class="rowDetailsButton"
            :label="t('Settings.Theme Settings.Toast Position.Test Toast')"
            :icon="['fas', 'message']"
            @click="showTestToast"
          />
        </template>
      </FtSettingsRow>
      <FtSettingSwitchRow
        setting="showToastTimeoutIndicator"
        :title="t('Settings.Theme Settings.Show Toast Timeout Indicator')"
        :icon="['fas', 'clock']"
      />
      <FtSettingSwitchRow
        setting="onlyShowImportantToasts"
        :title="t('Settings.Theme Settings.Only Show Important Notifications')"
        :tooltip="t('Tooltips.Theme Settings.Only Show Important Notifications')"
        :icon="['fas', 'bell-slash']"
      />
      <FtSettingsRow
        v-if="!IS_CAPACITOR && !store.getters.getOnlyShowImportantToasts"
        :title="t('Settings.Theme Settings.Show Progress as Notification')"
        :tooltip="t('Tooltips.Theme Settings.Show Progress as Notification')"
        :icon="['fas', 'bars-progress']"
      >
        <FtToggleSwitch
          :label="t('Settings.Theme Settings.Show Progress as Notification')"
          hide-label
          :default-value="store.getters.getEffectiveShowProgressBarToast"
          setting-key="showProgressBarToast"
          @change="store.dispatch('updateShowProgressBarToast', $event)"
        />
      </FtSettingsRow>
    </div>
  </FtSettingsSection>
  <FtSettingsSection
    v-if="canNotifyReplies || uploadNotificationsShown || inactiveChannelNotificationsShown || liveNotificationsShown"
    :title="t('Settings.General Settings.Sections.Notify About')"
    :icon="['fas', 'bell']"
  >
    <div class="settingsRows">
      <FtSettingSwitchRow
        v-if="uploadNotificationsShown"
        setting="enableUploadNotifications"
        :tooltip="t('Tooltips.Subscription Settings.Notify About New Uploads')"
        :title="t('Settings.Subscription Settings.Notify About New Uploads')"
        :icon="['fas', 'bell']"
      />
      <FtSettingsRow
        v-if="liveNotificationsShown"
        :description="t('Tooltips.Subscription Settings.Notify When Live')"
        :title="t('Settings.Subscription Settings.Platforms.Notify When Live')"
        :icon="['fas', 'tower-broadcast']"
      >
        <FtToggleSwitch
          :label="t('Settings.Subscription Settings.Platforms.Notify When Live')"
          hide-label
          :default-value="store.getters.getTwitchLiveNotifications"
          setting-key="twitchLiveNotifications"
          @change="updateLiveNotifications"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="inactiveChannelNotificationsShown"
        :description="t('Tooltips.Subscription Settings.Notify About Inactive Channels')"
        :title="t('Settings.Subscription Settings.Notify About Inactive Channels')"
        :icon="['fas', 'clock']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.Subscription Settings.Notify About Inactive Channels')"
          :value="String(store.getters.getInactiveChannelNotificationDays)"
          setting-key="inactiveChannelNotificationDays"
          :select-names="inactiveChannelNotificationNames"
          :select-values="INACTIVE_CHANNEL_NOTIFICATION_VALUES"
          @change="store.dispatch('updateInactiveChannelNotificationDays', Number($event))"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="canNotifyReplies"
        :tooltip="t('Tooltips.General Settings.Reply Notifications')"
        :title="t('Settings.General Settings.Reply Notifications')"
        :icon="['fas', 'comment']"
      >
        <FtToggleSwitch
          :label="t('Settings.General Settings.Reply Notifications')"
          hide-label
          :default-value="store.getters.getCommentReplyNotifications"
          setting-key="commentReplyNotifications"
          @change="updateReplyNotifications"
        />
        <template
          v-if="store.getters.getCommentReplyNotifications"
          #details
        >
          <FtButton
            class="rowDetailsButton"
            :label="t('Settings.General Settings.Watched Comments')"
            :icon="['fas', 'bell']"
            @click="watchedCommentsOpen = true"
          />
        </template>
      </FtSettingsRow>
    </div>
    <WatchedCommentsPrompt
      v-if="watchedCommentsOpen"
      @close="watchedCommentsOpen = false"
    />
    <FtRelatedSettings topic="notifications" />
  </FtSettingsSection>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../../FtButton/FtButton.vue'
import FtRelatedSettings from '../../FtRelatedSettings/FtRelatedSettings.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import WatchedCommentsPrompt from './WatchedCommentsPrompt.vue'

import store from '../../../store/index'
import { NOTIFICATION_MODES } from '../../../../notificationModes'
import { findPlatformMetadata } from '../../../../platforms/routes'
import { normalizeToastPosition, TOAST_POSITION_ICONS, TOAST_POSITION_VALUES } from '../../../constants/toastPosition'
import { enabledPlatforms } from '../../../helpers/enabledPlatforms'
import { formatInactivityPeriod, INACTIVITY_PERIODS } from '../../../helpers/lastUploads'
import { supportsNotificationHistory } from '../../../helpers/notificationHistory'
import { getFollowedChannels, requestCapacitorNotificationPermission } from '../../../helpers/platformFeed'
import { getOptionIcons } from '../../../helpers/settingOptionIcons'
import { showToast } from '../../../helpers/utils'

const USING_ELECTRON = !!process.env.IS_ELECTRON
const IS_CAPACITOR = !!process.env.IS_CAPACITOR
const IS_IOS = !!process.env.IS_IOS

const { locale, t } = useI18n()

const NOTIFICATION_MODE_VALUES = NOTIFICATION_MODES

const notificationModeNames = computed(() => [
  t('Settings.General Settings.Notifications.System and In-App'),
  t('Settings.General Settings.Notifications.In-App Only'),
  t('Settings.General Settings.Notifications.System Only'),
  t('Settings.General Settings.Notifications.Off')
])

const notificationsOff = computed(() => store.getters.getNotificationMode === 'off')

const toastPositionNames = computed(() => [
  t('Settings.Theme Settings.Toast Position.Bottom Left'),
  t('Settings.Theme Settings.Toast Position.Bottom Center'),
  t('Settings.Theme Settings.Toast Position.Bottom Right'),
  t('Settings.Theme Settings.Toast Position.Top Left'),
  t('Settings.Theme Settings.Toast Position.Top Center'),
  t('Settings.Theme Settings.Toast Position.Top Right')
])

/** @type {import('vue').ComputedRef<'bottom-left' | 'bottom-center' | 'bottom-right' | 'top-left' | 'top-center' | 'top-right'>} */
const toastPosition = computed(() => normalizeToastPosition(store.getters.getToastPosition))
let toastPositionUpdatePromise = Promise.resolve()

/**
 * @param {'bottom-left' | 'bottom-center' | 'bottom-right' | 'top-left' | 'top-center' | 'top-right'} value
 */
function updateToastPosition(value) {
  toastPositionUpdatePromise = store.dispatch('updateToastPosition', value)
}

async function showTestToast() {
  await toastPositionUpdatePromise
  showToast({
    message: t('Settings.Theme Settings.Toast Position.Test Toast'),
    icon: ['fas', 'message'],
    important: true
  })
}

// Upload notifications need the desktop main process or the Android background worker.
const uploadNotificationsShown = computed(() => ((IS_CAPACITOR && !IS_IOS) || USING_ELECTRON) && !notificationsOff.value)

// Like the other upload notifications, hidden while notifications are off
const liveNotificationsShown = computed(() => enabledPlatforms.value.some(platform => platform.liveNotifications) && !notificationsOff.value)

/**
 * Like following a channel with notifications on, turning them on for
 * followed channels asks for the permission to show them.
 * @param {boolean} value
 */
function updateLiveNotifications(value) {
  store.dispatch('updateTwitchLiveNotifications', value)
  if (IS_CAPACITOR && value && getFollowedChannels().some(channel => findPlatformMetadata(channel.platform)?.liveNotifications)) {
    requestCapacitorNotificationPermission()
  }
}

// The web build has no notification mode and shows these in the app.
const inactiveChannelNotificationsShown = computed(() => !(USING_ELECTRON || IS_CAPACITOR) || !notificationsOff.value)

const INACTIVE_CHANNEL_NOTIFICATION_VALUES = ['0', ...INACTIVITY_PERIODS.map(String)]
const inactiveChannelNotificationNames = computed(() => [
  t('Global.Off'),
  ...INACTIVITY_PERIODS.map(days => t('Channels.Inactive For', { period: formatInactivityPeriod(days, locale.value) })),
])

const watchedCommentsOpen = ref(false)
const canNotifyReplies = computed(() => supportsNotificationHistory && !notificationsOff.value)

/** @param {boolean} value */
function updateReplyNotifications(value) {
  store.dispatch('updateCommentReplyNotifications', value)
  if (IS_CAPACITOR && value) requestCapacitorNotificationPermission()
}
</script>

<style scoped>
/* Buttons that act on a row's setting sit below its text. */
.rowDetailsButton {
  margin-block-start: 8px;
  margin-inline-start: 0;
}
</style>
