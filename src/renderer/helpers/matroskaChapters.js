// @ts-check
// Reads the chapters of a Matroska file, see https://www.matroska.org/technical/chapters.html

const SEGMENT = 0x18538067
const SEEK_HEAD = 0x114D9B74
const SEEK = 0x4DBB
const SEEK_ID = 0x53AB
const SEEK_POSITION = 0x53AC
const CLUSTER = 0x1F43B675
const CHAPTERS = 0x1043A770
const EDITION = 0x45B9
const EDITION_DEFAULT = 0x45DB
const ATOM = 0xB6
const ATOM_START = 0x91
const ATOM_END = 0x92
const ATOM_HIDDEN = 0x98
const ATOM_ENABLED = 0x4598
const DISPLAY = 0x80
const DISPLAY_TITLE = 0x85

/** The ID and size of an element take up to 4 and 8 bytes */
const MAX_HEADER = 12
/** A broken file can claim that the index or the chapters fill all of it */
const MAX_ELEMENT_BYTES = 8 * 1024 * 1024

/** @typedef {{ size: number, read: (at: number, length: number) => Promise<Uint8Array> }} Reader */
/** @typedef {{ id: number, start: number, end: number }} Element where its content is */

/**
 * @param {Uint8Array} bytes
 * @param {number} at
 * @returns {Element | null} null at the end, or for something else
 */
function readElement(bytes, at) {
  const idLength = Math.clz32(bytes[at] ?? 0) - 23
  const sizeAt = at + idLength
  const sizeLength = Math.clz32(bytes[sizeAt] ?? 0) - 23
  const start = sizeAt + sizeLength
  if (idLength > 4 || sizeLength > 8 || start > bytes.length) return null
  // Bitwise operators would make 32 bits negative
  const id = bytes.subarray(at, sizeAt).reduce((value, byte) => value * 256 + byte, 0)
  const marker = 2 ** (8 - sizeLength)
  const size = bytes.subarray(sizeAt + 1, start).reduce((value, byte) => value * 256 + byte, bytes[sizeAt] - marker)
  // Live recordings leave the size open, with all bits set
  return { id, start, end: size === 2 ** (7 * sizeLength) - 1 ? Infinity : start + size }
}

/**
 * @param {Uint8Array} bytes
 * @param {Element} [parent]
 */
function readChildren(bytes, parent = { id: 0, start: 0, end: bytes.length }) {
  const children = []
  const end = Math.min(bytes.length, parent.end)
  for (let at = parent.start; at < end;) {
    const element = readElement(bytes, at)
    if (!element) break
    children.push(element)
    at = element.end
  }
  return children
}

/** @param {Uint8Array} bytes @param {Element} parent @param {number} id */
const findChild = (bytes, parent, id) => readChildren(bytes, parent).find(element => element.id === id)

/** @param {Uint8Array} bytes @param {Element | undefined} element @param {number} fallback */
const readNumber = (bytes, element, fallback) => element
  ? bytes.subarray(element.start, element.end).reduce((value, byte) => value * 256 + byte, 0)
  : fallback

/**
 * Where the chapters are in the file. They can lie after the media, which an index at the start tells.
 * @param {Reader} reader
 * @returns {Promise<Element | null>}
 */
async function findChapters(reader) {
  const readHeader = async (/** @type {number} */ at) => {
    const element = readElement(await reader.read(at, MAX_HEADER), 0)
    return element && { id: element.id, start: at + element.start, end: Math.min(reader.size, at + element.end) }
  }
  const header = await readHeader(0)
  const segment = header && await readHeader(header.end)
  if (segment?.id !== SEGMENT) return null
  for (let at = segment.start; at < segment.end;) {
    const element = await readHeader(at)
    if (!element || element.id === CLUSTER) return null
    if (element.id === CHAPTERS) return element
    if (element.id === SEEK_HEAD && element.end - element.start <= MAX_ELEMENT_BYTES) {
      const bytes = await reader.read(element.start, element.end - element.start)
      for (const seek of readChildren(bytes)) {
        if (seek.id !== SEEK || readNumber(bytes, findChild(bytes, seek, SEEK_ID), 0) !== CHAPTERS) continue
        const chapters = await readHeader(segment.start + readNumber(bytes, findChild(bytes, seek, SEEK_POSITION), 0))
        if (chapters?.id === CHAPTERS) return chapters
      }
    }
    at = element.end
  }
  return null
}

/**
 * @param {Reader} reader
 * @returns {Promise<{ title: string, start_time: number, end_time?: number }[]>}
 */
export async function readMatroskaChapters(reader) {
  const place = await findChapters(reader)
  if (!place || place.end - place.start > MAX_ELEMENT_BYTES) return []
  const bytes = await reader.read(place.start, place.end - place.start)
  const editions = readChildren(bytes).filter(({ id }) => id === EDITION)
  const edition = editions.find(element => readNumber(bytes, findChild(bytes, element, EDITION_DEFAULT), 0) === 1) ?? editions[0]
  if (!edition) return []
  return readChildren(bytes, edition).filter(atom => atom.id === ATOM &&
    readNumber(bytes, findChild(bytes, atom, ATOM_HIDDEN), 0) === 0 &&
    readNumber(bytes, findChild(bytes, atom, ATOM_ENABLED), 1) === 1
  ).map(atom => {
    const display = findChild(bytes, atom, DISPLAY)
    const title = display && findChild(bytes, display, DISPLAY_TITLE)
    const end = findChild(bytes, atom, ATOM_END)
    return {
      title: title ? new TextDecoder().decode(bytes.subarray(title.start, title.end)).replace(/\0+$/, '') : '',
      start_time: readNumber(bytes, findChild(bytes, atom, ATOM_START), 0) / 1e9,
      ...(end ? { end_time: readNumber(bytes, end, 0) / 1e9 } : {}),
    }
  }).sort((a, b) => a.start_time - b.start_time)
}
