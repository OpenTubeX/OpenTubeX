// @ts-check
// The route and router of one Watch page. The app's tabs are native, so a
// navigation changes the page's own route right away and tells the app, which
// keeps the history.
import { shallowReactive, shallowRef } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

const page = { render: () => null }
/** Only reads and writes route strings the way the WebView interface does. */
const parser = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/watch/:id', component: page },
    { path: '/:path(.*)*', component: page },
  ],
})

/** @typedef {import('vue-router').RouteLocationRaw & { state?: Record<string, any> }} RouteTarget */

/** @param {RouteTarget} target */
export function resolveRoute(target) {
  const { state: _state, ...location } = typeof target === 'string' ? { path: target, state: undefined } : target
  return parser.resolve(typeof target === 'string' ? target : /** @type {any} */ (location))
}

/** Whether a Watch page shows this route. @param {string} fullPath */
export const isWatchRoute = fullPath => fullPath.startsWith('/watch/')

/**
 * @typedef {object} PageNavigation
 * @property {'push' | 'replace' | 'back'} kind
 * @property {string | null} route the new route, null for `back`
 * @property {string | null} title what the page is called until it loads
 * @property {string | null} replacesPath a Short's path that the next Short of its feed replaces
 * @property {boolean} samePage whether the page already shows the route itself
 */

/**
 * @param {string} fullPath
 * @param {(navigation: PageNavigation) => void} onNavigate
 * @param {(fullPath: string) => boolean} [shows] whether the page itself shows a route
 */
export function createPageRouter(fullPath, onNavigate, shows = isWatchRoute) {
  const initial = resolveRoute(fullPath)
  const route = shallowReactive({ ...initial, meta: { ...initial.meta } })
  const currentRoute = shallowRef(initial)

  /** @param {string} next */
  function show(next) {
    const resolved = resolveRoute(next)
    if (resolved.fullPath === route.fullPath) return
    // The page compares its matched record to tell whether it is still shown.
    const { matched: _matched, meta: _meta, ...location } = resolved
    currentRoute.value = resolved
    Object.assign(route, location)
  }

  /**
   * @param {'push' | 'replace'} kind
   * @param {RouteTarget} target
   */
  async function navigate(kind, target) {
    const { fullPath } = resolveRoute(target)
    const samePage = shows(fullPath)
    if (samePage && fullPath === route.fullPath) return
    const state = typeof target === 'string' ? undefined : target.state
    if (samePage) show(fullPath)
    onNavigate({
      kind,
      route: fullPath,
      title: state?.tabTitle ?? null,
      replacesPath: state?.replacesPath ?? null,
      samePage,
    })
  }

  const router = {
    currentRoute,
    resolve: resolveRoute,
    /** @param {RouteTarget} target */
    push: target => navigate('push', target),
    /** @param {RouteTarget} target */
    replace: target => navigate('replace', target),
    back: () => onNavigate({ kind: 'back', route: null, title: null, replacesPath: null, samePage: false }),
  }
  return { route, router, show }
}
