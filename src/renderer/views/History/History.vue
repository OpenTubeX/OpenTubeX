<template>
  <div ref="historyContent">
    <FtCard
      class="card"
    >
      <FtLibraryHeader
        :count="historyCacheSorted.length"
        :search-label="t('History.Search bar placeholder')"
        :query="query"
        :sort-by="sortBy"
        :sort-names="sortByNames"
        :sort-values="SORT_BY_VALUES"
        @sort="updateUserHistorySortBy"
        @input="handleQueryChange"
      >
        <template #title>
          <h2
            ref="historyHeading"
            class="pageTitle"
            tabindex="-1"
          >
            <FtIcon
              :icon="['fas', 'clock-rotate-left']"
              class="headingIcon"
            />
            {{ t('History.History') }}
          </h2>
        </template>
        <template
          v-if="historyCacheSorted.length > 0"
          #filters
        >
          <FtButton
            :aria-label="t('Search Filters.Search Filters')"
            :title="t('Search Filters.Search Filters')"
            :icon="['fas', 'filter']"
            :aria-expanded="showFilters"
            :aria-controls="filtersPanelId"
            :selected="showFilters || hasBrowseFilters"
            @click="showFilters = !showFilters"
          />
        </template>
        <template #actions>
          <div
            v-if="historyCacheSorted.length > 0 || historyRepairState.running"
            v-overlay-scrollbars
            class="headingActions"
          >
            <FtButton
              class="historyActionButton"
              :label="t('Delete')"
              :aria-label="t('Delete')"
              :title="t('Delete')"
              :icon="['fas', 'trash']"
              theme="destructive"
              @click="showHistoryCleanupPrompt = true"
            >
              <template #label>
                <span class="historyFullActionLabel">{{ t('Delete') }}</span>
                <span class="historyCompactActionLabel">{{ t('Delete') }}</span>
              </template>
            </FtButton>
            <FtButton
              ref="repairAction"
              class="historyActionButton"
              :label="t('History.Repair')"
              :aria-label="t('History.Repair')"
              :title="t('History.Repair')"
              :icon="['fas', 'wrench']"
              :disabled="metadataRepairBusy"
              @click="showRepairPrompt = true"
            >
              <template #label>
                <span class="historyFullActionLabel">{{ t('History.Repair') }}</span>
                <span class="historyCompactActionLabel">{{ t('History.Repair Compact') }}</span>
              </template>
            </FtButton>
            <FtButton
              class="historyActionButton"
              :label="t('History.Mark All As Watched')"
              :aria-label="t('History.Mark All As Watched')"
              :title="t('History.Mark All As Watched')"
              :icon="['fas', 'eye']"
              :disabled="!hasUnwatchedHistory"
              background-color="var(--primary-color)"
              text-color="var(--text-with-main-color)"
              @click="showMarkAllPrompt = true"
            >
              <template #label>
                <span class="historyFullActionLabel">{{ t('History.Mark All As Watched') }}</span>
                <span class="historyCompactActionLabel historyMarkAllLabel">{{ t('History.Mark All Watched Compact') }}</span>
              </template>
            </FtButton>
          </div>
        </template>
        <template #searchOptions>
          <FtToggleSwitch
            :label="t('History.Case Sensitive Search')"
            compact
            :default-value="doCaseSensitiveSearch"
            @change="doCaseSensitiveSearch = $event"
          />
        </template>
      </FtLibraryHeader>
      <section
        v-if="historyRepairState.started"
        class="repairStatus"
        :aria-label="t('History.Repair')"
      >
        <div class="repairStatusHeader">
          <h3
            class="repairStatusTitle"
            aria-live="polite"
          >
            <FtIcon
              :icon="['fas', 'wrench']"
              aria-hidden="true"
            />
            {{ repairPhaseLabel }}
          </h3>
          <FtButton
            v-if="historyRepairState.running"
            ref="repairCancel"
            class="historyActionButton"
            :label="t('Cancel')"
            :icon="['fas', 'xmark']"
            @click="cancelHistoryRepair"
          />
          <FtButton
            v-else
            ref="repairClose"
            class="historyActionButton"
            :label="t('Close')"
            :icon="['fas', 'xmark']"
            @click="closeHistoryRepairStatus"
          />
        </div>
        <p
          class="repairCounts"
          role="status"
        >
          {{ t('History.Repair Progress', historyRepairState) }}
        </p>
        <progress
          class="repairProgress"
          :max="historyRepairState.total || 1"
          :value="repairProgressValue"
          :aria-label="t('History.Repair Progress', historyRepairState)"
        />
        <p
          v-if="historyRepairState.error"
          class="repairError"
          role="alert"
        >
          {{ historyRepairState.error }}
        </p>
      </section>
      <section
        v-if="historyCacheSorted.length > 0"
        v-show="showFilters"
        :id="filtersPanelId"
        class="historyFilterCard"
        :aria-label="t('Search Filters.Search Filters')"
      >
        <div
          class="historyFilters"
        >
          <FtDatePicker
            class="historyDateFilter"
            :label="t('History.From Date')"
            :empty-label="t('History.Any Date')"
            :icon="['fas', 'calendar-days']"
            :value="fromDate"
            :max="toDate || null"
            :invalid="invalidDateRange"
            @change="fromDate = $event"
          />
          <FtDatePicker
            class="historyDateFilter"
            :label="t('History.To Date')"
            :empty-label="t('History.Any Date')"
            :icon="['fas', 'calendar-days']"
            :value="toDate"
            :min="fromDate || null"
            :invalid="invalidDateRange"
            @change="toDate = $event"
          />
          <FtSelect
            class="historyChannelFilter"
            :placeholder="t('History.Channel Filter')"
            :icon="['fas', 'circle-user']"
            :value="channel"
            :select-names="channelNames"
            :select-values="channelValues"
            lazy-options
            @focusin="channelPickerOpened = true"
            @open="channelPickerOpened = true"
            @change="channel = $event"
          />
          <FtButton
            class="historyClearFilters"
            :label="t('History.Clear Filters')"
            :icon="['fas', 'xmark']"
            :disabled="!hasBrowseFilters"
            @click="clearBrowseFilters"
          />
          <p
            v-if="invalidDateRange"
            class="historyFilterError"
            role="alert"
          >
            {{ t('History.Invalid Date Range') }}
          </p>
        </div>
      </section>
      <div
        class="historyResults"
        :aria-busy="isSearching"
      >
        <FtLoader
          v-if="isSearching"
          class="historySearchLoader"
          role="progressbar"
          :aria-label="t('History.Search bar placeholder')"
        />
        <template v-else>
          <FtStatusMessage
            v-if="historyCacheSorted.length === 0 && !rememberHistory"
            tone="neutral"
            :icon="['fas', 'clock-rotate-left']"
            :message="t('History.History Off')"
            :description="t('History.History Off Description')"
          >
            <FtButton
              :label="t('History.Turn On History')"
              :icon="['fas', 'power-off']"
              @click="turnOnHistory"
            />
          </FtStatusMessage>
          <FtStatusMessage
            v-else-if="historyCacheSorted.length === 0"
            tone="neutral"
            :icon="['fas', 'clock-rotate-left']"
            :message="t(&quot;History['Your history list is currently empty.']&quot;)"
            :description="t('History.Empty Description')"
          >
            <FtButton
              :label="t('Settings.Data Settings.Import History')"
              :icon="['fas', 'import']"
              :text-color="null"
              :background-color="null"
              @click="openHistoryImport"
            />
          </FtStatusMessage>
          <FtStatusMessage
            v-else-if="activeData.length === 0"
            tone="neutral"
            :icon="['fas', 'magnifying-glass']"
            :message="hasBrowseFilters ? t('History.Empty Filter Message') : t(&quot;History['Empty Search Message']&quot;)"
          />
          <FtElementList
            v-if="activeData.length > 0"
            :data="activeData"
            :stable-item-keys="true"
            :show-video-with-last-viewed-playlist="true"
            :show-watched-style-in-history="true"
            :use-channels-hidden-preference="false"
            :hide-forbidden-titles="false"
            :hide-members-only="false"
          />
          <FtAutoLoadNextPageWrapper
            v-if="showLoadMoreButton"
            @load-next-page="increaseLimit"
          >
            <FtFlexBox>
              <FtButton
                :label="t('Subscriptions.Load More Videos')"
                :icon="['fas', 'arrow-down']"
                background-color="var(--primary-color)"
                text-color="var(--text-with-main-color)"
                @click="increaseLimit"
              />
            </FtFlexBox>
          </FtAutoLoadNextPageWrapper>
        </template>
      </div>
      <FtPrompt
        v-if="showRepairPrompt"
        card-class="historyRepairPrompt"
        autosize
        fixed-layout
        @click="showRepairPrompt = false"
      >
        <template #label="{ labelId }">
          <h2
            :id="labelId"
            class="repairPromptTitle"
          >
            <FtIcon
              :icon="['fas', 'wrench']"
              class="headingIcon"
              aria-hidden="true"
            />
            {{ t('History.Repair') }}
          </h2>
        </template>
        <div class="repairPromptContent">
          <p class="repairDescription">
            {{ t('History.Repair Description') }}
          </p>
          <p class="repairDetails">
            {{ t('History.Repair Details') }}
          </p>
          <FtCheckboxList
            v-if="repairCookiesConfigured"
            v-model="repairOptions"
            :labels="[t('History.Repair Use Cookies')]"
            :values="['cookies']"
          />
          <p
            v-if="showRepairCookieHint"
            class="repairNotice"
          >
            {{ t('History.Repair Cookies Hint') }}
          </p>
          <p class="repairNotice">
            {{ t('History.Repair Notice') }}
          </p>
        </div>
        <template #footer>
          <div class="repairPromptActions">
            <FtButton
              :label="t('Cancel')"
              :icon="['fas', 'xmark']"
              text-color="var(--primary-text-color)"
              background-color="var(--secondary-card-bg-color)"
              @click="showRepairPrompt = false"
            />
            <FtButton
              :label="t('History.Start Repair')"
              :icon="['fas', 'wrench']"
              background-color="var(--primary-color)"
              text-color="var(--text-with-main-color)"
              :disabled="metadataRepairBusy"
              @click="beginHistoryRepair"
            />
          </div>
        </template>
      </FtPrompt>
      <FtPrompt
        v-if="showMarkAllPrompt"
        autosize
        :label="t('History.Mark All As Watched')"
        :extra-labels="[t('History.Mark All As Watched Confirmation')]"
        :option-names="markAllPromptNames"
        :option-values="MARK_ALL_PROMPT_VALUES"
        :option-icons="[['fas', 'eye'], ['fas', 'xmark']]"
        @click="handleMarkAllPrompt"
      />
      <FtPrompt
        v-if="showHistoryCleanupPrompt"
        autosize
        theme="slim"
        @click="closeHistoryCleanupPrompt"
      >
        <template #label="{ labelId }">
          <h2
            :id="labelId"
            class="cleanupPromptTitle"
          >
            {{ t('Delete') }}
          </h2>
        </template>
        <div class="cleanupPromptContent">
          <p>
            {{ t('History.Select History Age') }}
          </p>
          <FtSelect
            :placeholder="t('History.Delete Entries Older Than')"
            :value="historyCleanupPeriod"
            :select-names="historyCleanupPeriodNames"
            :select-values="HISTORY_CLEANUP_PERIOD_VALUES"
            :icon="['fas', 'calendar-days']"
            @change="historyCleanupPeriod = $event"
          />
          <FtInput
            v-if="historyCleanupPeriod === 'custom'"
            :label="t('History.Number of Days')"
            :icon="['fas', 'calendar-days']"
            placeholder="30"
            input-type="number"
            min="1"
            :value="customHistoryCleanupDays"
            :show-action-button="false"
            @input="customHistoryCleanupDays = $event"
          />
          <p class="cleanupWarning">
            {{ t('History.History Cleanup Warning') }}
          </p>
          <FtFlexBox>
            <FtButton
              :label="t('Delete')"
              :icon="['fas', 'trash']"
              theme="destructive"
              :disabled="historyCleanupPeriod !== 'all' && historyCleanupDays === null"
              @click="deleteOldHistory"
            />
            <FtButton
              :label="t('Cancel')"
              :icon="['fas', 'xmark']"
              :text-color="null"
              :background-color="null"
              @click="closeHistoryCleanupPrompt"
            />
          </FtFlexBox>
        </div>
      </FtPrompt>
    </FtCard>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useLibrarySearchRoute } from '../../composables/useLibrarySearchRoute'

