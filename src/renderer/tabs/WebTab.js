import { withTimeoutFallback } from '../../sharedUtils.js'
import { isAppHidden } from '../helpers/appVisibility.js'
import { readStored, writeStored } from '../helpers/deviceStorage.js'
import { createCapacitorTab, toRuntimeTabState } from './capacitorTabState.js'
import { MAX_LOGICAL_HISTORY_ENTRIES, normalizeHistoryEntry } from './routes.js'
import { tabMediaCoordinator } from './TabMediaCoordinator.js'

const TAB_ID = 'web'
// Identifies the browser's history entries in `history.state`
const ENTRY_KEY = 'tabEntry'
const HISTORY_KEY = 'opentubex-web-tab'
const INSTALLATION_KEY = 'opentubex-web-tab-installation'
const BROWSER_MOVE_TIMEOUT_MS = 3000

/** The browser's current history entry, `undefined` when the app did not open it */
function getBrowserEntry() {
  return window.history.state?.[ENTRY_KEY]
}

let lastEntry = 0

/** An ID that no entry of this browser tab had before, so that a saved history never matches a later page. */
function createEntry() {
  lastEntry = Math.max(Date.now(), lastEntry + 1)
  return lastEntry
}

/**
 * A factory reset clears localStorage but only its own browser tab's
 * sessionStorage, so other tabs' histories from before it do not match this.
 */
function getInstallation() {
  let installation = readStored(INSTALLATION_KEY)
  if (installation === null) {
    installation = window.crypto.getRandomValues(new Uint32Array(2)).join('-')
    writeStored(INSTALLATION_KEY, installation)
  }
  return installation
}

