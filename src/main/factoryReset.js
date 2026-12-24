// @ts-check
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'

import { desktopDatastorePaths } from '../datastores/sqliteNode.js'
import { writeFileAtomic } from './writeFileAtomic.js'

// Requests the reset at the next start, and lists the entries it keeps
const MARKER = 'factory-reset-pending.json'

// Chromium keeps other instances out of the profile folder with these while the app runs.
const INSTANCE_LOCK_ENTRIES = ['SingletonCookie', 'SingletonLock', 'SingletonSocket', 'lockfile']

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

/** @param {string} path */
function remove(path) {
  try {
    // Windows refuses to delete files that a process of the previous run or a virus scanner still has open.
    rmSync(path, { force: true, recursive: true, maxRetries: 10, retryDelay: 100 })
  } catch (error) {
    console.error(`Could not delete ${path} for the factory reset`, error)
  }
}

/**
 * Deletes the app's data if the previous run asked for it. Runs before
 * anything opens the data, and only in the instance that owns the profile.
 * @param {string} userDataPath
 */
export function finishFactoryReset(userDataPath) {
  const marker = join(userDataPath, MARKER)
  if (!existsSync(marker)) return

  let keptEntries
  try {
    keptEntries = JSON.parse(readFileSync(marker, 'utf8'))
    if (!Array.isArray(keptEntries)) throw new TypeError('Expected a list of entries')
  } catch (error) {
    // Without the list, the reset could delete the user's files.
    console.error('Could not read the factory reset request', error)
    remove(marker)
    return
  }

  const kept = new Set([...keptEntries, ...INSTANCE_LOCK_ENTRIES, MARKER])
  for (const entry of readdirSync(userDataPath)) {
    if (kept.has(entry)) continue
    if (entry.endsWith('.db')) {
      // A library that a link moved to another drive lives beside the link's target.
      const { legacy, filename } = desktopDatastorePaths(userDataPath, entry.slice(0, -'.db'.length))
      if (dirname(filename) !== userDataPath) {
        for (const path of [filename, `${filename}-wal`, `${filename}-shm`, legacy]) remove(path)
      }
    }
    remove(join(userDataPath, entry))
  }
  // Last, so that a start interrupted meanwhile finishes the reset.
  remove(marker)
}
