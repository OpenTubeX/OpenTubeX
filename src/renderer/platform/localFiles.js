// @ts-check
import { Capacitor } from '@capacitor/core'
import { shallowRef } from 'vue'

import { compareFileNames, isHiddenFileName, isLocalMediaFileName, isLocalSubtitleFileName, LOCAL_MEDIA_EXTENSIONS, LOCAL_SUBTITLE_EXTENSIONS } from '../../localFiles.js'
import { registerPluginOnce } from '../helpers/capacitorPlugins.js'

/**
 * @typedef {object} LocalFile
 * @property {string} id
 * @property {string} name
 * @property {number} size
 * @property {string} [folder] where in the opened folder it is
 * @property {string | null} [type] the MIME type, for files whose name doesn't tell it
 * @property {boolean} [blocked] whether the Flatpak sandbox hides it, so that it can't open
 *
 * @typedef {object} FileAccess
 * @property {string} url
 * @property {Blob} [blob] the file itself, where the page has it
 * @property {{ id: string, name: string }[]} [subtitles] the subtitle files that belong to it
 * @property {() => void} release ends the access to it
 *
 * @typedef {LocalFile & FileAccess} OpenLocalFile
 *
 * @typedef {object} LocalFilesPlatform
 * @property {boolean} opensFolders
 * @property {boolean} remembers whether files open again after a restart
 * @property {boolean} identifies whether a file that is opened again always has the same ID
 * @property {(options?: { folder?: boolean, multiple?: boolean }) => Promise<LocalFile[] | null>} choose null when the user canceled
 * @property {(dropped: DataTransfer) => Promise<LocalFile[]>} [drop] the files, and those in the folders, that the user dropped
 * @property {(open: (files: LocalFile[]) => void) => void} [onOpened] calls `open` with files that another app opens in this one
 * @property {(id: string) => Promise<OpenLocalFile | null>} open null when the file is gone
 * @property {(ids: string[], kept: string[]) => Promise<void>} remember saves which files these are, for after a restart, without giving up those in `kept` for them
 * @property {(ids: string[]) => Promise<void>} keepOnly forgets all other saved files
 * @property {() => Promise<string[]>} [readNeeded] the files in the queues of all profiles and the tabs of all windows, where this page doesn't know them
 */

const EXTENSIONS = [...LOCAL_MEDIA_EXTENSIONS, ...LOCAL_SUBTITLE_EXTENSIONS]

/** @param {string} name */
const isOpenable = name => isLocalMediaFileName(name) || isLocalSubtitleFileName(name)

/** @returns {LocalFilesPlatform} */
function createDesktopFiles() {
  const { localFiles } = /** @type {any} */ (window).ftElectron
  return {
    opensFolders: true,
    remembers: true,
    identifies: true,
    choose: localFiles.choose,
    drop: ({ files }) => localFiles.add([...files]),
    async open(id) {
      const file = await localFiles.get(id)
      return file && { ...file, url: `downloadmedia://local/${id}`, release: () => {} }
    },
    remember: localFiles.remember,
    keepOnly: localFiles.keepOnly,
    readNeeded: localFiles.readNeeded,
  }
}

/** Like the desktop app, a folder such as a whole disk opens some of its files only */
const MAX_FOLDER_FILES = 1000
const MAX_VISITED_ENTRIES = 200_000

/** @param {(resolve: (value: any) => void, reject: (reason: unknown) => void) => void} read @param {any} unreadable */
const readEntry = (read, unreadable) => new Promise(read).catch(() => unreadable)

/**
 * The media and subtitle files that the user dropped, and those in the folders.
 * @param {(FileSystemEntry | null)[]} dropped
 */
