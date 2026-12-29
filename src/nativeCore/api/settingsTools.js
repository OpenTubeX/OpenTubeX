// @ts-check
// The parts of settings pages that do something: translation models, the
// diagnostic report, history retention, the settings password and SponsorBlock's colors.
import { shallowReactive, shallowRef, watch } from 'vue'
import { compactAllDatastores } from '../../datastores/handlers/index'
import packageDetails from '../../../package.json'
import { formatShortDateTime } from '../../renderer/helpers/dateFormat.js'
import { buildDiagnosticReport, clearDiagnosticLog } from '../../renderer/helpers/diagnostics.js'
import { formatBytes } from '../../renderer/helpers/fileSize.js'
import { verifyPassword } from '../../renderer/helpers/passwords.js'
import { getDirectionKey } from '../../renderer/helpers/translation/catalog'
import { deleteTranslationModel, downloadLanguage, getStoredTranslationFiles, storedModelsVersion } from '../../renderer/helpers/translation/deviceTranslation'
import { TranslationDownloadNotConfirmedError } from '../../renderer/helpers/translation/downloadConfirmation'
import { MODEL_LANGUAGES } from '../../renderer/helpers/translation/languages'
import { formatNumber, showApiErrorToast, showToast } from '../../renderer/helpers/utils'
import { getNightlyCommit } from '../../renderer/helpers/versionDisplay.js'
import store from '../../renderer/store/index'
import { defaultGetterId } from '../../renderer/store/modules/settings'
import { offerFile } from './settingsFiles.js'
import { saveSetting } from './settingsSave.js'
import { locale, t, toastDone, toastError } from './settingsText.js'
import { themeApi } from './theme.js'

// --- Translation models

/** @type {import('vue').ShallowRef<{ models: { key: string, sourceLanguage: string, targetLanguage: string, size: number }[], engineSize: number } | null>} */
const stored = shallowRef(null)
/** @type {Set<string>} */
const downloading = shallowReactive(new Set())
/** @type {Set<string>} */
const deleting = shallowReactive(new Set())
let modelReads = 0
let watchesModels = false

async function readModels() {
  const read = ++modelReads
  try {
    const files = await getStoredTranslationFiles()
    if (read === modelReads) stored.value = files
  } catch (error) {
    console.error('Could not list the downloaded language models', error)
  }
}

/** Lists the models once something shows them, and again after each change. */
function watchModels() {
  if (watchesModels) return
  watchesModels = true
  // Downloads elsewhere, such as for a first translation, change the list too.
  watch(storedModelsVersion, readModels, { immediate: true })
}

/** @param {string} code */
function languageName(code) {
  return new Intl.DisplayNames([locale(), 'en'], { type: 'language', languageDisplay: 'standard' }).of(code) ?? code
}

const keptModels = () => /** @type {string[]} */ (Array.isArray(store.getters.getTranslationModelsKeptLoaded) ? store.getters.getTranslationModelsKeptLoaded : [])

function translationModels() {
  watchModels()
  const models = stored.value?.models ?? []
  const keys = new Set(models.map(({ key }) => key))
  const collator = new Intl.Collator(locale())
  return {
    loaded: stored.value !== null,
    // The engine counts towards the space, and goes with the last model.
    size: formatBytes(models.reduce((sum, { size }) => sum + size, stored.value?.engineSize ?? 0)),
    usesModels: store.getters.getTranslationService === 'device',
    models: models.map(({ key, sourceLanguage, targetLanguage, size }) => ({
      key,
      source: languageName(sourceLanguage),
      target: languageName(targetLanguage),
      size: formatBytes(size),
      kept: keptModels().includes(key),
      deleting: deleting.has(key),
    })).sort((a, b) => collator.compare(`${a.source} ${a.target}`, `${b.source} ${b.target}`)),
    downloading: [...downloading].map(languageName),
    // Languages whose models to and from English aren't both here yet.
    languages: MODEL_LANGUAGES.filter(code => code !== 'en' && !downloading.has(code) &&
        !(keys.has(getDirectionKey(code, 'en')) && keys.has(getDirectionKey('en', code))))
      .map(code => ({ value: code, label: languageName(code) })).sort((a, b) => collator.compare(a.label, b.label)),
  }
}

/** What removes older entries, by the setting. */
const RETENTION = {
  historyRetentionDays: 'removeHistoryOlderThan',
  searchHistoryRetentionDays: 'removeSearchHistoryOlderThan',
}

const report = () => buildDiagnosticReport({
  getSetting: (/** @type {string} */ id) => store.getters[defaultGetterId(id)], locale: locale(),
})

