<template>
  <div class="downloadsPage">
    <!-- Without downloads, the empty state offers adding one instead -->
    <div
      v-if="downloads.length > 0"
      class="downloadsHeader"
    >
      <p>
        {{ t('Downloads.Total Size', { size: formattedTotalSize }) }}
      </p>
      <div class="downloadHeaderActions">
        <FtButton
          v-if="enableDownloads"
          :label="t('Downloads.Add Download')"
          :icon="['fas', 'plus']"
          theme="primary"
          @click="showUrlPrompt = true"
        />
        <template v-if="canChooseLocalFiles">
          <FtButton
            class="openFileButton"
            :label="t('Local Files.Open File')"
            :icon="['fas', 'folder-open']"
            variant="tonal"
            @click="openFile"
          />
          <FtIconButton
            class="openFileIconButton"
            :title="t('Local Files.Open File')"
            :icon="['fas', 'folder-open']"
            theme="base-no-default"
            @click="openFile"
          />
        </template>
        <div
          ref="queueActions"
          class="queueActions"
        >
          <FtButton
            v-for="item in queueMenuItems"
            :key="item.label"
            :label="item.label"
            :icon="item.icon"
            :text-color="null"
            :background-color="null"
            @click="item.run()"
          />
        </div>
        <FtIconButton
          v-if="queueMenuItems.length > 0 || cleanupMenuItems.length > 0"
          ref="bulkMenuButton"
          class="bulkMenuButton"
          :class="{ onlyQueueActions: cleanupMenuItems.length === 0 }"
          :title="t('Video.More Options')"
          :icon="['fas', 'ellipsis-vertical']"
          theme="base-no-default"
          :aria-expanded="false"
          @click="openBulkMenu"
        />
      </div>
    </div>

    <section
      v-if="activeDownloads.length > 0"
      class="downloadSection"
    >
      <h2>{{ t('Downloads.Downloading') }}</h2>
      <DownloadRow
        v-for="download in activeDownloads"
        :key="download.id"
        :download="download"
        @pause="controlDownload(download.id, 'pause')"
        @resume="controlDownload(download.id, 'resume')"
        @stop="controlDownload(download.id, 'stop')"
      />
    </section>

    <section
      v-if="queuedDownloads.length > 0"
      class="downloadSection"
    >
      <h2>{{ t('Downloads.Queue') }}</h2>
      <DownloadRow
        v-for="(download, index) in queuedDownloads"
        :key="download.id"
        :download="download"
        :queue-position="index + 1"
        :can-move-earlier="index > 0"
        :can-move-later="index < queuedDownloads.length - 1"
        @move="controlDownload(download.id, 'move', $event)"
        @pause="controlDownload(download.id, 'pause')"
        @resume="controlDownload(download.id, 'resume')"
      />
    </section>

    <section
      v-if="finishedDownloads.length > 0"
      class="downloadSection"
    >
      <div class="downloadSectionHeading">
        <h2>{{ t('Downloads.Downloaded') }}</h2>
        <div class="downloadSectionActions">
          <!-- iOS plays downloads in its own player, which has no queue -->
          <FtButton
            v-if="!IS_IOS && visibleFinishedDownloads.some(canPlayDownload)"
            class="playAllButton"
            :aria-label="t('Downloads.Play All')"
            :title="t('Downloads.Play All')"
            :icon="['fas', 'play']"
            variant="tonal"
            @click="playDownloadsFrom(0)"
          >
            <template #label>
              <span class="playAllLabel">{{ t('Downloads.Play All') }}</span>
            </template>
          </FtButton>
          <FtIconButton
            ref="selectButton"
            :title="t('Downloads.Select Downloads')"
            :icon="['fas', 'check-double']"
            :aria-pressed="selecting"
            theme="secondary"
            @click="selecting ? endSelection() : startSelection()"
          />
          <FtIconButton
            v-if="completedDownloads.length > 0"
            :title="t('Search Filters.Search Filters')"
            :icon="['fas', 'filter']"
            :aria-expanded="showDownloadFilters"
            theme="secondary"
            @click="showDownloadFilters = !showDownloadFilters"
          />
        </div>
      </div>
      <div
        v-if="showDownloadFilters"
        class="downloadFilterPanel"
      >
        <FtInput
          class="downloadSearch"
          input-type="search"
          :placeholder="t('Search Bar.Search')"
          :icon="['fas', 'magnifying-glass']"
          :label="t('Downloads.Search Completed')"
          :show-label="true"
          :show-action-button="false"
          :value="downloadQuery"
          @input="downloadQuery = $event"
        />
        <div class="downloadFilters">
          <FtSelect
            :placeholder="t('Downloads.Format')"
            :value="formatFilter"
            :select-names="formatNames"
            :select-values="formatValues"
            @change="formatFilter = $event"
          />
          <FtSelect
            :placeholder="t('Search Filters.Time.Time')"
            :value="dateFilter"
            :select-names="dateNames"
            :select-values="dateValues"
            @change="dateFilter = $event"
          />
          <FtSelect
            :placeholder="t('Global.Sort By')"
            :value="sortOrder"
            :select-names="sortNames"
            :select-values="sortValues"
            @change="sortOrder = $event"
          />
        </div>
      </div>
      <p
        v-if="completedDownloads.length > 0 && visibleCompletedDownloads.length === 0"
        class="downloadNoResults"
        role="status"
      >
        {{ t('Downloads.No Matching Downloads') }}
      </p>
      <div
        v-if="selecting"
        class="selectionToolbar"
        data-android-back-selection
        role="toolbar"
        :aria-label="selectedCountText"
      >
        <FtCheckboxList
          class="selectionCheckbox"
          hide-labels
          :model-value="allShownSelected === true ? ['all'] : []"
          :labels="[t('Profile.Select All')]"
          :values="['all']"
          :indeterminate-values="allShownSelected === 'mixed' ? ['all'] : []"
          :disabled="visibleFinishedDownloads.length === 0"
          @update:model-value="toggleAllShown"
        />
        <span
          class="selectedCount"
          aria-live="polite"
        >{{ selectedCountText }}</span>
        <FtButton
          v-for="action in selectionActions"
          :key="action.id"
          class="selectionAction"
          :class="action.id"
          :aria-label="action.label"
          :title="action.label"
          :icon="action.icon"
          :theme="action.id === 'remove' ? 'destructive' : null"
          :disabled="!action.enabled"
          variant="text"
          @click="action.run"
        >
          <template #label>
            <span class="selectionActionLabel">{{ action.label }}</span>
          </template>
        </FtButton>
        <FtIconButton
          ref="selectionMenuButton"
          :title="t('Video.More Options')"
          :icon="['fas', 'ellipsis-vertical']"
          theme="base-no-default"
          :aria-expanded="false"
          :disabled="selectedDownloads.length === 0"
          @click="openSelectionMenu"
        />
        <FtIconButton
          :title="t('Tutorial.Done')"
          :icon="['fas', 'check']"
          theme="base-no-default"
          @click="endSelection"
        />
      </div>
      <!-- Progress updates of running downloads re-render the page, which
           skips these rows unless their own download changed. Rows far from
           the viewport keep only their height. -->
      <DownloadRow
        v-for="(download, index) in visibleFinishedDownloads"
        :key="download.id"
        v-memo="[download, retryingDownloadIds.includes(download.id), selecting, selectedIds.has(download.id)]"
        :download="download"
        :selecting="selecting"
        :selected="selectedIds.has(download.id)"
        :retrying="retryingDownloadIds.includes(download.id)"
        windowed
        :first-screen="index < FIRST_SCREEN_ROWS"
        @clear="clearDownloads([download.id])"
        @open="openDownload(download.id)"
        @play="playDownload(download)"
        @play-from-here="playDownloadsFrom(visibleFinishedDownloads.findIndex(({ id }) => id === download.id))"
        @queue="queueDownloads([download])"
        @queue-next="queueDownloads([download], true)"
        @remove="pendingRemoval = [download]"
        @retry="retryDownload(download)"
        @share="shareDownload(download.id)"
        @toggle="toggleRow(download.id)"
        @click.capture="rememberRangeClick"
      />
    </section>

    <section
      v-if="canceledDownloads.length > 0"
      class="downloadSection"
    >
      <h2>{{ t('Downloads.Canceled') }}</h2>
      <DownloadRow
        v-for="(download, index) in canceledDownloads"
        :key="download.id"
        :download="download"
        :retrying="retryingDownloadIds.includes(download.id)"
        windowed
        :first-screen="index < FIRST_SCREEN_ROWS"
        @clear="clearDownloads([download.id])"
        @retry="retryDownload(download)"
      />
    </section>

    <FtStatusMessage
      v-if="downloads.length === 0"
      tone="neutral"
      :icon="['fas', 'download']"
      :message="t('Downloads.No Downloads')"
      :description="t('Downloads.No Downloads Description')"
    >
      <FtButton
        v-if="enableDownloads"
        :label="t('Downloads.Add Download')"
        :icon="['fas', 'plus']"
        theme="primary"
        @click="showUrlPrompt = true"
      />
      <FtButton
        v-if="canChooseLocalFiles"
        :label="t('Local Files.Open File')"
        :icon="['fas', 'folder-open']"
        variant="tonal"
        @click="openFile"
      />
    </FtStatusMessage>
    <FtPrompt
      v-if="showUrlPrompt && enableDownloads"
      autosize
      :label="t('Downloads.Add Download')"
      @click="showUrlPrompt = false"
    >
      <div class="addDownloadPrompt">
        <FtInput
          input-type="url"
          :icon="['fas', 'link']"
          :label="t('Form Inputs.Video URL')"
          :placeholder="t('Form Inputs.Paste Link')"
          :show-label="true"
          :show-action-button="false"
          :value="downloadUrl"
          :maxlength="8192"
          @input="downloadUrl = $event"
          @keydown.enter.prevent="openDownloadOptions"
        />
        <FtFlexBox>
          <FtButton
            :label="t('Video.Next')"
            :icon="['fas', 'arrow-right']"
            :disabled="!validDownloadUrl"
            theme="primary"
            @click="openDownloadOptions"
          />
          <FtButton
            :label="t('Cancel')"
            :icon="['fas', 'xmark']"
            :text-color="null"
            :background-color="null"
            @click="showUrlPrompt = false"
          />
        </FtFlexBox>
        <FtFlexBox>
          <FtButton
            variant="text"
            :label="t('Downloads.Saved Twitch VOD.Add')"
            :icon="['fas', 'folder-open']"
            @click="openLocalVodPrompt"
          />
          <!-- Both apps only exist for Android, so iOS doesn't offer it -->
          <FtButton
            v-if="!IS_IOS"
            variant="text"
            :label="t('Downloads.Import From App.Title')"
            :icon="['fas', 'file-arrow-down']"
            @click="openImportPrompt"
          />
        </FtFlexBox>
      </div>
    </FtPrompt>
    <AddLocalTwitchVodPrompt
      v-if="showLocalVodPrompt && enableDownloads"
      @added="handleLocalVodAdded"
      @close="showLocalVodPrompt = false"
    />
    <ImportDownloadsPrompt
      v-if="showImportPrompt && enableDownloads"
      @close="showImportPrompt = false"
    />
    <WatchVideoDownloadPrompt
      v-if="enableDownloads && selectedDownloadUrl"
      :key="selectedDownloadUrl"
      :external-url="selectedDownloadUrl"
      :title="selectedDownloadUrl"
      @close="selectedDownloadUrl = ''"
    />
    <DownloadRemovePrompt
      v-if="pendingRemoval !== null"
      :downloads="pendingRemoval"
      @close="pendingRemoval = null"
    />
    <FtPrompt
      v-if="pendingClear !== null"
      autosize
      is-first-option-destructive
      :label="t('Downloads.Clear From List')"
      :extra-labels="[t('Profile.{number} selected', { number: pendingClear.length }), t('Downloads.Cleared Files Stay')]"
      :option-names="[t('Downloads.Clear From List'), t('Cancel')]"
      :option-values="['clear', 'cancel']"
      :option-icons="[['fas', 'xmark'], ['fas', 'arrow-left']]"
      @click="answerClearPrompt"
    />
  </div>
