<template>
  <FtPrompt
    v-if="mounted && prompt"
    autosize
    :label="promptContent.title"
    :extra-labels="[promptContent.message]"
    :option-names="promptContent.options.map(option => option.label)"
    :option-values="promptContent.options.map(option => option.value)"
    :option-icons="promptContent.options.map(option => option.icon)"
    @click="handlePromptAnswer"
  />
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import FtPrompt from '../FtPrompt/FtPrompt.vue'

import store from '../../store/index'
import { setTabPreviewFilter } from '../../tabs/tabPreviewFilter'
import { formatDurationAsTimestamp, showToast } from '../../helpers/utils'
import { formatTime } from '../../helpers/dateFormat'
import { limitWatchSecondsByDate } from '../../helpers/sync-watch-stats'
import {
  BEDTIME_SNOOZE_MS,
  LIMIT_EXTENSION_SECONDS,
  LIMIT_WARNING_SECONDS,
  PLAYBACK_ACTIVE_MS,
  bedtimeNightKey,
  dailyLimitStatus,
  formatWholeMinutes,
  isWithinDailyWindow,
  localDateKey,
  minuteOfDay,
  parseTimeOfDay,
} from '../../helpers/digitalWellbeing'

const CLOCK_INTERVAL_MS = 15_000
// Without a limit or bedtime, the clock only starts the next day. Rechecking
// now and then also follows changes to the system clock or time zone.
const IDLE_CLOCK_INTERVAL_MS = 15 * 60_000

const { locale, t } = useI18n()

const now = ref(Date.now())
// Limits and bedtime act on playback in the background too, so the clock
// keeps running while the app is hidden.
const clockNeeded = computed(() => store.getters.getDailyWatchTimeLimit > 0 || store.getters.getDailyShortsLimit > 0 ||
  store.getters.getBedtimeReminder || store.getters.getGrayscaleMode === 'bedtime' ||
  store.getters.getStopAutoplayAtBedtimeAndLimit)
let clock = null
function tick() {
  clearTimeout(clock)
  now.value = Date.now()
  let delay = CLOCK_INTERVAL_MS
  if (!clockNeeded.value) {
    const midnight = new Date(now.value)
    midnight.setHours(24, 0, 0, 0)
    delay = Math.min(IDLE_CLOCK_INTERVAL_MS, midnight.getTime() - now.value + 1000)
  }
  clock = setTimeout(tick, delay)
}
// Synchronously, so the limit watchers below see the current time when a
// setting turns the clock on.
watch(clockNeeded, tick, { flush: 'sync', immediate: true })
onBeforeUnmount(() => clearTimeout(clock))

// The prompt teleports into .app, which is still being inserted while this mounts.
const mounted = ref(false)
onMounted(() => { mounted.value = true })

const wellbeing = computed(() => store.getters.getWellbeing)
const prompt = computed(() => wellbeing.value.prompt)
const today = computed(() => localDateKey(now.value))
watch(today, date => store.dispatch('startWellbeingDay', date), { immediate: true })
watch(() => store.getters.getWatchStatsResetAt, resetAt => store.dispatch('clearWellbeingTime', resetAt))

const isPlaying = computed(() => {
  return now.value - Math.max(wellbeing.value.lastPlaybackAt, wellbeing.value.lastPlayAt) < PLAYBACK_ACTIVE_MS
})

/** Today's watch time on the counted devices, including time the statistics did not record. */
const watchSeconds = computed(() => {
  const days = limitWatchSecondsByDate(store.getters, store.getters.getDailyWatchTimeLimitDevices)
  return (days[wellbeing.value.day.date] ?? 0) + wellbeing.value.day.unrecordedSeconds
})
const shortsSeconds = computed(() => wellbeing.value.day.shortsSeconds)

const watchStatus = computed(() => dailyLimitStatus(watchSeconds.value, store.getters.getDailyWatchTimeLimit,
  wellbeing.value.day.extraSeconds.watch, wellbeing.value.day.ignored.watch))
const shortsStatus = computed(() => dailyLimitStatus(shortsSeconds.value, store.getters.getDailyShortsLimit,
  wellbeing.value.day.extraSeconds.shorts, wellbeing.value.day.ignored.shorts))

/** @param {'watch' | 'shorts'} kind */
function limitSeconds(kind) {
  return (kind === 'watch' ? store.getters.getDailyWatchTimeLimit : store.getters.getDailyShortsLimit) * 60
}
/** @param {'watch' | 'shorts'} kind */
function usedSeconds(kind) {
  return kind === 'watch' ? watchSeconds.value : shortsSeconds.value
}
/**
 * @param {'watch' | 'shorts'} kind
 * @param {'off' | 'ok' | 'warning' | 'reached'} status
 */
function remainingSeconds(kind, status) {
  return status === 'off' ? null : limitSeconds(kind) + wellbeing.value.day.extraSeconds[kind] - usedSeconds(kind)
}

