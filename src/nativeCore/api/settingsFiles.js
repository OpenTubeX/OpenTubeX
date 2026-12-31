// @ts-check
// Files that the user picks or saves. The app shows the system's pickers: it
// passes the address of a picked file, and copies a file that the core offers
// into the document that the user created.
import { openPickedFile } from '../files.js'
import { errorText, t, toastDone, toastError } from './settingsText.js'

/** Fits the port's messages after encoding. A multiple of three, so that parts join without padding. */
const PART_BYTES = 192 * 1024

/** @typedef {(saved: boolean, error?: string) => void} OfferEnd */
/** @type {Map<number, { blob: Blob, end: OfferEnd }>} */
const offered = new Map()
let nextOffer = 1

/** Reads a file that the user picked. @param {string} uri a content address that the app may read @param {string} [name] */
export const readPickedFile = (uri, name = 'file') => openPickedFile({ uri, name })

/**
 * The text of a picked file, or null after telling the user that it can't be read.
 * @param {string} uri
 */
export async function readPickedText(uri) {
  try {
    return await (await readPickedFile(uri)).text()
  } catch (error) {
    console.error('Could not read the picked file', error)
    toastError(`${t('Settings.Data Settings.Unable to read file')}: ${errorText(error)}`)
    return null
  }
}

/**
 * Keeps a file for the app to save.
 * @param {string} fileName
 * @param {string} mimeType
 * @param {Blob | string} content
 * @param {string | OfferEnd} end what tells the user that it was saved, or what the end of saving calls instead
 */
export function offerFile(fileName, mimeType, content, end) {
  const id = nextOffer++
  const blob = content instanceof Blob ? content : new Blob([(content)], { type: mimeType })
  offered.set(id, { blob, end: typeof end === 'function' ? end : (saved, error) => tellEnd(saved ? end : null, error) })
  return { id, fileName, mimeType, size: blob.size }
}

/** @param {string | null} savedMessage @param {string} [error] */
function tellEnd(savedMessage, error) {
  if (savedMessage !== null) toastDone(savedMessage)
  else if (error) toastError(`${t('Settings.Data Settings.Unable to write file')}: ${error}`)
}

/** @param {Blob} blob */
async function encode(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  return btoa(binary)
}

export const settingFilesApi = {
  /** The part of an offered file at an offset, in Base64. It is empty at the end. @param {{ id: number, offset: number }} input */
  'settings.readOffer': async ({ id, offset }) => {
    const offer = offered.get(id)
    if (!offer) throw new Error(t('Settings.Data Settings.Unable to write file'))
    return encode(offer.blob.slice(offset, offset + PART_BYTES))
  },
  /** @param {{ id: number, saved: boolean, error?: string }} input */
  'settings.closeOffer': ({ id, saved, error }) => {
    const offer = offered.get(id)
    offered.delete(id)
    offer?.end(saved, error)
  },
}
