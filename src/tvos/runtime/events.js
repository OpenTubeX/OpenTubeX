// @ts-check
// DOMException, Event, EventTarget, AbortController and AbortSignal for JavaScriptCore.

const ERROR_CODES = {
  IndexSizeError: 1,
  HierarchyRequestError: 3,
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

/** @typedef {{ listener: any, once: boolean, removed: boolean, detach?: () => void }} Registration */

export class EventTarget {
  constructor() {
    /** @type {Map<string, Registration[]>} */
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
    /** @type {Registration} */
    const entry = { listener, once, removed: false }
    listeners.push(entry)
    this._listeners.set(type, listeners)
    if (signal) {
      // The signal removes this registration, not a later one of the same
      // listener, before any abort listener runs.
      entry.detach = signal._addAlgorithm(() => this._remove(type, entry))
    }
  }

  /**
   * @param {string} type
   * @param {any} listener
   */
  removeEventListener(type, listener) {
    const entry = this._listeners.get(type)?.find(entry => entry.listener === listener)
    if (entry) this._remove(type, entry)
  }

  /**
   * @param {string} type
   * @param {Registration} entry
   */
  _remove(type, entry) {
    const listeners = this._listeners.get(type)
    const index = listeners ? listeners.indexOf(entry) : -1
    if (index === -1) return
    listeners?.splice(index, 1)
    entry.removed = true
    entry.detach?.()
  }

  /** @param {Event} event */
  dispatchEvent(event) {
    event.target ??= this
    event.currentTarget = this
    const handler = this[`on${event.type}`]
    const listeners = [...(this._listeners.get(event.type) ?? [])]
    if (typeof handler === 'function') listeners.unshift({ listener: handler, once: false, removed: false })
    for (const entry of listeners) {
      // Removed by an earlier listener of this dispatch
      if (entry.removed) continue
      if (entry.once) this._remove(event.type, entry)
      try {
        if (typeof entry.listener === 'function') entry.listener.call(this, event)
        else entry.listener.handleEvent(event)
      } catch (error) {
        reportError(error)
      }
      if (event._stopped) break
    }
    event.currentTarget = null
    event._stopped = false
    return !event.defaultPrevented
  }
}

/** @param {unknown} error */
export function reportError(error) {
  try {
    console.error(error)
  } catch {
    // A listener's error never stops the dispatch to the next one.
  }
}

export class AbortSignal extends EventTarget {
  constructor() {
    super()
    this.aborted = false
    /** @type {any} */
    this.reason = undefined
    /** @type {((event: Event) => void) | null} */
    this.onabort = null
    /**
     * The signals of `AbortSignal.any` that this one aborts
     * @type {Set<AbortSignal>}
     */
    this._dependents = new Set()
    /**
     * The signals this one depends on, when it comes from `AbortSignal.any`
     * @type {AbortSignal[]}
     */
    this._sources = []
    /**
     * Internal abort steps, which run before the public abort event
     * @type {Set<() => void>}
     */
    this._algorithms = new Set()
  }

  /**
   * Runs `algorithm` when this signal aborts, before its abort listeners.
   * @param {() => void} algorithm
   * @returns {() => void} Removes the algorithm.
   */
  _addAlgorithm(algorithm) {
    if (this.aborted) return () => {}
    this._algorithms.add(algorithm)
    return () => this._algorithms.delete(algorithm)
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
    signals = [...signals]
    const signal = new AbortSignal()
    const aborted = signals.find(source => source.aborted)
    if (aborted) {
      signal.aborted = true
      signal.reason = aborted.reason
      return signal
    }
    // Like the spec, depend on the original signals, so that no listener of an
    // intermediate signal can keep the abort from arriving.
    for (const source of signals.flatMap(source => source._sources.length > 0 ? source._sources : [source])) {
      if (signal._sources.includes(source)) continue
      signal._sources.push(source)
      source._dependents.add(signal)
    }
    return signal
  }

  /** @param {any} reason */
  _abort(reason) {
    if (this.aborted) return
    const signals = [this, ...this._dependents].filter(signal => !signal.aborted)
    // Every dependent signal is aborted before any listener runs.
    for (const signal of signals) {
      signal.aborted = true
      signal.reason = reason
      for (const source of signal._sources) source._dependents.delete(signal)
      signal._sources = []
    }
    this._dependents.clear()
    for (const signal of signals) {
      const algorithms = [...signal._algorithms]
      signal._algorithms.clear()
      for (const algorithm of algorithms) {
        try {
          algorithm()
        } catch (error) {
          reportError(error)
        }
      }
      signal.dispatchEvent(new Event('abort'))
    }
  }
}

export class AbortController {
  constructor() {
    this.signal = new AbortSignal()
  }

  /** @param {any} [reason] */
  abort(reason) {
    this.signal._abort(reason === undefined ? new DOMException('This operation was aborted', 'AbortError') : reason)
  }
}
