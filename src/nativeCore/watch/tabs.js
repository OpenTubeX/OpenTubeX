// @ts-check
// The shared code reads a tab's route, history and incognito mode from the
// store. The app's tabs are native, so a page that plays in a tab the store
// doesn't list adds it while it is open, and one in a tab that the store still
// has with the page before tells it about the new one.
import store from '../../renderer/store/index'
import { normalizeRoute } from '../../renderer/tabs/routes'

/** @type {Set<string>} the tabs added here */
const added = new Set()

/** @param {any[]} tabs */
function commitTabs(tabs) {
  const { groups, closedTabs, activeTabId } = store.state.tabs
  store.commit('setTabsState', { tabs, groups, closedTabs, activeTabId })
}

/** What the history says about a page until its video is known. @param {string} fullPath */
const pendingEntry = fullPath => ({ route: toRoute(fullPath), title: '', titlePending: true, scroll: { left: 0, top: 0 } })

/**
 * The app sends its tabs a moment after the page opened. Until then the page
 * would take the title of the one before it for its own.
 * @param {any} tab
 * @param {string} fullPath
 * @param {string | null} previousFullPath
 * @param {'push' | 'replace' | null} kind
 */
function moveOn(tab, fullPath, previousFullPath, kind) {
  if (tab.route.fullPath === fullPath) return
  // The app only says which page it shows. That is the one before in the history if the tab went
  // back to it, but not if it opened there again.
  const neighbors = previousFullPath === tab.route.fullPath ? [tab.historyIndex + 1] : [tab.historyIndex - 1, tab.historyIndex + 1]
  const next = kind ? undefined : neighbors.find(index => tab.history[index]?.route.fullPath === fullPath)
  const history = next === undefined
    ? [...tab.history.slice(0, tab.historyIndex + (kind === 'replace' ? 0 : 1)), pendingEntry(fullPath)]
    : tab.history
  const historyIndex = next ?? history.length - 1
  store.commit('setTabNavigation', { tabId: tab.id, route: toRoute(fullPath), history, historyIndex })
  store.commit('setTabContentTitle', { tabId: tab.id, title: next === undefined ? '' : history[historyIndex].title, skipHistoryEntry: true })
}

/**
 * @param {object} tab
 * @param {string} tab.id
 * @param {string} tab.fullPath
 * @param {string | null} [tab.previousFullPath] the page before this one in the tab's history
 * @param {'push' | 'replace' | null} [tab.kind] how the page itself went on to this one
 * @param {string | null} [tab.title]
 * @param {boolean} [tab.isIncognito]
 * @param {boolean} [tab.detached] whether the tab shows another page, which the store then keeps
 */
export function showInTab({ id, fullPath, previousFullPath = null, kind = null, title = null, isIncognito = false, detached = false }) {
  const known = store.getters.getTabById(id)
  if (known && !added.has(id)) return detached ? undefined : moveOn(known, fullPath, previousFullPath, kind)
  if (!known) {
    added.add(id)
    commitTabs([...store.state.tabs.tabs, { id, isIncognito, route: toRoute(fullPath), history: [], historyIndex: 0 }])
  }
  const history = [previousFullPath, fullPath].filter(path => path !== null).map(path => pendingEntry(/** @type {string} */ (path)))
  store.commit('setTabNavigation', { tabId: id, route: toRoute(fullPath), history, historyIndex: history.length - 1 })
  store.commit('setTabContentTitle', { tabId: id, title: title ?? '', resolveHistoryEntry: title !== null })
}

/**
 * @param {string} id
 * @param {string} title
 * @param {boolean} resolved whether the video's own title is known
 */
export function setTabTitle(id, title, resolved) {
  if (added.has(id)) store.commit('setTabContentTitle', { tabId: id, title, resolveHistoryEntry: resolved })
}

/** @param {string} id */
export function closeTab(id) {
  if (!added.delete(id)) return
  commitTabs(store.state.tabs.tabs.filter((/** @type {any} */ tab) => tab.id !== id))
}

/** @param {string} fullPath */
function toRoute(fullPath) {
  const url = new URL(fullPath, 'https://opentubex.invalid')
  return normalizeRoute({ path: url.pathname, query: Object.fromEntries(url.searchParams), hash: url.hash, fullPath })
}
