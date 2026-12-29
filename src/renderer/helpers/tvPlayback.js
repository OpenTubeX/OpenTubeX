import store from '../store/index'
import { isPlayerRoutePath } from '../tabs/playerDockDestination'
import { getTabNavigationService } from '../tabs/TabNavigationService'

let leaving = false

/**
 * Back from the TV layout's full window returns to the page that the first of
 * the videos played one after another opened from. Without one, such as after
 * opening a link to a video, the landing page takes the video's place.
 * @param {string} tabId
 */
export async function leaveTvPlayback(tabId) {
  // Another Back while the page leaves would go back further.
  if (leaving) return
  leaving = true
  try {
    const tab = store.getters.getTabById(tabId)
    let index = tab.historyIndex
    while (index > 0 && isPlayerRoutePath(tab.history[index].route.path)) index--
    if (index < tab.historyIndex && !isPlayerRoutePath(tab.history[index].route.path)) {
      await getTabNavigationService().go(tabId, index - tab.historyIndex)
      return
    }
    await getTabNavigationService().replace(tabId, `/${store.getters.getLandingPage}`)
  } finally {
    leaving = false
  }
}
