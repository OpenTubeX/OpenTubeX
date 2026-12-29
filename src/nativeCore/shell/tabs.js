// @ts-check
// The app owns its tabs (see TabStore.kt). This keeps the store's copy current,
// which history, sync and the player state of each tab read, and adds what only
// the library knows about them.
import { readStoredJson } from '../../renderer/helpers/deviceStorage'
import { copyToClipboard } from '../../renderer/helpers/utils'
import { getTabLink } from '../../renderer/helpers/platformPageLinks'
import { defineSearchFields, filterBySearch } from '../../renderer/helpers/localSearch'
import { markBackgroundTabNotificationsRead } from '../../renderer/helpers/notificationHistory'
import { formatDeviceSessionLabel, getSyncTabRoute } from '../../renderer/helpers/sync-sessions'
import { getSyncServerDeviceIcon } from '../../renderer/helpers/sync-server-sessions'
import { getReceivingDevices, getRouteVideo, getTabDeviceMenuItem } from '../../renderer/helpers/tab-device-menu'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { rememberOpenedTabAvatar } from '../../renderer/tabs/openedTabAvatars'
import { getSyncedTabPreview, getTabAvatarSubject, getTabAvatarUrl, getTabPageIcon, getTabVideoThumbnailUrl } from '../../renderer/tabs/tabPreview'
import { buildFullPath, parseAppUrl } from '../../tabRouteParts.js'
import { setTabServiceState } from '../tabs/CapacitorTabService.js'
import { setTabNavigationStore } from '../tabs/TabNavigationService.js'
import { askApp, iconName } from './app.js'
import { showSyncError } from './status.js'

/** @type {any} */
const t = i18n.global.t
// Titles match with typos, while addresses match a query they contain. Untitled
// tabs show their address as their title, which is no title.
const SEARCH_FIELDS = defineSearchFields([tab => tab.title === tab.route ? null : tab.title], { identifiers: ['route'] })
const SAVED_TABS_KEY = 'opentubex-capacitor-tabs'

setTabNavigationStore(store)

/** Each state replaces the last one, which the store tells by this number. */
let revision = 0

/** @param {string} fullPath a broken one, such as `//[`, must not keep the other tabs from the store */
function toStoreRoute(fullPath) {
  try {
    return { ...parseAppUrl(`https://opentubex.invalid/#${fullPath}`), fullPath }
  } catch {
    return { path: '/', query: {}, hash: '', fullPath }
  }
}

/** @param {any} tab */
function toStoreTab(tab) {
  return {
    ...tab,
    contentTitle: tab.title,
    route: toStoreRoute(tab.history[tab.historyIndex].route),
    history: tab.history.map((/** @type {any} */ entry) => ({
      route: toStoreRoute(entry.route), title: entry.title, titlePending: entry.titlePending === true, scroll: { left: 0, top: 0 },
    })),
  }
}

/**
 * Without the position that reloading a page adds, which would replace the newer one of the history once the tab is restored.
 * @param {ReturnType<typeof toStoreRoute>} route
 */
function toSavedRoute(route) {
  if (!('oneTimeTimestamp' in route.query)) return route
  const { oneTimeTimestamp, ...query } = route.query
  return { ...route, query, fullPath: buildFullPath(route.path, query, route.hash) }
}

/** What the WebView interface saves of a tab. @param {any} tab */
function toSavedTab(tab) {
  const { id, title, isPinned, isUnloaded, placementOpenerTabId, route, history, historyIndex } = toStoreTab(tab)
  return {
    id,
    title,
    isPinned,
    placementOpenerTabId: placementOpenerTabId ?? null,
    route: toSavedRoute(route),
    history: history.map((/** @type {any} */ entry) => ({ ...entry, route: toSavedRoute(entry.route) })),
    historyIndex,
    isUnloaded,
  }
}

/** @param {any} tab with a store route */
function describeTab(tab) {
  return {
    id: tab.id,
    icon: iconName(getTabPageIcon(tab)),
    avatar: getTabAvatarUrl(tab),
    subject: getTabAvatarSubject(tab),
    thumbnail: getTabVideoThumbnailUrl(tab),
    hasLink: getTabLink(tab.route.fullPath) != null,
    playsVideo: getRouteVideo(tab.route.fullPath) !== null,
  }
}

const otherSessions = () => store.getters.getShowOtherDeviceSessions ? store.getters.getSyncServerOtherDeviceSessions : []

/** @param {{ syncDeviceId: string, sessionId: string }} session */
const sessionKey = session => `${session.syncDeviceId}:${session.sessionId}`

/** @param {string} key */
function findSession(key) {
  return otherSessions().find((/** @type {any} */ session) => sessionKey(session) === key)
}

/** @param {any} session */
async function openSession(session) {
  try {
    return await store.dispatch('openSyncServerSession', session)
  } catch (error) {
    showSyncError(/** @type {Error} */ (error).message)
    return false
  }
}

export const tabSlices = {
  /** Icons, avatars and thumbnails of the open and closed tabs. */
  'shell.tabDetails': () => [...store.getters.getTabs, ...store.getters.getClosedTabs].map(describeTab),
  /** The tabs that other devices shared, one set per device. */
  'shell.otherDevices': () => otherSessions().map((/** @type {any} */ session) => ({
    key: sessionKey(session),
    label: formatDeviceSessionLabel(session, t),
    icon: session.syncPlatform === 'mobile' ? 'smartphone' : 'display',
    tabs: session.tabs.map((/** @type {any} */ tab, /** @type {number} */ index) => {
      const preview = getSyncedTabPreview(tab)
      return {
        ...describeTab({ ...preview, route: preview.route ?? toStoreRoute(getSyncTabRoute(tab.url)) }),
        id: String(tab.id ?? index),
        title: tab.title || getSyncTabRoute(tab.url),
        route: getSyncTabRoute(tab.url),
        isPinned: tab.isPinned === true,
      }
    }),
  })),
  /** The devices that videos can open on. */
  'shell.devices': () => getReceivingDevices().map((/** @type {any} */ device) => ({
    id: device.id, name: device.name, icon: iconName(getSyncServerDeviceIcon(device.platform)) ?? 'devices',
  })),
}

