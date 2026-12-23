import { useRoute } from 'vue-router'

/**
 * Whether the route still shows the view that called this during setup.
 * Without logical tabs, the route already shows the next page while the
 * leaving view fades out, so its route watchers must not load that page.
 * @param {import('vue-router').RouteLocationNormalizedLoaded} [route]
 * @returns {() => boolean}
 */
export function useOwnRoute(route = useRoute()) {
  const ownRecord = route.matched.at(-1)
  return () => route.matched.at(-1) === ownRecord
}