async function readDroppedEntries(dropped) {
  /** @type {{ file: File, folder: string }[]} */
  const files = []
  const entries = dropped.filter(entry => entry !== null)
  let visited = 0
  for (const entry of entries) {
    if (entry.isDirectory) {
      const reader = /** @type {FileSystemDirectoryEntry} */ (entry).createReader()
      // It returns some of the entries at a time, and none at the end
      while (visited < MAX_VISITED_ENTRIES) {
        /** @type {FileSystemEntry[]} */
        const children = await readEntry((resolve, reject) => reader.readEntries(resolve, reject), [])
        if (children.length === 0) break
        visited += children.length
        entries.push(...children.filter(child => !isHiddenFileName(child.name)))
      }
    } else if (isOpenable(entry.name)) {
      /** @type {File | null} */
      const file = await readEntry((resolve, reject) => /** @type {FileSystemFileEntry} */ (entry).file(resolve, reject), null)
      if (file && files.push({ file, folder: entry.fullPath.slice(0, -entry.name.length) }) === MAX_FOLDER_FILES) break
    }
  }
  return files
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
  const add = files => files.filter(({ file }) => isOpenable(file.name)).map(({ file, folder }) => {
    const id = crypto.randomUUID()
    held.set(id, file)
    return { id, name: file.name, size: file.size, folder }
  })

  return {
    get opensFolders() { return 'webkitdirectory' in HTMLInputElement.prototype },
    remembers: false,
    identifies: false,
    choose: ({ folder = false, multiple = true } = {}) => new Promise(resolve => {
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = multiple
      input.webkitdirectory = folder
      input.accept = EXTENSIONS.map(extension => `.${extension}`).join(',')
      input.onchange = () => resolve(add(Array.from(input.files ?? [])
        // The path starts with the picked folder, and is empty for picked files
        .filter(file => !file.webkitRelativePath.split('/').slice(1).some(isHiddenFileName))
        .map(file => ({ file, folder: file.webkitRelativePath.slice(0, -file.name.length) }))))
      input.oncancel = () => resolve(null)
      input.click()
    }),
    // The browser empties the dropped items once the event ends, so this reads them first
    drop: async ({ items }) => add(await readDroppedEntries(Array.from(items, item => item.webkitGetAsEntry()))),
    async open(id) {
      const file = held.get(id)
      if (!file) return null
      const url = URL.createObjectURL(file)
      return { id, name: file.name, size: file.size, url, blob: file, release: () => URL.revokeObjectURL(url) }
    },
    remember: async () => {},
    keepOnly: async () => {},
  }
}

/**
 * Files that the pickers of Android and iOS give access to.
 * @returns {LocalFilesPlatform | null}
 */
function createMobileFiles() {
  if (!Capacitor.isPluginAvailable('LocalFiles')) return null
  const plugin = registerPluginOnce('LocalFiles')
  return {
    opensFolders: true,
    remembers: true,
    identifies: false,
    choose: async options => (await plugin.choose({ ...options, extensions: EXTENSIONS })).files ?? null,
    onOpened: open => plugin.addListener('opened', (/** @type {{ files: LocalFile[] }} */ { files }) => open(files)),
    async open(id) {
      const { file } = await plugin.open({ id })
      if (!file) return null
      const { uri, token, ...details } = file
      // Only iOS ends the access to a file, which it gives a token for
      return { ...details, url: Capacitor.convertFileSrc(uri), release: () => { if (token) plugin.release({ token }).catch(() => {}) } }
    },
    remember: (ids, kept) => plugin.remember({ ids, kept }),
    keepOnly: ids => plugin.keepOnly({ ids }),
  }
}

/** @type {LocalFilesPlatform | null} null where the app can't open files */
export const localFiles = process.env.IS_ELECTRON
  ? createDesktopFiles()
  : process.env.IS_CAPACITOR ? createMobileFiles() : createBrowserFiles()

/** Whether the user can choose files. TVs can lack an app for it, though other apps can still open files in this one. */
export const canChooseLocalFiles = shallowRef(localFiles !== null && !process.env.IS_CAPACITOR)
if (process.env.IS_CAPACITOR && localFiles !== null) {
  registerPluginOnce('LocalFiles').canChoose().then((/** @type {{ value: boolean }} */ { value }) => { canChooseLocalFiles.value = value }, () => {})
}

/**
 * In the order a file manager lists them, folder by folder.
 * @param {LocalFile[]} files
 */
export function sortLocalFiles(files) {
  return files.toSorted((a, b) => compareFileNames(a.folder ?? '', b.folder ?? '') || compareFileNames(a.name, b.name))
}
