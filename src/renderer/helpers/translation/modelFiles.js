// @ts-check

// Written after the other files of a download, so its presence marks a complete one.
export const INFO_FILE = 'info.json'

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
  try {
    return JSON.parse(new TextDecoder().decode(await readFile(directory, INFO_FILE)))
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
  const previousInfo = await readFile(directory, INFO_FILE).catch(() => null)
  try {
    for (const [type, file] of Object.entries(files)) {
      const fileName = `${type}-${info.version}`
      stored[type] = { name: file.name, size: file.decompressedSize, file: fileName }
      await writeFile(directory, fileName, contents[type])
    }
    await writeFile(directory, INFO_FILE, JSON.stringify({ ...info, files: stored, downloadSize: total }))
  } catch (error) {
    for (const { file } of Object.values(stored)) await directory.removeEntry(file).catch(() => {})
    if (previousInfo !== null && await readInfo(directory) === null) {
      await writeFile(directory, INFO_FILE, new Uint8Array(previousInfo)).catch(() => {})
    }
    throw error
  }

  // The files of the replaced version
  const current = new Set([INFO_FILE, ...Object.values(stored).map(({ file }) => file)])
  /** @type {string[]} */
  const replaced = []
  // @ts-ignore TypeScript's DOM types lack the async iterator of directories
  for await (const name of directory.keys()) {
    if (!current.has(name)) replaced.push(name)
  }
  for (const name of replaced) await directory.removeEntry(name).catch(() => {})
}
