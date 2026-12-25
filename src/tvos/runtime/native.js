// @ts-check
// The functions the tvOS app's JSContext provides, see
// tvos/OpenTubeX/Core/NativeBridge.swift. _scripts/tvos/harness.mjs provides
// the same functions with Node.js.

/**
 * @typedef {object} NativeRequest
 * @property {number} id
 * @property {string} method
 * @property {string} url
 * @property {[string, string][]} headers
 * @property {string} redirect `follow`, `manual` or `error`
 */

/**
 * @typedef {object} NativeResponseHead
 * @property {number} status
 * @property {string} [statusText]
 * @property {string} url
 * @property {boolean} [redirected]
 * @property {[string, string][]} headers
 */

/**
 * @typedef {object} NativeHost
 * @property {(request: NativeRequest, body: Uint8Array | null, callback: (error: string | null, head: NativeResponseHead, body: Uint8Array) => void) => void} request
 * @property {(id: number) => void} cancelRequest
 * @property {(milliseconds: number, callback: () => void) => number} setTimer
 * @property {(id: number) => void} clearTimer
 * @property {(length: number) => Uint8Array} randomBytes
 * @property {(level: string, message: string) => void} log
 * @property {(text: string) => Uint8Array} encodeUtf8 encodes lone surrogates as U+FFFD
 * @property {(data: Uint8Array, fatal: boolean) => string} decodeUtf8 keeps a byte order mark, and throws on invalid bytes if `fatal`
 * @property {(algorithm: string, data: Uint8Array) => Uint8Array} digest
 * @property {(hash: string, key: Uint8Array, data: Uint8Array) => Uint8Array} hmac
 * @property {(hash: string, password: Uint8Array, salt: Uint8Array, iterations: number, bits: number, callback: (error: string | null, bits: Uint8Array) => void) => void} pbkdf2
 * @property {(encrypt: boolean, key: Uint8Array, iv: Uint8Array, data: Uint8Array, additionalData: Uint8Array, tagBits: number) => Uint8Array} aesGcm throws when decryption fails
 * @property {(format: string, compress: boolean, data: Uint8Array) => Uint8Array} transformCompression `gzip`, `deflate` or `deflate-raw`
 * @property {(name: string) => string | null} readFile
 * @property {(name: string, contents: string) => void} writeFile
 * @property {(name: string, contents: string) => void} appendFile
 * @property {(name: string) => void} removeFile
 * @property {(name: string) => boolean} fileExists
 * @property {(path: string) => string | null} readResource a file of the app's `static` folder, such as `locales/de.json`
 * @property {(plugin: string, method: string, options: string, callback: (error: string | null, result: string | null) => void) => void} callPlugin
 *   calls a method of a native plugin with JSON options; errors are JSON `{ message, code?, data? }`
 * @property {(plugin: string) => boolean} hasPlugin
 * @property {(code: string) => string} evaluateIsolated evaluates code in a separate context and returns its JSON result
 * @property {string[]} languages the user's preferred languages
 * @property {string} userAgent
 * @property {string} platform
 */

/** @type {NativeHost} */
// @ts-ignore set by the host before the bundle runs
export const native = globalThis.__opentubexNative
if (!native) throw new Error('The OpenTubeX core needs its native host')
