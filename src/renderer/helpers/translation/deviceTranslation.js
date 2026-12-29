import { ref } from 'vue'

import i18n from '../../i18n/index'
import store from '../../store/index'
import { formatBytes } from '../fileSize'
import { showToast } from '../utils'
import { ENGINE_MAJOR_VERSION, getCatalog, getDirectionKey, MODEL_MAJOR_VERSION } from './catalog'
import { confirmTranslationDownload, TranslationDownloadNotConfirmedError } from './downloadConfirmation'
import { getTranslationSteps, MODEL_LANGUAGES, toModelLanguage } from './languages'
import { TRANSLATION_ATTACHMENTS_HOST, TRANSLATION_DOWNLOAD_USER_AGENT } from '../../../translationDownloads'
import {
  deleteStoredEngine,
  deleteStoredModel,
  getStoredEngine,
  getStoredModelVersion,
  listStoredModels,
} from './modelStorage'

// Like the worker's own downloads, Android's native ones give up after this long without data.
const NATIVE_TIMEOUT_MS = 30_000
// Loaded models take more than 100 MB, which the worker frees when it stops.
const IDLE_TIMEOUT_MS = 60_000
// F-Droid only allows downloading executable code after the user opts in, unlike the models.
const ENGINE_NEEDS_CONFIRMATION = !!process.env.IS_ANDROID

/** Changes whenever a model is downloaded or deleted, for lists of the stored models to reload. */
export const storedModelsVersion = ref(0)

/** @type {Worker | null} */
let worker = null
let nextRequestId = 0
/** @type {Map<number, { resolve: (value: any) => void, reject: (error: Error) => void }>} */
const pendingRequests = new Map()
/** @type {ReturnType<typeof setTimeout> | null} */
let idleTimer = null
/** @type {Map<string, Promise<void>>} */
const runningDownloads = new Map()
/** @type {Map<string, number>} how often each model was deleted, for downloads that started before */
const modelDeletions = new Map()
/** The models that the user keeps loaded, including ones that aren't stored */
let pinnedModels = []
/** The stored ones of them, which keep the worker running */
let keptModels = []

function getWorker() {
  if (idleTimer !== null) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  if (worker) return worker

  worker = new Worker(new URL('../../workers/translation.worker.js', import.meta.url), { type: 'module' })
  // A new worker, such as after the engine failed, keeps the same models loaded.
  if (keptModels.length > 0) worker.postMessage({ id: 0, type: 'keep-loaded', keys: keptModels })
  worker.addEventListener('message', ({ data }) => {
    const pending = pendingRequests.get(data.id)
    if (!pending) return

    pendingRequests.delete(data.id)
    if (data.error) pending.reject(new Error(data.error))
    else pending.resolve(data.result)
    scheduleIdleStop()
  })
  worker.addEventListener('error', (event) => {
    stopWorker(new Error(event.message || 'The translation engine failed'))
  })
  return worker
}

/**
 * @param {Error} error
 */
function stopWorker(error) {
  worker?.terminate()
  worker = null
  for (const { reject } of pendingRequests.values()) reject(error)
  pendingRequests.clear()
}

function scheduleIdleStop() {
  if (pendingRequests.size > 0 || idleTimer !== null || keptModels.length > 0) return
  idleTimer = setTimeout(() => {
    idleTimer = null
    if (pendingRequests.size > 0 || keptModels.length > 0) return
    stopWorker(new Error('The translation engine stopped'))
    deleteUnusedEngine()
  }, IDLE_TIMEOUT_MS)
}

/** @type {Promise<void> | null} */
let engineDeletion = null
/** Translations and downloads from their start, before they reach the worker */
let activeTranslations = 0
const isIdle = () => activeTranslations === 0 && pendingRequests.size === 0 && runningDownloads.size === 0

/**
 * Deletes the engine once no model is left, such as after the last one was
 * deleted while a translation still ran. Translations wait for the deletion.
 * @param {{ throwOnError?: boolean }} [options]
 */
function deleteUnusedEngine({ throwOnError = false } = {}) {
  engineDeletion ??= (async () => {
    // A translation that starts meanwhile still needs the engine.
    if (!isIdle() || (await listStoredModels()).length > 0 || !isIdle()) return
    stopWorker(new Error('The translation engine stopped'))
    await deleteStoredEngine()
    storedModelsVersion.value++
  })().finally(() => { engineDeletion = null })

  return throwOnError
    ? engineDeletion
    : engineDeletion.catch(error => console.warn('Could not delete the translation engine', error))
}

