import {
  activateCapacitorTab,
  addCapacitorTab,
  closeCapacitorTab,
  completeCapacitorTabMount,
  createCapacitorTab,
  loadCapacitorTab,
  moveCapacitorTab,
  reloadCapacitorTab,
  restoreClosedCapacitorTab,
  restoreCapacitorTabSession,
  setCapacitorTabPinned,
  toRuntimeTabState,
  unloadCapacitorTab
} from './capacitorTabState.js'
import { tabMediaCoordinator } from './TabMediaCoordinator.js'
import { isAppHidden } from '../helpers/appVisibility.js'
import { getWebViewHeapStatistics } from '../helpers/memoryPressure.js'
import { findSharedSession, getSyncTabRoute } from '../helpers/sync-sessions.js'
import { normalizeLegacyTabTitle } from '../../legacyTabTitle.js'
import { findOpenerTabReplacementId } from '../../tabCloseFocus.js'
import { findLastActiveTabId } from '../../lastActiveTab.js'
import { readStoredJson } from '../helpers/deviceStorage.js'
import { buildFullPath } from '../../tabRouteParts.js'
import { getShareableRoute } from '../../localFiles.js'
import { normalizeRoute } from './routes.js'

const STORAGE_KEY = 'opentubex-capacitor-tabs'
const SESSION_SAVE_DELAY_MS = 250
const PERSISTED_MUTATIONS = new Set([
  'setHistoryEntryScroll',
  'setPresentedTab',
  'setRememberTabNavigationHistory',
  'setTabContentTitle',
  'setTabNavigation',
  'setTabsState'
])

let service = null

export function initializeCapacitorTabService(router, store, navigation) {
  service?.dispose()
  service = new CapacitorTabService(router, store, navigation)
  return service
}

export function getCapacitorTabService() {
  if (!service) throw new Error('Capacitor tab service has not been initialized')
  return service
}

export class CapacitorTabService {
  constructor(router, store, navigation) {
    this.router = router
    this.store = store
    this.navigation = navigation
    this.initialized = false
    this.persistTimer = null
    this.persistIdleId = null
    this.lastPersistedContent = null
    this.budgetTimer = null
    this.lastPresented = new Map()
    this.presentationOrder = 0
    this.flushOnHide = () => { if (isAppHidden()) this.flushPersistence() }
    this.flushOnPageHide = () => this.flushPersistence()
    // Vue sets bound toggles through DOM properties, so their defaults never
    // match. Only `change` events, and FtSelect's `selectchange`, mark a
    // user's own choice.
    this.changedControls = new WeakSet()
    this.recordControlChange = event => this.changedControls.add(event.target)
    this.sessionGeneration = 0
    this.activationHistory = []
    this.disabledSession = null
    /** The shared session these tabs belong to, which another device may have started */
    this.syncSessionId = 'mobile'
    this.removeRouterHook = () => {}
    this.removeStoreSubscription = () => {}
  }

