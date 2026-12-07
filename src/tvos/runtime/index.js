// @ts-check
// Installs the web platform APIs that OpenTubeX's shared code expects and
// JavaScriptCore lacks. The tvOS bundle runs this before any other module.

import './prelude.js'
import { URL, URLSearchParams } from 'whatwg-url'
import { native } from './native.js'
import { DOMException, EventTarget } from './events.js'
import { clearTimeout, setTimeout } from './timers.js'
import { CompressionStream, DecompressionStream, ReadableStream, TransformStream, WritableStream } from './streams.js'
import { APP_ORIGIN, Blob, File, Headers, Request, Response, fetch } from './fetch.js'
import { CryptoKey, crypto } from './crypto.js'
import { Storage, localStorage, sessionStorage } from './storage.js'
import { Document, Element, InertObserver, Node, matchMedia } from './dom.js'
import { flushIndexedDB, indexedDB } from './indexeddb.js'

const global = /** @type {any} */ (globalThis)

const startTime = Date.now()
const performance = {
  timeOrigin: startTime,
  now: () => Date.now() - startTime,
  mark() {},
  measure() {},
  getEntriesByName: () => [],
  clearMarks() {},
  clearMeasures() {},
}

/** @type {Record<string, any>} */
const TYPED_ARRAYS = Object.fromEntries([
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array,
  Float32Array, Float64Array, BigInt64Array, BigUint64Array,
].map(TypedArray => [TypedArray.name, TypedArray]))
/**
 * The built-in getters of a typed array or DataView, which a subclass cannot
 * override, unlike `length` or `byteOffset` on the view itself
 * @param {object} prototype
 * @param {string | symbol} name
 */
const intrinsicGetter = (prototype, name) => /** @type {(this: any) => any} */ (Object.getOwnPropertyDescriptor(prototype, name)?.get)
const TYPED_ARRAY_PROTOTYPE = Object.getPrototypeOf(Uint8Array.prototype)
const TYPED_ARRAY_GETTERS = Object.fromEntries(['buffer', 'byteOffset', 'byteLength'].map(name => [name, intrinsicGetter(TYPED_ARRAY_PROTOTYPE, name)]))
const DATA_VIEW_GETTERS = Object.fromEntries(['buffer', 'byteOffset', 'byteLength'].map(name => [name, intrinsicGetter(DataView.prototype, name)]))
// Returns the built-in type's name even for a subclass
const typedArrayName = intrinsicGetter(TYPED_ARRAY_PROTOTYPE, Symbol.toStringTag)

/** @param {any} value */
function structuredClone(value, seen = new Map()) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function' || typeof value === 'symbol') throw new DOMException('The object could not be cloned.', 'DataCloneError')
    return value
  }
  if (seen.has(value)) return seen.get(value)
  /** @param {any} result */
  const remember = result => {
    seen.set(value, result)
    return result
  }
  if (value instanceof Date) return remember(new Date(value.getTime()))
  if (value instanceof RegExp) return remember(new RegExp(value.source, value.flags))
  if (value instanceof ArrayBuffer) return remember(value.slice(0))
  if (ArrayBuffer.isView(value)) {
    // Views of one buffer stay views of one cloned buffer. The built-in
    // constructors and getters keep a subclass from choosing other bytes.
    const getters = value instanceof DataView ? DATA_VIEW_GETTERS : TYPED_ARRAY_GETTERS
    const buffer = structuredClone(getters.buffer.call(value), seen)
    const byteOffset = getters.byteOffset.call(value)
    const byteLength = getters.byteLength.call(value)
    if (value instanceof DataView) return remember(new DataView(buffer, byteOffset, byteLength))
    const TypedArray = TYPED_ARRAYS[typedArrayName.call(value)]
    return remember(new TypedArray(buffer, byteOffset, byteLength / TypedArray.BYTES_PER_ELEMENT))
  }
  if (value instanceof Map) {
    const result = new Map()
    seen.set(value, result)
    for (const [key, item] of value) result.set(structuredClone(key, seen), structuredClone(item, seen))
    return result
  }
  if (value instanceof Set) {
    const result = new Set()
    seen.set(value, result)
    for (const item of value) result.add(structuredClone(item, seen))
    return result
  }
  if (value instanceof Error) {
    const result = remember(new Error(value.message))
    result.name = value.name
    result.stack = value.stack
    if ('cause' in value) result.cause = structuredClone(value.cause, seen)
    return result
  }
  const result = Array.isArray(value) ? [] : {}
  seen.set(value, result)
  for (const key of Object.keys(value)) {
    if (typeof value[key] === 'function') throw new DOMException('The object could not be cloned.', 'DataCloneError')
    // Defined, so that a field such as `__proto__` stays a field
    Object.defineProperty(result, key, { value: structuredClone(value[key], seen), writable: true, enumerable: true, configurable: true })
  }
  return result
}

