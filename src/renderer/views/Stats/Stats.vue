<template>
  <div>
    <FtCard class="statsPage">
      <div class="statsHeader">
        <h2 class="pageTitle">
          <FtIcon
            :icon="['fas', 'chart-line']"
            class="headingIcon"
          />
          {{ t('Stats.Stats') }}
        </h2>

        <div
          v-if="syncStatsVisible"
          ref="deviceSegments"
          v-overlay-scrollbars
          class="deviceSegments"
          :class="{ fadeLeft: deviceFadeLeft, fadeRight: deviceFadeRight }"
          role="group"
          :aria-label="t('Settings.Sync Settings.Devices')"
          @scroll.passive="updateDeviceSegmentFades"
        >
          <div
            ref="deviceSegmentTrack"
            class="deviceSegmentTrack"
          >
            <span
              class="deviceSegmentIndicator"
              :style="deviceSegmentIndicatorStyle"
              aria-hidden="true"
              @transitionend="updateDeviceSegmentLayout"
            />
            <button
              v-for="(value, index) in deviceValues"
              :key="value"
              type="button"
              class="deviceSegment"
              :aria-pressed="selectedDevice === value"
              @click="selectedDevice = value"
            >
              <FtIcon
                :icon="deviceIcons[index]"
                class="deviceSegmentIcon"
              />
              {{ deviceNames[index] }}
            </button>
          </div>
        </div>
      </div>

      <section
        class="summaryGrid"
        :aria-label="t('Stats.Watch time summary')"
      >
        <article
          v-for="summary in summaries"
          :key="summary.label"
          class="summaryCard"
        >
          <span
            class="summaryIcon"
            aria-hidden="true"
          >
            <FtIcon :icon="summary.icon" />
          </span>
          <span class="summaryLabel">{{ summary.label }}</span>
          <strong>{{ formatDuration(summary.seconds) }}</strong>
          <span class="summaryHint">{{ summary.hint }}</span>
        </article>
      </section>

      <section class="chartGrid">
        <article class="chartCard dailyChartCard">
          <div class="chartHeading wrappingHeading">
            <div>
              <p class="eyebrow">
                {{ periodEyebrow }}
              </p>
              <h2>{{ rangeLabel }}</h2>
            </div>
            <div class="headingActions">
              <FtSelect
                class="headingSelect"
                :placeholder="t('Stats.Period')"
                size-to-content
                :value="selectedRange"
                :select-names="rangeNames"
                :select-values="WATCH_STATS_RANGES"
                :icon="['fas', 'calendar-days']"
                @change="selectedRange = $event"
              />
              <span class="chartScale">
                {{ t('Stats.Highest', { duration: formatDuration(periodMaximum) }) }}
              </span>
            </div>
          </div>

          <div
            v-if="hasData"
            class="lineChart"
            :class="{ dense: periodChart.data.length > DENSE_POINTS }"
            :style="{ '--point-delay': `${Math.min(20, 280 / (periodChart.data.length - 1))}ms` }"
            role="group"
            :aria-label="t('Stats.Period chart aria', { period: rangeLabel })"
          >
            <div class="lineChartPlot">
              <svg
                viewBox="0 0 700 220"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient
                    id="watchTimeArea"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop
                      offset="0%"
                      stop-color="var(--primary-color)"
                      stop-opacity="0.38"
                    />
                    <stop
                      offset="100%"
                      stop-color="var(--primary-color)"
                      stop-opacity="0"
                    />
                  </linearGradient>
                </defs>
                <line
                  v-for="gridY in [30, 83, 136, 190]"
                  :key="gridY"
                  x1="10"
                  :y1="gridY"
                  x2="690"
                  :y2="gridY"
                  class="gridLine"
                />
                <path
                  :d="periodChart.area"
                  class="chartArea"
                />
                <path
                  :d="periodChart.line"
                  class="chartLine"
                />
              </svg>
              <!-- One point takes focus, and the arrow keys move between them. -->
              <button
                v-for="(point, index) in periodChart.data"
                :key="point.date"
                type="button"
                class="chartPoint"
                :class="{
                  current: index === periodChart.data.length - 1,
                  tooltipStart: point.x < 105,
                  tooltipEnd: point.x > 595,
                  tooltipBelow: point.y < 70,
                }"
                :style="{
                  '--point-index': index,
                  insetInlineStart: `${(point.x / 700) * 100}%`,
                  insetBlockStart: `${(point.y / 220) * 100}%`,
                }"
                :tabindex="index === focusedPointIndex ? 0 : -1"
                :aria-label="formatDataLabel(point.fullLabel, point.seconds, point.channels)"
                @focus="focusedPointIndex = index"
                @keydown="handlePointKeydown($event, index)"
              >
                <span
                  class="chartTooltip"
                  role="tooltip"
                >
                  <strong>{{ point.fullLabel }}</strong>
                  <span>{{ formatDuration(point.seconds) }}</span>
                  <span
                    v-for="channel in point.channels"
                    :key="channel.id"
                    class="tooltipChannel"
                  >
                    <span dir="auto">{{ channel.name }}</span>
                    {{ formatDuration(channel.seconds) }}
                  </span>
                </span>
              </button>
            </div>
            <div
              class="dailyLabels"
              :style="{ '--label-count': periodChart.data.length }"
              aria-hidden="true"
            >
              <span
                v-for="(point, index) in periodChart.data"
                :key="point.date"
                :class="{
                  currentLabel: index === periodChart.data.length - 1,
                  hiddenLabel: (periodChart.data.length - 1 - index) % (labelStep * 2) !== 0,
                }"
              >
                {{ (periodChart.data.length - 1 - index) % labelStep === 0 ? point.label : '' }}
              </span>
            </div>
          </div>
          <p
            v-else
            class="emptyState"
          >
            {{ t('Stats.No data') }}
          </p>
        </article>

        <article class="chartCard weeklyChartCard">
          <div class="chartHeading">
            <div>
              <p class="eyebrow">
                {{ t('Stats.Week by week') }}
              </p>
              <h2>{{ t('Stats.Last 8 weeks') }}</h2>
            </div>
            <span class="chartScale">
              {{ t('Stats.Highest', { duration: formatDuration(weeklyMaximum) }) }}
            </span>
          </div>

          <div
            class="barChart"
            role="group"
            :aria-label="t('Stats.Weekly chart aria')"
          >
            <div
              v-for="(week, index) in weeklyData"
              :key="week.date"
              class="barColumn"
              :class="{ current: index === weeklyData.length - 1 }"
            >
              <button
                type="button"
                class="barTarget"
                :class="{
                  tooltipStart: index === 0,
                  tooltipEnd: index === weeklyData.length - 1,
                  tooltipBelow: week.percentage > 75,
                }"
                :style="{ '--bar-height': `${week.percentage}%` }"
                :aria-label="formatDataLabel(week.fullLabel, week.seconds, week.channels)"
              >
                <span class="barTrack">
                  <span class="bar" />
                </span>
                <span
                  class="chartTooltip"
                  role="tooltip"
                >
                  <strong>{{ week.fullLabel }}</strong>
                  <span>{{ formatDuration(week.seconds) }}</span>
                  <span
                    v-for="channel in week.channels"
                    :key="channel.id"
                    class="tooltipChannel"
                  >
                    <span dir="auto">{{ channel.name }}</span>
                    {{ formatDuration(channel.seconds) }}
                  </span>
                </span>
              </button>
              <span>{{ week.label }}</span>
            </div>
          </div>
        </article>
      </section>

      <StatsBreakdown
        :channels-by-date="periodChannelsByDate"
        :total-seconds="periodSeconds"
        :period-label="rangeLabel"
        :format-duration="formatDuration"
      />

      <footer class="statsFooter">
        <p
          v-if="hasHistoricalEstimate && isLocalDeviceSelected"
          class="estimateNote"
        >
          {{ t('Stats.Estimate note') }}
        </p>
        <div class="statsActions">
          <FtButton
            v-if="syncStatsVisible && selectedOtherDevice"
            :label="t('Stats.Replace old device')"
            :icon="['fas', 'devices']"
            @click="repairSource = selectedOtherDevice"
          />
          <FtButton
            v-if="hasHistoricalEstimate && isLocalDeviceSelected"
            type="button"
            class="adjustEstimateButton"
            @click="openHistoricalAdjustment"
          >
            <FtIcon
              :icon="['fas', 'clock-rotate-left']"
            />
            {{ t('Stats.Adjust imported watch time') }}
          </FtButton>
          <FtButton
            v-if="isLocalDeviceSelected"
            type="button"
            theme="destructive"
            class="resetStatsButton"
            :label="t('Stats.Reset statistics')"
            :icon="['fas', 'trash']"
            @click="showResetPrompt = true"
          />
        </div>
      </footer>
      <FtPrompt
        v-if="showResetPrompt"
        autosize
        :label="t('Stats.Reset statistics')"
        :extra-labels="[t('Stats.Reset confirmation')]"
        :option-names="resetPromptNames"
        :option-values="RESET_PROMPT_VALUES"
        :option-icons="[['fas', 'trash'], ['fas', 'xmark']]"
        is-first-option-destructive
        @click="handleResetStats"
      />
      <FtPrompt
        v-if="showHistoricalAdjustment"
        :label="t('Stats.Imported watch time')"
        autosize
        @click="showHistoricalAdjustment = false"
      >
        <div class="historicalAdjustment">
          <p>{{ t('Stats.Imported watch time explanation') }}</p>
          <FtSelect
            :placeholder="t('Stats.Playback speed')"
            :value="selectedPlaybackSpeed"
            :select-names="playbackSpeedNames"
            :select-values="playbackSpeedValues"
            :icon="['fas', 'gauge-high']"
            @change="selectedPlaybackSpeed = $event"
          />
          <p class="channelSpeedNote">
            {{ t('Stats.Channel speed note') }}
          </p>
          <div class="adjustmentActions">
            <FtButton
              :label="t('Stats.Apply playback speed')"
              :icon="['fas', 'check']"
              @click="applyHistoricalAdjustment"
            />
            <FtButton
              :label="t('Cancel')"
              :icon="['fas', 'xmark']"
              background-color="var(--secondary-card-bg-color)"
              text-color="var(--primary-text-color)"
              @click="showHistoricalAdjustment = false"
            />
          </div>
        </div>
      </FtPrompt>
      <StatsDeviceRepair
        v-if="repairSource && syncStatsVisible"
        :source="repairSource"
        :format-duration="formatDuration"
        @close="repairSource = null"
        @replaced="repairSource = null; selectedDevice = 'local'"
      />
    </FtCard>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import FtCard from '../../components/ft-card/ft-card.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtPrompt from '../../components/FtPrompt/FtPrompt.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import StatsBreakdown from './StatsBreakdown.vue'
