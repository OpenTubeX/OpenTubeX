// @ts-check
// UTF-8 TextEncoder and TextDecoder, and atob and btoa, which JavaScriptCore
// leaves to its embedder. The host converts UTF-8, as doing so for every
// response and synced collection takes several times longer than parsing them
// in JavaScriptCore, which runs without a JIT in tvOS apps.

import { native } from './native.js'

export class TextEncoder {
  get encoding() { return 'utf-8' }

  /** @param {string} [input] */
  encode(input = '') {
    return native.encodeUtf8(String(input))
  }

  /**
   * @param {string} source
   * @param {Uint8Array} destination
   */
  encodeInto(source, destination) {
    const string = String(source)
    const bytes = this.encode(string)
    if (bytes.length <= destination.length) {
      destination.set(bytes)
      return { read: string.length, written: bytes.length }
    }
    // Writes no character only in part
    let written = destination.length
    while (written > 0 && (bytes[written] & 0xc0) === 0x80) written--
    const fitting = bytes.subarray(0, written)
    destination.set(fitting)
    return { read: native.decodeUtf8(fitting, false).length, written }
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
  const start = !ignoreBOM && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
  try {
    return native.decodeUtf8(bytes.subarray(start), fatal)
  } catch {
    throw new TypeError('The encoded data was not valid utf-8')
  }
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