  async initialize(currentRoute) {
    if (this.initialized) return

    const startupBehavior = this.store.getters.getStartupBehavior ?? 'loadLastActiveTab'
    const persisted = startupBehavior === 'emptySession' ? null : readStoredJson(STORAGE_KEY)
    const initialRoute = currentRoute.path === '/'
      ? this.router.resolve(`/${this.store.getters.getLandingPage}`)
      : currentRoute
    this.sessionUpdatedAt = Number.isFinite(persisted?.updatedAt)
      ? persisted.updatedAt
      : Date.now()
    if (typeof persisted?.syncSessionId === 'string') this.syncSessionId = persisted.syncSessionId
    let session = restoreCapacitorTabSession(
      persisted,
      initialRoute,
      undefined,
      this.store.getters.getRememberTabNavigationHistory === true
    )
    if (startupBehavior === 'loadLandingPage') {
      const landingRoute = this.router.resolve(`/${this.store.getters.getLandingPage}`)
      const landingTab = session.tabs.find(tab => tab.route.path === landingRoute.path)
      if (landingTab) {
        session = activateCapacitorTab(session, landingTab.id)
      } else if (this.tabsEnabled) {
        session = addCapacitorTab(session, createCapacitorTab(landingRoute))
      } else {
        // Hidden tabs would pile up if every start added one
        session = {
          ...session,
          tabs: session.tabs.map(tab => tab.id === session.activeTabId
            ? { ...createCapacitorTab(landingRoute, '', tab.id), isPinned: tab.isPinned, placementOpenerTabId: tab.placementOpenerTabId }
            : tab)
        }
      }
    }
    if (!this.tabsEnabled) session = this.hideOtherTabs(session)
    for (const tab of session.tabs) {
      if (tab.id === session.activeTabId || startupBehavior === 'loadAllTabs') {
        session = loadCapacitorTab(session, tab.id)
      } else if (startupBehavior !== 'restoreTabLoadState') {
        session = unloadCapacitorTab(session, tab.id)
      }
    }
    this.commitSession(session, session.activeTabId)
    this.activationHistory.push(...session.tabs.map(tab => tab.id).filter(id => id === persisted?.syncedActiveTabId && id !== session.activeTabId))
    this.store.commit('setPresentedTab', session.activeTabId)
    tabMediaCoordinator.setPresented(session.activeTabId)
    this.initialized = true

    this.removeRouterHook = this.router.afterEach((to, _from, failure) => {
      if (failure || !this.initialized) return

      const tabId = this.store.getters.getActiveTabId
      const tab = this.store.getters.getTabById(tabId)
      if (!tab || tab.route.fullPath === to.fullPath) return

      this.navigation.push(tabId, to).catch(error => {
        console.error('Failed to record Capacitor tab navigation:', error)
      })
    })
    this.removeStoreSubscription = this.store.subscribe((mutation) => {
      // The TV layout has no tab bar, so it keeps a single tab like disabled tabs.
      if (mutation.type === 'setEnableMobileTabs' || mutation.type === 'setTvLayout') {
        if (this.tabsEnabled) this.enableTabs()
        else this.disableTabs().catch(error => console.error('Failed to disable mobile tabs:', error))
      }
      if (mutation.type === 'setRememberTabNavigationHistory') this.persist()
      else if (PERSISTED_MUTATIONS.has(mutation.type)) this.schedulePersistence()
      if (mutation.type === 'setPresentedTab') {
        this.lastPresented.set(this.store.getters.getPresentedTabId, ++this.presentationOrder)
      }
      if (mutation.type === 'setTabsState' || mutation.type === 'setPresentedTab') this.scheduleTabBudget()
    })

    globalThis.document?.addEventListener('visibilitychange', this.flushOnHide)
    globalThis.document?.addEventListener('change', this.recordControlChange, true)
    globalThis.document?.addEventListener('selectchange', this.recordControlChange, true)
    globalThis.window?.addEventListener?.('pagehide', this.flushOnPageHide)
    this.lastPresented.set(session.activeTabId, ++this.presentationOrder)
    this.scheduleTabBudget()
    const activeTab = this.store.getters.getActiveTab
    if (activeTab?.route.fullPath !== this.router.currentRoute.value.fullPath) {
      await this.navigation.projectRoute(activeTab.route)
      this.navigation.restoreScroll(activeTab.id)
    }
    this.navigation.projectTitle(session.activeTabId)
    this.persist()
  }

  /**
   * @param {string | object} [location]
   * @param {string} [title]
   * @param {boolean} [makeActive]
   * @param {{ incognito?: boolean, lazyLoad?: boolean }} [options] lazily loaded background tabs
   *   load their page once selected
   */
  async createTab(location = `/${this.store.getters.getLandingPage}`, title = '', makeActive = true, { incognito = false, lazyLoad = false } = {}) {
    if (!this.tabsEnabled) return null
    const tab = createCapacitorTab(this.router.resolve(location), title)
    if (lazyLoad && !makeActive) {
      tab.loadState = 'unloaded'
      tab.isLoading = false
    }
    tab.isIncognito = incognito
    return await this.insertTab(tab, makeActive)
  }

  async insertTab(tab, makeActive) {
    const previous = this.currentSession()
    const session = addCapacitorTab(previous, tab, makeActive, this.store.getters.getNewTabPosition ?? 'afterCurrentInOrder')
    if (!makeActive) {
      this.commitSession(session)
      return tab.id
    }

    return await this.commitAndPresent(previous, session) ? tab.id : null
  }

  async activateTab(tabId) {
    const previous = this.currentSession()
    const session = activateCapacitorTab(loadCapacitorTab(previous, tabId), tabId)
    if (session === previous) return false

    return await this.commitAndPresent(previous, session)
  }

  /**
   * @param {string} tabId
   * @param {boolean} [makeActive] background copies load in the background, like links
   */
  async duplicateTab(tabId, makeActive = true) {
    if (!this.tabsEnabled) return null
    const source = this.store.getters.getTabById(tabId)
    if (!source) return null

    const tab = createCapacitorTab(source.route)
    tab.title = source.contentTitle || source.title || source.route.fullPath
    tab.isIncognito = source.isIncognito === true
    return await this.insertTab(tab, makeActive)
  }

