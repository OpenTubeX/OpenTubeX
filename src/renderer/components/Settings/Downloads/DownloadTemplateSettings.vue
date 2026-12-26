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
      />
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
          :disabled="draftName.trim() === '' || filenameTemplateInvalid"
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
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSettingsSubpage from '../../FtSettingsSubpage/FtSettingsSubpage.vue'

import store from '../../../store/index'
import {
  baseDownloadOptions,
  DEFAULT_DOWNLOAD_TEMPLATES,
  getDownloadTemplateOptions,
  normalizeDownloadOptions,
  parseCustomDownloadTemplates,
  replaceAutomaticDownloadTemplateReferences
} from '../../../helpers/downloadTemplates'
import { showToast } from '../../../helpers/utils'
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
  ...DEFAULT_DOWNLOAD_TEMPLATES.map(template => `builtin:${template.value}`),
  ...customTemplates.value.map(template => `custom:${template.name}`)
])
const { formatOptionKey, formatLabel, selectedCodec, codecNames, codecValues } = useDownloadFormatOptions(options)
const filenameTemplateInvalid = computed(() => !isSafeDownloadFilenameTemplate(options.filenameTemplate))

function normalizedOptions(source) {
  return normalizeDownloadOptions(source ?? {}, baseOptions())
}

function setOption(key, value) {
  options[key] = value
}

function setSelectedCodec(value) {
  setOption(formatOptionKey.value, value)
}

function openManager() {
  showManager.value = true
  loadTemplateSource(customTemplates.value[0] ? `custom:${customTemplates.value[0].name}` : '')
}

function loadTemplateSource(value) {
  selectedSourceValue.value = value

  if (value.startsWith('builtin:')) {
    const templateValue = value.slice('builtin:'.length)
    selectedTemplateName.value = ''
    draftName.value = ''
    Object.assign(options, normalizedOptions(
      getDownloadTemplateOptions(templateValue, customTemplates.value) ?? {}
    ))
    return
  }

  if (value.startsWith('custom:')) {
    const name = value.slice('custom:'.length)
    const template = customTemplates.value.find(template => template.name === name)
    if (template) {
      selectedTemplateName.value = template.name
      draftName.value = template.name
      Object.assign(options, normalizedOptions(
        template.options ?? (template.args ? { customArgs: template.args } : {})
      ))
      return
    }
  }

  selectedSourceValue.value = ''
  selectedTemplateName.value = ''
  draftName.value = ''
  Object.assign(options, normalizedOptions({}))
}

function createCopy() {
  const sourceName = selectedTemplateName.value
  if (sourceName === '') return
  selectedSourceValue.value = ''
  selectedTemplateName.value = ''
  draftName.value = t('Settings.Download Settings.Template Copy Name', { name: sourceName })
}

function updateReferences(oldValue, replacementValue) {
  if (store.getters.getYtDlpSelectedTemplate === oldValue) {
    store.dispatch('updateYtDlpSelectedTemplate', replacementValue)
  }
  store.dispatch('updateYtDlpAutomaticDownloadRules', rules => replaceAutomaticDownloadTemplateReferences(
    rules,
    oldValue,
    replacementValue
  ))
}

function saveTemplate() {
  const name = draftName.value.trim()
  if (name === '' || filenameTemplateInvalid.value) return

  const previousName = selectedTemplateName.value
  if (customTemplates.value.some(template => template.name === name && template.name !== previousName)) {
    showToast({ message: t('Downloads.Template Name Exists', { name }), icon: ['fas', 'circle-exclamation'] })
    return
  }
  const templates = customTemplates.value.filter(template => template.name !== previousName)
  templates.push({ name, options: normalizedOptions(options) })
  store.dispatch('updateYtDlpDownloadTemplates', JSON.stringify(templates))

  if (previousName !== '' && previousName !== name) {
    updateReferences(`template:${previousName}`, `template:${name}`)
  }

  selectedTemplateName.value = name
  selectedSourceValue.value = `custom:${name}`
  draftName.value = name
  showToast({ message: t('Downloads.Template Saved', { name }), icon: ['fas', 'floppy-disk'] })
}

function deleteTemplate() {
  const name = selectedTemplateName.value
  if (name === '') return

  store.dispatch('updateYtDlpDownloadTemplates', JSON.stringify(
    customTemplates.value.filter(template => template.name !== name)
  ))
  updateReferences(`template:${name}`, 'video:best')
  loadTemplateSource('')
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