const idleDeadline = Object.freeze({ didTimeout: false, timeRemaining: () => 50 })

const navigator = {
  userAgent: native.userAgent,
  language: native.languages[0] ?? 'en-US',
  languages: Object.freeze([...native.languages]),
  platform: native.platform,
  onLine: true,
  hardwareConcurrency: 2,
  maxTouchPoints: 0,
  vendor: 'Apple Computer, Inc.',
  cookieEnabled: false,
}

// The origin of the app's own files, such as its locales, which fetch reads
// from the app. The reserved .invalid domain never reaches the network.
const location = {
  href: `${APP_ORIGIN}/`,
  origin: APP_ORIGIN,
  protocol: 'https:',
  host: 'app.opentubex.invalid',
  hostname: 'app.opentubex.invalid',
  port: '',
  pathname: '/',
  search: '',
  hash: '',
  reload() {},
  assign() {},
  replace() {},
}

Object.assign(global, {
  URL,
  URLSearchParams,
  ReadableStream,
  WritableStream,
  TransformStream,
  CompressionStream,
  DecompressionStream,
  Blob,
  File,
  Headers,
  Request,
  Response,
  fetch,
  crypto,
  CryptoKey,
  Storage,
  localStorage,
  sessionStorage,
  indexedDB,
  performance,
  structuredClone,
  navigator,
  location,
  document: new Document(),
  Node,
  Element,
  HTMLElement: Element,
  HTMLVideoElement: Element,
  HTMLMediaElement: Element,
  SVGElement: Element,
  Document,
  matchMedia,
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  ResizeObserver: InertObserver,
  MutationObserver: InertObserver,
  IntersectionObserver: InertObserver,
  PerformanceObserver: InertObserver,
  requestAnimationFrame: (/** @type {(time: number) => void} */ callback) => setTimeout(() => callback(performance.now()), 16),
  cancelAnimationFrame: clearTimeout,
  requestIdleCallback: (/** @type {Function} */ callback) => setTimeout(() => callback(idleDeadline), 1),
  cancelIdleCallback: clearTimeout,
  innerWidth: 1920,
  innerHeight: 1080,
  outerWidth: 1920,
  outerHeight: 1080,
  devicePixelRatio: 1,
  screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1080, orientation: { type: 'landscape-primary', angle: 0, addEventListener() {}, removeEventListener() {} } },
  history: { state: null, length: 1, pushState() {}, replaceState() {}, back() {}, forward() {}, go() {} },
  isSecureContext: true,
})

// Shared code reaches some of these through `window` or `self`, and listens
// for window events, which the app dispatches on the global object. The global
// object is their target, as `window` is in a browser.
Object.defineProperties(global, {
  _listeners: { value: new EventTarget()._listeners },
  _remove: { value: EventTarget.prototype._remove },
})
global.addEventListener = EventTarget.prototype.addEventListener.bind(globalThis)
global.removeEventListener = EventTarget.prototype.removeEventListener.bind(globalThis)
global.dispatchEvent = EventTarget.prototype.dispatchEvent.bind(globalThis)
global.window = globalThis
global.self = globalThis
global.addEventListener('pagehide', flushIndexedDB)