/**
 * @param {object} message
 * @param {Transferable[]} [transfer]
 * @returns {Promise<any>}
 */
function request(message, transfer = []) {
  const id = ++nextRequestId
  const target = getWorker()
  return new Promise((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject })
    target.postMessage({ id, ...message }, transfer)
  })
}

/**
 * Android's WebView can't send another user agent, so its native HTTP client
 * downloads the files, which the worker then checks like its own downloads.
 * @param {Record<string, import('./catalog').RemoteFile>} files
 * @returns {Promise<{ files: Record<string, import('./catalog').RemoteFile & { data?: ArrayBuffer }>, transfer: ArrayBuffer[] }>}
 */
async function prepareDownloads(files) {
  if (!process.env.IS_ANDROID) return { files, transfer: [] }

  // Every download has its own files, so concurrent ones can't replace each other's.
  const downloadId = crypto.randomUUID()
  const [{ Capacitor }, { Directory, Filesystem }] = await Promise.all([import('@capacitor/core'), import('@capacitor/filesystem')])
  /** @type {Record<string, import('./catalog').RemoteFile & { data?: ArrayBuffer }>} */
  const prepared = {}
  const transfer = []
  for (const [type, file] of Object.entries(files)) {
    const path = `translation-download-${downloadId}-${type}.zst`
    try {
      // Replaced by @capacitor/file-transfer, which would add a native dependency for this alone.
      const { path: uri } = await Filesystem.downloadFile({
        url: file.url,
        path,
        directory: Directory.Cache,
        headers: { 'User-Agent': TRANSLATION_DOWNLOAD_USER_AGENT },
        // Without them, a connection that stops sending waits forever.
        connectTimeout: NATIVE_TIMEOUT_MS,
        readTimeout: NATIVE_TIMEOUT_MS,
      })
      const response = await fetch(Capacitor.convertFileSrc(uri))
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const data = await response.arrayBuffer()
      prepared[type] = { ...file, data }
      transfer.push(data)
    } finally {
      await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => {})
    }
  }
  return { files: prepared, transfer }
}

/**
 * @param {unknown} error
 */
function describeDownloadError(error) {
  // Mozilla's server refuses Chromium-based browsers, whose user agent the web app can't change.
  if (error instanceof Error && error.message === 'HTTP 406') {
    return new Error(i18n.global.t('Text Translation.Browser Not Allowed To Download'))
  }
  return error
}

/**
 * @param {string} language
 */
function getLanguageName(language) {
  const locale = i18n.global.locale.value
  try {
    return new Intl.DisplayNames([locale, 'en'], { type: 'language' }).of(language) ?? language
  } catch {
    return language
  }
}

/**
 * @param {string | null} version
 * @param {number} major
 */
function hasMajorVersion(version, major) {
  return version !== null && Number.parseInt(version, 10) === major
}

/**
 * Runs a download once, however many translations wait for it.
 * @param {string} key
 * @param {() => Promise<void>} start
 */
function runDownload(key, start) {
  let download = runningDownloads.get(key)
  if (!download) {
    download = start().finally(() => {
      runningDownloads.delete(key)
      storedModelsVersion.value++
    })
    runningDownloads.set(key, download)
  }
  return download
}

/**
 * @param {import('./catalog').Catalog['engine']} engine
 */
function downloadEngine(engine) {
  return runDownload('engine', async () => {
    try {
      const { files, transfer } = await prepareDownloads({ engine: engine.file })
      await request({ type: 'download-engine', file: files.engine, version: engine.version }, transfer)
    } catch (error) {
      throw describeDownloadError(error)
    }
  })
}

/**
 * @param {string} key
 * @param {import('./catalog').RemoteModel} model
 * @param {Promise<void>} [after] a download that must finish first, such as the engine's
 */
