// @ts-check
// Watch statistics, with every number and text of their page.
import { computed, ref, toRaw } from 'vue'
import store from '../../renderer/store/index'
import { getDataScope } from '../../datastores/handlers/index'
import { getCachedChannelInfo, parseChannelPreferences } from '../../renderer/helpers/channel-preferences'
import { formatDate, getLocalesWithFallback } from '../../renderer/helpers/dateFormat'
import { formatWatchDuration, formatWholeMinutes } from '../../renderer/helpers/digitalWellbeing'
import { getGroupIconProp } from '../../renderer/helpers/groups'
import { getPlatformChannelPreferenceKey } from '../../renderer/helpers/platformChannelPreferenceKey'
import { findFollowedChannel } from '../../renderer/helpers/platformFeed'
import { getCurrentSyncServerDeviceInfo, getSyncServerDeviceIcon } from '../../renderer/helpers/sync-server-sessions'
import {
  containsWatchStatsDevice,
  syncedWatchStatsAvailable,
  watchChannelsForDevice,
  watchSecondsForDevice,
  watchStatsDeviceDays,
} from '../../renderer/helpers/sync-watch-stats'
import { deepCopy } from '../../renderer/helpers/utils'
import { summarizeChannelWatchTime, summarizeGroupWatchTime } from '../../renderer/helpers/watchStatsChannels'
import { createDayLabels, currentWeekWatchSeconds, fromDateKey, startOfWeek, toDateKey, WATCH_STATS_RANGES, watchStatsBucketKey, watchStatsPeriod } from '../../renderer/helpers/watchStatsPeriods'
import { getPlatformChannelKey, getPlatformChannelRoute, parsePlatformChannelKey } from '../../platforms/routes.js'
import { showError, showToast } from '../actions/toasts.js'
import { now } from '../format/clock.js'
import { channelAvatars, imageUrl, platformAvatar, wantDetails } from '../format/details.js'
import { iconName } from '../format/icons.js'
import { routeText } from '../format/routes.js'
import { locale, t } from '../format/text.js'
import { definePage } from '../pages/registry.js'

const DAY_MS = 24 * 60 * 60 * 1000
const TOP_CHANNELS = 3
const WEEKS = 8
const COLLAPSED_ROWS = 8
/** How many more rows cross at once. */
const ROW_BATCH = 200

/** @param {number} seconds */
const duration = seconds => formatWatchDuration(t, seconds)

const today = computed(() => {
  const day = new Date(now.value)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate())
})

/** @param {Record<string, number>} days */
const sum = days => Object.values(days).reduce((total, seconds) => total + seconds, 0)

/** @template T @param {Record<string, T>} byDate @param {string} startKey @returns {Record<string, T>} */
const since = (byDate, startKey) => Object.fromEntries(Object.entries(byDate).filter(([date]) => date >= startKey))

/** The average of every calendar day since the first record. @param {Record<string, number>} days @param {Date} current */
function dailyAverageSeconds(days, current) {
  const first = Object.keys(days).reduce((/** @type {string | null} */ earliest, date) => earliest === null || date < earliest ? date : earliest, null)
  if (first === null) return 0
  const start = fromDateKey(first)
  const elapsed = Date.UTC(current.getFullYear(), current.getMonth(), current.getDate()) - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())
  return sum(days) / Math.max(Math.round(elapsed / DAY_MS) + 1, 1)
}

/**
 * The channels watched most in each bucket.
 * @param {Record<string, { id: string, name?: string, seconds: number }[]>} channelsByDate
 * @param {(date: string) => string} bucketKey
 * @returns {Map<string, { name: string, seconds: number }[]>}
 */
