// @ts-check

// Downloaded models live in the origin private file system, which the app,
// the mobile WebViews and the web build all have, and which the translation
// worker can write without going through the main process.
const ROOT_DIRECTORY = 'translation'
const MODELS_DIRECTORY = 'models'
const ENGINE_DIRECTORY = 'engine'
// Written after the other files of a download, so its presence marks a complete one.
export const INFO_FILE = 'info.json'

/**
 * @param {boolean} [create]
 * @returns {Promise<FileSystemDirectoryHandle>}
 */
async function getRootDirectory(create = false) {
  const root = await navigator.storage.getDirectory()
  return await root.getDirectoryHandle(ROOT_DIRECTORY, { create })
}

/**
 * @param {boolean} [create]
 */
export async function getModelsDirectory(create = false) {
  return await (await getRootDirectory(create)).getDirectoryHandle(MODELS_DIRECTORY, { create })
}

/**
 * @param {string} key the model's direction, such as `de-en`
 * @param {boolean} [create]
 */
export async function getModelDirectory(key, create = false) {
  return await (await getModelsDirectory(create)).getDirectoryHandle(key, { create })
}

export async function getEngineDirectory() {
  return await (await getRootDirectory(true)).getDirectoryHandle(ENGINE_DIRECTORY, { create: true })
}

/**
 * @param {FileSystemDirectoryHandle} directory
 * @returns {Promise<any | null>} null for incomplete and missing downloads
 */
async function readInfo(directory) {
  try {
    const file = await (await directory.getFileHandle(INFO_FILE)).getFile()
    return JSON.parse(await file.text())
  } catch {
    return null
  }
}

/**
 * @typedef {object} StoredModel
 * @property {string} key
 * @property {string} sourceLanguage
 * @property {string} targetLanguage
 * @property {string} version
 * @property {number} size bytes on disk
 */

/**
 * The completely downloaded models.
 * @returns {Promise<StoredModel[]>}
 */
export async function listStoredModels() {
  let directory
  try {
    directory = await getModelsDirectory()
  } catch {
    return []
  }

  const models = []
  // @ts-ignore TypeScript's DOM types lack the async iterator of directories
  for await (const [key, handle] of directory.entries()) {
    if (handle.kind !== 'directory') continue
    const info = await readInfo(handle)
    if (info === null || typeof info.sourceLanguage !== 'string' || typeof info.targetLanguage !== 'string') continue
    const size = Object.values(info.files ?? {}).reduce((sum, file) => sum + (Number(file?.size) || 0), 0)
    models.push({ key, sourceLanguage: info.sourceLanguage, targetLanguage: info.targetLanguage, version: String(info.version), size })
  }
  return models
}

/**
 * @param {string} key
 * @returns {Promise<string | null>} the version of a completely downloaded model
 */
export async function getStoredModelVersion(key) {
  try {
    const info = await readInfo(await getModelDirectory(key))
    return typeof info?.version === 'string' ? info.version : null
  } catch {
    return null
  }
}

/**
 * @returns {Promise<{ version: string, size: number } | null>} the downloaded engine
 */
export async function getStoredEngine() {
  try {
    const info = await readInfo(await (await getRootDirectory()).getDirectoryHandle(ENGINE_DIRECTORY))
    if (typeof info?.version !== 'string') return null
    return { version: info.version, size: Number(info.files?.engine?.size) || 0 }
  } catch {
    return null
  }
}

/**
 * @param {string} key
 */
export async function deleteStoredModel(key) {
  try {
    await (await getModelsDirectory()).removeEntry(key, { recursive: true })
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error
  }
}

/**
 * Deletes the engine, which only the models need.
 */
export async function deleteStoredEngine() {
  try {
    await (await getRootDirectory()).removeEntry(ENGINE_DIRECTORY, { recursive: true })
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error
  }
}