import StatsDeviceRepair from './StatsDeviceRepair.vue'
import store from '../../store'
import { showToast } from '../../helpers/utils'
import { parseChannelPreferences } from '../../helpers/channel-preferences'
import { formatDate, getLocalesWithFallback } from '../../helpers/dateFormat'
import { useToday } from '../../composables/useToday'
import { containsWatchStatsDevice, syncedWatchStatsAvailable, watchChannelsForDevice, watchSecondsForDevice } from '../../helpers/sync-watch-stats'
import { WATCH_STATS_RANGES, currentWeekWatchSeconds, fromDateKey, startOfWeek as startOfWeekOn, toDateKey, watchStatsBucketKey, watchStatsPeriod } from '../../helpers/watchStatsPeriods'
import { clampOverlayScrollLeft } from '../../helpers/overlayScrollbars'
import { formatWatchDuration, formatWholeMinutes as formatMinutes } from '../../helpers/digitalWellbeing'
import { getCurrentSyncServerDeviceInfo, getSyncServerDeviceIcon } from '../../helpers/sync-server-sessions'

const { locale, t } = useI18n()
const router = useRouter()

const DAY_SECONDS = 24 * 60 * 60
const RESET_PROMPT_VALUES = ['reset', 'cancel']
// Denser charts show only the dot of the current point until another is pointed at.
const DENSE_POINTS = 31
const TOOLTIP_CHANNELS = 3

