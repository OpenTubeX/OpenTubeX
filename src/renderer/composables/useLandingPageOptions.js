import { computed } from 'vue'
import { useRouter } from 'vue-router'

import { translateWindowTitle } from '../helpers/strings'
import { useNavigationItems } from './useNavigationItems'

/** The pages the app can open with, in navigation order */
export function useLandingPageOptions() {
  const router = useRouter()
  const navigationItems = useNavigationItems()

  const pages = computed(() => {
    const routeByPath = new Map(router.getRoutes().map(route => [route.path.slice(1), route]))
    return navigationItems.value.filter(item => routeByPath.has(item.id))
      .map(({ id, icon }) => ({ id, icon, title: routeByPath.get(id).meta.title }))
  })

  return {
    landingPageNames: computed(() => pages.value.map(page => translateWindowTitle(page.title))),
    // Avoid Vue parsing issues by excluding '/' from path values
    landingPageValues: computed(() => pages.value.map(page => page.id)),
    landingPageIcons: computed(() => pages.value.map(page => page.icon)),
  }
}