  async closeTab(tabId) {
    let previous = this.currentSession()
    if (!previous.tabs.some(tab => tab.id === tabId)) return false

    const wasActive = previous.activeTabId === tabId
    const wasPresented = this.store.getters.getPresentedTabId === tabId
    if (wasPresented && !wasActive) return false
    if (wasActive) this.navigation.saveScroll(tabId)

    if (wasActive && previous.tabs.length > 1) {
      const nextTabId = this.findLoadedReplacementTabId(tabId)
      if (!nextTabId || !await this.activateTab(nextTabId)) return false
      previous = this.currentSession()
    }

    const landingRoute = this.router.resolve(`/${this.store.getters.getLandingPage}`)
    const session = closeCapacitorTab(previous, tabId, landingRoute)
    // The last tab stays, with the landing page
    if (session.activeTabId === tabId) return await this.commitAndPresent(previous, session)

    this.commitSession(session)
    return true
  }

  /**
   * @param {string | null} [closedTabId] the most recently closed tab if omitted
   */
  async restoreClosedTab(closedTabId = null) {
    if (!this.tabsEnabled) return null
    const previous = this.currentSession()
    const session = restoreClosedCapacitorTab(previous, closedTabId)
    if (session === previous) return null

    return await this.commitAndPresent(previous, session) ? session.activeTabId : null
  }

  clearClosedTabs() {
    const session = this.currentSession()
    if (session.closedTabs.length === 0) return false

    this.commitSession({ ...session, closedTabs: [] })
    return true
  }

  getSyncSessions() {
    this.flushPersistence()
    const session = this.currentSession()
    // Incognito tabs and local files never leave this device
    const tabs = session.tabs.filter(tab => !tab.isIncognito && syncTabUrl(tab) !== null)
    return [{
      sessionId: this.syncSessionId,
      updatedAt: this.sessionUpdatedAt,
      activeTabId: findLastActiveTabId([session.activeTabId, ...this.activationHistory], tabs),
      tabs: tabs.map(tab => ({
        id: tab.id,
        url: syncTabUrl(tab),
        title: tab.title,
        isPinned: tab.isPinned,
      })),
    }]
  }

