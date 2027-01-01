// @ts-check
import { shallowRef } from 'vue'

import { getDataScope } from '../../datastores/handlers/index'
import { getLocalFileAddress, getSubtitleSuffix, isLocalSubtitleFileName } from '../../localFiles.js'
import { localFiles, sortLocalFiles } from '../platform/localFiles.js'
import i18n from '../i18n/index'
import store from '../store/index'
import {
  addOpenedSubtitles, clearLocalFileRecords, findLocalFileRecord, findPreviousFileId, getOpenedSubtitles, openFiles, readLocalFileRecords, recordPlayedLocalFile, rememberLocalFiles, saveLocalFileProgress,
} from './localFileRecords.js'
import { openInternalPath, showToast } from './utils'
import { getTabNavigationService } from '../tabs/TabNavigationService'

/**
 * @typedef {import('../platform/localFiles.js').LocalFile} LocalFile
 *
 * @typedef {LocalFile & import('./localFileRecords.js').PlayedFile & { scope: string | null }} PlayedLocalFile
 *   `scope` is the data it was opened in, which switching profiles changes
 */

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

/** @param {string[]} ids */
const remember = ids => rememberLocalFiles(ids, store.getters.getWatchQueue, store.getters.getTabs)

/**
 * The media file that each subtitle file belongs to: the one it is named after, or else the only one.
 * @param {LocalFile[]} media
 * @param {LocalFile[]} subtitles
 */
function matchSubtitles(media, subtitles) {
  /** @type {Map<string, { id: string, name: string }[]>} */
  const matches = new Map()
  for (const { id, name, folder } of subtitles) {
    // `Part 1.5.srt` belongs to `Part 1.5.mp4` rather than to `Part 1.mp4`
    const [match = media.length === 1 ? media[0] : undefined] = media
      .filter(file => file.folder === folder && getSubtitleSuffix(file.name, name) !== null)
      .sort((a, b) => b.name.length - a.name.length)
    if (match) matches.set(match.id, [...matches.get(match.id) ?? [], { id, name }])
  }
  return matches
}

/**
 * Opens a media file, with the subtitle files beside it and those that were opened with it.
 * @param {string} id
 */
export async function openLocalFile(id) {
  const scope = getDataScope()
  const file = await localFiles?.open(id) ?? null
  if (file === null) return null
  openFiles.add(file)
  const subtitles = [...file.subtitles ?? [], ...getOpenedSubtitles(id)]
  return {
    ...file,
    release() {
      openFiles.delete(file)
      file.release()
    },
    scope,
    previousId: await findPreviousFileId(scope, file),
    subtitles: [...new Map(subtitles.map(subtitle => [subtitle.id, subtitle])).values()]
  }
}

/** How long a file waits for its details, such as on a slow network drive */
const DETAILS_TIMEOUT_MS = 4000

/**
 * What a file says about itself, or null when that takes too long.
 * @param {import('../platform/localFiles.js').OpenLocalFile} file
 * @param {string} locale
 * @returns {Promise<import('./localFileDetails.js').LocalFileDetails | null>}
 */
export async function describeLocalFile(file, locale) {
  try {
    const { readLocalFileDetails } = await import('./localFileDetails.js')
    const reading = readLocalFileDetails(file, id => /** @type {NonNullable<typeof localFiles>} */ (localFiles).open(id), locale)
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer
    const details = await Promise.race([
      reading,
      new Promise(resolve => { timer = setTimeout(() => resolve(null), DETAILS_TIMEOUT_MS) })
    ])
    clearTimeout(timer)
    if (details === null) reading.then(late => late.release(), () => {})
    return details
  } catch (error) {
    console.warn('Could not read the details of a file', /** @type {Error} */ (error).name)
    return null
  }
}

/**
 * @param {LocalFile[]} media in the order they play
 * @param {{ saves: boolean, playNext: boolean }} options `saves` is whether a restart keeps them
 */