const localSecondsByDate = computed(() => store.getters.getWatchSecondsByDate)
const localChannelsByDate = computed(() => store.getters.getWatchChannelsByDate)
const syncedDevices = computed(() => store.getters.getSyncedWatchStats)
const currentDeviceId = computed(() => store.getters.getSyncServerDeviceId)
const currentDeviceName = computed(() => store.getters.getSyncServerDeviceName)
const currentDevicePlatform = ref('')
const syncStatsVisible = computed(() => syncedWatchStatsAvailable(store.getters))
const selectedDevice = ref('all')
const deviceSegments = useTemplateRef('deviceSegments')
const deviceSegmentTrack = useTemplateRef('deviceSegmentTrack')
const deviceSegmentIndicatorStyle = ref({})
const deviceFadeLeft = ref(false)
const deviceFadeRight = ref(false)
const otherDevices = computed(() => syncedDevices.value.filter(device => !containsWatchStatsDevice(device, currentDeviceId.value)))
const selectedOtherDevice = computed(() => otherDevices.value.find(device => device.deviceId === selectedDevice.value))
const repairSource = ref(null)
const deviceValues = computed(() => ['all', 'local', ...otherDevices.value.map(device => device.deviceId)])
const deviceNames = computed(() => [
  t('Stats.All devices'),
  currentDeviceName.value || t('Settings.Sync Settings.This Device'),
  ...otherDevices.value.map(device => device.deviceName || device.deviceId),
])
const iconForDevice = platform => platform ? getSyncServerDeviceIcon(platform) : ['fas', 'devices']
const deviceIcons = computed(() => [
  ['fas', 'devices'],
  iconForDevice(currentDevicePlatform.value),
  ...otherDevices.value.map(device => iconForDevice(device.platform)),
])
const isLocalDeviceSelected = computed(() => !syncStatsVisible.value || selectedDevice.value === 'local')
const watchSecondsByDate = computed(() => {
  if (!syncStatsVisible.value) return localSecondsByDate.value
  return watchSecondsForDevice(
    localSecondsByDate.value,
    syncedDevices.value,
    currentDeviceId.value,
    selectedDevice.value,
    store.getters.getActiveWatchStatsReset
  )
})
const watchChannelsByDate = computed(() => {
  if (!syncStatsVisible.value) return localChannelsByDate.value
  return watchChannelsForDevice(
    localChannelsByDate.value,
    syncedDevices.value,
    currentDeviceId.value,
    selectedDevice.value,
    store.getters.getActiveWatchStatsReset
  )
})
const hasData = computed(() => Object.values(watchSecondsByDate.value).some(seconds => seconds > 0))
const hasHistoricalEstimate = computed(() => store.getters.getHasHistoricalWatchTimeEstimate)
const historicalPlaybackSpeed = computed(() => store.getters.getHistoricalWatchTimePlaybackSpeed)
const defaultPlaybackSpeed = computed(() => store.getters.getDefaultPlayback)
const channelPlaybackSpeeds = computed(() => store.getters.getChannelPlaybackSpeeds)
const playbackSpeedInterval = computed(() => store.getters.getVideoPlaybackRateInterval)
const maximumPlaybackSpeed = computed(() => store.getters.getMaxVideoPlaybackRate)
const statsWeekStartsOn = computed(() => Number(store.getters.getStatsWeekStartsOn))
const dateFormat = computed(() => store.getters.getDateFormat)
const watchStatsVisible = computed(() => {
  return store.getters.getRememberHistory && store.getters.getEnableWatchStats
})
const showResetPrompt = ref(false)
const showHistoricalAdjustment = ref(false)
const selectedPlaybackSpeed = ref('1')
const hasShownHistoricalAdjustment = ref(false)
const statsPageMounted = ref(false)
const resetPromptNames = computed(() => [t('Stats.Reset'), t('Cancel')])