function topChannels(channelsByDate, bucketKey) {
  /** @type {Map<string, Map<string, { name: string, seconds: number }>>} */
  const buckets = new Map()
  for (const [date, channels] of Object.entries(channelsByDate)) {
    const key = bucketKey(date)
    const totals = buckets.get(key) ?? new Map()
    buckets.set(key, totals)
    for (const { id, name, seconds } of channels) {
      const total = totals.get(id) ?? { name: '', seconds: 0 }
      totals.set(id, { name: name || total.name, seconds: total.seconds + seconds })
    }
  }
  return new Map([...buckets].map(([key, totals]) => [key, [...totals.values()].sort((a, b) => b.seconds - a.seconds).slice(0, TOP_CHANNELS)]))
}

/** @param {{ name: string, seconds: number }[] | undefined} channels */
const channelLines = channels => (channels ?? []).map(({ name, seconds }) => ({ name: name || t('Stats.Unknown channel'), duration: duration(seconds) }))

/** @param {string} value */
function rangeLabel(value) {
  switch (value) {
    case '7': return t('Stats.Last 7 days')
    case '14': return t('Stats.Last 14 days')
    case '30': return t('Stats.Last 30 days')
    case '90': return t('Stats.Last 90 days')
    case '365': return t('Stats.Last 12 months')
    default: return t('Stats.All time')
  }
}

/** Avatars of media from other sites, which the history saves. */
const historyAvatars = computed(() => {
  store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  /** @type {Map<string, string>} */
  const avatars = new Map()
  for (const entry of toRaw(store.getters.getHistoryCacheSorted)) {
    if (entry.authorThumbnail && entry.authorId && !avatars.has(entry.authorId)) avatars.set(entry.authorId, entry.authorThumbnail)
  }
  return avatars
})

/** @param {{ seconds: number, videos: number, completed: number }} summary */
const completionRate = summary => summary.videos > 0 ? summary.completed / summary.videos : 0

/** @param {{ seconds: number, videos: number, completed: number }} summary */
function breakdownDetail(summary) {
  return [
    t('Stats.Video count', { count: summary.videos }, summary.videos),
    t('Stats.Completed share', { percent: new Intl.NumberFormat(locale(), { style: 'percent' }).format(completionRate(summary)) }),
    t('Stats.Average per video', { duration: duration(summary.videos > 0 ? summary.seconds / summary.videos : 0) }),
  ].join(' · ')
}

/** @param {{ id: string, name: string }} channel */
function channelRow({ id, name }) {
  const platform = parsePlatformChannelKey(id)
  const known = platform ? findFollowedChannel(platform.platform, platform.id) : getCachedChannelInfo(id, store.getters.getSubscribedChannelsById)
  const avatar = platform
    ? platformAvatar({ platform: platform.platform, channelId: platform.id })
    : channelAvatars({}, id)[0]
  return {
    name: name || known?.name || t('Stats.Unknown channel'),
    avatar: store.getters.getHideChannelAvatars ? undefined : avatar ?? imageUrl(historyAvatars.value.get(id)),
    route: store.getters.getDisableChannelLinks
      ? undefined
      : platform ? routeText(getPlatformChannelRoute(platform.platform, platform.id)) : `/channel/${id}`,
  }
}

