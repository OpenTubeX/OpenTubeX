// @ts-check
import { getLocalFileId } from '../../localFiles.js'
import { localFiles } from '../platform/localFiles.js'
import { STORAGE_KEY as QUEUE_KEY } from '../store/modules/watch-queue.js'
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

const SUBTITLES_KEY = 'opentubex-local-subtitles'
const MAX_SUBTITLES = 1000

/** @typedef {{ id: string, name: string }} LocalSubtitle */

/**
 * The subtitle files that the user opened with a media file in this window, by its ID.
 * @type {Map<string, LocalSubtitle[]>}
 */
const openedSubtitles = new Map()

/** @returns {Map<string, LocalSubtitle[]>} those that all windows saved */
function readSavedSubtitles() {
  const saved = localFiles?.remembers ? readStoredJson(SUBTITLES_KEY) : null
  return new Map(Array.isArray(saved) ? saved : [])
}

/** @param {string} id @returns {LocalSubtitle[]} */
export function getOpenedSubtitles(id) {
  return openedSubtitles.get(id) ?? readSavedSubtitles().get(id) ?? []
}

/**
 * @param {Map<string, LocalSubtitle[]>} added
 * @param {boolean} saves whether to find them again after a restart
 */
export function addOpenedSubtitles(added, saves) {
  for (const [id, subtitles] of added) openedSubtitles.set(id, subtitles)
  if (added.size === 0 || !saves || !localFiles?.remembers) return
  writeStored(SUBTITLES_KEY, JSON.stringify([...new Map([...readSavedSubtitles(), ...added])].slice(-MAX_SUBTITLES)))
}

/** @param {{ videoId: string }[]} queue */
const getQueuedIds = queue => queue.flatMap(item => getLocalFileId(item?.videoId) ?? [])

/**
 * With the subtitle files that are found again after a restart. Those opened in incognito tabs aren't.
 * @param {string[]} ids
 */
function withSubtitles(ids) {
  const saved = readSavedSubtitles()
  return [...ids, ...ids.flatMap(id => (saved.get(id) ?? []).map(subtitle => subtitle.id))]
}

/**
 * The files that are open. One in the mini player plays on while its tab shows another page.
 * @type {Set<{ id: string }>}
 */
export const openFiles = new Set()

/**
 * The IDs that the records and queues of all profiles name, and those of open files.
 * @param {{ videoId: string }[]} queue the one of this window, which can be newer
 * @param {{ route?: { query?: { url?: string } } }[]} tabs
 */
async function readUsedLocalFileIds(queue, tabs) {
  const ids = [...getQueuedIds(queue), ...Array.from(openFiles, ({ id }) => id), ...tabs.flatMap(tab => getLocalFileId(tab.route?.query?.url) ?? [])]
  for (const key of Object.keys(localStorage)) {
    if (key === STORAGE_KEY || key.startsWith(`${STORAGE_KEY}:`)) ids.push(...readRecords(key).map(record => record.id))
    if (key === QUEUE_KEY || key.startsWith(`${QUEUE_KEY}:`)) ids.push(...getQueuedIds(readStoredJson(key) ?? []))
  }
  return [...ids, ...await localFiles?.readQueued?.() ?? []]
}

/**
 * Lets files open again after a restart.
 * @param {string[]} ids
 * @param {{ videoId: string }[]} queue
 * @param {Parameters<typeof readUsedLocalFileIds>[1]} tabs
 */
export async function rememberLocalFiles(ids, queue, tabs) {
  if (!localFiles?.remembers) return
  try {
    await withLock(SAVED_FILES_LOCK, async () => localFiles?.remember(withSubtitles(ids), withSubtitles(await readUsedLocalFileIds(queue, tabs))))
  } catch (error) {
    // Error messages can name paths, which logs must not
    console.error('Could not remember the opened files', error?.name)
  }
}

/**
 * Forgets the played files, and where each one was left. Those in the queue and in open tabs still play.
 * @param {string | null} scope
 * @param {{ videoId: string }[]} queue
 * @param {Parameters<typeof readUsedLocalFileIds>[1]} tabs
 */
export async function clearLocalFileRecords(scope, queue, tabs) {
  writeStored(storageKey(scope), null)
  try {
    await withLock(SAVED_FILES_LOCK, async () => {
      const kept = await readUsedLocalFileIds(queue, tabs)
      const subtitles = [...readSavedSubtitles()].filter(([id]) => kept.includes(id))
      writeStored(SUBTITLES_KEY, subtitles.length > 0 ? JSON.stringify(subtitles) : null)
      await localFiles?.keepOnly(withSubtitles(kept))
    })
  } catch (error) {
    console.error('Could not forget the local files', error?.name)
  }
}
