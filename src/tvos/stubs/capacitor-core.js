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
  if (name === 'IOSHttp') return IOSHttp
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
}

/**
 * The iOS app's plugin for API requests, for `capacitor-http.js`, which follows
 * the redirects itself. The core only asks for text.
 */
const IOSHttp = {
  /** @param {any} options */
  request: ({ requestId, method, url, headers, data, connectTimeout }) => new Promise((resolve, reject) => {
    native.request({
      id: requestId,
      method,
      url,
      headers: Object.entries(headers),
      redirect: 'manual',
      timeout: connectTimeout,
    }, data === undefined ? null : native.encodeUtf8(data), (error, head, body) => {
      if (error) reject(new CapacitorException(error))
      else resolve({ status: head.status, headers: Object.fromEntries(head.headers), url: head.url, data: native.decodeUtf8(body, false) })
    })
  }),
  /** @param {{ requestId: string }} options */
  abort: async ({ requestId }) => native.cancelRequest(requestId),
}

// Only the interface's images use it.
export const CapacitorHttp = {}

// Plugins' web implementations extend this, and registerPlugin never loads them.
export class WebPlugin {}

export const SystemBars = registerPlugin('SystemBars')
export const SystemBarType = Object.freeze({ StatusBar: 'StatusBar', NavigationBar: 'NavigationBar' })
export const SystemBarsStyle = Object.freeze({ Dark: 'DARK', Light: 'LIGHT', Default: 'DEFAULT' })

// Imported by the Filesystem plugin's web implementation.
export function buildRequestInit() {}
