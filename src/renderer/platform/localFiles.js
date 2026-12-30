// @ts-check
import { compareFileNames, isLocalMediaFileName, LOCAL_MEDIA_EXTENSIONS } from '../../localFiles.js'

/**
 * @typedef {object} LocalFile
 * @property {string} id
 * @property {string} name
 * @property {number} size
 * @property {string} [folder] where in the opened folder it is
 *
 * @typedef {LocalFile & { url: string, release: () => void }} OpenLocalFile `release` ends the access to it
 *
 * @typedef {object} LocalFilesPlatform
 * @property {boolean} opensFolders
 * @property {boolean} remembers whether files open again after a restart
 * @property {(options?: { folder?: boolean, multiple?: boolean }) => Promise<LocalFile[] | null>} choose null when the user canceled
 * @property {(dropped: DataTransfer) => Promise<LocalFile[]>} drop the files, and those in the folders, that the user dropped
 * @property {(id: string) => Promise<OpenLocalFile | null>} open null when the file is gone
 * @property {(ids: string[]) => Promise<void>} remember saves which files these are, for after a restart
 * @property {(ids: string[]) => Promise<void>} keepOnly forgets all other saved files
 */

/** @returns {LocalFilesPlatform} */
function createDesktopFiles() {
  const { localFiles } = /** @type {any} */ (window).ftElectron
  return {
    opensFolders: true,
    remembers: true,
    choose: localFiles.choose,
    drop: ({ files }) => localFiles.add([...files]),
    async open(id) {
      const file = await localFiles.get(id)
      return file && { ...file, url: `downloadmedia://local/${id}`, release: () => {} }
    },
    remember: localFiles.remember,
    keepOnly: localFiles.keepOnly,
  }
}

/**
 * @param {FileSystemEntry | null} entry
 * @returns {Promise<{ file: File, folder: string }[]>}
 */
async function readDroppedEntry(entry) {
  if (entry?.isFile) {
    const file = await new Promise((resolve, reject) => /** @type {FileSystemFileEntry} */ (entry).file(resolve, reject))
    return [{ file, folder: entry.fullPath.slice(0, -entry.name.length) }]
  }
  if (!entry?.isDirectory) return []
  const reader = /** @type {FileSystemDirectoryEntry} */ (entry).createReader()
  const files = []
  // It returns some of the entries at a time, and none at the end
  for (;;) {
    /** @type {FileSystemEntry[]} */
    const entries = await new Promise((resolve, reject) => reader.readEntries(resolve, reject))
    if (entries.length === 0) return files
    for (const child of entries) files.push(...await readDroppedEntry(child))
  }
}

/**
 * A page only gets to read the files that the user picked, until it reloads.
 * They play from the browser and never reach a server.
 * @returns {LocalFilesPlatform}
 */
function createBrowserFiles() {
  /** @type {Map<string, File>} */
  const held = new Map()

  /** @param {{ file: File, folder: string }[]} files */
  const add = files => files.filter(({ file }) => isLocalMediaFileName(file.name)).map(({ file, folder }) => {
    const id = crypto.randomUUID()
    held.set(id, file)
    return { id, name: file.name, size: file.size, folder }
  })

  return {
    get opensFolders() { return 'webkitdirectory' in HTMLInputElement.prototype },
    remembers: false,
    choose: ({ folder = false, multiple = true } = {}) => new Promise(resolve => {
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = multiple
      input.webkitdirectory = folder
      input.accept = LOCAL_MEDIA_EXTENSIONS.map(extension => `.${extension}`).join(',')
      input.onchange = () => resolve(add(Array.from(input.files ?? [], file => ({
        file, folder: file.webkitRelativePath.slice(0, -file.name.length)
      }))))
      input.oncancel = () => resolve(null)
      input.click()
    }),
    // The browser empties the dropped items once the event ends, so this reads them first
    drop: async ({ items }) => add((await Promise.all(Array.from(items, item => readDroppedEntry(item.webkitGetAsEntry())))).flat()),
    async open(id) {
      const file = held.get(id)
      if (!file) return null
      const url = URL.createObjectURL(file)
      return { id, name: file.name, size: file.size, url, release: () => URL.revokeObjectURL(url) }
    },
    remember: async () => {},
    keepOnly: async () => {},
  }
}

/** @type {LocalFilesPlatform | null} null where the app can't open files */
export const localFiles = process.env.IS_ELECTRON ? createDesktopFiles() : process.env.IS_CAPACITOR ? null : createBrowserFiles()

/**
 * In the order a file manager lists them, folder by folder.
 * @param {LocalFile[]} files
 */
export function sortLocalFiles(files) {
  return files.toSorted((a, b) => compareFileNames(a.folder ?? '', b.folder ?? '') || compareFileNames(a.name, b.name))
}