function downloadModel(key, model, after) {
  return runDownload(key, async () => {
    await after
    try {
      const { files, transfer } = await prepareDownloads(model.files)
      await request({ type: 'download-model', key, model: { ...model, files } }, transfer)
    } catch (error) {
      throw describeDownloadError(error)
    }
    // A pinned model that was missing, such as after an interrupted deletion, stays loaded now.
    if (pinnedModels.includes(key) && !keptModels.includes(key)) keepModelsLoaded(pinnedModels)
  })
}

/**
 * When models download: `always`, `manual` only for translations the user
 * starts, which automatic ones then skip, or `ask` before each download.
 * @returns {'always' | 'manual' | 'ask'}
 */
const getDownloadMode = () => store.getters.getTranslationModelDownloads
// Models that are already stored update unless every download asks.
const updatesModels = () => getDownloadMode() !== 'ask'

async function hasStoredEngine() {
  await engineDeletion?.catch(() => {})
  return hasMajorVersion((await getStoredEngine())?.version ?? null, ENGINE_MAJOR_VERSION)
}

/**
 * Downloads a missing engine for work the user didn't start, unless that needs asking.
 */
async function ensureEngineUnasked() {
  if (await hasStoredEngine()) return
  const mayDownload = () => !ENGINE_NEEDS_CONFIRMATION && updatesModels()
  if (!mayDownload()) throw new TranslationDownloadNotConfirmedError()
  const { engine } = await getCatalog()
  if (!mayDownload()) throw new TranslationDownloadNotConfirmedError()
  await downloadEngine(engine)
}

/**
 * @param {import('./catalog').RemoteModel} model
 */
const getModelSize = model => Object.values(model.files).reduce((sum, file) => sum + file.size, 0)

/**
 * Lists what translating the steps still needs: the downloads to start, and
 * the ones that already run for files that aren't stored yet.
 * @param {[string, string][]} steps
 * @param {() => boolean} mayFetchCatalog checked before each catalog request, as the setting can change between them
 */
async function getMissingDownloads(steps, mayFetchCatalog) {
  const fetchCatalog = () => {
    if (!mayFetchCatalog()) throw new TranslationDownloadNotConfirmedError()
    return getCatalog()
  }
  /** @type {import('./catalog').Catalog['engine'] | null} */
  let engine = null
  /** @type {Promise<void> | undefined} */
  let engineDownload
  if (!await hasStoredEngine()) {
    engineDownload = runningDownloads.get('engine')
    if (!engineDownload) engine = (await fetchCatalog()).engine
  }

  /** @type {Promise<void>[]} */
  const running = []

  /** @type {{ key: string, model: import('./catalog').RemoteModel, source: string, target: string }[]} */
  const models = []
  for (const [source, target] of steps) {
    const key = getDirectionKey(source, target)
    if (hasMajorVersion(await getStoredModelVersion(key), MODEL_MAJOR_VERSION)) continue

    const download = runningDownloads.get(key)
    if (download) {
      running.push(download)
      continue
    }
    const model = (await fetchCatalog()).models.get(key)
    if (!model) {
      const missing = source === 'en' ? target : source
      throw new Error(i18n.global.t('Text Translation.Language Not Available On Device', { language: getLanguageName(missing) }))
    }
    models.push({ key, model, source, target })
  }
  return { engine, engineDownload, models, running }
}

/** The latest check for downloads, which run one at a time to see the ones before */
let downloadCheck = Promise.resolve()

/**
 * @template T
 * @param {() => Promise<T>} check
 * @returns {Promise<T>}
 */
function runDownloadCheck(check) {
  const result = downloadCheck.then(check)
  downloadCheck = result.then(() => {}, () => {})
  return result
}

let declineCount = 0
/** @type {Map<string, number>} the count when the user last declined each download this session */
const declinedDownloads = new Map()

/**
 * Asks before downloading, and throws when the user declines.
 * @param {string[]} keys the downloads that a declined prompt counts for
 * @param {number} declinedSince the count from which an earlier decline still applies
 * @param {string} message
 */
async function confirmDownloads(keys, declinedSince, message) {
  if (keys.some(key => (declinedDownloads.get(key) ?? 0) > declinedSince)) throw new TranslationDownloadNotConfirmedError()
  if (!await confirmTranslationDownload(message)) {
    declineCount++
    for (const key of keys) declinedDownloads.set(key, declineCount)
    throw new TranslationDownloadNotConfirmedError(true)
  }
  for (const key of keys) declinedDownloads.delete(key)
}