  /**
   * @param {object[]} sessions
   * @param {{ id: string, url: string }[]} [readTabs] the tabs that the sessions are based on, from
   *   `getSyncSessions`. The user opened other tabs, and other pages in these, since then, so they stay
   */
  async applySyncSessions(sessions, readTabs) {
    if (!this.tabsEnabled) return false
    const synced = this.findShownSession(sessions)
    if (!synced) return false

    const previous = this.currentSession()
    const previousTabs = new Map(previous.tabs.map(tab => [tab.id, tab]))
    const readUrls = new Map(readTabs?.map(tab => [tab.id, tab.url]))
    const isChangedSince = tab => readTabs !== undefined && readUrls.get(tab.id) !== syncTabUrl(tab)
    // A tab that plays a local file stays, so the page that it had before needs an ID
    // of its own once another device moved it to the session that shows here now
    const newIds = new Map(synced.sessionId === previous.syncSessionId
      ? []
      : previous.tabs.filter(tab => syncTabUrl(tab) === null).map(tab => [tab.id, window.crypto.randomUUID()]))
    const renamesTabs = synced.tabs.some(tab => newIds.has(tab.id))
    const tabs = new Map(synced.tabs.map(syncedTab => {
      const tab = { ...syncedTab, id: newIds.get(syncedTab.id) ?? syncedTab.id }
      const route = this.router.resolve(getSyncTabRoute(tab.url))
      const title = normalizeLegacyTabTitle(tab.title)
      const isPinned = tab.isPinned === true
      const current = previousTabs.get(tab.id)
      if (current && (isChangedSince(current) || syncTabUrl(current) === null)) return [tab.id, { ...current, isPinned }]
      // Makes the store follow the synced page and title
      const syncedNavigationRevision = (current?.syncedNavigationRevision ?? 0) + 1
      // Unchanged pages stay as they are, also mounted ones
      if (current && getShareableRoute(current.route.fullPath) === route.fullPath) return [tab.id, { ...current, title: title || current.title, isPinned, syncedNavigationRevision }]
      return [tab.id, {
        ...createCapacitorTab(route, title, tab.id),
        isPinned,
        syncedNavigationRevision,
        // Tabs in the background load once selected, like after a restart
        loadState: 'unloaded',
        isLoading: false,
        ...(current && { mountRevision: current.mountRevision, refreshKey: current.refreshKey + 1 }),
      }]
    }))
    // The synced session cannot close incognito tabs and those changed while the sync ran, nor pull the user out of one
    const staysHere = tab => tab.isIncognito || syncTabUrl(tab) === null || isChangedSince(tab)
    const localTabs = previous.tabs.filter(tab => !tabs.has(tab.id) && staysHere(tab))
    const syncedTabId = newIds.get(synced.activeTabId) ?? synced.activeTabId
    const syncedActiveTabId = tabs.has(syncedTabId) ? syncedTabId : tabs.keys().next().value
    const previousActiveTab = previousTabs.get(previous.activeTabId)
    const activeTabId = previousActiveTab && staysHere(previousActiveTab) ? previous.activeTabId : syncedActiveTabId
    const session = loadCapacitorTab({
      ...previous,
      tabs: [...tabs.values(), ...localTabs].sort((a, b) => Number(b.isPinned === true) - Number(a.isPinned === true)),
      activeTabId,
      selectionRevision: previous.selectionRevision + 1,
      syncSessionId: synced.sessionId ?? previous.syncSessionId,
    }, activeTabId)

    const shown = session.tabs.find(tab => tab.id === activeTabId)
    if (activeTabId === this.store.getters.getPresentedTabId && shown.mountRevision === previousTabs.get(activeTabId)?.mountRevision) {
      // Presenting the page again would scroll it back to where it was opened
      this.commitSession(session)
    } else if (!await this.commitAndPresent(previous, session)) {
      return false
    }

    // The synced selection is what this device sends on once a tab that stays here is active
    this.activationHistory = [...new Set([activeTabId, syncedActiveTabId, ...this.activationHistory])]

    // Tabs changed here are newer than the synced session
    const keepsChanges = renamesTabs || previous.tabs.some(tab => !tab.isIncognito && syncTabUrl(tab) !== null && isChangedSince(tab))
    this.sessionUpdatedAt = Number.isFinite(synced.updatedAt) && !keepsChanges ? synced.updatedAt : Date.now()
    this.persist()
    return true
  }

  /**
   * The app shows one session of a set, the same one with every sync.
   * @param {object[]} sessions
   */
  findShownSession(sessions) {
    const available = sessions.filter(session => Array.isArray(session?.tabs) && session.tabs.length > 0)
    return findSharedSession(available, { sessionId: this.syncSessionId, tabs: this.store.getters.getTabs }) ?? available[0]
  }

  async openSyncedSession(session) {
    if (!this.tabsEnabled) return false
    if (!Array.isArray(session?.tabs) || session.tabs.length === 0) return false

    for (const [index, tab] of session.tabs.entries()) {
      const isLast = index === session.tabs.length - 1
      const tabId = await this.createTab(getSyncTabRoute(tab.url), tab.title, isLast, { lazyLoad: true })
      if (!tabId) return false
      if (tab.isPinned === true) this.setPinned(tabId, true)
    }
    return true
  }

  setPinned(tabId, pinned) {
    const previous = this.currentSession()
    const session = setCapacitorTabPinned(previous, tabId, pinned)
    if (session === previous) return false

    this.commitSession(session)
    return true
  }

  moveTab(tabId, targetIndex) {
    const previous = this.currentSession()
    const session = moveCapacitorTab(previous, tabId, targetIndex)
    if (session === previous) return false

    this.commitSession(session)
    return true
  }

  async reloadTab(tabId) {
    const tab = this.store.getters.getTabById(tabId)
    if (!tab) return false

    this.navigation.prepareReload(tabId)

    const previous = this.currentSession()
    const session = reloadCapacitorTab(previous, tabId)
    if (session === previous) return false

    this.commitSession(session)
    return true
  }

  loadTab(tabId) {
    const previous = this.currentSession()
    const session = loadCapacitorTab(previous, tabId)
    if (session === previous) return false

    this.commitSession(session)
    return true
  }

  async unloadTab(tabId) {
    let session = this.currentSession()
    const tab = session.tabs.find(candidate => candidate.id === tabId)
    if (!tab || tab.loadState === 'unloaded') return false

    if (this.store.getters.getPresentedTabId === tabId && session.activeTabId !== tabId) {
      return false
    }

    if (session.activeTabId === tabId) {
      if (session.tabs.length <= 1) return false

      const nextTabId = this.findLoadedReplacementTabId(tabId)
      if (!nextTabId || !await this.activateTab(nextTabId)) return false
      session = this.currentSession()
    }

    const unloaded = unloadCapacitorTab(session, tabId)
    if (unloaded === session) return false

    this.commitSession(unloaded)
    return true
  }

