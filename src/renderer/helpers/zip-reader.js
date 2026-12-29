import { Inflate, strFromU8 } from 'fflate'

const EOCD_SIGNATURE = 0x06054B50
const ZIP64_EOCD_LOCATOR_SIGNATURE = 0x07064B50
const ZIP64_EOCD_SIGNATURE = 0x06064B50
const CENTRAL_HEADER_SIGNATURE = 0x02014B50
const LOCAL_HEADER_SIGNATURE = 0x04034B50
const EOCD_SIZE = 22
const ZIP64_EOCD_LOCATOR_SIZE = 20
const MAX_COMMENT_SIZE = 0xFFFF
// Far more than the central directory of any Takeout or backup archive.
const MAX_DIRECTORY_SIZE = 64 * 1024 * 1024

const COMPRESSION_NAMES = { 9: 'Deflate64', 12: 'BZip2', 14: 'LZMA', 93: 'Zstandard', 95: 'XZ', 98: 'PPMd', 99: 'AES encryption' }

let crcTable

/** Continue a CRC-32, the checksum ZIP stores for each entry. */
function updateCrc(crc, chunk) {
  if (!crcTable) {
    crcTable = new Int32Array(256)
    for (let index = 0; index < 256; index++) {
      let value = index
      for (let bit = 0; bit < 8; bit++) { value = value & 1 ? 0xEDB88320 ^ (value >>> 1) : value >>> 1 }
      crcTable[index] = value
    }
  }
  for (let index = 0; index < chunk.length; index++) { crc = crcTable[(crc ^ chunk[index]) & 0xFF] ^ (crc >>> 8) }
  return crc
}

/** @param {Blob} blob */
async function readBytes(blob, start, end) {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer())
}

/** An entry compressed with a method this reader cannot decode, such as 7-Zip's LZMA. */
export class UnsupportedZipEntryError extends Error {
  name = 'UnsupportedZipEntryError'
}

function invalidArchive() {
  return new Error('Invalid ZIP archive')
}

/**
 * Read the size and offset fields that the ZIP64 extra field replaces.
 * @param {DataView} view
 */
function readZip64Fields(view, start, end, fields) {
  for (let offset = start; offset + 4 <= end;) {
    const id = view.getUint16(offset, true)
    const size = view.getUint16(offset + 2, true)
    const dataEnd = offset + 4 + size
    if (dataEnd > end) { throw invalidArchive() }
    if (id === 0x0001) {
      let position = offset + 4
      for (const key of ['size', 'compressedSize', 'headerOffset']) {
        if (fields[key] !== 0xFFFFFFFF) { continue }
        if (position + 8 > dataEnd) { throw invalidArchive() }
        fields[key] = Number(view.getBigUint64(position, true))
        position += 8
      }
      return
    }
    offset = dataEnd
  }
}

/**
 * List the entries from the central directory, which holds their real sizes
 * and offsets even when the local headers defer them to data descriptors.
 * @param {Blob} blob
 * @returns {Promise<{ name: string, compression: number, encrypted: boolean, crc: number, compressedSize: number, size: number, headerOffset: number }[]>}
 */
