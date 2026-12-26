// EBML element ids, including their length descriptor bits
export const EBML_HEADER_ID = 0x1a45dfa3
export const SEGMENT_ID = 0x18538067

/**
 * @param {DataView} view
 * @param {number} offset
 * @returns {number | null} the number of bytes the variable length integer at `offset` occupies
 */
function readVintLength(view, offset) {
  if (offset >= view.byteLength) {
    return null
  }

  const firstByte = view.getUint8(offset)

  if (firstByte === 0) {
    return null
  }

  return Math.clz32(firstByte) - 23
}

/**
 * @param {DataView} view
 * @param {number} offset
 * @returns {{ id: number, size: number | null, dataStart: number } | null}
 */
export function readEbmlElementHeader(view, offset) {
  const idLength = readVintLength(view, offset)

  if (idLength === null || idLength > 4 || offset + idLength > view.byteLength) {
    return null
  }

  let id = 0
  for (let i = 0; i < idLength; i++) {
    id = id * 256 + view.getUint8(offset + i)
  }

  const sizeOffset = offset + idLength
  const sizeLength = readVintLength(view, sizeOffset)

  if (sizeLength === null || sizeOffset + sizeLength > view.byteLength) {
    return null
  }

  let size = view.getUint8(sizeOffset) & (0xff >> sizeLength)
  // an all ones value marks an element with an unknown size
  let unknownSize = size === (0xff >> sizeLength)

  for (let i = 1; i < sizeLength; i++) {
    const byte = view.getUint8(sizeOffset + i)
    unknownSize &&= byte === 0xff
    size = size * 256 + byte
  }

  return {
    id,
    size: unknownSize ? null : size,
    dataStart: sizeOffset + sizeLength
  }
}
