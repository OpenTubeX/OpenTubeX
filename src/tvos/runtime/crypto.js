// @ts-check
// The parts of Web Crypto that OpenTubeX uses, on top of the app's native
// CryptoKit functions: SHA digests, HMAC, HKDF, PBKDF2 and AES-GCM.

import { native } from './native.js'
import { DOMException } from './events.js'

const HASHES = new Set(['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'])
const HASH_BYTES = { 'SHA-1': 20, 'SHA-256': 32, 'SHA-384': 48, 'SHA-512': 64 }
// The default length of HMAC keys
const HASH_BLOCK_BITS = { 'SHA-1': 512, 'SHA-256': 512, 'SHA-384': 1024, 'SHA-512': 1024 }

/**
 * The bytes, algorithm and allowed usages of each key, which its callers cannot read or change
 * @type {WeakMap<CryptoKey, { raw: Uint8Array, usages: string[], extractable: boolean, name: string, hash?: string }>}
 */
const keyData = new WeakMap()

/** @param {any} data */
function bytesOf(data) {
  if (data instanceof Uint8Array) return data
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  throw new TypeError('Expected an ArrayBuffer or ArrayBufferView')
}

/** @param {Uint8Array} bytes */
function bufferOf(bytes) {
  return bytes.slice().buffer
}

/** @param {any} algorithm */
function normalizeAlgorithm(algorithm) {
  const value = typeof algorithm === 'string' ? { name: algorithm } : { ...algorithm }
  value.name = String(value.name).toUpperCase()
  if (value.hash !== undefined) value.hash = normalizeHash(value.hash)
  return value
}

/** @param {any} hash */
function normalizeHash(hash) {
  const name = String(typeof hash === 'string' ? hash : hash.name).toUpperCase()
  if (!HASHES.has(name)) throw new DOMException(`Unsupported hash ${name}`, 'NotSupportedError')
  return name
}

export class CryptoKey {
  /**
   * @param {Uint8Array} raw
   * @param {any} algorithm
   * @param {boolean} extractable
   * @param {string[]} usages
   */
  constructor(raw, algorithm, extractable, usages) {
    // Operations use this private copy of the algorithm, not the public object.
    keyData.set(this, { raw, usages: [...usages], extractable, name: algorithm.name, hash: algorithm.hash })
    this.type = 'secret'
    this.algorithm = algorithm.name === 'AES-GCM'
      ? { name: 'AES-GCM', length: raw.length * 8 }
      : algorithm.name === 'HMAC'
        ? { name: 'HMAC', hash: { name: algorithm.hash }, length: raw.length * 8 }
        : { name: algorithm.name }
    this.extractable = extractable
    this.usages = Object.freeze([...usages])
  }
}

/** @param {CryptoKey} key */
function rawOf(key) {
  return /** @type {{ raw: Uint8Array }} */ (keyData.get(key)).raw
}

/**
 * @param {CryptoKey} key
 * @param {string} name
 * @param {string} usage
 */
function checkKey(key, name, usage) {
  const data = keyData.get(key)
  if (!data) throw new TypeError('Expected a CryptoKey')
  if (data.name !== name) throw new DOMException(`The key is not a ${name} key`, 'InvalidAccessError')
  if (!data.usages.includes(usage)) throw new DOMException(`The key does not allow ${usage}`, 'InvalidAccessError')
}

/**
 * @param {Uint8Array} salt
 * @param {Uint8Array} material
 * @param {Uint8Array} info
 * @param {string} hash
 * @param {number} length bytes
 */
function hkdf(salt, material, info, hash, length) {
  const hashLength = HASH_BYTES[hash]
  // The block counter has one byte.
  if (length > 255 * hashLength) throw new DOMException('HKDF cannot derive that many bytes', 'OperationError')
  const prk = native.hmac(hash, salt.length ? salt : new Uint8Array(hashLength), material)
  const output = new Uint8Array(Math.ceil(length / hashLength) * hashLength)
  /** @type {Uint8Array} */
  let previous = new Uint8Array(0)
  for (let block = 0; block * hashLength < length; block++) {
    const input = new Uint8Array(previous.length + info.length + 1)
    input.set(previous)
    input.set(info, previous.length)
    input[input.length - 1] = block + 1
    previous = native.hmac(hash, prk, input)
    output.set(previous, block * hashLength)
  }
  return output.slice(0, length)
}

