// @ts-check
// Files that the user picks. A page that never shows can't show a picker, so
// the interface does, and the app's local server hands over the content.
import { Capacitor } from '@capacitor/core'
import { shallowRef } from 'vue'
import { files } from '../renderer/platform/files'

/** @typedef {{ uri: string, name: string }} PickedFile */
/** @typedef {{ id: number, description: string, mimeTypes: string[], extensions: string[], multiple: boolean }} FileRequest */

/** Android has no MIME types for these, so its picker offers every file. */
const UNTYPED_EXTENSIONS = new Set(['.db', '.opml', '.srt', '.vtt'])

/** What the user is asked to pick. @type {import('vue').ShallowRef<FileRequest | null>} */
export const fileRequest = shallowRef(null)
/** @type {((picked: PickedFile[]) => void) | null} */
let answer = null
let lastId = 0

/** @param {PickedFile} picked */
export async function openPickedFile({ uri, name }) {
  const response = await fetch(Capacitor.convertFileSrc(uri))
  if (!response.ok) throw new Error(`${response.status}`)
  return new File([await response.blob()], name)
}

/** @param {import('../renderer/platform/files').PickFilesOptions} options @returns {Promise<File[]>} */
async function pickFiles({ description, acceptedTypes, multiple = true }) {
  // A newer picker replaces one that was not answered.
  answer?.([])
  const extensions = Object.values(acceptedTypes).flat()
  /** @type {PickedFile[]} */
  const picked = await new Promise(resolve => {
    answer = resolve
    fileRequest.value = {
      id: ++lastId,
      description,
      mimeTypes: extensions.some(extension => UNTYPED_EXTENSIONS.has(extension)) ? ['*/*'] : Object.keys(acceptedTypes),
      extensions,
      multiple,
    }
  })
  return await Promise.all(picked.map(openPickedFile))
}

/** Ends the picker with what the user picked, nothing when they canceled. @param {number} id @param {PickedFile[]} picked */
export function answerFileRequest(id, picked) {
  if (fileRequest.value?.id !== id) return
  const resolve = answer
  fileRequest.value = null
  answer = null
  resolve?.(picked)
}

/** Lets all shared code pick files through the interface. */
export function installFilePicker() {
  files.pickFiles = pickFiles
  files.pickFile = async options => (await pickFiles({ ...options, multiple: false }))[0] ?? null
}