  /**
   * The tab to select instead of an active tab that closes or unloads. Like
   * desktop, it is one that is already loaded or loading when there is one, so
   * closing or unloading never loads another tab needlessly.
   * @param {string} tabId
   * @param {Set<string> | null} [excludedTabIds] tabs that close or unload with it
   * @returns {string | null}
   */
  findLoadedReplacementTabId(tabId, excludedTabIds = null) {
    const { tabs } = this.currentSession()
    const focus = this.store.getters.getTabCloseFocus
    return findReplacementTabId(tabs, tabId, focus, this.activationHistory, { skipUnloaded: true, excludedTabIds }) ??
      findReplacementTabId(tabs, tabId, focus, this.activationHistory, { excludedTabIds })
  }

  settleTabMount(tabId, mountRevision, succeeded) {
    const previous = this.currentSession()
    const session = completeCapacitorTabMount(previous, tabId, mountRevision, succeeded)
    if (session !== previous) this.commitMountResult(session)
  }

  /**
   * A mount result is part of presenting a tab, not a competing change, so a
   * selection whose tab fails to mount still rolls back (see commitAndPresent).
   */
  commitMountResult(session) {
    const generation = this.sessionGeneration
    this.commitSession(session)
    this.sessionGeneration = generation
  }

  async commitAndPresent(previous, session) {
    const previousPresentedTabId = this.store.getters.getPresentedTabId
    const previousActivationHistory = this.activationHistory
    const presentationGeneration = this.commitSession(session)
    if (await this.navigation.requestPresentation(session.activeTabId, session.selectionRevision)) {
      return true
    }

    const current = this.currentSession()
    if (
      this.sessionGeneration !== presentationGeneration ||
      current.activeTabId !== session.activeTabId ||
      current.selectionRevision !== session.selectionRevision
    ) {
      return false
    }

    const rollbackPresentedTabId = previous.tabs.some(tab => tab.id === previousPresentedTabId)
      ? previousPresentedTabId
      : previous.activeTabId
    // Keep mount results that arrived while presenting, such as a failed mount
    const presentedTabs = new Map(session.tabs.map(tab => [tab.id, tab]))
    const currentTabs = new Map(current.tabs.map(tab => [tab.id, tab]))
    const rollback = {
      ...previous,
      tabs: previous.tabs.map(tab => {
        const latest = currentTabs.get(tab.id)
        return latest && latest.loadState !== presentedTabs.get(tab.id)?.loadState
          ? { ...tab, loadState: latest.loadState, isLoading: latest.isLoading, mountRevision: latest.mountRevision }
          : tab
      }),
      selectionRevision: current.selectionRevision + 1
    }
    this.commitSession(rollback, rollbackPresentedTabId)
    this.activationHistory = previousActivationHistory
    await this.navigation.requestPresentation(rollback.activeTabId, rollback.selectionRevision)
    return false
  }

  currentSession() {
    return {
      tabs: this.store.getters.getTabs.map(tab => ({
        id: tab.id,
        title: tab.contentTitle || tab.title || tab.route.fullPath,
        isPinned: tab.isPinned === true,
        isIncognito: tab.isIncognito === true,
        placementOpenerTabId: tab.placementOpenerTabId,
        route: tab.route,
        history: tab.history,
        historyIndex: tab.historyIndex,
        loadState: tab.loadState,
        mountRevision: tab.mountRevision,
        refreshKey: tab.refreshKey,
        isLoading: tab.isLoading,
        isPlaying: tab.isPlaying,
        automaticallyUnloaded: tab.automaticallyUnloaded === true,
        syncedNavigationRevision: tab.syncedNavigationRevision,
        pendingReloadRoute: tab.pendingReloadRoute
      })),
      closedTabs: this.store.getters.getClosedTabs.slice().reverse().map(tab => ({
        id: tab.id,
        title: tab.title || tab.route.fullPath,
        isPinned: tab.isPinned === true,
        placementOpenerTabId: tab.placementOpenerTabId,
        route: tab.route,
        history: tab.history,
        historyIndex: tab.historyIndex
      })),
      activeTabId: this.store.getters.getActiveTabId,
      selectionRevision: this.store.state.tabs.selectionRevision,
      syncSessionId: this.syncSessionId,
    }
  }