</template>

<script setup>
import { ytDlp } from '../../helpers/ytDlp'
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AddLocalTwitchVodPrompt from './AddLocalTwitchVodPrompt.vue'
import DownloadRow from './DownloadRow.vue'
import ImportDownloadsPrompt from './ImportDownloadsPrompt.vue'
import DownloadRemovePrompt from '../../components/DownloadRemovePrompt/DownloadRemovePrompt.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtCheckboxList from '../../components/FtCheckboxList/FtCheckboxList.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtInput from '../../components/FtInput/FtInput.vue'
import FtPrompt from '../../components/FtPrompt/FtPrompt.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import WatchVideoDownloadPrompt from '../../components/WatchVideoDownloadPrompt/lazyWatchVideoDownloadPrompt'
import { isYtDlpMediaUrl } from '../../../ytDlpMediaUrl'
import { canChooseLocalFiles } from '../../platform/localFiles'
import store from '../../store/index'
import { formatBytes } from '../../helpers/fileSize'
import { canPlayDownload, downloadQueueVideos, playDownloadedFile, playDownloadsInOrder, refreshDownloadRecords } from '../../helpers/downloadPlayback'
import { downloadFormats, downloadSortOrders, filterCompletedDownloads } from '../../helpers/downloadFilters'
import { downloadStartFailedMessage } from '../../helpers/downloadErrors'
import { addDownloadsToPlaylist, canSaveDownloadInPlaylist } from '../../helpers/downloadLinkSwipes'
import { canRemoveDownloadFiles } from '../../helpers/downloadRemoval'
import { UNFINISHED_DOWNLOAD_STATUSES } from '../../helpers/downloadStatuses'
import { showToast } from '../../helpers/utils'
import { openButtonMenu } from '../../helpers/buttonMenu'
import { useRowSelection } from '../../composables/useRowSelection'
import { useSettingsOverlay } from '../../composables/useSettingsOverlay'

