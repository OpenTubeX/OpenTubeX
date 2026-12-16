import { decompress } from 'fzstd'

import loadBergamot from '../helpers/translation/bergamot/bergamot-translator.js'
import { readFile, readInfo, writeFiles as writeModelFiles } from '../helpers/translation/modelFiles.js'
import { getEngineDirectory, getModelDirectory, getModelsDirectory } from '../helpers/translation/modelStorage.js'

// The memory alignments that the engine needs for each model file, as Firefox uses them.
const FILE_ALIGNMENTS = { model: 256, lex: 64, vocab: 64, srcvocab: 64, trgvocab: 64 }
// A pivot translation needs two models, plus one for a direction being switched to.
// Models that the user keeps loaded come on top.
const MAX_LOADED_MODELS = 3
const STALL_TIMEOUT_MS = 30_000

/** @type {Promise<any> | null} */
let enginePromise = null
/** @type {string | null} the version of the loaded engine */
let engineVersion = null
/** @type {Map<string, any>} */
const loadedModels = new Map()
/** @type {Map<string, string>} the versions of the loaded models */
const loadedVersions = new Map()
/** The models that stay loaded however long they go unused */
let keptModels = new Set()
let service = null

/**
 * @param {Uint8Array} data
 * @returns {Promise<string>}
 */
async function sha256(data) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Downloads a zstd-compressed file, unless the main thread did, checks it and
 * returns its decompressed contents.
 * @param {import('../helpers/translation/catalog.js').RemoteFile} file
 * @returns {Promise<Uint8Array>}
 */
async function download(file) {
  const compressed = file.data ? new Uint8Array(file.data) : await fetchFile(file)
  if (compressed.byteLength !== file.size || await sha256(compressed) !== file.hash) {
    throw new Error('The download is damaged')
  }

  const data = decompress(compressed, new Uint8Array(file.decompressedSize))
  if (data.byteLength !== file.decompressedSize || await sha256(data) !== file.decompressedHash) {
    throw new Error('The download is damaged')
  }
  return data
}

/**
 * @param {import('../helpers/translation/catalog.js').RemoteFile} file
 * @returns {Promise<Uint8Array>}
 */
async function fetchFile(file) {
  // A download that stops receiving data fails, however slowly it went before.
  const controller = new AbortController()
  let stallTimer = setTimeout(() => controller.abort(new Error('The download stalled')), STALL_TIMEOUT_MS)
  const compressed = new Uint8Array(file.size)
  let loaded = 0
  try {
    const response = await fetch(file.url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal })
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)

    const reader = response.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      clearTimeout(stallTimer)
      stallTimer = setTimeout(() => controller.abort(new Error('The download stalled')), STALL_TIMEOUT_MS)
      if (loaded + value.byteLength > compressed.byteLength) throw new Error('The download is larger than expected')
      compressed.set(value, loaded)
      loaded += value.byteLength
    }
  } finally {
    clearTimeout(stallTimer)
  }
  return loaded === compressed.byteLength ? compressed : compressed.subarray(0, loaded)
}

/**
 * @param {FileSystemDirectoryHandle} directory
 * @param {string} name
 * @param {Uint8Array | string} contents
 */
async function writeFile(directory, name, contents) {
  const handle = await directory.getFileHandle(name, { create: true })
  // Synchronous access handles are the only way to write files in Safari's workers.
  const access = await handle.createSyncAccessHandle()
  try {
    const data = typeof contents === 'string' ? new TextEncoder().encode(contents) : contents
    access.truncate(0)
    // A full disk can write fewer bytes without throwing.
    if (access.write(data, { at: 0 }) !== data.byteLength) throw new Error('The file could not be written completely')
    access.flush()
  } finally {
    access.close()
  }
}

/**
 * Downloads and checks every file before any is written, so a failed update
 * leaves the stored version as it was.
 * @param {Record<string, import('../helpers/translation/catalog.js').RemoteFile>} files
 * @returns {Promise<Record<string, Uint8Array>>}
 */
async function downloadAll(files) {
  /** @type {Record<string, Uint8Array>} */
  const contents = {}
  for (const [type, file] of Object.entries(files)) contents[type] = await download(file)
  return contents
}

/**
 * @param {FileSystemDirectoryHandle} directory
 * @returns {Promise<string | null>} the version of the complete files in a directory
 */
async function readStoredVersion(directory) {
  try {
    const info = await readInfo(directory)
    return typeof info?.version === 'string' ? info.version : null
  } catch {
    return null
  }
}

