// @ts-check
// Installs the globals that modules can use while they load, before index.js
// imports the rest, such as whatwg-url, which encodes text when it loads.

import { native } from './native.js'
import { TextDecoder, TextEncoder, atob, btoa } from './encoding.js'
import { AbortController, AbortSignal, CustomEvent, DOMException, Event, EventTarget, reportError } from './events.js'
import { clearInterval, clearTimeout, queueMicrotask, setInterval, setTimeout } from './timers.js'

const global = /** @type {any} */ (globalThis)

/**
 * @param {unknown} value
 * @param {Set<unknown>} [errors] the errors of the cause chain so far, which may loop
 */
function format(value, errors = new Set()) {
  if (typeof value === 'string') return value
  if (value instanceof Error) {
    if (errors.has(value)) return '[Circular cause]'
    errors.add(value)
    return `${value.name}: ${value.message}${value.stack ? `\n${value.stack}` : ''}${value.cause ? `\nCaused by: ${format(value.cause, errors)}` : ''}`
  }
  try {
    return JSON.stringify(value, (key, item) => typeof item === 'bigint' ? `${item}n` : item) ?? String(value)
  } catch {
    return String(value)
  }
}

/** @param {string} level */
function logger(level) {
  return (/** @type {unknown[]} */ ...values) => native.log(level, values.map(value => format(value)).join(' '))
}

const counters = new Map()
const timings = new Map()
const console = {
  log: logger('log'),
  info: logger('info'),
  debug: logger('debug'),
  warn: logger('warn'),
  error: logger('error'),
  trace: logger('debug'),
  group: logger('log'),
  groupCollapsed: logger('log'),
  groupEnd() {},
  table: logger('log'),
  dir: logger('log'),
  assert(/** @type {unknown} */ condition, /** @type {unknown[]} */ ...values) {
    if (!condition) native.log('error', `Assertion failed: ${values.map(value => format(value)).join(' ')}`)
  },
  count(label = 'default') {
    counters.set(label, (counters.get(label) ?? 0) + 1)
    native.log('log', `${label}: ${counters.get(label)}`)
  },
  time(label = 'default') {
    timings.set(label, Date.now())
  },
  timeEnd(label = 'default') {
    native.log('log', `${label}: ${Date.now() - (timings.get(label) ?? Date.now())} ms`)
    timings.delete(label)
  },
}

// JSContext has no SharedArrayBuffer. Libraries check values against it.
global.SharedArrayBuffer ??= class SharedArrayBuffer {
  get byteLength() { return 0 }
  get growable() { return false }
  get maxByteLength() { return 0 }
}

Object.assign(global, {
  console,
  TextEncoder,
  TextDecoder,
  atob,
  btoa,
  DOMException,
  Event,
  CustomEvent,
  EventTarget,
  AbortController,
  AbortSignal,
  reportError,
  setTimeout,
  setInterval,
  clearTimeout,
  clearInterval,
  queueMicrotask,
})