// More finished rows than fit in a tall window mount with the page; later
// ones mount as they come near the viewport.
const FIRST_SCREEN_ROWS = 20
const IS_IOS = !!process.env.IS_IOS

const { locale, t } = useI18n()
const router = useRouter()
const pendingRemoval = ref(null)
const showUrlPrompt = ref(false)
const showLocalVodPrompt = ref(false)
const showImportPrompt = ref(false)
const downloadUrl = ref('')
const selectedDownloadUrl = ref('')
const enableDownloads = computed(() => store.getters.getEnableDownloads)
const validDownloadUrl = computed(() => isYtDlpMediaUrl(downloadUrl.value.trim()))
const retryingDownloadIds = ref([])
const showDownloadFilters = ref(false)
const downloadQuery = ref('')
const formatFilter = ref('')
const dateFilter = ref('')
const sortOrder = ref('date-desc')
const dateValues = ['', 'week', 'month', 'year']
// Only adding or removing downloads changes the keys, so the newest first order
// is sorted once for them. Progress updates replace a download under its key.
const downloadKeys = computed(() => Object.keys(store.getters.getYtDlpDownloads).sort((a, b) => Number(b) - Number(a)))
const downloads = computed(() => {
  const records = store.getters.getYtDlpDownloads
  return downloadKeys.value.map(key => records[key])
})
const activeDownloads = computed(() => downloads.value.filter(download => (
  ['preparing', 'downloading', 'processing', 'pausing'].includes(download.status) ||
  (download.status === 'paused' && download.started === true)
)))
const queuedDownloads = computed(() => downloads.value
  .filter(download => download.status === 'queued' || (download.status === 'paused' && download.started !== true))
  .sort((a, b) => (a.queuePosition ?? a.id) - (b.queuePosition ?? b.id)))
