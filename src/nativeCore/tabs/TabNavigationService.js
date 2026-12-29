// @ts-check
// Takes the place of the WebView interface's tab navigation. The app owns the
// tabs, so shared code that navigates asks it to.
import { askApp, buildRoute } from '../shell/app.js'

/** @param {any} location */
function toRoute(location) {
  if (typeof location === 'string') return location
  if (typeof location?.fullPath === 'string') return location.fullPath
  return buildRoute(location?.path ?? '/', location?.query)
}

/** @type {any} the store module imports this one, so it hands itself over later */
let store = null

/** @param {any} appStore */
export function setTabNavigationStore(appStore) {
  store = appStore
}

const service = {
  get store() { return store },
  getPresentedTabId: () => store?.getters.getPresentedTabId ?? null,
  /** @param {any} location @param {string | null} [sourceTabId] the tab that opens it, if not the presented one */
  pushPresented: (location, sourceTabId = null) => service.push(sourceTabId ?? service.getPresentedTabId(), location),
  /** @param {string | null} tabId @param {any} location */
  push: (tabId, location) => askApp('tabs.open', { tabId, route: toRoute(location), title: location?.state?.tabTitle }),
  /** @param {string | null} tabId @param {any} location */
  replace: (tabId, location) => askApp('tabs.open', {
    tabId,
    route: toRoute(location),
    title: location?.state?.tabTitle,
    replace: true,
    replacesPath: location?.state?.replacesPath,
  }),
  /** @param {string} tabId @param {number} offset */
  go: (tabId, offset) => askApp('tabs.go', { tabId, offset }),
  /** @param {string} tabId */
  back: tabId => service.go(tabId, -1),
  /** @param {string} tabId */
  forward: tabId => service.go(tabId, 1),
  /** @param {string} tabId @param {string} title */
  setTitle: (tabId, title) => { askApp('tabs.setTitle', { tabId, title }) },
  // The app saves the histories of its tabs itself.
  publishAllHistories() {},
}

export function initializeTabNavigationService() {
  return service
}

export function getTabNavigationService() {
  return service
}

export default service