watch(isLocalDeviceSelected, localSelected => {
  if (localSelected) return
  showResetPrompt.value = false
  showHistoricalAdjustment.value = false
})

const playbackSpeedValues = computed(() => {
  const speeds = []
  const interval = Math.max(Number(playbackSpeedInterval.value), 0.05)
  const maximum = maximumPlaybackSpeed.value
  for (let step = 1; Number((step * interval).toFixed(2)) < maximum; step++) {
    speeds.push(Number((step * interval).toFixed(2)))
  }
  // The maximum can lie between the interval's steps.
  speeds.push(maximum)

  const selectedSpeed = Number(selectedPlaybackSpeed.value)
  if (Number.isFinite(selectedSpeed) && !speeds.includes(selectedSpeed)) {
    speeds.push(selectedSpeed)
    speeds.sort((a, b) => a - b)
  }

  return speeds.map(String)
})
const playbackSpeedNames = computed(() => playbackSpeedValues.value.map(speed => `${speed}×`))

watch(watchStatsVisible, (visible) => {
  if (!visible) {
    router.replace('/history')
  }
}, { immediate: true })

watch(deviceValues, values => {
  if (!values.includes(selectedDevice.value)) selectedDevice.value = 'all'
})

function updateDeviceSegmentFades() {
  const element = deviceSegments.value
  if (!element) return
  const offset = Math.abs(element.scrollLeft)
  const remaining = element.scrollWidth - element.clientWidth - offset
  const rtl = getComputedStyle(element).direction === 'rtl'
  // Fractional scroll boundaries are valid at non-100% UI scales.
  deviceFadeLeft.value = (rtl ? remaining : offset) > 1
  deviceFadeRight.value = (rtl ? offset : remaining) > 1
}

