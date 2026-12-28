<template>
  <section class="optionSection">
    <FtInput
      :icon="['fas', 'file-lines']"
      :label="t('Downloads.File Name Template')"
      placeholder="{title}.{ext}"
      :tooltip="fileNameTemplateHelp"
      :invalid="filenameTemplateInvalid"
      :supporting-text="filenameTemplateInvalid ? t('Downloads.File Name Template Invalid') : ''"
      :show-action-button="false"
      :show-label="true"
      :value="options.filenameTemplate"
      @input="emit('set-option', 'filenameTemplate', $event)"
    />
    <FtPathPicker
      class="folderPicker"
      :label="t('Settings.Download Settings.Download Folder')"
      :placeholder="defaultFolder"
      :value="displayAndroidPath(options.folder)"
      @browse="chooseFolder"
      @clear="emit('set-option', 'folder', '')"
    />
  </section>

  <section class="optionSection">
    <h3>{{ t('Downloads.Time Range and Chapters') }}</h3>
    <div class="segmentGrid">
      <FtInput
        :icon="['fas', 'clock']"
        :label="t('Downloads.Start Time')"
        :input-filter="filterDownloadTimeInput"
        placeholder="HH:MM:SS"
        :disabled="subtitlesOnly"
        :invalid="invalidTimes.start"
        :supporting-text="invalidTimes.start ? t('Downloads.Time Range Invalid') : ''"
        :show-action-button="false"
        :show-label="true"
        :value="options.startTime"
        @input="emit('set-option', 'startTime', $event)"
      />
      <span
        class="timeRangeSeparator"
        aria-hidden="true"
      />
      <FtInput
        :icon="['fas', 'clock']"
        :label="t('Downloads.End Time')"
        :input-filter="filterDownloadTimeInput"
        placeholder="HH:MM:SS"
        :disabled="subtitlesOnly"
        :invalid="invalidTimes.end"
        :supporting-text="invalidTimes.end ? t('Downloads.Time Range Invalid') : ''"
        :show-action-button="false"
        :show-label="true"
        :value="options.endTime"
        @input="emit('set-option', 'endTime', $event)"
      />
    </div>
    <div class="toggleGrid cutToggles">
      <FtToggleSwitch
        compact
        :label="t('Downloads.Precise Cuts')"
        :tooltip="t('Downloads.Precise Cuts Help')"
        :default-value="!subtitlesOnly && options.preciseCuts"
        :disabled="subtitlesOnly"
        @change="emit('set-option', 'preciseCuts', $event)"
      />
      <FtToggleSwitch
        compact
        :label="t('Downloads.Split by Chapters')"
        :default-value="!subtitlesOnly && options.splitChapters"
        :disabled="subtitlesOnly"
        @change="emit('set-option', 'splitChapters', $event)"
      />
    </div>
    <slot name="chapters" />
  </section>

  <section class="optionSection">
    <h3>{{ t('Settings.SponsorBlock Settings.SponsorBlock Settings') }}</h3>
    <div class="centeredToggle">
      <FtToggleSwitch
        compact
        :label="t('Downloads.Remove Segments')"
        :default-value="!subtitlesOnly && options.removeSponsorblock"
        :disabled="subtitlesOnly"
        @change="emit('set-option', 'removeSponsorblock', $event)"
      />
    </div>
    <div
      :class="{ disabledOptions: !sponsorBlockCategoriesEnabled }"
      :inert="!sponsorBlockCategoriesEnabled"
      :aria-disabled="!sponsorBlockCategoriesEnabled"
    >
      <FtCheckboxList
        v-model="sponsorBlockCategories"
        class="sponsorCategories"
        :labels="sponsorBlockCategoryLabels"
        :values="DOWNLOAD_SPONSORBLOCK_CATEGORIES"
      />
    </div>
  </section>

  <section class="optionSection">
    <h3>{{ t('Downloads.Subtitles and Metadata') }}</h3>
    <div class="toggleGrid">
      <FtToggleSwitch
        compact
        :label="t('Downloads.Embed Cover Art')"
        :default-value="!subtitlesOnly && options.embedThumbnail"
        :disabled="subtitlesOnly"
        @change="emit('set-option', 'embedThumbnail', $event)"
      />
      <FtToggleSwitch
        compact
        :label="t('Downloads.Embed Metadata')"
        :default-value="!subtitlesOnly && options.embedMetadata"
        :disabled="subtitlesOnly"
        @change="emit('set-option', 'embedMetadata', $event)"
      />
      <FtToggleSwitch
        compact
        :label="t('Downloads.Include Subtitles')"
        :default-value="subtitlesOnly || options.includeSubtitles"
        :disabled="subtitlesOnly"
        @change="emit('set-option', 'includeSubtitles', $event)"
      />
      <FtToggleSwitch
        compact
        :label="t('Downloads.Embed Subtitles')"
        :default-value="!subtitlesOnly && options.embedSubtitles"
        :disabled="subtitlesOnly || !options.includeSubtitles"
        @change="emit('set-option', 'embedSubtitles', $event)"
      />
      <FtToggleSwitch
        v-if="chatReplay"
        compact
        :label="t('Downloads.Save Chat Replay')"
        :default-value="!subtitlesOnly && options.saveChat"
        :disabled="subtitlesOnly"
        @change="emit('set-option', 'saveChat', $event)"
      />
    </div>
    <!-- A select replaces the field where the languages are known -->
    <slot name="subtitle-languages">
      <FtInput
        class="subtitleLanguages"
        :icon="['fas', 'language']"
        :label="t('Downloads.Subtitle Languages')"
        placeholder="en.*,de.*"
        :tooltip="t('Downloads.Subtitle Languages Help')"
        :disabled="!subtitlesOnly && !options.includeSubtitles"
        :show-action-button="false"
        :show-label="true"
        :value="options.subtitleLanguages"
        @input="emit('set-option', 'subtitleLanguages', $event)"
      />
    </slot>
  </section>

  <section class="optionSection">
    <FtInput
      :icon="['fas', 'terminal']"
      :label="t('Downloads.Additional yt-dlp Arguments')"
      :placeholder="t('Form Inputs.Download Arguments Hint')"
      :show-action-button="false"
      :show-label="true"
      :value="options.customArgs"
      @input="emit('set-option', 'customArgs', $event)"
    />
  </section>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtCheckboxList from '../FtCheckboxList/FtCheckboxList.vue'
