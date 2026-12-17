// @ts-check
import { open, unlink } from 'node:fs/promises'
import path from 'node:path'

const MAX_DUPLICATE_SUFFIX = 1000
// Most file systems limit names to 255 bytes, or UTF-16 units on Windows,
// which a suffix could push a long name past.
const MAX_FILE_NAME_BYTES = 255

/**
 * @param {string} name
 * @param {string} suffix
 * @param {string} ext
 */
function nameWithSuffix(name, suffix, ext) {
  const characters = Array.from(name)
  while (characters.length > 0 && Buffer.byteLength(`${characters.join('')}${suffix}${ext}`) > MAX_FILE_NAME_BYTES) {
    characters.pop()
  }
  return `${characters.join('')}${suffix}${ext}`
}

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
    const filePath = path.join(directory, suffix === 0 ? fileName : nameWithSuffix(name, ` (${suffix})`, ext))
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
