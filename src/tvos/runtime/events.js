// @ts-check
// DOMException, Event, EventTarget, AbortController and AbortSignal for JavaScriptCore.

const ERROR_CODES = {
  IndexSizeError: 1,
  NotFoundError: 8,
  NotSupportedError: 9,
  InvalidStateError: 11,
  SyntaxError: 12,
  InvalidAccessError: 15,
  TimeoutError: 23,
  DataCloneError: 25,
  AbortError: 20,
}

export class DOMException extends Error {
  /**
   * @param {string} [message]
   * @param {string} [name]
   */
  constructor(message = '', name = 'Error') {
    super(message)
    this.name = name
  }

  get code() {
    return ERROR_CODES[this.name] ?? 0
  }
}

export class Event {
  /**
   * @param {string} type
   * @param {{ bubbles?: boolean, cancelable?: boolean }} [init]
   */
  constructor(type, init = {}) {
    this.type = String(type)
    this.bubbles = init.bubbles === true
    this.cancelable = init.cancelable === true
    this.defaultPrevented = false
    this.timeStamp = Date.now()
    /** @type {any} */
    this.target = null
    /** @type {any} */
    this.currentTarget = null
    this._stopped = false
  }

  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true
  }

  stopPropagation() {}

  stopImmediatePropagation() {
    this._stopped = true
  }
}

export class CustomEvent extends Event {
  /**
   * @param {string} type
   * @param {{ detail?: any, bubbles?: boolean, cancelable?: boolean }} [init]
   */
  constructor(type, init = {}) {
    super(type, init)
    this.detail = init.detail ?? null
  }
}

export class EventTarget {
  constructor() {
    /** @type {Map<string, { listener: any, once: boolean }[]>} */
    this._listeners = new Map()
  }

  /**
   * @param {string} type
   * @param {any} listener
   * @param {boolean | { once?: boolean, signal?: AbortSignal }} [options]
   */
  addEventListener(type, listener, options) {
    if (!listener) return
    const once = typeof options === 'object' && options.once === true
    const signal = typeof options === 'object' ? options.signal : undefined
    if (signal?.aborted) return
    const listeners = this._listeners.get(type) ?? []
    if (listeners.some(entry => entry.listener === listener)) return
    listeners.push({ listener, once })
    this._listeners.set(type, listeners)
    signal?.addEventListener('abort', () => this.removeEventListener(type, listener), { once: true })
  }

  /**
   * @param {string} type
   * @param {any} listener
   */
  removeEventListener(type, listener) {
    const listeners = this._listeners.get(type)
    if (!listeners) return
    const index = listeners.findIndex(entry => entry.listener === listener)
    if (index !== -1) listeners.splice(index, 1)
  }

  /** @param {Event} event */
  dispatchEvent(event) {
    event.target ??= this
    event.currentTarget = this
    const handler = this[`on${event.type}`]
    const listeners = [...(this._listeners.get(event.type) ?? [])]
    if (typeof handler === 'function') listeners.unshift({ listener: handler, once: false })
    for (const entry of listeners) {
      if (entry.once) this.removeEventListener(event.type, entry.listener)
      try {
        if (typeof entry.listener === 'function') entry.listener.call(this, event)
        else entry.listener.handleEvent(event)
      } catch (error) {
        reportError(error)
      }
      if (event._stopped) break
    }
    event.currentTarget = null
    return !event.defaultPrevented
  }
}

/** @param {unknown} error */
export function reportError(error) {
  console.error(error)
}

export class AbortSignal extends EventTarget {
  constructor() {
    super()
    this.aborted = false
    /** @type {any} */
    this.reason = undefined
    /** @type {((event: Event) => void) | null} */
    this.onabort = null
  }

  throwIfAborted() {
    if (this.aborted) throw this.reason
  }

  /** @param {any} [reason] */
  static abort(reason) {
    const controller = new AbortController()
    controller.abort(reason)
    return controller.signal
  }

  /** @param {number} milliseconds */
  static timeout(milliseconds) {
    const controller = new AbortController()
    setTimeout(() => controller.abort(new DOMException('The operation timed out.', 'TimeoutError')), milliseconds)
    return controller.signal
  }

  /** @param {AbortSignal[]} signals */
  static any(signals) {
    const controller = new AbortController()
    for (const signal of signals) {
      if (signal.aborted) {
        controller.abort(signal.reason)
        break
      }
      signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true, signal: controller.signal })
    }
    return controller.signal
  }
}

export class AbortController {
  constructor() {
    this.signal = new AbortSignal()
  }

  /** @param {any} [reason] */
  abort(reason) {
    if (this.signal.aborted) return
    this.signal.aborted = true
    this.signal.reason = reason === undefined ? new DOMException('This operation was aborted', 'AbortError') : reason
    this.signal.dispatchEvent(new Event('abort'))
  }
}
