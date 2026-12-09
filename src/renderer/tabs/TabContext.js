import { computed, inject, onBeforeUnmount, watch } from 'vue'

import store from '../store/index'
import { getTabNavigationService } from './TabNavigationService'
import { removeLegacyTabAvatar } from '../helpers/channelThumbnailStorage'
import { cacheTabAvatar } from '../helpers/tabAvatar'
import { getTabAvatarPath } from '../../tabAvatarRoute.js'

export const tabIdKey = Symbol('logical-tab-id')
export const tabPresentedKey = Symbol('logical-tab-presented')
export const tabLifecycleKey = Symbol('logical-tab-lifecycle')
// Whether the tab can be seen: presented, or being swiped to or from. Unlike
// tabPresentedKey, it stays true for pages a gesture reveals, such as the one behind Watch.
export const tabForegroundKey = Symbol('logical-tab-foreground')
// Whether the browsing page is kept hidden behind Watch. The window scrolls
// with Watch there, so the page's lists hold their cards until it shows.
export const browsingSuspendedKey = Symbol('browsing-suspended')
export const watchNavigationKey = Symbol('watch-navigation')
// Starts a video in the tab's mini player without leaving the browsing page.
export const playInBackgroundKey = Symbol('play-in-background')

export function useTabContext() {
  return {
    tabId: inject(tabIdKey, null),
    isTabPresented: inject(tabPresentedKey, null),
    lifecycle: inject(tabLifecycleKey, null)
  }
}

/** @returns {import('vue').ComputedRef<boolean>} whether this page belongs to an incognito tab */
export function useIncognitoTab() {
  const { tabId } = useTabContext()
  // A closing tab leaves the store before its pages save on unmount, so remember it
  let incognito = false
  return computed(() => (incognito ||= store.getters.getTabIncognito(tabId)))
}

export function useTabTitle() {
  const { tabId } = useTabContext()
  const watchNavigation = inject(watchNavigationKey, null)
  const route = inject('tabRoute', null)
  // Browsing pages stay mounted behind Watch. Their late metadata and locale
  // updates belong to that page, rather than the video currently in the tab.
  const browsingRouteKey = !watchNavigation && tabId && route
    ? computed(() => getTabNavigationService().resolve(route).fullPath)
    : null
  const isCurrentBrowsingRoute = browsingRouteKey
    ? computed(() => {
        const tab = store.getters.getTabById(tabId)
        const navigation = getTabNavigationService()
        return tab && navigation.resolve(tab.route).fullPath === browsingRouteKey.value
      })
    : null
  let isMounted = true
  let browsingTitle = null

  if (isCurrentBrowsingRoute) {
    watch(isCurrentBrowsingRoute, current => {
      if (current && browsingTitle?.fullPath === browsingRouteKey.value) {
        publishTitle(browsingTitle.title, browsingTitle.options)
      }
    }, { flush: 'post' })
  }

  onBeforeUnmount(() => {
    isMounted = false
  })

  function hasKnownTitle() {
    const tab = tabId ? store.getters.getTabById(tabId) : null
    const title = tab?.contentTitle || tab?.title
    return Boolean(title) && title !== tab.route?.fullPath
  }

  function publishTitle(title, options) {
    if (!isMounted) {
      return
    }
    if (watchNavigation?.detached.value) {
      watchNavigation.setTitle(title, options)
      return
    }

    const targetTabId = process.env.IS_ELECTRON || process.env.IS_CAPACITOR
      ? tabId ?? store.getters.getActiveTabId
      : null

    if (targetTabId) {
      getTabNavigationService().setTitle(targetTabId, title, options)
    } else {
      store.commit('setAppTitle', title)
    }
  }

  /**
   * @param {string} title
   * @param {{ placeholder?: boolean }} [options] `placeholder` marks a stand-in
   *   shown while the page loads, which doesn't replace a title the link that
   *   opened the page already supplied
   */
  return (title, options) => {
    if (options?.placeholder && hasKnownTitle()) return
    if (isCurrentBrowsingRoute) {
      browsingTitle = { title, options, fullPath: browsingRouteKey.value }
      if (!isCurrentBrowsingRoute.value) return
    }
    publishTitle(title, options)
  }
}

export function useTabAvatar() {
  const { tabId } = useTabContext()
  const watchNavigation = inject(watchNavigationKey, null)
  let isMounted = true

  onBeforeUnmount(() => {
    isMounted = false
  })

  function getRouteKey(route) {
    if (route?.path !== '/external-media') return getTabAvatarPath(route?.path)
    const url = new URL(route.fullPath, 'https://opentubex.invalid')
    return `${url.pathname}${url.searchParams.size ? `?${url.searchParams}` : ''}${url.hash}`
  }

  return async (avatarUrl) => {
    if (!isMounted || watchNavigation?.detached.value || !process.env.IS_ELECTRON || !tabId || !store.getters.getShowTabIcons) return

    try {
      const route = store.getters.getTabById(tabId)?.route
      const routeKey = getRouteKey(route)
      if (routeKey == null || typeof avatarUrl !== 'string' || avatarUrl === '') return

      const cached = await cacheTabAvatar(tabId, routeKey, avatarUrl, () => (
        isMounted && !watchNavigation?.detached.value && getRouteKey(store.getters.getTabById(tabId)?.route) === routeKey
      ))
      if (cached) {
        removeLegacyTabAvatar(route)
      }
    } catch (error) {
      console.error('Failed to cache tab avatar:', error)
    }
  }
}

export function useTabLifecycle(hooks) {
  const { tabId, lifecycle } = useTabContext()
  if (!tabId || !lifecycle) {
    return () => {}
  }

  const unregister = lifecycle.register(tabId, hooks)
  onBeforeUnmount(unregister)
  return unregister
}
