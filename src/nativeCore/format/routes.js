// @ts-check
/**
 * The address of a page as the interface, saved tabs and links hold it.
 * @param {{ path: string, query?: Record<string, any> } | string | null | undefined} route
 * @returns {string | undefined}
 */
export function routeText(route) {
  if (route == null || typeof route === 'string') return route ?? undefined
  const parameters = new URLSearchParams()
  for (const [name, value] of Object.entries(route.query ?? {})) {
    for (const entry of Array.isArray(value) ? value : [value]) {
      if (entry != null && entry !== '') parameters.append(name, String(entry))
    }
  }
  const query = parameters.toString()
  return query ? `${route.path}?${query}` : route.path
}