/**
 * @param {number} size of the engine and the models that download with it
 */
const getEngineConfirmation = size => i18n.global.t('Text Translation.Confirm Engine Download', {
  size: formatBytes(size),
  host: TRANSLATION_ATTACHMENTS_HOST,
})

/**
 * Checks whether the engine and every model a translation needs are already stored.
 * @param {[string, string][]} steps
 */
async function hasStoredFiles(steps) {
  if (!await hasStoredEngine()) return false
  for (const [source, target] of steps) {
    if (!hasMajorVersion(await getStoredModelVersion(getDirectionKey(source, target)), MODEL_MAJOR_VERSION)) return false
  }
  return true
}

/**
 * Starts the downloads that a translation needs, after asking the user when
 * every download asks or the engine needs it.
 * @param {[string, string][]} steps
 * @param {string} sourceLanguage
 * @param {string} targetLanguage
 * @param {boolean} automatic whether the user didn't start the translation, which then doesn't
 *   ask again for a download that the user declined
 * @returns {Promise<Promise<void>[]>} the downloads that the translation waits for
 */
async function startDownloads(steps, sourceLanguage, targetLanguage, automatic) {
  const declinesBefore = declineCount
  // Translations whose files are already stored don't wait behind another one's catalog fetch or prompt.
  if (await hasStoredFiles(steps)) return []
  // Automatic translations, such as of descriptions or captions, only use stored models,
  // without even fetching the catalog.
  if (automatic && getDownloadMode() === 'manual') throw new TranslationDownloadNotConfirmedError()

  return await runDownloadCheck(async () => {
    // The setting can change while an earlier check runs, which can also have stored the files.
    if (automatic && getDownloadMode() === 'manual') {
      if (await hasStoredFiles(steps)) return []
      throw new TranslationDownloadNotConfirmedError()
    }
    const { engine, engineDownload, models, running } = await getMissingDownloads(steps,
      () => !automatic || getDownloadMode() !== 'manual')
    // The setting can change while the catalog loads.
    const mode = getDownloadMode()
    if (automatic && mode === 'manual' && (engine || models.length > 0)) throw new TranslationDownloadNotConfirmedError()
    const confirmsEngine = ENGINE_NEEDS_CONFIRMATION && engine !== null
    const asks = confirmsEngine || (mode === 'ask' && (engine !== null || models.length > 0))
    if (asks) {
      // Automatic translations, such as of a busy chat, ask for each download once a session,
      // and others don't ask again for one declined while they waited, such as for another
      // part of the same captions. The engine comes with every first model, unless it needs
      // confirmation itself, which then counts for every language.
      const keys = confirmsEngine || models.length === 0 ? ['engine'] : models.map(({ key }) => key)
      const size = models.reduce((sum, { model }) => sum + getModelSize(model), engine?.file.size ?? 0)
      await confirmDownloads(keys, automatic ? 0 : declinesBefore, confirmsEngine
        ? getEngineConfirmation(size)
        : i18n.global.t('Text Translation.Confirm Download', {
            source: getLanguageName(sourceLanguage),
            target: getLanguageName(targetLanguage),
            size: formatBytes(size),
            host: TRANSLATION_ATTACHMENTS_HOST,
          }))
    }

    // Started before the next translation checks, which then waits for them instead of asking again.
    // They run one after the other, so that only one download's files are in memory at a time.
    // Models wait for the engine, which another translation may download already.
    let previousDownload = engine ? downloadEngine(engine) : engineDownload
    const downloads = previousDownload ? [...running, previousDownload] : running
    for (const { key, model, source, target } of models) {
      // The confirmation already named the size and host.
      if (!asks) {
        showToast({
          message: i18n.global.t('Text Translation.Downloading Language Model', {
            source: getLanguageName(source),
            target: getLanguageName(target),
            size: formatBytes(getModelSize(model)),
            host: TRANSLATION_ATTACHMENTS_HOST,
          }),
          icon: ['fas', 'download'],
        })
      }
      previousDownload = downloadModel(key, model, previousDownload)
      downloads.push(previousDownload)
    }
    return downloads
  })
}

/** The engine and models that this session checked for newer versions */
const checkedForUpdates = new Set()