/**
 * Progress updates replace only the running download, so lists without it
 * keep their array, and the lists and filters built from them stay as they are.
 * @param {object[] | undefined} previous
 * @param {object[]} next
 */
function keepUnchangedList(previous, next) {
  return previous?.length === next.length && next.every((download, index) => download === previous[index]) ? previous : next
}
const canceledDownloads = computed(previous => keepUnchangedList(previous, downloads.value.filter(download => download.status === 'cancelled')))
const finishedDownloads = computed(previous => keepUnchangedList(previous, downloads.value.filter(download => (
  download.status !== 'cancelled' && !UNFINISHED_DOWNLOAD_STATUSES.has(download.status)
))))
const completedDownloads = computed(() => finishedDownloads.value.filter(download => download.status === 'completed'))
const otherFinishedDownloads = computed(() => finishedDownloads.value.filter(download => download.status !== 'completed'))
const formatValues = computed(() => ['', ...new Set(completedDownloads.value.flatMap(downloadFormats))].sort((a, b) => a.localeCompare(b)))
const formatNames = computed(() => formatValues.value.map(format => format === '' ? t('Downloads.All Formats') : format.toUpperCase()))
const dateNames = computed(() => [t('Search Filters.Time.Any Time'), t('Search Filters.Time.This Week'), t('Search Filters.Time.This Month'), t('Search Filters.Time.This Year')])
const sortOrders = computed(() => downloadSortOrders(t))
const sortValues = computed(() => sortOrders.value.map(({ value }) => value))
const sortNames = computed(() => sortOrders.value.map(({ label }) => label))
const visibleCompletedDownloads = computed(() => filterCompletedDownloads(completedDownloads.value, {
  query: downloadQuery.value,
  format: formatFilter.value,
  period: dateFilter.value,
  sort: sortOrder.value,
  locale: locale.value
}))
const visibleFinishedDownloads = computed(() => [...visibleCompletedDownloads.value, ...otherFinishedDownloads.value])
watch(() => completedDownloads.value.length, count => {
  if (count === 0) {
    showDownloadFilters.value = false
    downloadQuery.value = ''
    formatFilter.value = ''
    dateFilter.value = ''
    sortOrder.value = 'date-desc'
  }
})
// region selection