const statsPage = definePage({
  name: 'stats',
  identity: () => '',
  create() {
    const device = ref('all')
    const range = ref('14')
    const sort = ref(/** @type {'time' | 'videos' | 'completion'} */ ('time'))
    const view = ref(/** @type {'channels' | 'groups'} */ ('channels'))
    const rowLimit = ref(COLLAPSED_ROWS)
    const platform = ref('')
    getCurrentSyncServerDeviceInfo().then(info => { platform.value = info.platform ?? '' }, error => console.error(error))

    const synced = computed(() => syncedWatchStatsAvailable(store.getters))
    const otherDevices = computed(() => store.getters.getSyncedWatchStats.filter((/** @type {any} */ entry) => !containsWatchStatsDevice(entry, store.getters.getSyncServerDeviceId)))
    const selectedDevice = () => ['all', 'local'].includes(device.value) || otherDevices.value.some((/** @type {any} */ entry) => entry.deviceId === device.value) ? device.value : 'all'
    const isLocal = () => !synced.value || selectedDevice() === 'local'
    const days = computed(() => /** @type {Record<string, number>} */ (synced.value
      ? watchSecondsForDevice(store.getters.getWatchSecondsByDate, store.getters.getSyncedWatchStats, store.getters.getSyncServerDeviceId, selectedDevice(), store.getters.getActiveWatchStatsReset)
      : store.getters.getWatchSecondsByDate))
    const channels = computed(() => /** @type {Record<string, any[]>} */ (synced.value
      ? watchChannelsForDevice(store.getters.getWatchChannelsByDate, store.getters.getSyncedWatchStats, store.getters.getSyncServerDeviceId, selectedDevice(), store.getters.getActiveWatchStatsReset)
      : store.getters.getWatchChannelsByDate))
    const weekStart = () => Number(store.getters.getStatsWeekStartsOn)
    const period = computed(() => watchStatsPeriod(range.value, Object.keys(days.value), weekStart(), today.value))

    function todayHint() {
      const { getters } = store
      const minutes = getters.getDailyWatchTimeLimit
      const { date, extraSeconds, ignored, unrecordedSeconds } = getters.getWellbeing.day
      // Other selections would not match the devices that the limit counts.
      if (minutes === 0 || ignored.watch || (synced.value && selectedDevice() !== getters.getDailyWatchTimeLimitDevices)) return t('Stats.So far today')
      const remaining = minutes * 60 + extraSeconds.watch - (days.value[date] ?? 0) - unrecordedSeconds
      const limit = formatWholeMinutes(t, minutes)
      return remaining > 0 ? t('Stats.Left of daily limit', { duration: duration(remaining), limit }) : t('Stats.Daily limit reached', { limit })
    }

    function summaries() {
      const week = new Intl.DateTimeFormat(getLocalesWithFallback(locale()), { weekday: 'long' }).format(startOfWeek(today.value, weekStart()))
      return [
        { label: t('Stats.Today'), value: duration(days.value[toDateKey(today.value)] ?? 0), hint: todayHint(), icon: 'calendar-day' },
        { label: t('Stats.This week'), value: duration(currentWeekWatchSeconds(days.value, weekStart(), today.value)), hint: t('Stats.Since', { day: week }), icon: 'calendar-days' },
        { label: t('Stats.Total watch time'), value: duration(sum(days.value)), hint: t('Stats.All recorded time'), icon: 'clock' },
        { label: t('Stats.Daily average'), value: duration(dailyAverageSeconds(days.value, today.value)), hint: t('Stats.Per calendar day'), icon: 'gauge' },
      ]
    }

    const chart = computed(() => {
      const { buckets, unit, chartStartKey } = period.value
      const bucketKey = (/** @type {string} */ date) => watchStatsBucketKey(date, unit, weekStart())
      /** @type {Map<string, number>} */
      const seconds = new Map()
      for (const [date, value] of Object.entries(since(days.value, chartStartKey))) seconds.set(bucketKey(date), (seconds.get(bucketKey(date)) ?? 0) + value)
      const top = topChannels(since(channels.value, chartStartKey), bucketKey)
      const short = unit === 'day' && buckets.length <= 14
      const dates = new Intl.DateTimeFormat(getLocalesWithFallback(locale()), unit === 'month' ? { month: 'short' } : { month: 'short', day: 'numeric' })
      const label = short ? createDayLabels(getLocalesWithFallback(locale())) : (/** @type {Date} */ date) => dates.format(date)
      const month = new Intl.DateTimeFormat(getLocalesWithFallback(locale()), { month: 'long', year: 'numeric' })
      const points = buckets.map(({ key, start }) => {
        const date = formatDate(start, locale(), store.getters.getDateFormat, { dateStyle: 'medium' })
        const value = seconds.get(key) ?? 0
        return {
          key,
          label: label(start),
          fullLabel: unit === 'day' ? date : unit === 'week' ? t('Stats.Week of', { date }) : month.format(start),
          seconds: value,
          duration: duration(value),
          channels: channelLines(top.get(key)),
        }
      })
      return {
        title: rangeLabel(range.value),
        eyebrow: unit === 'day' ? t('Stats.Day by day') : unit === 'week' ? t('Stats.Week by week') : t('Stats.Month by month'),
        highest: t('Stats.Highest', { duration: duration(Math.max(0, ...points.map(point => point.seconds))) }),
        points,
      }
    })

    const weeks = computed(() => {
      const label = new Intl.DateTimeFormat(getLocalesWithFallback(locale()), { month: 'short', day: 'numeric' })
      const current = startOfWeek(today.value, weekStart())
      const starts = Array.from({ length: WEEKS }, (_, index) => {
        const date = new Date(current)
        date.setDate(date.getDate() - (WEEKS - 1 - index) * 7)
        return date
      })
      const firstKey = toDateKey(starts[0])
      const bucketKey = (/** @type {string} */ date) => watchStatsBucketKey(date, 'week', weekStart())
      const top = topChannels(since(channels.value, firstKey), bucketKey)
      /** @type {Map<string, number>} */
      const seconds = new Map()
      for (const [date, value] of Object.entries(since(days.value, firstKey))) seconds.set(bucketKey(date), (seconds.get(bucketKey(date)) ?? 0) + value)
      return starts.map(start => {
        const key = toDateKey(start)
        const value = seconds.get(key) ?? 0
        return {
          key,
          label: label.format(start),
          fullLabel: formatDate(start, locale(), store.getters.getDateFormat, { dateStyle: 'medium' }),
          seconds: value,
          duration: duration(value),
          channels: channelLines(top.get(key)),
        }
      })
    })

    // Watch time counts toward the ID in a channel's address, which can differ from the one it is followed by.
    const followedKeys = computed(() => new Map(store.getters.getFollowedChannels.map((/** @type {any} */ channel) => [getPlatformChannelPreferenceKey(channel), getPlatformChannelKey(channel)])))

    const breakdown = computed(() => {
      const periodDays = since(days.value, period.value.startKey)
      const total = sum(periodDays)
      const byChannel = summarizeChannelWatchTime(since(channels.value, period.value.startKey))
      const byGroup = summarizeGroupWatchTime(byChannel, store.getters.getSubscriptionGroupList, followedKeys.value)
      const showsGroups = view.value === 'groups' && byGroup.length > 0
      const rows = /** @type {any[]} */ (showsGroups ? byGroup : byChannel)
      const sorted = rows.toSorted((a, b) => {
        if (sort.value === 'videos') return b.videos - a.videos || b.seconds - a.seconds
        if (sort.value === 'completion') return completionRate(b) - completionRate(a) || b.seconds - a.seconds
        return b.seconds - a.seconds
      })
      const maximum = Math.max(1, ...rows.map(row => row.seconds))
      const icons = new Map(store.getters.getSubscriptionGroupList.map((/** @type {any} */ group) => [group.id, getGroupIconProp(group.icon) ?? ['fas', 'layer-group']]))
      const unattributed = Math.max(0, total - byChannel.reduce((time, channel) => time + channel.seconds, 0))
      return {
        total: t('Stats.In total', { duration: duration(total) }),
        view: showsGroups ? 'groups' : 'channels',
        hasGroups: byGroup.length > 0,
        count: sorted.length,
        canExpand: sorted.length > COLLAPSED_ROWS,
        rows: sorted.slice(0, rowLimit.value).map(row => ({
          id: row.id,
          ...(showsGroups ? { name: row.name, icon: iconName(icons.get(row.id)), groupId: row.id } : channelRow(row)),
          duration: duration(row.seconds),
          share: row.seconds / maximum,
          detail: showsGroups ? `${t('Stats.Channel count', { count: row.channels }, row.channels)} · ${breakdownDetail(row)}` : breakdownDetail(row),
        })),
        notes: [
          ...(showsGroups ? [t('Stats.Group totals overlap')] : []),
          ...(unattributed >= 60 ? [t('Stats.Unattributed time', { duration: duration(unattributed) })] : []),
        ],
      }
    })

    /** @param {string | undefined} name */
    const deviceIcon = name => name ? iconName(getSyncServerDeviceIcon(name)) : 'devices'

    return {
      state: () => ({
        visible: store.getters.getRememberHistory && store.getters.getEnableWatchStats,
        hasData: Object.values(days.value).some(seconds => seconds > 0),
        devices: synced.value
          ? {
              value: selectedDevice(),
              options: [
                { value: 'all', label: t('Stats.All devices'), icon: 'devices' },
                { value: 'local', label: store.getters.getSyncServerDeviceName || t('Settings.Sync Settings.This Device'), icon: deviceIcon(platform.value) },
                ...otherDevices.value.map((/** @type {any} */ entry) => ({ value: entry.deviceId, label: entry.deviceName || entry.deviceId, icon: deviceIcon(entry.platform) })),
              ],
            }
          : null,
        summaries: summaries(),
        range: { value: range.value, options: WATCH_STATS_RANGES.map(value => ({ value, label: rangeLabel(value) })) },
        chart: chart.value,
        weeks: weeks.value,
        sort: { value: sort.value, options: [{ value: 'time', label: t('Stats.Watch time') }, { value: 'videos', label: t('Stats.Videos') }, { value: 'completion', label: t('Stats.Completion rate') }] },
        breakdown: breakdown.value,
        canReset: isLocal(),
        canReplaceDevice: synced.value && otherDevices.value.some((/** @type {any} */ entry) => entry.deviceId === selectedDevice()),
        canAdjustImported: isLocal() && store.getters.getHasHistoricalWatchTimeEstimate,
        // Asks once, until the user chose the speed that imported videos were watched at.
        asksImportedSpeed: isLocal() && store.getters.getHasHistoricalWatchTimeEstimate && store.getters.getHistoricalWatchTimePlaybackSpeed === null,
      }),
      /** @param {{ device?: string, range?: string, sort?: any, view?: any, showAll?: boolean }} change */
      set(change) {
        if (change.device !== undefined) device.value = change.device
        if (change.range !== undefined && WATCH_STATS_RANGES.includes(change.range)) range.value = change.range
        if (change.sort !== undefined) sort.value = change.sort
        if (change.view !== undefined) {
          view.value = change.view
          rowLimit.value = COLLAPSED_ROWS
        }
        if (change.showAll !== undefined) rowLimit.value = change.showAll ? rowLimit.value + ROW_BATCH : COLLAPSED_ROWS
      },
      /** Loads the avatars of the rows on screen. @param {string[]} ids */
      wantAvatars(ids) {
        for (const id of ids) {
          const channel = parsePlatformChannelKey(id)
          if (channel) wantDetails({ kind: 'item', item: { platform: channel.platform, channelId: channel.id, url: '' } }, {})
          else wantDetails({ type: 'playlist', authorId: id }, {})
        }
      },
    }
  },
})

