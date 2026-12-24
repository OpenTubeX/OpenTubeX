// @ts-check
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'

import { desktopDatastorePaths } from '../datastores/sqliteNode.js'
import { writeFileAtomic } from './writeFileAtomic.js'

// Requests the reset at the next start, and lists the entries it keeps
const MARKER = 'factory-reset-pending.json'

// Chromium keeps other instances out of the profile folder with these while the app runs.
const INSTANCE_LOCK_ENTRIES = ['SingletonCookie', 'SingletonLock', 'SingletonSocket', 'lockfile']

// Screenshots, thumbnails and backups that the user saved in the profile folder
// itself. The app's own files there have other types, apart from the icons of
// appIcon.js and tray.js.
const SAVED_FILE = /\.(?:avif|gif|jpe?g|jxl|png|webp|zip)$/i
const APP_ICON_FILE = /^(?:app-icon(?:-[\da-f]{16})?|tray-icon|tray-iconTemplate)\.png$/

/**
 * The profile folder's entries that hold the given files or folders.
 * @param {string} userDataPath
 * @param {unknown[]} savedPaths
 * @returns {Promise<string[]>}
 */
async function entriesHolding(userDataPath, savedPaths) {
  const profilePath = await realpath(userDataPath)
  const entries = await Promise.all(savedPaths.map(async savedPath => {
    if (typeof savedPath !== 'string' || !isAbsolute(savedPath)) return null
    // Without a file there, nothing has to stay.
    const path = await realpath(savedPath).catch(() => null)
    const entry = path === null ? '' : relative(profilePath, path)
    // The other results are the profile folder itself and paths outside it, also on another drive.
    return entry === '' || isAbsolute(entry) || entry.split(sep)[0] === '..' ? null : entry.split(sep)[0]
  }))
  return [...new Set(entries.filter(entry => entry !== null))]
}

/**
 * Makes the next start delete everything in the profile folder, which the
 * running app still has open.
 * @param {string} userDataPath
 * @param {unknown[]} savedPaths files and folders of the user, such as
 *   downloads, which stay when they are in the profile folder
 */
export async function scheduleFactoryReset(userDataPath, savedPaths) {
  const keptEntries = await entriesHolding(userDataPath, savedPaths)
  await writeFileAtomic(join(userDataPath, MARKER), JSON.stringify(keptEntries))
}

/**
 * Deletes the app's data if the previous run asked for it. Runs before
 * anything opens the data, and only in the instance that owns the profile.
 * @param {string} userDataPath
 * @returns {string[]} what could not be deleted. A later start does not try
 *   again, as it would also delete what the user saved since.
 */
export function finishFactoryReset(userDataPath) {
  const marker = join(userDataPath, MARKER)
  if (!existsSync(marker)) return []

  /** @type {string[]} */
  const undeletedPaths = []
  /** @param {string} path */
  function remove(path) {
    try {
      // Windows refuses to delete files that a process of the previous run or a virus scanner still has open.
      rmSync(path, { force: true, recursive: true, maxRetries: 10, retryDelay: 100 })
    } catch (error) {
      console.error(`Could not delete ${path} for the factory reset`, error)
      undeletedPaths.push(path)
    }
  }

  let keptEntries
  try {
    const request = readFileSync(marker, 'utf8')
    if (request === '') {
      // Finished by an earlier start that could not delete the marker
      remove(marker)
      return []
    }
    keptEntries = JSON.parse(request)
    if (!Array.isArray(keptEntries)) throw new TypeError('Expected a list of entries')
  } catch (error) {
    // Without the list, the reset could delete the user's files.
    console.error('Could not read the factory reset request', error)
    remove(marker)
    return [userDataPath]
  }

  const kept = new Set([...keptEntries, ...INSTANCE_LOCK_ENTRIES, MARKER])
  for (const entry of readdirSync(userDataPath, { withFileTypes: true })) {
    if (kept.has(entry.name) || (entry.isFile() && SAVED_FILE.test(entry.name) && !APP_ICON_FILE.test(entry.name))) continue
    if (entry.isSymbolicLink() && entry.name.endsWith('.db')) {
      // The library lives beside the target of a link to another drive. The
      // link stays, as the new library belongs there too.
      const { legacy, filename } = desktopDatastorePaths(userDataPath, entry.name.slice(0, -'.db'.length))
      for (const path of [filename, `${filename}-wal`, `${filename}-shm`, legacy, `${legacy}~`, `${legacy}.retired`]) remove(path)
      continue
    }
    remove(join(userDataPath, entry.name))
  }
  // Last, so that a start interrupted meanwhile finishes the reset. Emptied
  // first: if the marker can't be deleted, a later start would otherwise delete
  // what the user saved since.
  try {
    writeFileSync(marker, '')
  } catch (error) {
    console.error('Could not finish the factory reset request', error)
  }
  remove(marker)
  return undeletedPaths
}
