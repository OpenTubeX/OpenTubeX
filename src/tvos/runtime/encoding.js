// @ts-check
// UTF-8 TextEncoder and TextDecoder, and atob and btoa, which JavaScriptCore
// leaves to its embedder.

export class TextEncoder {
  get encoding() { return 'utf-8' }

  /** @param {string} [input] */
  encode(input = '') {
    const string = String(input)
    const bytes = new Uint8Array(string.length * 3)
    let length = 0
    for (let index = 0; index < string.length; index++) {
      let code = string.charCodeAt(index)
      if (code >= 0xd800 && code <= 0xdbff && index + 1 < string.length) {
        const next = string.charCodeAt(index + 1)
        if (next >= 0xdc00 && next <= 0xdfff) {
          code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00)
          index++
        }
      }
      if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd
      if (code < 0x80) {
        bytes[length++] = code
      } else if (code < 0x800) {
        bytes[length++] = 0xc0 | (code >> 6)
        bytes[length++] = 0x80 | (code & 0x3f)
      } else if (code < 0x10000) {
        bytes[length++] = 0xe0 | (code >> 12)
        bytes[length++] = 0x80 | ((code >> 6) & 0x3f)
        bytes[length++] = 0x80 | (code & 0x3f)
      } else {
        bytes[length++] = 0xf0 | (code >> 18)
        bytes[length++] = 0x80 | ((code >> 12) & 0x3f)
        bytes[length++] = 0x80 | ((code >> 6) & 0x3f)
        bytes[length++] = 0x80 | (code & 0x3f)
      }
    }
    return bytes.slice(0, length)
  }

  /**
   * @param {string} source
   * @param {Uint8Array} destination
   */
  encodeInto(source, destination) {
    let read = 0
    let written = 0
    // One character at a time, so that none is written only in part
    for (const character of String(source)) {
      const bytes = this.encode(character)
      if (written + bytes.length > destination.length) break
      destination.set(bytes, written)
      written += bytes.length
      read += character.length
    }
    return { read, written }
  }
}

const UTF8_LABELS = new Set(['utf-8', 'utf8', 'unicode-1-1-utf-8'])

export class TextDecoder {
  /**
   * @param {string} [label]
   * @param {{ fatal?: boolean, ignoreBOM?: boolean }} [options]
   */
  constructor(label = 'utf-8', options = {}) {
    const normalized = String(label).trim().toLowerCase()
    if (normalized === 'utf-16le' || normalized === 'utf-16') {
      this._encoding = 'utf-16le'
    } else if (normalized === 'utf-16be') {
      this._encoding = 'utf-16be'
    } else if (normalized === 'latin1' || normalized === 'iso-8859-1' || normalized === 'windows-1252' || normalized === 'ascii') {
      this._encoding = 'windows-1252'
    } else if (UTF8_LABELS.has(normalized)) {
      this._encoding = 'utf-8'
    } else {
      throw new RangeError(`The "${label}" encoding is not supported`)
    }
    this._fatal = options.fatal === true
    this._ignoreBOM = options.ignoreBOM === true
  }

  get encoding() { return this._encoding }
  get fatal() { return this._fatal }
  get ignoreBOM() { return this._ignoreBOM }

  /** @param {ArrayBuffer | ArrayBufferView} [input] */
  decode(input) {
    if (input === undefined) return ''
    const bytes = ArrayBuffer.isView(input)
      ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      : new Uint8Array(input)
    if (this._encoding === 'utf-16le' || this._encoding === 'utf-16be') {
      return decodeUtf16(bytes, this._encoding === 'utf-16be', this._fatal, this._ignoreBOM)
    }
    if (this._encoding === 'windows-1252') {
      let result = ''
      for (const byte of bytes) {
        result += String.fromCharCode(byte >= 0x80 && byte <= 0x9f ? WINDOWS_1252[byte - 0x80] : byte)
      }
      return result
    }
    return decodeUtf8(bytes, this._fatal, this._ignoreBOM)
  }
}

// What windows-1252 maps the bytes 0x80 to 0x9f to
const WINDOWS_1252 = [
  0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178,
]

/**
 * @param {Uint8Array} bytes
 * @param {boolean} bigEndian
 * @param {boolean} fatal
 * @param {boolean} ignoreBOM
 */
