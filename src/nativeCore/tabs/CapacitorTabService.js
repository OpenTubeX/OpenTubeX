// @ts-check
// Takes the place of the WebView interface's tab service. The app keeps the
// tabs, see TabStore.kt, and passes their state on for sync and the store.
import { findSharedSession } from '../../renderer/helpers/sync-sessions'
import { askApp, buildRoute } from '../shell/app.js'
import { getTabNavigationService } from './TabNavigationService.js'

/**
 * Null until the app passed its tabs on, which it never does to the hidden page
 * that syncs while the app is closed.
 * @type {{ syncSessions: object[] } | null}
 */
let state = null

/** @param {{ syncSessions: object[] }} next */
export function setTabServiceState(next) {
  state = next
}

/** @param {any} location */
function toRoute(location) {
  if (location === undefined || typeof location === 'string') return location
  return buildRoute(location.path, location.query)
}

const service = {
  get store() { return getTabNavigationService().store },
  get tabsEnabled() { return service.store.getters.getTabsEnabled },
  /**
   * @param {any} [location]
   * @param {string} [title]
   * @param {boolean} [makeActive]
   * @param {{ incognito?: boolean, lazyLoad?: boolean }} [options]
   */
  createTab: (location, title = '', makeActive = true, { incognito = false, lazyLoad = false } = {}) =>
    askApp('tabs.create', { route: toRoute(location), title, makeActive, incognito, lazyLoad }),
  /** @param {string} tabId */
  activateTab: tabId => askApp('tabs.activate', { tabId }),
  /** @param {string} tabId */
  closeTab: tabId => askApp('tabs.close', { tabId }),
  /** @param {string | null} [closedTabId] */
  restoreClosedTab: (closedTabId = null) => askApp('tabs.restore', { tabId: closedTabId }),
  clearClosedTabs: () => askApp('tabs.clearClosed'),
  /** @param {string} tabId */
  reloadTab: tabId => askApp('tabs.reload', { tabId }),
  /**
   * While the tabs are unknown, a session without any, like one with only
   * incognito tabs. Sync then leaves the tabs as they were, and would take an
   * empty list for closed tabs.
   */
  getSyncSessions: () => state?.syncSessions ?? [{ tabs: [] }],
  /**
   * @param {object[]} sessions
   * @param {{ id: string, url: string }[]} [readTabs]
   */
  async applySyncSessions(sessions, readTabs) {
    const available = /** @type {any[]} */ (sessions).filter(session => Array.isArray(session?.tabs) && session.tabs.length > 0)
    const session = findSharedSession(available, {
      sessionId: /** @type {any} */ (state?.syncSessions[0])?.sessionId, tabs: service.store.getters.getTabs,
    }) ?? available[0]
    return session === undefined ? false : askApp('tabs.applySync', { session, readTabs })
  },
  /** @param {{ tabs: object[] }} session */
  openSyncedSession: session => askApp('tabs.openSession', { session }),
}

export function initializeCapacitorTabService() {
  return service
}

export function getCapacitorTabService() {
  return service
}
