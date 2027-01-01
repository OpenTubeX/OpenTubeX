// @ts-check
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { isLocalMediaFileName } from '../localFiles.js'

/** Windows starts a process for each selected file, and macOS sends an event for each */
const COLLECT_MS = 400

/**
 * The media files among the command line arguments, which desktops also pass as `file:` addresses.
 * @param {string[]} argv starting with the executable
 * @param {string} workingDirectory what relative paths start at
 * @returns {string[]}
 */
export function getFileArgs(argv, workingDirectory) {
  return argv.slice(1).flatMap(arg => {
    if (arg.startsWith('-')) return []
    try {
      if (/^file:/i.test(arg)) arg = fileURLToPath(arg)
      // Links can end like a media file too. Drive letters have one letter, and names of files can have a colon
      else if (/^(?:[a-z][a-z\d+.-]+:\/\/|(?:opentubex|freetube|https?):)/i.test(arg)) return []
    } catch {
      return []
    }
    return isLocalMediaFileName(arg) ? [resolve(workingDirectory, arg)] : []
  })
}

/**
 * Collects the files that the system opens at once, though it passes them one by one.
 * @param {(paths: string[]) => void} open
 */
export function createFileCollector(open) {
  /** @type {string[]} */
  let collected = []
  /** @type {NodeJS.Timeout | undefined} */
  let timer
  /** @param {string[]} paths */
  return paths => {
    collected.push(...paths)
    clearTimeout(timer)
    timer = setTimeout(() => {
      const opened = collected
      collected = []
      open(opened)
    }, COLLECT_MS)
  }
}