function getEngine() {
  enginePromise ??= (async () => {
    const directory = await getEngineDirectory()
    const info = await readInfo(directory)
    const wasmBinary = await readFile(directory, info.files.engine.file)
    engineVersion = info.version
    return await new Promise((resolve, reject) => {
      const bergamot = loadBergamot({
        // Firefox's starting size, from which the memory grows with the loaded models.
        INITIAL_MEMORY: 41_943_040,
        print: () => {},
        printErr: message => console.warn('[Translation engine]', message),
        onAbort: () => reject(new Error('The translation engine could not start')),
        onRuntimeInitialized: async () => {
          // The captured variable is assigned once this microtask ends.
          await Promise.resolve()
          resolve(bergamot)
        },
        wasmBinary,
      })
    })
  })()
  enginePromise.catch(() => { enginePromise = null })
  return enginePromise
}

/**
 * @param {Record<string, string>} options
 */
function toConfig(options) {
  const indent = '            '
  return `\n${Object.entries(options).map(([key, value]) => `${indent}${key}: ${value}\n`).join('')}${indent}`
}

/**
 * @param {any} bergamot
 * @param {string} key
 */
async function getModel(bergamot, key) {
  const loaded = loadedModels.get(key)
  if (loaded) {
    // Another window's worker may have stored a newer version, which replaces this one.
    const storedVersion = await getModelDirectory(key).then(readStoredVersion, () => null)
    if (storedVersion === null || storedVersion === loadedVersions.get(key)) {
      // Most recently used last
      loadedModels.delete(key)
      loadedModels.set(key, loaded)
      return loaded
    }
    unloadModel(key)
  }

  const directory = await getModelDirectory(key)
  const info = await readInfo(directory)
  /** @type {Record<string, any>} */
  const memory = {}
  for (const type of Object.keys(info.files)) {
    const alignment = FILE_ALIGNMENTS[type]
    if (!alignment) throw new Error(`Unknown model file: ${type}`)
    const buffer = await readFile(directory, info.files[type].file)
    const aligned = new bergamot.AlignedMemory(buffer.byteLength, alignment)
    aligned.getByteArrayView().set(new Uint8Array(buffer))
    memory[type] = aligned
  }

  const vocabularies = new bergamot.AlignedMemoryList()
  if (memory.vocab) {
    vocabularies.push_back(memory.vocab)
  } else {
    vocabularies.push_back(memory.srcvocab)
    vocabularies.push_back(memory.trgvocab)
  }

  // Firefox's settings: greedy decoding, without the quality model.
  const config = toConfig({
    'beam-size': '1',
    normalize: '1.0',
    'word-penalty': '0',
    'max-length-break': '128',
    'mini-batch-words': '1024',
    workspace: '128',
    'max-length-factor': '2.0',
    'skip-cost': 'true',
    'cpu-threads': '0',
    quiet: 'true',
    'quiet-translation': 'true',
    'gemm-precision': info.files.model.name.endsWith('intgemm8.bin') ? 'int8shiftAll' : 'int8shiftAlphaAll',
    alignment: 'soft',
  })
  const model = new bergamot.TranslationModel(info.sourceLanguage, info.targetLanguage, config,
    memory.model, memory.lex, vocabularies, null)

  loadedModels.set(key, model)
  loadedVersions.set(key, info.version)
  unloadUnkeptModels()
  return model
}

/**
 * Unloads the least recently used models beyond the limit, except the kept ones.
 */
function unloadUnkeptModels() {
  const unkept = [...loadedModels.keys()].filter(key => !keptModels.has(key))
  for (const key of unkept.slice(0, Math.max(0, unkept.length - MAX_LOADED_MODELS))) unloadModel(key)
}

/**
 * Loads the kept models, such as after an update replaced one of them.
 * Missing and damaged ones are skipped, and load once they're downloaded again.
 */
async function loadKeptModels() {
  if (keptModels.size === 0) return
  let bergamot
  try {
    bergamot = await getEngine()
  } catch (error) {
    console.warn('Could not load the kept language models', error)
    return
  }
  for (const key of keptModels) {
    if (loadedModels.has(key)) continue
    try {
      await getModel(bergamot, key)
    } catch (error) {
      console.warn('Could not load the language model', key, error)
    }
  }
}

/**
 * @param {string} key
 */
function unloadModel(key) {
  const loaded = loadedModels.get(key)
  if (!loaded) return
  loadedModels.delete(key)
  loadedVersions.delete(key)
  loaded.delete()
}

/**
 * @param {string[]} keys one direction, or two that pivot through English
 * @param {string[]} texts
 * @returns {Promise<string[]>}
 */