const selecting = ref(false)
const pendingClear = ref(null)
const {
  selectedIds, allShownSelected, clearSelection, toggleAllShown, rememberRangeClick, toggleRow,
} = useRowSelection(() => visibleFinishedDownloads.value.map(({ id }) => id))
// Only what the filters show counts as selected, so that nothing out of sight is removed
const selectedDownloads = computed(() => selecting.value
  ? visibleFinishedDownloads.value.filter(({ id }) => selectedIds.value.has(id))
  : [])
const selectedCountText = computed(() => t('Profile.{number} selected', { number: selectedDownloads.value.length }))

function startSelection() {
  selecting.value = true
}

const selectButton = useTemplateRef('selectButton')
/** @returns {boolean} whether there was a selection to end */
function endSelection() {
  const ended = selecting.value
  // The focused control goes away, and without focus in the window its keys would stop working
  if (ended && document.activeElement?.closest('.selectionToolbar, .selectionCheckbox')) {
    selectButton.value?.$el.querySelector('button').focus({ preventScroll: true })
  }
  selecting.value = false
  pendingClear.value = null
  clearSelection()
  return ended
}
defineExpose({ endSelection })

// Once the selected downloads left the list, such as after removing them, the others get their actions back
watch(() => selecting.value && selectedIds.value.size > 0 && !finishedDownloads.value.some(({ id }) => selectedIds.value.has(id)), gone => {
  if (gone) endSelection()
})
watch(() => finishedDownloads.value.length === 0, none => { if (none) endSelection() })

const selectionActions = computed(() => [
  !store.getters.getHidePlaylists && {
    id: 'playlist',
    label: t('User Playlists.Add to Playlist'),
    icon: ['fac', 'playlist-add'],
    enabled: selectedDownloads.value.some(canSaveDownloadInPlaylist),
    run: () => addDownloadsToPlaylist(selectedDownloads.value),
  },
  // iOS plays downloads in its own player, which has no queue
  !IS_IOS && {
    id: 'queue',
    label: t('Video.Add to Queue'),
    icon: ['fas', 'add-to-queue'],
    enabled: selectedDownloads.value.some(canPlayDownload),
    run: () => queueDownloads(selectedDownloads.value),
  },
  {
    id: 'remove',
    label: t('Downloads.Remove Files'),
    icon: ['fas', 'trash'],
    enabled: selectedDownloads.value.some(canRemoveDownloadFiles),
    run: () => { pendingRemoval.value = selectedDownloads.value },
  },
].filter(Boolean))
// Narrow pages have no room for the button of the queue, so the menu has it there
const menuHasQueueAction = ref(false)
const selectionMenuItems = computed(() => [
  ...(menuHasQueueAction.value ? selectionActions.value.filter(({ id }) => id === 'queue') : []),
  {
    label: t('Downloads.Clear From List'),
    icon: ['fas', 'xmark'],
    enabled: true,
    run: () => { pendingClear.value = selectedDownloads.value.map(({ id }) => id) },
  },
])
const selectionMenuButton = useTemplateRef('selectionMenuButton')
function openSelectionMenu() {
  const button = selectionMenuButton.value.$el
  const queueButton = button.parentElement.querySelector('.selectionAction.queue')
  menuHasQueueAction.value = queueButton !== null && getComputedStyle(queueButton).display === 'none'
  openButtonMenu(button.querySelector('button'), selectionMenuItems, t('Video.More Options'))
}