const bedtimeStart = computed(() => parseTimeOfDay(store.getters.getBedtimeStart))
const bedtimeEnd = computed(() => parseTimeOfDay(store.getters.getBedtimeEnd))
// Bedtime grayscale and notifications follow the window; the reminder toggle only controls the prompt.
const bedtime = computed(() => isWithinDailyWindow(minuteOfDay(new Date(now.value)), bedtimeStart.value, bedtimeEnd.value))
const bedtimeNight = computed(() => bedtime.value ? bedtimeNightKey(new Date(now.value), bedtimeStart.value) : null)
// Dismissing silences the reminder until the next bedtime starts; skipping the night also lifts the autoplay stop.
const bedtimeSkipped = computed(() => bedtimeNight.value !== null && wellbeing.value.bedtimeSkippedNight === bedtimeNight.value)
const bedtimeDue = computed(() => store.getters.getBedtimeReminder && bedtime.value &&
  wellbeing.value.bedtimeDismissedNight !== bedtimeNight.value &&
  now.value >= wellbeing.value.bedtimeSnoozedUntil)
const bedtimeWaiting = computed(() => bedtimeDue.value && store.getters.getBedtimeWaitForVideoEnd && isPlaying.value)

watchEffect(() => {
  store.commit('updateWellbeingStatus', {
    watch: watchStatus.value,
    shorts: shortsStatus.value,
    remaining: {
      watch: remainingSeconds('watch', watchStatus.value),
      shorts: remainingSeconds('shorts', shortsStatus.value),
    },
    bedtime: bedtime.value && !bedtimeSkipped.value,
    bedtimeWaiting: bedtimeWaiting.value,
  })
})

const grayscale = computed(() => {
  switch (store.getters.getGrayscaleMode) {
    case 'always': return true
    case 'bedtime': return bedtime.value
    case 'limit': return watchStatus.value === 'reached'
    default: return false
  }
})
watchEffect(() => {
  const scope = store.getters.getGrayscaleScope
  const contentOnly = scope !== 'app'
  document.documentElement.classList.toggle('grayscale', grayscale.value && !contentOnly)
  document.documentElement.classList.toggle('grayscaleContent', grayscale.value && contentOnly)
  document.documentElement.classList.toggle('grayscaleExceptDownloads', grayscale.value && scope === 'notDownloaded')
  setTabPreviewFilter(grayscale.value ? scope : '')
})
onBeforeUnmount(() => {
  document.documentElement.classList.remove('grayscale', 'grayscaleContent', 'grayscaleExceptDownloads')
  setTabPreviewFilter('')
})

/**
 * @param {'watch' | 'shorts'} kind
 * @param {'off' | 'ok' | 'warning' | 'reached'} status
 * @param {'off' | 'ok' | 'warning' | 'reached' | undefined} previous
 */
function handleLimitStatus(kind, status, previous) {
  if (status === previous) return
  if (status === 'warning') {
    const warningDuration = formatWholeMinutes(t, LIMIT_WARNING_SECONDS / 60)
    showToast({
      message: kind === 'watch'
        ? t('Digital Wellbeing.Watch time limit almost reached', { duration: warningDuration })
        : t('Digital Wellbeing.Shorts limit almost reached', { duration: warningDuration }),
      icon: ['fas', 'clock'],
      important: true,
    })
  } else if (status === 'reached' && previous !== undefined) {
    // Starting the app over a limit only blocks the next playback.
    if (store.getters.getDailyLimitAction === 'remind') {
      showToast({ message: limitTitle(kind), icon: ['fas', 'clock'], important: true })
    } else if (store.getters.getDailyLimitAction === 'fit') {
      // The playing video finishes and then shows the prompt; playback without an end pauses now.
      if (isPlaying.value) store.commit('requestWellbeingPause', { shortsOnly: kind === 'shorts', untilEnd: kind })
    } else if (isPlaying.value) {
      store.commit('requestWellbeingPause', { shortsOnly: kind === 'shorts' })
      store.commit('showWellbeingPrompt', kind)
    }
  }
}
watch(watchStatus, (status, previous) => handleLimitStatus('watch', status, previous), { immediate: true })
watch(shortsStatus, (status, previous) => handleLimitStatus('shorts', status, previous), { immediate: true })

const breakDue = computed(() => {
  const interval = store.getters.getBreakReminderInterval
  return interval > 0 && wellbeing.value.sessionSeconds >= interval * 60
})
watch(() => breakDue.value && prompt.value === null, due => {
  if (!due) return
  store.commit('resetWellbeingSession')
  if (store.getters.getBreakReminderAction === 'remind') {
    showToast({ message: t('Digital Wellbeing.Time to take a break'), icon: ['fas', 'clock'], important: true })
    return
  }
  store.commit('requestWellbeingPause')
  store.commit('showWellbeingPrompt', 'break')
})