/**
 * @param {any} algorithm normalized
 * @param {CryptoKey} key
 * @param {number} bits
 * @param {'deriveBits' | 'deriveKey'} usage
 * @returns {Promise<Uint8Array>}
 */
function deriveBytes(algorithm, key, bits, usage) {
  if (bits % 8 !== 0) return Promise.reject(new DOMException('Derived lengths must be whole bytes', 'OperationError'))
  if (algorithm.name === 'PBKDF2') {
    checkKey(key, 'PBKDF2', usage)
    const { iterations } = algorithm
    if (!Number.isInteger(iterations) || iterations < 1 || iterations > 0xffffffff || bits === 0) {
      return Promise.reject(new DOMException('PBKDF2 needs a positive iteration count and length', 'OperationError'))
    }
    return new Promise((resolve, reject) => {
      native.pbkdf2(algorithm.hash, rawOf(key), bytesOf(algorithm.salt), algorithm.iterations, bits, (error, result) => {
        if (error) reject(new DOMException(error, 'OperationError'))
        else resolve(result)
      })
    })
  }
  if (algorithm.name === 'HKDF') {
    checkKey(key, 'HKDF', usage)
    try {
      return Promise.resolve(hkdf(bytesOf(algorithm.salt), rawOf(key), bytesOf(algorithm.info), algorithm.hash, bits / 8))
    } catch (error) {
      return Promise.reject(error)
    }
  }
  return Promise.reject(new DOMException(`Unsupported algorithm ${algorithm.name}`, 'NotSupportedError'))
}

/** @param {any} algorithm normalized derived key algorithm */
function derivedKeyBits(algorithm) {
  if (algorithm.name === 'AES-GCM') {
    if (![128, 192, 256].includes(algorithm.length)) throw new DOMException('AES keys must be 128, 192 or 256 bits long', 'OperationError')
    return algorithm.length
  }
  if (algorithm.name === 'HMAC') {
    if (algorithm.length === 0) throw new DOMException('HMAC keys cannot be empty', 'OperationError')
    return algorithm.length ?? HASH_BLOCK_BITS[algorithm.hash]
  }
  throw new DOMException(`Unsupported derived key ${algorithm.name}`, 'NotSupportedError')
}