import FtInput from '../FtInput/FtInput.vue'
import FtPathPicker from '../FtPathPicker/FtPathPicker.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../store/index'
import { displayAndroidPath } from '../../helpers/androidStorage'
import { ERROR_TOAST_ICON, showToast } from '../../helpers/utils'
import { DOWNLOADS_NEED_FOLDER, folders } from '../../platform/folders'
import { DOWNLOAD_SPONSORBLOCK_CATEGORIES, filterDownloadTimeInput, invalidDownloadTimes } from '../../helpers/downloadTemplates'
import { isSafeDownloadFilenameTemplate } from '../../../ytDlpArguments'

// The options of a download below its media type, quality, and formats. The
// parents stack the toggles and categories where their form gets narrow.
const props = defineProps({
  /** The options that `baseDownloadOptions` lists */
  options: {
    type: Object,
    required: true
  },
  chatReplay: {
    type: Boolean,
    default: true
  }
})

/** `set-option` passes the option's key and its new value */
const emit = defineEmits(['set-option'])
const { t } = useI18n()

const subtitlesOnly = computed(() => props.options.mode === 'subtitles')
const filenameTemplateInvalid = computed(() => !isSafeDownloadFilenameTemplate(props.options.filenameTemplate))
const invalidTimes = computed(() => invalidDownloadTimes(props.options))
const defaultFolder = computed(() => {
  const folder = store.getters.getYtDlpDownloadFolderPath
  if (folder !== '') return displayAndroidPath(folder)
  // Android has no default folder
  if (DOWNLOADS_NEED_FOLDER) return ''
  return process.env.IS_IOS ? t('Downloads.App Folder') : t('Downloads.System Downloads Folder')
})
async function chooseFolder() {
  try {
    const folder = await folders.chooseForTemplate()
    if (folder !== null) emit('set-option', 'folder', folder)
  } catch (error) {
    showToast({ message: error?.message || t('Settings.Data Settings.Unable to write file'), icon: ERROR_TOAST_ICON })
  }
}
const sponsorBlockCategoriesEnabled = computed(() => !subtitlesOnly.value && props.options.removeSponsorblock)
const sponsorBlockCategories = computed({
  get: () => props.options.sponsorBlockCategories,
  set: value => emit('set-option', 'sponsorBlockCategories', value)
})
const sponsorBlockCategoryLabels = computed(() => [
  t('Video.Sponsor Block category.sponsor'),
  t('Video.Sponsor Block category.intro'),
  t('Video.Sponsor Block category.outro'),
  t('Video.Sponsor Block category.self-promotion'),
  t('Video.Sponsor Block category.interaction'),
  t('Video.Sponsor Block category.music offtopic'),
  t('Video.Sponsor Block category.recap'),
  t('Video.Sponsor Block category.filler')
])
const fileNameTemplateHelp = computed(() => t('Downloads.File Name Template Help', {
  title: '{title}',
  author: '{author}',
  upload_date: '{upload_date}',
  id: '{id}',
  playlist: '{playlist}',
  playlist_index: '{playlist_index}',
  ext: '{ext}'
}))
</script>

<style scoped>
.optionSection {
  padding-block: 10px;
}

.optionSection h3 {
  font-size: 1rem;
  margin-block: 0 12px;
}

.optionSection > :deep(.ft-input-component) {
  min-inline-size: 0;
  inline-size: 100%;
}

/* Leaves room for the tooltip beside the field */
.optionSection > :deep(.ft-input-component:has(.inputIndicators > *)) {
  box-sizing: border-box;
  inline-size: calc(100% - 40px);
  margin-inline-end: 40px;
}

.folderPicker {
  margin-block-start: 23px;
}

.cutToggles {
  margin-block-start: 16px;
}

.toggleGrid {
  align-items: start;
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.segmentGrid {
  align-items: start;
  display: grid;
  gap: 12px;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  inline-size: min(500px, 100%);
  margin-inline: auto;
}

.segmentGrid > :deep(.ft-input-component) {
  min-inline-size: 0;
  inline-size: 100%;
  margin-inline: 0;
  padding-inline: 0;
}

/* Stays centered on the fields when one shows an error below it */
.timeRangeSeparator {
  line-height: var(--form-control-height);
  margin-block-start: 7px;
}

.timeRangeSeparator::before {
  content: '–';
}

.centeredToggle {
  display: flex;
  justify-content: center;
  margin-block-start: 16px;
}

.centeredToggle > :deep(.switch-ctn) {
  inline-size: auto;
}

.sponsorCategories {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, max-content));
  gap: 2px 18px;
  inline-size: fit-content;
  max-inline-size: 100%;
  margin-inline: auto;
}

.disabledOptions {
  opacity: 0.4;
}

.subtitleLanguages {
  margin-block-start: 23px;
}
</style>
