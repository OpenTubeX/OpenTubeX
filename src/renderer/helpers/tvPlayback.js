import store from '../store/index'
import { isPlayerRoutePath } from '../tabs/playerDockDestination'
import { getTabNavigationService } from '../tabs/TabNavigationService'

const usesLogicalTabs = process.env.IS_ELECTRON || process.env.IS_CAPACITOR
let leaving = false

/**
 * Back from the TV layout's full window returns to the page that the first of
 * the videos played one after another opened from. Without one, such as after
 * opening a link to a video, the landing page takes the video's place.
 * @param {string | null | undefined} tabId
 * @param {import('vue-router').Router} router the web build's router
 */
export async function leaveTvPlayback(tabId, router) {
  // Another Back while the page leaves would go back further.
  if (leaving) return
  leaving = true
  try {
    if (usesLogicalTabs && tabId) {
      const tab = store.getters.getTabById(tabId)
      let index = tab?.historyIndex ?? 0
      while (index > 0 && isPlayerRoutePath(tab.history[index].route.path)) index--
      if (tab && index < tab.historyIndex && !isPlayerRoutePath(tab.history[index].route.path)) {
        await getTabNavigationService().go(tabId, index - tab.historyIndex)
        return
      }
      await getTabNavigationService().replace(tabId, `/${store.getters.getLandingPage}`)
      return
    }

    // The browser's history only tells whether there is an entry before.
    while (window.history.state?.back != null) {
      const navigated = new Promise(resolve => {
        const stop = router.afterEach(() => {
          stop()
          resolve()
        })
      })
      router.back()
      await navigated
      if (!isPlayerRoutePath(router.currentRoute.value.path)) return
    }
    await router.replace(`/${store.getters.getLandingPage}`)
  } finally {
    leaving = false
  }
}
