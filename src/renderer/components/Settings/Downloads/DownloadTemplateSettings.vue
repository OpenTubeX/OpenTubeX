<template>
  <FtButton
    :label="t('Settings.Download Settings.Manage Download Templates', { templateCount: customTemplates.length })"
    :icon="['fas', 'floppy-disk']"
    data-settings-subpage="download-templates"
    @click="openManager"
  />
  <FtSettingsSubpage
    :open="showManager"
    :title="t('Settings.Download Settings.Download Templates')"
    :icon="['fas', 'floppy-disk']"
    @close="showManager = false"
  >
    <div class="templateManagerHeader">
      <FtSelect
        :placeholder="t('Settings.Download Settings.Template Source')"
        :value="selectedSourceValue"
        :select-names="templateSelectionNames"
        :select-values="templateSelectionValues"
        :show-icon="false"
        @change="loadTemplateSource"
      />
      <FtInput
        :icon="['fas', 'hashtag']"
        :label="t('Downloads.Template Name')"
        :placeholder="t('Form Inputs.Template Name Example')"
        :show-label="true"
        :show-action-button="false"
        :maxlength="100"
        :value="draftName"
        @input="draftName = $event"
      />
    </div>
    <div
      v-overlay-scrollbars
      class="templateOptions"
    >
      <section class="optionSection optionGrid">
        <FtSelect
          :placeholder="t('Downloads.Media Type')"
          :value="options.mode"
          :select-names="[t('Downloads.Video'), t('Downloads.Audio'), t('Search Listing.Label.Subtitles')]"
          :select-values="['video', 'audio', 'subtitles']"
          :option-icons="[['fas', 'film'], ['fas', 'headphones'], ['fas', 'closed-captioning']]"
          @change="setOption('mode', $event)"
        />
        <FtSelect
          :placeholder="t('Downloads.Maximum Resolution')"
          :value="options.quality"
          :disabled="options.mode !== 'video'"
          :select-names="[t('Downloads.Best Available'), '2160p', '1440p', '1080p', '720p', '480p', '360p']"
          :select-values="['', '2160', '1440', '1080', '720', '480', '360']"
          @change="setOption('quality', $event)"
        />
        <FtSelect
          :placeholder="t('Downloads.Container')"
          :value="options.videoFormat"
          :disabled="options.mode !== 'video'"
          :select-names="[t('Downloads.Automatic'), 'MP4', 'MKV', 'WebM']"
          :select-values="['', 'mp4', 'mkv', 'webm']"
          @change="setOption('videoFormat', $event)"
        />
        <FtSelect
          :placeholder="formatLabel"
          :value="selectedCodec"
          :select-names="codecNames"
          :select-values="codecValues"
          @change="setSelectedCodec"
        />
      </section>

      <DownloadOptionFields
        :options="options"
        @set-option="setOption"
      >
        <template #folder>
          <FtPathPicker
            class="folderPicker"
            :label="t('Settings.Download Settings.Download Folder')"
            :placeholder="defaultFolder"
            :value="displayAndroidPath(options.folder)"
            @browse="chooseFolder"
            @clear="setOption('folder', '')"
          />
        </template>
      </DownloadOptionFields>
    </div>
    <footer class="templateManagerFooter">
      <FtFlexBox>
        <FtButton
          :label="t('Settings.Download Settings.New Template')"
          :icon="['fas', 'plus']"
          :text-color="null"
          :background-color="null"
          @click="loadTemplateSource('')"
        />
        <FtButton
          v-if="selectedTemplateName !== ''"
          :label="t('Settings.Download Settings.Create Template Copy')"
          :icon="['fas', 'copy']"
          :text-color="null"
          :background-color="null"
          @click="createCopy"
        />
        <FtButton
          :label="t('Downloads.Save Template')"
          :icon="['fas', 'floppy-disk']"
          :disabled="draftName.trim() === '' || optionsInvalid"
          @click="saveTemplate"
        />
        <FtButton
          v-if="selectedTemplateName !== ''"
          :label="t('Downloads.Delete Template')"
          :icon="['fas', 'trash']"
          theme="destructive"
          @click="deleteTemplate"
        />
      </FtFlexBox>
    </footer>
  </FtSettingsSubpage>
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import DownloadOptionFields from '../../DownloadOptionFields/DownloadOptionFields.vue'
import FtButton from '../../FtButton/FtButton.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtPathPicker from '../../FtPathPicker/FtPathPicker.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSettingsSubpage from '../../FtSettingsSubpage/FtSettingsSubpage.vue'

