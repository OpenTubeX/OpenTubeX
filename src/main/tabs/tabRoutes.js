import { app } from 'electron'
import { getFixedInternalRouteTitle, getRouteDerivedTitle } from '../../internalRoutes.js'
import { isVideoId } from '../../sharedUtils.js'
import { TWITCH_LIVE_AUTOPLAY_QUERY } from '../../twitchUrls.js'

const MAX_PERSISTED_NAV_HISTORY_ENTRIES = 25

/**
 * @typedef {object} NavigationHistoryEntry
 * @property {ReturnType<typeof normalizeRoute>} route
 * @property {string} title
 * @property {boolean} titlePending
 * @property {{left: number, top: number}} scroll
 */

/**
 * Validate and normalize a renderer-provided or persisted back/forward
 * history so only well-formed entries reach the session store and state
 * broadcasts. Returns null when there is nothing usable to keep.
 * @param {unknown} history
 * @param {unknown} historyIndex
 * @returns {{history: NavigationHistoryEntry[], historyIndex: number} | null}
 */
export function sanitizeNavigationHistory(history, historyIndex) {
  if (!Array.isArray(history) || history.length === 0) {
    return null
  }

  const entries = history
    .filter(entry => typeof entry?.route?.path === 'string')
    .map(entry => {
      const route = normalizeRoute(entry.route)
      // `oneTimeTimestamp` must not survive persistence (see stripOneTimeTimestampFromUrl)
      if ('oneTimeTimestamp' in route.query) {
        delete route.query.oneTimeTimestamp
      }
      return {
        route: normalizeRoute(route),
        title: typeof entry.title === 'string' ? entry.title : route.fullPath,
        titlePending: entry.titlePending === true,
        scroll: {
          left: Number.isFinite(entry.scroll?.left) ? entry.scroll.left : 0,
          top: Number.isFinite(entry.scroll?.top) ? entry.scroll.top : 0
        }
      }
    })

  if (entries.length === 0) {
    return null
  }

  const removedCount = entries.length - Math.min(entries.length, MAX_PERSISTED_NAV_HISTORY_ENTRIES)
  const cappedEntries = entries.slice(-MAX_PERSISTED_NAV_HISTORY_ENTRIES)
  const index = Number.isInteger(historyIndex) ? historyIndex - removedCount : cappedEntries.length - 1

  return {
    history: cappedEntries,
    historyIndex: Math.max(0, Math.min(index, cappedEntries.length - 1))
  }
}

/**
 * @param {string} url
 * @returns {string}
 */
export function formatDefaultTabTitle(url) {
  const route = getRouteFromUrl(url)
  return getFixedInternalRouteTitle(route.path) ?? getRouteDerivedTitle(route.path) ?? route.fullPath
}

/**
 * @param {string} url
 * @returns {{name: null, path: string, params: Record<string, string>, query: Record<string, string>, hash: string, fullPath: string}}
 */
export function getRouteFromUrl(url) {
  try {
    const parsed = new URL(url)
    const rawHash = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash
    const hashUrl = new URL(rawHash || '/', 'https://opentubex.invalid')
    // Vue Router reads a bare key, such as `a` in `?a&b=1`, as null, which
    // tab routes leave out, rather than as the empty value URLSearchParams reads
    const search = hashUrl.search.slice(1).split('&').filter(part => part.includes('=')).join('&')
    return normalizeRoute({
      path: hashUrl.pathname,
      query: searchParamsToQuery(new URLSearchParams(search)),
      hash: hashUrl.hash
    })
  } catch {
    return normalizeRoute({ path: '/' })
  }
}

/**
 * `oneTimeTimestamp` is only meant to be consumed once by the Watch view
 * (e.g. after a SABR player reload). If it survives into a persisted tab
 * session, restoring the tab jumps to the stale reload position instead of
 * the newer watch progress saved in the history database.
 * @param {string} url
 * @returns {string}
 */
export function stripOneTimeTimestampFromUrl(url) {
  if (typeof url !== 'string' || !url.includes('oneTimeTimestamp=')) {
    return url
  }

  const hashIndex = url.indexOf('#')
  if (hashIndex === -1) {
    return url
  }

  const route = getRouteFromUrl(url)
  if (!('oneTimeTimestamp' in route.query)) {
    return url
  }

  delete route.query.oneTimeTimestamp
  return url.slice(0, hashIndex + 1) + normalizeRoute(route).fullPath
}

