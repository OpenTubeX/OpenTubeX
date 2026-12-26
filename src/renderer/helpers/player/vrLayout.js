// @ts-check

import { readWebmVideoLayout } from './webmProjection.js'

/**
 * A mesh in Shaka's coordinates, where the view starts looking at +X with +Z
 * to its right, and with texture coordinates from the top left of the eye.
 * @typedef {{ vertices: number[], textureCoords: number[], indices: number[] }} VrMesh
 */

/**
 * How a VR video's frames hold the views: the parts of each frame that the
 * left and the right eye fill, as `[x, y, width, height]` from the top left,
 * and the mesh that maps them onto the sphere, if the stream has one. `key`
 * identifies the layout.
 * @typedef {{ eyes: [number[], number[]], mesh: VrMesh | null, key: string }} VrLayout
 */

// MP4 `st3d` stereo modes, in the order of the specification
const MP4_EYES = [[0, 0, 1, 1], [0, 0, 1, 0.5], [0, 0, 0.5, 1]]
/** @type {Record<number, number[]>} WebM StereoMode values */
const WEBM_EYES = {
  0: [0, 0, 1, 1],
  1: [0, 0, 0.5, 1],
  2: [0, 0.5, 1, 0.5],
  3: [0, 0, 1, 0.5],
  11: [0.5, 0, 0.5, 1],
}
const WEBM_MESH_PROJECTION = 3
// Shaka draws with 16-bit indices, and WebGL 2 reserves 0xFFFF to restart primitives
const MAX_VERTICES = 0xFFFF
// Limits the work that a stream's mesh can cause; YouTube's have a few thousand triangles
const MAX_INDICES = 3 * 0x20000
const MAX_MESH_BYTES = 0x1000000

/**
 * Reads the layout of a VR video stream from its initialization segment.
 * YouTube's mesh streams describe it with Spherical Video V2 metadata: a
 * stereo mode, and a mesh that does not have to be equirectangular. The
 * segment is read right away, so callers may change it before the promise
 * settles.
 * @param {BufferSource} data
 * @returns {Promise<VrLayout> | null} null when the data is no video
 *   initialization segment with a stereo mode or a mesh
 */
export function readVrLayout(data) {
  const bytes = ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data)

  const metadata = readMp4VideoLayout(bytes) ?? readWebmLayout(bytes)
  if (metadata === null || (metadata.eye === null && metadata.mesh === null)) return null

  const eye = metadata.eye ?? [0, 0, 1, 1]
  const mesh = metadata.mesh
  return (async () => {
    const meshes = mesh && await inflate(mesh)
    // Shaka draws both eyes with one mesh, so the right eye shows the left
    // view when it has a mesh of its own.
    const sharesMesh = meshes === null || [...findBoxes(meshes, 0, meshes.length, 'mesh')].length < 2
    return {
      eyes: [eye, sharesMesh ? getOtherEye(eye) : eye],
      mesh: meshes && decodeMeshes(meshes),
      key: `${eye.join()}:${mesh ? [...mesh.subarray(0, 12)].join() : ''}`
    }
  })()
}

/**
 * The part of the frame beside or below the one of an eye, or the same part
 * when the eye fills the frame.
 * @param {number[]} eye
 */
function getOtherEye([x, y, width, height]) {
  return [1 - width - x, 1 - height - y, width, height]
}

/**
 * @param {Uint8Array} bytes
 * @returns {{ eye: number[] | null, mesh: Uint8Array | null } | null}
 */
function readWebmLayout(bytes) {
  const video = readWebmVideoLayout(bytes)
  if (video === null) return null
  return {
    eye: WEBM_EYES[video.stereoMode] ?? null,
    mesh: video.projectionType === WEBM_MESH_PROJECTION ? video.projectionPrivate : null
  }
}

/**
 * moov > trak > mdia > minf > stbl > stsd > the visual sample entry > st3d
 * and sv3d > proj > mshp, which YouTube names ytmp.
 * @param {Uint8Array} bytes
 * @returns {{ eye: number[] | null, mesh: Uint8Array | null } | null}
 */
