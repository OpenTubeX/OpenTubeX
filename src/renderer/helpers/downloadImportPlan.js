// @ts-check
import { getExternalMediaHistoryId } from './externalMediaHistory.js'
import { fileName } from './import/downloaders.js'

/** @typedef {import('./import/downloaders.js').DownloaderEntry} DownloaderEntry */

/**
 * A file in the folder the user picked.
 * @typedef {{ path: string, size: number, modified: number }} FolderFile
 */

/**
 * @typedef {object} ImportedDownload
 * @property {string} videoId
 * @property {string} externalUrl
 * @property {string} title
 * @property {string} author
 * @property {'video' | 'audio'} mode
 * @property {number} duration
 * @property {number | null} completedAt
 * @property {string} thumbnail
 * @property {string[]} files their paths in the picked folder, none for a download without a file
 */

// Copies through macOS can change how a name's accents are encoded
/** @param {string} path */
const segments = path => path.normalize('NFC').split(/[/\\]/)

/** @param {DownloaderEntry[]} entries */
export const wantedFileNames = entries => [...new Set(entries.flatMap(entry => entry.paths.map(fileName)))]

/**
 * The folder that all files of the entries were saved in, below the device's storage
 * @param {DownloaderEntry[]} entries
 */
export function commonFolder(entries) {
  /** @type {string[] | null} */
  let common = null
  for (const path of entries.flatMap(entry => entry.paths)) {
    const folder = path.split('/').slice(0, -1)
    const end = common === null ? -1 : common.findIndex((segment, index) => segment !== folder[index])
    common = common === null ? folder : end === -1 ? common : common.slice(0, end)
  }
  return (common ?? []).join('/').replace(/^\/storage\/emulated\/0\/?/, '')
}

/**
 * Finds the files an app saved elsewhere, as the picked folder can be any of
 * their parent folders, or a copy of one on another device.
 * @param {FolderFile[]} files
 * @returns {(path: string) => FolderFile | undefined} nothing when several files match equally well
 */
function createFileFinder(files) {
  /** @type {Map<string, { file: FolderFile, parts: string[] }[]>} */
  const byName = new Map()
  for (const file of files) {
    const parts = segments(file.path).reverse()
    const named = byName.get(parts[0])
    if (named) named.push({ file, parts })
    else byName.set(parts[0], [{ file, parts }])
  }
  return path => {
    const wanted = segments(path).reverse()
    const candidates = (byName.get(wanted[0]) ?? []).map(({ file, parts }) => {
      const end = parts.findIndex((part, index) => part !== wanted[index])
      return { file, matching: end === -1 ? parts.length : end }
    }).sort((a, b) => b.matching - a.matching)
    return candidates.length > 1 && candidates[0].matching === candidates[1].matching ? undefined : candidates[0]?.file
  }
}

/** @param {{ videoId?: string, externalUrl?: string }} media */
const mediaId = ({ videoId, externalUrl }) => (externalUrl ? getExternalMediaHistoryId(externalUrl) : videoId) || null

/**
 * What an import adds: downloads whose files are in the picked folder, and
 * the others as canceled ones, which can be downloaded again.
 * @param {DownloaderEntry[]} entries
 * @param {FolderFile[]} files
 * @param {Record<string, any>} downloads the listed ones by ID
 */
export function planDownloadImport(entries, files, downloads) {
  const findFile = createFileFinder(files)
  /** Media that needs no entry without a file, as it is listed or gets one with a file */
  const listed = new Set()
  const listedWithFile = new Set()
  /** @type {Map<string, number[]>} */
  const replaceable = new Map()
  for (const download of Object.values(downloads)) {
    const externalUrl = download.retryPayload?.externalUrl
    const ids = [mediaId({ videoId: download.videoId, externalUrl }), ...externalUrl ? [] : (download.files ?? []).map((/** @type {any} */ file) => file.videoId)].filter(Boolean)
    const isGone = download.status === 'cancelled' || download.availability === 'missing'
    for (const id of new Set(ids)) {
      listed.add(id)
      if (!isGone && download.status !== 'failed') listedWithFile.add(`${download.mode} ${id}`)
      if (isGone && download.imported === true) replaceable.set(id, [...replaceable.get(id) ?? [], download.id])
    }
  }

  const usedFiles = new Set()
  const replacedIds = new Set()
  /** @type {ImportedDownload[]} */
  const found = []
  /** @type {DownloaderEntry[]} */
  const withoutFile = []
  let listedCount = 0
  for (const entry of entries) {
    const id = /** @type {string} */ (mediaId(entry))
    if (listedWithFile.has(`${entry.mode} ${id}`)) {
      listedCount++
      continue
    }
    const entryFiles = [...new Set(entry.paths.map(findFile))].filter(file => file !== undefined && !usedFiles.has(file))
    if (entryFiles.length === 0) {
      withoutFile.push(entry)
      continue
    }
    for (const file of entryFiles) usedFiles.add(file)
    for (const replacedId of replaceable.get(id) ?? []) replacedIds.add(replacedId)
    listed.add(id)
    found.push(toDownload(entry, /** @type {FolderFile[]} */ (entryFiles)))
  }

  /** @type {ImportedDownload[]} */
  const missing = []
  for (const entry of withoutFile) {
    const id = mediaId(entry)
    if (listed.has(id)) {
      listedCount++
      continue
    }
    listed.add(id)
    missing.push(toDownload(entry, []))
  }

  return { downloads: [...missing, ...found], replacedIds: [...replacedIds], found: found.length, missing: missing.length, listed: listedCount }
}

/** @param {DownloaderEntry} entry @param {FolderFile[]} files @returns {ImportedDownload} */
function toDownload({ paths, completedAt, ...entry }, files) {
  return {
    ...entry,
    thumbnail: entry.videoId === '' ? '' : `https://i.ytimg.com/vi/${entry.videoId}/mqdefault.jpg`,
    // Seal exports no dates
    completedAt: completedAt ?? (files.length === 0 ? null : Math.max(...files.map(file => file.modified))),
    files: files.map(file => file.path),
  }
}
