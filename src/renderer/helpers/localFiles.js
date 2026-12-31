// @ts-check
import { shallowRef } from 'vue'

import { getDataScope } from '../../datastores/handlers/index'
import { getLocalFileAddress } from '../../localFiles.js'
import { localFiles, sortLocalFiles } from '../platform/localFiles.js'
import i18n from '../i18n/index'
import store from '../store/index'
import {
  clearLocalFileRecords, findLocalFileRecord, readLocalFileRecords, recordPlayedLocalFile, rememberLocalFiles, saveLocalFileProgress,
} from './localFileRecords.js'
import { openInternalPath, showToast } from './utils'

/** @typedef {import('../platform/localFiles.js').LocalFile} LocalFile */

/**
 * The file that was opened last, and the tab it opened in. That tab doesn't
 * navigate if it shows the file already, but loads it again if it was gone.
 */
export const lastOpenedLocalFile = shallowRef({ address: '', tabId: /** @type {string | null} */ (null) })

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
 * @param {string | null} tabId the tab they open in
 * @param {boolean} incognito whether that tab is incognito
 * @returns {ReturnType<typeof getLocalFileRoute> & { title: string } | null} null without files
 */
export function queueLocalFiles(files, tabId, incognito) {
  const [first, ...rest] = sortLocalFiles(files)
  if (first === undefined) return null
  lastOpenedLocalFile.value = { address: getLocalFileAddress(first.id), tabId }
  const saves = savesLocalFiles(incognito)
  if (saves) rememberLocalFiles(files.map(({ id }) => id), store.getters.getWatchQueue)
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

/**
 * @param {LocalFile[]} files
 * @param {string | null} [tabId] the tab that opens them, null for the shown one
 */
export async function openLocalFiles(files, tabId = null) {
  const { getters } = store
  const openingTabId = tabId ?? getters.getPresentedTabId ?? getters.getActiveTabId
  const route = queueLocalFiles(files, openingTabId, getters.getTabIncognito(openingTabId))
  if (route === null) {
    showToast({ message: /** @type {any} */ (i18n.global.t)('Local Files.No Media Files'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  store.commit('setShowOpenFilePrompt', false)
  await store.dispatch('hideSettingsWindow')
  openInternalPath({ ...route, tabId })
}

/**
 * Opens the files that the user picks or drops in the tab that shows now, as
 * the user can switch to one that isn't incognito until they are read.
 * @param {() => Promise<LocalFile[] | null>} request resolves to null when the user cancels
 */
export async function requestLocalFiles(request) {
  const { getters } = store
  const tabId = getters.getPresentedTabId ?? getters.getActiveTabId
  const scope = getters.getActiveDataScope
  /** @type {LocalFile[] | null} */
  let files = []
  try {
    files = await request()
  } catch (error) {
    // Error messages can name paths, which logs must not
    console.error('Could not read the opened files', /** @type {Error} */ (error)?.name)
  }
  // The user can also close the tab or switch to a profile with other data meanwhile
  if (files !== null && getters.getTabById(tabId) !== null && getters.getActiveDataScope === scope) await openLocalFiles(files, tabId)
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
  if (!savesLocalFiles(incognito)) return
  recordPlayedLocalFile(getDataScope(), file)
  // Clearing the recent files forgets one that still plays
  rememberLocalFiles([file.id], store.getters.getWatchQueue)
}

/** @param {LocalFile} file @returns {number | null} where the file was left, in seconds */
export function getLocalFilePosition(file) {
  return findLocalFileRecord(getDataScope(), file)?.position ?? null
}

/** @param {LocalFile} file @param {{ position: number, duration: number | null }} progress @param {boolean} incognito */
export function saveLocalFilePosition(file, progress, incognito) {
  if (savesLocalFiles(incognito)) saveLocalFileProgress(getDataScope(), file, progress)
}