function readMp4VideoLayout(bytes) {
  if (bytes.length < 8 || readType(bytes, 4) !== 'ftyp') return null

  const moov = findBox(bytes, 0, bytes.length, 'moov')
  if (moov === null) return null
  /** @type {{ start: number, end: number } | null} */
  let box = null
  for (const trak of findBoxes(bytes, moov.start, moov.end, 'trak')) {
    const mdia = findBox(bytes, trak.start, trak.end, 'mdia')
    const hdlr = mdia && findBox(bytes, mdia.start, mdia.end, 'hdlr')
    // The full box header and pre_defined, then the handler type
    if (hdlr && hdlr.end >= hdlr.start + 12 && readType(bytes, hdlr.start + 8) === 'vide') {
      box = mdia
      break
    }
  }
  for (const type of ['minf', 'stbl', 'stsd']) {
    box = box && findBox(bytes, box.start, box.end, type)
  }
  if (box === null) return null
  // The stsd full box header and entry count, then the visual sample entry's header and fields
  const entryStart = box.start + 8
  const entry = { start: entryStart + 8 + 78, end: Math.min(entryStart + readUint32(bytes, entryStart), box.end) }
  if (entry.start > entry.end) return null

  const st3d = findBox(bytes, entry.start, entry.end, 'st3d')
  const stereoMode = st3d && st3d.end > st3d.start + 4 ? bytes[st3d.start + 4] : null

  /** @type {Uint8Array | null} */
  let mesh = null
  const sv3d = findBox(bytes, entry.start, entry.end, 'sv3d')
  const projection = sv3d && findBox(bytes, sv3d.start, sv3d.end, 'proj')
  if (projection) {
    const mshp = findBox(bytes, projection.start, projection.end, 'ytmp') ??
      findBox(bytes, projection.start, projection.end, 'mshp')
    mesh = mshp && bytes.slice(mshp.start, mshp.end)
  }
  return { eye: stereoMode === null ? null : MP4_EYES[stereoMode] ?? null, mesh }
}

/**
 * @param {Uint8Array} bytes
 * @param {number} start
 * @param {number} end
 * @param {string} type
 * @returns {{ start: number, end: number } | null} the payload of the first box of the type
 */
export function findBox(bytes, start, end, type) {
  return findBoxes(bytes, start, end, type).next().value ?? null
}

/**
 * @param {Uint8Array} bytes
 * @param {number} start
 * @param {number} end
 * @param {string} type
 * @returns {Generator<{ start: number, end: number }>} the payloads of the boxes of the type
 */
function * findBoxes(bytes, start, end, type) {
  let offset = start
  while (offset + 8 <= end) {
    let size = readUint32(bytes, offset)
    let header = 8
    if (size === 1) {
      if (offset + 16 > end) break
      size = readUint32(bytes, offset + 8) * 2 ** 32 + readUint32(bytes, offset + 12)
      header = 16
    } else if (size === 0) {
      size = end - offset
    }
    if (size < header) break

    if (readType(bytes, offset + 4) === type) {
      yield { start: offset + header, end: Math.min(offset + size, end) }
    }
    offset += size
  }
}

/**
 * The payload of a mesh projection box: a full box header, a CRC, the
 * encoding, and the `mesh` boxes, raw or deflated.
 * @param {Uint8Array} mshp
 */