/** @param {'clear' | 'cancel' | null} option */
function answerClearPrompt(option) {
  const ids = pendingClear.value
  pendingClear.value = null
  if (option === 'clear') return clearDownloads(ids)
}

// endregion selection

// Pausing all leaves live recordings running
const pausableDownloads = computed(() => downloads.value.filter(download => (
  ['queued', 'preparing', 'downloading', 'processing'].includes(download.status) && download.live !== true
)))
const resumableDownloads = computed(() => downloads.value.filter(download => ['paused', 'pausing'].includes(download.status)))
const failedDownloads = computed(() => finishedDownloads.value.filter(download => download.status === 'failed'))
const clearableDownloads = computed(() => downloads.value.filter(download => (
  ['failed', 'cancelled', 'skipped'].includes(download.status) ||
  (download.status === 'completed' && download.availability === 'missing')
)))
const queueMenuItems = computed(() => [
  pausableDownloads.value.length > 0 && { label: t('Downloads.Pause All'), icon: ['fas', 'pause'], run: () => queueAction('pause-all') },
  resumableDownloads.value.length > 0 && { label: t('Downloads.Resume All'), icon: ['fas', 'play'], run: () => queueAction('resume-all') },
].filter(Boolean).map(item => ({ enabled: true, ...item })))
const cleanupMenuItems = computed(() => [
  failedDownloads.value.length > 0 && { label: t('Downloads.Retry All'), icon: ['fas', 'arrows-rotate'], run: () => queueAction('retry-all') },
  clearableDownloads.value.length > 0 && { label: t('Downloads.Clean Up List'), detail: t('Downloads.Clear Failed Canceled Skipped And Missing'), icon: ['fas', 'trash'], run: clearFailedAndMissing },
].filter(Boolean).map(item => ({ enabled: true, ...item })))
// Narrow pages hide the buttons for the queue, so the menu has them there
const menuHasQueueActions = ref(false)
const bulkMenuItems = computed(() => [...(menuHasQueueActions.value ? queueMenuItems.value : []), ...cleanupMenuItems.value])
const queueActions = useTemplateRef('queueActions')
const bulkMenuButton = useTemplateRef('bulkMenuButton')
function openBulkMenu() {
  menuHasQueueActions.value = getComputedStyle(queueActions.value).display === 'none'
  openButtonMenu(bulkMenuButton.value.$el.querySelector('button'), bulkMenuItems, t('Video.More Options'))
}
function closeMenus() {
  for (const items of [bulkMenuItems, selectionMenuItems]) {
    window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail: items }))
  }
}
useSettingsOverlay(closeMenus)
onBeforeUnmount(closeMenus)
// iOS and Android keep the size recorded at download time after the files are deleted.
const totalSizeBytes = computed(() => downloads.value.reduce((total, download) => (
  download.availability === 'missing' ? total : total + (download.sizeBytes ?? 0)
), 0))
const formattedTotalSize = computed(() => formatBytes(totalSizeBytes.value))

function openDownloadOptions() {
  if (!validDownloadUrl.value) return
  selectedDownloadUrl.value = downloadUrl.value.trim()
  showUrlPrompt.value = false
  downloadUrl.value = ''
}

function openFile() {
  store.commit('setShowOpenFilePrompt', true)
}

function openLocalVodPrompt() {
  showUrlPrompt.value = false
  showLocalVodPrompt.value = true
}

function openImportPrompt() {
  showUrlPrompt.value = false
  showImportPrompt.value = true
}

function handleLocalVodAdded() {
  showLocalVodPrompt.value = false
  refreshDownloads().catch(error => console.warn('Could not refresh download history', error))
}

watch(enableDownloads, enabled => {
  if (!enabled) {
    showUrlPrompt.value = false
    showLocalVodPrompt.value = false
    showImportPrompt.value = false
    selectedDownloadUrl.value = ''
  }
})

/** @param {number[]} [ids] the only downloads to refresh, all by default */
function refreshDownloads(ids) {
  return refreshDownloadRecords(ytDlp, store, ids)
}

// The utility window stays cached after closing. Refresh on every opening so
// file availability and history remain current without rebuilding the view.
watch(() => store.getters.getSettingsWindowOpen, open => {
  if (open) {
    refreshDownloads().catch(error => console.warn('Could not refresh download history', error))
  } else if (!store.getters.getSettingsWindowMinimized) {
    showUrlPrompt.value = false
    showLocalVodPrompt.value = false
    showImportPrompt.value = false
    selectedDownloadUrl.value = ''
    pendingRemoval.value = null
    endSelection()
  }
}, { immediate: true })

