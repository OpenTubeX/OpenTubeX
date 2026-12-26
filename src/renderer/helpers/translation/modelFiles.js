// @ts-check

// Written after the other files of a download, so its presence marks a complete one.
export const INFO_FILE = 'info.json'
// The description of the stored version while an update replaces it, which
// readers fall back to when the new one couldn't be written.
export const PREVIOUS_INFO_FILE = 'info.previous.json'

/**
 * @typedef {(directory: FileSystemDirectoryHandle, name: string, contents: Uint8Array | string) => Promise<void>} FileWriter
 */

/**
 * @param {FileSystemDirectoryHandle} directory
 * @param {string} name
 * @returns {Promise<ArrayBuffer>}
 */
export async function readFile(directory, name) {
  const handle = await directory.getFileHandle(name)
  return await (await handle.getFile()).arrayBuffer()
}

/**
 * @param {FileSystemDirectoryHandle} directory
 * @returns {Promise<any | null>} the description of the stored version, null for incomplete and missing downloads
 */
export async function readInfo(directory) {
  for (const name of [INFO_FILE, PREVIOUS_INFO_FILE]) {
    const bytes = await readValidInfo(directory, name)
    if (bytes !== null) return JSON.parse(new TextDecoder().decode(bytes))
  }
  return null
}

/**
 * @param {FileSystemDirectoryHandle} directory
 * @param {string} name
 * @returns {Promise<Uint8Array | null>} the bytes of a readable description, null for missing and partly written ones
 */
async function readValidInfo(directory, name) {
  try {
    const bytes = new Uint8Array(await readFile(directory, name))
    JSON.parse(new TextDecoder().decode(bytes))
    return bytes
  } catch {
    return null
  }
}

/**
 * Writes downloaded files next to the stored version, and then their
 * description, which switches to them and marks them as complete. The stored
 * version keeps working until then, so a failed update doesn't remove it.
 * @param {FileSystemDirectoryHandle} directory
 * @param {Record<string, { name: string, size: number, decompressedSize: number }>} files
 * @param {Record<string, Uint8Array>} contents
 * @param {{ version: string }} info
 * @param {FileWriter} writeFile
 */
export async function writeFiles(directory, files, contents, info, writeFile) {
  const total = Object.values(files).reduce((sum, file) => sum + file.size, 0)
  /** @type {Record<string, { name: string, size: number, file: string }>} */
  const stored = {}
  const removeNewFiles = async () => {
    for (const { file } of Object.values(stored)) await directory.removeEntry(file).catch(() => {})
  }
  try {
    for (const [type, file] of Object.entries(files)) {
      const fileName = `${type}-${info.version}`
      stored[type] = { name: file.name, size: file.decompressedSize, file: fileName }
      await writeFile(directory, fileName, contents[type])
    }
  } catch (error) {
    await removeNewFiles()
    throw error
  }

  // A copy of the stored description stays until the new one is complete. After
  // an update that failed, the copy is the readable one, which stays as it is.
  const currentInfo = await readValidInfo(directory, INFO_FILE)
  const previousInfo = currentInfo ?? await readValidInfo(directory, PREVIOUS_INFO_FILE)
  try {
    if (currentInfo !== null) await writeFile(directory, PREVIOUS_INFO_FILE, currentInfo)
  } catch (error) {
    // The stored description is unchanged.
    await removeNewFiles()
    throw error
  }
  try {
    await writeFile(directory, INFO_FILE, JSON.stringify({ ...info, files: stored, downloadSize: total }))
  } catch (error) {
    if (previousInfo !== null) await writeFile(directory, INFO_FILE, previousInfo).catch(() => {})
    await removeNewFiles()
    throw error
  }

  // The files of the replaced version, and the copy of its description
  const current = new Set([INFO_FILE, ...Object.values(stored).map(({ file }) => file)])
  /** @type {string[]} */
  const replaced = []
  // @ts-ignore TypeScript's DOM types lack the async iterator of directories
  for await (const name of directory.keys()) {
    if (!current.has(name)) replaced.push(name)
  }
  for (const name of replaced) await directory.removeEntry(name).catch(() => {})
}
