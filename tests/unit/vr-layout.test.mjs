import assert from 'node:assert/strict'
import test from 'node:test'
import { deflateRawSync } from 'node:zlib'

import { readVrLayout } from '../../src/renderer/helpers/player/vrLayout.js'
import { voidWebmProjection } from '../../src/renderer/helpers/player/webmProjection.js'

class BitWriter {
  bits = []

  write(value, length) {
    for (let i = length - 1; i >= 0; i--) this.bits.push(Math.floor(value / 2 ** i) % 2)
  }

  delta(value, length) {
    this.write(value >= 0 ? value * 2 : -value * 2 - 1, length)
  }

  align() {
    while (this.bits.length % 8) this.bits.push(0)
  }

  bytes() {
    this.align()
    return Array.from({ length: this.bits.length / 8 }, (_, i) => parseInt(this.bits.slice(i * 8, i * 8 + 8).join(''), 2))
  }
}

const COORDINATES = [-1, 0, 1, 0.5]
// x, y, z, u and v of each vertex, as indices into COORDINATES
const VERTICES = [[0, 1, 0, 1, 2], [2, 1, 0, 2, 2], [0, 2, 0, 1, 3], [2, 2, 0, 2, 3]]
// A strip with a degenerate join, like the ones YouTube's meshes use between rows
const STRIP = [0, 1, 2, 2, 1, 3]

/** A Spherical Video V2 `mesh` box */
function meshBox() {
  const writer = new BitWriter()
  writer.write(COORDINATES.length, 32)
  for (const coordinate of COORDINATES) {
    const view = new DataView(new ArrayBuffer(4))
    view.setFloat32(0, coordinate)
    writer.write(view.getUint32(0), 32)
  }
  writer.write(VERTICES.length, 32)
  const previous = [0, 0, 0, 0, 0]
  for (const vertex of VERTICES) {
    vertex.forEach((index, i) => { writer.delta(index - previous[i], 3); previous[i] = index })
  }
  writer.align()
  writer.write(1, 32)
  writer.write(0, 8)
  writer.write(1, 8)
  writer.write(STRIP.length, 32)
  let previousVertex = 0
  for (const vertex of STRIP) {
    writer.delta(vertex - previousVertex, 3)
    previousVertex = vertex
  }
  return box('mesh', writer.bytes())
}

/** The payload of a deflated mesh projection box */
function mshpPayload() {
  return [0, 0, 0, 0, 0x12, 0x34, 0x56, 0x78, ...Buffer.from('dfl8'), ...deflateRawSync(Buffer.from(meshBox()))]
}

function box(type, payload) {
  const size = payload.length + 8
  return [size >>> 24, (size >> 16) & 0xFF, (size >> 8) & 0xFF, size & 0xFF, ...Buffer.from(type), ...payload]
}

function mp4InitSegment({ stereoMode, mesh }) {
  const sampleEntryChildren = [
    ...(stereoMode === undefined ? [] : box('st3d', [0, 0, 0, 0, stereoMode])),
    ...(mesh ? box('sv3d', [...box('svhd', [0, 0, 0, 0, 0]), ...box('proj', [...box('prhd', Array(16).fill(0)), ...box('ytmp', mshpPayload())])]) : [])
  ]
  const stsd = box('stsd', [0, 0, 0, 0, 0, 0, 0, 1, ...box('av01', [...Array(78).fill(0), ...sampleEntryChildren])])
  const trak = (handler, sampleDescription) => box('trak', box('mdia', [
    ...box('hdlr', [0, 0, 0, 0, 0, 0, 0, 0, ...Buffer.from(handler), ...Array(13).fill(0)]),
    ...box('minf', box('stbl', sampleDescription))
  ]))
  // An audio track comes first
  const audioStsd = box('stsd', [0, 0, 0, 0, 0, 0, 0, 1, ...box('mp4a', Array(28).fill(0))])
  const moov = box('moov', [...trak('soun', audioStsd), ...trak('vide', stsd)])
  return Uint8Array.from([...box('ftyp', [...Buffer.from('dash'), 0, 0, 0, 0]), ...moov])
}

function element(id, data) {
  const size = data.length < 127 ? [0x80 | data.length] : [0x40 | (data.length >> 8), data.length & 0xFF]
  return [...Buffer.from(id, 'hex'), ...size, ...data]
}

function webmInitSegment({ stereoMode, mesh }) {
  const projection = mesh ? element('7670', [...element('7671', [3]), ...element('7672', mshpPayload())]) : []
  const video = element('e0', [...element('b0', [0x07, 0x80]), ...(stereoMode === undefined ? [] : element('53b8', [stereoMode])), ...projection])
  // An audio track comes first
  const tracks = element('1654ae6b', [
    ...element('ae', [...element('d7', [1]), ...element('86', [...Buffer.from('A_OPUS')]), ...element('e1', element('9f', [2]))]),
    ...element('ae', [...element('d7', [2]), ...element('86', [...Buffer.from('V_VP9')]), ...video])
  ])
  return Uint8Array.from([...element('1a45dfa3', element('4282', [...Buffer.from('webm')])), ...element('18538067', tracks)])
}

const EXPECTED_MESH = {
  // The mesh looks at -Z, Shaka's sphere at +X
  vertices: [1, 0, -1, 1, 0, 1, 1, 1, -1, 1, 1, 1],
  // The mesh's texture starts at the bottom left, Shaka's at the top left
  textureCoords: [0, 0, 1, 0, 0, 0.5, 1, 0.5],
  indices: [0, 1, 2, 2, 1, 3],
}

test('reads the eyes and the mesh of side-by-side MP4 and WebM streams', async () => {
  for (const segment of [mp4InitSegment({ stereoMode: 2, mesh: true }), webmInitSegment({ stereoMode: 1, mesh: true })]) {
    const pending = readVrLayout(segment.buffer)
    // The player voids WebM Projection elements right after reading them
    voidWebmProjection(segment)
    const layout = await pending
    assert.deepEqual(layout.eyes, [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]])
    assert.deepEqual(layout.mesh, EXPECTED_MESH)
  }
})

test('mono streams without a mesh fill the frame, and other segments have no layout', async () => {
  // WebM's StereoMode defaults to mono
  for (const segment of [mp4InitSegment({ stereoMode: 0 }), webmInitSegment({})]) {
    const layout = await readVrLayout(segment)
    assert.deepEqual(layout.eyes, [[0, 0, 1, 1], [0, 0, 1, 1]])
    assert.equal(layout.mesh, null)
  }

  assert.equal(readVrLayout(mp4InitSegment({})), null)
  assert.equal(readVrLayout(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x80])), null)
  assert.equal(readVrLayout(new Uint8Array(100)), null)
})
