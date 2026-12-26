// @ts-check
import { closeSync, existsSync, ftruncateSync, openSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { realpath, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'

import { desktopDatastorePaths } from '../datastores/sqliteNode.js'
import { writeFileAtomic } from './writeFileAtomic.js'

// Requests the reset at the next start
const MARKER = 'factory-reset-pending.json'

// Chromium keeps other instances out of the profile folder with these while the app runs.
const INSTANCE_LOCK_ENTRIES = ['SingletonCookie', 'SingletonLock', 'SingletonSocket', 'lockfile']

// Downloads, screenshots, thumbnails and backups, which the user can save in the
// profile folder, or could before choosing another folder
const SAVED_FILE = /\.(?:aac|ass|avif|flac|gif|jpe?g|jxl|lrc|m4a|m4v|mka|mkv|mov|mp3|mp4|ogg|opus|png|srt|vtt|wav|weba|webm|webp|zip)$/i
// The app's own entries with such files, see tabs/TabPreviewStorage.js, ytDlpBinaries.js, appIcon.js and tray.js
const APP_ENTRY = /^(?:tab-previews|yt-dlp|(?:app-icon(?:-[\da-f]{16})?|tray-icon|tray-iconTemplate)\.png)$/

// The datastores that can live beside the target of a link to their legacy file,
// see src/datastores/index.js. Newer ones have no such file.
const LINKABLE_DATASTORES = /^(?:feed-cache|history|live-reminders|playlists|profiles|recommendations|search-history|settings|subscription-cache|tab-session|video-metadata-cache|watch-stats)\.db$/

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
 * Makes the next start delete the app's data in the profile folder, which the
 * running app still has open.
 * @param {string} userDataPath
 * @param {unknown[]} savedPaths files and folders of the user, such as
 *   downloads, which stay when they are in the profile folder
 * @param {string[]} [undeletedPaths] what this run could not delete, for the report after the reset
 */
export async function scheduleFactoryReset(userDataPath, savedPaths, undeletedPaths = []) {
  const keptEntries = await entriesHolding(userDataPath, savedPaths)
  await writeFileAtomic(join(userDataPath, MARKER), JSON.stringify({ keptEntries, undeletedPaths }))
}

/** @param {string} userDataPath */
export async function cancelFactoryReset(userDataPath) {
  const marker = join(userDataPath, MARKER)
  // The next start ignores an empty request, see finishFactoryReset.
  await rm(marker, { force: true }).catch(() => writeFile(marker, ''))
}

/**
 * @param {string} userDataPath
 * @param {import('node:fs').Dirent} entry
 */
function holdsSavedFile(userDataPath, entry) {
  if (APP_ENTRY.test(entry.name)) return false
  if (!entry.isDirectory()) return entry.isFile() && SAVED_FILE.test(entry.name)
  return readdirSync(join(userDataPath, entry.name), { recursive: true, withFileTypes: true })
    .some(file => file.isFile() && SAVED_FILE.test(file.name))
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

  /** @type {number | undefined} */
  let request
  try {
    // Opened for writing before anything is deleted, so that marking the reset
    // as finished can't fail afterwards.
    request = openSync(marker, 'r+')
    const contents = readFileSync(request, 'utf8')
    // Empty when the reset finished or was canceled, but the marker could not be deleted
    if (contents !== '') {
      const { keptEntries, undeletedPaths: earlierPaths } = JSON.parse(contents)
      undeletedPaths.push(...earlierPaths)
      const kept = new Set([...keptEntries, ...INSTANCE_LOCK_ENTRIES, MARKER])
      for (const entry of readdirSync(userDataPath, { withFileTypes: true })) {
        if (kept.has(entry.name)) continue
        if (entry.isSymbolicLink() && LINKABLE_DATASTORES.test(entry.name)) {
          // The library lives beside the target of a link to another drive. The
          // link stays, as the new library belongs there too. Of any other link,
          // only the link itself goes.
          const { legacy, filename } = desktopDatastorePaths(userDataPath, entry.name.slice(0, -'.db'.length))
          for (const path of [filename, `${filename}-wal`, `${filename}-shm`, legacy, `${legacy}~`, `${legacy}.retired`]) remove(path)
          continue
        }
        try {
          if (holdsSavedFile(userDataPath, entry)) continue
        } catch (error) {
          // It may hold the user's files.
          console.error(`Could not read ${entry.name} for the factory reset`, error)
          undeletedPaths.push(join(userDataPath, entry.name))
          continue
        }
        remove(join(userDataPath, entry.name))
      }
      // Last, so that a start interrupted meanwhile finishes the reset.
      ftruncateSync(request, 0)
    }
  } catch (error) {
    // Without the list, the reset could delete the user's files.
    console.error('Could not read the factory reset request', error)
    undeletedPaths.push(userDataPath)
  } finally {
    if (request !== undefined) closeSync(request)
  }
  remove(marker)
  return undeletedPaths
}
