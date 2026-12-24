// Stands in for the Vue router, which shared helpers import to navigate. The
// tvOS app navigates natively, so the core never routes.
const router = {
  currentRoute: { value: { path: '/', name: undefined, params: {}, query: {}, meta: {} } },
  push: async () => {},
  replace: async () => {},
  back() {},
  forward() {},
  go() {},
  resolve: (/** @type {any} */ to) => ({ href: typeof to === 'string' ? to : to?.path ?? '/', ...((typeof to === 'object' && to) || {}) }),
  afterEach: () => () => {},
  beforeEach: () => () => {},
  isReady: async () => {},
  getRoutes: () => [],
  hasRoute: () => false,
}

export const routes = []
export const SettingsWindow = {}
export function preloadUtilityRoutes() {}
export function resolveRouteComponent() { return null }
export function preloadResolvedRoute() {}
export default router
