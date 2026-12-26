// Route snapshots for tab state. The main process validates untrusted routes
// separately and more strictly in src/main/tabs/tabRoutes.js.

import { buildFullPath, normalizeQuery } from '../../tabRouteParts.js'

export const MAX_LOGICAL_HISTORY_ENTRIES = 100

export function normalizeRoute(route) {
  const path = typeof route?.path === 'string' && route.path.length > 0
    ? route.path
    : '/'
  const query = normalizeQuery(route?.query)
  const hash = typeof route?.hash === 'string' ? route.hash : ''
  const fullPath = typeof route?.fullPath === 'string' && route.fullPath.length > 0
    ? route.fullPath
    : buildFullPath(path, query, hash)

  return {
    name: typeof route?.name === 'string' ? route.name : null,
    path: path.startsWith('/') ? path : `/${path}`,
    params: normalizeQuery(route?.params),
    query,
    hash,
    fullPath
  }
}

export function normalizeHistoryEntry(entry) {
  return {
    route: normalizeRoute(entry?.route),
    title: typeof entry?.title === 'string' ? entry.title : entry?.route?.fullPath || '/',
    titlePending: entry?.titlePending === true,
    scroll: normalizeScroll(entry?.scroll)
  }
}

export function normalizeScroll(scroll) {
  return {
    left: Number.isFinite(scroll?.left) ? scroll.left : 0,
    top: Number.isFinite(scroll?.top) ? scroll.top : 0
  }
}

/**
 * @param {string} fullPath
 * @param {...string} names of the query parameters to leave out
 * @returns {string}
 */
export function routeWithoutQuery(fullPath, ...names) {
  const url = new URL(fullPath, 'https://opentubex.invalid')
  for (const name of names) url.searchParams.delete(name)
  return `${url.pathname}${url.search}${url.hash}`
}