import store from '../../../store/index'
import {
  baseDownloadOptions,
  DEFAULT_DOWNLOAD_TEMPLATES,
  getDownloadTemplateOptions,
  invalidDownloadTimes,
  normalizeDownloadOptions,
  parseCustomDownloadTemplates
} from '../../../helpers/downloadTemplates'
import { deleteDownloadTemplate, saveDownloadTemplate } from '../../../helpers/saveDownloadTemplates'
import { displayAndroidPath } from '../../../helpers/androidStorage'
import { ERROR_TOAST_ICON, showToast } from '../../../helpers/utils'
import { DOWNLOADS_NEED_FOLDER, folders } from '../../../platform/folders'
import { useDownloadFormatOptions } from '../../../composables/useDownloadFormatOptions'
import { isSafeDownloadFilenameTemplate } from '../../../../ytDlpArguments'

const { locale, t } = useI18n()
const showManager = ref(false)
const selectedSourceValue = ref('')
const selectedTemplateName = ref('')
const draftName = ref('')

function baseOptions() {
  return baseDownloadOptions(locale.value)
}

const options = reactive(baseOptions())

const customTemplates = computed(() => parseCustomDownloadTemplates(store.getters.getYtDlpDownloadTemplates))
const templateSelectionNames = computed(() => [
  t('Settings.Download Settings.New Template'),
  ...DEFAULT_DOWNLOAD_TEMPLATES.map(template => t('Settings.Download Settings.Built-in Template', {
    name: template.label(t)
  })),
  ...customTemplates.value.map(template => t('Settings.Download Settings.Custom Template Name', {
    name: template.name
  }))
])
const templateSelectionValues = computed(() => [
  '',
  ...DEFAULT_DOWNLOAD_TEMPLATES.map(template => template.value),
  ...customTemplates.value.map(template => `template:${template.name}`)
])
const { formatOptionKey, formatLabel, selectedCodec, codecNames, codecValues } = useDownloadFormatOptions(options)
const optionsInvalid = computed(() => !isSafeDownloadFilenameTemplate(options.filenameTemplate) ||
  Object.values(invalidDownloadTimes(options)).includes(true))

function normalizedOptions(source) {
  return normalizeDownloadOptions(source ?? {}, baseOptions())
}

function setOption(key, value) {
  options[key] = value
}

function setSelectedCodec(value) {
  setOption(formatOptionKey.value, value)
}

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
    if (folder !== null) setOption('folder', folder)
  } catch (error) {
    showToast({ message: error?.message || t('Settings.Data Settings.Unable to write file'), icon: ERROR_TOAST_ICON })
  }
}

function openManager() {
  showManager.value = true
  loadTemplateSource(customTemplates.value[0] ? `template:${customTemplates.value[0].name}` : '')
}

/** Changes when the page starts to edit another template. */
let draft = 0
let loadedOptions = ''

function loadTemplateSource(value) {
  draft++
  const name = customTemplates.value.find(template => `template:${template.name}` === value)?.name ?? ''
  selectedSourceValue.value = value
  selectedTemplateName.value = name
  draftName.value = name
  Object.assign(options, normalizedOptions(getDownloadTemplateOptions(value, customTemplates.value)))
  loadedOptions = JSON.stringify(options)
}

function createCopy() {
  const sourceName = selectedTemplateName.value
  if (sourceName === '') return
  draft++
  selectedSourceValue.value = ''
  selectedTemplateName.value = ''
  draftName.value = t('Settings.Download Settings.Template Copy Name', { name: sourceName })
}

