// @ts-check

// The engine and its models are the ones Firefox downloads for its translations,
// listed in Mozilla's Remote Settings. bergamot/bergamot-translator.js comes from
// Firefox's toolkit/components/translations/bergamot-translator at commit
// 48d55cf7ec80093903e2ef7f58b61a84a22ef716 and must match ENGINE_MAJOR_VERSION.
import { TRANSLATION_ATTACHMENTS_HOST } from '../../../translationDownloads.js'

const COLLECTIONS_URL = 'https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/'
export const ATTACHMENTS_URL = `https://${TRANSLATION_ATTACHMENTS_HOST}/`
/** The host that the settings name as the source of the downloads */
export const DOWNLOAD_HOST = TRANSLATION_ATTACHMENTS_HOST
const ENGINE_COLLECTION = 'translations-wasm-v2'
const MODELS_COLLECTION = 'translations-models-v2'
export const ENGINE_MAJOR_VERSION = 4
// The models the engine's major version reads
export const MODEL_MAJOR_VERSION = 3

/**
 * @typedef {object} RemoteFile
 * @property {string} name
 * @property {string} url
 * @property {string} hash SHA-256 of the zstd-compressed download
 * @property {number} size
 * @property {string} decompressedHash
 * @property {number} decompressedSize
 */

/**
 * @typedef {object} RemoteModel
 * @property {string} sourceLanguage
 * @property {string} targetLanguage
 * @property {string} version
 * @property {Record<string, RemoteFile>} files by file type: model, lex, and vocab or srcvocab and trgvocab
 */

/**
 * @typedef {object} Catalog
 * @property {{ version: string, file: RemoteFile }} engine
 * @property {Map<string, RemoteModel>} models by direction, such as `de-en`
 */

/**
 * @param {string} sourceLanguage
 * @param {string} targetLanguage
 */
export function getDirectionKey(sourceLanguage, targetLanguage) {
  return `${sourceLanguage}-${targetLanguage}`
}

/**
 * Evaluates the few filter expressions that Remote Settings uses to give
 * Android, nightly and beta builds of Firefox their own records. This app
 * counts as a release build, and phones as Android, which the smaller models
 * there are meant for. Unknown expressions don't match.
 * @param {unknown} expression
 * @param {{ os: string }} environment
 * @returns {boolean}
 */
export function matchesFilterExpression(expression, { os }) {
  if (expression === undefined || expression === null || expression === '') return true
  if (typeof expression !== 'string') return false

  const values = { 'env.channel': 'release', 'env.appinfo.OS': os }
  return expression.split('||').some(alternative => alternative.split('&&').every((condition) => {
    const match = /^\s*(env\.channel|env\.appinfo\.OS)\s*(==|!=)\s*'([^']*)'\s*$/.exec(condition)
    if (match === null) return false
    const [, variable, operator, value] = match
    return (values[variable] === value) === (operator === '==')
  }))
}

/**
 * @param {unknown} version
 * @returns {number[] | null} null for prereleases such as `3.0a1`
 */
function parseVersion(version) {
  if (typeof version !== 'string' || !/^\d+(?:\.\d+)*$/.test(version)) return null
  return version.split('.').map(Number)
}

/**
 * @param {number[]} a
 * @param {number[]} b
 */