async function updateDeviceSegmentLayout() {
  if (deviceSegments.value && deviceSegmentTrack.value) {
    const track = deviceSegmentTrack.value
    const selected = track.querySelector('[aria-pressed="true"]')
    if (!selected) return
    const trackBounds = track.getBoundingClientRect()
    const selectedBounds = selected.getBoundingClientRect()
    const style = getComputedStyle(track)
    const offset = style.direction === 'rtl'
      ? trackBounds.right - selectedBounds.right
      : selectedBounds.left - trackBounds.left
    deviceSegmentIndicatorStyle.value = {
      insetInlineStart: `${offset - Number.parseFloat(style.borderInlineStartWidth)}px`,
      inlineSize: `${selectedBounds.width}px`,
    }
    // Apply the new indicator bounds before measuring the shortened range.
    // Animated bounds are clamped again when their transition finishes.
    await nextTick()
    if (!deviceSegments.value || !deviceSegmentTrack.value) return
    clampOverlayScrollLeft(deviceSegments.value, deviceSegmentTrack.value)
    updateDeviceSegmentFades()
  }
}

watch([deviceValues, deviceNames, selectedDevice], () => nextTick(updateDeviceSegmentLayout), { flush: 'post' })

let deviceSegmentsResizeObserver = null
watch(syncStatsVisible, async visible => {
  deviceSegmentsResizeObserver?.disconnect()
  if (!visible || typeof ResizeObserver !== 'function') return
  await nextTick()
  if (!deviceSegments.value || !deviceSegmentTrack.value) return
  deviceSegmentsResizeObserver = new ResizeObserver(entries => {
    // A hidden page reports both at 0×0, which would collapse the indicator.
    if (entries.every(({ contentRect }) => contentRect.width === 0 && contentRect.height === 0)) return
    updateDeviceSegmentLayout()
  })
  deviceSegmentsResizeObserver.observe(deviceSegments.value)
  deviceSegmentsResizeObserver.observe(deviceSegmentTrack.value)
}, { immediate: true, flush: 'post' })

onBeforeUnmount(() => deviceSegmentsResizeObserver?.disconnect())

watch([hasHistoricalEstimate, historicalPlaybackSpeed, isLocalDeviceSelected], maybeOpenHistoricalAdjustment)

onMounted(() => {
  statsPageMounted.value = true
  maybeOpenHistoricalAdjustment()
  getCurrentSyncServerDeviceInfo().then(info => { currentDevicePlatform.value = info.platform })
})

function maybeOpenHistoricalAdjustment() {
  if (!statsPageMounted.value ||
    !isLocalDeviceSelected.value ||
    !hasHistoricalEstimate.value ||
    historicalPlaybackSpeed.value !== null ||
    hasShownHistoricalAdjustment.value) {
    return
  }

  hasShownHistoricalAdjustment.value = true
  openHistoricalAdjustment()
}

function openHistoricalAdjustment() {
  selectedPlaybackSpeed.value = String(historicalPlaybackSpeed.value ?? defaultPlaybackSpeed.value)
  showHistoricalAdjustment.value = true
}

async function applyHistoricalAdjustment() {
  if (!isLocalDeviceSelected.value) return
  const adjusted = await store.dispatch('adjustHistoricalWatchTime', {
    defaultSpeed: Number(selectedPlaybackSpeed.value),
    channelPlaybackSpeeds: parseChannelPreferences(channelPlaybackSpeeds.value, 'channelPlaybackSpeeds'),
  })
  if (!adjusted) { return }

  showHistoricalAdjustment.value = false
  showToast({ message: t('Stats.Imported watch time adjusted'), icon: ['fas', 'chart-line'] })
}

/**
 * @param {'reset' | 'cancel' | null} option
 */
async function handleResetStats(option) {
  showResetPrompt.value = false
  if (option !== 'reset' || !isLocalDeviceSelected.value) { return }

  await store.dispatch('clearWatchStats')
  showToast({ message: t('Stats.Reset success'), icon: ['fas', 'arrow-rotate-left'] })
}

function startOfWeek(date) {
  return startOfWeekOn(date, statsWeekStartsOn.value)
}

