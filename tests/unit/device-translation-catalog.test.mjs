import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ATTACHMENTS_URL,
  matchesFilterExpression,
  selectEngine,
  selectModels,
} from '../../src/renderer/helpers/translation/catalog.js'
import { getTranslationSteps, toModelLanguage } from '../../src/renderer/helpers/translation/languages.js'

const DESKTOP = { os: 'Desktop' }
const ANDROID = { os: 'Android' }

function record(fileType, { sourceLanguage = 'de', targetLanguage = 'en', version = '3.0', filter = '', name = `${fileType}.bin` } = {}) {
  return {
    name,
    fileType,
    version,
    sourceLanguage,
    targetLanguage,
    filter_expression: filter,
    attachment: { location: `main-workspace/translations-models-v2/${fileType}-${version}.zst`, hash: `hash-${fileType}`, size: 10 },
    decompressedHash: `decompressed-${fileType}`,
    decompressedSize: 20,
  }
}

const files = (options, types = ['model', 'lex', 'vocab']) => types.map(type => record(type, options))

test('picks the newest complete release of each direction for the engine\'s model version', () => {
  const models = selectModels([
    ...files({ version: '3.0' }),
    ...files({ version: '3.1' }),
    // Prereleases, other major versions and incomplete sets are skipped
    ...files({ version: '3.2a1' }),
    ...files({ version: '4.0' }),
    ...files({ version: '3.5' }, ['model', 'lex']),
    ...files({ sourceLanguage: 'en', targetLanguage: 'ja', version: '3.0' }, ['model', 'lex', 'srcvocab', 'trgvocab']),
    // Quality models aren't loaded, and a malformed location skips only its record
    record('qualityModel', { version: '3.1' }),
    ...files({ sourceLanguage: 'en', targetLanguage: 'pl', version: '3.0' }).map(record => ({ ...record, attachment: { ...record.attachment, location: 'https://[' } })),
    // A record that names another host is not downloaded
    ...files({ sourceLanguage: 'en', targetLanguage: 'ko', version: '3.0' }).map(record => ({
      ...record,
      attachment: { ...record.attachment, location: 'https://downloads.example/model.zst' }
    })),
  ], DESKTOP)

  assert.deepEqual([...models.keys()].sort(), ['de-en', 'en-ja'])
  const model = models.get('de-en')
  assert.equal(model.version, '3.1')
  assert.deepEqual(Object.keys(model.files).sort(), ['lex', 'model', 'vocab'])
  assert.equal(model.files.model.url, `${ATTACHMENTS_URL}main-workspace/translations-models-v2/model-3.1.zst`)
  assert.deepEqual(Object.keys(models.get('en-ja').files).sort(), ['lex', 'model', 'srcvocab', 'trgvocab'])
})

test('gives phones the records that Remote Settings filters for Android, and skips nightly ones', () => {
  const records = [
    ...files({ version: '3.0', filter: "env.appinfo.OS != 'Android'" }),
    ...files({ version: '3.1', filter: "env.appinfo.OS == 'Android'" }),
    ...files({ version: '3.2', filter: "env.channel == 'default' || env.channel == 'nightly'" }),
  ]
  assert.equal(selectModels(records, DESKTOP).get('de-en').version, '3.0')
  assert.equal(selectModels(records, ANDROID).get('de-en').version, '3.1')
  assert.equal(matchesFilterExpression('env.version >= 140', DESKTOP), false)
})

test('picks the newest release of the engine that the bundled loader runs', () => {
  const engine = (version, hash) => ({
    name: 'bergamot-translator',
    version,
    attachment: { location: `main-workspace/translations-wasm-v2/${hash}.zst`, hash, size: 1 },
    decompressedHash: `decompressed-${hash}`,
    decompressedSize: 2,
  })
  const selected = selectEngine([engine('3.0', 'old'), engine('4.0', 'current'), engine('4.1a1', 'prerelease'), engine('5.0', 'next')], DESKTOP)
  assert.equal(selected.version, '4.0')
  assert.equal(selected.file.hash, 'current')
  assert.equal(selectEngine([engine('3.0', 'old')], DESKTOP), null)
})

test('maps app and detected languages to the models, pivoting through English', () => {
  assert.equal(toModelLanguage('zh-TW'), 'zh-Hant')
  assert.equal(toModelLanguage('zh-Hans-TW'), 'zh-Hans')
  assert.equal(toModelLanguage('zh', '我們這個說話'), 'zh-Hant')
  assert.equal(toModelLanguage('zh', '我们这个说话'), 'zh-Hans')
  assert.equal(toModelLanguage('no'), 'nb')
  assert.equal(toModelLanguage('pt-BR'), 'pt')
  assert.deepEqual(getTranslationSteps('de', 'fr'), [['de', 'en'], ['en', 'fr']])
  assert.deepEqual(getTranslationSteps('en', 'fr'), [['en', 'fr']])
  assert.deepEqual(getTranslationSteps('fr', 'fr'), [])
})