export async function readZipDirectory(blob) {
  // Include the ZIP64 locator that precedes an end record with a maximum-length comment.
  const tailStart = Math.max(0, blob.size - EOCD_SIZE - MAX_COMMENT_SIZE - ZIP64_EOCD_LOCATOR_SIZE)
  const tail = await readBytes(blob, tailStart, blob.size)
  const tailView = new DataView(tail.buffer)
  // A comment can contain the end record's signature, so prefer a record whose
  // comment ends at the end of the file and that directly follows the
  // directory it describes, or the ZIP64 locator. Records in a comment come
  // after the real one, whose comment also ends there, so take the earliest.
  let eocd = -1
  let fallback = -1
  for (let offset = tail.length - EOCD_SIZE; offset >= 0; offset--) {
    if (tailView.getUint32(offset, true) !== EOCD_SIGNATURE) { continue }
    const end = offset + EOCD_SIZE + tailView.getUint16(offset + 20, true)
    if (end > tail.length) { continue }
    const zip64 = offset >= ZIP64_EOCD_LOCATOR_SIZE && tailView.getUint32(offset - ZIP64_EOCD_LOCATOR_SIZE, true) === ZIP64_EOCD_LOCATOR_SIGNATURE
    if (end === tail.length && (zip64 || tailView.getUint32(offset + 16, true) + tailView.getUint32(offset + 12, true) === tailStart + offset)) {
      eocd = offset
      continue
    }
    // Otherwise keep the last record, as for archives whose offsets do not add up.
    if (fallback === -1 && eocd === -1) { fallback = offset }
  }
  if (eocd === -1) { eocd = fallback }
  if (eocd === -1) { throw invalidArchive() }
  let count = tailView.getUint16(eocd + 10, true)
  let directorySize = tailView.getUint32(eocd + 12, true)
  let directoryOffset = tailView.getUint32(eocd + 16, true)
  const locator = eocd - ZIP64_EOCD_LOCATOR_SIZE
  if (locator >= 0 && tailView.getUint32(locator, true) === ZIP64_EOCD_LOCATOR_SIGNATURE) {
    const recordOffset = Number(tailView.getBigUint64(locator + 8, true))
    const record = new DataView((await readBytes(blob, recordOffset, recordOffset + 56)).buffer)
    if (record.byteLength < 56 || record.getUint32(0, true) !== ZIP64_EOCD_SIGNATURE) { throw invalidArchive() }
    count = Number(record.getBigUint64(32, true))
    directorySize = Number(record.getBigUint64(40, true))
    directoryOffset = Number(record.getBigUint64(48, true))
  }
  if (directorySize > MAX_DIRECTORY_SIZE || directoryOffset + directorySize > blob.size) { throw invalidArchive() }
  const directory = await readBytes(blob, directoryOffset, directoryOffset + directorySize)
  const view = new DataView(directory.buffer)
  const entries = []
  let offset = 0
  for (let index = 0; index < count; index++) {
    if (offset + 46 > directory.length || view.getUint32(offset, true) !== CENTRAL_HEADER_SIGNATURE) { throw invalidArchive() }
    const flags = view.getUint16(offset + 8, true)
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const nameEnd = offset + 46 + nameLength
    const extraEnd = nameEnd + extraLength
    if (extraEnd + commentLength > directory.length) { throw invalidArchive() }
    const fields = {
      compressedSize: view.getUint32(offset + 20, true),
      size: view.getUint32(offset + 24, true),
      headerOffset: view.getUint32(offset + 42, true),
    }
    readZip64Fields(view, nameEnd, extraEnd, fields)
    entries.push({
      // Names without the UTF-8 flag are decoded as Latin-1, as fflate does.
      name: strFromU8(directory.subarray(offset + 46, nameEnd), (flags & 0x800) === 0),
      compression: view.getUint16(offset + 10, true),
      encrypted: (flags & 1) !== 0,
      crc: view.getUint32(offset + 16, true),
      ...fields,
    })
    offset = extraEnd + commentLength
  }
  // Keep archive order, which numbers playlists that share a title, even when
  // the central directory lists the entries in another order.
  return entries.sort((a, b) => a.headerOffset - b.headerOffset)
}

/**
 * Decompress one entry from `readZipDirectory`, passing its data in chunks to
 * `onData`. Return `false` from `onData` to stop reading. An entry read to its
 * end must match its checksum before its final chunk is passed on.
 * @param {Blob} blob
 * @param {Awaited<ReturnType<typeof readZipDirectory>>[number]} entry
 * @param {(chunk: Uint8Array, final: boolean) => boolean | void} onData
 */
export async function readZipEntry(blob, entry, onData) {
  // Repacking does not help with these, so they are not unsupported compression.
  if (entry.encrypted) { throw new Error(`Password-protected ZIP entries are not supported. Extract the ZIP and import its files, or repack it without a password: ${entry.name}`) }
  if (entry.compression !== 0 && entry.compression !== 8) {
    const method = COMPRESSION_NAMES[entry.compression] ?? `method ${entry.compression}`
    throw new UnsupportedZipEntryError(`Unsupported ZIP compression (${method}): ${entry.name}`)
  }
  const header = new DataView((await readBytes(blob, entry.headerOffset, entry.headerOffset + 30)).buffer)
  if (header.byteLength < 30 || header.getUint32(0, true) !== LOCAL_HEADER_SIGNATURE) { throw invalidArchive() }
  const dataStart = entry.headerOffset + 30 + header.getUint16(26, true) + header.getUint16(28, true)
  const dataEnd = dataStart + entry.compressedSize
  if (dataEnd > blob.size) { throw invalidArchive() }

  let stopped = false
  let crc = -1
  const emit = (chunk, final) => {
    if (stopped) { return }
    crc = updateCrc(crc, chunk)
    if (final && (crc ^ -1) >>> 0 !== entry.crc) { throw new Error(`Damaged ZIP entry: ${entry.name}`) }
    if (onData(chunk, final) === false) { stopped = true }
  }
  if (entry.compressedSize === 0) {
    emit(new Uint8Array(0), true)
    return
  }
  const inflate = entry.compression === 8 ? new Inflate(emit) : null
  const reader = blob.slice(dataStart, dataEnd).stream().getReader()
  let read = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) { break }
      read += value.length
      const final = read >= entry.compressedSize
      if (inflate) { inflate.push(value, final) } else { emit(value, final) }
      if (stopped) { break }
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
