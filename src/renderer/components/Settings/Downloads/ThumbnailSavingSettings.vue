<template>
  <FtSettingsSection
    :title="t('Settings.Thumbnail Saving.Thumbnail Saving')"
    :icon="['fas', 'file-image']"
  >
    <FtFlexBox class="thumbnailSavingEnable">
      <FtToggleSwitch
        :label="t('Settings.Thumbnail Saving.Enable')"
        :default-value="enableThumbnailSaving"
        setting-key="enableThumbnailSaving"
        :compact="true"
        @change="value => store.dispatch('updateEnableThumbnailSaving', value)"
      />
    </FtFlexBox>
    <template v-if="enableThumbnailSaving">
      <p
        v-if="!supportsThumbnailFolder"
        class="thumbnailHint"
      >
        {{ t('Settings.Thumbnail Saving.Ask Where To Save Description') }}
      </p>
      <div class="thumbnailFieldGrid">
        <FtPathPicker
          v-if="supportsThumbnailFolder"
          :label="t('Settings.Thumbnail Saving.Folder')"
          :placeholder="t('Settings.Thumbnail Saving.Folder Placeholder')"
          :value="displayAndroidPath(thumbnailFolderPath)"
          @browse="chooseThumbnailFolder"
          @clear="store.dispatch('updateThumbnailFolderPath', '')"
        />
        <FtInput
          :tooltip="t('Settings.Thumbnail Saving.File Name Tooltip')"
          :label="t('Settings.Thumbnail Saving.File Name Label')"
          :icon="['fas', 'file-lines']"
          :placeholder="DEFAULT_THUMBNAIL_FILENAME_PATTERN"
          :value="thumbnailFilenamePattern"
          setting-key="thumbnailFilenamePattern"
          :show-label="true"
          :show-action-button="false"
          @input="handleFilenamePatternChanged"
        />
        <FtInput
          class="thumbnailFilenamePreview"
          :label="t('Form Inputs.Filename Preview')"
          :icon="['fas', 'file-image']"
          :value="filenameExample"
          :show-label="true"
          :show-action-button="false"
          :disabled="true"
        />
      </div>
      <div
        v-if="showAutomaticManager"
        class="thumbnailAutomatic"
      >
        <p class="thumbnailAutomaticHint">
          {{ t('Settings.Thumbnail Saving.Automatic Saving Description') }}
        </p>
        <AutomaticDownloadSettings v-if="!mediaDownloadsEnabled" />
      </div>
    </template>
  </FtSettingsSection>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtPathPicker from '../../FtPathPicker/FtPathPicker.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import AutomaticDownloadSettings from './AutomaticDownloadSettings.vue'

import store from '../../../store/index'
import { chooseAndroidDirectory, displayAndroidPath } from '../../../helpers/androidStorage'
import { DEFAULT_THUMBNAIL_FILENAME_PATTERN, parseThumbnailFileName } from '../../../helpers/thumbnailFileName'
import { supportsThumbnailFolder } from '../../../helpers/thumbnailSaving'
import { showToast } from '../../../helpers/utils'
import { supportsYtDlp } from '../../../helpers/ytDlpCapabilities'

const { t } = useI18n()

const enableThumbnailSaving = computed(() => store.getters.getEnableThumbnailSaving)
const thumbnailFolderPath = computed(() => store.getters.getThumbnailFolderPath)
const thumbnailFilenamePattern = computed(() => store.getters.getThumbnailFilenamePattern)
const mediaDownloadsEnabled = computed(() => supportsYtDlp && store.getters.getEnableDownloads)
// Automatic rules need a folder to save into without asking.
const showAutomaticManager = supportsThumbnailFolder

async function chooseThumbnailFolder() {
  try {
    if (process.env.IS_ELECTRON) {
      await window.ftElectron.chooseThumbnailFolder()
    } else {
      const path = await chooseAndroidDirectory()
      if (path) await store.dispatch('updateThumbnailFolderPath', path)
    }
  } catch (error) {
    showToast({ message: t('Thumbnail Save Failed', { error: error?.message ?? error }), icon: ['fas', 'circle-exclamation'] })
  }
}

const filenameExample = ref('')

/**
 * @param {string} pattern
 * @returns {boolean} whether the pattern is valid
 */
function updateFilenameExample(pattern) {
  try {
    const fileName = parseThumbnailFileName(pattern || DEFAULT_THUMBNAIL_FILENAME_PATTERN, {
      date: new Date(),
      videoId: 'dQw4w9WgXcQ',
      title: t('Settings.Thumbnail Saving.Example.Title'),
      channelName: t('Settings.Thumbnail Saving.Example.Channel')
    }, t)
    filenameExample.value = `${fileName}.jpg`
    return true
  } catch (error) {
    filenameExample.value = `❗ ${error.message}`
    return false
  }
}

// Also covers store-side changes, such as a reset or a synced pattern.
watch(thumbnailFilenamePattern, updateFilenameExample, { immediate: true })

/**
 * @param {string} input
 */
function handleFilenamePatternChanged(input) {
  const pattern = input.trim()
  if (updateFilenameExample(pattern)) {
    store.dispatch('updateThumbnailFilenamePattern', pattern || DEFAULT_THUMBNAIL_FILENAME_PATTERN)
  }
}
</script>

<style scoped>
.thumbnailSavingEnable :deep(.switch-ctn.compact) {
  margin-block: var(--settings-control-margin);
}

/* Narrow windows stretch compact switches, so center the lone switch inside. */
.thumbnailSavingEnable :deep(.switch-label) {
  justify-content: center;
}

.thumbnailFieldGrid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 410px));
  justify-content: center;
  align-items: start;
  gap: 16px 12px;
}

.thumbnailFieldGrid > :deep(.ft-input-component) {
  inline-size: 340px;
  max-inline-size: calc(100% - var(--input-indicator-space, 0px));
}

/* Long names fit the preview, which spans both columns up to the end of the
   second column's field. */
.thumbnailFieldGrid > .thumbnailFilenamePreview {
  grid-column: 1 / -1;
  inline-size: calc(100% - 70px);
}

.thumbnailAutomatic {
  display: grid;
  justify-items: center;
  gap: 10px;
  margin-block: var(--settings-control-margin);
  text-align: center;
}

.thumbnailHint {
  margin-block: 0 var(--settings-control-margin);
  text-align: center;
  color: var(--tertiary-text-color);
}

.thumbnailAutomaticHint {
  margin: 0;
  max-inline-size: 640px;
  color: var(--tertiary-text-color);
}

@container settings-content (inline-size <= 860px) {
  .thumbnailFieldGrid {
    grid-template-columns: minmax(0, calc(340px + 2 * 84px));
    justify-items: center;
  }

  .thumbnailFieldGrid > .thumbnailFilenamePreview {
    inline-size: 340px;
  }
}
</style>
