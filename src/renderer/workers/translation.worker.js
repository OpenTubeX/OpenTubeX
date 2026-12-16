import { decompress } from 'fzstd'

import loadBergamot from '../helpers/translation/bergamot/bergamot-translator.js'
import { getEngineDirectory, getModelDirectory, getModelsDirectory, INFO_FILE } from '../helpers/translation/modelStorage.js'

// The memory alignments that the engine needs for each model file, as Firefox uses them.
const FILE_ALIGNMENTS = { model: 256, lex: 64, vocab: 64, srcvocab: 64, trgvocab: 64 }
// A pivot translation needs two models, plus one for a direction being switched to.
const MAX_LOADED_MODELS = 3
const PROGRESS_INTERVAL_MS = 250
const STALL_TIMEOUT_MS = 30_000

/** @type {Promise<any> | null} */
let enginePromise = null
/** @type {Map<string, any>} */
const loadedModels = new Map()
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
 * Downloads a zstd-compressed file, checks it and returns its decompressed contents.
 * @param {import('../helpers/translation/catalog.js').RemoteFile} file
 * @param {(loaded: number) => void} onProgress
 * @returns {Promise<Uint8Array>}
 */
async function download(file, onProgress) {
  // A download that stops receiving data fails, however slowly it went before.
  const controller = new AbortController()
  let stallTimer = setTimeout(() => controller.abort(), STALL_TIMEOUT_MS)
  const compressed = new Uint8Array(file.size)
  let loaded = 0
  try {
    const response = await fetch(file.url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal })
    if (!response.ok || !response.body) throw new Error(`The download returned HTTP ${response.status}`)

    const reader = response.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      clearTimeout(stallTimer)
      stallTimer = setTimeout(() => controller.abort(), STALL_TIMEOUT_MS)
      if (loaded + value.byteLength > compressed.byteLength) throw new Error('The download is larger than expected')
      compressed.set(value, loaded)
      loaded += value.byteLength
      onProgress(value.byteLength)
    }
  } finally {
    clearTimeout(stallTimer)
  }
  if (loaded !== file.size || await sha256(compressed) !== file.hash) {
    throw new Error('The download is damaged')
  }

  const data = decompress(compressed, new Uint8Array(file.decompressedSize))
  if (data.byteLength !== file.decompressedSize || await sha256(data) !== file.decompressedHash) {
    throw new Error('The download is damaged')
  }
  return data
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
    access.write(data, { at: 0 })
    access.flush()
  } finally {
    access.close()
  }
}

/**
 * Downloads files into a directory and writes their description last, which
 * marks them as complete.
 * @param {FileSystemDirectoryHandle} directory
 * @param {Record<string, import('../helpers/translation/catalog.js').RemoteFile>} files
 * @param {object} info
 * @param {number} id
 */
async function downloadFiles(directory, files, info, id) {
  const total = Object.values(files).reduce((sum, file) => sum + file.size, 0)
  let loaded = 0
  let lastProgress = 0
  const onProgress = (bytes) => {
    loaded += bytes
    const now = performance.now()
    if (now - lastProgress < PROGRESS_INTERVAL_MS) return
    lastProgress = now
    globalThis.postMessage({ id, progress: { loaded, total } })
  }

  // The description is removed first, so a cancelled update can't leave a mix of versions.
  await directory.removeEntry(INFO_FILE).catch(() => {})
  /** @type {Record<string, { name: string, size: number }>} */
  const stored = {}
  for (const [type, file] of Object.entries(files)) {
    await writeFile(directory, type, await download(file, onProgress))
    stored[type] = { name: file.name, size: file.decompressedSize }
  }
  await writeFile(directory, INFO_FILE, JSON.stringify({ ...info, files: stored, downloadSize: total }))
}

/**
 * @param {FileSystemDirectoryHandle} directory
 * @param {string} name
 * @returns {Promise<ArrayBuffer>}
 */
async function readFile(directory, name) {
  const handle = await directory.getFileHandle(name)
  return await (await handle.getFile()).arrayBuffer()
}

function getEngine() {
  enginePromise ??= (async () => {
    const wasmBinary = await readFile(await getEngineDirectory(), 'engine')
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
    // Most recently used last
    loadedModels.delete(key)
    loadedModels.set(key, loaded)
    return loaded
  }

  const directory = await getModelDirectory(key)
  const info = JSON.parse(new TextDecoder().decode(await readFile(directory, INFO_FILE)))
  /** @type {Record<string, any>} */
  const memory = {}
  for (const type of Object.keys(info.files)) {
    const alignment = FILE_ALIGNMENTS[type]
    if (!alignment) throw new Error(`Unknown model file: ${type}`)
    const buffer = await readFile(directory, type)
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
  while (loadedModels.size > MAX_LOADED_MODELS) {
    const [oldestKey, oldest] = loadedModels.entries().next().value
    loadedModels.delete(oldestKey)
    oldest.delete()
  }
  return model
}

/**
 * @param {string} key
 */
function unloadModel(key) {
  const loaded = loadedModels.get(key)
  if (!loaded) return
  loadedModels.delete(key)
  loaded.delete()
}

/**
 * @param {string[]} keys one direction, or two that pivot through English
 * @param {string[]} texts
 * @returns {Promise<string[]>}
 */
async function translate(keys, texts) {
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
      results[textIndex] = responses.get(index).getTranslatedText()
    })
    return results
  } finally {
    messages.delete()
    options.delete()
    responses?.delete()
  }
}

globalThis.addEventListener('message', async ({ data }) => {
  const { id, type } = data
  try {
    let result
    if (type === 'translate') {
      result = await translate(data.keys, data.texts)
    } else if (type === 'download-engine') {
      await downloadFiles(await getEngineDirectory(), { engine: data.file }, { version: data.version }, id)
      enginePromise = null
    } else if (type === 'download-model') {
      unloadModel(data.key)
      const { model } = data
      const directory = await getModelDirectory(data.key, true)
      try {
        await downloadFiles(directory, model.files, {
          sourceLanguage: model.sourceLanguage,
          targetLanguage: model.targetLanguage,
          version: model.version,
        }, id)
      } catch (error) {
        // Incomplete downloads are not listed, so they must not take up space either.
        await (await getModelsDirectory()).removeEntry(data.key, { recursive: true }).catch(() => {})
        throw error
      }
    } else if (type === 'unload') {
      unloadModel(data.key)
    } else {
      throw new Error(`Unknown request: ${type}`)
    }
    globalThis.postMessage({ id, result })
  } catch (error) {
    globalThis.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
})