function formatDuration(seconds) {
  return formatWatchDuration(t, seconds)
}

function formatWholeMinutes(totalMinutes) {
  return formatMinutes(t, totalMinutes)
}

/**
 * @param {string} label
 * @param {number} seconds
 * @param {{ name: string, seconds: number }[]} [channels]
 */
function formatDataLabel(label, seconds, channels = []) {
  return [`${label}: ${formatDuration(seconds)}`, ...channels.map(channel => `${channel.name}: ${formatDuration(channel.seconds)}`)].join(', ')
}

const totalSeconds = computed(() => {
  return Object.values(watchSecondsByDate.value).reduce((total, seconds) => total + seconds, 0)
})

const today = useToday()
const todaySeconds = computed(() => watchSecondsByDate.value[toDateKey(today.value)] ?? 0)

const currentWeekSeconds = computed(() => currentWeekWatchSeconds(watchSecondsByDate.value, statsWeekStartsOn.value, today.value))

const dailyAverageSeconds = computed(() => {
  let firstDate = null
  for (const date of Object.keys(watchSecondsByDate.value)) {
    if (firstDate === null || date < firstDate) firstDate = date
  }
  if (firstDate === null) { return 0 }

  const firstDay = fromDateKey(firstDate)
  const firstDayUtc = Date.UTC(firstDay.getFullYear(), firstDay.getMonth(), firstDay.getDate())
  const todayUtc = Date.UTC(today.value.getFullYear(), today.value.getMonth(), today.value.getDate())
  const elapsedDays = Math.round((todayUtc - firstDayUtc) / (DAY_SECONDS * 1000)) + 1
  return totalSeconds.value / Math.max(elapsedDays, 1)
})

const todayHint = computed(() => {
  const limitMinutes = store.getters.getDailyWatchTimeLimit
  const { date, extraSeconds, ignored, unrecordedSeconds } = store.getters.getWellbeing.day
  // Other device selections would not match the devices the limit counts.
  const limitDevices = store.getters.getDailyWatchTimeLimitDevices
  if (limitMinutes === 0 || ignored.watch || (syncStatsVisible.value && selectedDevice.value !== limitDevices)) {
    return t('Stats.So far today')
  }
  // Match the playback limit, which also counts time the statistics did not record.
  const remaining = limitMinutes * 60 + extraSeconds.watch - (watchSecondsByDate.value[date] ?? 0) - unrecordedSeconds
  return remaining > 0
    ? t('Stats.Left of daily limit', { duration: formatDuration(remaining), limit: formatWholeMinutes(limitMinutes) })
    : t('Stats.Daily limit reached', { limit: formatWholeMinutes(limitMinutes) })
})

const summaries = computed(() => [
  {
    label: t('Stats.Today'),
    seconds: todaySeconds.value,
    hint: todayHint.value,
    icon: ['fas', 'calendar-day'],
  },
  {
    label: t('Stats.This week'),
    seconds: currentWeekSeconds.value,
    hint: t('Stats.Since', {
      day: new Intl.DateTimeFormat(getLocalesWithFallback(locale.value), { weekday: 'long' }).format(startOfWeek(today.value)),
    }),
    icon: ['fas', 'calendar-days'],
  },
  {
    label: t('Stats.Total watch time'),
    seconds: totalSeconds.value,
    hint: t('Stats.All recorded time'),
    icon: ['fas', 'clock'],
  },
  {
    label: t('Stats.Daily average'),
    seconds: dailyAverageSeconds.value,
    hint: t('Stats.Per calendar day'),
    icon: ['fas', 'gauge'],
  },
])

const selectedRange = ref('14')
const rangeNames = computed(() => [
  t('Stats.Last 7 days'),
  t('Stats.Last 14 days'),
  t('Stats.Last 30 days'),
  t('Stats.Last 90 days'),
  t('Stats.Last 12 months'),
  t('Stats.All time'),
])
const rangeLabel = computed(() => rangeNames.value[WATCH_STATS_RANGES.indexOf(selectedRange.value)])
const period = computed(() => watchStatsPeriod(selectedRange.value, Object.keys(watchSecondsByDate.value), statsWeekStartsOn.value, today.value))
const periodEyebrow = computed(() => ({
  day: t('Stats.Day by day'),
  week: t('Stats.Week by week'),
  month: t('Stats.Month by month'),
})[period.value.unit])

/**
 * @param {Record<string, unknown>} byDate
 * @param {string} [startKey]
 */
