import { withTimeoutFallback } from '../../sharedUtils.js'
import { isAppHidden } from '../helpers/appVisibility.js'
import { createCapacitorTab, toRuntimeTabState } from './capacitorTabState.js'
import { MAX_LOGICAL_HISTORY_ENTRIES, normalizeHistoryEntry } from './routes.js'
import { tabMediaCoordinator } from './TabMediaCoordinator.js'

const TAB_ID = 'web'
// Numbers the browser's history entries in `history.state`, in the order of the tab's history
const ENTRY_KEY = 'tabEntry'
const STORAGE_KEY = 'opentubex-web-tab'
const BROWSER_MOVE_TIMEOUT_MS = 1000

/** The number of the browser's current history entry, `undefined` when the app did not open it */
function getBrowserEntry() {
  return window.history.state?.[ENTRY_KEY]
}

function readSavedHistory() {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY))
  } catch (error) {
    console.error('Failed to read the tab history', error)
    return null
  }
}

/**
 * The web app's only tab, without tabs in the interface, as the browser has its
 * own. Like the apps' tabs, it keeps the player mounted behind other pages, so
 * a video can play on in the mini player.
 *
 * The browser's Back and Forward move the tab, and navigation in the tab moves
 * the browser. Where their routes differ, the tab's entry counts: the mini
 * player can move an earlier entry on to its next video, which the browser only
 * allows for the current entry.
 */
export class WebTab {
  constructor(router, store, navigation) {
    this.router = router
    this.store = store
    this.navigation = navigation
    navigation.browserHistory = this
    this.entry = 0
    this.save = () => {
      const tab = this.tab
      this.navigation.saveScroll(TAB_ID)
      try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
          entry: this.entry,
          historyIndex: tab.historyIndex,
          history: tab.history.map(normalizeHistoryEntry),
        }))
      } catch (error) {
        console.error('Failed to save the tab history', error)
      }
    }
    this.saveOnHide = () => { if (isAppHidden()) this.save() }
    this.removeRouterHook = () => {}
  }

  get tab() {
    return this.store.getters.getTabById(TAB_ID)
  }

  async initialize() {
    await this.router.isReady()
    const current = this.router.currentRoute.value
    const tab = this.restoreTab(current.path === '/'
      ? this.router.resolve(`/${this.store.getters.getLandingPage}`)
      : current)
    this.store.commit('setTabsState', toRuntimeTabState({ tabs: [tab], activeTabId: TAB_ID, selectionRevision: 0 }))
    this.store.commit('setPresentedTab', TAB_ID)
    tabMediaCoordinator.setPresented(TAB_ID)

    this.removeRouterHook = this.router.afterEach(() => {
      if (!this.isInSync()) {
        this.navigation.followBrowser(TAB_ID).catch(error => console.error('Failed to follow the browser history:', error))
      }
    })
    document.addEventListener('visibilitychange', this.saveOnHide)
    window.addEventListener('pagehide', this.save)

    await this.navigation.projectRoute(tab.route)
    this.navigation.restoreScroll(TAB_ID)
    this.navigation.projectTitle(TAB_ID)
  }

  dispose() {
    this.removeRouterHook()
    document.removeEventListener('visibilitychange', this.saveOnHide)
    window.removeEventListener('pagehide', this.save)
  }

  /** A reload keeps the browser's history, so the tab gets back the one it had with it. */
  restoreTab(route) {
    const entry = getBrowserEntry()
    const saved = Number.isInteger(entry) ? readSavedHistory() : null
    const historyIndex = saved?.historyIndex + entry - saved?.entry
    const savedEntry = Array.isArray(saved?.history) ? saved.history[historyIndex] : undefined
    if (Number.isInteger(entry)) this.entry = entry
    else this.markBrowserEntry()

    const tab = {
      ...createCapacitorTab(route, savedEntry?.route?.fullPath === route.fullPath ? savedEntry.title : '', TAB_ID),
      loadState: 'loaded',
      isLoading: false,
    }
    return savedEntry ? { ...tab, history: saved.history, historyIndex } : tab
  }

  markBrowserEntry() {
    window.history.replaceState({ ...window.history.state, [ENTRY_KEY]: this.entry }, '')
  }

  isInSync() {
    return getBrowserEntry() === this.entry &&
      this.router.currentRoute.value.fullPath === this.navigation.resolve(this.tab.route).fullPath
  }

  /**
   * The navigation that brings the tab to where the browser went on its own,
   * such as with its Back button or an edited address, or `null` when it is there.
   * @returns {{ mode: 'push' | 'replace' | 'history', location?: object, offset?: number } | null}
   */
  takeBrowserMove() {
    if (this.isInSync()) return null
    const location = this.router.currentRoute.value
    const entry = getBrowserEntry()
    if (!Number.isInteger(entry)) {
      const samePage = location.fullPath === this.navigation.resolve(this.tab.route).fullPath
      if (!samePage) this.entry++
      this.markBrowserEntry()
      return samePage ? null : { mode: 'push', location }
    }

    const offset = entry - this.entry
    if (offset === 0) return { mode: 'replace', location }
    this.entry = entry
    const tab = this.tab
    if (tab.history[tab.historyIndex + offset]) return { mode: 'history', offset }
    // The saved history was lost, such as when the browser crashed, so start a new one here.
    this.store.commit('setTabNavigation', {
      tabId: TAB_ID,
      route: tab.route,
      history: [tab.history[tab.historyIndex]],
      historyIndex: 0,
    })
    return { mode: 'replace', location }
  }

  /**
   * Brings the browser to the route that the tab opened.
   * @param {import('vue-router').RouteLocationResolved} route
   * @param {'push' | 'replace' | 'history'} mode
   * @param {number} offset the entries that `history` moves by
   */
  async project(route, mode, offset) {
    const location = { path: route.path, query: route.query, hash: route.hash }
    if (mode === 'push') {
      this.entry++
      await this.router.push({ ...location, state: { [ENTRY_KEY]: this.entry } })
      return
    }
    if (mode === 'history') {
      this.entry += offset
      if (!await this.moveBrowser(offset)) this.entry = getBrowserEntry()
    }
    // When the user moved the browser meanwhile, the tab follows next.
    if (getBrowserEntry() === this.entry && this.router.currentRoute.value.fullPath !== route.fullPath) {
      await this.router.replace(location)
    }
    this.addNeighbors()
  }

  /**
   * @param {number} offset
   * @returns {Promise<boolean>} whether the browser moved
   */
  async moveBrowser(offset) {
    let stop
    const moved = new Promise(resolve => { stop = this.router.afterEach(() => resolve(true)) })
    this.router.go(offset)
    try {
      return await withTimeoutFallback(moved, BROWSER_MOVE_TIMEOUT_MS, false)
    } finally {
      stop()
    }
  }

  /** Vue Router keeps the routes beside each entry, which a tab without its saved history starts from. */
  addNeighbors() {
    const tab = this.tab
    if (!this.isInSync() || tab.history.length === MAX_LOGICAL_HISTORY_ENTRIES) return
    const { back, forward } = window.history.state
    const getEntry = route => createCapacitorTab(this.router.resolve(route), '', TAB_ID).history[0]
    const before = tab.historyIndex === 0 && typeof back === 'string' ? [getEntry(back)] : []
    const after = tab.historyIndex === tab.history.length - 1 && typeof forward === 'string' ? [getEntry(forward)] : []
    if (before.length + after.length === 0) return
    this.store.commit('setTabNavigation', {
      tabId: TAB_ID,
      route: tab.route,
      history: [...before, ...tab.history, ...after],
      historyIndex: tab.historyIndex + before.length,
    })
  }
}