import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtCheckboxList from '../../components/FtCheckboxList/FtCheckboxList.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtDatePicker from '../../components/FtDatePicker/FtDatePicker.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtLibraryHeader from '../../components/FtLibraryHeader.vue'
import FtInput from '../../components/FtInput/FtInput.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtPrompt from '../../components/FtPrompt/FtPrompt.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtToggleSwitch from '../../components/FtToggleSwitch/FtToggleSwitch.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'

import store from '../../store'

import { needsHistoryRepair } from '../../../historyRepair'
import { filterBySearchAsync, VIDEO_SEARCH_FIELDS } from '../../helpers/localSearch'
import { filterHistoryByDateAndChannel, getHistoryChannels, parseHistoryDate } from '../../helpers/historyBrowse'
import { canMarkHistoryEntryAsWatched } from '../../helpers/history'
import { historyRepairState, metadataRepairBusy, repairCookiesConfigured, startHistoryRepair, cancelHistoryRepair } from '../../helpers/historyRepair'
import { clampOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { debounce, showToast } from '../../helpers/utils'
import { tabForegroundKey, useTabContext } from '../../tabs/TabContext'

const { t, locale } = useI18n()
const { tabId } = useTabContext()
const dataLimitStorageKey = tabId ? `History/${tabId}/dataLimit` : 'History/dataLimit'

const oldDataLimit = sessionStorage.getItem(dataLimitStorageKey)
const dataLimit = ref(oldDataLimit !== null ? parseInt(oldDataLimit) : 100)

const searchDataLimit = ref(100)
const doCaseSensitiveSearch = ref(false)
const showFilters = ref(false)
const filtersPanelId = useId()
const showLoadMoreButton = ref(false)
const query = ref('')
const fromDate = ref('')
const toDate = ref('')
const channel = ref('')
let applyingRouteState = false
const hasBrowseFilters = computed(() => !!(fromDate.value || toDate.value || channel.value))
const hasFilters = computed(() => hasBrowseFilters.value || query.value.trim().length > 0)
const invalidDateRange = computed(() => !!(fromDate.value && toDate.value && fromDate.value > toDate.value))
const isSearching = ref(false)
const activeData = shallowRef([])
const historyContent = useTemplateRef('historyContent')
const historyHeading = useTemplateRef('historyHeading')
const historyCleanupPeriod = ref('30')
const customHistoryCleanupDays = ref('')
const showRepairPrompt = ref(false)
const repairOptions = ref([])

const repairUseCookies = computed(() => repairCookiesConfigured.value && repairOptions.value.includes('cookies'))
const showRepairCookieHint = computed(() => {
  if (!process.env.IS_NATIVE || repairUseCookies.value) return false
  let count = 0
  for (const record of rawHistory.value.records) {
    if (needsHistoryRepair(record) && ++count > 500) return true
  }
  return false
})
watch(showRepairPrompt, open => {
  if (open) repairOptions.value = []
})
const repairAction = useTemplateRef('repairAction')
const repairCancel = useTemplateRef('repairCancel')
const repairClose = useTemplateRef('repairClose')
const showMarkAllPrompt = ref(false)
const showHistoryCleanupPrompt = ref(false)

const repairPhaseLabel = computed(() => ({
  checking: t('History.Repair Checking'),
  waiting: t('History.Repair Waiting'),
  retrying: t('History.Repair Retrying'),
  finished: t('History.Repair Finished'),
  stopped: t('History.Repair Stopped')
})[historyRepairState.phase])

const repairProgressValue = computed(() => historyRepairState.running && historyRepairState.phase !== 'checking'
  ? undefined
  : historyRepairState.checked)

function beginHistoryRepair() {
  if (metadataRepairBusy.value) return
  showRepairPrompt.value = false
  startHistoryRepair({ useCookies: repairUseCookies.value })
  nextTick(() => repairCancel.value?.$el.focus({ preventScroll: true }))
}

function closeHistoryRepairStatus() {
  if (historyRepairState.running) return
  historyRepairState.started = false
  nextTick(() => (repairAction.value?.$el ?? historyHeading.value)?.focus({ preventScroll: true }))
}

watch(() => historyRepairState.running, running => {
  if (!running && document.activeElement === repairCancel.value?.$el) {
    nextTick(() => repairClose.value?.$el.focus({ preventScroll: true }))
  }
})

watch(() => historyRepairState.phase, clampHistoryScroll)
watch(showFilters, clampHistoryScroll)

const MARK_ALL_PROMPT_VALUES = ['confirm', 'cancel']
const markAllPromptNames = computed(() => [
  t('History.Mark All As Watched'),
  t('Cancel')
])

const HISTORY_CLEANUP_PERIOD_VALUES = ['1', '7', '30', '90', '365', 'all', 'custom']
const historyCleanupPeriodNames = computed(() => [
  t('History.1 Day'),
  t('History.1 Week'),
  t('History.1 Month'),
  t('History.3 Months'),
  t('History.1 Year'),
  t('History.All Time'),
  t('History.Custom')
])

const historyCleanupDays = computed(() => {
  const value = historyCleanupPeriod.value === 'custom'
    ? customHistoryCleanupDays.value
    : historyCleanupPeriod.value
  const days = Number(value)

  return Number.isInteger(days) && days > 0 ? days : null
})

function closeHistoryCleanupPrompt() {
  showHistoryCleanupPrompt.value = false
}

async function deleteOldHistory() {
  if (historyCleanupPeriod.value === 'all') {
    if (!await store.dispatch('removeAllHistory')) {
      showToast({ message: t('Settings.Storage Settings.Cleanup Failed'), icon: ['fas', 'circle-exclamation'] })
      return
    }
    closeHistoryCleanupPrompt()
    showToast({ message: t('Settings.Privacy Settings.Watch history has been cleared'), icon: ['fas', 'trash'] })
    return
  }

  const days = historyCleanupDays.value
  if (days === null) { return }

  await store.dispatch('removeHistoryOlderThan', days)
  closeHistoryCleanupPrompt()
  showToast({ message: t('History.History Older Than Days Removed', { days }, days), icon: ['fas', 'trash'] })
}

const HISTORY_SORT_BY_VALUES = {
  DateAddedNewest: 'latest_played_first',
  DateAddedOldest: 'earliest_played_first',
}

const SORT_BY_VALUES = Object.values(HISTORY_SORT_BY_VALUES)

const sortByNames = computed(() => [
  t('History.DateNewestHistory'),
  t('History.DateOldestHistory')
])

/** @type {import('vue').ComputedRef<'latest_played_first' | 'earliest_played_first'>} */
const rememberHistory = computed(() => store.getters.getRememberHistory)

async function turnOnHistory() {
  await store.dispatch('updateRememberHistory', true)
  // The button disappears with the state that showed it
  historyHeading.value?.focus({ preventScroll: true })
}

function openHistoryImport() {
  store.commit('setSettingsWindowSection', { section: 'data', tab: 'data' })
  store.dispatch('showSettingsWindow')
}

const sortBy = computed(() => store.getters.getUserHistorySortBy)

/**
 * @param {'latest_played_first' | 'earliest_played_first'} value
 */
function updateUserHistorySortBy(value) {
  store.dispatch('updateUserHistorySortBy', value)
}

// Always a new array per entries revision: the store replaces records in
// place for metadata updates, so downstream filters must not see the same
// array and keep stale records.
const historyCacheSorted = computed(() => {
  const { records } = rawHistory.value

  return sortBy.value === HISTORY_SORT_BY_VALUES.DateAddedOldest
    ? records.toReversed()
    : records.slice()
})

// Large histories can contain thousands of channels. Collect them once the
// picker is focused instead of delaying every navigation to History.
const channelPickerOpened = ref(false)
// Scanning every record through the reactive proxy made each mounted History
// tab track the whole library and rebuild these options on any history write.
// Read the raw records and invalidate them when entries change, not on progress saves.
// Pages of background tabs stay mounted. They keep the records they showed,
// and filter them again once shown, only if the history changed meanwhile.
// The page behind Watch stays current, since a gesture can reveal it.
const tabForeground = inject(tabForegroundKey, null)
let shownHistory = null
const rawHistory = computed(() => {
  if (shownHistory && tabForeground?.value === false) return shownHistory
  const revision = store.state.history.historyEntriesRevision
  const records = toRaw(store.getters.getHistoryCacheSorted)
  if (shownHistory?.revision !== revision || shownHistory.records !== records) shownHistory = { revision, records }
  return shownHistory
})
const channels = computed(() => {
  if (!channelPickerOpened.value && !channel.value) return []
  const options = getHistoryChannels(rawHistory.value.records, locale.value)
  // Retain the selected option if its last record is removed or repaired.
  // Silently clearing it would unexpectedly broaden the results.
  if (channel.value && !options.some(option => option.value === channel.value)) {
    options.push({ value: channel.value, name: channel.value.slice(channel.value.indexOf(':') + 1) })
  }
  return options
})
const channelNames = computed(() => [t('History.All Channels'), ...channels.value.map(option => option.name)])
const channelValues = computed(() => ['', ...channels.value.map(option => option.value)])
const browseData = computed(() => filterHistoryByDateAndChannel(historyCacheSorted.value, {
  fromDate: fromDate.value, toDate: toDate.value, channel: channel.value,
}))

function clearBrowseFilters() {
  // The sync watcher below would replace the route once per cleared filter.
  applyingRouteState = true
  fromDate.value = ''
  toDate.value = ''
  channel.value = ''
  applyingRouteState = false
  saveBrowseFilters()
}

function saveBrowseFilters() {
  searchDataLimit.value = 100
  saveStateInRouter()
}

watch([fromDate, toDate, channel], () => {
  if (applyingRouteState) return
  saveBrowseFilters()
}, { flush: 'sync' })

const hasUnwatchedHistory = computed(() => {
  return rawHistory.value.records.some(record => record.isWatched !== true && canMarkHistoryEntryAsWatched(record))
})

async function markAllAsWatched() {
  const markedCount = await store.dispatch('markAllHistoryAsWatched')

  if (markedCount > 0) {
    showToast({ message: t('History.All History Marked as Watched'), icon: ['fas', 'eye'] })
  }
}

function handleMarkAllPrompt(value) {
  showMarkAllPrompt.value = false

  if (value === 'confirm') {
    markAllAsWatched()
  }
}

const fullData = computed(() => {
  // Always copy, so that structural changes (added/removed/reordered entries)
  // produce a new array and trigger the watcher below without it having to
  // deep watch every record. In-place record field updates (e.g. watch
  // progress) don't affect the filtering, the list items react to those
  // themselves.
  return browseData.value.slice(0, hasBrowseFilters.value ? searchDataLimit.value : dataLimit.value)
})

watch(locale, scheduleHistorySearch)
watch(doCaseSensitiveSearch, () => {
  if (applyingRouteState) return
  if (query.value.trim().length > 0) {
    scheduleHistorySearch()
  }
  saveStateInRouter()
}, { flush: 'sync' })

function handleQueryChange(value) {
  query.value = value
  searchDataLimit.value = 100
  saveStateInRouter()
  scheduleHistorySearch()
}

function increaseLimit() {
  if (hasFilters.value) {
    searchDataLimit.value += 100
    saveStateInRouter()
    filterHistory()
  } else {
    dataLimit.value += 100
    sessionStorage.setItem(dataLimitStorageKey, dataLimit.value.toFixed(0))
  }
}

let searchGeneration = 0
let completedSearchInputs = null
// Loading more results only raises the limit, so reuse the completed matches
// while the inputs and the searched records are unchanged.
let completedSearchSource = null
let completedSearchResults = null
async function filterHistory() {
  filterHistoryAsync.cancel()
  const generation = ++searchGeneration
  if (query.value.trim().length === 0) {
    completedSearchInputs = null
    completedSearchSource = null
    completedSearchResults = null
    isSearching.value = false
    activeData.value = fullData.value
    showLoadMoreButton.value = activeData.value.length < browseData.value.length
    clampHistoryScroll()
    return
  }

  const searchInputs = [fromDate.value, toDate.value, channel.value, sortBy.value, query.value, doCaseSensitiveSearch.value, locale.value]
  // Pagination and background history changes (e.g. sync merges) repeat the
  // same search. Keep its existing results visible so a temporary spinner
  // cannot shorten the page and reset its scroll position.
  const sameInputs = !!completedSearchInputs && searchInputs.every((value, index) => value === completedSearchInputs[index])
  isSearching.value = !sameInputs
  const source = browseData.value
  const filteredQuery = sameInputs && source === completedSearchSource
    ? completedSearchResults
    : await filterBySearchAsync(
        source, query.value, VIDEO_SEARCH_FIELDS, { caseSensitive: doCaseSensitiveSearch.value, locale: locale.value },
        () => generation !== searchGeneration,
      )
  if (!filteredQuery || generation !== searchGeneration) return
  completedSearchInputs = searchInputs
  completedSearchSource = source
  completedSearchResults = filteredQuery
  isSearching.value = false

  const filteredResultCount = filteredQuery.length

  showLoadMoreButton.value = filteredResultCount > searchDataLimit.value
  activeData.value = filteredResultCount < searchDataLimit.value ? filteredQuery : filteredQuery.slice(0, searchDataLimit.value)
  clampHistoryScroll()
}

// Clamping corrects an offset left past the end of results that became
// shorter. A mounting page has none, and measuring it forced a layout of the
// whole page before its first frame, which cost phones 30 to 70 ms per visit.
let historyMounted = false
function clampHistoryScroll() {
  if (!historyMounted) return
  nextTick(() => {
    const content = historyContent.value?.closest('.app > .routerView')
    if (content instanceof HTMLElement) {
      clampOverlayScrollTop(document.body, content)
    }
  })
}

const filterHistoryAsync = debounce(filterHistory, 250)

function scheduleHistorySearch() {
  searchGeneration++
  isSearching.value = true
  clampHistoryScroll()
  filterHistoryAsync()
}

function getHistoryRouterState() {
  const state = {}
  if (query.value.trim()) state.searchQueryText = query.value
  if (fromDate.value) state.fromDate = fromDate.value
  if (toDate.value) state.toDate = toDate.value
  if (channel.value) state.channel = channel.value
  if (hasFilters.value) state.searchDataLimit = searchDataLimit.value.toFixed(0)
  if (query.value.trim() && doCaseSensitiveSearch.value) state.doCaseSensitiveSearch = 'true'
  return state
}

const saveStateInRouter = useLibrarySearchRoute(
  '/history',
  ['fromDate', 'toDate', 'channel', 'searchQueryText', 'searchDataLimit', 'doCaseSensitiveSearch'],
  getHistoryRouterState,
  (state, limit) => {
    applyingRouteState = true
    fromDate.value = parseHistoryDate(state.fromDate) ? state.fromDate : ''
    toDate.value = parseHistoryDate(state.toDate) ? state.toDate : ''
    channel.value = typeof state.channel === 'string' ? state.channel : ''
    query.value = typeof state.searchQueryText === 'string' ? state.searchQueryText : ''
    doCaseSensitiveSearch.value = state.doCaseSensitiveSearch === 'true'
    searchDataLimit.value = limit
    applyingRouteState = false
    filterHistory()
  }
)

watch(fullData, filterHistory)

onMounted(() => {
  historyMounted = true
})

onBeforeUnmount(() => {
  searchGeneration++
  filterHistoryAsync.cancel()
})

</script>

<style scoped src="./History.css" />

<style scoped src="../../components/metadataRepair.css" />