// Immediate, so starting the app during bedtime reminds right away.
watch(() => bedtimeDue.value && !bedtimeWaiting.value && prompt.value === null, show => {
  if (!show) return
  store.commit('requestWellbeingPause')
  store.commit('showWellbeingPrompt', 'bedtime')
}, { immediate: true })

/** @param {'watch' | 'shorts'} kind */
function limitTitle(kind) {
  return kind === 'watch'
    ? t('Digital Wellbeing.Daily watch time limit reached')
    : t('Digital Wellbeing.Daily Shorts limit reached')
}

/** @param {number} seconds */
function formatSeconds(seconds) {
  return formatWholeMinutes(t, Math.max(1, Math.round(seconds / 60)))
}

function formatTimeOfDay(minutes) {
  const date = new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60)
  return formatTime(date, locale.value, store.getters.getTimeFormat, { timeStyle: 'short' })
}

const promptContent = computed(() => {
  const ok = { label: t('Ok'), value: 'ok', icon: ['fas', 'check'] }
  switch (prompt.value) {
    case 'watch':
    case 'shorts': {
      const kind = prompt.value
      const neededSeconds = wellbeing.value.promptSeconds
      const ignore = { label: t('Digital Wellbeing.Ignore for Today'), value: 'ignore', icon: ['fas', 'eye-slash'] }
      // A video that would run past the limit, which is not reached yet
      if (neededSeconds !== null) {
        return {
          title: kind === 'watch'
            ? t('Digital Wellbeing.Not enough watch time left')
            : t('Digital Wellbeing.Not enough Shorts time left'),
          message: t('Digital Wellbeing.Video needs more time', {
            needed: formatDurationAsTimestamp(Math.ceil(neededSeconds)),
            left: formatDurationAsTimestamp(Math.max(0, remainingSeconds(kind, 'ok'))),
          }),
          options: store.getters.getSettingsPassword
            ? [ok]
            : [ok, { label: t('Digital Wellbeing.Allow This Video'), value: 'allow', icon: ['fas', 'circle-play'] }, ignore],
        }
      }
      return {
        title: limitTitle(kind),
        message: kind === 'watch'
          ? t('Digital Wellbeing.Watched today', { duration: formatSeconds(watchSeconds.value) })
          : t('Digital Wellbeing.Shorts watched today', { duration: formatSeconds(shortsSeconds.value) }),
        // With a settings password, only the password-protected settings can raise a limit.
        options: store.getters.getSettingsPassword
          ? [ok]
          : [ok, { label: t('Digital Wellbeing.15 More Minutes'), value: 'extend', icon: ['fas', 'plus'] }, ignore],
      }
    }
    case 'break':
      return {
        title: t('Digital Wellbeing.Time to take a break'),
        message: t('Digital Wellbeing.Watching for', {
          duration: formatWholeMinutes(t, store.getters.getBreakReminderInterval),
        }),
        options: [ok],
      }
    case 'bedtime':
      return {
        title: t('Digital Wellbeing.Time for bed'),
        message: t('Digital Wellbeing.Bedtime started at', { time: formatTimeOfDay(bedtimeStart.value ?? 0) }),
        options: [
          ok,
          { label: t('Digital Wellbeing.Remind Me in 10 Minutes'), value: 'snooze', icon: ['fas', 'clock'] },
          { label: t('Digital Wellbeing.Skip Tonight'), value: 'skip', icon: ['fas', 'eye-slash'] },
        ],
      }
    default:
      return { title: '', message: '', options: [] }
  }
})

/** @param {string | null} value */
function handlePromptAnswer(value) {
  const kind = prompt.value
  const neededSeconds = wellbeing.value.promptSeconds
  store.commit('showWellbeingPrompt', null)

  if (kind === 'watch' || kind === 'shorts') {
    if (value === 'extend') {
      store.dispatch('extendWellbeingLimit', { kind, extraSeconds: Math.max(0, usedSeconds(kind) - limitSeconds(kind)) + LIMIT_EXTENSION_SECONDS })
    } else if (value === 'allow' && neededSeconds !== null) {
      // Leaves exactly the time the video needs
      const extraSeconds = Math.ceil(usedSeconds(kind) + neededSeconds - limitSeconds(kind))
      store.dispatch('extendWellbeingLimit', { kind, extraSeconds: Math.max(wellbeing.value.day.extraSeconds[kind], extraSeconds) })
    } else if (value === 'ignore') {
      store.dispatch('extendWellbeingLimit', { kind, ignore: true })
    }
  } else if (kind === 'bedtime') {
    if (value === 'snooze') {
      store.commit('snoozeWellbeingBedtime', Date.now() + BEDTIME_SNOOZE_MS)
    } else if (value === 'skip' && bedtimeNight.value) {
      store.dispatch('skipBedtime', bedtimeNight.value)
    } else if (bedtimeNight.value) {
      store.dispatch('dismissBedtime', bedtimeNight.value)
    }
  }
}
</script>
