import { app } from 'electron'
import { getFixedInternalRouteTitle, getRouteDerivedTitle } from '../../internalRoutes.js'
import { buildFullPath, normalizeQuery, parseAppUrl } from '../../tabRouteParts.js'
import { getShareableRoute } from '../../localFiles.js'
import { findLastActiveTabId } from '../../lastActiveTab.js'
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
    return normalizeRoute(parseAppUrl(url))
  } catch {
    return normalizeRoute({ path: '/' })
  }
}

/**
 * `oneTimeTimestamp` is only meant to be consumed once by the page that
 * plays the video (e.g. after a SABR player reload). If it survives into a persisted tab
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
 * A tab's address as other devices get it, without what names a file of this device.
 * @param {string} url
 * @returns {string | null} null for a tab that plays a local file
 */
export function getSyncedTabUrl(url) {
  const strippedUrl = stripOneTimeTimestampFromUrl(url)
  const hashIndex = strippedUrl.indexOf('#')
  if (hashIndex === -1) return strippedUrl
  const route = getShareableRoute(strippedUrl.slice(hashIndex + 1))
  return route === null ? null : strippedUrl.slice(0, hashIndex + 1) + route
}

/**
 * The saved session as other devices get it. Tabs that play a local file stay
 * here, as do the pages of local files that a tab can go back to.
 * @template {{ tabs: { id: string, url: string, history?: NavigationHistoryEntry[], historyIndex?: number }[], activeTabId: string | null }} T
 * @param {T & { syncedActiveTabId?: string | null }} savedSession `syncedActiveTabId` is the tab that was active before one that stays here
 * @returns {T}
 */
export function toSyncedSession({ syncedActiveTabId, ...savedSession }) {
  const session = /** @type {T} */ (/** @type {unknown} */ (savedSession))
  const tabs = session.tabs.flatMap(tab => {
    const url = getSyncedTabUrl(tab.url)
    if (url === null) return []
    if (tab.history === undefined) return [{ ...tab, url }]
    const history = []
    let historyIndex = tab.historyIndex ?? 0
    for (const [index, entry] of tab.history.entries()) {
      const fullPath = getShareableRoute(entry.route.fullPath)
      if (fullPath === entry.route.fullPath) history.push(entry)
      else if (fullPath !== null) history.push({ ...entry, route: normalizeRoute(parseAppUrl(`app://bundle/#${fullPath}`)) })
      else if (index < (tab.historyIndex ?? 0)) historyIndex--
    }
    return [{ ...tab, url, history, historyIndex }]
  })
  return {
    ...session,
    tabs,
    activeTabId: findLastActiveTabId([session.activeTabId, syncedActiveTabId], tabs)
  }
}

/**
 * Whether a tab only exists on this device, so sync neither sends nor closes it.
 * @param {{ url: string, isIncognito: boolean, route?: { query?: Record<string, unknown> } }} tab
 */
export function isDeviceTab(tab) {
  return tab.isIncognito || isLiveAutoplayTab(tab) || getSyncedTabUrl(tab.url) === null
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
 * @param {object} route
 * @returns {{name: string | null, path: string, params: Record<string, string>, query: Record<string, string>, hash: string, fullPath: string}}
 */
export function normalizeRoute(route) {
  const path = normalizeRoutePath(route?.path)
  const query = normalizeQuery(route?.query)
  const hash = typeof route?.hash === 'string' ? route.hash : ''
  return {
    name: typeof route?.name === 'string' ? route.name : null,
    path,
    params: normalizeQuery(route?.params),
    query,
    hash,
    fullPath: buildFullPath(path, query, hash)
  }
}
