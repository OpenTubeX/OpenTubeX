<template>
  <FtSettingsSection
    :title="t('Settings.Distraction Free Settings.Sections.Digital Wellbeing')"
    hide-title
  >
    <div class="settingsRows">
      <FtSettingSelectRow
        setting="grayscaleMode"
        :description="t('Tooltips.Distraction Free Settings.Grayscale')"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.Grayscale')"
        :icon="['fas', 'circle-half-stroke']"
        :select-names="grayscaleModeNames"
        :select-values="GRAYSCALE_MODES"
        :option-icons="GRAYSCALE_MODE_ICONS"
      />
      <FtSettingSelectRow
        v-if="store.getters.getGrayscaleMode !== 'off'"
        setting="grayscaleScope"
        :tooltip="t('Tooltips.Distraction Free Settings.Apply Grayscale To')"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.Apply Grayscale To')"
        :icon="['fas', 'images']"
        :select-names="grayscaleScopeNames"
        :select-values="GRAYSCALE_SCOPES"
      />
      <FtSettingSelectRow
        setting="dailyWatchTimeLimit"
        :description="describeLimit(t('Tooltips.Distraction Free Settings.Daily Watch Time Limit'))"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.Daily Watch Time Limit')"
        :icon="['fas', 'clock']"
        :select-names="DAILY_LIMIT_MINUTES.map(formatMinutesOption)"
        :select-values="DAILY_LIMIT_MINUTES"
      />
      <FtSettingSelectRow
        v-if="store.getters.getDailyWatchTimeLimit !== 0"
        setting="dailyWatchTimeLimitDevices"
        :description="t('Tooltips.Distraction Free Settings.Count Watch Time From')"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.Count Watch Time From')"
        :icon="['fas', 'devices']"
        :select-names="[t('Stats.All devices'), t('Settings.Sync Settings.This Device')]"
        :select-values="LIMIT_DEVICES"
      />
      <FtSettingSelectRow
        setting="dailyShortsLimit"
        :description="describeLimit(t('Tooltips.Distraction Free Settings.Daily Shorts Limit'))"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.Daily Shorts Limit')"
        :icon="['fas', 'clapperboard']"
        :select-names="SHORTS_LIMIT_MINUTES.map(formatMinutesOption)"
        :select-values="SHORTS_LIMIT_MINUTES"
      />
      <FtSettingSelectRow
        v-if="store.getters.getDailyWatchTimeLimit !== 0 || store.getters.getDailyShortsLimit !== 0"
        setting="dailyLimitAction"
        :tooltip="t('Tooltips.Distraction Free Settings.When a Limit Is Reached')"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.When a Limit Is Reached')"
        :icon="['fas', 'pause']"
        :select-names="[...reminderActionNames, t('Settings.Distraction Free Settings.Digital Wellbeing.Only Play Videos That Fit')]"
        :select-values="DAILY_LIMIT_ACTIONS"
        :option-icons="DAILY_LIMIT_ACTION_ICONS"
      />
      <FtSettingSelectRow
        setting="breakReminderInterval"
        :description="t('Tooltips.Distraction Free Settings.Take a Break Reminder')"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.Take a Break Reminder')"
        :icon="['fas', 'bell']"
        :select-names="BREAK_INTERVAL_MINUTES.map(formatIntervalOption)"
        :select-values="BREAK_INTERVAL_MINUTES"
      />
      <FtSettingSelectRow
        v-if="store.getters.getBreakReminderInterval !== 0"
        setting="breakReminderAction"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.Break Reminder Action')"
        :icon="['fas', 'pause']"
        :select-names="reminderActionNames"
        :select-values="BREAK_REMINDER_ACTIONS"
        :option-icons="BREAK_REMINDER_ACTION_ICONS"
      />
      <FtSettingSwitchRow
        setting="bedtimeReminder"
        :description="t('Tooltips.Distraction Free Settings.Bedtime Reminder')"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.Bedtime Reminder')"
        :icon="['fas', 'moon']"
      />
      <!-- Grayscale during bedtime uses the bedtime hours too -->
      <FtSettingSelectRow
        v-if="bedtimeReminder || store.getters.getGrayscaleMode === 'bedtime'"
        setting="bedtimeStart"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.Bedtime Start')"
        :icon="['fas', 'clock']"
        :select-names="bedtimeTimeNames"
        :select-values="BEDTIME_TIMES"
      />
      <!-- Grayscale during bedtime uses the bedtime hours too -->
      <FtSettingSelectRow
        v-if="bedtimeReminder || store.getters.getGrayscaleMode === 'bedtime'"
        setting="bedtimeEnd"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.Bedtime End')"
        :icon="['fas', 'sun']"
        :select-names="bedtimeTimeNames"
        :select-values="BEDTIME_TIMES"
      />
      <FtSettingSwitchRow
        v-if="bedtimeReminder"
        setting="bedtimeWaitForVideoEnd"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.Wait Until the Video Ends')"
        :icon="['fas', 'circle-play']"
      />
      <FtSettingSwitchRow
        v-if="uploadNotificationsAvailable"
        setting="bedtimeSilenceNotifications"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.Silence Upload Notifications at Bedtime')"
        :icon="['fas', 'bell-slash']"
      />
      <FtSettingSwitchRow
        setting="stopAutoplayAtBedtimeAndLimit"
        :title="t('Settings.Distraction Free Settings.Digital Wellbeing.Stop Autoplay at Bedtime and After the Daily Limit')"
        :icon="['fas', 'autoplay']"
      />
    </div>
  </FtSettingsSection>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingSelectRow from '../../FtSettingSelectRow/FtSettingSelectRow.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'