export const subtle = {
  /**
   * @param {any} algorithm
   * @param {any} data
   */
  async digest(algorithm, data) {
    return bufferOf(native.digest(normalizeHash(algorithm), bytesOf(data)))
  },

  /**
   * @param {string} format
   * @param {any} keyData
   * @param {any} algorithm
   * @param {boolean} extractable
   * @param {string[]} usages
   */
  async importKey(format, keyData, algorithm, extractable, usages) {
    if (format !== 'raw') throw new DOMException(`Unsupported key format ${format}`, 'NotSupportedError')
    const normalized = normalizeAlgorithm(algorithm)
    const raw = bytesOf(keyData).slice()
    if (normalized.name === 'AES-GCM' && ![16, 24, 32].includes(raw.length)) {
      throw new DOMException('AES keys must be 128, 192 or 256 bits long', 'DataError')
    }
    if (!['AES-GCM', 'HMAC', 'PBKDF2', 'HKDF'].includes(normalized.name)) {
      throw new DOMException(`Unsupported algorithm ${normalized.name}`, 'NotSupportedError')
    }
    return new CryptoKey(raw, normalized, extractable, usages)
  },

  /**
   * @param {string} format
   * @param {CryptoKey} key
   */
  async exportKey(format, key) {
    if (format !== 'raw') throw new DOMException(`Unsupported key format ${format}`, 'NotSupportedError')
    if (!keyData.get(key)?.extractable) throw new DOMException('The key is not extractable', 'InvalidAccessError')
    return bufferOf(rawOf(key))
  },

  /**
   * @param {any} algorithm
   * @param {boolean} extractable
   * @param {string[]} usages
   */
  async generateKey(algorithm, extractable, usages) {
    const normalized = normalizeAlgorithm(algorithm)
    if (normalized.name !== 'AES-GCM' && normalized.name !== 'HMAC') {
      throw new DOMException(`Unsupported algorithm ${normalized.name}`, 'NotSupportedError')
    }
    return new CryptoKey(native.randomBytes(derivedKeyBits(normalized) / 8), normalized, extractable, usages)
  },

  /**
   * @param {any} algorithm
   * @param {CryptoKey} key
   * @param {number} length
   */
  async deriveBits(algorithm, key, length) {
    return bufferOf(await deriveBytes(normalizeAlgorithm(algorithm), key, length, 'deriveBits'))
  },

  /**
   * @param {any} algorithm
   * @param {CryptoKey} key
   * @param {any} derivedKeyAlgorithm
   * @param {boolean} extractable
   * @param {string[]} usages
   */
  async deriveKey(algorithm, key, derivedKeyAlgorithm, extractable, usages) {
    const derived = normalizeAlgorithm(derivedKeyAlgorithm)
    const bytes = await deriveBytes(normalizeAlgorithm(algorithm), key, derivedKeyBits(derived), 'deriveKey')
    return new CryptoKey(bytes, derived, extractable, usages)
  },

  /**
   * @param {any} algorithm
   * @param {CryptoKey} key
   * @param {any} data
   */
  async sign(algorithm, key, data) {
    const normalized = normalizeAlgorithm(algorithm)
    if (normalized.name !== 'HMAC') throw new DOMException(`Unsupported algorithm ${normalized.name}`, 'NotSupportedError')
    checkKey(key, 'HMAC', 'sign')
    return bufferOf(native.hmac(hmacHash(key), rawOf(key), bytesOf(data)))
  },

  /**
   * @param {any} algorithm
   * @param {CryptoKey} key
   * @param {any} signature
   * @param {any} data
   */
  async verify(algorithm, key, signature, data) {
    const normalized = normalizeAlgorithm(algorithm)
    if (normalized.name !== 'HMAC') throw new DOMException(`Unsupported algorithm ${normalized.name}`, 'NotSupportedError')
    checkKey(key, 'HMAC', 'verify')
    const expected = native.hmac(hmacHash(key), rawOf(key), bytesOf(data))
    const actual = bytesOf(signature)
    let difference = expected.length ^ actual.length
    for (let index = 0; index < expected.length; index++) difference |= expected[index] ^ (actual[index] ?? 0)
    return difference === 0
  },

  /**
   * @param {any} algorithm
   * @param {CryptoKey} key
   * @param {any} data
   */
  async encrypt(algorithm, key, data) {
    return aesGcm(true, algorithm, key, data)
  },

  /**
   * @param {any} algorithm
   * @param {CryptoKey} key
   * @param {any} data
   */
  async decrypt(algorithm, key, data) {
    return aesGcm(false, algorithm, key, data)
  },
}

/**
 * @param {boolean} encrypt
 * @param {any} algorithm
 * @param {CryptoKey} key
 * @param {any} data
 */
function aesGcm(encrypt, algorithm, key, data) {
  const normalized = normalizeAlgorithm(algorithm)
  if (normalized.name !== 'AES-GCM') throw new DOMException(`Unsupported algorithm ${normalized.name}`, 'NotSupportedError')
  checkKey(key, 'AES-GCM', encrypt ? 'encrypt' : 'decrypt')
  const additionalData = normalized.additionalData === undefined ? new Uint8Array(0) : bytesOf(normalized.additionalData)
  try {
    return bufferOf(native.aesGcm(encrypt, rawOf(key), bytesOf(normalized.iv), bytesOf(data), additionalData, normalized.tagLength ?? 128))
  } catch {
    throw new DOMException('The operation failed for an operation-specific reason', 'OperationError')
  }
}

/** @param {CryptoKey} key an HMAC key */
function hmacHash(key) {
  return /** @type {string} */ (keyData.get(key)?.hash)
}

const INTEGER_ARRAYS = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, BigInt64Array, BigUint64Array]

/** @param {ArrayBufferView} array */
export function getRandomValues(array) {
  if (!INTEGER_ARRAYS.some(type => array instanceof type)) {
    throw new DOMException('The data is not an integer array', 'TypeMismatchError')
  }
  if (array.byteLength > 65536) throw new DOMException('At most 65536 bytes can be requested', 'QuotaExceededError')
  new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(native.randomBytes(array.byteLength))
  return array
}

export function randomUUID() {
  const bytes = native.randomBytes(16)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export const crypto = { subtle, getRandomValues, randomUUID }