function readSavedHistory(installation) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(HISTORY_KEY))
    return saved?.installation === installation ? saved : null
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
    // Another browser tab can reset the app while this one still has its history from before.
    this.installation = getInstallation()
    /** @type {number[]} the browser's entry for each one in the tab's history */
    this.entries = []
    /** The entry of the tab's current page */
    this.entry = 0
    /** Vue Router's number for the browser's current entry, which it also gives to entries without an ID */
    this.position = 0
    this.saveOnHide = () => { if (isAppHidden()) this.saveWithScroll() }
    this.saveWithScroll = () => {
      this.navigation.saveScroll(TAB_ID)
      this.save()
    }
    this.removeRouterHook = () => {}
  }

  get tab() {
    return this.store.getters.getTabById(TAB_ID)
  }

  async initialize() {
    await this.router.isReady()
    const current = this.router.currentRoute.value
    const tab = this.restoreTab(current) ?? this.createTab(current.path === '/'
      ? this.router.resolve(`/${this.store.getters.getLandingPage}`)
      : current)
    this.store.commit('setTabsState', toRuntimeTabState({ tabs: [tab], activeTabId: TAB_ID, selectionRevision: 0 }))
    this.store.commit('setPresentedTab', TAB_ID)
    tabMediaCoordinator.setPresented(TAB_ID)

    this.removeRouterHook = this.router.afterEach(() => { if (!this.isInSync()) this.follow() })
    document.addEventListener('visibilitychange', this.saveOnHide)
    window.addEventListener('pagehide', this.saveWithScroll)

    await this.navigation.projectRoute(tab.route)
    this.navigation.restoreScroll(TAB_ID)
    this.navigation.projectTitle(TAB_ID)
  }

  dispose() {
    this.removeRouterHook()
    document.removeEventListener('visibilitychange', this.saveOnHide)
    window.removeEventListener('pagehide', this.saveWithScroll)
  }

  /**
   * A reload keeps the browser's history, so the tab gets back the one it had with it.
   * @param {import('vue-router').RouteLocationNormalized} current
   */
  restoreTab(current) {
    const entry = getBrowserEntry()
    const saved = entry === undefined ? null : readSavedHistory(this.installation)
    const historyIndex = saved?.entries.indexOf(entry) ?? -1
    if (historyIndex === -1) return null
    const { route, title } = saved.history[historyIndex]
    // The tab only moves on entries that the browser is not at, so here the browser stopped before the last save.
    if (saved.entry === entry && route.fullPath !== current.fullPath) return null
    this.entry = entry
    this.entries = saved.entries
    return { ...this.createLoadedTab(route, title), history: saved.history, historyIndex }
  }

  createTab(route) {
    this.restartHistory()
    return this.createLoadedTab(route)
  }

  createLoadedTab(route, title) {
    return { ...createCapacitorTab(route, title, TAB_ID), loadState: 'loaded', isLoading: false }
  }

  save() {
    this.position = window.history.state?.position
    try {
      sessionStorage.setItem(HISTORY_KEY, JSON.stringify({
        installation: this.installation,
        entry: this.entry,
        entries: this.entries,
        history: this.tab.history.map(normalizeHistoryEntry),
      }))
    } catch (error) {
      console.error('Failed to save the tab history', error)
    }
  }

  /** Opens an entry after the current one, like the store does with the tab's history. */
  addEntry() {
    const entry = createEntry()
    this.entries = [...this.entries.slice(0, this.entries.indexOf(this.entry) + 1), entry].slice(-MAX_LOGICAL_HISTORY_ENTRIES)
    this.entry = entry
  }

  /** Knows only the browser's current entry from now on. */
  restartHistory() {
    this.entry = getBrowserEntry() ?? createEntry()
    this.entries = [this.entry]
    this.markBrowserEntry()
  }

  markBrowserEntry() {
    window.history.replaceState({ ...window.history.state, [ENTRY_KEY]: this.entry }, '')
  }

  isInSync() {
    return getBrowserEntry() === this.entry &&
      this.router.currentRoute.value.fullPath === this.navigation.resolve(this.tab.route).fullPath
  }

  /** Moves the tab to where the browser is. */
  follow() {
    this.navigation.followBrowser(TAB_ID).catch(error => console.error('Failed to follow the browser history:', error))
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

    // An edited address follows the current page. Other entries without an ID are from before the app gave them one.
    if (entry === undefined && window.history.state?.position === this.position + 1) {
      const samePage = location.fullPath === this.navigation.resolve(this.tab.route).fullPath
      if (!samePage) this.addEntry()
      this.markBrowserEntry()
      return samePage ? null : { mode: 'push', location }
    }

    const { history, historyIndex } = this.tab
    const index = this.entries.indexOf(entry)
    if (index === -1) {
      this.restartHistory()
      this.store.commit('setTabNavigation', { tabId: TAB_ID, route: this.tab.route, history: [history[historyIndex]], historyIndex: 0 })
      return { mode: 'replace', location }
    }
    this.entry = entry
    return index === historyIndex ? { mode: 'replace', location } : { mode: 'history', offset: index - historyIndex }
  }

  /**
   * Brings the browser to the route that the tab opened.
   * @param {import('vue-router').RouteLocationResolved} route
   * @param {'push' | 'replace' | 'history'} mode
   */
  async project(route, mode) {
    const location = { path: route.path, query: route.query, hash: route.hash }
    if (mode === 'push') {
      this.addEntry()
      await this.router.push({ ...location, state: { [ENTRY_KEY]: this.entry } })
    } else {
      if (mode === 'history') {
        this.entry = this.entries[this.tab.historyIndex]
        if (!await this.moveBrowser()) this.follow()
      }
      // When the user moved the browser meanwhile, the tab follows next.
      if (getBrowserEntry() === this.entry && this.router.currentRoute.value.fullPath !== route.fullPath) {
        await this.router.replace(location)
      }
    }
    this.save()
  }

  /** @returns {Promise<boolean>} whether the browser got to the tab's entry */
  async moveBrowser() {
    // The user can get there first, and moving by 0 would reload the page.
    if (getBrowserEntry() === this.entry) return true
    let stop
    const arrived = new Promise(resolve => {
      stop = this.router.afterEach(() => { if (getBrowserEntry() === this.entry) resolve(true) })
    })
    this.router.go(this.entries.indexOf(this.entry) - this.entries.indexOf(getBrowserEntry()))
    try {
      return await withTimeoutFallback(arrived, BROWSER_MOVE_TIMEOUT_MS, false)
    } finally {
      stop()
    }
  }
}
