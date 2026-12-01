// @ts-check
// Stands in for @capacitor/core. The tvOS core runs the iOS app's code paths,
// and the app implements their plugins natively, see
// tvos/OpenTubeX/Core/NativePlugins.swift. Methods the app lacks reject with
// Capacitor's UNIMPLEMENTED code, which shared code already handles.

import { native } from '../runtime/native.js'

export const ExceptionCode = Object.freeze({
  Unimplemented: 'UNIMPLEMENTED',
  Unavailable: 'UNAVAILABLE',
})

export class CapacitorException extends Error {
  /**
   * @param {string} message
   * @param {string} [code]
   * @param {unknown} [data]
   */
  constructor(message, code, data) {
    super(message)
    this.message = message
    this.code = code
    this.data = data
  }
}

/**
 * @param {string} plugin
 * @param {string} method
 * @param {unknown} options
 */
function callPlugin(plugin, method, options) {
  return new Promise((resolve, reject) => {
    native.callPlugin(plugin, method, JSON.stringify(options ?? {}), (error, result) => {
      if (error) {
        const { message, code, data } = JSON.parse(error)
        reject(new CapacitorException(message, code, data))
      } else {
        resolve(result ? JSON.parse(result) : undefined)
      }
    })
  })
}

/** @type {Map<string, Set<Function>>} */
const listeners = new Map()

/**
 * Called by the app for plugin events.
 * @param {string} plugin
 * @param {string} event
 * @param {string} data JSON
 */
globalThis.__opentubexPluginEvent = (plugin, event, data) => {
  for (const listener of listeners.get(`${plugin}.${event}`) ?? []) {
    try {
      listener(JSON.parse(data))
    } catch (error) {
      console.error(error)
    }
  }
}

/**
 * @param {string} name
 * @param {object} [_implementations]
 * @returns {any}
 */
export function registerPlugin(name, _implementations) {
  return new Proxy({}, {
    get(target, property) {
      if (typeof property === 'symbol' || property === 'then') return undefined
      if (property === 'addListener') {
        return async (/** @type {string} */ event, /** @type {Function} */ listener) => {
          const key = `${name}.${event}`
          if (!listeners.has(key)) listeners.set(key, new Set())
          listeners.get(key)?.add(listener)
          return { remove: async () => { listeners.get(key)?.delete(listener) } }
        }
      }
      if (property === 'removeAllListeners') {
        return async () => {
          for (const key of [...listeners.keys()]) if (key.startsWith(`${name}.`)) listeners.delete(key)
        }
      }
      return (/** @type {unknown} */ options) => callPlugin(name, property, options)
    }
  })
}

export const Capacitor = {
  getPlatform: () => 'ios',
  isNativePlatform: () => true,
  /** @param {string} name */
  isPluginAvailable: name => native.hasPlugin(name),
  /** @param {string} path */
  convertFileSrc: path => path,
  Plugins: {},
}

const Http = registerPlugin('IOSHttp')

export const CapacitorHttp = {
  /** @param {any} options */
  request: options => Http.request({ ...options, requestId: crypto.randomUUID() }),
}

export const CapacitorCookies = {
  getCookies: async () => ({}),
  setCookie: async () => {},
  deleteCookie: async () => {},
  clearCookies: async () => {},
  clearAllCookies: async () => {},
}

export class WebPlugin {
  constructor() {
    /** @type {Record<string, Function[]>} */
    this.listeners = {}
  }

  /**
   * @param {string} event
   * @param {Function} listener
   */
  async addListener(event, listener) {
    (this.listeners[event] ??= []).push(listener)
    return { remove: async () => { this.listeners[event] = this.listeners[event].filter(item => item !== listener) } }
  }

  async removeAllListeners() {
    this.listeners = {}
  }

  /**
   * @param {string} event
   * @param {unknown} data
   */
  notifyListeners(event, data) {
    for (const listener of this.listeners[event] ?? []) listener(data)
  }

  /** @param {string} [message] */
  unimplemented(message = 'not implemented') {
    return new CapacitorException(message, ExceptionCode.Unimplemented)
  }

  /** @param {string} [message] */
  unavailable(message = 'not available') {
    return new CapacitorException(message, ExceptionCode.Unavailable)
  }
}

export const SystemBars = registerPlugin('SystemBars')
export const SystemBarType = Object.freeze({ StatusBar: 'StatusBar', NavigationBar: 'NavigationBar' })
export const SystemBarsStyle = Object.freeze({ Dark: 'DARK', Light: 'LIGHT', Default: 'DEFAULT' })
export const WebView = registerPlugin('WebView')

/** @param {any} options */
export function buildRequestInit(options) {
  return { method: options.method ?? 'GET', headers: options.headers, body: options.data }
}
