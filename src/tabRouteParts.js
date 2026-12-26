// @ts-check
// What the tab routes of the main process and the renderer share. Each
// normalizes whole routes itself, the main process more strictly.

/**
 * @param {object | undefined | null} query
 * @returns {Record<string, string | string[]>}
 */
export function normalizeQuery(query) {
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
 * @param {string} path
 * @param {Record<string, string | string[]>} query
 * @param {string} hash
 * @returns {string}
 */
export function buildFullPath(path, query, hash) {
  const searchParams = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      searchParams.append(key, item)
    }
  }
  const search = searchParams.toString()
  return `${path.startsWith('/') ? path : `/${path}`}${search ? `?${search}` : ''}${hash}`
}

/**
 * @param {string} url an app URL, which has its route in the hash
 * @returns {{ path: string, query: Record<string, string | string[]>, hash: string }}
 */
export function parseAppUrl(url) {
  const routeUrl = new URL(new URL(url).hash.slice(1) || '/', 'https://opentubex.invalid')
  /** @type {Record<string, string | string[]>} */
  const query = {}
  // Vue Router reads a bare key, such as `a` in `?a&b=1`, as null, which tab
  // routes leave out, rather than as the empty value URLSearchParams reads
  const search = routeUrl.search.slice(1).split('&').filter(part => part.includes('=')).join('&')
  for (const [key, value] of new URLSearchParams(search)) {
    const existing = query[key]
    if (Array.isArray(existing)) existing.push(value)
    else query[key] = key in query ? [existing, value] : value
  }
  return { path: routeUrl.pathname, query, hash: routeUrl.hash }
}