export const settingToolSlices = {
  'settings.translationModels': translationModels,
  /** What the AI slop list has, or why it has nothing. */
  'settings.aiSlopList': () => {
    if (store.getters.getAiSlopListLoadFailed) return t('Settings.AiSList Settings.Failed to Download')
    const fetchedAt = store.getters.getAiSlopListFetchedAt
    return fetchedAt === null
      ? t('Settings.AiSList Settings.Downloading')
      : t('Settings.AiSList Settings.Loaded Status', {
          blocked: formatNumber(store.getters.getAiSlopBlockedChannels.size),
          warned: formatNumber(store.getters.getAiSlopWarnedChannels.size),
          date: formatShortDateTime(fetchedAt, locale(), store.getters.getDateFormat, store.getters.getTimeFormat),
        })
  },
}

export const settingToolsApi = {
  /** @param {{ language: string }} input */
  'settings.downloadTranslationLanguage': async ({ language }) => {
    if (downloading.has(language)) return
    downloading.add(language)
    try {
      await downloadLanguage(language)
    } catch (error) {
      if (error instanceof TranslationDownloadNotConfirmedError) return
      console.error('Could not download the language models', error)
      showApiErrorToast(t('Settings.General Settings.Comment Translation.Language Download Failed', { language: languageName(language) }),
        error instanceof Error ? error.message : error)
    } finally {
      downloading.delete(language)
    }
  },
  /** @param {{ key: string }} input */
  'settings.deleteTranslationModel': async ({ key }) => {
    deleting.add(key)
    try {
      await deleteTranslationModel(key)
      if (keptModels().includes(key)) await store.dispatch('updateTranslationModelsKeptLoaded', keptModels().filter(kept => kept !== key))
    } catch (error) {
      console.error('Could not delete the language model', error)
    } finally {
      deleting.delete(key)
    }
  },
  /** @param {{ key: string, kept: boolean }} input */
  'settings.keepTranslationModel': ({ key, kept }) => saveSetting('translationModelsKeptLoaded',
    kept ? [...keptModels(), key] : keptModels().filter(other => other !== key)),
  /**
   * Saves how long history is kept, and removes what is older. Without days, everything is kept.
   * @param {{ id: keyof typeof RETENTION, days: string }} input
   */
  'settings.saveRetention': async ({ id, days }) => {
    const count = Number(days)
    if (days !== '' && !(Number.isInteger(count) && count > 0)) {
      toastError(t('Settings.Privacy Settings.Invalid History Retention Days'))
      return false
    }
    const value = days === '' ? '' : String(count)
    await saveSetting(id, value)
    if (value !== '') {
      const removed = await store.dispatch(RETENTION[id], value)
      // Frees the removed entries' pages on disk instead of leaving them until a later cleanup.
      await compactAllDatastores().catch(() => {})
      if (removed === null) {
        toastError(t('Settings.Storage Settings.Cleanup Failed'))
        return false
      }
    }
    toastDone(t('Settings.Privacy Settings.History Retention Saved'))
    return true
  },
  /** Nothing removes the password. @param {{ password: string }} input */
  'settings.setPassword': async ({ password }) => {
    const saved = await store.dispatch('updateSettingsPassword', password)
    if (!saved) toastError(t('Settings.Password Settings.Failed to Save Password'))
    return saved
  },
  /** @param {{ password: string }} input */
  'settings.checkPassword': ({ password }) => verifyPassword(password, store.getters.getSettingsPassword),
  /** The build that runs, with its commit for a nightly one. */
  'settings.version': () => {
    const hash = /** @type {string} */ (process.env.BUILD_COMMIT)
    return { version: packageDetails.version, commit: getNightlyCommit(packageDetails.version, hash) || null, commitHash: hash || null }
  },
  /** The text that helps to find a problem, without private values. */
  'settings.diagnosticReport': report,
  'settings.saveDiagnosticReport': async () => offerFile(
    `opentubex-diagnostics-${new Date().toISOString().replaceAll(/[:.]/g, '-')}.txt`, 'text/plain', await report(), t('Settings.Diagnostics.Report Saved')),
  'settings.clearDiagnosticLog': async () => {
    await clearDiagnosticLog()
    toastDone(t('Settings.Diagnostics.Log Cleared Message'), 'trash')
  },
  'settings.showTestToast': () => showToast({
    message: t('Settings.Theme Settings.Toast Position.Test Toast'), icon: ['fas', 'message'], important: true,
  }),
  /** The colors to choose from for segments and accents, by palette. */
  'settings.colorPalettes': () => themeApi['theme.colors']().map(({ name, labelKey, colors }) => ({
    name,
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- every palette has a name
    label: t(labelKey),
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- every color has a name
    colors: colors.map(color => ({ name: color.name, label: t(color.labelKey), color: color.fill, onColor: color.onFill })),
  })),
}
