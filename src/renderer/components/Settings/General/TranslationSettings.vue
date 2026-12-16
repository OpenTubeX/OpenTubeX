<template>
  <FtSettingsSection
    :title="t('Settings.General Settings.Comment Translation.Translation')"
    :icon="['fas', 'language']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        v-if="SUPPORTS_LOCAL_API"
        :description="translationService === 'device' ? deviceDescription : ''"
        :title="t('Settings.General Settings.Comment Translation.Translation Service')"
        :icon="['fas', 'language']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Comment Translation.Translation Service')"
          :value="translationService"
          setting-key="translationService"
          :select-names="[t('Settings.General Settings.Comment Translation.YouTube'), t('Settings.General Settings.Comment Translation.On This Device')]"
          :select-values="['youtube', 'device']"
          @change="translationService = $event"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="!SUPPORTS_LOCAL_API || translationService === 'device' || storedModels.length > 0"
        :description="SUPPORTS_LOCAL_API && translationService === 'device' ? '' : deviceDescription"
        :title="t('Settings.General Settings.Comment Translation.Language Models')"
        :icon="['fas', 'download']"
      >
        <span class="translationModelsTotal">{{ storedModels.length > 0 ? formatBytes(storedSize) : t('Settings.General Settings.Comment Translation.No Language Models') }}</span>
        <template
          v-if="storedModels.length > 0"
          #details
        >
          <ul
            class="translationLanguages"
            :aria-label="t('Settings.General Settings.Comment Translation.Language Models')"
          >
            <li
              v-for="model in storedModels"
              :key="model.key"
              class="translationLanguage"
            >
              <span>
                <bdi :lang="model.sourceLanguage">{{ getLanguageName(model.sourceLanguage) }}</bdi>
                <FtIcon
                  class="translationModelArrow"
                  :icon="['fas', 'arrow-right']"
                  aria-hidden="true"
                />
                <bdi :lang="model.targetLanguage">{{ getLanguageName(model.targetLanguage) }}</bdi>
              </span>
              <span class="translationModelSize">{{ formatBytes(model.size) }}</span>
              <button
                type="button"
                class="translationLanguageRemove"
                :disabled="deletingModels.has(model.key)"
                :aria-label="t('Settings.General Settings.Comment Translation.Delete Language Model', { source: getLanguageName(model.sourceLanguage), target: getLanguageName(model.targetLanguage) })"
                :title="t('Settings.General Settings.Comment Translation.Delete Language Model', { source: getLanguageName(model.sourceLanguage), target: getLanguageName(model.targetLanguage) })"
                @click="deleteModel(model.key)"
              >
                <FtIcon :icon="['fas', 'trash']" />
              </button>
            </li>
          </ul>
        </template>
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.General Settings.Comment Translation.Offer Translations For')"
        :icon="['fas', 'language']"
      >
        <FtSelect
          multiple
          hide-label
          :placeholder="t('Settings.General Settings.Comment Translation.Offer Translations For')"
          :empty-label="t('Global.Off')"
          :value="enabledTranslations"
          setting-key="enableCommentTranslations"
          :sync-setting-keys="TRANSLATION_SETTING_KEYS"
          :is-changed="translationsChanged"
          :select-names="translationLabels"
          :select-values="TRANSLATION_SETTING_KEYS"
          @change="updateTranslations"
          @reset="resetTranslations"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.General Settings.Comment Translation.Translate Automatically')"
        :tooltip="t('Tooltips.General Settings.Translate Automatically')"
        :icon="['fas', 'language']"
      >
        <FtSelect
          multiple
          hide-label
          :placeholder="t('Settings.General Settings.Comment Translation.Translate Automatically')"
          :empty-label="t('Global.Off')"
          :value="automaticTranslations"
          setting-key="autoTranslateComments"
          :sync-setting-keys="AUTOMATIC_TRANSLATION_SETTING_KEYS"
          :is-changed="automaticTranslationsChanged"
          :select-names="offeredTranslations.map(({ label }) => label)"
          :select-values="offeredTranslations.map(({ automaticKey }) => automaticKey)"
          :disabled="offeredTranslations.length === 0"
          @change="updateAutomaticTranslations"
          @reset="resetAutomaticTranslations"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :description="t('Settings.General Settings.Comment Translation.Description')"
        :title="t('Settings.General Settings.Comment Translation.Never Translate')"
        :icon="['fas', 'ban']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Comment Translation.Never Translate')"
          value=""
          setting-key="commentTranslationIgnoredLanguages"
          :select-names="languageNames"
          :select-values="languageValues"
          :disabled="!readableLanguagesUsed"
          :is-locale-selector="true"
          @change="addLanguage"
        />
        <template
          v-if="selectedLanguages.length > 0"
          #details
        >
          <ul
            class="translationLanguages"
            :aria-label="t('Settings.General Settings.Comment Translation.Never Translate')"
          >
            <li
              v-for="language in selectedLanguages"
              :key="language.code"
              class="translationLanguage"
            >
              <bdi :lang="language.code">{{ language.name }}</bdi>
              <button
                type="button"
                class="translationLanguageRemove"
                :disabled="!readableLanguagesUsed"
                :aria-label="t('Settings.General Settings.Comment Translation.Remove Language', { language: language.name })"
                :title="t('Settings.General Settings.Comment Translation.Remove Language', { language: language.name })"
                @click="removeLanguage(language.code)"
              >
                <FtIcon :icon="['fas', 'xmark']" />
              </button>
            </li>
          </ul>
        </template>
      </FtSettingsRow>
    </div>
    <FtRelatedSettings topic="translation" />
  </FtSettingsSection>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, onMounted, reactive, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtRelatedSettings from '../../FtRelatedSettings/FtRelatedSettings.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'