  get tabsEnabled() {
    return this.store.getters.getTabsEnabled
  }

  async disableTabs() {
    if (this.disabledSession) return
    // Keep the page actually on screen, even if another tab is still mounting.
    const session = this.hideOtherTabs(this.currentSession(), this.store.getters.getPresentedTabId)
    this.commitSession(session, session.activeTabId)
    this.persist()
    await this.navigation.requestPresentation(session.activeTabId, session.selectionRevision)
  }

  enableTabs() {
    if (!this.disabledSession) return
    const session = this.sessionWithHiddenTabs()
    this.activationHistory = this.disabledSession.activationHistory
    this.disabledSession = null
    this.commitSession({ ...session, selectionRevision: session.selectionRevision + 1 })
    this.persist()
  }

  /**
   * Keeps one tab of a session and holds the others until tabs are turned on
   * again. The saved session includes them, so they also come back after a restart.
   * Their pages unmount, so they load again once selected.
   * @param {object} session
   * @param {string} [shownTabId]
   * @returns {object} the session with only the shown tab
   */
  hideOtherTabs(session, shownTabId) {
    const single = singleTabSession(session, shownTabId)
    this.disabledSession = { ...session, activationHistory: [...this.activationHistory] }
    for (const tab of session.tabs) {
      if (tab.id !== single.activeTabId) {
        this.disabledSession = unloadCapacitorTab(this.disabledSession, tab.id)
      }
    }
    return single
  }

  /** The current session with the tabs that turning tabs off hid back in place. */
  sessionWithHiddenTabs() {
    const current = this.currentSession()
    if (!this.disabledSession) return current
    return {
      ...current,
      tabs: this.disabledSession.tabs.map(tab => tab.id === current.activeTabId
        ? { ...current.tabs[0], isPinned: tab.isPinned, placementOpenerTabId: tab.placementOpenerTabId }
        : tab),
      closedTabs: this.disabledSession.closedTabs
    }
  }

  /** The tabs that turning tabs off hid */
  get hiddenTabs() {
    return this.disabledSession?.tabs.filter(tab => !this.store.getters.getTabById(tab.id)) ?? []
  }

  commitSession(session, presentedTabId = this.store.getters.getPresentedTabId ?? session.activeTabId) {
    const liveIds = new Set(session.tabs.map(tab => tab.id))
    const previousActiveId = this.store.getters.getActiveTabId
    this.activationHistory = [session.activeTabId, previousActiveId, ...this.activationHistory]
      .filter((id, index, ids) => liveIds.has(id) && ids.indexOf(id) === index)
    // Together with its tabs, as they may be saved at any time
    this.syncSessionId = session.syncSessionId ?? this.syncSessionId
    this.store.commit('setTabsState', {
      ...toRuntimeTabState(session, presentedTabId),
      hiddenIncognitoTabIds: this.disabledSession?.tabs
        .filter(tab => tab.isIncognito && !liveIds.has(tab.id)).map(tab => tab.id)
    })
    this.sessionGeneration += 1
    return this.sessionGeneration
  }

