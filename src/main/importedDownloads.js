import { stat } from 'node:fs/promises'
import { basename, extname, relative } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'

import { DOWNLOADED_MEDIA_MIME_TYPES } from '../constants'
import { walkFolder } from './folderFiles'
import { addImportedDownloads } from './ytDlpDownloads'

/**
 * Downloads of other apps, whose exports name their files. The renderer only
 * gets the files of the folder that the user picked and names them by their
 * path in it, as it may not name files itself.
 */

/**
 * The files in the folder that each window picked last, by their path in it
 * @type {WeakMap<import('electron').WebContents, Map<string, string>>}
 */
const pickedFolders = new WeakMap()

/** The last pick of each window @type {WeakMap<import('electron').WebContents, symbol>} */
const lastPicks = new WeakMap()

/**
 * @param {string} root
 * @param {Set<string>} names
 */
async function findMediaFiles(root, names) {
  /** @type {{ path: string, absolutePath: string, size: number, modified: number }[]} */
  const files = []
  for await (const { name, path } of walkFolder(root)) {
    if (!names.has(name.normalize('NFC')) ||
      !Object.hasOwn(DOWNLOADED_MEDIA_MIME_TYPES, extname(name).slice(1).toLowerCase())) continue
    // The file can be gone by now
    const stats = await stat(path).catch(() => null)
    if (stats) files.push({ path: relative(root, path), absolutePath: path, size: stats.size, modified: stats.mtimeMs })
  }
  return files
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {unknown} names of the files to find
 * @returns {Promise<{ name: string, files: { path: string, size: number, modified: number }[] } | null>} null when the user picked none
 */
export async function handleChooseImportedDownloadsFolder(event, names) {
  if (!Array.isArray(names)) return null
  /** @type {import('electron').OpenDialogOptions} */
  const options = { properties: ['openDirectory'], defaultPath: app.getPath('downloads') }
  const window = BrowserWindow.fromWebContents(event.sender)
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) return null

  const [root] = result.filePaths
  const wanted = new Set(names.filter(name => typeof name === 'string').map(name => name.normalize('NFC')))
  const pick = Symbol(root)
  lastPicks.set(event.sender, pick)
  const files = await findMediaFiles(root, wanted)
  // The search of a folder picked earlier can end later
  if (lastPicks.get(event.sender) === pick) pickedFolders.set(event.sender, new Map(files.map(file => [file.path, file.absolutePath])))
  return { name: basename(root) || root, files: files.map(({ path, size, modified }) => ({ path, size, modified })) }
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {unknown} downloads
 * @param {unknown} replacedIds
 * @returns {Promise<{ ids: number[] }>}
 */
export async function handleImportDownloads(event, downloads, replacedIds) {
  if (!Array.isArray(downloads) || !Array.isArray(replacedIds)) return { ids: [] }
  const folder = pickedFolders.get(event.sender)
  return await addImportedDownloads(downloads.map(download => ({
    ...download,
    paths: Array.isArray(download?.files) ? download.files.flatMap(path => folder?.get(path) ?? []) : []
  })), replacedIds)
}
