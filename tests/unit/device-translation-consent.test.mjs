import assert from 'node:assert/strict'
import test from 'node:test'

import { ENGINE_MAJOR_VERSION, getDirectionKey, MODEL_MAJOR_VERSION } from '../../src/renderer/helpers/translation/catalog.js'
import { getTranslationSteps, MODEL_LANGUAGES, toModelLanguage } from '../../src/renderer/helpers/translation/languages.js'
import { loadModule } from '../helpers/load-module.mjs'

const { TranslationDownloadNotConfirmedError } = await loadModule('src/renderer/helpers/translation/downloadConfirmation.js', {}, { shallow: true })
const file = { size: 1 }
const model = { version: '3.0', files: { model: file } }

/** On-device translation with files in memory, which records its prompts and downloads */
async function setup({ isAndroid = true, mode = 'always', confirms = true, engine = null, models = [] } = {}) {
  const app = { prompts: 0, downloads: [], confirms, engine, models: new Map(models.map(key => [key, '3.0'])) }
  class Worker extends EventTarget {
    postMessage({ id, type, key, version, texts }) {
      if (type === 'download-engine') { app.engine = version; app.downloads.push('engine') }
      if (type === 'download-model') { app.models.set(key, '3.0'); app.downloads.push(key) }
      queueMicrotask(() => this.dispatchEvent(Object.assign(new Event('message'), { data: { id, result: texts } })))
    }

    terminate() {}
  }
  const catalog = { engine: { version: '4.1', file }, models: new Map(['de-en', 'en-de', 'fr-en', 'en-fr'].map(key => [key, model])) }
  app.translation = await loadModule('src/renderer/helpers/translation/deviceTranslation.js', {
    process: { env: { IS_ANDROID: isAndroid } },
    ENGINE_MAJOR_VERSION,
    getDirectionKey,
    MODEL_MAJOR_VERSION,
    getTranslationSteps,
    MODEL_LANGUAGES,
    toModelLanguage,
    Worker,
    setTimeout: () => 0,
    store: { getters: { getTranslationModelDownloads: mode } },
    i18n: { global: { t: key => key, locale: { value: 'en-US' } } },
    showToast() {},
    formatBytes: String,
    getCatalog: async () => catalog,
    confirmTranslationDownload: async () => { app.prompts++; return app.confirms },
    TranslationDownloadNotConfirmedError,
    getStoredEngine: async () => app.engine && { version: app.engine, size: 1 },
    getStoredModelVersion: async key => app.models.get(key) ?? null,
    listStoredModels: async () => [...app.models.keys()].map(key => ({ key })),
    prepareDownloads: async files => ({ files, transfer: [] }),
  }, { shallow: true })
  return app
}

const settle = () => new Promise(resolve => setImmediate(resolve))
const declined = { name: 'TranslationDownloadNotConfirmedError' }

test('Android downloads the translation engine only after the user agrees', async () => {
  const app = await setup({ confirms: false })
  await assert.rejects(app.translation.translateOnDevice(['Hallo'], 'de', 'en'), declined)
  await assert.rejects(app.translation.downloadLanguage('de'), declined)
  assert.equal(app.prompts, 2)
  // Automatic translations don't ask again, even for another language.
  await assert.rejects(app.translation.translateOnDevice(['Salut'], 'fr', 'en', { automatic: true }), declined)
  assert.equal(app.prompts, 2)
  assert.deepEqual(app.downloads, [])

  app.confirms = true
  await Promise.all([app.translation.downloadLanguage('de'), app.translation.downloadLanguage('fr')])
  assert.equal(app.prompts, 3)
  assert.deepEqual(app.downloads.toSorted(), ['de-en', 'en-de', 'en-fr', 'engine', 'fr-en'])
})

test('Android neither updates nor restores the translation engine unasked', async () => {
  const outdated = await setup({ engine: '4.0', models: ['de-en'] })
  await outdated.translation.translateOnDevice(['Hallo'], 'de', 'en')
  await settle()
  assert.deepEqual(outdated.downloads, [])

  const missing = await setup({ models: ['de-en'] })
  await missing.translation.keepModelsLoaded(['de-en'])
  assert.deepEqual([missing.prompts, missing.downloads], [0, []])
})

test('other platforms download the translation engine without asking', async () => {
  const app = await setup({ isAndroid: false })
  await app.translation.translateOnDevice(['Hallo'], 'de', 'en')
  assert.deepEqual([app.prompts, app.downloads], [0, ['engine', 'de-en']])
})