/** The speeds that a playback speed picker lists. @param {number} selected */
function playbackSpeeds(selected) {
  const interval = Math.max(Number(store.getters.getVideoPlaybackRateInterval), 0.05)
  /** @type {number[]} */
  const speeds = []
  const maximum = store.getters.getMaxVideoPlaybackRate
  for (let step = 1; Number((step * interval).toFixed(2)) < maximum; step++) speeds.push(Number((step * interval).toFixed(2)))
  // The maximum can lie between the interval's steps.
  speeds.push(maximum)
  if (Number.isFinite(selected) && !speeds.includes(selected)) speeds.push(selected)
  return speeds.sort((a, b) => a - b)
}

/** The histories that a preview showed, which its save must match. @type {Map<string, any>} */
const replacements = new Map()

export const statsSlices = { 'stats.page': statsPage.slice }

export const statsApi = {
  /**
   * @param {{ page: string, device?: string, range?: string, sort?: string, view?: string, showAll?: boolean }} input
   *   `showAll` adds the next rows of the breakdown, until it has as many as its `count`
   */
  'stats.set': input => statsPage.get(input).set(input),
  /** @param {{ page: string, ids: string[] }} input */
  'stats.avatars': input => statsPage.get(input).wantAvatars(input.ids),
  'stats.reset': async () => {
    if (!await store.dispatch('clearWatchStats')) {
      showError(t('Settings.Storage Settings.Cleanup Failed'))
      return
    }
    showToast({ message: t('Stats.Reset success'), icon: ['fas', 'arrow-rotate-left'] })
  },
  'stats.importedSpeeds': () => {
    const selected = Number(store.getters.getHistoricalWatchTimePlaybackSpeed ?? store.getters.getDefaultPlayback)
    return { value: selected, options: playbackSpeeds(selected).map(speed => ({ value: speed, label: `${speed}×` })) }
  },
  /** @param {{ speed: number }} input */
  'stats.adjustImported': async ({ speed }) => {
    const adjusted = await store.dispatch('adjustHistoricalWatchTime', {
      defaultSpeed: speed,
      channelPlaybackSpeeds: parseChannelPreferences(store.getters.getChannelPlaybackSpeeds, 'channelPlaybackSpeeds'),
    })
    if (adjusted) showToast({ message: t('Stats.Imported watch time adjusted'), icon: ['fas', 'chart-line'] })
    return Boolean(adjusted)
  },
  /**
   * What replacing another device's statistics with this one would do, for both ways to
   * combine days that both have.
   * @param {{ deviceId: string }} input
   */
  'stats.replacePreview': ({ deviceId }) => {
    const { getters } = store
    const source = deepCopy(getters.getSyncedWatchStats.find((/** @type {any} */ entry) => entry.deviceId === deviceId))
    if (!source) throw new Error(t('Settings.Sync Settings.Sync failed', { error: '' }))
    const currentId = getters.getSyncServerDeviceId
    const localDays = deepCopy(getters.getSavedWatchSecondsByDate)
    const ownDays = deepCopy(getters.getWatchSecondsByDate)
    const localReset = deepCopy(getters.getActiveWatchStatsReset ?? null)
    const target = deepCopy(getters.getSyncedWatchStats.find((/** @type {any} */ entry) => containsWatchStatsDevice(entry, currentId)) ?? null)
    const currentDays = /** @type {Record<string, number>} */ (target ? watchStatsDeviceDays(target, currentId, ownDays, localReset) : ownDays)
    const sourceDays = /** @type {Record<string, number>} */ (watchStatsDeviceDays(source))
    const token = crypto.randomUUID()
    replacements.clear()
    replacements.set(token, { source, localDays, currentDays, replacedDevices: target?.replacedDevices ?? [], localReset, previewScope: getDataScope() })
    const combined = (/** @type {'max' | 'sum'} */ overlap) => duration(sum(getters.getWatchSecondsAfterReplacing(deviceId, overlap)))
    return {
      token,
      sourceName: source.deviceName || source.deviceId,
      sourceTotal: duration(sum(sourceDays)),
      currentName: getters.getSyncServerDeviceName || t('Settings.Sync Settings.This Device'),
      currentTotal: duration(sum(currentDays)),
      overlapDays: Object.keys(sourceDays).filter(date => sourceDays[date] > 0 && currentDays[date] > 0).length,
      results: { max: combined('max'), sum: combined('sum') },
    }
  },
  /** @param {{ token: string, overlap: 'max' | 'sum' }} input */
  'stats.replaceDevice': async ({ token, overlap }) => {
    const preview = replacements.get(token)
    if (!preview) throw new Error(t('Settings.Sync Settings.Sync failed', { error: '' }))
    try {
      await store.dispatch('replaceSyncWatchStatsDevice', { ...preview, overlap })
    } catch (error) {
      throw new Error(t('Settings.Sync Settings.Sync failed', { error: error.message }), { cause: error })
    }
    replacements.delete(token)
    showToast({ message: t('Stats.Replacement success'), icon: ['fas', 'check'] })
  },
}