async function inflate(mshp) {
  if (mshp.length < 12) return new Uint8Array()
  const encoding = readType(mshp, 8)
  const payload = mshp.subarray(12)
  if (encoding === 'raw ') return payload.length > MAX_MESH_BYTES ? new Uint8Array() : payload
  if (encoding !== 'dfl8') return new Uint8Array()

  const stream = new Blob([payload.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  const chunks = []
  let length = 0
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    length += chunk.value.length
    if (length > MAX_MESH_BYTES) {
      await reader.cancel()
      return new Uint8Array()
    }
    chunks.push(chunk.value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

/**
 * Decodes the first `mesh` box, which is the left eye's for stereo video.
 * @param {Uint8Array} bytes
 * @returns {VrMesh | null}
 */
function decodeMeshes(bytes) {
  const box = findBox(bytes, 0, bytes.length, 'mesh')
  if (box === null) return null
  try {
    return decodeMesh(bytes.subarray(box.start, box.end))
  } catch {
    return null
  }
}

/**
 * Decodes a mesh from the Spherical Video V2 specification: a list of
 * coordinates, vertices that index them, and lists of triangles, strips or
 * fans that index the vertices. Indices are zigzag-encoded deltas.
 * @param {Uint8Array} bytes
 * @returns {VrMesh | null}
 */
function decodeMesh(bytes) {
  let bit = 0
  const read = (/** @type {number} */ bits) => {
    if (bit + bits > bytes.length * 8) throw new RangeError('The mesh ended early')
    let value = 0
    for (let i = 0; i < bits; i++, bit++) {
      value = value * 2 + ((bytes[bit >> 3] >> (7 - (bit & 7))) & 1)
    }
    return value
  }
  const readDelta = (/** @type {number} */ bits) => {
    const value = read(bits)
    return value % 2 === 0 ? value / 2 : -(value + 1) / 2
  }
  const alignToByte = () => { bit = Math.ceil(bit / 8) * 8 }

  const coordinateCount = read(32) & 0x7FFFFFFF
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const coordinates = []
  for (let i = 0; i < coordinateCount; i++) {
    if (bit + 32 > bytes.length * 8) throw new RangeError('The mesh ended early')
    coordinates.push(view.getFloat32(bit / 8))
    bit += 32
  }

  const vertexCount = read(32) & 0x7FFFFFFF
  if (vertexCount === 0 || vertexCount > MAX_VERTICES) return null
  const coordinateBits = Math.ceil(Math.log2(coordinateCount * 2))
  const vertices = []
  const textureCoords = []
  const index = [0, 0, 0, 0, 0]
  for (let i = 0; i < vertexCount; i++) {
    for (let j = 0; j < 5; j++) index[j] += readDelta(coordinateBits)
    const [x, y, z, u, v] = index.map(value => coordinates[value])
    if ([x, y, z, u, v].includes(undefined)) return null
    // The mesh looks at -Z with +X to its right, and its texture starts at the bottom left
    vertices.push(-z, y, x)
    textureCoords.push(u, 1 - v)
  }
  alignToByte()

  const vertexBits = Math.ceil(Math.log2(vertexCount * 2))
  const indices = []
  const listCount = read(32)
  for (let i = 0; i < listCount; i++) {
    read(8) // texture ID
    const type = read(8)
    const count = read(32)
    if (indices.length + (type === 0 ? count : 3 * (count - 2)) > MAX_INDICES) return null
    const list = []
    let vertex = 0
    for (let j = 0; j < count; j++) {
      vertex += readDelta(vertexBits)
      if (vertex < 0 || vertex >= vertexCount) return null
      list.push(vertex)
    }
    alignToByte()
    appendTriangles(indices, list, type)
  }

  return indices.length > 0 ? { vertices, textureCoords, indices } : null
}

/**
 * @param {number[]} indices
 * @param {number[]} list
 * @param {number} type 0 for triangles, 1 for a strip, 2 for a fan
 */
function appendTriangles(indices, list, type) {
  if (type === 0) {
    for (let i = 0; i < list.length - list.length % 3; i++) indices.push(list[i])
    return
  }
  for (let i = 2; i < list.length; i++) {
    const triangle = type === 1 ? [list[i - 2], list[i - 1], list[i]] : [list[0], list[i - 1], list[i]]
    // Strips join their rows with degenerate triangles
    if (new Set(triangle).size === 3) indices.push(triangle[0], triangle[1], triangle[2])
  }
}

/**
 * @param {Uint8Array} bytes
 * @param {number} offset
 */
function readUint32(bytes, offset) {
  return ((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3]
}

/**
 * @param {Uint8Array} bytes
 * @param {number} offset
 */
function readType(bytes, offset) {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4))
}