import {
  COMMENT_TRANSLATION_LANGUAGE_CODES,
  normalizeCommentTranslationLanguageCode,
} from '../../../helpers/comment-translations'
import { useSetting } from '../../../composables/useSetting'
import { formatBytes } from '../../../helpers/fileSize'
import { DOWNLOAD_HOST } from '../../../helpers/translation/catalog'
import store from '../../../store/index'
import { DEFAULT_SETTINGS, defaultUpdaterId } from '../../../store/modules/settings'

const SUPPORTS_LOCAL_API = !!process.env.SUPPORTS_LOCAL_API

const { locale, t } = useI18n()
// Only text that offers translations can be translated automatically
const TRANSLATED_TEXTS = [
  { key: 'enableCommentTranslations', automaticKey: 'autoTranslateComments', label: () => t('Comments.Comments') },
  { key: 'enableDescriptionTranslations', automaticKey: 'autoTranslateDescriptions', label: () => t('Settings.General Settings.Comment Translation.Descriptions') },
  { key: 'enablePostTranslations', automaticKey: 'autoTranslatePosts', label: () => t('Global.Posts') },
  { key: 'enableLiveChatTranslations', automaticKey: 'autoTranslateLiveChat', label: () => t('Video.Live Chat') },
]
const TRANSLATION_SETTING_KEYS = TRANSLATED_TEXTS.map(({ key }) => key)
const AUTOMATIC_TRANSLATION_SETTING_KEYS = TRANSLATED_TEXTS.map(({ automaticKey }) => automaticKey)

const translationLabels = computed(() => TRANSLATED_TEXTS.map(({ label }) => label()))
const enabledTranslations = computed(() => TRANSLATION_SETTING_KEYS.filter(key => store.state.settings[key]))

/**
 * @param {string[]} keys
 * @param {string[]} values the keys to turn on
 */
function updateToggles(keys, values) {
  const enabled = new Set(values)
  for (const key of keys) {
    if (store.state.settings[key] !== enabled.has(key)) store.dispatch(defaultUpdaterId(key), enabled.has(key))
  }
}

/** @param {string[]} keys */
function resetToggles(keys) {
  for (const key of keys) {
    if (store.state.settings[key] !== DEFAULT_SETTINGS[key]) store.dispatch('resetSettingToDefault', key)
  }
}

const updateTranslations = values => updateToggles(TRANSLATION_SETTING_KEYS, values)

const offeredTranslations = computed(() => TRANSLATED_TEXTS
  .filter(({ key }) => store.state.settings[key])
  .map(({ automaticKey, label }) => ({ automaticKey, label: label() })))
const automaticTranslations = computed(() => offeredTranslations.value
  .map(({ automaticKey }) => automaticKey)
  .filter(key => store.state.settings[key]))
const automaticTranslationsChanged = computed(() => AUTOMATIC_TRANSLATION_SETTING_KEYS.some(key => store.state.settings[key] !== DEFAULT_SETTINGS[key]))

// Text that offers no translations keeps its choice for when it offers them again
const updateAutomaticTranslations = values => updateToggles(
  offeredTranslations.value.map(({ automaticKey }) => automaticKey), values)
const resetAutomaticTranslations = () => resetToggles(AUTOMATIC_TRANSLATION_SETTING_KEYS)
// The list also limits untranslated video text and automatic dubs to other languages
const readableLanguagesUsed = computed(() => enabledTranslations.value.length > 0 || store.getters.getAutoSelectDubs ||
  (store.getters.getAvoidTranslation !== 'disabled' && store.getters.getAvoidTranslationLanguages === 'readable'))
