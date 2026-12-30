// @ts-check
import { getDataScope } from '../../datastores/handlers/index'
import { getLocalFileAddress } from '../../localFiles.js'
import { localFiles, sortLocalFiles } from '../platform/localFiles.js'
import store from '../store/index'
import {
  clearLocalFileRecords, findLocalFileRecord, readLocalFileRecords, recordPlayedLocalFile, saveLocalFileProgress,
} from './localFileRecords.js'

/** @typedef {import('../platform/localFiles.js').LocalFile} LocalFile */

/** @param {string} name */
export function getLocalFileTitle(name) {
  return name.replace(/\.[^.]+$/, '')
}

/** @param {string} id */
export function getLocalFileRoute(id) {
  return { path: '/external-media', query: { url: getLocalFileAddress(id) } }
}

/**
 * Whether what plays from local files is remembered on this device, like the history.
 * @param {boolean} incognito
 */
const savesLocalFiles = incognito => store.getters.getRememberHistory && !incognito

/**
 * Queues all files but the first one, which the caller opens.
 * @param {LocalFile[]} files
 * @param {boolean} incognito whether they open in an incognito tab
 * @returns {ReturnType<typeof getLocalFileRoute> & { title: string } | null} null without files
 */
export function queueLocalFiles(files, incognito) {
  const [first, ...rest] = sortLocalFiles(files)
  if (first === undefined) return null
  const saves = savesLocalFiles(incognito)
  if (saves) {
    localFiles?.remember(files.map(({ id }) => id)).catch(error => console.error('Could not remember the opened files', error?.name))
  }
  if (rest.length > 0) {
    store.commit('addVideosToWatchQueue', {
      playNext: true,
      videos: rest.map(({ id, name }) => ({
        videoId: getLocalFileAddress(id),
        title: getLocalFileTitle(name),
        author: '',
        lengthSeconds: 0,
        route: getLocalFileRoute(id),
        // Neither the disk nor another page can find these files later
        ...(!saves || !localFiles?.remembers ? { unsaved: true } : {}),
      }))
    })
  }
  return { ...getLocalFileRoute(first.id), title: getLocalFileTitle(first.name) }
}

/** The recent files of the shown profile, the last played first. */
export function getRecentLocalFiles() {
  return readLocalFileRecords(getDataScope())
}

export function clearRecentLocalFiles() {
  return clearLocalFileRecords(getDataScope(), store.getters.getWatchQueue)
}

/** @param {LocalFile} file @param {boolean} incognito */
export function markLocalFilePlayed(file, incognito) {
  if (savesLocalFiles(incognito)) recordPlayedLocalFile(getDataScope(), file)
}

/** @param {LocalFile} file @returns {number | null} where the file was left, in seconds */
export function getLocalFilePosition(file) {
  return findLocalFileRecord(getDataScope(), file)?.position ?? null
}

/** @param {LocalFile} file @param {{ position: number, duration: number | null }} progress @param {boolean} incognito */
export function saveLocalFilePosition(file, progress, incognito) {
  if (savesLocalFiles(incognito)) saveLocalFileProgress(getDataScope(), file, progress)
}