let saving = false

async function saveTemplate() {
  const name = draftName.value.trim()
  if (name === '' || optionsInvalid.value || saving) return

  const previousName = selectedTemplateName.value
  draftName.value = name
  const savedDraft = draft
  saving = true
  const outcome = await saveDownloadTemplate({ name, options: normalizedOptions(options) }, previousName)
  saving = false
  if (outcome !== 'saved') {
    showToast({
      message: outcome === 'taken' ? t('Downloads.Template Name Exists', { name }) : t('Settings.Data Settings.Unable to write file'),
      icon: ['fas', 'circle-exclamation']
    })
    return
  }

  if (draft === savedDraft) {
    selectedTemplateName.value = name
    selectedSourceValue.value = `template:${name}`
  } else if (previousName !== '' && selectedTemplateName.value === previousName) {
    // Opened again before it was saved, so the page shows what it was
    if (draftName.value === previousName && JSON.stringify(options) === loadedOptions) loadTemplateSource(`template:${name}`)
    else {
      // Its edits are not saved yet
      selectedTemplateName.value = name
      selectedSourceValue.value = `template:${name}`
      if (draftName.value === previousName) draftName.value = name
    }
  }
  showToast({ message: t('Downloads.Template Saved', { name }), icon: ['fas', 'floppy-disk'] })
}

async function deleteTemplate() {
  const name = selectedTemplateName.value
  if (name === '' || saving) return

  const nameBefore = draftName.value
  const optionsBefore = JSON.stringify(options)
  saving = true
  const deleted = await deleteDownloadTemplate(name)
  saving = false
  if (!deleted) {
    showToast({ message: t('Settings.Data Settings.Unable to write file'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  if (selectedTemplateName.value !== name) return
  if (draftName.value === nameBefore && JSON.stringify(options) === optionsBefore) {
    loadTemplateSource('')
  } else {
    // The user edited it meanwhile, so the draft stays as a new template
    draft++
    selectedSourceValue.value = ''
    selectedTemplateName.value = ''
  }
}
</script>

<style scoped>
.templateManagerHeader,
.templateOptions {
  --settings-control-margin: 7px 0;
  --input-bottom-spacing: 0;
}

.templateManagerHeader {
  flex: none;
  display: grid;
  align-items: start;
  grid-template-columns: minmax(240px, 1fr) minmax(280px, 2fr);
  gap: 16px;
  padding-block: 8px 16px;
  padding-inline: 20px;
}

.templateOptions {
  min-block-size: 0;
  flex: 1;

  /* Reach through the subpage's padding so the scrollbar sits at the window's edge. */
  margin-inline: calc(-1 * var(--settings-subpage-padding));
  padding-inline: calc(20px + var(--settings-subpage-padding));
}

.optionSection {
  padding-block: 10px;
}

.folderPicker {
  margin-block-start: 23px;
}

.optionGrid {
  display: grid;
  align-items: start;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.optionGrid > :deep(.select),
.templateManagerHeader > :deep(.select) {
  inline-size: 100%;
}

.templateManagerHeader > :deep(.ft-input-component) {
  min-inline-size: 0;
  inline-size: 100%;
}

/* The fields edit a template instead of holding settings, so they reserve no
   gutter for changed-setting markers, which would push them out of line with
   the headings. */
:is(.templateManagerHeader, .templateOptions) :deep(:is(.ft-input-component, .select, .pure-checkbox)) {
  --select-outline-inline-start: 0;

  border-inline-start: 0;
  padding-inline-start: 0;
}

.templateManagerFooter {
  flex: none;
  padding-block: 10px;
  padding-inline: 20px;
}

@container (inline-size <= 600px) {
  .templateManagerHeader,
  .optionGrid,
  .templateOptions :deep(:is(.toggleGrid, .sponsorCategories)) {
    grid-template-columns: 1fr;
  }
}
</style>
