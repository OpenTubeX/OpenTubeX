<template>
  <FtSettingsSection
    :title="t('Settings.Download Settings.Download Settings')"
    :icon="['fas', 'download']"
  >
    <FtFlexBox class="downloadEnable">
      <FtToggleSwitch
        :label="t('Settings.Download Settings.Enable Downloads')"
        :default-value="enableDownloads"
        setting-key="enableDownloads"
        :compact="true"
        @change="enableDownloads = $event"
      />
    </FtFlexBox>
    <FtFlexBox
      v-if="enableDownloads"
      class="downloadActions"
    >
      <FtButton
        :label="t('Downloads.Open Downloads')"
        :icon="['fas', 'download']"
        @click="openDownloads"
      />
      <DownloadTemplateSettings />
      <AutomaticDownloadSettings v-if="!isIos" />
    </FtFlexBox>
    <div
      v-if="enableDownloads"
      class="downloadFieldGrid singleField"
    >
      <FtPathPicker
        :label="t('Settings.Download Settings.Download Folder')"
        :placeholder="defaultDownloadFolder"
        :supporting-text="downloadFolderRequired ? t('Downloads.Folder Required') : ''"
        :value="displayAndroidPath(ytDlpDownloadFolderPath)"
        :tooltip="downloadFolderTooltip"
        @browse="chooseDownloadFolder"
        @clear="store.dispatch('updateYtDlpDownloadFolderPath', '')"
      />
    </div>
    <div
      v-if="enableDownloads"
      class="settingsRows"
    >
      <FtSettingSwitchRow
        v-if="isCapacitor"
        setting="ytDlpDownloadOnlyOnUnmeteredNetworks"
        :title="t('Settings.Download Settings.Download Only on Unmetered Networks')"
        :description="t('Settings.Download Settings.Download Only on Unmetered Networks Description')"
        :tooltip="t('Tooltips.Download Settings.Download Only on Unmetered Networks')"
        :icon="['fas', 'wifi']"
      />
      <FtSettingSwitchRow
        setting="deleteWatchedVideoDownloads"
        :title="t('Settings.Download Settings.Remove Watched Videos')"
        :description="isCapacitor
          ? t('Settings.Download Settings.Remove Watched Videos Description')
          : t('Settings.Download Settings.Remove Watched Videos To Trash Description')"
        :tooltip="t('Tooltips.Download Settings.Remove Watched Videos')"
        :icon="['fas', 'eye']"
      />
      <FtSettingSwitchRow
        v-if="enableRssFeeds"
        setting="deleteListenedEpisodeDownloads"
        :title="t('Settings.Download Settings.Remove Listened Episodes')"
        :description="isCapacitor
          ? t('Settings.Download Settings.Remove Listened Episodes Description')
          : t('Settings.Download Settings.Remove Listened Episodes To Trash Description')"
        :tooltip="t('Tooltips.Download Settings.Remove Listened Episodes')"
        :icon="['fas', 'podcast']"
      />
    </div>
    <FtAdvancedSettings v-if="enableDownloads">
      <div class="downloadFieldGrid">
        <FtInput
          :icon="['fas', 'terminal']"
          :label="t('Settings.Download Settings.Global Additional yt-dlp Arguments')"
          :placeholder="t('Form Inputs.Global Arguments Hint')"
          :show-action-button="false"
          :show-label="true"
          :value="ytDlpDownloadCustomArgs"
          :tooltip="t('Tooltips.Download Settings.Global Additional yt-dlp Arguments')"
          @input="ytDlpDownloadCustomArgs = $event"
        />
        <FtSelect
          :icon="['fas', 'downloading']"
          :placeholder="t('Settings.Download Settings.Concurrent Downloads')"
          :value="ytDlpMaxConcurrentDownloads"
          setting-key="ytDlpMaxConcurrentDownloads"
          :select-names="['1', '2', '3', '4', '5', '6', '8', '10']"
          :select-values="[1, 2, 3, 4, 5, 6, 8, 10]"
          :tooltip="t('Tooltips.Download Settings.Concurrent Downloads')"
          @change="ytDlpMaxConcurrentDownloads = $event"
        />
        <FtInput
          input-type="number"
          min="0"
          :icon="['fas', 'gauge-high']"
          :label="t('Settings.Download Settings.Bandwidth Limit')"
          :placeholder="t('Form Inputs.Unlimited Hint')"
          :show-action-button="false"
          :show-label="true"
          :value="ytDlpDownloadBandwidthLimit"
          setting-key="ytDlpDownloadBandwidthLimit"
          :tooltip="t('Tooltips.Download Settings.Bandwidth Limit')"
          @input="ytDlpDownloadBandwidthLimit = $event"
        />
      </div>
    </FtAdvancedSettings>
  </FtSettingsSection>
</template>