function compareVersions(a, b) {
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

/**
 * @param {any} record
 * @returns {RemoteFile | null}
 */
function toRemoteFile(record) {
  const attachment = record?.attachment
  if (typeof attachment?.location !== 'string' || typeof attachment.hash !== 'string' ||
    !Number.isFinite(attachment.size) || typeof record.decompressedHash !== 'string' ||
    !Number.isFinite(record.decompressedSize)) return null

  // Downloads only come from Mozilla's server, even if a record names another.
  let url
  try {
    url = new URL(attachment.location, ATTACHMENTS_URL)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.host !== TRANSLATION_ATTACHMENTS_HOST) return null
  // The name tells the engine how the model is quantized.
  const name = typeof record.name === 'string' && record.name !== '' ? record.name : attachment.filename
  if (typeof name !== 'string' || name === '') return null

  return {
    name,
    url: url.href,
    hash: attachment.hash,
    size: attachment.size,
    decompressedHash: record.decompressedHash,
    decompressedSize: record.decompressedSize,
  }
}

/**
 * Picks the newest engine that the bundled bergamot-translator.js runs.
 * @param {any[]} records
 * @param {{ os: string }} environment
 * @returns {{ version: string, file: RemoteFile } | null}
 */
export function selectEngine(records, environment) {
  /** @type {{ version: string, file: RemoteFile } | null} */
  let best = null
  /** @type {number[] | null} */
  let bestVersion = null
  for (const record of records) {
    const version = parseVersion(record?.version)
    if (record?.name !== 'bergamot-translator' || version === null || version[0] !== ENGINE_MAJOR_VERSION ||
      !matchesFilterExpression(record.filter_expression, environment)) continue
    const file = toRemoteFile(record)
    if (file !== null && (bestVersion === null || compareVersions(version, bestVersion) > 0)) {
      best = { version: record.version, file }
      bestVersion = version
    }
  }
  return best
}

/**
 * Picks the newest complete set of model files for each direction.
 * @param {any[]} records
 * @param {{ os: string }} environment
 * @returns {Map<string, RemoteModel>}
 */
export function selectModels(records, environment) {
  /** @type {Map<string, Map<string, { version: number[], model: RemoteModel }>>} */
  const candidates = new Map()
  for (const record of records) {
    const version = parseVersion(record?.version)
    const { sourceLanguage, targetLanguage, fileType } = record ?? {}
    if (version === null || version[0] !== MODEL_MAJOR_VERSION || typeof sourceLanguage !== 'string' ||
      typeof targetLanguage !== 'string' || !MODEL_FILE_TYPES.has(fileType) ||
      !matchesFilterExpression(record.filter_expression, environment)) continue
    const file = toRemoteFile(record)
    if (file === null) continue

    const key = getDirectionKey(sourceLanguage, targetLanguage)
    let versions = candidates.get(key)
    if (!versions) {
      versions = new Map()
      candidates.set(key, versions)
    }
    let candidate = versions.get(record.version)
    if (!candidate) {
      candidate = { version, model: { sourceLanguage, targetLanguage, version: record.version, files: {} } }
      versions.set(record.version, candidate)
    }
    candidate.model.files[fileType] = file
  }

  /** @type {Map<string, RemoteModel>} */
  const models = new Map()
  for (const [key, versions] of candidates) {
    const complete = [...versions.values()]
      .filter(({ model: { files } }) => files.model && files.lex && (files.vocab || (files.srcvocab && files.trgvocab)))
      .sort((a, b) => compareVersions(b.version, a.version))
    if (complete.length > 0) models.set(key, complete[0].model)
  }
  return models
}

// The files the engine loads. Others, such as quality models, aren't downloaded.
const MODEL_FILE_TYPES = new Set(['model', 'lex', 'vocab', 'srcvocab', 'trgvocab'])

// A stalled request fails, rather than leaving the translation loading forever.
const REQUEST_TIMEOUT_MS = 30_000

/** @type {Promise<Catalog> | null} */
let catalogPromise = null

/**
 * @param {string} collection
 * @param {typeof fetch} fetchFunction
 * @returns {Promise<any[]>}
 */
async function fetchRecords(collection, fetchFunction) {
  const response = await fetchFunction(`${COLLECTIONS_URL}${collection}/records`, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Mozilla's model list returned HTTP ${response.status}`)
  const { data } = await response.json()
  if (!Array.isArray(data)) throw new Error("Mozilla's model list has an unknown format")
  return data
}

/**
 * The engine and the models that can be downloaded. Loaded once per session.
 * @param {typeof fetch} [fetchFunction]
 * @returns {Promise<Catalog>}
 */
export function getCatalog(fetchFunction = globalThis.fetch.bind(globalThis)) {
  catalogPromise ??= (async () => {
    const environment = { os: process.env.IS_CAPACITOR ? 'Android' : 'Desktop' }
    const [engineRecords, modelRecords] = await Promise.all([
      fetchRecords(ENGINE_COLLECTION, fetchFunction),
      fetchRecords(MODELS_COLLECTION, fetchFunction),
    ])
    const engine = selectEngine(engineRecords, environment)
    if (engine === null) throw new Error("Mozilla's model list has no compatible translation engine")
    return { engine, models: selectModels(modelRecords, environment) }
  })()
  // A failed request is tried again next time
  catalogPromise.catch(() => { catalogPromise = null })
  return catalogPromise
}
