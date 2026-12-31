// @ts-check
import { getLocalFileId } from '../../localFiles.js'
import { localFiles } from '../platform/localFiles.js'
import { readStoredJson, writeStored } from './deviceStorage.js'
import { withLock } from './locks.js'

/**
 * The local files that were played, with where each one was left. They stay on
 * this device and never join the history, which syncs. Each separate profile
 * has its own.
 *
 * @typedef {object} LocalFileRecord
 * @property {string} id
 * @property {string} name
 * @property {number} size
 * @property {number} position in seconds
 * @property {number | null} duration in seconds
 * @property {number} playedAt
 */

const STORAGE_KEY = 'opentubex-local-files'
const MAX_RECORDS = 200
// Clearing must not drop a file that another window starts to play meanwhile
const SAVED_FILES_LOCK = 'opentubex-saved-local-files'

/** @param {string | null} scope */
const storageKey = scope => scope === null ? STORAGE_KEY : `${STORAGE_KEY}:${scope}`

/** @param {any} record @returns {record is LocalFileRecord} */
const isRecord = record => typeof record?.id === 'string' && typeof record.name === 'string' && Number.isFinite(record.size)

/** @param {string} key @returns {LocalFileRecord[]} */
function readRecords(key) {
  const records = readStoredJson(key)
  return Array.isArray(records) ? records.filter(isRecord) : []
}

/**
 * @param {string | null} scope see `getDataScope`
 * @returns {LocalFileRecord[]} the last played first
 */
export function readLocalFileRecords(scope) {
  return readRecords(storageKey(scope))
}

/**
 * @typedef {object} PlayedFile
 * @property {string} id
 * @property {string | null} previousId see `findPreviousFileId`
 */

/**
 * Another file can take the previous ID over, so the current one goes first.
 * @param {LocalFileRecord[]} records
 * @param {PlayedFile} file
 */
const findRecord = (records, { id, previousId }) => records.find(record => record.id === id) ?? records.find(record => record.id === previousId)

/**
 * A file that was moved has another ID, and in a browser one that was picked
 * again always does, so its name and size tell that it is the same. Two files
 * that both exist are not, even if these match.
 * @param {string | null} scope
 * @param {{ id: string, name: string, size: number }} file
 * @returns {Promise<string | null>} the ID that the record of the file has, if that is another one
 */
export async function findPreviousFileId(scope, { id, name, size }) {
  const records = readLocalFileRecords(scope)
  if (records.some(record => record.id === id)) return null
  for (const record of records) {
    if (record.name === name && record.size === size && !(localFiles?.identifies && await localFiles.open(record.id))) return record.id
  }
  return null
}

/** @param {string | null} scope @param {PlayedFile} file */
export function findLocalFileRecord(scope, file) {
  return findRecord(readLocalFileRecords(scope), file) ?? null
}

/**
 * Puts a file that starts to play first, and keeps where it was left.
 * @param {string | null} scope
 * @param {PlayedFile & { name: string, size: number }} file
 */
export function recordPlayedLocalFile(scope, { id, previousId, name, size }) {
  const records = readLocalFileRecords(scope)
  const previous = findRecord(records, { id, previousId })
  writeStored(storageKey(scope), JSON.stringify([
    { position: 0, duration: null, ...previous, id, name, size, playedAt: Date.now() },
    ...records.filter(record => record !== previous),
  ].slice(0, MAX_RECORDS)))
}

/**
 * @param {string | null} scope
 * @param {string} id a file that has a record, as clearing them ends what is saved of it
 * @param {{ position: number, duration: number | null }} progress
 */
export function saveLocalFileProgress(scope, id, { position, duration }) {
  const records = readLocalFileRecords(scope)
  const record = records.find(record => record.id === id)
  if (!record) return
  Object.assign(record, { position, duration })
  writeStored(storageKey(scope), JSON.stringify(records))
}

/**
 * The IDs that the records and queues of all profiles name.
 * @param {{ videoId: string }[]} queue the one of this window, which can be newer
 */
async function readUsedLocalFileIds(queue) {
  const ids = queue.flatMap(({ videoId }) => getLocalFileId(videoId) ?? [])
  for (const key of Object.keys(localStorage)) {
    if (key === STORAGE_KEY || key.startsWith(`${STORAGE_KEY}:`)) ids.push(...readRecords(key).map(record => record.id))
  }
  return [...ids, ...await localFiles?.readQueued?.() ?? []]
}

/**
 * Lets files open again after a restart.
 * @param {string[]} ids
 * @param {{ videoId: string }[]} queue
 */
export async function rememberLocalFiles(ids, queue) {
  if (!localFiles?.remembers) return
  try {
    await withLock(SAVED_FILES_LOCK, async () => localFiles?.remember(ids, await readUsedLocalFileIds(queue)))
  } catch (error) {
    // Error messages can name paths, which logs must not
    console.error('Could not remember the opened files', error?.name)
  }
}

/**
 * Forgets the played files, and where each one was left. Those in the queue still play.
 * @param {string | null} scope
 * @param {{ videoId: string }[]} queue
 */
export async function clearLocalFileRecords(scope, queue) {
  writeStored(storageKey(scope), null)
  try {
    await withLock(SAVED_FILES_LOCK, async () => localFiles?.keepOnly(await readUsedLocalFileIds(queue)))
  } catch (error) {
    console.error('Could not forget the local files', error?.name)
  }
}