function inPeriod(byDate, startKey = period.value.startKey) {
  return Object.fromEntries(Object.entries(byDate).filter(([date]) => date >= startKey))
}

const periodChannelsByDate = computed(() => inPeriod(watchChannelsByDate.value))
const periodSeconds = computed(() => Object.values(inPeriod(watchSecondsByDate.value)).reduce((total, seconds) => total + seconds, 0))

/**
 * The channels watched most in each bucket of the given days.
 * @param {Record<string, import('../../helpers/watchStatsChannels').ChannelWatchTime[]>} channelsByDate
 * @param {(date: string) => string} bucketKey
 */
function topChannelsByBucket(channelsByDate, bucketKey) {
  const buckets = new Map()
  for (const [date, channels] of Object.entries(channelsByDate)) {
    const key = bucketKey(date)
    const totals = buckets.get(key) ?? new Map()
    buckets.set(key, totals)
    for (const channel of channels) {
      const total = totals.get(channel.id) ?? { id: channel.id, name: '', seconds: 0 }
      total.name = channel.name || total.name
      total.seconds += channel.seconds
      totals.set(channel.id, total)
    }
  }
  return new Map([...buckets].map(([key, totals]) => [key, [...totals.values()]
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, TOOLTIP_CHANNELS)
    .map(channel => ({ ...channel, name: channel.name || t('Stats.Unknown channel') }))]))
}

/**
 * Two weeks of weekdays only fit with two or three letters each. In some
 * languages these are the same for most days, such as the article in Arabic,
 * so this takes the shortest form that tells the most days apart.
 * @returns {(date: Date) => string}
 */
function weekdayLabelFormatter() {
  const locales = getLocalesWithFallback(locale.value)
  const { format } = new Intl.DateTimeFormat(locales, { weekday: 'short' })
  const forms = [
    date => format(date).slice(0, 2),
    date => format(date).slice(0, 3),
    new Intl.DateTimeFormat(locales, { weekday: 'narrow' }).format,
  ]
  const week = Array.from({ length: 7 }, (_, day) => new Date(2026, 0, 4 + day))
  const distinctDays = form => new Set(week.map(date => form(date))).size
  return forms.reduce((best, form) => distinctDays(form) > distinctDays(best) ? form : best)
}

const periodData = computed(() => {
  const { buckets, unit } = period.value
  const weekStartsOn = statsWeekStartsOn.value
  const bucketKey = date => watchStatsBucketKey(date, unit, weekStartsOn)
  const seconds = new Map()
  const { chartStartKey } = period.value
  for (const [date, value] of Object.entries(inPeriod(watchSecondsByDate.value, chartStartKey))) {
    seconds.set(bucketKey(date), (seconds.get(bucketKey(date)) ?? 0) + value)
  }
  const channels = topChannelsByBucket(inPeriod(watchChannelsByDate.value, chartStartKey), bucketKey)
  const formatLabel = unit === 'day' && buckets.length <= 14
    ? weekdayLabelFormatter()
    : new Intl.DateTimeFormat(getLocalesWithFallback(locale.value), unit === 'month' ? { month: 'short' } : { month: 'short', day: 'numeric' }).format
  const monthFormatter = new Intl.DateTimeFormat(getLocalesWithFallback(locale.value), { month: 'long', year: 'numeric' })

  return buckets.map(({ key, start }) => {
    const date = formatDate(start, locale.value, dateFormat.value, { dateStyle: 'medium' })
    return {
      date: key,
      label: formatLabel(start),
      fullLabel: unit === 'day' ? date : unit === 'week' ? t('Stats.Week of', { date }) : monthFormatter.format(start),
      seconds: seconds.get(key) ?? 0,
      channels: channels.get(key) ?? [],
    }
  })
})

// About fourteen labels fit below the chart
const labelStep = computed(() => Math.ceil(periodData.value.length / 14))

const periodMaximum = computed(() => Math.max(...periodData.value.map(point => point.seconds), 0))

const periodChart = computed(() => {
  const maximum = periodMaximum.value || 1
  const step = 680 / Math.max(periodData.value.length - 1, 1)
  const data = periodData.value.map((point, index) => ({
    ...point,
    x: 10 + index * step,
    y: 190 - (point.seconds / maximum) * 160,
  }))
  const line = smoothPath(data)

  return { area: `${line} L ${data.at(-1).x} 190 L 10 190 Z`, data, line }
})