/**
 * Whether a tab plays a live stream that the app opened on its own, which the
 * user hasn't opened yet, see main/twitchLiveAutoplay.js. Saved sessions, the
 * closed tabs and other devices leave it out, as the app opens the stream
 * again while it's live.
 * @param {{ route?: { query?: Record<string, unknown> } }} tab
 */
export function isLiveAutoplayTab(tab) {
  return tab.route?.query?.[TWITCH_LIVE_AUTOPLAY_QUERY] !== undefined
}

/**
 * @param {string} url
 * @returns {string | null}
 */
export function getVideoIdFromUrl(url) {
  const parsed = URL.parse(url)
  if (parsed == null) {
    return null
  }

  const route = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash
  const appVideoId = route.match(/^\/watch\/(?<videoId>[^/?#]+)/)?.groups?.videoId
  if (isVideoId(appVideoId)) {
    return appVideoId
  }

  const directVideoId = parsed.searchParams.get('v')
  if (isVideoId(directVideoId)) {
    return directVideoId
  }

  const pathVideoId = parsed.pathname.match(/^\/(?:shorts|embed|live)\/(?<videoId>[^/?#]+)/)?.groups?.videoId
  if (isVideoId(pathVideoId)) {
    return pathVideoId
  }

  if (parsed.hostname === 'youtu.be') {
    const shortUrlVideoId = parsed.pathname.match(/^\/(?<videoId>[^/?#]+)/)?.groups?.videoId
    if (isVideoId(shortUrlVideoId)) {
      return shortUrlVideoId
    }
  }

  return null
}

/**
 * @param {string} title
 * @returns {string}
 */
export function formatWindowTitle(title) {
  return title.length > 0 ? `${title} - ${app.getName()}` : app.getName()
}

/**
 * A page without a title yet keeps the one the tab already has.
 * @param {string | undefined} currentTitle
 * @param {string} newTitle
 * @returns {string}
 */
export function resolveTabTitle(currentTitle, newTitle) {
  if (typeof newTitle !== 'string') {
    return currentTitle ?? ''
  }

  return newTitle.trim().length === 0 && currentTitle?.trim()
    ? currentTitle
    : newTitle
}
/**
 * @param {string} route
 * @returns {string}
 */
export function normalizeRoutePath(route) {
  if (typeof route !== 'string' || route.trim().length === 0) {
    return '/'
  }
  return route.startsWith('/') ? route : `/${route}`
}

/**
 * Convert URLSearchParams into a plain query object, preserving repeated keys as
 * arrays while keeping single occurrences as scalars.
 * @param {URLSearchParams} searchParams
 * @returns {Record<string, string | string[]>}
 */
function searchParamsToQuery(searchParams) {
  /** @type {Record<string, string | string[]>} */
  const query = {}
  for (const [key, value] of searchParams) {
    if (key in query) {
      const existing = query[key]
      if (Array.isArray(existing)) existing.push(value)
      else query[key] = [existing, value]
    } else {
      query[key] = value
    }
  }
  return query
}

/**
 * @param {object | undefined | null} query
 * @returns {Record<string, string | string[]>}
 */
function normalizeQuery(query) {
  if (!query || typeof query !== 'object') {
    return {}
  }

  return Object.fromEntries(
    Object.entries(query)
      .filter(([, value]) => value != null)
      .map(([key, value]) => [
        key,
        // Vue Router parses a bare key such as `a` in `?a&a=1` as a null item
        Array.isArray(value) ? value.filter(item => item != null).map(String) : String(value)
      ])
  )
}

/**
 * @param {object} route
 * @returns {{name: string | null, path: string, params: Record<string, string>, query: Record<string, string>, hash: string, fullPath: string}}
 */
export function normalizeRoute(route) {
  const path = normalizeRoutePath(route?.path)
  const query = normalizeQuery(route?.query)
  const hash = typeof route?.hash === 'string' ? route.hash : ''
  const searchParams = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      searchParams.append(key, item)
    }
  }
  const search = searchParams.toString()
  return {
    name: typeof route?.name === 'string' ? route.name : null,
    path,
    params: normalizeQuery(route?.params),
    query,
    hash,
    fullPath: `${path}${search.length > 0 ? `?${search}` : ''}${hash}`
  }
}

/**
 * @param {ReturnType<typeof normalizeRoute>} route
 * @returns {ReturnType<typeof normalizeRoute>}
 */
export function cloneRoute(route) {
  return normalizeRoute(route)
}
