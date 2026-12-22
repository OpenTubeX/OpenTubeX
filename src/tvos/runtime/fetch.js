// @ts-check
// fetch, Headers, Request, Response and Blob on top of the app's native HTTP
// client, see `native.js`.

import { native } from './native.js'
import { TextDecoder, TextEncoder } from './encoding.js'
import { ReadableStream, readAllBytes } from './streams.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** @param {any} value */
function isBufferSource(value) {
  return value instanceof ArrayBuffer || ArrayBuffer.isView(value)
}

/** @param {ArrayBuffer | ArrayBufferView} value */
function toBytes(value) {
  if (value instanceof Uint8Array) return value
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  return new Uint8Array(value)
}

export class Headers {
  /** @param {any} [init] */
  constructor(init) {
    /** @type {Map<string, string[]>} */
    this._values = new Map()
    if (init instanceof Headers) {
      for (const [name, value] of init) this.append(name, value)
    } else if (init && typeof init[Symbol.iterator] === 'function') {
      // Pairs, such as an array or a Map
      for (const [name, value] of init) this.append(name, value)
    } else if (init && typeof init === 'object') {
      for (const name of Object.keys(init)) this.append(name, init[name])
    }
  }

  /**
   * @param {string} name
   * @param {string} value
   */
  append(name, value) {
    const key = String(name).toLowerCase()
    const values = this._values.get(key) ?? []
    values.push(String(value))
    this._values.set(key, values)
  }

  /**
   * @param {string} name
   * @param {string} value
   */
  set(name, value) {
    this._values.set(String(name).toLowerCase(), [String(value)])
  }

  /** @param {string} name */
  get(name) {
    const values = this._values.get(String(name).toLowerCase())
    return values ? values.join(', ') : null
  }

  getSetCookie() {
    return [...(this._values.get('set-cookie') ?? [])]
  }

  /** @param {string} name */
  has(name) {
    return this._values.has(String(name).toLowerCase())
  }

  /** @param {string} name */
  delete(name) {
    this._values.delete(String(name).toLowerCase())
  }

  /** @param {(value: string, name: string, headers: Headers) => void} callback */
  forEach(callback, thisArg) {
    for (const [name, value] of this) callback.call(thisArg, value, name, this)
  }

  * entries() {
    for (const name of [...this._values.keys()].sort()) {
      // Deleted by a forEach callback after the traversal started
      if (!this._values.has(name)) continue
      if (name === 'set-cookie') {
        for (const value of this._values.get(name) ?? []) yield [name, value]
      } else {
        yield [name, /** @type {string} */ (this.get(name))]
      }
    }
  }

  * keys() {
    for (const [name] of this.entries()) yield name
  }

  * values() {
    for (const [, value] of this.entries()) yield value
  }

  [Symbol.iterator]() {
    return this.entries()
  }
}

export class Blob {
  /**
   * @param {any[]} [parts]
   * @param {{ type?: string }} [options]
   */
  constructor(parts = [], options = {}) {
    const chunks = parts.map(part => {
      if (part instanceof Blob) return part._bytes
      if (isBufferSource(part)) return toBytes(part)
      return encoder.encode(String(part))
    })
    const size = chunks.reduce((total, chunk) => total + chunk.length, 0)
    this._bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      this._bytes.set(chunk, offset)
      offset += chunk.length
    }
    this.type = options.type ? String(options.type).toLowerCase() : ''
  }

  get size() {
    return this._bytes.length
  }

  /**
   * @param {number} [start]
   * @param {number} [end]
   * @param {string} [type]
   */
  slice(start, end, type) {
    return new Blob([this._bytes.slice(start, end)], { type })
  }

  async arrayBuffer() {
    return this._bytes.slice().buffer
  }

  async bytes() {
    return this._bytes.slice()
  }

  async text() {
    return decoder.decode(this._bytes)
  }

  stream() {
    return ReadableStream._fromBytes(this._bytes.slice())
  }
}

export class File extends Blob {
  /**
   * @param {any[]} parts
   * @param {string} name
   * @param {{ type?: string, lastModified?: number }} [options]
   */
  constructor(parts, name, options = {}) {
    super(parts, options)
    this.name = String(name)
    this.lastModified = options.lastModified ?? Date.now()
  }
}

/**
 * The bytes of a body, or for a stream, a function that starts reading them the
 * first time it is called and returns the same promise every time.
 * @typedef {Uint8Array | Promise<Uint8Array> | (() => Promise<Uint8Array>) | null} BodySource
 */

/**
 * @param {any} body
 * @returns {{ bytes: BodySource, type: string | null }}
 */
