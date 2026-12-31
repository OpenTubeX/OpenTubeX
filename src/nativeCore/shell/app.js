// @ts-check
// What the core asks of the app that shows it. Events go one way; requests
// come back through `respondToCore`, so shared code can await them.
import { emit } from '../transport.js'

let nextRequest = 1
/** @type {Map<number, { resolve: (value: any) => void, reject: (error: Error) => void }>} */
const requests = new Map()

/**
 * @param {string} kind such as `tabs.create`, see CoreRequests.kt
 * @param {object} [data]
 * @returns {Promise<any>}
 */
export function askApp(kind, data = {}) {
  const id = nextRequest++
  return new Promise((resolve, reject) => {
    requests.set(id, { resolve, reject })
    emit('appRequest', { id, kind, data })
  })
}

/** @param {{ id: number, result?: any, error?: string }} response */
export function respondToCore({ id, result, error }) {
  const request = requests.get(id)
  requests.delete(id)
  if (error === undefined || error === null) request?.resolve(result ?? null)
  else request?.reject(new Error(error))
}

/**
 * Opens a page of the app.
 * @param {{ path: string, query?: object, title?: string, newTab?: boolean, makeActive?: boolean, lazyLoad?: boolean, incognito?: boolean, thumbnail?: string | null, replace?: boolean, tabId?: string | null }} page
 * @returns {Promise<string | null>} the tab it opened in, or null when it opened nowhere
 */
export function openPage(page) {
  const { path, query, ...options } = page
  return askApp('tabs.open', { route: buildRoute(path, query), ...options })
}

/**
 * The route string of a page, as saved and synced tabs hold it.
 * @param {string} path
 * @param {Record<string, any>} [query]
 */
export function buildRoute(path, query) {
  const search = new URLSearchParams()
  for (const [name, value] of Object.entries(query ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== null && item !== undefined) search.append(name, String(item))
    }
  }
  const text = search.toString()
  return `${path.startsWith('/') ? path : `/${path}`}${text ? `${path.includes('?') ? '&' : '?'}${text}` : ''}`
}

/**
 * Icons cross as `fas` names without their prefix, and as `prefix:name` otherwise.
 * @param {unknown} icon
 * @returns {string | null}
 */
export function iconName(icon) {
  if (typeof icon === 'string') return icon
  if (!Array.isArray(icon)) return null
  const [prefix, name] = icon
  return prefix === 'fas' ? name : `${prefix}:${name}`
}
