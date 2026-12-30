import { saveAndroidFile } from '../helpers/androidStorage'

/**
 * @typedef {'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos'} StartInDirectory
 *
 * @typedef {object} PickFilesOptions
 * @property {string} description the file type's name, shown by some pickers
 * @property {{[key: string]: string | string[]}} acceptedTypes extensions by MIME type
 * @property {string} [rememberDirectoryId] reopens the picker where it was last left
 * @property {StartInDirectory} [startIn]
 * @property {boolean} [multiple]
 *
 * @typedef {object} SaveFileOptions
 * @property {string} fileName
 * @property {string | Blob | (() => Promise<Blob>)} content a function prepares expensive
 *   content only after the picker has consumed the click
 * @property {string} description the file type's name, shown by some pickers
 * @property {string} mimeType
 * @property {string} extension with its leading dot
 * @property {string} [rememberDirectoryId]
 * @property {StartInDirectory} [startIn]
 * @property {string} [directory] a native folder chosen in the settings, which saves without asking
 *
 * @typedef {object} FilesPlatform
 * @property {(options: PickFilesOptions) => Promise<File[]>} pickFiles no files when the picker was canceled
 * @property {(options: Omit<PickFilesOptions, 'multiple'>) => Promise<File | null>} pickFile
 * @property {(options: SaveFileOptions) => Promise<boolean>} saveFile whether the file was saved
 */

/** Extensions that mobile pickers cannot match, so they let the user select any file */
export const UNTYPED_PICKER_EXTENSIONS = new Set(['.db', '.json', '.opml', '.srt', '.vtt', '.ass', '.ssa'])

/**
 * Electron and desktop Chromium browsers support the File System Access API.
 * https://developer.mozilla.org/en-US/docs/Web/API/Window/showOpenFilePicker#browser_compatibility
 * @param {PickFilesOptions} options
 * @returns {Promise<File[]>}
 */
async function pickWithFileSystemAccess({ description, acceptedTypes, rememberDirectoryId, startIn, multiple = true }) {
  try {
    /** @type {FileSystemFileHandle[]} */
    const handles = await window.showOpenFilePicker({
      excludeAcceptAllOption: true,
      multiple,
      id: rememberDirectoryId,
      startIn,
      types: [{
        description,
        accept: Object.fromEntries(Object.entries(acceptedTypes).map(([type, extensions]) => [
          type,
          Array.isArray(extensions) ? extensions : [extensions]
        ]))
      }],
    })

    return await Promise.all(handles.map(handle => handle.getFile()))
  } catch (error) {
    // user pressed cancel in the file picker
    if (error.name === 'AbortError') {
      return []
    }

    throw error
  }
}

/**
 * @param {PickFilesOptions} options
 * @returns {Promise<File[]>}
 */
function pickWithFileInput({ acceptedTypes, multiple = true }) {
  return new Promise((resolve) => {
    const extensions = Object.values(acceptedTypes).flat()

    const fileInput = document.createElement('input')
    fileInput.type = 'file'
    fileInput.multiple = multiple
    // WebKit's native picker cannot identify our line-delimited JSON .db files, and Android has
    // no MIME types for .db and .opml files, such as AntennaPod's OPML exports, or, on Android 8,
    // for JSON and subtitle files, so its picker greys them out. Let them select any file; importers still
    // validate the filename and contents.
    fileInput.accept = process.env.IS_CAPACITOR && extensions.some(extension => UNTYPED_PICKER_EXTENSIONS.has(extension))
      ? ''
      : extensions.join(',')
    fileInput.onchange = () => {
      resolve(Array.from(fileInput.files))
      fileInput.onchange = null
    }

    const listenForEnd = () => {
      // 1 second timeout on the response from the file picker to prevent awaiting forever
      setTimeout(() => {
        if (fileInput.files.length === 0 && typeof fileInput.onchange === 'function') {
          // if there are no files and the onchange has not been triggered, the file-picker was canceled
          resolve([])
          fileInput.onchange = null
        }
      }, 1000)
    }
    window.addEventListener('focus', listenForEnd, { once: true })
    fileInput.click()
  })
}

/**
 * @param {SaveFileOptions} options
 * @returns {Promise<boolean>}
 */
async function saveWithFileSystemAccess({ fileName, content, description, mimeType, extension, rememberDirectoryId, startIn }) {
  let writableFileStream

  try {
    /** @type {FileSystemFileHandle} */
    const handle = await window.showSaveFilePicker({
      suggestedName: fileName,
      excludeAcceptAllOption: true,
      multiple: false,
      id: rememberDirectoryId,
      startIn,
      types: [{
        description,
        accept: {
          [mimeType]: [extension]
        }
      }],
    })

    // Prepare expensive exports only after the picker has consumed the click gesture.
    if (typeof content === 'function') content = await content()
    writableFileStream = await handle.createWritable()
    await writableFileStream.write(content)
  } catch (error) {
    // user pressed cancel in the file picker
    if (error.name === 'AbortError') {
      return false
    }

    throw error
  } finally {
    if (writableFileStream) {
      await writableFileStream.close()
    }
  }

  return true
}

/**
 * Browsers without a save picker download the file.
 * @param {SaveFileOptions} options
 * @returns {Promise<boolean>}
 */
async function saveWithDownloadLink({ fileName, content, mimeType }) {
  if (typeof content === 'function') content = await content()
  if (typeof content === 'string') {
    content = new Blob([content], { type: mimeType })
  }

  const url = URL.createObjectURL(content)

  const downloadLink = document.createElement('a')
  downloadLink.download = fileName
  downloadLink.href = url
  downloadLink.click()

  // Small timeout to give the browser time to react to the click on the link
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 1000)

  return true
}

/**
 * @param {(options: PickFilesOptions) => Promise<File[]>} pickFiles
 * @returns {(options: Omit<PickFilesOptions, 'multiple'>) => Promise<File | null>}
 */
function pickOneWith(pickFiles) {
  return async options => (await pickFiles({ ...options, multiple: false }))[0] ?? null
}

/** @type {FilesPlatform} */
const electron = {
  pickFiles: pickWithFileSystemAccess,
  pickFile: pickOneWith(pickWithFileSystemAccess),
  saveFile: saveWithFileSystemAccess,
}

/** @type {FilesPlatform} */
const capacitor = {
  pickFiles: pickWithFileInput,
  pickFile: pickOneWith(pickWithFileInput),
  saveFile: async ({ fileName, content, mimeType, directory }) => saveAndroidFile(
    fileName,
    typeof content === 'function' ? await content() : content,
    mimeType,
    directory
  ),
}

/** @param {PickFilesOptions} options */
function pickInBrowser(options) {
  return 'showOpenFilePicker' in window ? pickWithFileSystemAccess(options) : pickWithFileInput(options)
}

/** @type {FilesPlatform} */
const browser = {
  pickFiles: pickInBrowser,
  pickFile: pickOneWith(pickInBrowser),
  async saveFile(options) {
    if (!('showSaveFilePicker' in window)) return saveWithDownloadLink(options)
    try {
      return await saveWithFileSystemAccess(options)
    } catch (error) {
      // The picker needs a recent click, which slow work before saving, such as a download, can outlast
      if (error.name !== 'SecurityError') throw error
      return saveWithDownloadLink(options)
    }
  },
}

export const files = process.env.IS_ELECTRON ? electron : process.env.IS_CAPACITOR ? capacitor : browser