function extractBody(body) {
  if (body === undefined || body === null) return { bytes: null, type: null }
  if (body instanceof ReadableStream) {
    /** @type {Promise<Uint8Array> | undefined} */
    let read
    return { bytes: () => (read ??= readAllBytes(body)), type: null }
  }
  if (typeof body === 'string') return { bytes: encoder.encode(body), type: 'text/plain;charset=UTF-8' }
  if (body instanceof URLSearchParams) return { bytes: encoder.encode(body.toString()), type: 'application/x-www-form-urlencoded;charset=UTF-8' }
  if (body instanceof Blob) return { bytes: body._bytes, type: body.type || null }
  // A copy, so later changes to the caller's buffer change neither the request nor the response
  if (isBufferSource(body)) return { bytes: toBytes(body).slice(), type: null }
  return { bytes: encoder.encode(String(body)), type: 'text/plain;charset=UTF-8' }
}

class Body {
  /** @param {BodySource} bytes */
  constructor(bytes) {
    /** @type {BodySource} */
    this._source = bytes
    this.bodyUsed = false
    /** @type {ReadableStream | undefined} */
    this._streamed = undefined
  }

  /**
   * The bytes of the body. A streamed body is read only once something needs them.
   * @returns {Uint8Array | Promise<Uint8Array> | null}
   */
  get _bytes() {
    return typeof this._source === 'function' ? this._source() : this._source
  }

  /** @param {Uint8Array | Promise<Uint8Array> | null} bytes */
  set _bytes(bytes) {
    this._source = bytes
  }

  get body() {
    if (this._bytes === null) return null
    const body = this
    this._streamed ??= new ReadableStream({
      // Reading the stream uses up the body, as text() and the other methods do.
      async pull(controller) {
        if (body.bodyUsed) {
          controller.error(new TypeError('Body has already been consumed'))
          return
        }
        body.bodyUsed = true
        const value = await body._bytes
        // A copy, as clones share the bytes
        if (value && value.length > 0) controller.enqueue(value.slice())
        controller.close()
      }
    })
    return this._streamed
  }

  /** @returns {Promise<Uint8Array>} */
  _consume() {
    // Nothing to use up
    if (this._source === null) return Promise.resolve(new Uint8Array(0))
    if (this.bodyUsed || this._streamed?.locked) return Promise.reject(new TypeError('Body has already been consumed'))
    this.bodyUsed = true
    return Promise.resolve(this._bytes ?? new Uint8Array(0))
  }

  async arrayBuffer() {
    // A copy, as clones share the bytes
    return (await this._consume()).slice().buffer
  }

  async bytes() {
    return (await this._consume()).slice()
  }

  async text() {
    return decoder.decode(await this._consume())
  }

  async json() {
    return JSON.parse(await this.text())
  }

  async blob() {
    const bytes = await this._consume()
    // @ts-ignore Request and Response have headers
    return new Blob([bytes], { type: this.headers.get('content-type') ?? '' })
  }
}

/**
 * Stops reading a streamed request body once no request that shares it is left.
 * @param {Request} request
 * @param {any} reason
 */
function stopStreamSource(request, reason) {
  const source = request._streamSource
  if (!source?.requests.delete(request) || source.requests.size > 0) return
  source.stream.cancel(reason).catch(() => {})
}

/** Marks the init of a clone, which shares the body instead of taking it over */
const CLONE = Symbol('clone')

export class Request extends Body {
  /**
   * @param {any} input
   * @param {any} [init]
   */
  constructor(input, init = {}) {
    const source = input instanceof Request ? input : null
    const url = source ? source.url : new URL(String(input), APP_ORIGIN).href
    const method = String(init.method ?? source?.method ?? 'GET').toUpperCase()
    // A null body, like an omitted one, keeps the body of the source request.
    const inherits = init.body == null && source !== null && source._source !== null
    if (inherits && (source.bodyUsed || source._streamed?.locked)) throw new TypeError('Body has already been consumed')
    const { bytes, type } = inherits ? { bytes: source._source, type: null } : extractBody(init.body)
    if (bytes !== null && (method === 'GET' || method === 'HEAD')) throw new TypeError(`A ${method} request cannot have a body`)
    super(bytes)
    this.url = url
    this.method = method
    this.headers = new Headers(init.headers ?? source?.headers)
    if (type && !this.headers.has('content-type')) this.headers.set('content-type', type)
    // An explicit null drops the signal of the source request.
    this.signal = init.signal !== undefined ? init.signal : source?.signal ?? null
    /**
     * The stream the body is read from, if any, and the requests that share it,
     * as clones do. The stream stops only once every one of them was aborted.
     * @type {{ stream: ReadableStream, requests: Set<Request> } | null}
     */
    this._streamSource = inherits
      ? source._streamSource
      : init.body instanceof ReadableStream ? { stream: init.body, requests: new Set() } : null
    this._streamSource?.requests.add(this)
    // A request made from another one takes over its body, which leaves the
    // source unusable; clone() shares it.
    if (inherits && init[CLONE] !== true) {
      source.bodyUsed = true
      this._streamSource?.requests.delete(source)
    }
    this.credentials = init.credentials ?? source?.credentials ?? 'same-origin'
    this.redirect = init.redirect ?? source?.redirect ?? 'follow'
    this.cache = init.cache ?? source?.cache ?? 'default'
    this.mode = init.mode ?? source?.mode ?? 'cors'
    this.referrer = init.referrer ?? source?.referrer ?? ''
    this.keepalive = init.keepalive === true
  }