import store from '../../../store/index'

import { formatTime } from '../../../helpers/dateFormat'
import { supportsUploadNotifications as uploadNotificationsSupported } from '../../../helpers/uploadNotifications'
import {
  BREAK_INTERVAL_MINUTES,
  DAILY_LIMIT_MINUTES,
  SHORTS_LIMIT_MINUTES,
  formatWholeMinutes,
} from '../../../helpers/digitalWellbeing'

const uploadNotificationsAvailable = computed(() => uploadNotificationsSupported && store.getters.getNotificationMode !== 'off')

const { locale, t } = useI18n()

const GRAYSCALE_MODES = ['off', 'always', 'bedtime', 'limit']
const GRAYSCALE_SCOPES = ['app', 'content', 'notDownloaded']
const GRAYSCALE_MODE_ICONS = [['fas', 'xmark'], ['fas', 'circle-half-stroke'], ['fas', 'moon'], ['fas', 'clock']]
const BREAK_REMINDER_ACTIONS = ['remind', 'pause']
const BREAK_REMINDER_ACTION_ICONS = [['fas', 'bell'], ['fas', 'pause']]
const DAILY_LIMIT_ACTIONS = [...BREAK_REMINDER_ACTIONS, 'fit']
const DAILY_LIMIT_ACTION_ICONS = [...BREAK_REMINDER_ACTION_ICONS, ['fas', 'hourglass-end']]
const LIMIT_DEVICES = ['all', 'local']
const BEDTIME_TIMES = Array.from({ length: 48 }, (_, index) =>
  `${String(Math.floor(index / 2)).padStart(2, '0')}:${index % 2 === 0 ? '00' : '30'}`)

const grayscaleModeNames = computed(() => [
  t('Settings.Distraction Free Settings.Digital Wellbeing.Off'),
  t('Settings.Distraction Free Settings.Digital Wellbeing.Always'),
  t('Settings.Distraction Free Settings.Digital Wellbeing.During Bedtime'),
  t('Settings.Distraction Free Settings.Digital Wellbeing.After the Daily Limit'),
])
const grayscaleScopeNames = computed(() => [
  t('Settings.Distraction Free Settings.Digital Wellbeing.Whole App'),
  t('Settings.Distraction Free Settings.Digital Wellbeing.Videos and Images'),
  t('Settings.Distraction Free Settings.Digital Wellbeing.Videos and Images Not Downloaded'),
])
const reminderActionNames = computed(() => [
  t('Settings.Distraction Free Settings.Digital Wellbeing.Remind Me'),
  t('Settings.Distraction Free Settings.Digital Wellbeing.Pause Playback'),
])
const bedtimeTimeNames = computed(() => BEDTIME_TIMES.map(time => {
  const [hours, minutes] = time.split(':').map(Number)
  return formatTime(new Date(2000, 0, 1, hours, minutes), locale.value, store.getters.getTimeFormat, { timeStyle: 'short' })
}))
const bedtimeReminder = computed(() => store.getters.getBedtimeReminder)

/**
 * Time that watch statistics don't record is never saved.
 * @param {string} description
 */
function describeLimit(description) {
  return store.getters.getRememberHistory && store.getters.getEnableWatchStats
    ? description
    : `${description} ${t('Tooltips.Distraction Free Settings.Limits Without Watch Statistics')}`
}

/** @param {number} minutes */
function formatMinutesOption(minutes) {
  return minutes === 0
    ? t('Settings.Distraction Free Settings.Digital Wellbeing.Off')
    : formatWholeMinutes(t, minutes)
}

/** @param {number} minutes */
function formatIntervalOption(minutes) {
  return minutes === 0
    ? t('Settings.Distraction Free Settings.Digital Wellbeing.Off')
    : t('Settings.Distraction Free Settings.Digital Wellbeing.Every', { duration: formatWholeMinutes(t, minutes) })
}
</script>
