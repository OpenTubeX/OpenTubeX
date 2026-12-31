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
 * @returns {(path: string) => { file: FolderFile, matching: number } | undefined} nothing when several files match equally well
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
      // A file whose whole path matches beats one in another folder that matches as far
      return { file, matching: end === -1 ? parts.length + 0.5 : end }
    }).sort((a, b) => b.matching - a.matching)
    return candidates.length > 1 && candidates[0].matching === candidates[1].matching ? undefined : candidates[0]
  }
}

/**
 * Gives each file to the entry whose path fits it best, whatever the order of
 * the entries: the one that shares most folders with it, then the one with the
 * fewest folders beyond those. No entry gets a file that fits several equally well.
 * @param {{ key: string, matches: { path: string, file: FolderFile, matching: number }[] }[]} entries
 * @returns {Map<FolderFile, Set<string>>} the paths that own each file
 */
function findFileOwners(entries) {
  /** @type {Map<FolderFile, { key: string, matching: number, depth: number, paths: Set<string> }>} */
  const owners = new Map()
  for (const { key, matches } of entries) {
    for (const { path, file, matching } of matches) {
      const depth = segments(path).length
      const owner = owners.get(file)
      const difference = owner === undefined ? 1 : matching - owner.matching || owner.depth - depth
      if (difference > 0) {
        owners.set(file, { key, matching, depth, paths: new Set([path]) })
      } else if (difference === 0 && owner !== undefined && !owner.paths.has(path)) {
        // The same media can be listed with several paths
        if (owner.key === key && owner.paths.size > 0) owner.paths.add(path)
        else owner.paths.clear()
      }
    }
  }
  return new Map([...owners].map(([file, { paths }]) => [file, paths]))
}

/** @param {{ videoId?: string, externalUrl?: string }} media */
const mediaId = ({ videoId, externalUrl }) => (externalUrl ? getExternalMediaHistoryId(externalUrl) : videoId) || null

/** The name of a listed file, whose path is the address of a document on Android. @param {{ name?: string, path: string }} file */
const listedFileName = file => (file.name ?? fileName(file.path)).normalize('NFC')

/**
 * What an import adds: downloads whose files are in the picked folder, and
 * the others as canceled ones, which can be downloaded again.
 * @param {DownloaderEntry[]} entries
 * @param {FolderFile[]} files
 * @param {Record<string, any>} downloads the listed ones by ID
 */
export function planDownloadImport(entries, files, downloads) {
  const findFile = createFileFinder(files)
  /** The video and the audio of the same media are different downloads @param {string} mode @param {string | null} id */
  const keyOf = (mode, id) => `${mode} ${id}`
  /** Downloads that need no entry without a file, as they are listed or get one with a file */
  const listed = new Set()
  /** Those that need no entry with a file either, whatever the folder has */
  const listedWithFile = new Set()
  /** Entries of earlier imports without a file @type {Map<string, number[]>} */
  const replaceable = new Map()
  /** Entries of earlier imports and the names of their files @type {Map<string, { id: number, names: string[] }[]>} */
  const imported = new Map()
  for (const download of Object.values(downloads)) {
    const externalUrl = download.retryPayload?.externalUrl
    const listedFiles = download.files ?? []
    const ids = [mediaId({ videoId: download.videoId, externalUrl }), ...externalUrl ? [] : listedFiles.map((/** @type {any} */ file) => file.videoId)].filter(Boolean)
    const isGone = download.status === 'cancelled' || download.availability === 'missing'
    // Not a saved Twitch VOD, whose chat would be lost
    const isImported = download.imported === true && !download.chatFile
    for (const key of new Set(ids.map(id => keyOf(download.mode, id)))) {
      listed.add(key)
      if (isGone) {
        if (isImported) replaceable.set(key, [...replaceable.get(key) ?? [], download.id])
      } else if (isImported) {
        const names = listedFiles.filter((/** @type {any} */ file) => file.available !== false).map(listedFileName)
        imported.set(key, [...imported.get(key) ?? [], { id: download.id, names }])
      } else if (download.status !== 'failed') {
        listedWithFile.add(key)
      }
    }
  }

  /** @type {Map<string, Set<FolderFile>>} */
  const matched = new Map()
  const matchedEntries = entries.map(entry => ({
    entry,
    key: keyOf(entry.mode, mediaId(entry)),
    matches: entry.paths.flatMap(path => {
      const match = findFile(path)
      return match === undefined ? [] : [{ path, ...match }]
    })
  }))
  const owners = findFileOwners(matchedEntries)
  const planned = matchedEntries.map(({ entry, key, matches }) => {
    const entryFiles = [...new Set(matches.filter(({ path, file }) => owners.get(file)?.has(path)).map(({ file }) => file))]
    matched.set(key, new Set([...matched.get(key) ?? [], ...entryFiles]))
    return { entry, key, entryFiles }
  })
  /** @param {string} key */
  const matchedNames = key => [...matched.get(key) ?? []].map(file => /** @type {string} */ (segments(file.path).at(-1)))
  // Unless the folder has files that earlier imports didn't find
  for (const [key, earlier] of imported) {
    const earlierNames = earlier.flatMap(({ names }) => names)
    const names = matchedNames(key)
    if (names.length <= earlierNames.length && names.every(name => earlierNames.includes(name))) listedWithFile.add(key)
  }

  const usedFiles = new Set()
  const replacedIds = new Set()
  /** @type {ImportedDownload[]} */
  const found = []
  /** @type {typeof planned} */
  const withoutFile = []
  let listedCount = 0
  for (const plannedEntry of planned) {
    const { entry, key } = plannedEntry
    if (listedWithFile.has(key)) {
      listedCount++
      continue
    }
    const entryFiles = plannedEntry.entryFiles.filter(file => !usedFiles.has(file))
    if (entryFiles.length === 0) {
      withoutFile.push(plannedEntry)
      continue
    }
    for (const file of entryFiles) usedFiles.add(file)
    for (const replacedId of replaceable.get(key) ?? []) replacedIds.add(replacedId)
    const foundNames = matchedNames(key)
    for (const { id, names } of imported.get(key) ?? []) {
      if (names.every(name => foundNames.includes(name))) replacedIds.add(id)
    }
    listed.add(key)
    found.push(toDownload(entry, entryFiles))
  }

  /** @type {ImportedDownload[]} */
  const missing = []
  for (const { entry, key } of withoutFile) {
    if (listed.has(key)) {
      listedCount++
      continue
    }
    listed.add(key)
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
