// @ts-check
// A small subset of the Streams API: ReadableStream with readers, async
// iteration and pipeThrough, TransformStream, and CompressionStream and
// DecompressionStream on top of the app's native zlib.

import { native } from './native.js'

export class ReadableStream {
  /**
   * @param {{ start?: (controller: any) => any, pull?: (controller: any) => any, cancel?: (reason: any) => any }} [source]
   */
  constructor(source = {}) {
    /** @type {any[]} */
    this._queue = []
    /** @type {((result: IteratorResult<any>) => void)[]} */
    this._waiting = []
    /** @type {((error: any) => void)[]} */
    this._failing = []
    this._closed = false
    this._error = undefined
    this._failed = false
    this._source = source
    this._pulling = false
    this._pullAgain = false
    this.locked = false
    const controller = {
      enqueue: (/** @type {any} */ chunk) => {
        // A pull that was still running when the stream was canceled
        if (this._closed || this._failed) return
        const waiting = this._waiting.shift()
        this._failing.shift()
        if (waiting) waiting({ done: false, value: chunk })
        else this._queue.push(chunk)
        if (this._waiting.length > 0) this._pull()
      },
      close: () => {
        this._closed = true
        this._failing.length = 0
        for (const waiting of this._waiting.splice(0)) waiting({ done: true, value: undefined })
      },
      error: (/** @type {any} */ error) => {
        this._failed = true
        this._error = error
        this._waiting.length = 0
        for (const failing of this._failing.splice(0)) failing(error)
      },
      desiredSize: 1,
    }
    this._controller = controller
    try {
      const started = source.start?.(controller)
      if (started && typeof started.then === 'function') started.catch(controller.error)
    } catch (error) {
      controller.error(error)
    }
  }

  /** @returns {Promise<IteratorResult<any>>} */
  _read() {
    if (this._queue.length > 0) return Promise.resolve({ done: false, value: this._queue.shift() })
    if (this._failed) return Promise.reject(this._error)
    if (this._closed) return Promise.resolve({ done: true, value: undefined })
    const result = new Promise((resolve, reject) => {
      this._waiting.push(resolve)
      this._failing.push(reject)
    })
    this._pull()
    return result
  }

  /**
   * Pulls from the source, one pull at a time, while reads wait for chunks. As
   * in the spec, it pulls again only when a read or chunk arrived during the
   * last pull, so a source that returns before its data is ready gets no
   * busy loop of pulls.
   */
  _pull() {
    if (!this._source.pull) return
    if (this._pulling) {
      this._pullAgain = true
      return
    }
    this._pulling = true
    this._pullAgain = false
    Promise.resolve()
      .then(() => this._source.pull?.(this._controller))
      .catch(error => this._controller.error(error))
      .finally(() => {
        this._pulling = false
        if (this._pullAgain && this._waiting.length > 0 && !this._closed && !this._failed) this._pull()
      })
  }

  getReader() {
    if (this.locked) throw new TypeError('The stream is locked')
    this.locked = true
    return {
      read: () => this._read(),
      cancel: (/** @type {any} */ reason) => this.cancel(reason),
      releaseLock: () => { this.locked = false },
      closed: Promise.resolve(undefined),
    }
  }

  /** @param {any} [reason] */
  async cancel(reason) {
    this._closed = true
    this._queue.length = 0
    this._failing.length = 0
    for (const waiting of this._waiting.splice(0)) waiting({ done: true, value: undefined })
    await this._source.cancel?.(reason)
  }

  /** @param {{ writable: any, readable: ReadableStream }} transform */
  pipeThrough(transform) {
    const reader = this.getReader()
    const writer = transform.writable.getWriter()
    ;(async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          await writer.write(value)
        }
        await writer.close()
      } catch (error) {
        await writer.abort(error)
      }
    })()
    return transform.readable
  }

  /** @param {any} writable */
  async pipeTo(writable) {
    const reader = this.getReader()
    const writer = writable.getWriter()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      await writer.write(value)
    }
    await writer.close()
  }

  async * [Symbol.asyncIterator]() {
    const reader = this.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return
        yield value
      }
    } finally {
      reader.releaseLock()
    }
  }

  /** @param {Uint8Array} bytes */
  static _fromBytes(bytes) {
    return new ReadableStream({
      start(controller) {
        if (bytes.length > 0) controller.enqueue(bytes)
        controller.close()
      }
    })
  }
}

/**
 * Reads every chunk of a stream of bytes into one array.
 * @param {ReadableStream} stream
 */
export async function readAllBytes(stream) {
  /** @type {Uint8Array[]} */
  const chunks = []
  let length = 0
  for await (const chunk of stream) {
    const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk)
    chunks.push(bytes)
    length += bytes.length
  }
  const result = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.length
  }
  return result
}

export class WritableStream {
  /** @param {{ write?: (chunk: any) => any, close?: () => any, abort?: (reason: any) => any }} [sink] */
  constructor(sink = {}) {
    this._sink = sink
    this.locked = false
  }

  getWriter() {
    this.locked = true
    return {
      write: async (/** @type {any} */ chunk) => { await this._sink.write?.(chunk) },
      close: async () => { await this._sink.close?.() },
      abort: async (/** @type {any} */ reason) => { await this._sink.abort?.(reason) },
      releaseLock: () => { this.locked = false },
      ready: Promise.resolve(undefined),
      closed: Promise.resolve(undefined),
    }
  }
}

export class TransformStream {
  /** @param {{ transform?: (chunk: any, controller: any) => any, flush?: (controller: any) => any }} [transformer] */
  constructor(transformer = {}) {
    /** @type {any} */
    let readableController
    this.readable = new ReadableStream({ start(controller) { readableController = controller } })
    this.writable = new WritableStream({
      write: chunk => transformer.transform
        ? transformer.transform(chunk, readableController)
        : readableController.enqueue(chunk),
      close: async () => {
        await transformer.flush?.(readableController)
        readableController.close()
      },
      abort: reason => readableController.error(reason),
    })
  }
}

const FORMATS = new Set(['gzip', 'deflate', 'deflate-raw'])

/**
 * @param {string} format
 * @param {boolean} compress
 */
function compressionTransformer(format, compress) {
  if (!FORMATS.has(format)) throw new TypeError(`Unsupported compression format: ${format}`)
  /** @type {Uint8Array[]} */
  const chunks = []
  return {
    transform(/** @type {any} */ chunk) {
      chunks.push(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk.buffer ?? chunk, chunk.byteOffset ?? 0, chunk.byteLength))
    },
    flush(/** @type {any} */ controller) {
      const length = chunks.reduce((total, chunk) => total + chunk.length, 0)
      const input = new Uint8Array(length)
      let offset = 0
      for (const chunk of chunks) {
        input.set(chunk, offset)
        offset += chunk.length
      }
      controller.enqueue(native.transformCompression(format, compress, input))
    }
  }
}

export class CompressionStream extends TransformStream {
  /** @param {string} format */
  constructor(format) {
    super(compressionTransformer(format, true))
  }
}

export class DecompressionStream extends TransformStream {
  /** @param {string} format */
  constructor(format) {
    super(compressionTransformer(format, false))
  }
}
