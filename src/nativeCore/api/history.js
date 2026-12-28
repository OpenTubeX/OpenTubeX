// @ts-check
// The watch history page.
import { computed, ref, toRaw } from 'vue'
import store from '../../renderer/store/index'
import { needsHistoryRepair } from '../../historyRepair'
import { canMarkHistoryEntryAsWatched } from '../../renderer/helpers/history'
import { filterHistoryByDateAndChannel, getHistoryChannels, parseHistoryDate } from '../../renderer/helpers/historyBrowse'
import { filterBySearchAsync, VIDEO_SEARCH_FIELDS } from '../../renderer/helpers/localSearch'
import { ERROR_TOAST_ICON, showToast } from '../actions/toasts.js'
import { REPAIR_COOKIE_HINT_COUNT, repairOptions, repairStatus } from '../actions/repair.js'
import { formatNumber, locale, t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'
import { definePage } from '../pages/registry.js'
import { createSearch } from '../pages/search.js'

const NEWEST = 'latest_played_first'
const OLDEST = 'earliest_played_first'

/**
 * A new array for each revision, as the store changes entries in place.
 * Progress saves of a playing video do not count as one.
 */
const entries = computed(() => {
  store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  const records = toRaw(store.getters.getHistoryCacheSorted)
  return store.getters.getUserHistorySortBy === OLDEST ? records.toReversed() : records.slice()
})

const hasUnwatched = computed(() => entries.value.some(record => record.isWatched !== true && canMarkHistoryEntryAsWatched(record)))

/** The recordings of streams that ended since take over their entries. */
function replaceEndedStreams() {
  import('../../renderer/helpers/endedLiveStreams').then(streams => streams.replaceEndedLiveStreams())
}

/** @param {unknown} date */
const validDate = date => typeof date === 'string' && parseHistoryDate(date) ? date : ''

const historyPage = definePage({
  name: 'history',
  identity: () => '',
  create(/** @type {{ query?: string, caseSensitive?: boolean, fromDate?: string, toDate?: string, channel?: string, incognito?: boolean }} */ input, page) {
    replaceEndedStreams()
    const query = ref(input.query ?? '')
    const caseSensitive = ref(input.caseSensitive === true)
    const fromDate = ref(validDate(input.fromDate))
    const toDate = ref(validDate(input.toDate))
    const channel = ref(input.channel ?? '')
    // Large histories have thousands of channels, so they are only collected for the picker.
    const wantsChannels = ref(channel.value !== '')
    const browsed = computed(() => filterHistoryByDateAndChannel(entries.value, { fromDate: fromDate.value, toDate: toDate.value, channel: channel.value }))
    const search = createSearch({
      items: () => browsed.value,
      query: () => query.value.trim(),
      options: () => [caseSensitive.value, locale()],
      filter: (items, text, isCancelled) => filterBySearchAsync(items, text, VIDEO_SEARCH_FIELDS, { caseSensitive: caseSensitive.value, locale: locale() }, isCancelled),
    })
    const list = createList(`${page.id}/history`, {
      items: () => search.results.value,
      filter: false,
      key: entry => entry.videoId,
      // Like the other apps, the history shows everything.
      context: { page: 'history', incognito: input.incognito, lastViewedPlaylist: true, channelsHidden: false, forbiddenTitles: false, membersOnly: false },
    })
    const channels = computed(() => {
      if (!wantsChannels.value) return []
      const options = getHistoryChannels(entries.value, locale())
      // Clearing the choice once its last entry is gone would unexpectedly list more.
      if (channel.value && !options.some(option => option.value === channel.value)) {
        options.push({ value: channel.value, name: channel.value.slice(channel.value.indexOf(':') + 1) })
      }
      return options.map(({ value, name }) => ({ value, label: name }))
    })
    const hasFilters = () => fromDate.value !== '' || toDate.value !== '' || channel.value !== ''
    const isInvalidRange = () => fromDate.value !== '' && toDate.value !== '' && fromDate.value > toDate.value
    return {
      update(_input, returned) { if (!returned) replaceEndedStreams() },
      state() {
        const total = entries.value.length
        const remembers = store.getters.getRememberHistory
        return {
          loading: store.state.history.historyDeferred === true && total === 0,
          total,
          totalText: formatNumber(total),
          query: query.value,
          caseSensitive: caseSensitive.value,
          fromDate: fromDate.value,
          toDate: toDate.value,
          channel: channel.value,
          channels: channels.value,
          hasFilters: hasFilters(),
          dateError: isInvalidRange() ? t('History.Invalid Date Range') : null,
          searching: search.searching.value,
          sort: { value: store.getters.getUserHistorySortBy, options: [{ value: NEWEST, label: t('History.DateNewestHistory') }, { value: OLDEST, label: t('History.DateOldestHistory') }] },
          hasUnwatched: hasUnwatched.value,
          remembers,
          repair: repairStatus('history'),
          repairBusy: repairOptions().busy,
          empty: total === 0
            ? remembers
              ? { icon: 'clock-rotate-left', text: t('History["Your history list is currently empty."]'), description: t('History.Empty Description'), action: 'import' }
              : { icon: 'clock-rotate-left', text: t('History.History Off'), description: t('History.History Off Description'), action: 'turnOn' }
            : { icon: 'magnifying-glass', text: hasFilters() ? t('History.Empty Filter Message') : t('History["Empty Search Message"]') },
          list: listInfo(list),
        }
      },
      /** @param {{ query?: string, caseSensitive?: boolean, fromDate?: string, toDate?: string, channel?: string, wantsChannels?: boolean }} change */
      set(change) {
        if (change.query !== undefined) query.value = change.query
        if (change.caseSensitive !== undefined) caseSensitive.value = change.caseSensitive
        if (change.fromDate !== undefined) fromDate.value = validDate(change.fromDate)
        if (change.toDate !== undefined) toDate.value = validDate(change.toDate)
        if (change.channel !== undefined) channel.value = change.channel
        if (change.wantsChannels) wantsChannels.value = true
      },
    }
  },
})

export const historySlices = { 'history.page': historyPage.slice }

export const historyApi = {
  /** @param {{ page: string, query?: string, caseSensitive?: boolean, fromDate?: string, toDate?: string, channel?: string, wantsChannels?: boolean }} input */
  'history.set': input => historyPage.get(input).set(input),
  /** @param {{ value: string }} input */
  'history.sortBy': ({ value }) => store.dispatch('updateUserHistorySortBy', value),
  'history.turnOn': () => store.dispatch('updateRememberHistory', true),
  /** Removes entries older than some days, or all of them. @param {{ days: number | 'all' }} input */
  'history.cleanUp': async ({ days }) => {
    if (days === 'all') {
      const cleared = await store.dispatch('removeAllHistory')
      showToast(cleared
        ? { message: t('Settings.Privacy Settings.Watch history has been cleared'), icon: ['fas', 'trash'] }
        : { message: t('Settings.Storage Settings.Cleanup Failed'), icon: ERROR_TOAST_ICON })
      return Boolean(cleared)
    }
    if (!Number.isInteger(days) || days < 1) return false
    if (await store.dispatch('removeHistoryOlderThan', days) === null) {
      showToast({ message: t('Settings.Storage Settings.Cleanup Failed'), icon: ERROR_TOAST_ICON })
      return false
    }
    showToast({ message: t('History.History Older Than Days Removed', { days }, days), icon: ['fas', 'trash'] })
    return true
  },
  'history.markAllWatched': async () => {
    const marked = await store.dispatch('markAllHistoryAsWatched')
    if (marked > 0) showToast({ message: t('History.All History Marked as Watched'), icon: ['fas', 'eye'] })
    return marked
  },
  /** What a repair would do, and whether to offer the user's cookies for it. */
  'history.repairPreview': () => {
    let count = 0
    for (const record of entries.value) if (needsHistoryRepair(record) && ++count > REPAIR_COOKIE_HINT_COUNT) break
    return { ...repairOptions(), suggestsCookies: count > REPAIR_COOKIE_HINT_COUNT }
  },
}