export const tabApi = {
  /** The tabs that the WebView interface saved, which the app takes over when they are newer than its own. */
  'shell.savedTabs': () => readStoredJson(SAVED_TABS_KEY),
  /**
   * Keeps the tabs where the WebView interface looks for them too. A user who
   * goes back to it, or moves to a new phone, which only gets the web storage,
   * would otherwise have those from before this interface, and sync would spread them.
   * @param {{ tabs: any[], closedTabs: any[], activeTabId: string, selectionRevision: number, syncSessionId: string, updatedAt: number }} session without incognito tabs
   */
  'shell.saveTabs': ({ tabs, closedTabs, ...session }) => {
    localStorage.setItem(SAVED_TABS_KEY, JSON.stringify({ ...session, tabs: tabs.map(toSavedTab), closedTabs: closedTabs.map(toSavedTab) }))
  },
  /**
   * @param {{ tabs: any[], closedTabs: any[], activeTabId: string, presentedTabId: string, selectionRevision: number, syncSessions: any[] }} state
   */
  'shell.setTabs': ({ tabs, closedTabs, activeTabId, presentedTabId, selectionRevision, syncSessions }) => {
    revision += 1
    setTabServiceState({ syncSessions })
    store.commit('setTabsState', {
      tabs: tabs.map(tab => ({ ...toStoreTab(tab), isActive: tab.id === activeTabId, syncedNavigationRevision: revision })),
      groups: [],
      closedTabs: closedTabs.map(toStoreTab),
      activeTabId,
      presentedTabId,
      selectionRevision,
      tabBarScrollPosition: 0,
    })
    if (store.getters.getPresentedTabId !== presentedTabId) store.commit('setPresentedTab', presentedTabId)
    store.commit('pruneTabCaches', new Set(tabs.map(tab => tab.id)))
  },
  /**
   * The IDs of the tabs that match a query, by the titles that the app shows.
   * @param {{ query: string, tabs: { id: string, title: string, route: string }[] }} input
   */
  'shell.searchTabs': ({ query, tabs }) => filterBySearch(tabs, query, SEARCH_FIELDS, { locale: i18n.global.locale.value }).map(tab => tab.id),
  /**
   * Opening a page in a background tab sees its news, though its page waits
   * for the tab to be selected.
   * @param {{ route: string, isUnloaded: boolean }} input
   */
  'shell.openedInBackground': async ({ route, isUnloaded }) => {
    const { path, query } = toStoreRoute(route)
    await markBackgroundTabNotificationsRead(path, query)
    const videoId = isUnloaded ? /^\/watch\/([^/]+)/.exec(path)?.[1] : undefined
    if (videoId) await store.dispatch('markSubscriptionVideoAsSeen', videoId)
  },
  /**
   * Pages load once their tab is selected, so the title of one that opened out
   * of view is looked up by itself.
   * @param {{ tabId: string, route: string }} input
   */
  'shell.titleTab': async ({ tabId, route }) => {
    const { lookUpUnloadedTabTitle } = await import('../../renderer/helpers/unloadedTabTitles')
    const { path, query } = toStoreRoute(route)
    const title = await lookUpUnloadedTabTitle(path, query)
    if (title) await askApp('tabs.setTitle', { tabId, title, untitledRoute: route })
  },
  /** @param {{ route: string, avatar: string }} input the avatar that a link to a channel or video showed */
  'shell.rememberAvatar': ({ route, avatar }) => {
    const { path, query } = toStoreRoute(route)
    rememberOpenedTabAvatar(path, query, avatar)
  },
  /** @param {{ routes: string[] }} input */
  'shell.copyTabLinks': async ({ routes }) => {
    const links = routes.flatMap(route => getTabLink(route) ?? [])
    if (links.length === 0 || links.length !== routes.length) return
    await copyToClipboard(links.map(link => link.url).join('\n'), links.every(link => link.isYouTube)
      ? /** @type {any} */ ({ messageOnSuccess: t('Share.YouTube URL copied to clipboard') })
      : undefined)
  },
  /** @param {{ tabId: string, deviceId: string }} input */
  'shell.sendTab': async ({ tabId, deviceId }) => {
    const index = getReceivingDevices().findIndex((/** @type {any} */ device) => device.id === deviceId)
    const tab = store.getters.getTabById(tabId)
    if (tab) await getTabDeviceMenuItem([tab], t)?.submenu[index]?.run()
  },
  /** @param {{ key: string, tabId?: string }} input all tabs of the session, or one */
  'shell.openSession': ({ key, tabId }) => {
    const session = findSession(key)
    if (!session) return false
    return openSession(tabId === undefined
      ? session
      : { ...session, tabs: session.tabs.filter((/** @type {any} */ tab, /** @type {number} */ index) => String(tab.id ?? index) === tabId) })
  },
  /** @param {{ key: string }} input */
  'shell.deleteSession': async ({ key }) => {
    const session = findSession(key)
    if (!session) return
    try {
      await store.dispatch('deleteSyncServerSession', session)
    } catch (error) {
      showSyncError(/** @type {Error} */ (error).message)
    }
  },
  'shell.refreshDevices': async () => {
    await store.dispatch('refreshSyncServerDevices')
  },
}