const translationsChanged = computed(() => TRANSLATION_SETTING_KEYS.some(key => store.state.settings[key] !== DEFAULT_SETTINGS[key]))

const resetTranslations = () => resetToggles(TRANSLATION_SETTING_KEYS)

const displayNames = computed(() => new Intl.DisplayNames([locale.value, 'en'], {
  type: 'language',
  languageDisplay: 'standard',
}))
const languageCollator = computed(() => new Intl.Collator(locale.value))
const appLanguage = computed(() => normalizeCommentTranslationLanguageCode(locale.value))
const ignoredLanguages = computed(() => {
  const savedLanguages = store.getters.getCommentTranslationIgnoredLanguages
  if (!Array.isArray(savedLanguages)) return []

  const supportedLanguages = new Set(COMMENT_TRANSLATION_LANGUAGE_CODES)
  return [...new Set(savedLanguages.map(normalizeCommentTranslationLanguageCode))]
    .filter(language => supportedLanguages.has(language))
})
const ignoredLanguageSet = computed(() => new Set(ignoredLanguages.value))

function getLanguageName(code) {
  const name = displayNames.value.of(code)
  return name && name !== code ? name : code
}

const availableLanguages = computed(() => COMMENT_TRANSLATION_LANGUAGE_CODES
  .filter(code => code !== appLanguage.value && !ignoredLanguageSet.value.has(code))
  .map(code => ({ code, name: getLanguageName(code) }))
  .sort((a, b) => languageCollator.value.compare(a.name, b.name)))

const languageValues = computed(() => ['', ...availableLanguages.value.map(({ code }) => code)])
const languageNames = computed(() => [
  t('Settings.General Settings.Comment Translation.Choose Language'),
  ...availableLanguages.value.map(({ name }) => name),
])

const selectedLanguages = computed(() => ignoredLanguages.value
  .filter(code => code !== appLanguage.value)
  .map(code => ({ code, name: getLanguageName(code) }))
  .sort((a, b) => languageCollator.value.compare(a.name, b.name)))

const translationService = useSetting('translationService')
const deviceDescription = computed(() => t('Settings.General Settings.Comment Translation.Device Description', { host: DOWNLOAD_HOST }))

/** @type {import('vue').ShallowRef<import('../../../helpers/translation/modelStorage').StoredModel[]>} */
const storedModels = shallowRef([])
const storedSize = shallowRef(0)
const deletingModels = reactive(new Set())
let storedModelsRequest = 0
let deviceTranslation = null

// Loaded on demand, like the translations themselves.
async function loadDeviceTranslation() {
  deviceTranslation ??= await import('../../../helpers/translation/deviceTranslation')
  return deviceTranslation
}

async function loadStoredModels() {
  const request = ++storedModelsRequest
  try {
    const { getStoredTranslationFiles } = await loadDeviceTranslation()
    const { models, engineSize } = await getStoredTranslationFiles()
    if (request !== storedModelsRequest) return
    storedModels.value = models.sort((a, b) => languageCollator.value.compare(
      `${getLanguageName(a.sourceLanguage)} ${getLanguageName(a.targetLanguage)}`,
      `${getLanguageName(b.sourceLanguage)} ${getLanguageName(b.targetLanguage)}`))
    // The engine counts towards the space, and goes with the last model.
    storedSize.value = models.reduce((sum, model) => sum + model.size, engineSize)
  } catch (error) {
    console.error('Could not list the downloaded language models', error)
  }
}

onMounted(async () => {
  const { storedModelsVersion } = await loadDeviceTranslation()
  watch(storedModelsVersion, loadStoredModels, { immediate: true })
})

/** @param {string} key */
async function deleteModel(key) {
  deletingModels.add(key)
  try {
    const { deleteTranslationModel } = await loadDeviceTranslation()
    await deleteTranslationModel(key)
  } catch (error) {
    console.error('Could not delete the language model', error)
  } finally {
    deletingModels.delete(key)
  }
}

function addLanguage(language) {
  if (language === '' || ignoredLanguageSet.value.has(language)) return
  store.dispatch('updateCommentTranslationIgnoredLanguages', [
    ...ignoredLanguages.value,
    language,
  ])
}

function removeLanguage(language) {
  store.dispatch(
    'updateCommentTranslationIgnoredLanguages',
    ignoredLanguages.value.filter(code => code !== language)
  )
}
</script>

<style scoped src="./TranslationSettings.css" />
