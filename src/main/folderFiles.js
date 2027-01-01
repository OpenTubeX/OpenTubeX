// @ts-check
import { opendir } from 'node:fs/promises'
import { join } from 'node:path'

/** Ends the search of a folder such as a whole disk */
const MAX_VISITED_ENTRIES = 200_000

/**
 * The files in a folder and the folders in it. Links are left out, so the
 * search stays in the folder, and so are folders that can't be read.
 * @param {string} root rejects when it can't be read
 * @param {(name: string) => boolean} [isSkipped] leaves out files, and folders with all that is in them
 */
export async function * walkFolder(root, isSkipped = () => false) {
  const folders = [root]
  let visited = 0
  for (const folder of folders) {
    try {
      for await (const entry of await opendir(folder)) {
        if (++visited > MAX_VISITED_ENTRIES) return
        if (isSkipped(entry.name)) continue
        const path = join(folder, entry.name)
        if (entry.isDirectory()) folders.push(path)
        else if (entry.isFile()) yield { name: entry.name, path }
      }
    } catch (error) {
      if (folder === root) throw error
      console.warn('Could not search a folder', error.code)
    }
  }
}