  schedulePersistence() {
    if (this.persistTimer !== null || this.persistIdleId !== null) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      if (typeof globalThis.requestIdleCallback === 'function') {
        this.persistIdleId = globalThis.requestIdleCallback(() => {
          this.persistIdleId = null
          this.persist()
        }, { timeout: 1000 })
      } else {
        this.persist()
      }
    }, SESSION_SAVE_DELAY_MS)
  }

  flushPersistence() {
    if (this.persistTimer !== null || this.persistIdleId !== null) this.persist()
  }

  scheduleTabBudget() {
    // WebViews that report their heap unload tabs under memory pressure instead.
    if (this.budgetTimer !== null || getWebViewHeapStatistics()) return
    this.budgetTimer = setTimeout(() => {
      this.budgetTimer = null
      this.enforceTabBudget()
    }, 1000)
  }

  /**
   * Background tabs that can be unloaded without interrupting the user, least
   * recently presented first. Partially entered form values are protected.
   * @param {object} session
   * @param {string[]} [keptTabIds] tabs whose unloading would interrupt the user
   */
  unloadableTabs(session, keptTabIds = []) {
    const ids = new Set(session.tabs.map(tab => tab.id))
    for (const id of this.lastPresented.keys()) {
      if (!ids.has(id)) this.lastPresented.delete(id)
    }
    const kept = new Set(keptTabIds)
    const roots = new Map([...(globalThis.document?.querySelectorAll('.tabContent[data-tab-id]') ?? [])]
      .map(element => [element.dataset.tabId, element]))
    return session.tabs.filter(tab => {
      if (tab.id === session.activeTabId || tab.id === this.store.getters.getPresentedTabId || kept.has(tab.id) ||
          tab.isPlaying || tabMediaCoordinator.isPlaying(tab.id) || tabMediaCoordinator.holdsPlaybackService(tab.id) ||
          tab.isLoading || tab.loadState !== 'loaded') return false
      const root = roots.get(tab.id)
      return !root?.querySelector('[contenteditable="true"]') &&
        ![...(root?.querySelectorAll('input, textarea, [role="combobox"]') ?? [])].some(input => input.tagName === 'BUTTON' || ['checkbox', 'radio', 'range'].includes(input.type)
          ? this.changedControls.has(input)
          : !['button', 'submit', 'hidden'].includes(input.type) && input.value !== input.defaultValue)
    }).sort((left, right) => (this.lastPresented.get(left.id) ?? 0) - (this.lastPresented.get(right.id) ?? 0))
  }

  enforceTabBudget() {
    let session = this.currentSession()
    // Keep two inactive browsing tabs warm. Player and editing routes are
    // protected, as are pinned tabs.
    const candidates = this.unloadableTabs(session).filter(tab => !tab.isPinned &&
      /^\/(?:home|subscriptions|subscribedchannels|trending|popular|history|userplaylists|search|channel|hashtag)(?:\/|$)/.test(tab.route.path))
    for (const tab of candidates.slice(0, Math.max(0, candidates.length - 2))) {
      session = unloadCapacitorTab(session, tab.id, true)
    }
    if (candidates.length > 2) this.commitSession(session)
  }

  /**
   * Frees WebView memory by unloading a percentage of the least recently
   * presented background tabs, like the desktop tab manager.
   * @param {number} percentage
   * @param {string[]} [keptTabIds] tabs whose unloading would interrupt the user
   * @returns {number} The number of unloaded tabs
   */
  unloadLeastRecentlyUsedTabs(percentage, keptTabIds = []) {
    if (!Number.isFinite(percentage) || percentage < 10 || percentage > 100) percentage = 50
    let session = this.currentSession()
    const candidates = this.unloadableTabs(session, keptTabIds)
    const tabs = candidates.slice(0, Math.ceil(candidates.length * percentage / 100))
    for (const tab of tabs) session = unloadCapacitorTab(session, tab.id, true)
    if (tabs.length > 0) this.commitSession(session)
    return tabs.length
  }

  persist() {
    clearTimeout(this.persistTimer)
    this.persistTimer = null
    if (this.persistIdleId !== null) {
      globalThis.cancelIdleCallback?.(this.persistIdleId)
      this.persistIdleId = null
    }
    try {
      const session = {
        ...toPersistedSession(
          this.sessionWithHiddenTabs(),
          this.store.getters.getRememberTabNavigationHistory === true,
          this.activationHistory
        ),
        syncSessionId: this.syncSessionId
      }
      // Runtime updates (mount acknowledgement, playback, presentation) often
      // leave the persisted fields unchanged. Ignore them.
      const content = JSON.stringify(session)
      if (content === this.lastPersistedContent) return
      this.sessionUpdatedAt = Date.now()
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...session, updatedAt: this.sessionUpdatedAt }))
      this.lastPersistedContent = content
    } catch (error) {
      console.error('Failed to persist Capacitor tabs:', error)
    }
  }

  dispose() {
    this.flushPersistence()
    clearTimeout(this.budgetTimer)
    this.budgetTimer = null
    globalThis.document?.removeEventListener('visibilitychange', this.flushOnHide)
    globalThis.document?.removeEventListener('change', this.recordControlChange, true)
    globalThis.document?.removeEventListener('selectchange', this.recordControlChange, true)
    globalThis.window?.removeEventListener?.('pagehide', this.flushOnPageHide)
    this.removeRouterHook()
    this.removeStoreSubscription()
    this.disabledSession = null
    this.initialized = false
  }
}

/**
 * Desktop versions before this one only open their own kind of URL.
 * @returns {string | null} null for a tab that plays a local file
 */
function syncTabUrl(tab) {
  const route = getShareableRoute(tab.route.fullPath)
  return route === null ? null : `app://bundle/index.html#${route}`
}