watch(
  () => downloads.value
    .filter(download => download.status === 'completed' && download.sizeBytes === undefined)
    .map(download => download.id)
    .join(','),
  ids => {
    if (ids !== '') refreshDownloads(ids.split(',').map(Number)).catch(error => console.warn('Could not refresh download sizes', error))
  }
)

async function clearDownloads(ids) {
  if (!await ytDlp.ytDlpClearDownloads(ids)) {
    showToast({ message: t('Settings.Storage Settings.Cleanup Failed'), icon: ['fas', 'circle-exclamation'] })
  }
}
function clearFailedAndMissing() {
  return clearDownloads(clearableDownloads.value.map(download => download.id))
}
async function controlDownload(id, action, value) {
  await ytDlp.ytDlpControlDownload(id, action, value)
}
async function queueAction(action) {
  await ytDlp.ytDlpQueueAction(action)
  await refreshDownloads()
}
async function openDownload(id) {
  if (!await ytDlp.ytDlpOpenDownload(id)) {
    await refreshDownloads([id])
    showToast({ message: t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] })
  }
}
async function shareDownload(id) {
  if (!await ytDlp.ytDlpShareDownload(id)) {
    await refreshDownloads([id])
    showToast({ message: t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] })
  }
}
/** @param {object[]} downloads @param {boolean} [playNext] */
async function queueDownloads(downloads, playNext = false) {
  const records = new Map((await refreshDownloads(downloads.map(({ id }) => id))).map(record => [record.id, record]))
  const videos = downloads.flatMap(({ id }) => records.has(id) ? downloadQueueVideos(records.get(id)) : [])
  if (videos.length === 0) {
    showToast({ message: t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] })
    return
  }

  store.commit('addVideosToWatchQueue', { videos, playNext })
  const message = downloads.length > 1
    ? t('Search Bar.Videos Added to Queue', { count: videos.length }, videos.length)
    : playNext ? t('Video.Added to Play Next') : t('Video.Added to Queue')
  showToast({ message, icon: ['fas', 'queue'] })
}
const playbackActions = {
  refreshDownloads,
  navigate: route => {
    store.dispatch('hideSettingsWindow')
    return router.push(route)
  },
  fileNotFound: () => showToast({ message: t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] }),
}
async function playDownload(download) {
  return playDownloadedFile(download.id, null, {
    ...playbackActions,
    playNative: (id, path) => ytDlp.ytDlpPlayDownload(id, path),
  })
}
/** Plays the list as it is filtered and sorted. @param {number} index the first download to play */
async function playDownloadsFrom(index) {
  return playDownloadsInOrder(visibleFinishedDownloads.value.slice(index).map(({ id }) => id), {
    ...playbackActions,
    store,
    toFullPath: route => router.resolve(route).fullPath,
  })
}
async function retryDownload(download) {
  if (retryingDownloadIds.value.includes(download.id)) return
  retryingDownloadIds.value = [...retryingDownloadIds.value, download.id]

  // Download records in the store are Vue proxies, which Electron IPC cannot
  // clone. Retry payloads are JSON-compatible by definition, so detach them
  // before sending them back to the main process.
  const retryPayload = download.retryPayload
    ? JSON.parse(JSON.stringify(download.retryPayload))
    : {
        videoId: download.videoId,
        playlistId: download.playlistId,
        isPlaylist: Boolean(download.playlistId),
        title: download.title,
        thumbnail: download.thumbnail,
        mode: download.mode,
        template: download.template
      }
  let result
  try {
    result = await ytDlp.ytDlpDownload(retryPayload, download.id)
  } catch (error) {
    console.error('Could not retry download', error)
  } finally {
    retryingDownloadIds.value = retryingDownloadIds.value.filter(id => id !== download.id)
  }
  if (result == null || !('id' in result)) {
    showToast({ message: downloadStartFailedMessage(result, retryPayload.customArgs, store.getters.getYtDlpDownloadCustomArgs, t), icon: ['fas', 'circle-exclamation'] })
    return
  }

  if (result.id !== download.id) await clearDownloads([download.id])
}
</script>

<style scoped src="./Downloads.css" />
