import { EBML_HEADER_ID, readEbmlElementHeader, SEGMENT_ID } from './ebml.js'

const PROJECTION_ID = 0x7670
const PROJECTION_TYPE_ID = 0x7671
const PROJECTION_PRIVATE_ID = 0x7672
const STEREO_MODE_ID = 0x53B8
const VOID_ID = 0xEC
// Segment > Tracks > TrackEntry > Video
const PROJECTION_PARENT_IDS = [SEGMENT_ID, 0x1654AE6B, 0xAE, 0xE0]

/**
 * Chromium 150 rejects WebM Projection elements without the optional pose angles,
 * which YouTube's VR VP9 streams omit ("Projection element is incomplete;
 * ProjectionPoseYaw required."). The player renders VR itself, so turn each
 * Projection element into a Void element of the same length in place.
 * @param {BufferSource} data a WebM initialization segment
 * @returns {boolean} whether a Projection element was replaced
 */
export function voidWebmProjection(data) {
  const bytes = ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  return isWebm(view) && voidProjections(bytes, view, 0, bytes.length, 0)
}

/** @param {DataView} view */
function isWebm(view) {
  return readEbmlElementHeader(view, 0)?.id === EBML_HEADER_ID
}

/**
 * @param {Uint8Array} bytes
 * @param {DataView} view of the same bytes
 * @param {number} start
 * @param {number} end
 * @param {number} depth index into PROJECTION_PARENT_IDS of the expected child
 */
function voidProjections(bytes, view, start, end, depth) {
  let replaced = false

  for (const element of readElements(view, start, end)) {
    if (depth === PROJECTION_PARENT_IDS.length && element.id === PROJECTION_ID && element.size !== null) {
      const sizeLength = element.start - element.offset - 2
      if (sizeLength === 8) continue
      // The 2-byte ID becomes a 1-byte ID with a 1-byte longer size
      bytes[element.offset] = VOID_ID
      writeVint(bytes, element.offset + 1, sizeLength + 1, element.size)
      replaced = true
    } else if (element.id === PROJECTION_PARENT_IDS[depth]) {
      replaced = voidProjections(bytes, view, element.start, element.end, depth + 1) || replaced
    }
  }

  return replaced
}

/**
 * Reads the stereo mode and the projection of the first video track in a WebM
 * initialization segment.
 * @param {Uint8Array} bytes
 * @returns {{ stereoMode: number, projectionType: number | null, projectionPrivate: Uint8Array | null } | null}
 *   null when the segment has no video track; `projectionPrivate` is a copy
 */
export function readWebmVideoLayout(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (!isWebm(view)) return null

  const [segmentId, tracksId, trackEntryId, videoId] = PROJECTION_PARENT_IDS
  const segment = findChild(view, { start: 0, end: bytes.length }, segmentId)
  const tracks = segment && findChild(view, segment, tracksId)
  if (tracks === null) return null
  let video = null
  for (const child of readElements(view, tracks.start, tracks.end)) {
    if (child.id === trackEntryId) video = findChild(view, child, videoId)
    if (video !== null) break
  }
  if (video === null) return null

  const stereoMode = findChild(view, video, STEREO_MODE_ID)
  const projection = findChild(view, video, PROJECTION_ID)
  const projectionType = projection && findChild(view, projection, PROJECTION_TYPE_ID)
  const projectionPrivate = projection && findChild(view, projection, PROJECTION_PRIVATE_ID)
  return {
    // Matroska's default is mono
    stereoMode: stereoMode ? readUint(bytes, stereoMode) : 0,
    projectionType: projectionType && readUint(bytes, projectionType),
    projectionPrivate: projectionPrivate && bytes.slice(projectionPrivate.start, projectionPrivate.end)
  }
}

/**
 * @param {DataView} view
 * @param {{ start: number, end: number }} parent
 * @param {number} childId
 * @returns {{ start: number, end: number } | null} the bytes of the first child with the ID
 */
function findChild(view, parent, childId) {
  for (const child of readElements(view, parent.start, parent.end)) {
    if (child.id === childId) return child
  }
  return null
}

/**
 * @param {DataView} view
 * @param {number} start
 * @param {number} end
 * @returns {Generator<{ id: number, size: number | null, offset: number, start: number, end: number }>}
 *   the elements, which start at `offset` and have their data between `start` and `end`
 */
function * readElements(view, start, end) {
  let offset = start
  while (offset < end) {
    const header = readEbmlElementHeader(view, offset)
    if (header === null || header.dataStart > end) return
    const { id, size, dataStart } = header
    // Unknown sizes, and sizes past the buffer (including inexact ones above 2^53), end with the parent
    const dataEnd = size === null ? end : Math.min(dataStart + size, end)
    yield { id, size, offset, start: dataStart, end: dataEnd }
    offset = dataEnd
  }
}

/**
 * @param {Uint8Array} bytes
 * @param {{ start: number, end: number }} element
 */
function readUint(bytes, { start, end }) {
  return bytes.subarray(start, end).reduce((value, byte) => value * 256 + byte, 0)
}

/**
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @param {number} length
 * @param {number} value
 */
function writeVint(bytes, offset, length, value) {
  for (let i = length - 1; i >= 0; i--) {
    bytes[offset + i] = value % 256
    value = Math.floor(value / 256)
  }
  bytes[offset] |= 0x80 >> (length - 1)
}