async function translate(keys, texts) {
  await adoptStoredEngine()
  const bergamot = await getEngine()
  const models = []
  for (const key of keys) models.push(await getModel(bergamot, key))
  service ??= new bergamot.BlockingService({ cacheSize: 0 })

  const messages = new bergamot.VectorString()
  const options = new bergamot.VectorResponseOptions()
  let responses = null
  try {
    // Empty messages break the translation, so they are skipped.
    const indexes = []
    texts.forEach((text, index) => {
      if (text.trim() === '') return
      indexes.push(index)
      messages.push_back(text)
      options.push_back({ qualityScores: false, alignment: false, html: false })
    })
    const results = [...texts]
    if (indexes.length === 0) return results

    responses = models.length === 1
      ? service.translate(models[0], messages, options)
      : service.translateViaPivoting(models[0], models[1], messages, options)
    indexes.forEach((textIndex, index) => {
      // Each response is a copy that must be freed on its own.
      const response = responses.get(index)
      try {
        results[textIndex] = response.getTranslatedText()
      } finally {
        response.delete()
      }
    })
    return results
  } finally {
    messages.delete()
    options.delete()
    responses?.delete()
  }
}

// Translations, unloading and writing files take turns, as a translation that
// waits for a model to load could otherwise lose another model it already
// holds, or read files that a download is replacing.
// Other windows have their own workers for the same files, so the turns are
// taken across them with a lock.
let queue = Promise.resolve()
const FILES_LOCK = 'opentubex-translation-files'

/**
 * @template T
 * @param {() => Promise<T> | T} task
 * @returns {Promise<T>}
 */
function runExclusive(task) {
  const result = queue.then(() => navigator.locks ? navigator.locks.request(FILES_LOCK, task) : task())
  queue = result.catch(() => {})
  return result
}

/** The models belong to the engine that loaded them, so a new engine needs them loaded again. */
function resetEngine() {
  for (const key of [...loadedModels.keys()]) unloadModel(key)
  service = null
  enginePromise = null
  engineVersion = null
}

/**
 * Starts the engine again when another window's worker stored a newer version.
 */
async function adoptStoredEngine() {
  if (engineVersion === null) return
  const storedVersion = await readStoredVersion(await getEngineDirectory())
  if (storedVersion === null || storedVersion === engineVersion) return
  resetEngine()
  await loadKeptModels()
}

globalThis.addEventListener('message', async ({ data }) => {
  const { id, type } = data
  try {
    let result
    if (type === 'translate') {
      result = await runExclusive(() => translate(data.keys, data.texts))
    } else if (type === 'download-engine') {
      const contents = await downloadAll({ engine: data.file })
      await runExclusive(async () => {
        const directory = await getEngineDirectory()
        // Another window may have stored it meanwhile, which needs no second write,
        // but the engine this worker loaded may be the older one.
        if (await readStoredVersion(directory) !== data.version) {
          await writeModelFiles(directory, { engine: data.file }, contents, { version: data.version }, writeFile)
        }
        resetEngine()
        await loadKeptModels()
      })
    } else if (type === 'download-model') {
      const { key, model } = data
      const contents = await downloadAll(model.files)
      await runExclusive(async () => {
        const directory = await getModelDirectory(key, true)
        // Another window may have stored the same version meanwhile, which is kept as it is,
        // while this worker loads it again in place of an older one.
        unloadModel(key)
        const storedVersion = await readStoredVersion(directory)
        try {
          if (storedVersion === model.version) return
          await writeModelFiles(directory, model.files, contents, {
            sourceLanguage: model.sourceLanguage,
            targetLanguage: model.targetLanguage,
            version: model.version,
          }, writeFile)
        } catch (error) {
          // A first download that failed leaves an empty directory, which isn't listed.
          if (storedVersion === null) {
            await (await getModelsDirectory()).removeEntry(key, { recursive: true }).catch(() => {})
          }
          throw error
        } finally {
          // A kept model loads again, the new version or the one that stayed.
          await loadKeptModels()
        }
      })
    } else if (type === 'keep-loaded') {
      await runExclusive(async () => {
        keptModels = new Set(data.keys)
        unloadUnkeptModels()
        await loadKeptModels()
      })
    } else if (type === 'unload') {
      await runExclusive(() => {
        keptModels.delete(data.key)
        unloadModel(data.key)
      })
    } else {
      throw new Error(`Unknown request: ${type}`)
    }
    globalThis.postMessage({ id, result })
  } catch (error) {
    globalThis.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
})