  clone() {
    return new Request(this, { [CLONE]: true })
  }
}

export class Response extends Body {
  /**
   * @param {any} [body]
   * @param {{ status?: number, statusText?: string, headers?: any }} [init]
   */
  constructor(body = null, init = {}) {
    const { bytes, type } = extractBody(body)
    super(bytes)
    this.status = init.status ?? 200
    this.statusText = init.statusText ?? ''
    this.headers = new Headers(init.headers)
    if (type && !this.headers.has('content-type')) this.headers.set('content-type', type)
    this.url = ''
    this.redirected = false
    this.type = 'basic'
  }

  get ok() {
    return this.status >= 200 && this.status < 300
  }

  clone() {
    if (this.bodyUsed || this._streamed?.locked) throw new TypeError('Response body is already used')
    const response = new Response(null, { status: this.status, statusText: this.statusText, headers: this.headers })
    response._source = this._source
    response.url = this.url
    response.redirected = this.redirected
    response.type = this.type
    return response
  }

  static error() {
    const response = new Response(null, { status: 0 })
    response.type = 'error'
    return response
  }

  /**
   * @param {any} data
   * @param {{ status?: number, statusText?: string, headers?: any }} [init]
   */
  static json(data, init = {}) {
    const headers = new Headers(init.headers)
    if (!headers.has('content-type')) headers.set('content-type', 'application/json')
    const json = JSON.stringify(data)
    if (json === undefined) throw new TypeError('The value cannot be serialized to JSON')
    return new Response(json, { ...init, headers })
  }

  /**
   * @param {string} url
   * @param {number} [status]
   */
  static redirect(url, status = 302) {
    return new Response(null, { status, headers: { location: String(url) } })
  }
}

let nextRequestId = 1

/** The origin of the app's own files, see `location` in index.js. */
export const APP_ORIGIN = 'https://app.opentubex.invalid'

/** @param {Request} request */
function readAppFile(request) {
  const { pathname } = new URL(request.url)
  const path = decodeURIComponent(pathname).replace(/^\/static\//, '')
  const contents = /^\/static\//.test(pathname) && !path.split('/').includes('..') ? native.readResource(path) : null
  // A HEAD response has no body.
  const head = request.method === 'HEAD'
  if (contents === null) return new Response(head ? null : 'Not found', { status: 404 })
  const response = new Response(head ? null : contents, {
    status: 200,
    headers: { 'content-type': path.endsWith('.json') ? 'application/json' : 'text/plain' }
  })
  response.url = request.url
  return response
}

/**
 * @param {any} input
 * @param {any} [init]
 * @returns {Promise<Response>}
 */
export function fetch(input, init) {
  let request
  try {
    request = new Request(input, init)
  } catch (error) {
    return Promise.reject(error)
  }
  const signal = request.signal
  if (signal?.aborted) {
    stopStreamSource(request, signal.reason)
    return Promise.reject(signal.reason)
  }
  const { protocol, origin } = new URL(request.url)
  if (origin === APP_ORIGIN) {
    try {
      return Promise.resolve(readAppFile(request))
    } catch (error) {
      return Promise.reject(new TypeError('The app file could not be read', { cause: error }))
    }
  }
  if (protocol !== 'https:' && protocol !== 'http:') {
    return Promise.reject(new TypeError(`fetch does not support ${protocol} URLs`))
  }

  return new Promise((resolve, reject) => {
    const id = nextRequestId++
    let settled = false
    let started = false
    /** @returns {boolean} whether this call settled the request */
    const settle = () => {
      if (settled) return false
      settled = true
      detach?.()
      return true
    }
    // An internal abort step, so that no abort listener can keep it from running
    const detach = signal?._addAlgorithm(() => {
      if (!settle()) return
      if (started) native.cancelRequest(id)
      else stopStreamSource(request, signal?.reason)
      reject(signal?.reason)
    })

    Promise.resolve(request._bytes).then(body => {
      // Aborted while the request body was read
      if (settled) return
      started = true
      native.request({
        id,
        method: request.method,
        url: request.url,
        headers: [...request.headers],
        // Cookies are never stored or sent unless the caller sets them itself.
        redirect: request.redirect,
      }, body, (error, head, responseBody) => {
        if (!settle()) return
        if (error) {
          reject(new TypeError(String(error), { cause: error }))
          return
        }
        const response = new Response(null, {
          status: head.status,
          statusText: head.statusText ?? '',
          headers: head.headers,
        })
        // The host's buffer belongs to the response alone, so it needs no copy.
        const nullBody = request.method === 'HEAD' || [101, 103, 204, 205, 304].includes(head.status)
        if (!nullBody) response._bytes = responseBody
        response.url = head.url
        response.redirected = head.redirected === true
        resolve(response)
      })
    }, error => {
      if (settle()) reject(error)
    })
  })
}