function decodeUtf16(bytes, bigEndian, fatal, ignoreBOM) {
  const high = bigEndian ? 0 : 1
  const unitAt = (/** @type {number} */ index) => (bytes[index + high] << 8) | bytes[index + 1 - high]
  const chunks = []
  /** @type {number[]} */
  let codes = []
  const invalid = () => {
    if (fatal) throw new TypeError('The encoded data was not valid utf-16')
    codes.push(0xfffd)
  }
  let index = !ignoreBOM && bytes.length >= 2 && unitAt(0) === 0xfeff ? 2 : 0
  for (; index + 1 < bytes.length; index += 2) {
    if (codes.length >= 8192) {
      chunks.push(String.fromCharCode.apply(null, codes))
      codes = []
    }
    const unit = unitAt(index)
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = index + 3 < bytes.length ? unitAt(index + 2) : -1
      if (next >= 0xdc00 && next <= 0xdfff) {
        codes.push(unit, next)
        index += 2
      } else {
        invalid()
        // A lead surrogate and the odd byte after it end the input as one
        // incomplete sequence, with one replacement character.
        if (index + 3 === bytes.length) index += 1
      }
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      invalid()
    } else {
      codes.push(unit)
    }
  }
  // An odd byte at the end is an incomplete code unit.
  if (index < bytes.length) invalid()
  chunks.push(String.fromCharCode.apply(null, codes))
  return chunks.join('')
}

/**
 * @param {Uint8Array} bytes
 * @param {boolean} fatal
 * @param {boolean} ignoreBOM
 */
function decodeUtf8(bytes, fatal, ignoreBOM) {
  const chunks = []
  /** @type {number[]} */
  let codes = []
  let index = !ignoreBOM && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
  const invalid = () => {
    if (fatal) throw new TypeError('The encoded data was not valid utf-8')
    codes.push(0xfffd)
  }
  while (index < bytes.length) {
    // Every path, including runs of invalid bytes, flushes here, so that no
    // single fromCharCode call gets more arguments than the engine allows.
    if (codes.length >= 8192) {
      chunks.push(String.fromCharCode.apply(null, codes))
      codes = []
    }
    const byte = bytes[index]
    let needed
    let code
    let lower = 0x80
    let upper = 0xbf
    if (byte < 0x80) {
      codes.push(byte)
      index++
    } else {
      if (byte >= 0xc2 && byte <= 0xdf) {
        needed = 1
        code = byte & 0x1f
      } else if (byte >= 0xe0 && byte <= 0xef) {
        if (byte === 0xe0) lower = 0xa0
        if (byte === 0xed) upper = 0x9f
        needed = 2
        code = byte & 0xf
      } else if (byte >= 0xf0 && byte <= 0xf4) {
        if (byte === 0xf0) lower = 0x90
        if (byte === 0xf4) upper = 0x8f
        needed = 3
        code = byte & 0x7
      } else {
        invalid()
        index++
        continue
      }
      let offset = 1
      for (; offset <= needed; offset++) {
        const next = bytes[index + offset]
        if (next === undefined || next < lower || next > upper) break
        lower = 0x80
        upper = 0xbf
        code = (code << 6) | (next & 0x3f)
      }
      if (offset <= needed) {
        invalid()
        index += offset
        continue
      }
      index += needed + 1
      if (code >= 0x10000) {
        code -= 0x10000
        codes.push(0xd800 + (code >> 10), 0xdc00 + (code & 0x3ff))
      } else {
        codes.push(code)
      }
    }
  }
  chunks.push(String.fromCharCode.apply(null, codes))
  return chunks.join('')
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const BASE64_VALUES = new Map([...BASE64].map((character, index) => [character, index]))

/** @param {string} data */
export function btoa(data) {
  const string = String(data)
  let result = ''
  for (let index = 0; index < string.length; index += 3) {
    const a = string.charCodeAt(index)
    const b = string.charCodeAt(index + 1)
    const c = string.charCodeAt(index + 2)
    if (a > 0xff || b > 0xff || c > 0xff) throw new DOMExceptionLike('The string contains characters outside of the Latin1 range', 'InvalidCharacterError')
    const triple = (a << 16) | ((b || 0) << 8) | (c || 0)
    result += BASE64[(triple >> 18) & 63] + BASE64[(triple >> 12) & 63] +
      (index + 1 < string.length ? BASE64[(triple >> 6) & 63] : '=') +
      (index + 2 < string.length ? BASE64[triple & 63] : '=')
  }
  return result
}

/** @param {string} data */
export function atob(data) {
  let string = String(data).replaceAll(/[\t\n\f\r ]+/g, '')
  // Padding is only valid when it completes the last group of four
  if (string.length % 4 === 0) string = string.replace(/={1,2}$/, '')
  if (string.length % 4 === 1) throw new DOMExceptionLike('The string to be decoded is not correctly encoded', 'InvalidCharacterError')
  let result = ''
  let buffer = 0
  let bits = 0
  for (const character of string) {
    const value = BASE64_VALUES.get(character)
    if (value === undefined) throw new DOMExceptionLike('The string to be decoded is not correctly encoded', 'InvalidCharacterError')
    buffer = (buffer << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      result += String.fromCharCode((buffer >> bits) & 0xff)
    }
  }
  return result
}

class DOMExceptionLike extends Error {
  /**
   * @param {string} message
   * @param {string} name
   */
  constructor(message, name) {
    super(message)
    this.name = name
  }
}