function singleTabSession(session, tabId = session.activeTabId) {
  const tab = session.tabs.find(tab => tab.id === tabId) ?? session.tabs.find(tab => tab.id === session.activeTabId)
  return {
    ...session,
    tabs: [{ ...tab, isPinned: false, placementOpenerTabId: undefined }],
    closedTabs: [],
    activeTabId: tab.id,
    selectionRevision: session.selectionRevision + 1
  }
}

/**
 * @param {object[]} tabs
 * @param {string} tabId the tab that is closing or unloading
 * @param {string} [focus] the tab close focus setting
 * @param {string[]} [activationHistory] most recently active first
 * @param {{ skipUnloaded?: boolean, excludedTabIds?: Set<string> | null }} [options]
 *   skipUnloaded leaves out tabs that would have to load again
 * @returns {string | null}
 */
function findReplacementTabId(tabs, tabId, focus = 'lastActiveTab', activationHistory = [], { skipUnloaded = false, excludedTabIds = null } = {}) {
  const tabIndex = tabs.findIndex(tab => tab.id === tabId)
  if (tabIndex === -1) return null

  const isSelectable = tab => tab != null && tab.id !== tabId &&
    excludedTabIds?.has(tab.id) !== true && (!skipUnloaded || tab.loadState !== 'unloaded')
  const previousTabs = tabs.slice(0, tabIndex).reverse()
  const nextTabs = tabs.slice(tabIndex + 1)
  if (focus !== 'previousTab' && focus !== 'nextTab') {
    const openerTabReplacementId = findOpenerTabReplacementId(tabs, tabId, activationHistory, {
      isSelectable,
      isClosing: id => excludedTabIds?.has(id) === true
    })
    if (openerTabReplacementId != null) return openerTabReplacementId

    const tabsById = new Map(tabs.map(tab => [tab.id, tab]))
    const recentTab = activationHistory.map(id => tabsById.get(id)).find(isSelectable)
    return (recentTab ?? nextTabs.find(isSelectable) ?? previousTabs.find(isSelectable))?.id ?? null
  }
  const [preferredTabs, fallbackTabs] = focus === 'nextTab' ? [nextTabs, previousTabs] : [previousTabs, nextTabs]
  const preferred = preferredTabs.find(isSelectable)
  const fallback = fallbackTabs.find(isSelectable)
  // Match desktop: prefer a loaded opposite neighbor, but never skip over
  // the nearest tab on the configured side to find a more distant loaded tab.
  if (preferred?.loadState !== 'loaded' && fallback?.loadState === 'loaded') return fallback.id
  return (preferred ?? fallback)?.id ?? null
}

/** Leaves out `oneTimeTimestamp`, so a restored tab uses the newer saved position, as in main/tabs/tabRoutes.js */
function toPersistedRoute(route) {
  if (!('oneTimeTimestamp' in route.query)) return route
  const query = { ...route.query }
  delete query.oneTimeTimestamp
  return normalizeRoute({ ...route, query, fullPath: buildFullPath(route.path, query, route.hash) })
}

function toPersistedSession(session, rememberHistory, activationHistory) {
  const serializeTab = (tab, includeLoadState) => ({
    id: tab.id,
    title: tab.title,
    isPinned: tab.isPinned,
    placementOpenerTabId: tab.placementOpenerTabId,
    route: toPersistedRoute(tab.route),
    ...(rememberHistory && { history: tab.history.map(entry => ({ ...entry, route: toPersistedRoute(entry.route) })), historyIndex: tab.historyIndex }),
    ...(includeLoadState && {
      isUnloaded: tab.loadState === 'unloaded',
      automaticallyUnloaded: tab.loadState === 'unloaded' && tab.automaticallyUnloaded === true
    })
  })

  // Incognito tabs are not restored
  const tabs = session.tabs.filter(tab => !tab.isIncognito)
  const recentTabIds = [session.activeTabId, ...activationHistory]
  const activeTabId = findLastActiveTabId(recentTabIds, tabs)
  const syncedTabs = tabs.filter(tab => syncTabUrl(tab) !== null)
  return {
    tabs: tabs.map(tab => serializeTab(tab, true)),
    closedTabs: session.closedTabs.map(tab => serializeTab(tab, false)),
    activeTabId,
    // Other devices keep the selection from before a tab that they don't get
    ...(tabs.length > 0 && !syncedTabs.some(tab => tab.id === activeTabId) && { syncedActiveTabId: findLastActiveTabId(recentTabIds, syncedTabs) })
  }
}