function addToQueue(media, { saves, playNext }) {
  store.commit('addVideosToWatchQueue', {
    playNext,
    videos: media.map(({ id, name }) => ({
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

/**
 * Leaves out the files that the Flatpak sandbox blocks, and says why files don't open.
 * @param {LocalFile[]} files
 * @param {boolean} [queues] whether the files that the user picks instead join the queue
 */
function takeReadableFiles(files, queues = false) {
  const t = /** @type {any} */ (i18n.global.t)
  const readable = files.filter(({ blocked }) => !blocked)
  if (readable.length < files.length) {
    // The system's picker gives the sandbox access to what the user picks
    showToast({
      message: t('Local Files.Blocked by Flatpak'),
      icon: ['fas', 'circle-exclamation'],
      time: 10000,
      buttons: [
        { label: t('Local Files.Choose Files'), icon: ['fas', 'file-video'], primary: true, action: () => requestLocalFiles(() => /** @type {any} */ (localFiles).choose(), { queues }) },
        { label: t('Local Files.Open Folder'), icon: ['fas', 'folder-open'], action: () => requestLocalFiles(() => /** @type {any} */ (localFiles).choose({ folder: true }), { queues }) },
      ],
    })
  } else if (readable.every(({ name }) => isLocalSubtitleFileName(name))) {
    showToast({ message: t('Local Files.No Media Files'), icon: ['fas', 'circle-exclamation'] })
  }
  return readable
}

/**
 * Queues all files but the first one, which the caller opens.
 * @param {LocalFile[]} files
 * @param {string | null} tabId the tab they open in
 * @returns {ReturnType<typeof getLocalFileRoute> & { title: string } | null} null without files
 */
function queueLocalFiles(files, tabId) {
  const media = files.filter(({ name }) => !isLocalSubtitleFileName(name))
  const [first, ...rest] = sortLocalFiles(media)
  if (first === undefined) return null
  lastOpenedLocalFile.value = { address: getLocalFileAddress(first.id), tabId }
  const saves = savesLocalFiles(store.getters.getTabIncognito(tabId))
  if (saves) remember(files.map(({ id }) => id))
  addOpenedSubtitles(matchSubtitles(media, files.filter(({ name }) => isLocalSubtitleFileName(name))), saves)
  if (rest.length > 0) addToQueue(rest, { saves, playNext: true })
  return { ...getLocalFileRoute(first.id), title: getLocalFileTitle(first.name) }
}

/**
 * @param {LocalFile[]} files
 * @param {string | null} [tabId] the tab that opens them, null for the shown one
 * @param {string | null} [replacesPage] the page that they replace, while the tab still shows it
 */
export async function openLocalFiles(files, tabId = null, replacesPage = null) {
  const { getters } = store
  const openingTabId = tabId ?? getters.getPresentedTabId ?? getters.getActiveTabId
  const route = queueLocalFiles(takeReadableFiles(files), openingTabId)
  if (route === null) return
  store.commit('setShowOpenFilePrompt', false)
  await store.dispatch('hideSettingsWindow')
  if (replacesPage !== null) await /** @type {any} */ (getTabNavigationService()).replace(openingTabId, { ...route, state: { replacesPage } })
  else openInternalPath({ ...route, tabId })
}

/**
 * Opens the files that the user picks or drops in the tab that shows now, as
 * the user can switch to one that isn't incognito until they are read.
 * @param {() => Promise<LocalFile[] | null>} request resolves to null when the user cancels
 * @param {object} [options]
 * @param {boolean} [options.replacesPage] whether they replace the page that asks for them, unless the tab left it by then
 * @param {boolean} [options.queues] whether they join the queue instead of opening
 */
export async function requestLocalFiles(request, { replacesPage = false, queues = false } = {}) {
  const { getters } = store
  const tabId = getters.getPresentedTabId ?? getters.getActiveTabId
  const scope = getters.getActiveDataScope
  const page = replacesPage ? getters.getTabById(tabId).route.fullPath : null
  /** @type {LocalFile[] | null} */
  let files = []
  try {
    files = await request()
  } catch (error) {
    // Error messages can name paths, which logs must not
    console.error('Could not read the opened files', /** @type {Error} */ (error)?.name)
  }
  // The user can also close the tab or switch to a profile with other data meanwhile
  if (files === null || getters.getTabById(tabId) === null || getters.getActiveDataScope !== scope) return
  if (queues) addLocalFilesToQueue(files)
  else await openLocalFiles(files, tabId, page)
}

/**
 * Adds files at the end of the queue without opening any.
 * @param {LocalFile[]} files
 */
export function addLocalFilesToQueue(files) {
  files = takeReadableFiles(files, true)
  const media = files.filter(({ name }) => !isLocalSubtitleFileName(name))
  if (media.length === 0) return
  const { getters } = store
  const saves = savesLocalFiles(getters.getTabIncognito(getters.getPresentedTabId ?? getters.getActiveTabId))
  if (saves) remember(files.map(({ id }) => id))
  addOpenedSubtitles(matchSubtitles(media, files.filter(({ name }) => isLocalSubtitleFileName(name))), saves)
  addToQueue(sortLocalFiles(media), { saves, playNext: false })
  showToast({
    message: /** @type {any} */ (i18n.global.t)('Search Bar.Videos Added to Queue', { count: media.length }, media.length),
    icon: ['fas', 'add-to-queue'],
  })
}

/** The recent files of the shown profile, the last played first. */
export function getRecentLocalFiles() {
  return readLocalFileRecords(getDataScope())
}

export function clearRecentLocalFiles() {
  return clearLocalFileRecords(getDataScope(), store.getters.getWatchQueue, store.getters.getTabs)
}

/** @param {PlayedLocalFile} file @param {boolean} incognito */
export function markLocalFilePlayed(file, incognito) {
  if (!savesLocalFiles(incognito) || file.scope !== getDataScope()) return
  recordPlayedLocalFile(file.scope, file)
  file.previousId = null
  // The history can have been off when it opened
  remember([file.id])
}

/** @param {PlayedLocalFile} file @returns {number | null} where the file was left, in seconds */
export function getLocalFilePosition(file) {
  return findLocalFileRecord(file.scope, file)?.position ?? null
}

/** @param {PlayedLocalFile} file @param {{ position: number, duration: number | null }} progress @param {boolean} incognito */
export function saveLocalFilePosition(file, progress, incognito) {
  if (!savesLocalFiles(incognito) || file.scope !== getDataScope()) return
  // It could not take its record over if the history was off when it started
  if (findLocalFileRecord(file.scope, file)?.id === file.previousId) markLocalFilePlayed(file, incognito)
  saveLocalFileProgress(file.scope, file.id, progress)
}