/**
 * Downloads newer versions of the engine and the models that a translation
 * used, once a session. The stored ones keep translating until they're replaced.
 * An engine that needs confirmation stays until the app needs another major version.
 * @param {string[]} keys
 */
async function updateInBackground(keys) {
  const unchecked = [...(ENGINE_NEEDS_CONFIRMATION ? [] : ['engine']), ...keys].filter(key => !checkedForUpdates.has(key))
  if (unchecked.length === 0) return
  for (const key of unchecked) checkedForUpdates.add(key)

  const remaining = new Set(unchecked)
  const stop = () => {
    for (const key of remaining) checkedForUpdates.delete(key)
  }
  // Updates replace stored files only. Ones that the user deleted meanwhile stay deleted.
  const deletions = new Map(unchecked.map(key => [key, modelDeletions.get(key)]))

  try {
    const { engine, models } = await getCatalog()
    if (!updatesModels()) return stop()
    if (remaining.has('engine')) {
      const stored = engineDeletion ? null : (await getStoredEngine())?.version ?? null
      if (!updatesModels()) return stop()
      remaining.delete('engine')
      if (stored !== null && stored !== engine.version && !engineDeletion) await downloadEngine(engine)
    }
    for (const key of unchecked) {
      if (key === 'engine') continue
      if (!updatesModels()) return stop()
      const model = models.get(key)
      const stored = model ? await getStoredModelVersion(key) : null
      if (!updatesModels()) return stop()
      remaining.delete(key)
      if (stored !== null && stored !== model.version && modelDeletions.get(key) === deletions.get(key)) {
        await downloadModel(key, model)
      }
    }
  } catch (error) {
    console.warn('Could not update the translation models', error)
  }
}

/**
 * Translates texts on this device, downloading the engine and the models it
 * needs first.
 * @param {string[]} texts each translated on its own
 * @param {string} sourceLanguage any language code, such as a detected one
 * @param {string} targetLanguage any language code, such as the app locale
 * @param {object} [options]
 * @param {boolean} [options.automatic] whether the user didn't start the translation, which then
 *   doesn't ask again for a download that the user declined
 * @returns {Promise<string[]>}
 */
export async function translateOnDevice(texts, sourceLanguage, targetLanguage, { automatic = false } = {}) {
  const source = toModelLanguage(sourceLanguage, texts.join('\n'))
  const target = toModelLanguage(targetLanguage)
  if (source === '' || target === '') throw new Error(i18n.global.t('Text Translation.Unknown Language'))

  const steps = getTranslationSteps(source, target)
  if (steps.length === 0) return texts

  // Counted before waiting for anything, so the engine isn't deleted under it.
  activeTranslations++
  try {
    await Promise.all(await startDownloads(steps, source, target, automatic))
    const keys = steps.map(([from, to]) => getDirectionKey(from, to))
    const translated = await request({ type: 'translate', keys, texts })
    // When every download asks, nothing downloads unasked, not even newer versions.
    if (updatesModels()) updateInBackground(keys)
    return translated
  } finally {
    activeTranslations--
  }
}

/**
 * Downloads the models that translate from and into a language, through
 * English, like Firefox does, so that translating it needs no download later.
 * @param {string} language a code of `MODEL_LANGUAGES` other than English
 */
