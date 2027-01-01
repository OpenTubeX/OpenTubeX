// @ts-check
import { mkdir, readdir, rename } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// In the folder of the portable app, as renaming only works within one drive
export const UPDATE_DIRECTORY_NAME = 'OpenTubeX-update'
export const NEW_APP_DIRECTORY_NAME = 'app'
export const PREVIOUS_APP_DIRECTORY_NAME = 'previous'
const DATA_DIRECTORY_NAME = 'OpenTubeX-data'
// Only the x64 package has the interposer, whose DLL the Arm64 app cannot load.
const INTERPOSER_FILES = ['version.dll', '.interposer', 'LANCommander.Interposer.LICENSE.txt']
// Antivirus scans and processes that are still exiting keep files open for a while.
const LOCKED_FILE_TIMEOUT_MS = 30_000
const LOCKED_FILE_CODES = new Set(['EACCES', 'EBUSY', 'EPERM'])

/**
 * @param {string} from
 * @param {string} to
 * @param {number} deadline
 */
async function renameUnlocked(from, to, deadline) {
  for (;;) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      if (!LOCKED_FILE_CODES.has(error.code) || Date.now() > deadline) throw error
      await delay(200)
    }
  }
}

/**
 * Replaces the files of a portable app with those of the extracted update. The
 * folder can also hold the user's own files, so this only touches files that
 * come with the app. When one cannot be replaced, the old ones are put back.
 * @param {string} appDirectory
 * @param {number} [lockedFileTimeout]
 */
export async function replacePortableApp(appDirectory, lockedFileTimeout = LOCKED_FILE_TIMEOUT_MS) {
  const updateDirectory = path.join(appDirectory, UPDATE_DIRECTORY_NAME)
  const newDirectory = path.join(updateDirectory, NEW_APP_DIRECTORY_NAME)
  const previousDirectory = path.join(updateDirectory, PREVIOUS_APP_DIRECTORY_NAME)
  const newNames = (await readdir(newDirectory)).filter(name => name !== DATA_DIRECTORY_NAME)
  await mkdir(previousDirectory, { recursive: true })

  /** @type {[from: string, to: string][]} */
  const renamed = []
  const deadline = Date.now() + lockedFileTimeout
  /** @param {string} from @param {string} to */
  const move = async (from, to) => {
    await renameUnlocked(from, to, deadline)
    renamed.push([from, to])
  }
  try {
    for (const name of new Set([...newNames, ...INTERPOSER_FILES])) {
      await move(path.join(appDirectory, name), path.join(previousDirectory, name)).catch((error) => {
        if (error.code !== 'ENOENT') throw error
      })
    }
    for (const name of newNames) {
      await move(path.join(newDirectory, name), path.join(appDirectory, name))
    }
  } catch (error) {
    const errors = [error]
    const restoreDeadline = Date.now() + lockedFileTimeout
    for (const [from, to] of renamed.reverse()) {
      // One file that stays locked must not keep the others from being put back.
      await renameUnlocked(to, from, restoreDeadline).catch(error => errors.push(error))
    }
    throw errors.length === 1 ? error : new AggregateError(errors, 'Could not put back every file of the app')
  }
}