<script setup>
import { displayAndroidPath } from '../../../helpers/androidStorage'
import { showToast } from '../../../helpers/utils'
import { DOWNLOADS_NEED_FOLDER, folders } from '../../../platform/folders'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtAdvancedSettings from '../../FtAdvancedSettings/FtAdvancedSettings.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtPathPicker from '../../FtPathPicker/FtPathPicker.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtButton from '../../FtButton/FtButton.vue'
import AutomaticDownloadSettings from './AutomaticDownloadSettings.vue'
import DownloadTemplateSettings from './DownloadTemplateSettings.vue'

import store from '../../../store/index'
import { useSetting } from '../../../composables/useSetting'
const isCapacitor = process.env.IS_CAPACITOR
const isIos = process.env.IS_IOS

const { t } = useI18n()

const enableDownloads = useSetting('enableDownloads')
// Only RSS feeds have episodes
const enableRssFeeds = computed(() => store.getters.getEnableRssFeeds)

/** @type {import('vue').ComputedRef<string>} */
const ytDlpDownloadFolderPath = computed(() => store.getters.getYtDlpDownloadFolderPath)
const downloadFolderRequired = computed(() => DOWNLOADS_NEED_FOLDER && ytDlpDownloadFolderPath.value === '')
// Android has no default folder
const defaultDownloadFolder = computed(() => {
  if (DOWNLOADS_NEED_FOLDER) return ''
  return isIos ? t('Downloads.App Folder') : t('Downloads.System Downloads Folder')
})
const downloadFolderTooltip = computed(() => {
  if (DOWNLOADS_NEED_FOLDER) return ''
  return isIos ? t('Tooltips.Download Settings.Download Folder iOS') : t('Tooltips.Download Settings.Download Folder')
})

const ytDlpDownloadCustomArgs = useSetting('ytDlpDownloadCustomArgs')
const ytDlpMaxConcurrentDownloads = useSetting('ytDlpMaxConcurrentDownloads')
const ytDlpDownloadBandwidthLimit = useSetting('ytDlpDownloadBandwidthLimit')

function openDownloads() {
  store.dispatch('showSettingsViewFromSettings', 'downloads')
}

async function chooseDownloadFolder() {
  try {
    await folders.choose('ytDlpDownloadFolderPath')
  } catch (error) {
    showToast({
      message: error?.message || t('Settings.Data Settings.Unable to write file'),
      icon: ['fas', 'circle-exclamation']
    })
  }
}
</script>

<style scoped>
.downloadEnable :deep(.switch-ctn.compact) {
  margin-block: var(--settings-control-margin);
}

/* Narrow windows stretch compact switches, so center the lone switch inside. */
.downloadEnable :deep(.switch-label) {
  justify-content: center;
}

.downloadActions {
  align-items: stretch;
  gap: 10px;
  justify-content: center;
  margin-block: var(--settings-control-margin);
}

.downloadActions :deep(.btn) {
  flex: 1 1 230px;
  inline-size: 100%;
  max-inline-size: 300px;
  block-size: auto;
  margin: 0;
  white-space: normal;
}

/* The fields line up in two columns. Each column leaves room after its field
   for the field's icons, which inputs and selects place differently. */
.downloadFieldGrid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 410px));
  justify-content: center;
  align-items: start;
  gap: 16px 12px;
}

.downloadFieldGrid.singleField {
  grid-template-columns: minmax(0, calc(340px + 2 * 84px));
  justify-items: center;
}

/* A field on its own is centered like the stacked fields below. */
.downloadFieldGrid.singleField > :deep(.ft-input-component) {
  --download-field-balance: max(0px, var(--input-indicator-space, 0px) - var(--settings-marker-gutter, 0px));

  margin-inline-start: var(--download-field-balance);
  max-inline-size: calc(100% - var(--input-indicator-space, 0px) - var(--download-field-balance));
}

.downloadFieldGrid > :deep(.ft-input-component) {
  inline-size: 340px;
  max-inline-size: calc(100% - var(--input-indicator-space, 0px));
}

.downloadFieldGrid > :deep(.select) {
  inline-size: calc(340px + var(--select-indicator-space));
  max-inline-size: 100%;
}

/* Stacked, each field is centered: the space before it balances its icons
   after it, minus the marker gutter. */
@container settings-content (inline-size <= 860px) {
  .downloadFieldGrid {
    grid-template-columns: minmax(0, calc(340px + 2 * 84px));
    justify-items: center;
  }

  .downloadFieldGrid > :deep(.ft-input-component) {
    --download-field-balance: max(0px, var(--input-indicator-space, 0px) - var(--settings-marker-gutter, 0px));

    margin-inline-start: var(--download-field-balance);
    max-inline-size: calc(100% - var(--input-indicator-space, 0px) - var(--download-field-balance));
  }

  .downloadFieldGrid > :deep(.select) {
    --download-field-balance: max(0px, var(--select-indicator-space) - var(--settings-marker-gutter, 0px));

    margin-inline-start: var(--download-field-balance);
    max-inline-size: calc(100% - var(--download-field-balance));
  }
}

</style>