const focusedPointIndex = ref(-1)
watch(() => periodChart.value.data.length, length => { focusedPointIndex.value = length - 1 }, { immediate: true })

/**
 * @param {KeyboardEvent} event
 * @param {number} index
 */
function handlePointKeydown(event, index) {
  // Alt+Left and Alt+Right navigate back and forward
  if (event.altKey) return
  const last = periodChart.value.data.length - 1
  const forward = getComputedStyle(event.currentTarget).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
  const target = {
    [forward]: index + 1,
    [forward === 'ArrowRight' ? 'ArrowLeft' : 'ArrowRight']: index - 1,
    Home: 0,
    End: last,
  }[event.key]
  if (target === undefined) return
  event.preventDefault()
  focusedPointIndex.value = Math.min(Math.max(target, 0), last)
  // Template refs of a list do not keep its order.
  event.currentTarget.parentElement.querySelectorAll('.chartPoint')[focusedPointIndex.value]?.focus()
}

/**
 * Draws a monotone cubic curve through evenly spaced points, so the line
 * stays smooth without overshooting a value or dipping below zero.
 * @param {{ x: number, y: number }[]} points
 */
function smoothPath(points) {
  const step = points[1].x - points[0].x
  const slopes = points.slice(1).map((point, index) => (point.y - points[index].y) / step)
  const tangents = points.map((_, index) => {
    if (index === 0) { return slopes[0] }
    if (index === points.length - 1) { return slopes[index - 1] }
    return slopes[index - 1] * slopes[index] <= 0 ? 0 : (slopes[index - 1] + slopes[index]) / 2
  })

  // Fritsch-Carlson: limit the tangents so each segment stays monotone.
  slopes.forEach((slope, index) => {
    if (slope === 0) {
      tangents[index] = 0
      tangents[index + 1] = 0
      return
    }
    const before = tangents[index] / slope
    const after = tangents[index + 1] / slope
    const magnitude = before ** 2 + after ** 2
    if (magnitude > 9) {
      const scale = 3 / Math.sqrt(magnitude)
      tangents[index] = scale * before * slope
      tangents[index + 1] = scale * after * slope
    }
  })

  return points.reduce((path, point, index) => {
    if (index === 0) { return `M ${point.x} ${point.y}` }
    const previous = points[index - 1]
    const third = step / 3
    return `${path} C ${previous.x + third} ${previous.y + tangents[index - 1] * third}, ${point.x - third} ${point.y - tangents[index] * third}, ${point.x} ${point.y}`
  }, '')
}

const weeklyTotals = computed(() => {
  const labelFormatter = new Intl.DateTimeFormat(getLocalesWithFallback(locale.value), { month: 'short', day: 'numeric' })
  const currentWeek = startOfWeek(today.value)
  const weeks = Array.from({ length: 8 }, (_, index) => {
    const date = new Date(currentWeek)
    date.setDate(date.getDate() - (7 - index) * 7)
    return {
      date: toDateKey(date),
      label: labelFormatter.format(date),
      fullLabel: formatDate(date, locale.value, dateFormat.value, { dateStyle: 'medium' }),
      seconds: 0,
    }
  })

  const oldestWeekKey = weeks[0].date
  const weeksByDate = new Map(weeks.map(week => [week.date, week]))
  const weekStartsOn = statsWeekStartsOn.value
  for (const [date, seconds] of Object.entries(watchSecondsByDate.value)) {
    if (date < oldestWeekKey) continue
    const week = weeksByDate.get(watchStatsBucketKey(date, 'week', weekStartsOn))
    if (week) { week.seconds += seconds }
  }

  const recentChannels = inPeriod(watchChannelsByDate.value, oldestWeekKey)
  const channels = topChannelsByBucket(recentChannels, date => watchStatsBucketKey(date, 'week', weekStartsOn))
  return weeks.map(week => ({ ...week, channels: channels.get(week.date) ?? [] }))
})

const weeklyMaximum = computed(() => Math.max(...weeklyTotals.value.map(week => week.seconds), 0))

const weeklyData = computed(() => weeklyTotals.value.map(week => ({
  ...week,
  percentage: weeklyMaximum.value === 0 ? 0 : Math.max((week.seconds / weeklyMaximum.value) * 100, week.seconds > 0 ? 3 : 0),
})))
</script>

<style scoped src="./statsCard.css" />
<style scoped src="./Stats.css" />