export async function downloadLanguage(language) {
  if (language === 'en' || !MODEL_LANGUAGES.includes(language)) {
    throw new Error(i18n.global.t('Text Translation.Language Not Available On Device', { language: getLanguageName(language) }))
  }

  // Counted like a translation, so the engine isn't deleted under it.
  activeTranslations++
  const declinesBefore = declineCount
  const deletions = new Map([getDirectionKey(language, 'en'), getDirectionKey('en', language)].map(key => [key, modelDeletions.get(key)]))
  try {
    const { engine, models } = await getCatalog()
    const keys = [getDirectionKey(language, 'en'), getDirectionKey('en', language)]
    // Without both directions, translating the language would still need a download later.
    if (!keys.every(key => models.has(key))) {
      throw new Error(i18n.global.t('Text Translation.Language Not Available On Device', { language: getLanguageName(language) }))
    }

    const missing = []
    for (const key of keys) {
      if (!hasMajorVersion(await getStoredModelVersion(key), MODEL_MAJOR_VERSION)) missing.push(key)
    }
    const size = missing.reduce((sum, key) => sum + getModelSize(models.get(key)), 0)

    if (!await hasStoredEngine()) {
      // In a list, as the check would otherwise wait for the download itself.
      await Promise.all(await runDownloadCheck(async () => {
        if (await hasStoredEngine()) return []
        const running = runningDownloads.get('engine')
        if (running) return [running]
        if (ENGINE_NEEDS_CONFIRMATION) {
          await confirmDownloads(['engine'], declinesBefore, getEngineConfirmation(size + engine.file.size))
        }
        return [downloadEngine(engine)]
      }))
    }
    if (missing.length === 0) return

    showToast({
      message: i18n.global.t('Text Translation.Downloading Language Models', {
        language: getLanguageName(language),
        size: formatBytes(size),
        host: TRANSLATION_ATTACHMENTS_HOST,
      }),
      icon: ['fas', 'download'],
    })
    for (const key of missing) {
      // A model that the user deleted meanwhile stays deleted.
      if (modelDeletions.get(key) !== deletions.get(key)) continue
      await (runningDownloads.get(key) ?? downloadModel(key, models.get(key)))
      // The download fetched the newest version.
      checkedForUpdates.add(key)
    }
  } finally {
    activeTranslations--
  }
}

let keepLoadedRequest = 0

/**
 * Loads stored models right away and keeps them loaded, so their translations
 * start without waiting. Models that aren't stored are left out.
 * @param {string[]} keys the directions to keep loaded, replacing earlier ones
 */
export async function keepModelsLoaded(keys) {
  pinnedModels = [...new Set(keys)]
  const generation = ++keepLoadedRequest
  const stored = pinnedModels.length > 0 ? new Set((await listStoredModels()).map(({ key }) => key)) : new Set()
  if (generation !== keepLoadedRequest) return

  const kept = pinnedModels.filter(key => stored.has(key))
  if (kept.length === 0 && keptModels.length === 0) return
  keptModels = kept
  if (kept.length === 0) {
    // The worker frees them once it is idle.
    if (worker) await keptModelsRequest([])
    scheduleIdleStop()
    return
  }

  activeTranslations++
  try {
    await ensureEngineUnasked()
    // Without a model deleted meanwhile
    if (generation === keepLoadedRequest) await keptModelsRequest(keptModels)
  } catch (error) {
    console.warn('Could not load the language models', error)
  } finally {
    activeTranslations--
  }
}

/**
 * @param {string[]} keys
 */
async function keptModelsRequest(keys) {
  try {
    await request({ type: 'keep-loaded', keys })
  } catch (error) {
    console.warn('Could not load the language models', error)
  }
}

/**
 * @returns {Promise<{ models: import('./modelStorage').StoredModel[], engineSize: number }>}
 */
export async function getStoredTranslationFiles() {
  const [models, engine] = await Promise.all([listStoredModels(), getStoredEngine()])
  return { models, engineSize: engine?.size ?? 0 }
}

/**
 * Deletes a model, and the engine with the last one.
 * @param {string} key
 */
export async function deleteTranslationModel(key) {
  // A download that finished afterwards would bring the model back.
  await runningDownloads.get(key)?.catch(() => {})
  modelDeletions.set(key, (modelDeletions.get(key) ?? 0) + 1)
  keptModels = keptModels.filter(kept => kept !== key)
  try {
    if (worker) await request({ type: 'unload', key })
    await deleteStoredModel(key)
  } finally {
    storedModelsVersion.value++
    // Replaces the selections that listed the stored models before, keeping the other pins,
    // and this one's when its files are still there.
    keepModelsLoaded(pinnedModels)
  }
  // When work is still running, the engine goes once the worker is idle.
  await deleteUnusedEngine()
}

/**
 * Deletes every model, and the engine with them.
 */
export async function deleteAllTranslationModels() {
  let remaining = await listStoredModels()
  while (remaining.length > 0 || runningDownloads.size > 0) {
    if (remaining.length > 0) {
      for (const { key } of remaining) await deleteTranslationModel(key)
    } else {
      await Promise.allSettled([...runningDownloads.values()])
    }
    remaining = await listStoredModels()
  }
  // An engine without models, such as one whose model download failed
  await deleteUnusedEngine({ throwOnError: true })
}
