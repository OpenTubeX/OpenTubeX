// @ts-check
import { open, unlink } from 'node:fs/promises'
import path from 'node:path'

const MAX_DUPLICATE_SUFFIX = 1000

/**
 * Writes a file without replacing an existing one, adding " (1)", " (2)" and
 * so on to its name instead.
 * @param {string} directory
 * @param {string} fileName
 * @param {ArrayBuffer} data
 * @returns {Promise<string>}
 */
export async function writeNewFile(directory, fileName, data) {
  const { name, ext } = path.parse(fileName)
  for (let suffix = 0; suffix <= MAX_DUPLICATE_SUFFIX; suffix++) {
    const filePath = path.join(directory, suffix === 0 ? fileName : `${name} (${suffix})${ext}`)
    let handle
    try {
      handle = await open(filePath, 'wx')
    } catch (error) {
      if (error.code === 'EEXIST') continue
      throw error
    }
    try {
      await handle.writeFile(new DataView(data))
      await handle.close()
      return filePath
    } catch (error) {
      // Don't leave a partial file that a retry would save beside.
      await handle.close().catch(() => {})
      await unlink(filePath).catch(() => {})
      throw error
    }
  }
  throw new Error('Too many files of the same name')
}
