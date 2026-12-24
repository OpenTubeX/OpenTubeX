import { BrowserWindow, app, shell } from 'electron'
import { randomUUID } from 'crypto'
import { normalizeTabGroupIcon } from '../../tabGroupIcons.js'
import { getTabAvatarPath } from '../../tabAvatarRoute.js'
import { IpcChannels } from '../../constants.js'
import { getFixedInternalRouteTitle } from '../../internalRoutes.js'
import {
  clearTabSession,
  saveTabSession
} from './TabSessionStore.js'
import { tabPreviewStorage } from './TabPreviewStorage.js'
import { TabPreviewController } from './TabPreviewController.js'
import { TabRendererBridge } from './TabRendererBridge.js'
import {
  buildReorderedTabMap,
  getContiguousGroupOrder,
  getGroupedTabInsertIndex,
  resetTabPlacementOpeners,
  restoreTabPlacementOpeners
} from './tabOrder.js'
import {
  isTabPreviewDataUrl,
  normalizeTabPreviewFileName,
  normalizeTabPreviewFilter
} from './tabPreviewCache.js'
import { isTabActivatable } from './tabAvailability.js'
import {
  DEFAULT_NEW_TAB_POSITION,
  getNewTabSkipSilence,
  getStoredCloseWindowWithLastTab,
  getStoredLandingRoute,
  getStoredNewTabPosition,
  getStoredStartupProfileSettings,
  getStoredRememberTabNavigationHistory,
  getTabCloseFocus,
  areTabsEnabled,
  normalizeNewTabPosition,
  refreshStoredSkipSilenceSettings,
  refreshStoredTabCloseFocus,
  refreshStoredTabsEnabled,
  setEnableSkipSilenceByDefault,
  setShowSkipSilenceButton,
  setTabCloseFocus,
  setTabsSetting
} from './tabPreferences.js'
import {
  cloneRoute,
  formatDefaultTabTitle,
  formatWindowTitle,
  getRouteFromUrl,
  getVideoIdFromUrl,
  isLiveAutoplayTab,
  normalizeRoute,
  normalizeRoutePath,
  resolveTabTitle,
  sanitizeNavigationHistory,
  stripOneTimeTimestampFromUrl
} from './tabRoutes.js'
import { normalizeLegacyTabTitle } from '../../legacyTabTitle.js'
import { isExternalBrowserUrl, isOpenTubeXUrl } from '../utils.js'
import { releaseForegroundLock } from '../backgroundExternalLink.js'
import { withTimeoutFallback } from '../../sharedUtils.js'
import { findOpenerTabReplacementId } from '../../tabCloseFocus.js'

/** @type {Map<number, TabManager>} windowId -> TabManager */
const tabManagers = new Map()

const VALID_TAB_COLORS = new Set(['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'])
const MAX_TAB_GROUP_NAME_LENGTH = 80
const TAB_TRANSFER_MOUNT_TIMEOUT_MS = 8000
const STARTUP_TAB_MOUNT_DELAY_MS = 50
const SESSION_SAVE_DELAY_MS = 250
const RAPID_TAB_CREATION_BATCH_DELAY_MS = 40
const RAPID_TAB_CREATION_BATCH_MAX_DELAY_MS = 100
const transferringTabIds = new Set()
/** @type {Set<Promise<unknown>>} the running moves of tabs between windows */
const tabTransfers = new Set()
/**
 * The running replacements of windows' tabs with synced ones, which moves of
 * tabs and a change of the tabs setting wait for.
 * @type {Set<Promise<unknown>>}
 */
const syncApplies = new Set()
const TAB_LOADING_SOURCE_MOUNT = 'mount'
const TAB_LOADING_SOURCE_RENDERER = 'renderer'

/**
 * @typedef {'unloaded' | 'mounting' | 'loaded' | 'unloading'} TabLoadState
 */

/**
 * @typedef {object} TabInfo
 * @property {string} id
 * @property {string} url
 * @property {{name?: string | null, path: string, params: Record<string, string>, query: Record<string, string>, hash: string, fullPath: string}} route
 * @property {string} title
 * @property {string | null} avatarDataUrl
 * @property {string | null} avatarFileName
 * @property {string | null} avatarSourceUrl the remote image the avatar was made from
 * @property {number} lastActiveAt
 * @property {boolean} isPlaying
 * @property {boolean} isPinned
 * @property {boolean} isLoading
 * @property {boolean} mountDeferred
 * @property {Set<string>} loadingSources
 * @property {string | null} color
 * @property {string | null} previewDataUrl
 * @property {number} previewCapturedAt
 * @property {string | null} previewFileName
 * @property {string} previewFilter the grayscale filter the preview shows, see TabPreviewController.setPreviewFilter
 * @property {ReturnType<typeof setTimeout> | null} previewCaptureTimeoutId
 * @property {Promise<string | null> | null} previewCapturePromise
 * @property {boolean} skipSilence
 * @property {boolean} isIncognito
 * @property {boolean} automaticallyUnloaded
 * @property {TabLoadState} loadState
 * @property {boolean} preloadInBackground
 * @property {number} mountRevision
 * @property {number} refreshKey
 * @property {number} syncedNavigationRevision
 * @property {string | null} placementOpenerTabId
 * @property {NavigationHistoryEntry[] | null} navigationHistory
 * @property {number} navigationHistoryIndex
 * @property {boolean} persistNavigationHistory
 * @property {string | null} groupId
 */

/** @typedef {import('./tabRoutes.js').NavigationHistoryEntry} NavigationHistoryEntry */

/**
 * @template T
 * @param {Set<Promise<unknown>>} running
 * @param {Promise<T>} promise in the set until it settles
 * @returns {Promise<T>}
 */
async function trackPromise(running, promise) {
  running.add(promise)
  try {
    return await promise
  } finally {
    running.delete(promise)
  }
}

export class TabManager {
  // Preference entry points for the main process and the tab IPC handlers.
  static setTabCloseFocus = setTabCloseFocus
  static refreshStoredTabCloseFocus = refreshStoredTabCloseFocus
  static setEnableSkipSilenceByDefault = setEnableSkipSilenceByDefault
  static setShowSkipSilenceButton = setShowSkipSilenceButton
  static refreshStoredSkipSilenceSettings = refreshStoredSkipSilenceSettings
  static areTabsEnabled = areTabsEnabled
  static refreshStoredTabsEnabled = refreshStoredTabsEnabled

  /**
   * Turning tabs off leaves every window with the tab it shows, and turning
   * them on again in the same session brings back the others.
   * @param {'enableMobileTabs' | 'tvLayout'} settingId
   * @param {unknown} value
   */
  static setTabsSetting(settingId, value) {
    setTabsSetting(settingId, value)
    TabManager._applyTabsSetting()
  }

  /** Hides or shows the other tabs of each window as the setting asks. */
  static _applyTabsSetting() {
    // A sync replacement in progress finishes first, so it replaces every
    // window's tabs or none, and the windows hide or show them after it
    if (syncApplies.size > 0) return
    const enabled = areTabsEnabled()
    for (const manager of tabManagers.values()) {
      if (enabled) manager.showHiddenTabs()
      else if (!manager._hiddenTabs) manager.hideOtherTabs()
    }
  }

  /**
   * Replaces windows' tabs with synced sessions while a change of the tabs
   * setting waits.
   * @template T
   * @param {() => Promise<T>} replace
   * @returns {Promise<T>}
   */
  static async runSyncApply(replace) {
    try {
      return await trackPromise(syncApplies, replace())
    } finally {
      TabManager._applyTabsSetting()
    }
  }

  /**
   * Hidden tabs save their navigation history only while it is remembered, as
   * the renderer has the shown tabs do. They keep it for Back and Forward.
   * @param {boolean} remembered
   */
  static setHiddenNavigationHistoriesSaved(remembered) {
    for (const manager of tabManagers.values()) {
      if (!manager._hiddenTabs) continue
      for (const tab of manager._hiddenTabs.tabs.values()) {
        tab.persistNavigationHistory = remembered && tab.navigationHistory != null
      }
      manager._scheduleSessionSave()
    }
  }

  // Called through the class so tests can replace the stored landing page.
  static getStoredLandingRoute = getStoredLandingRoute

  /**
   * @param {unknown} value
   * @returns {string | null}
   */
  static normalizeTabColor(value) {
    return VALID_TAB_COLORS.has(value) ? value : null
  }

  /**
   * @param {unknown} value
   * @returns {string}
   */
  static normalizeTabGroupName(value) {
    return typeof value === 'string'
      ? value.trim().slice(0, MAX_TAB_GROUP_NAME_LENGTH)
      : ''
  }

  /**
   * Clears persisted tab thumbnails and channel avatars without leaving live
   * tabs pointing at files that no longer exist. Enabled caches resume after
   * cleanup and refill as tabs are used.
   * @returns {Promise<void>}
   */
  static async clearTabPreviewCache() {
    const states = Array.from(tabManagers.values(), manager => ({
      manager,
      previewsEnabled: manager.previews.previewsEnabled,
      avatarsEnabled: manager.previews.avatarsEnabled
    }))

    try {
      await Promise.all(states.map(async ({ manager, previewsEnabled, avatarsEnabled }) => {
        if (previewsEnabled) await manager.previews.setPreviewsEnabled(false)
        if (avatarsEnabled) await manager.previews.setAvatarsEnabled(false)
      }))

      await tabPreviewStorage.prune([])
    } finally {
      await Promise.all(states.map(async ({ manager, previewsEnabled, avatarsEnabled }) => {
        if (previewsEnabled) await manager.previews.setPreviewsEnabled(true)
        if (avatarsEnabled) await manager.previews.setAvatarsEnabled(true)
      }))
    }
  }

  /**
   * @param {string} url
   * @returns {string}
   */
  static getOpenTubeXRoute(url) {
    return getRouteFromUrl(url).fullPath
  }

  /** @returns {IterableIterator<TabManager>} */
  static getAll() {
    return tabManagers.values()
  }

  /**
   * The app's windows, without others such as the Rumble check or GPU
   * internals. A window counts until it is destroyed, like in
   * `BrowserWindow.getAllWindows()`.
   * @returns {import('electron').BrowserWindow[]}
   */
  static getWindows() {
    return [...tabManagers.values()].map(manager => manager.browserWindow)
  }

  /**
   * @param {number} windowId
   * @returns {TabManager|undefined}
   */
  static getForWindow(windowId) {
    return tabManagers.get(windowId)
  }

  /**
   * Resolve the manager from the BrowserWindow's one shared renderer.
   * @param {import('electron').WebContents} webContents
   * @returns {TabManager|undefined}
   */
  static getFromWebContents(webContents) {
    const browserWindow = BrowserWindow.fromWebContents(webContents)
    return browserWindow ? tabManagers.get(browserWindow.id) : undefined
  }

  /**
   * @param {string} tabId
   * @returns {TabManager|undefined}
   */
  static getManagerForTabId(tabId) {
    for (const manager of tabManagers.values()) {
      if (manager.tabs.has(tabId)) {
        return manager
      }
    }
    return undefined
  }

  /**
   * @returns {Set<string>} video IDs referenced by tabs in any window
   */
  static getOpenVideoIds() {
    const videoIds = new Set()
    for (const manager of tabManagers.values()) {
      for (const tab of manager.tabs.values()) {
        const videoId = getVideoIdFromUrl(tab.url)
        if (videoId !== null) {
          videoIds.add(videoId)
        }
      }
    }
    return videoIds
  }

  /**
   * @param {number} excludeWindowId
   * @returns {Array<{ windowId: number, label: string }>}
   */
  static listMoveTargets(excludeWindowId) {
    const candidates = Array.from(tabManagers.values())
      .filter(manager => !manager.browserWindow.isDestroyed() && manager.browserWindow.id !== excludeWindowId)
      .sort((a, b) => a.browserWindow.id - b.browserWindow.id)

    const baseTitle = (manager) => manager.browserWindow.getTitle().trim() || app.getName()
    const counts = new Map()
    for (const manager of candidates) {
      const title = baseTitle(manager)
      counts.set(title, (counts.get(title) || 0) + 1)
    }

    const indexByTitle = new Map()
    return candidates.map(manager => {
      const title = baseTitle(manager)
      let label = title
      if ((counts.get(title) ?? 1) > 1) {
        const index = (indexByTitle.get(title) || 0) + 1
        indexByTitle.set(title, index)
        label = `${title} (${index})`
      }
      return { windowId: manager.browserWindow.id, label }
    })
  }

  /**
   * Move tabs into a window opened for them.
   * @param {string[]} tabIds
   * @param {() => Promise<import('electron').BrowserWindow>} openWindow Opens a window without tabs
   * @param {TabManager} [source] the window to move them from, if they are still there
   * @returns {Promise<number>} The number of moved tabs
   */
  static async moveTabsToNewWindow(tabIds, openWindow, source) {
    const browserWindow = await openWindow()
    const target = TabManager.getForWindow(browserWindow.id)
    let moved = 0
    // The mount timeout of each move starts when the tab is staged, so it
    // shouldn't also cover the new renderer's startup.
    if (target && await withTimeoutFallback(target._rendererReadyPromise.then(() => true), TAB_TRANSFER_MOUNT_TIMEOUT_MS, false)) {
      for (const tabId of tabIds) {
        if (await TabManager.moveTabToWindow(tabId, browserWindow.id, source)) moved += 1
      }
    }
    // A link can open in the window while the tabs move, so it may not be empty
    if (moved === 0 && !browserWindow.isDestroyed() && (target?.tabs.size ?? 0) === 0) {
      // Destroy skips the close handler, so the empty window isn't remembered
      // as a recently closed window. Destroy it before awaiting anything, so
      // no tab can open in it in between.
      browserWindow.destroy()
      await target?.clearSession()
    }
    return moved
  }

  /** Whether a tab is in two windows, as while it moves between them. */
  static get isMovingTabs() {
    return tabTransfers.size > 0
  }

  /** Others may have started once this resolves. */
  static whenTabMovesSettled() {
    return Promise.allSettled(tabTransfers)
  }

  /**
   * @param {string} tabId
   * @param {number} targetWindowId
   * @param {TabManager} [source] the window to move it from, if it is still there
   * @returns {Promise<boolean>} whether the tab moved
   */
  static async moveTabToWindow(tabId, targetWindowId, source) {
    // A sync may move the tab, too
    while (syncApplies.size > 0) await Promise.allSettled(syncApplies)
    return trackPromise(tabTransfers, TabManager._moveTabToWindow(tabId, targetWindowId, source ?? TabManager.getManagerForTabId(tabId)))
  }

  static async _moveTabToWindow(tabId, targetWindowId, source) {
    if (transferringTabIds.has(tabId) || !areTabsEnabled()) {
      return false
    }

    const target = TabManager.getForWindow(targetWindowId)
    if (!source || !target || source.browserWindow.id === targetWindowId) {
      return false
    }
    if (source.browserWindow.isDestroyed() || target.browserWindow.isDestroyed()) {
      return false
    }

    transferringTabIds.add(tabId)
    try {
      const snapshot = source.createTransferSnapshot(tabId)
      if (!snapshot) {
        return false
      }

      const stagedTab = target.adoptTransferredTab(snapshot)
      const mounted = await target.waitForTabMount(
        stagedTab.id,
        stagedTab.mountRevision,
        TAB_TRANSFER_MOUNT_TIMEOUT_MS
      )

      if (
        !mounted ||
        // Without tabs, the destination would keep its shown tab out of reach
        !areTabsEnabled() ||
        source.browserWindow.isDestroyed() ||
        target.browserWindow.isDestroyed() ||
        !source.tabs.has(tabId)
      ) {
        target.removeStagedTransferredTab(tabId)
        return false
      }

      const detached = source.detachTabForTransfer(tabId)
      if (!detached) {
        target.removeStagedTransferredTab(tabId)
        return false
      }

      // The destination mounted from the snapshot taken before the mount wait.
      // The source tab may have resolved a real title or refreshed its preview in
      // the meantime, so reconcile the order-independent metadata from the latest
      // source state before activating. (url/route stay as mounted; isPinned is
      // fixed by insertion order and must not change here.)
      stagedTab.title = detached.title
      stagedTab.avatarDataUrl = detached.avatarDataUrl
      stagedTab.avatarFileName = detached.avatarFileName
      stagedTab.avatarSourceUrl = detached.avatarSourceUrl
      stagedTab.color = detached.color
      stagedTab.previewDataUrl = detached.previewDataUrl
      stagedTab.previewCapturedAt = detached.previewCapturedAt
      stagedTab.previewFileName = detached.previewFileName
      stagedTab.previewFilter = detached.previewFilter
      stagedTab.skipSilence = detached.skipSilence === true

      stagedTab.isTransferStaged = false
      target.activateTab(tabId)
      target.browserWindow.focus()
      if (source.tabs.size === 0) {
        source.browserWindow.close()
      }
      return true
    } catch (error) {
      console.error('Failed to move tab to another window:', error)
      target.removeStagedTransferredTab(tabId)
      return false
    } finally {
      transferringTabIds.delete(tabId)
    }
  }

  /**
   * @param {import('electron').BrowserWindow} browserWindow
   * @param {string} rootAppUrl
   * @param {string} _preloadPath
   * @param {string} [sessionId]
   * @param {(title: string) => void} [setWindowTitle]
   */
  constructor(browserWindow, rootAppUrl, _preloadPath, sessionId, setWindowTitle) {
    this.browserWindow = browserWindow
    const setTitle = setWindowTitle ?? (title => browserWindow.setTitle(title))
    this._setWindowTitle = title => setTitle(formatWindowTitle(title))
    this.rootAppUrl = rootAppUrl
    this.sessionId = sessionId || randomUUID()
    /** @type {string | null} the session before a pending sync claim, while its replacement has not started */
    this._sessionIdBeforeSyncClaim = null
    /**
     * The own settings of the window's active profile, which its renderer
     * reports, or null until it does.
     * @type {Record<string, unknown> | null}
     */
    this.profileSettings = null
    /** @type {Map<string, TabInfo>} */
    this.tabs = new Map()
    /** @type {string|null} */
    this.activeTabId = null
    /** @type {string|null} */
    this.presentedTabId = null
    /** @type {string[]} Most recent activation first; background opens are excluded. */
    this.activationHistory = []
    this.selectionRevision = 0
    /** @type {Array<{ id: string, url: string, title?: string, isPinned?: boolean, color?: string | null, groupId?: string | null, history?: object[] | null, historyIndex?: number, tabIndex: number }>} */
    this.closedTabs = []
    this.lastClosedWindowSession = null
    /** @type {Map<string, {id: string, name: string, color: string | null, icon: string, isCollapsed: boolean}>} */
    this.tabGroups = new Map()
    this.tabBarScrollPosition = 0
    this.contextMenuTabId = null
    /** @type {string[]} */
    this.contextMenuSelectedTabIds = []
    /** @type {Map<string, string>} The web addresses of the selected tabs' pages of other platforms */
    this.contextMenuPlatformLinks = new Map()
    /** @type {string[]} */
    this.selectedTabIds = []
    this.lastReorderRequestId = null
    this.contextMenuSurface = 'content'
    /** @type {string | null} */
    this.contextMenuTabGroupId = null
    this.contextMenuSubscriptionFeedTab = null
    this.contextMenuSubscriptionNewFeedTab = false
    this.contextMenuSubscriptionFeedHasNewContent = false
    this.contextMenuTabBarVertical = false
    /**
     * The tabs that turning tabs off hid, and the order of all tabs then.
     * @type {{ order: string[], tabs: Map<string, TabInfo> } | null}
     */
    this._hiddenTabs = null
    this._sessionSaveTimer = null
    this._lastSessionSaveContent = null
    this._lastSyncSessionContent = null
    this._sessionSavePromise = Promise.resolve()
    this._sessionPersistenceDisabled = false
    this.sessionUpdatedAt = 0
    /** When the latest change not yet compared with the saved session was made. */
    this._sessionChangedAt = null
    this._pendingTabMountWaiters = new Map()
    this._deferredCloseTabIds = new Set()
    this._deferredUnloadTabIds = new Set()
    // Orders deferred closes against the closed tabs, so reopening picks the latest close
    this._closeCount = 0
    /** @type {Map<string, number>} */
    this._deferredCloseOrder = new Map()
    // Reopening a closing tab cancels its unloads that started before then
    this._unloadRevision = 0
    /** @type {Map<string, number>} */
    this._unloadCancelledRevisions = new Map()
    // Keep restored background tabs from competing with the selected video
    // until it starts playing, is deliberately paused, or fails.
    this._deferredStartupTabIds = new Set()
    this._startupPriorityTabId = null
    this._startupPriorityLoadingObserved = false
    this._startupMountQueue = new Set()
    this._startupMountTimer = null
    this._startupMountRunning = false
    // While a batch runs, state broadcasts and session writes are collapsed into
    // a single one that is emitted once the batch finishes (see runBatched).
    this._batchDepth = 0
    this._batchedBroadcastPending = false
    this._batchedSessionSavePending = false
    this._rapidTabCreationBatch = null
    this.previews = new TabPreviewController(this, () => tabManagers.values())
    /** Tabs whose navigation history the renderer has already been sent. */
    this._historyAnnouncedTabIds = new Set()
    /** @type {Map<string, string | null>} avatar data URL last sent per tab */
    this._announcedAvatarUrls = new Map()
    this.bridge = new TabRendererBridge(browserWindow)
    /**
     * Settles once the window has restored or created its first tabs.
     * @type {Promise<void>}
     */
    this.initialTabsCreated = Promise.resolve()
    this._initialPresentationResolved = false
    this._initialPresentationPromise = new Promise(resolve => {
      this._resolveInitialPresentation = resolve
    })
    /** Settles once the renderer has first booted its tab runtime. */
    this._rendererReadyPromise = new Promise(resolve => {
      this._resolveRendererReady = resolve
    })

    tabManagers.set(browserWindow.id, this)
    this._installNavigationHandlers()

    browserWindow.on('closed', () => {
      clearTimeout(this._sessionSaveTimer)
      this._sessionSaveTimer = null
      clearTimeout(this._startupMountTimer)
      this._startupMountQueue.clear()
      if (this._rapidTabCreationBatch) {
        clearTimeout(this._rapidTabCreationBatch.timeoutId)
        this._rapidTabCreationBatch.resolve()
        this._rapidTabCreationBatch = null
      }
      tabManagers.delete(browserWindow.id)
      // Preview refreshes can self-reschedule (see _scheduleTabPreviewRefresh), so
      // any still-pending capture timer would keep firing and pin this manager
      // alive after the window is gone. Clear them all before releasing it.
      for (const tab of this.tabs.values()) {
        this.previews.clearRefresh(tab)
      }
      for (const waiters of this._pendingTabMountWaiters.values()) {
        for (const waiter of waiters) {
          clearTimeout(waiter.timeoutId)
          waiter.resolve(false)
        }
      }
      this._pendingTabMountWaiters.clear()
    })
  }

  _installNavigationHandlers() {
    // The preload API stays attached across navigations, so an external page
    // must never replace the app document. Links are handled by the renderer.
    this.browserWindow.webContents.on('will-navigate', (event) => {
      if (!isOpenTubeXUrl(event.url)) event.preventDefault()
    })

    this.browserWindow.webContents.setWindowOpenHandler((details) => {
      const parsedUrl = URL.parse(details.url)
      const currentUrl = this.browserWindow.webContents.getURL()

      if (parsedUrl !== null && isOpenTubeXUrl(currentUrl)) {
        if (isOpenTubeXUrl(parsedUrl)) {
          this.createTabWithPreferenceFromOpener({
            url: details.url,
            makeActive: true
          }, this.presentedTabId ?? this.activeTabId).catch(error => {
            console.error('Failed to open window.open URL in a new tab:', error)
          })
        } else if (isExternalBrowserUrl(parsedUrl)) {
          releaseForegroundLock()
          shell.openExternal(details.url).catch(error => {
            console.error('Failed to open window.open URL externally:', error)
          })
        }
      }

      return { action: 'deny' }
    })
  }

  markRendererReady() {
    this.bridge.markReady()
    this._resolveRendererReady()
    this._broadcastStateUpdate()
  }

  /**
   * @param {number} [timeoutMs]
   * @returns {Promise<boolean>}
   */
  async waitForInitialPresentation(timeoutMs = 8000) {
    if (this._initialPresentationResolved) {
      return true
    }

    return await withTimeoutFallback(this._initialPresentationPromise.then(() => true), timeoutMs, false)
  }

  /**
   * @param {TabInfo} tab
   * @param {string} title
   * @returns {boolean}
   */
  applyTabTitle(tab, title) {
    const nextTitle = resolveTabTitle(tab.title, title)
    if (nextTitle === tab.title) {
      return false
    }

    tab.title = nextTitle
    if (this.activeTabId === tab.id) {
      this._setWindowTitle(nextTitle)
    }

    this._broadcastStateUpdate()
    this._scheduleSessionSave()
    return true
  }

  /**
   * @param {TabInfo} tab
   * @param {unknown} avatarBytes
   * @param {string} routePath
   * @param {unknown} sourceUrl
   * @returns {Promise<boolean>}
   */
  applyTabAvatar(tab, avatarBytes, routePath, sourceUrl) {
    return this.previews.applyAvatar(tab, avatarBytes, routePath, sourceUrl)
  }

  /**
   * @param {boolean} enabled
   * @returns {Promise<void>}
   */
  setTabAvatarsEnabled(enabled) {
    return this.previews.setAvatarsEnabled(enabled)
  }

  /**
   * @param {string | undefined} url
   * @param {string | undefined} route
   * @param {object | undefined} query
   * @returns {{url: string, route: ReturnType<typeof normalizeRoute>}}
   */
  _resolveTabLocation(url, route, query) {
    if (url) {
      return {
        url,
        route: getRouteFromUrl(url)
      }
    }

    const normalizedRoute = normalizeRoute({
      path: normalizeRoutePath(route || '/'),
      query
    })

    return {
      url: this._urlFromRoute(normalizedRoute),
      route: normalizedRoute
    }
  }

  /**
   * @param {ReturnType<typeof normalizeRoute>} route
   * @returns {string}
   */
  _urlFromRoute(route) {
    return `${this.rootAppUrl}#${route.fullPath}`
  }

  /**
   * @param {string} tabId
   * @param {TabInfo} tabInfo
   * @param {number} preferredIndex
   */
  _insertTabEntry(tabId, tabInfo, preferredIndex) {
    if (!tabInfo.isPinned && preferredIndex >= this.tabs.size) {
      this.tabs.set(tabId, tabInfo)
      return
    }
    const entries = Array.from(this.tabs.entries())
    const pinnedCount = entries.filter(([, tab]) => tab.isPinned).length
    let insertIndex = Math.max(0, Math.min(preferredIndex, entries.length))

    if (tabInfo.isPinned) {
      insertIndex = Math.min(insertIndex, pinnedCount)
    } else {
      insertIndex = Math.max(insertIndex, pinnedCount)
    }

    entries.splice(insertIndex, 0, [tabId, tabInfo])
    this.tabs = new Map(entries)
  }

  /**
   * @param {object} [options]
   * @returns {TabInfo}
   */
  createTab(options = {}) {
    const {
      id: requestedId,
      url,
      route,
      query,
      title,
      avatarDataUrl = null,
      avatarFileName = null,
      avatarSourceUrl = null,
      isPinned = false,
      color = null,
      previewDataUrl = null,
      previewCapturedAt = 0,
      previewFileName = null,
      previewFilter = '',
      makeActive = true,
      openPosition = DEFAULT_NEW_TAB_POSITION,
      lazyLoad = false,
      isUnloaded = false,
      automaticallyUnloaded = false,
      preloadInBackground = false,
      history = null,
      historyIndex = null,
      persistHistory = history != null,
      skipSilence = getNewTabSkipSilence(),
      isIncognito = false,
      groupId = null,
      openerTabId = this.activeTabId,
      _preferredIndex = null,
      _deferUpdates = false,
      _deferMount = false
    } = options

    // Only trusted callers (session restore, transfers) supply an id; renderer
    // options are stripped upstream. Validate defensively and never reuse an id
    // that already exists, which would silently drop a tab from the Map.
    let id = typeof requestedId === 'string' && requestedId.length > 0 ? requestedId : randomUUID()
    while (this.tabs.has(id)) {
      id = randomUUID()
    }

    const location = this._resolveTabLocation(url, route, query)
    const startsUnloaded = (Boolean(lazyLoad) || Boolean(isUnloaded)) && !makeActive && !preloadInBackground
    const shouldMount = !startsUnloaded
    const restoredPreviewDataUrl = isTabPreviewDataUrl(previewDataUrl)
      ? previewDataUrl
      : null
    const restoredPreviewFileName = normalizeTabPreviewFileName(previewFileName)
    const restoredAvatarFileName = normalizeTabPreviewFileName(avatarFileName)
    const restoredAvatarDataUrl = isTabPreviewDataUrl(avatarDataUrl) ? avatarDataUrl : null
    const restoredPreviewCapturedAt = (restoredPreviewDataUrl != null || restoredPreviewFileName != null) && Number.isFinite(previewCapturedAt)
      ? previewCapturedAt
      : 0
    const restoredNavigationHistory = sanitizeNavigationHistory(history, historyIndex)

    /** @type {TabInfo} */
    const tabInfo = {
      id,
      url: location.url,
      route: location.route,
      // Saved sessions and other devices can hold the route as the title
      title: title && title !== location.route.fullPath ? title : formatDefaultTabTitle(location.url),
      avatarDataUrl: restoredAvatarDataUrl,
      avatarFileName: restoredAvatarFileName,
      avatarSourceUrl: restoredAvatarDataUrl == null ? null : this.previews.rememberAvatar(avatarSourceUrl, restoredAvatarDataUrl),
      lastActiveAt: Date.now(),
      isPlaying: false,
      isPinned: Boolean(isPinned),
      isLoading: shouldMount && getFixedInternalRouteTitle(location.route.path) === null,
      loadingSources: new Set(shouldMount ? [TAB_LOADING_SOURCE_MOUNT] : []),
      color: TabManager.normalizeTabColor(color),
      previewDataUrl: restoredPreviewDataUrl,
      previewCapturedAt: restoredPreviewCapturedAt,
      previewFileName: restoredPreviewFileName,
      previewFilter: normalizeTabPreviewFilter(previewFilter),
      previewCaptureTimeoutId: null,
      previewCapturePromise: null,
      skipSilence: skipSilence === true,
      isIncognito: isIncognito === true,
      loadState: startsUnloaded ? 'unloaded' : 'mounting',
      automaticallyUnloaded: startsUnloaded && automaticallyUnloaded === true,
      mountDeferred: shouldMount && !makeActive && _deferMount,
      preloadInBackground: Boolean(preloadInBackground),
      mountRevision: shouldMount ? 1 : 0,
      refreshKey: 0,
      syncedNavigationRevision: 0,
      placementOpenerTabId: this.tabs.has(openerTabId) ? openerTabId : null,
      navigationHistory: restoredNavigationHistory?.history ?? null,
      navigationHistoryIndex: restoredNavigationHistory?.historyIndex ?? 0,
      persistNavigationHistory: Boolean(persistHistory) && restoredNavigationHistory != null,
      groupId: typeof groupId === 'string' && this.tabGroups.has(groupId) ? groupId : null
    }

    const hasPreferredIndex = Number.isInteger(_preferredIndex) && _preferredIndex >= 0
    let preferredIndex = hasPreferredIndex ? _preferredIndex : this.tabs.size
    if (!hasPreferredIndex) {
      const normalizedOpenPosition = normalizeNewTabPosition(openPosition)
      if (normalizedOpenPosition === 'afterCurrent' && this.activeTabId != null) {
        const activeTabIndex = Array.from(this.tabs.keys()).indexOf(this.activeTabId)
        if (activeTabIndex !== -1) {
          preferredIndex = activeTabIndex + 1
        }
      } else if (normalizedOpenPosition === 'afterCurrentInOrder' && tabInfo.placementOpenerTabId != null) {
        preferredIndex = getGroupedTabInsertIndex(
          this.tabs,
          tabInfo.placementOpenerTabId,
          tabInfo.isPinned
        ) ?? preferredIndex
      }
    }

    this._insertTabEntry(id, tabInfo, preferredIndex)
    this._normalizeTabGroups()
    if (tabInfo.mountDeferred) this._startupMountQueue.add(id)

    if (makeActive) {
      // Select immediately; the renderer keeps the outgoing content visible
      // until this tab mounts. Mount completion must not steal a later selection.
      this.activateTab(id)
    } else if (!_deferUpdates) {
      this._broadcastStateUpdate()
      this._scheduleSessionSave()
    }

    return tabInfo
  }

  /**
   * @param {object} [options]
   * @returns {Promise<TabInfo>}
   */
  /** The landing page of the window's active profile */
  async getLandingRoute() {
    return TabManager.getStoredLandingRoute(this.profileSettings ?? await getStoredStartupProfileSettings())
  }

  /**
   * @param {object} [options]
   * @param {boolean} [options.newTabOnly] open nothing instead of the shown tab while tabs are off
   */
  async createTabWithPreference({ newTabOnly = false, ...options } = {}) {
    const openWithoutTabs = () => newTabOnly ? null : this._openInShownTab(options)
    if (!areTabsEnabled() && this.tabs.size > 0) return openWithoutTabs()
    const openPosition = options.openPosition == null
      ? await getStoredNewTabPosition()
      : normalizeNewTabPosition(options.openPosition)
    const tabOptions = options.url || options.route
      ? options
      : { ...options, route: await this.getLandingRoute() }
    // Tabs may have turned off while the preferences loaded
    if (!areTabsEnabled() && this.tabs.size > 0) return openWithoutTabs()

    const canBatchRapidCreation = this.activeTabId != null && tabOptions.makeActive === false
    const deferUpdates = canBatchRapidCreation && this._rapidTabCreationBatch != null
    const tab = this.createTab({ ...tabOptions, openPosition, _deferUpdates: deferUpdates })
    if (canBatchRapidCreation) {
      const flush = this._scheduleRapidTabCreationFlush(deferUpdates)
      if (deferUpdates) await flush
    }
    return tab
  }

  /**
   * Publish the first background tab in a burst immediately, then coalesce
   * additional creations into one renderer snapshot and session write. The
   * maximum delay keeps continuous creation from postponing updates indefinitely.
   * @param {boolean} updatesDeferred
   * @returns {Promise<void>}
   */
  _scheduleRapidTabCreationFlush(updatesDeferred) {
    if (!this._rapidTabCreationBatch) {
      /** @type {(value?: void | PromiseLike<void>) => void} */
      let resolveBatch
      const promise = new Promise(resolve => {
        resolveBatch = resolve
      })
      this._rapidTabCreationBatch = {
        startedAt: Date.now(),
        hasDeferredUpdates: false,
        timeoutId: null,
        promise,
        resolve: resolveBatch
      }
    }

    const batch = this._rapidTabCreationBatch
    batch.hasDeferredUpdates ||= updatesDeferred
    clearTimeout(batch.timeoutId)
    const elapsed = Date.now() - batch.startedAt
    const delay = Math.max(0, Math.min(
      RAPID_TAB_CREATION_BATCH_DELAY_MS,
      RAPID_TAB_CREATION_BATCH_MAX_DELAY_MS - elapsed
    ))
    batch.timeoutId = setTimeout(() => {
      if (this._rapidTabCreationBatch !== batch) return

      this._rapidTabCreationBatch = null
      if (batch.hasDeferredUpdates) {
        this._broadcastStateUpdate()
        this._scheduleSessionSave()
      }
      batch.resolve()
    }, delay)

    return batch.promise
  }

  /**
   * Publishes a mount or loading change, or leaves it to an open burst of
   * background tab creations. The burst's tabs report their mounts while it is
   * still open, and publishing those reports would show the burst partially.
   */
  _broadcastStateUpdateAfterTabCreations() {
    if (this._rapidTabCreationBatch) {
      this._rapidTabCreationBatch.hasDeferredUpdates = true
      return
    }
    this._broadcastStateUpdate()
  }

  /**
   * Without tabs, a window opens pages in the tab it shows, as the mobile apps do.
   * @param {{ url?: string, route?: string, query?: object, isIncognito?: boolean, makeActive?: boolean }} options
   * @returns {TabInfo | null} the shown tab, or null for an incognito page,
   *   which a regular tab would add to the history, and for a background page,
   *   such as a video sent from another device, which waits for tabs instead
   */
  _openInShownTab({ url, route, query, isIncognito = false, makeActive = true }) {
    const tab = this.tabs.get(this.activeTabId ?? this.presentedTabId)
    if (!tab || makeActive === false || (isIncognito === true && !tab.isIncognito)) return null
    if (url || route) {
      const location = this._resolveTabLocation(url, route, query)
      this.bridge.send(IpcChannels.CHANGE_VIEW, { tabId: tab.id, route: location.route.fullPath })
    }
    return tab
  }

  /**
   * Keeps the selected tab and hides the others until tabs are turned on again.
   * The window's session keeps them, so they also come back after a restart.
   * The streams that Twitch live autoplay plays close, as it opens no tabs
   * while they are off.
   */
  hideOtherTabs() {
    const shownTabId = this.activeTabId ?? this.presentedTabId
    if (!this.tabs.has(shownTabId)) return
    // A window that restores a session while it hides tabs hides those too
    const order = this._tabsWithHidden().map(tab => tab.id)
    /** @type {Map<string, TabInfo>} */
    const hidden = new Map(this._hiddenTabs?.tabs)
    const closingTabIds = []
    for (const tab of this.tabs.values()) {
      if (tab.id === shownTabId || tab.isTransferStaged === true) continue
      // Tabs waiting for their replacement to present are already closed for the user
      if (this._deferredCloseTabIds.has(tab.id) || isLiveAutoplayTab(tab)) {
        closingTabIds.push(tab.id)
        continue
      }
      hidden.set(tab.id, tab)
    }
    this._hiddenTabs = { order, tabs: hidden }
    if (this.activeTabId !== shownTabId) this.activateTab(shownTabId)

    for (const tab of hidden.values()) {
      this.previews.clearRefresh(tab)
      this.tabs.delete(tab.id)
      this.previews.forget(tab.id)
      this._deferredUnloadTabIds.delete(tab.id)
      this._deferredStartupTabIds.delete(tab.id)
      this._startupMountQueue.delete(tab.id)
      this._resolveTabMountWaiters(tab.id, Number.MAX_SAFE_INTEGER, false)
      // Shown again unloaded, so they load once selected
      tab.loadState = 'unloaded'
      tab.automaticallyUnloaded = false
      tab.mountDeferred = false
      tab.preloadInBackground = false
      tab.isPlaying = false
      tab.loadingSources = new Set()
      tab.isLoading = false
      tab.refreshKey += 1
      if (this.contextMenuTabId === tab.id) this.contextMenuTabId = null
      // The selected tab replaces one still shown while it mounts
      if (this.presentedTabId === tab.id) this.presentedTabId = null
    }
    this.selectedTabIds = this.selectedTabIds.filter(tabId => this.tabs.has(tabId))
    for (const tabId of closingTabIds) this.closeTab(tabId)
    this._broadcastStateUpdate()
    this._scheduleSessionSave()
  }

  /**
   * The window's tabs with those that turning tabs off hid, in their order
   * @returns {TabInfo[]}
   */
  _tabsWithHidden() {
    const hidden = this._hiddenTabs
    if (!hidden) return Array.from(this.tabs.values())
    const current = new Map(this.tabs)
    const tabs = []
    for (const tabId of hidden.order) {
      const tab = current.get(tabId) ?? hidden.tabs.get(tabId)
      if (!tab) continue
      tabs.push(tab)
      current.delete(tabId)
    }
    // Tabs opened since then, such as a landing page in place of a closed one
    tabs.push(...current.values())
    return tabs
  }

  /** Puts the tabs that turning tabs off hid back where they were. */
  showHiddenTabs() {
    if (!this._hiddenTabs) return
    const tabs = this._tabsWithHidden()
    this._hiddenTabs = null
    this.tabs = new Map(tabs.map(tab => [tab.id, tab]))
    this._normalizeTabGroups()
    this._broadcastStateUpdate()
    this._scheduleSessionSave()
  }

  /** Whether the shown tab is incognito, so a window opened from it starts with an incognito tab */
  isPresentingIncognito() {
    return this.tabs.get(this.presentedTabId ?? this.activeTabId)?.isIncognito === true
  }

  /**
   * @param {object} [options]
   * @param {string | undefined | null} [openerTabId=this.activeTabId]
   * @returns {Promise<TabInfo>}
   */
  async createTabWithPreferenceFromOpener(options = {}, openerTabId = this.activeTabId) {
    return this.createTabWithPreference(this._withOpenerTab(options, openerTabId))
  }

  /**
   * @param {object} options
   * @param {string | undefined | null} openerTabId
   * @returns {object}
   */
  _withOpenerTab(options, openerTabId) {
    const opener = this.tabs.get(openerTabId)
    // Links opened from an incognito tab stay incognito
    const incognito = opener?.isIncognito === true && { isIncognito: true }
    const openerColor = Object.hasOwn(options, 'color') ? null : TabManager.normalizeTabColor(opener?.color)
    // Links opened from a grouped tab join its group, as in browsers
    const openerGroupId = Object.hasOwn(options, 'groupId') ? null : opener?.groupId ?? null
    return {
      ...options,
      openerTabId,
      ...(openerColor != null && { color: openerColor }),
      ...(openerGroupId != null && { groupId: openerGroupId }),
      ...incognito
    }
  }

  /**
   * @param {TabInfo | undefined} tab
   * @returns {boolean}
   */
  _isTabActivatable(tab) {
    return isTabActivatable(
      tab,
      this._deferredCloseTabIds,
      this._deferredUnloadTabIds
    )
  }

  /**
   * @param {string} tabId
   */
  activateTab(tabId) {
    const tab = this.tabs.get(tabId)
    if (!this._isTabActivatable(tab)) return

    const previousActiveId = this.activeTabId
    if (
      previousActiveId === tabId &&
      tab.loadState !== 'unloaded' &&
      !tab.mountDeferred
    ) {
      return
    }

    tab.mountDeferred = false
    this._startupMountQueue.delete(tabId)

    const outgoingTabId = this.presentedTabId ?? previousActiveId
    if (outgoingTabId && outgoingTabId !== tabId) {
      this.bridge.send(IpcChannels.TABS_EXIT_FULLSCREEN, outgoingTabId)
    }

    if (tab.loadState === 'unloaded') {
      this._deferredStartupTabIds.delete(tabId)
      tab.automaticallyUnloaded = false
      tab.loadState = 'mounting'
      tab.mountRevision += 1
      this._setTabLoadingSource(tab, TAB_LOADING_SOURCE_MOUNT, true)
    }

    const shouldResumeDeferredStartupTabs =
      this._deferredStartupTabIds.size > 0 &&
      previousActiveId !== tabId &&
      tab.loadState === 'loaded'
    if (
      this._deferredStartupTabIds.size > 0 &&
      previousActiveId !== tabId &&
      !shouldResumeDeferredStartupTabs
    ) {
      this._startupPriorityTabId = tabId
      this._startupPriorityLoadingObserved = false
    }

    tab.preloadInBackground = false
    this.activationHistory = [tabId, ...this.activationHistory.filter(id => id !== tabId && this.tabs.has(id))]
    tab.lastActiveAt = Date.now()
    this.activeTabId = tabId
    this.selectionRevision += 1
    this._setWindowTitle(tab.title)
    this.bridge.send(IpcChannels.TABS_ACTIVE_CHANGED, tabId, this.selectionRevision)
    if (shouldResumeDeferredStartupTabs) {
      this._resumeDeferredStartupTabs()
    }
    this._broadcastStateUpdate()
    this._scheduleSessionSave()
  }

  /**
   * @param {string} tabId
   * @param {number} mountRevision
   * @param {number} [timeoutMs]
   * @returns {Promise<boolean>}
   */
  waitForTabMount(tabId, mountRevision, timeoutMs = TAB_TRANSFER_MOUNT_TIMEOUT_MS) {
    const tab = this.tabs.get(tabId)
    if (!tab || tab.mountRevision !== mountRevision) {
      return Promise.resolve(false)
    }
    if (tab.loadState === 'loaded') {
      return Promise.resolve(true)
    }

    return new Promise(resolve => {
      const waiter = {
        mountRevision,
        resolve,
        timeoutId: setTimeout(() => {
          const waiters = this._pendingTabMountWaiters.get(tabId)
          waiters?.delete(waiter)
          if (waiters?.size === 0) {
            this._pendingTabMountWaiters.delete(tabId)
          }
          resolve(false)
        }, timeoutMs)
      }

      let waiters = this._pendingTabMountWaiters.get(tabId)
      if (!waiters) {
        waiters = new Set()
        this._pendingTabMountWaiters.set(tabId, waiters)
      }
      waiters.add(waiter)
    })
  }

  _resolveTabMountWaiters(tabId, mountRevision, succeeded) {
    const waiters = this._pendingTabMountWaiters.get(tabId)
    if (!waiters) {
      return
    }

    for (const waiter of waiters) {
      if (waiter.mountRevision <= mountRevision) {
        waiters.delete(waiter)
        clearTimeout(waiter.timeoutId)
        waiter.resolve(succeeded && waiter.mountRevision === mountRevision)
      }
    }
    if (waiters.size === 0) {
      this._pendingTabMountWaiters.delete(tabId)
    }
  }

  /**
   * @param {string} tabId
   * @param {number} mountRevision
   */
  markTabMounted(tabId, mountRevision) {
    const tab = this.tabs.get(tabId)
    if (!tab || mountRevision !== tab.mountRevision) {
      this._resolveTabMountWaiters(tabId, mountRevision, false)
      return
    }

    tab.loadState = 'loaded'
    tab.preloadInBackground = false
    this._setTabLoadingSource(tab, TAB_LOADING_SOURCE_MOUNT, false)
    this._resolveTabMountWaiters(tabId, mountRevision, true)

    this._broadcastStateUpdateAfterTabCreations()
  }

  /**
   * @param {string} tabId
   * @param {number} mountRevision
   */
  markTabMountFailed(tabId, mountRevision) {
    const tab = this.tabs.get(tabId)
    if (!tab || mountRevision !== tab.mountRevision) {
      this._resolveTabMountWaiters(tabId, mountRevision, false)
      return
    }

    tab.loadState = 'unloaded'
    tab.preloadInBackground = false
    this._setTabLoadingSource(tab, TAB_LOADING_SOURCE_MOUNT, false)
    this._resolveTabMountWaiters(tabId, mountRevision, false)
    if (tabId === this._startupPriorityTabId) {
      this._resumeDeferredStartupTabs()
    }

    // The failed tab was activated as the replacement for one or more tabs whose
    // close/unload was deferred until it presented. Since it will never present,
    // markTabPresented would never run and those tabs would stay stranded in the
    // bar/store forever. Finalize them now. The deferred tab is still the
    // presentedTabId, so clear it first to avoid closeTab/unloadTab re-deferring it.
    if (this.activeTabId === tabId) {
      if (
        this.presentedTabId != null &&
        (this._deferredCloseTabIds.has(this.presentedTabId) ||
          this._deferredUnloadTabIds.has(this.presentedTabId))
      ) {
        this.presentedTabId = null
      }
      this._scheduleStartupMount()
      this._finalizeDeferredDisposals(tabId)
    }

    this._broadcastStateUpdateAfterTabCreations()
    this._scheduleSessionSave()
  }

  /**
   * @param {string} tabId
   * @param {number} selectionRevision
   */
  markTabPresented(tabId, selectionRevision) {
    if (
      selectionRevision !== this.selectionRevision ||
      tabId !== this.activeTabId ||
      !this.tabs.has(tabId)
    ) {
      return
    }

    this.presentedTabId = tabId
    if (tabId === this._startupPriorityTabId && !this.tabs.get(tabId).route.path.startsWith('/watch/')) {
      this._resumeDeferredStartupTabs()
    }
    if (!this._initialPresentationResolved) {
      this._initialPresentationResolved = true
      this._resolveInitialPresentation()
    }

    this._scheduleStartupMount()
    this._finalizeDeferredDisposals(tabId)

    const tab = this.tabs.get(tabId)
    this.previews.scheduleRefresh(tab)
    this._broadcastStateUpdate()
  }

  /**
   * Finalize any tab closes/unloads that were deferred until a new tab was
   * presented, skipping the tab that should remain.
   * @param {string} keepTabId
   */
  _finalizeDeferredDisposals(keepTabId) {
    for (const deferredTabId of [...this._deferredCloseTabIds]) {
      if (deferredTabId !== keepTabId) {
        this._deferredCloseTabIds.delete(deferredTabId)
        this.closeTab(deferredTabId)
      }
    }
    for (const deferredTabId of [...this._deferredUnloadTabIds]) {
      if (deferredTabId !== keepTabId) {
        this._deferredUnloadTabIds.delete(deferredTabId)
        this.unloadTab(deferredTabId).catch(error => {
          console.error('Failed to finish deferred tab unload:', error)
        })
      }
    }
  }

  /**
   * @param {string} tabId
   * @param {boolean} [loadedOnly] leave out unloaded tabs, so the replacement
   * does not load a tab that is not loaded or loading already
   * @param {Set<string> | null} [excludedTabIds] tabs that are about to be closed
   * or unloaded as part of the same bulk operation
   * @returns {string | null}
   */
  _getNeighborTabId(tabId, loadedOnly = false, excludedTabIds = null) {
    const orderedTabIds = Array.from(this.tabs.keys())
    const tabIndex = orderedTabIds.indexOf(tabId)
    if (tabIndex === -1) {
      return null
    }

    const previousTabIds = orderedTabIds.slice(0, tabIndex).reverse()
    const nextTabIds = orderedTabIds.slice(tabIndex + 1)
    // A tab already queued for deferred close/unload must never be selected as
    // the replacement, otherwise a rapid second close/unload would leave the
    // window with no selectable tab.
    const isClosing = candidateId =>
      excludedTabIds?.has(candidateId) === true || this._deferredCloseTabIds.has(candidateId)
    const isSelectable = candidateId =>
      !isClosing(candidateId) &&
      this.tabs.get(candidateId)?.isTransferStaged !== true &&
      (!loadedOnly || !['unloaded', 'unloading'].includes(this.tabs.get(candidateId)?.loadState)) &&
      !this._deferredUnloadTabIds.has(candidateId)

    const tabCloseFocus = getTabCloseFocus()
    if (tabCloseFocus === 'lastActiveTab') {
      const openerTabReplacementId = findOpenerTabReplacementId(
        Array.from(this.tabs.values()),
        tabId,
        this.activationHistory,
        { isSelectable: tab => isSelectable(tab.id), isClosing }
      )
      if (openerTabReplacementId != null) return openerTabReplacementId

      const recentTabId = this.activationHistory.find(id => id !== tabId && this.tabs.has(id) && isSelectable(id))
      return recentTabId ?? nextTabIds.find(isSelectable) ?? previousTabIds.find(isSelectable) ?? null
    }

    const [preferredTabIds, fallbackTabIds] = tabCloseFocus === 'nextTab'
      ? [nextTabIds, previousTabIds]
      : [previousTabIds, nextTabIds]
    const preferredTabId = preferredTabIds.find(isSelectable)
    const fallbackTabId = fallbackTabIds.find(isSelectable)

    // Prefer an already-loaded tab on the other side over mounting an unloaded
    // tab on the configured side.
    if (
      preferredTabId != null &&
      fallbackTabId != null &&
      this.tabs.get(preferredTabId)?.loadState !== 'loaded' &&
      this.tabs.get(fallbackTabId)?.loadState === 'loaded'
    ) {
      return fallbackTabId
    }

    return preferredTabId ?? fallbackTabId ?? null
  }

  /**
   * The tab to select instead of an active tab that closes: one that is loaded
   * or loading when there is one, so closing never loads another tab needlessly.
   * @param {string} tabId
   * @param {Set<string> | null} [excludedTabIds] tabs that close with it
   * @returns {string | null}
   */
  _getReplacementTabId(tabId, excludedTabIds = null) {
    return this._getNeighborTabId(tabId, true, excludedTabIds) ??
      this._getNeighborTabId(tabId, false, excludedTabIds)
  }

  _prepareNeighborActivation(tabId) {
    const tab = this.tabs.get(tabId)
    if (!tab || tab.isTransferStaged === true) {
      return false
    }

    return true
  }

  /**
   * Return the tab's position in the live and recently-closed tabs combined.
   * Closed positions keep later closes from collapsing into the same index.
   * @param {string} tabId
   * @returns {number}
   */
  _getClosedTabIndex(tabId) {
    let tabIndex = Array.from(this.tabs.keys()).indexOf(tabId)
    if (tabIndex < 0) return tabIndex

    const closedTabIndexes = this.closedTabs
      .map(tab => tab.tabIndex)
      .sort((a, b) => a - b)
    for (const closedTabIndex of closedTabIndexes) {
      if (closedTabIndex <= tabIndex) tabIndex += 1
    }
    return tabIndex
  }

  /**
   * Convert a retained logical position back into the current live tab order.
   * @param {{ tabIndex: number }} closedTab
   * @returns {number}
   */
  _getClosedTabRestoreIndex(closedTab) {
    const earlierClosedTabCount = this.closedTabs.reduce((count, tab) => {
      return count + Number(tab.tabIndex < closedTab.tabIndex)
    }, 0)
    return closedTab.tabIndex - earlierClosedTabCount
  }

  /**
   * @param {string} tabId
   * @returns {boolean}
   */
  closeTab(tabId) {
    const tab = this.tabs.get(tabId)
    if (!tab) {
      return this.tabs.size > 0
    }
    if (tab.isTransferStaged === true) {
      return true
    }

    // Keep the currently composited subtree alive until its replacement has
    // mounted and been presented. Removing it immediately would expose the
    // BrowserWindow background during lazy activation.
    if (this.presentedTabId === tabId && this.tabs.size > 1) {
      if (this._deferredCloseTabIds.has(tabId)) {
        return true
      }

      const nextTabId = this.activeTabId !== tabId && this.tabs.has(this.activeTabId)
        ? this.activeTabId
        : this._getReplacementTabId(tabId)
      if (nextTabId) {
        this._deferredCloseTabIds.add(tabId)
        this._deferredCloseOrder.set(tabId, ++this._closeCount)
        this.bridge.send(IpcChannels.TABS_EXIT_FULLSCREEN, tabId)
        if (this.activeTabId === tabId) {
          this.activeTabId = null
          if (this._prepareNeighborActivation(nextTabId)) {
            this.activateTab(nextTabId)
          }
        }
        this._scheduleSessionSave()
        return true
      }
      return true
    }

    if (this.tabs.size === 1) {
      this.lastClosedWindowSession = structuredClone(this.getSessionData())
    }

    if (this.activeTabId === tabId) {
      if (this.browserWindow.isFullScreen()) {
        this.browserWindow.setFullScreen(false)
      }
      this.bridge.send(IpcChannels.TABS_EXIT_FULLSCREEN, tabId)
    }

    this.previews.clearRefresh(tab)
    // Closed incognito tabs cannot be reopened, nor streams the app played on its own
    // A deferred close keeps the order of its request
    const closeOrder = this._deferredCloseOrder.get(tabId) ?? ++this._closeCount
    this._deferredCloseOrder.delete(tabId)
    if (!tab.isIncognito && !isLiveAutoplayTab(tab)) {
      this.closedTabs.push({
        id: randomUUID(),
        closeOrder,
        url: tab.url,
        title: tab.title,
        isPinned: tab.isPinned,
        color: tab.color,
        groupId: tab.groupId,
        history: tab.navigationHistory,
        historyIndex: tab.navigationHistoryIndex,
        tabIndex: this._getClosedTabIndex(tabId)
      })
    }
    if (this.closedTabs.length > 10) {
      const removedClosedTab = this.closedTabs.shift()
      for (const closedTab of this.closedTabs) {
        if (closedTab.tabIndex > removedClosedTab.tabIndex) closedTab.tabIndex -= 1
      }
    }

    const nextTabId = this.activeTabId === tabId
      ? this._getReplacementTabId(tabId)
      : null

    this.tabs.delete(tabId)
    this.previews.forget(tabId)
    this.selectedTabIds = this.selectedTabIds.filter(selectedTabId => selectedTabId !== tabId)
    this._deferredCloseTabIds.delete(tabId)
    this._deferredUnloadTabIds.delete(tabId)
    this._unloadCancelledRevisions.delete(tabId)
    this._deferredStartupTabIds.delete(tabId)
    this._resolveTabMountWaiters(tabId, Number.MAX_SAFE_INTEGER, false)
    if (this.contextMenuTabId === tabId) {
      this.contextMenuTabId = null
    }
    if (this.presentedTabId === tabId) {
      this.presentedTabId = null
    }

    tabPreviewStorage.remove(tab.previewFileName).catch(error => {
      console.error('Failed to delete closed tab preview:', error)
    })
    this.previews.releaseAvatarFile(tab.avatarFileName).catch(error => {
      console.error('Failed to delete closed tab avatar:', error)
    })

    if (nextTabId) {
      this.activeTabId = null
      if (this._prepareNeighborActivation(nextTabId)) {
        this.activateTab(nextTabId)
      }
    } else if (this.activeTabId === tabId) {
      this.activeTabId = null
      this.selectionRevision += 1
      this._broadcastStateUpdate()
      this._scheduleSessionSave()
    } else {
      this._broadcastStateUpdate()
      this._scheduleSessionSave()
    }

    return this.tabs.size > 0
  }

  /**
   * @param {number} count how many of the window's tabs are closing
   * @returns {Promise<boolean>} whether closing them also closes the window
   */
  async closingTabsClosesWindow(count) {
    return count >= this.tabs.size && await getStoredCloseWindowWithLastTab()
  }

  /**
   * Close several tabs at once. Activating the surviving replacement up front
   * keeps the tabs that are on their way out from being mounted just to be torn
   * down again, and the batching collapses the per-tab renderer updates and
   * session writes into one.
   * @param {string[]} tabIds
   * @returns {Promise<boolean>} whether the window still has tabs
   */
  async closeTabs(tabIds) {
    const closingTabIds = tabIds.filter(tabId => this.tabs.has(tabId))
    if (closingTabIds.length === 0) {
      return this.tabs.size > 0
    }
    // Tabs that an earlier close left waiting for their replacement to present
    // are already gone for the user.
    const closesEveryTab = () => Array.from(this.tabs.keys()).every(tabId => (
      closingTabIds.includes(tabId) || this._deferredCloseTabIds.has(tabId)
    ))
    if (closesEveryTab() && !await getStoredCloseWindowWithLastTab()) {
      const route = await this.getLandingRoute()
      // Keep the window open with a new tab in place of the closed ones, unless
      // a concurrent close already added one while this one waited.
      if (closesEveryTab()) this.createTab({ route, makeActive: true })
    }
    if (closingTabIds.length === 1) {
      return this.closeTab(closingTabIds[0])
    }

    const windowSession = closingTabIds.length === this.tabs.size
      ? structuredClone(this.getSessionData())
      : null
    return await this.runBatched(() => {
      const closingTabIdSet = new Set(closingTabIds)
      if (this.activeTabId != null && closingTabIdSet.has(this.activeTabId)) {
        const nextTabId = this._getReplacementTabId(this.activeTabId, closingTabIdSet)
        if (nextTabId != null && this._prepareNeighborActivation(nextTabId)) {
          this.activateTab(nextTabId)
        }
      }

      // Close the presented tab last so its replacement can be shown before the
      // composited subtree is removed.
      closingTabIds.sort((a, b) => Number(a === this.presentedTabId) - Number(b === this.presentedTabId))
      let hasRemainingTabs = this.tabs.size > 0
      for (const tabId of closingTabIds) {
        hasRemainingTabs = this.closeTab(tabId)
      }
      if (!hasRemainingTabs && windowSession) this.lastClosedWindowSession = windowSession
      return hasRemainingTabs
    })
  }

  /**
   * Frees renderer memory before it runs out by unloading a percentage of the oldest
   * loaded background tabs. The selected tab, playing tabs and the tabs the
   * renderer still needs stay loaded.
   * @param {number} [percentage]
   * @param {string[]} [keptTabIds] tabs whose unloading would interrupt the user
   * @returns {Promise<number>} The number of unloaded tabs
   */
  async unloadLeastRecentlyUsedTabs(percentage = 50, keptTabIds = []) {
    if (!Number.isFinite(percentage) || percentage < 10 || percentage > 100) percentage = 50
    const kept = new Set(Array.isArray(keptTabIds) ? keptTabIds : [])
    const candidates = [...this.tabs.values()]
      .filter(tab => tab.loadState === 'loaded' && !tab.isPlaying && !kept.has(tab.id) &&
        tab.id !== this.activeTabId && tab.id !== this.presentedTabId)
      .sort((a, b) => a.lastActiveAt - b.lastActiveAt)
    const tabIds = candidates.slice(0, Math.ceil(candidates.length * percentage / 100)).map(tab => tab.id)
    await this.unloadTabs(tabIds, true)
    return tabIds.filter(tabId => this.tabs.get(tabId)?.loadState === 'unloaded').length
  }

  /**
   * A crashed renderer lost every page, so only the selected tab should mount
   * again when the window reloads. Otherwise an out-of-memory crash would
   * restore all the pages that filled the memory.
   * @returns {Promise<void>}
   */
  async unloadBackgroundTabs() {
    // A crash during a tab switch leaves the previous tab presented. Its page
    // is gone too, so unload it right away instead of deferring it.
    if (this.presentedTabId !== this.activeTabId) {
      this.presentedTabId = null
    }
    await this.unloadTabs([...this.tabs.values()]
      .filter(tab => tab.loadState !== 'unloaded' && tab.id !== this.activeTabId)
      .map(tab => tab.id))
  }

  /**
   * Unload several tabs at once, see {@link closeTabs}.
   * @param {string[]} tabIds
   * @param {boolean} [automaticallyUnloaded]
   * @returns {Promise<void>}
   */
  async unloadTabs(tabIds, automaticallyUnloaded = false) {
    const unloadingTabIds = tabIds.filter(tabId => this.tabs.has(tabId))
    if (unloadingTabIds.length === 0) {
      return
    }

    const presentedTabId = this.presentedTabId
    const batchedTabIds = unloadingTabIds.filter(tabId => tabId !== presentedTabId)

    await this.runBatched(async () => {
      const unloadingTabIdSet = new Set(unloadingTabIds)
      if (this.activeTabId != null && unloadingTabIdSet.has(this.activeTabId)) {
        const nextTabId = this._getReplacementTabId(this.activeTabId, unloadingTabIdSet)
        if (nextTabId != null && this._prepareNeighborActivation(nextTabId)) {
          this.activateTab(nextTabId)
        }
      }

      for (const tabId of batchedTabIds) {
        await this.unloadTab(tabId, automaticallyUnloaded).catch(error => {
          console.error('Failed to unload tab:', error)
        })
      }
    })

    // The presented tab captures a fresh preview before it goes. Run it outside
    // the manager-wide batch so the capture cannot hold back unrelated updates.
    if (presentedTabId != null && unloadingTabIds.includes(presentedTabId)) {
      await this.unloadTab(presentedTabId, automaticallyUnloaded).catch(error => {
        console.error('Failed to unload tab:', error)
      })
    }
  }

  /**
   * @param {string} tabId
   * @returns {TabInfo|null}
   */
  duplicateTab(tabId) {
    const tab = this.tabs.get(tabId)
    if (!tab || !areTabsEnabled()) return null

    return this.createTab({
      url: tab.url,
      title: tab.title,
      avatarDataUrl: tab.avatarDataUrl,
      avatarFileName: tab.avatarFileName,
      avatarSourceUrl: tab.avatarSourceUrl,
      isPinned: tab.isPinned,
      color: tab.color,
      groupId: tab.groupId,
      isIncognito: tab.isIncognito,
      makeActive: true
    })
  }

  /**
   * @param {string | null} [closedTabId]
   * @returns {Promise<TabInfo|null>}
   */
  async restoreClosedTab(closedTabId = null) {
    if (!areTabsEnabled()) return null
    const closingTabId = closedTabId == null ? this._getReopenableClosingTabId() : null
    if (closingTabId != null) {
      this._deferredCloseTabIds.delete(closingTabId)
      this._deferredCloseOrder.delete(closingTabId)
      // Reopening also keeps a tab whose unload was deferred with its close, or is still starting
      this._deferredUnloadTabIds.delete(closingTabId)
      this._unloadCancelledRevisions.set(closingTabId, this._unloadRevision++)
      this.activateTab(closingTabId)
      return this.tabs.get(closingTabId) ?? null
    }

    const persistHistory = await getStoredRememberTabNavigationHistory()
    // Tabs may have turned off meanwhile, and the closed tab stays reopenable
    if (!areTabsEnabled()) return null
    const index = closedTabId == null
      ? this.closedTabs.length - 1
      : this.closedTabs.findIndex(tab => tab.id === closedTabId)
    if (index < 0) return null

    const [closedTab] = this.closedTabs.splice(index, 1)
    if (!closedTab) return null
    const restoreIndex = this._getClosedTabRestoreIndex(closedTab)

    return this.createTab({
      url: closedTab.url,
      title: closedTab.title,
      isPinned: closedTab.isPinned,
      color: closedTab.color,
      groupId: closedTab.groupId,
      history: closedTab.history,
      historyIndex: closedTab.historyIndex,
      persistHistory,
      _preferredIndex: restoreIndex,
      makeActive: true
    })
  }

  /**
   * A closed tab stays presented until its replacement presents, and only joins
   * the closed tabs then. Returns it when it is the latest close and could be
   * reopened, so reopening keeps it instead of an earlier closed tab.
   * @returns {string | null}
   */
  _getReopenableClosingTabId() {
    const latestClosedOrder = this.closedTabs.at(-1)?.closeOrder ?? 0
    let closingTabId = null
    let closingOrder = latestClosedOrder
    for (const tabId of this._deferredCloseTabIds) {
      const tab = this.tabs.get(tabId)
      const order = this._deferredCloseOrder.get(tabId) ?? 0
      if (tab && !tab.isIncognito && !isLiveAutoplayTab(tab) && order > closingOrder) {
        closingTabId = tabId
        closingOrder = order
      }
    }
    return closingTabId
  }

  /** @returns {boolean} */
  canRestoreClosedTab() {
    return this.closedTabs.length > 0 || this._getReopenableClosingTabId() != null
  }

  clearClosedTabs() {
    if (this.closedTabs.length === 0) return false
    this.closedTabs = []
    this._broadcastStateUpdate()
    return true
  }

  /**
   * @param {string} tabId
   * @param {boolean} isPinned
   * @returns {boolean}
   */
  setTabPinned(tabId, isPinned) {
    const tab = this.tabs.get(tabId)
    if (!tab) return false

    const nextPinned = Boolean(isPinned)
    if (tab.isPinned === nextPinned) {
      return false
    }

    tab.isPinned = nextPinned
    // Like in browsers, pinned tabs leave their group
    if (nextPinned) tab.groupId = null
    const entries = Array.from(this.tabs.entries()).filter(([id]) => id !== tabId)
    const pinnedCount = entries.filter(([, candidate]) => candidate.isPinned).length
    entries.splice(pinnedCount, 0, [tabId, tab])
    this.tabs = new Map(entries)
    this._broadcastStateUpdate()
    this._scheduleSessionSave()
    return true
  }

  /**
   * @param {string} tabId
   * @param {string | null} color
   * @returns {boolean}
   */
  setTabColor(tabId, color) {
    const tab = this.tabs.get(tabId)
    if (!tab) return false

    const nextColor = TabManager.normalizeTabColor(color)
    if (tab.color === nextColor) {
      return false
    }

    tab.color = nextColor
    this._broadcastStateUpdate()
    this._scheduleSessionSave()
    return true
  }

  /**
   * @param {{name?: unknown, icon?: unknown, color?: unknown}} group
   * @returns {{id: string, name: string, color: string | null, icon: string, isCollapsed: boolean} | null}
   */
  createTabGroup(group = {}) {
    const name = TabManager.normalizeTabGroupName(group.name)
    if (name.length === 0) return null

    const tabGroup = {
      id: randomUUID(),
      name,
      color: TabManager.normalizeTabColor(group.color),
      icon: normalizeTabGroupIcon(group.icon),
      isCollapsed: false
    }
    this.tabGroups.set(tabGroup.id, tabGroup)
    this._broadcastStateUpdate()
    this._scheduleSessionSave()
    return { ...tabGroup }
  }

  /**
   * @param {string} groupId
   * @param {{name?: unknown, icon?: unknown, color?: unknown, isCollapsed?: unknown}} changes
   * @returns {boolean}
   */
  updateTabGroup(groupId, changes = {}) {
    const group = this.tabGroups.get(groupId)
    if (!group) return false

    const nextName = Object.hasOwn(changes, 'name')
      ? TabManager.normalizeTabGroupName(changes.name)
      : group.name
    if (nextName.length === 0) return false

    const nextColor = Object.hasOwn(changes, 'color')
      ? TabManager.normalizeTabColor(changes.color)
      : group.color
    const nextIcon = Object.hasOwn(changes, 'icon')
      ? normalizeTabGroupIcon(changes.icon)
      : normalizeTabGroupIcon(group.icon)
    const nextCollapsed = Object.hasOwn(changes, 'isCollapsed')
      ? changes.isCollapsed === true
      : group.isCollapsed
    if (
      nextName === group.name &&
      nextColor === group.color &&
      nextIcon === group.icon &&
      nextCollapsed === group.isCollapsed
    ) {
      return false
    }

    group.name = nextName
    group.icon = nextIcon
    group.color = nextColor
    group.isCollapsed = nextCollapsed
    this._broadcastStateUpdate()
    this._scheduleSessionSave()
    return true
  }

  /**
   * @param {string[]} tabIds
   * @param {string | null} groupId
   * @returns {number}
   */
  setTabsGroup(tabIds, groupId) {
    const nextGroupId = typeof groupId === 'string' && this.tabGroups.has(groupId)
      ? groupId
      : null
    if (groupId != null && nextGroupId == null) return 0

    const changedTabIds = this._assignTabsToGroup(tabIds, nextGroupId)
    if (changedTabIds.length > 0) {
      if (nextGroupId != null) this._moveTabsToGroupEnd(changedTabIds, nextGroupId)
      this._normalizeTabGroups()
      this._broadcastStateUpdate()
      this._scheduleSessionSave()
    }
    return changedTabIds.length
  }

  /**
   * @param {string[]} tabIds
   * @param {string | null} groupId
   * @returns {string[]} the tabs whose group changed
   */
  _assignTabsToGroup(tabIds, groupId) {
    const changedTabIds = []
    for (const tabId of new Set(tabIds)) {
      const tab = this.tabs.get(tabId)
      if (!tab || tab.groupId === groupId) continue
      tab.groupId = groupId
      // Like in browsers, grouped tabs are never pinned
      if (groupId != null) tab.isPinned = false
      changedTabIds.push(tabId)
    }
    return changedTabIds
  }

  /**
   * Move tabs that joined a group after its other tabs. A new group stays
   * where the first of them was, after any pinned tabs.
   * @param {string[]} tabIds
   * @param {string} groupId
   */
  _moveTabsToGroupEnd(tabIds, groupId) {
    const joinedTabIds = new Set(tabIds)
    const entries = Array.from(this.tabs.entries())
    const joiningEntries = entries.filter(([tabId]) => joinedTabIds.has(tabId))
    const remainingEntries = entries.filter(([tabId]) => !joinedTabIds.has(tabId))
    const lastGroupTabIndex = remainingEntries.findLastIndex(([, tab]) => tab.groupId === groupId)
    const insertIndex = lastGroupTabIndex === -1
      ? Math.max(
          entries.findIndex(([tabId]) => joinedTabIds.has(tabId)),
          remainingEntries.filter(([, tab]) => tab.isPinned).length
        )
      : lastGroupTabIndex + 1
    remainingEntries.splice(insertIndex, 0, ...joiningEntries)
    this.tabs = new Map(remainingEntries)
  }

  /**
   * Keep each group's tabs next to each other, and pinned tabs out of groups.
   * @returns {boolean} whether any tab changed
   */
  _normalizeTabGroups() {
    if (this.tabGroups.size === 0) return false

    let changed = false
    for (const tab of this.tabs.values()) {
      if (tab.isPinned && tab.groupId != null) {
        tab.groupId = null
        changed = true
      }
    }
    const order = getContiguousGroupOrder(this.tabs)
    if (order == null) return changed

    this.tabs = new Map(order.map(tabId => [tabId, this.tabs.get(tabId)]))
    return true
  }

  /**
   * @param {string} groupId
   * @returns {boolean}
   */
  deleteTabGroup(groupId) {
    if (!this.tabGroups.delete(groupId)) return false

    for (const tab of this.tabs.values()) {
      if (tab.groupId === groupId) tab.groupId = null
    }
    for (const tab of this.closedTabs) {
      if (tab.groupId === groupId) tab.groupId = null
    }
    this._broadcastStateUpdate()
    this._scheduleSessionSave()
    return true
  }

  /**
   * Replace group metadata from a persisted or synced session before its tabs
   * are created. Invalid and duplicate entries are ignored.
   * @param {unknown} groups
   */
  _restoreTabGroups(groups) {
    const restored = new Map()
    if (Array.isArray(groups)) {
      for (const candidate of groups) {
        const id = typeof candidate?.id === 'string' ? candidate.id : ''
        const name = TabManager.normalizeTabGroupName(candidate?.name)
        if (id.length === 0 || name.length === 0 || restored.has(id)) continue

        restored.set(id, {
          id,
          name,
          color: TabManager.normalizeTabColor(candidate.color),
          icon: normalizeTabGroupIcon(candidate.icon),
          isCollapsed: candidate.isCollapsed === true
        })
      }
    }
    this.tabGroups = restored
  }

  /**
   * @param {TabInfo} tab
   * @returns {Set<string>}
   */
  _getTabLoadingSources(tab) {
    if (!(tab.loadingSources instanceof Set)) {
      tab.loadingSources = new Set()
    }
    return tab.loadingSources
  }

  /**
   * @param {TabInfo} tab
   * @returns {boolean}
   */
  _getTabLoadingState(tab) {
    if (this._deferredStartupTabIds.has(tab.id) || tab.mountDeferred) return true
    const loadingSources = this._getTabLoadingSources(tab)
    if (getFixedInternalRouteTitle(tab.route.path) !== null) {
      return loadingSources.has(TAB_LOADING_SOURCE_RENDERER)
    }
    return loadingSources.size > 0 || tab.loadState === 'mounting'
  }

  /**
   * @param {TabInfo} tab
   */
  _syncTabLoadingState(tab) {
    const nextLoading = this._getTabLoadingState(tab)
    if (tab.isLoading === nextLoading) {
      return
    }

    tab.isLoading = nextLoading
    this._broadcastStateUpdateAfterTabCreations()
    if (!nextLoading) {
      this.previews.scheduleRefresh(tab)
    }
  }

  /**
   * @param {TabInfo} tab
   * @param {string} source
   * @param {boolean} isLoading
   */
  _setTabLoadingSource(tab, source, isLoading) {
    const loadingSources = this._getTabLoadingSources(tab)
    if (isLoading) {
      loadingSources.add(source)
    } else {
      loadingSources.delete(source)
    }
    this._syncTabLoadingState(tab)
  }

  /**
   * @param {string} tabId
   * @returns {Promise<string | null>}
   */
  captureTabPreview(tabId) {
    return this.previews.capture(tabId)
  }

  /**
   * @param {string[]} tabIds
   * @returns {Promise<Record<string, string | null>>}
   */
  getCachedTabPreviews(tabIds) {
    return this.previews.getCached(tabIds)
  }

  /**
   * @param {boolean} paused
   */
  setPreviewCapturePaused(paused) {
    this.previews.setCapturePaused(paused)
  }

  /**
   * @param {boolean} enabled
   * @returns {Promise<void>}
   */
  setTabPreviewsEnabled(enabled) {
    return this.previews.setPreviewsEnabled(enabled)
  }

  /**
   * @param {string | null} [tabId]
   */
  requestReload(tabId = this.presentedTabId ?? this.activeTabId) {
    if (!tabId || !this.tabs.has(tabId)) {
      return
    }
    this.bridge.send(IpcChannels.TABS_REQUEST_RELOAD, tabId)
  }

  /**
   * Renderer acknowledgement that preparation for a logical reload completed.
   * @param {string | null} [tabId]
   */
  reloadTab(tabId = this.activeTabId) {
    if (!tabId) return

    const tab = this.tabs.get(tabId)
    if (!tab) return

    this._deferredStartupTabIds.delete(tabId)
    tab.mountDeferred = false
    this._startupMountQueue.delete(tabId)
    tab.automaticallyUnloaded = false
    tab.loadState = 'mounting'
    tab.preloadInBackground = tab.id !== this.activeTabId
    tab.mountRevision += 1
    tab.refreshKey += 1
    this._setTabLoadingSource(tab, TAB_LOADING_SOURCE_MOUNT, true)
    this._broadcastStateUpdate()
  }

  /**
   * @param {string} tabId
   * @param {boolean} [deferMount]
   * @returns {boolean}
   */
  loadTab(tabId, deferMount = false) {
    const tab = this.tabs.get(tabId)
    if (!tab || tab.loadState !== 'unloaded') {
      return false
    }

    this._deferredStartupTabIds.delete(tabId)
    tab.automaticallyUnloaded = false
    tab.loadState = 'mounting'
    tab.mountDeferred = deferMount
    if (deferMount) this._startupMountQueue.add(tabId)
    tab.preloadInBackground = true
    tab.mountRevision += 1
    this._setTabLoadingSource(tab, TAB_LOADING_SOURCE_MOUNT, true)
    this._broadcastStateUpdate()
    this._scheduleSessionSave()
    return true
  }

  /**
   * @param {string} tabId
   * @param {boolean} [automaticallyUnloaded]
   * @returns {Promise<boolean>}
   */
  async unloadTab(tabId, automaticallyUnloaded = false) {
    const tab = this.tabs.get(tabId)
    if (tab?.loadState === 'unloaded' && this._deferredStartupTabIds.delete(tabId)) {
      this._syncTabLoadingState(tab)
      this._broadcastStateUpdate()
      this._scheduleSessionSave()
      return true
    }
    if (!tab || tab.loadState === 'unloaded' || tab.loadState === 'unloading') {
      return false
    }

    if (tab.id === this.presentedTabId && this.tabs.size > 1) {
      if (this._deferredUnloadTabIds.has(tabId)) {
        return true
      }

      const unloadRevision = this._unloadRevision
      await this.previews.refresh(tab).catch(error => {
        console.error('Failed to refresh preview before unloading tab:', error)
      })
      // Reopening the tab while its preview was captured cancels the unload
      if ((this._unloadCancelledRevisions.get(tabId) ?? -1) >= unloadRevision) {
        return false
      }

      // A bulk unload may have already activated and presented the replacement
      // while the preview refresh was in flight. Only defer when this tab is
      // still presented, otherwise no later presentation event would finalize it.
      if (tab.id === this.presentedTabId) {
        const nextTabId = this.activeTabId !== tabId && this.tabs.has(this.activeTabId)
          ? this.activeTabId
          : this._getNeighborTabId(tabId, true)
        if (nextTabId) {
          this._deferredUnloadTabIds.add(tabId)
          this.bridge.send(IpcChannels.TABS_EXIT_FULLSCREEN, tabId)
          if (this.activeTabId === tabId) {
            this.activeTabId = null
            if (this._prepareNeighborActivation(nextTabId)) {
              this.activateTab(nextTabId)
            }
          }
          this._scheduleSessionSave()
          return true
        }
        return true
      }
    }

    if (tab.id === this.presentedTabId) {
      await this.previews.refresh(tab).catch(error => {
        console.error('Failed to refresh preview before unloading tab:', error)
      })
    }

    if (tab.id === this.activeTabId) {
      if (this.tabs.size <= 1) {
        return false
      }

      const nextTabId = this._getNeighborTabId(tabId, true)
      if (!nextTabId) {
        return false
      }

      this.activeTabId = null
      if (this._prepareNeighborActivation(nextTabId)) {
        this.activateTab(nextTabId)
      }
    }

    tab.loadState = 'unloaded'
    tab.automaticallyUnloaded = automaticallyUnloaded
    tab.mountDeferred = false
    this._startupMountQueue.delete(tabId)
    this._resolveTabMountWaiters(tabId, tab.mountRevision, false)
    tab.preloadInBackground = false
    tab.isPlaying = false
    tab.loadingSources = new Set()
    tab.isLoading = false
    tab.refreshKey += 1
    this._deferredUnloadTabIds.delete(tabId)
    if (this.presentedTabId === tabId) {
      this.presentedTabId = null
    }
    this._broadcastStateUpdate()
    this._scheduleSessionSave()
    return true
  }

  /**
   * @param {string} tabId
   * @param {number} toIndex
   */
  moveTab(tabId, toIndex) {
    const currentTabIds = Array.from(this.tabs.keys())
    const entries = Array.from(this.tabs.entries())
    const fromIndex = entries.findIndex(([id]) => id === tabId)
    if (fromIndex === -1) return

    const [entry] = entries.splice(fromIndex, 1)
    const [, tab] = entry
    const pinnedCount = entries.filter(([, candidate]) => candidate.isPinned).length
    let targetIndex = Math.max(0, Math.min(toIndex, entries.length))

    if (tab.isPinned) {
      targetIndex = Math.min(targetIndex, pinnedCount)
    } else {
      targetIndex = Math.max(targetIndex, pinnedCount)
    }

    entries.splice(targetIndex, 0, entry)
    // Tabs moved to the beginning or end leave their group
    tab.groupId = null
    this.tabs = new Map(entries)
    this._normalizeTabGroups()
    if (Array.from(this.tabs.keys()).some((id, index) => id !== currentTabIds[index])) {
      resetTabPlacementOpeners(this.tabs)
    }
    this._broadcastStateUpdate()
    this._scheduleSessionSave()
  }

  /**
   * Apply a complete tab order in one state update.
   * @param {string[]} tabIds
   * @param {string | null} requestId
   * @param {Map<string, string | null> | null} [groupChanges] the groups that
   * unpinned tabs dropped into or out of a group now belong to, by tab
   */
  reorderTabs(tabIds, requestId, groupChanges = null) {
    this.lastReorderRequestId = requestId
    const reorderedTabs = buildReorderedTabMap(this.tabs, tabIds)
    if (reorderedTabs == null) {
      this._broadcastStateUpdate()
      return
    }

    let regrouped = false
    for (const [tabId, groupId] of groupChanges ?? []) {
      const tab = this.tabs.get(tabId)
      if (!tab || tab.isPinned || tab.groupId === groupId || (groupId != null && !this.tabGroups.has(groupId))) continue
      tab.groupId = groupId
      regrouped = true
    }
    const reordered = reorderedTabs !== this.tabs
    this.tabs = reorderedTabs
    if (!this._normalizeTabGroups() && !reordered && !regrouped) {
      this._broadcastStateUpdate()
      return
    }

    resetTabPlacementOpeners(this.tabs)
    this._broadcastStateUpdate()
    this._scheduleSessionSave()
  }

  /**
   * Create the main-owned portion of a logical tab for staged recreation in
   * another renderer process. Runtime history/player state cannot be moved as a
   * DOM tree, but all persisted metadata and the cached preview stay intact.
   * @param {string} tabId
   * @returns {object|null}
   */
  createTransferSnapshot(tabId) {
    const tab = this.tabs.get(tabId)
    if (!tab) {
      return null
    }

    return {
      id: tab.id,
      url: tab.url,
      route: cloneRoute(tab.route),
      title: tab.title,
      avatarDataUrl: tab.avatarDataUrl,
      avatarFileName: tab.avatarFileName,
      avatarSourceUrl: tab.avatarSourceUrl,
      isPinned: tab.isPinned,
      color: tab.color,
      groupId: tab.groupId,
      group: tab.groupId == null ? null : { ...this.tabGroups.get(tab.groupId) },
      previewDataUrl: tab.previewDataUrl,
      previewCapturedAt: tab.previewCapturedAt,
      previewFileName: tab.previewFileName,
      previewFilter: tab.previewFilter,
      skipSilence: tab.skipSilence === true,
      isIncognito: tab.isIncognito === true,
      syncedNavigationRevision: tab.syncedNavigationRevision
    }
  }

  /**
   * @param {string} tabId
   * @returns {TabInfo|null}
   */
  detachTabForTransfer(tabId) {
    const tab = this.tabs.get(tabId)
    if (!tab) return null

    this.previews.clearRefresh(tab)
    const nextTabId = this.activeTabId === tabId
      ? this._getReplacementTabId(tabId)
      : null

    this.tabs.delete(tabId)
    this.previews.forget(tabId)
    this._deferredCloseTabIds.delete(tabId)
    this._deferredCloseOrder.delete(tabId)
    this._deferredUnloadTabIds.delete(tabId)
    this._deferredStartupTabIds.delete(tabId)
    this._resolveTabMountWaiters(tabId, Number.MAX_SAFE_INTEGER, false)
    if (this.contextMenuTabId === tabId) {
      this.contextMenuTabId = null
    }
    if (this.presentedTabId === tabId) {
      this.presentedTabId = null
    }

    if (nextTabId) {
      this.activeTabId = null
      if (this._prepareNeighborActivation(nextTabId)) {
        this.activateTab(nextTabId)
      }
    } else if (this.activeTabId === tabId) {
      this.activeTabId = null
      this.selectionRevision += 1
      this._broadcastStateUpdate()
      this._scheduleSessionSave()
    } else {
      this._broadcastStateUpdate()
      this._scheduleSessionSave()
    }

    return tab
  }

  /**
   * Stage a transferred tab in this window and mount it in the background. The
   * source remains authoritative until the destination acknowledges the mount.
   * @param {object} snapshot
   * @returns {TabInfo}
   */
  adoptTransferredTab(snapshot) {
    if (this.tabs.has(snapshot.id)) {
      throw new Error(`Cannot adopt duplicate tab ID ${snapshot.id}`)
    }

    const groupName = TabManager.normalizeTabGroupName(snapshot.group?.name)
    if (
      typeof snapshot.groupId === 'string' &&
      !this.tabGroups.has(snapshot.groupId) &&
      groupName.length > 0
    ) {
      this.tabGroups.set(snapshot.groupId, {
        id: snapshot.groupId,
        name: groupName,
        color: TabManager.normalizeTabColor(snapshot.group.color),
        icon: normalizeTabGroupIcon(snapshot.group.icon),
        isCollapsed: snapshot.group.isCollapsed === true
      })
    }

    /** @type {TabInfo} */
    const tabInfo = {
      id: snapshot.id,
      url: snapshot.url,
      route: cloneRoute(snapshot.route),
      title: snapshot.title,
      avatarDataUrl: isTabPreviewDataUrl(snapshot.avatarDataUrl) ? snapshot.avatarDataUrl : null,
      avatarFileName: normalizeTabPreviewFileName(snapshot.avatarFileName),
      avatarSourceUrl: isTabPreviewDataUrl(snapshot.avatarDataUrl) ? this.previews.rememberAvatar(snapshot.avatarSourceUrl, snapshot.avatarDataUrl) : null,
      lastActiveAt: Date.now(),
      isPlaying: false,
      isPinned: snapshot.isPinned === true,
      isLoading: getFixedInternalRouteTitle(snapshot.route.path) === null,
      loadingSources: new Set([TAB_LOADING_SOURCE_MOUNT]),
      color: TabManager.normalizeTabColor(snapshot.color),
      previewDataUrl: snapshot.previewDataUrl ?? null,
      previewCapturedAt: snapshot.previewCapturedAt ?? 0,
      previewFileName: normalizeTabPreviewFileName(snapshot.previewFileName),
      previewFilter: normalizeTabPreviewFilter(snapshot.previewFilter),
      previewCaptureTimeoutId: null,
      previewCapturePromise: null,
      skipSilence: snapshot.skipSilence === true,
      isIncognito: snapshot.isIncognito === true,
      loadState: 'mounting',
      preloadInBackground: true,
      mountRevision: 1,
      refreshKey: 0,
      syncedNavigationRevision: Number.isInteger(snapshot.syncedNavigationRevision)
        ? snapshot.syncedNavigationRevision
        : 0,
      placementOpenerTabId: null,
      groupId: typeof snapshot.groupId === 'string' && this.tabGroups.has(snapshot.groupId)
        ? snapshot.groupId
        : null,
      isTransferStaged: true
    }

    const tabIds = Array.from(this.tabs.keys())
    const activeTabIndex = tabIds.indexOf(this.activeTabId)
    // A tab joining its group here goes after the group's tabs, so no other tab
    // moves and removing it after a failed transfer restores the order.
    const lastGroupTabIndex = tabInfo.groupId != null && !tabInfo.isPinned
      ? tabIds.findLastIndex(tabId => this.tabs.get(tabId).groupId === tabInfo.groupId)
      : -1
    const preferredIndex = lastGroupTabIndex !== -1
      ? lastGroupTabIndex + 1
      : activeTabIndex === -1 ? this.tabs.size : activeTabIndex + 1
    this._insertTabEntry(tabInfo.id, tabInfo, preferredIndex)
    this._normalizeTabGroups()
    this._broadcastStateUpdate()
    return tabInfo
  }

  /**
   * Roll back a destination-side transfer without touching the shared preview
   * file, which is still owned by the source tab.
   * @param {string} tabId
   */
  removeStagedTransferredTab(tabId) {
    const tab = this.tabs.get(tabId)
    if (!tab?.isTransferStaged) {
      return
    }

    this.previews.clearRefresh(tab)
    this.tabs.delete(tabId)
    this.previews.forget(tabId)
    this._resolveTabMountWaiters(tabId, Number.MAX_SAFE_INTEGER, false)
    if (this.contextMenuTabId === tabId) {
      this.contextMenuTabId = null
    }
    this._broadcastStateUpdate()
  }

  /**
   * @param {string} tabId
   * @param {object} route
   * @param {string | undefined} [url]
   */
  updateTabRoute(tabId, route, url) {
    const tab = this.tabs.get(tabId)
    if (!tab) return

    const nextRoute = normalizeRoute(route)
    // A channel's content tabs share the same avatar. Retain its decoded image
    // instead of briefly falling back to the remote thumbnail on each switch.
    if (getTabAvatarPath(nextRoute.path) !== getTabAvatarPath(tab.route.path) || (
      nextRoute.path === '/external-media' && nextRoute.fullPath !== tab.route.fullPath
    )) {
      const avatarFileName = tab.avatarFileName
      tab.avatarDataUrl = null
      tab.avatarFileName = null
      tab.avatarSourceUrl = null
      this.previews.releaseAvatarFile(avatarFileName).catch(error => {
        console.error('Failed to delete stale tab avatar:', error)
      })
    }
    tab.route = nextRoute
    if (tabId === this._startupPriorityTabId && !nextRoute.path.startsWith('/watch/')) {
      this._resumeDeferredStartupTabs()
    }
    tab.url = url || this._urlFromRoute(tab.route)
    this.previews.scheduleRefresh(tab)
    this._scheduleSessionSave()
    this._broadcastStateUpdate()
  }

  /**
   * Store the renderer-owned back/forward history for persistence with the
   * tab session. A null history clears it (persistence setting disabled).
   * @param {string} tabId
   * @param {object[] | null} history
   * @param {number | null} historyIndex
   * @param {boolean} persistHistory
   */
  updateTabNavigationHistory(tabId, history, historyIndex, persistHistory) {
    const tab = this.tabs.get(tabId)
    if (!tab) return

    const sanitized = sanitizeNavigationHistory(history, historyIndex)
    tab.navigationHistory = sanitized?.history ?? null
    tab.navigationHistoryIndex = sanitized?.historyIndex ?? 0
    if (typeof persistHistory === 'boolean') {
      tab.persistNavigationHistory = persistHistory && sanitized != null
    }
    this._scheduleSessionSave()
  }

  /**
   * @param {string} tabId
   * @param {boolean} isLoading
   */
  setTabLoading(tabId, isLoading) {
    const tab = this.tabs.get(tabId)
    if (tab) {
      this._setTabLoadingSource(tab, TAB_LOADING_SOURCE_RENDERER, isLoading)
      if (tabId === this._startupPriorityTabId) {
        if (isLoading) {
          this._startupPriorityLoadingObserved = true
        } else if (this._startupPriorityLoadingObserved && !tab.route.path.startsWith('/watch/')) {
          this._resumeDeferredStartupTabs()
        }
      }
    }
  }

  setTabPlaybackState(tabId, playbackState) {
    const tab = this.tabs.get(tabId)
    if (!tab) return
    if (tabId === this._startupPriorityTabId && ['playing', 'paused', 'failed'].includes(playbackState)) {
      this._resumeDeferredStartupTabs()
    }
    // A buffering stall doesn't pause the video, so it keeps the tab's playing
    // indicator instead of hiding it until playback resumes.
    const isPlaying = playbackState === 'waiting' ? tab.isPlaying : playbackState === 'playing'
    if (tab.isPlaying === isPlaying) return
    tab.isPlaying = isPlaying
    this._broadcastStateUpdate()
  }

  _resumeDeferredStartupTabs() {
    const tabIds = Array.from(this._deferredStartupTabIds)
    this._deferredStartupTabIds.clear()
    this._startupPriorityTabId = null
    this._startupPriorityLoadingObserved = false

    // Resuming can touch dozens of tabs, so publish one renderer snapshot and
    // one session write rather than waking the shared renderer for every tab.
    this.runBatched(() => {
      for (const tabId of tabIds) {
        this.loadTab(tabId, true)
      }
    }).catch(error => {
      console.error('Failed to resume deferred startup watch tabs:', error)
    })
    this._scheduleStartupMount()
  }

  _scheduleStartupMount() {
    if (
      this._startupMountRunning || this._startupMountTimer != null ||
      this._startupMountQueue.size === 0 || this.browserWindow.isDestroyed()
    ) return

    // Yield between mounts so input and paint can run on slower CPUs. Waiting
    // for mount acknowledgement also prevents a slow page from piling up work.
    this._startupMountTimer = setTimeout(async () => {
      this._startupMountTimer = null
      this._startupMountRunning = true
      try {
        const active = this.tabs.get(this.activeTabId)
        if (active?.loadState === 'mounting') {
          await this.waitForTabMount(active.id, active.mountRevision)
        }
        if (this.browserWindow.isDestroyed()) return

        for (const tabId of this._startupMountQueue) {
          this._startupMountQueue.delete(tabId)
          const tab = this.tabs.get(tabId)
          if (!tab?.mountDeferred || tab.loadState !== 'mounting') continue

          tab.mountDeferred = false
          this._broadcastStateUpdate()
          await this.waitForTabMount(tabId, tab.mountRevision)
          break
        }
      } catch (error) {
        console.error('Failed to mount restored background tab:', error)
      } finally {
        this._startupMountRunning = false
        this._scheduleStartupMount()
      }
    }, STARTUP_TAB_MOUNT_DELAY_MS)
  }

  /**
   * @returns {object}
   */
  /**
   * @param {{ historyForTabIds?: Set<string> | null, announcedAvatarUrls?: Map<string, string | null> | null }} [options]
   *   Which tabs the navigation history should be included for. Defaults to all
   *   of them; pass a set to leave it out for the rest. Tabs whose avatar data
   *   URL matches `announcedAvatarUrls` leave `avatarUrl` undefined so the
   *   renderer keeps the one it already has.
   */
  getState({ historyForTabIds = null, announcedAvatarUrls = null } = {}) {
    const tabs = Array.from(this.tabs.values()).map(tab => {
      // The renderer only consumes this when it first learns about a tab
      // (e.g. session restore); afterwards it owns the live history. Sending it
      // on every update would serialize each tab's whole history over IPC just
      // for the renderer to discard it.
      const includeHistory = historyForTabIds === null || historyForTabIds.has(tab.id)
      // Avatars are base64 images; resending every tab's on each playing or
      // loading flip is the bulk of a state update.
      const avatarUrl = tab.avatarDataUrl ?? null
      const includeAvatar = announcedAvatarUrls === null ||
        !announcedAvatarUrls.has(tab.id) ||
        announcedAvatarUrls.get(tab.id) !== avatarUrl

      return {
        id: tab.id,
        history: includeHistory ? tab.navigationHistory : undefined,
        historyIndex: includeHistory && tab.navigationHistory != null
          ? tab.navigationHistoryIndex
          : undefined,
        url: tab.url,
        route: cloneRoute(tab.route),
        title: tab.title,
        avatarUrl: includeAvatar ? avatarUrl : undefined,
        isActive: tab.id === this.activeTabId,
        isActivatable: this._isTabActivatable(tab),
        automaticallyUnloaded: tab.loadState === 'unloaded' && tab.automaticallyUnloaded === true,
        isUnloaded: tab.loadState === 'unloaded' && !this._deferredStartupTabIds.has(tab.id),
        mountDeferred: tab.mountDeferred === true,
        isLoading: this._getTabLoadingState(tab),
        isPlaying: tab.isPlaying || false,
        skipSilence: tab.skipSilence === true,
        isIncognito: tab.isIncognito === true,
        isPinned: tab.isPinned || false,
        color: TabManager.normalizeTabColor(tab.color),
        groupId: tab.groupId,
        loadState: tab.loadState,
        preloadInBackground: tab.preloadInBackground,
        mountRevision: tab.mountRevision,
        refreshKey: tab.refreshKey,
        syncedNavigationRevision: tab.syncedNavigationRevision
      }
    })

    return {
      tabs,
      groups: Array.from(this.tabGroups.values(), group => ({ ...group })),
      closedTabs: this.closedTabs.toReversed().map(tab => ({
        id: tab.id,
        url: tab.url,
        route: cloneRoute(getRouteFromUrl(tab.url)),
        title: tab.title ?? formatDefaultTabTitle(tab.url),
        isPinned: tab.isPinned === true,
        color: TabManager.normalizeTabColor(tab.color),
        groupId: tab.groupId ?? null
      })),
      activeTabId: this.activeTabId,
      presentedTabId: this.presentedTabId,
      selectionRevision: this.selectionRevision,
      reorderRequestId: this.lastReorderRequestId,
      tabBarScrollPosition: this.tabBarScrollPosition
    }
  }

  /**
   * @returns {import('electron').WebContents|null}
   */
  getActiveWebContents() {
    return this.browserWindow.webContents.isDestroyed() ? null : this.browserWindow.webContents
  }

  /**
   * Run a bulk operation with its state broadcasts and session writes collapsed
   * into a single one, so the renderer re-renders the tab bar and the session
   * file is written once instead of once per tab. Batching is manager-wide, so
   * asynchronous callbacks must stay short to avoid suppressing unrelated state
   * updates until the callback settles.
   * @template T
   * @param {() => T | Promise<T>} run
   * @returns {Promise<T>}
   */
  async runBatched(run) {
    this._batchDepth += 1
    try {
      return await run()
    } finally {
      this._batchDepth -= 1
      if (this._batchDepth === 0) {
        const broadcastPending = this._batchedBroadcastPending
        const sessionSavePending = this._batchedSessionSavePending
        this._batchedBroadcastPending = false
        this._batchedSessionSavePending = false
        if (broadcastPending) {
          this._broadcastStateUpdate()
        }
        if (sessionSavePending) {
          this._scheduleSessionSave()
        }
      }
    }
  }

  _broadcastStateUpdate() {
    if (this._batchDepth > 0) {
      this._batchedBroadcastPending = true
      return
    }

    // Queued snapshots get coalesced down to the newest one, so while the
    // renderer is still bootstrapping every snapshot has to carry the history
    // in full — whichever one survives is the one the tabs get created from.
    if (!this.bridge.ready) {
      this._historyAnnouncedTabIds.clear()
      this._announcedAvatarUrls.clear()
      this.bridge.send(IpcChannels.TABS_STATE_UPDATED, this.getState())
      return
    }

    const historyForTabIds = new Set()
    for (const tabId of this.tabs.keys()) {
      if (!this._historyAnnouncedTabIds.has(tabId)) {
        historyForTabIds.add(tabId)
      }
    }

    this.bridge.send(IpcChannels.TABS_STATE_UPDATED, this.getState({
      historyForTabIds,
      announcedAvatarUrls: this._announcedAvatarUrls
    }))

    for (const tabId of historyForTabIds) {
      this._historyAnnouncedTabIds.add(tabId)
    }
    for (const tabId of this._historyAnnouncedTabIds) {
      if (!this.tabs.has(tabId)) {
        this._historyAnnouncedTabIds.delete(tabId)
      }
    }
    for (const [tabId, tab] of this.tabs) {
      this._announcedAvatarUrls.set(tabId, tab.avatarDataUrl ?? null)
    }
    for (const tabId of this._announcedAvatarUrls.keys()) {
      if (!this.tabs.has(tabId)) {
        this._announcedAvatarUrls.delete(tabId)
      }
    }
  }

  // Local previews and window metadata must not make unchanged synced tabs newer.
  _updateSessionTimestamp(preserveUpdatedAt = false) {
    const changedAt = this._sessionChangedAt
    this._sessionChangedAt = null
    const content = JSON.stringify(this._buildSyncSession())
    if (content !== this._lastSyncSessionContent) {
      if (!preserveUpdatedAt) this.sessionUpdatedAt = changedAt ?? Date.now()
      this._lastSyncSessionContent = content
    }
  }

  /** Compares the session a change was scheduled for, once it is read or saved. */
  _resolveSessionTimestamp() {
    if (this._sessionChangedAt != null) this._updateSessionTimestamp()
  }

  _scheduleSessionSave() {
    if (this._sessionPersistenceDisabled) return
    if (this._batchDepth > 0) {
      this._batchedSessionSavePending = true
      return
    }
    // Serializing every tab for each change stalled the main process with many
    // tabs. The change time is kept, and compared once the session is read.
    this._sessionChangedAt = Date.now()
    // Do not restart the timer: even continuous updates must reach disk.
    if (this._sessionSaveTimer != null) return
    this._sessionSaveTimer = setTimeout(() => {
      this._saveSession().catch(error => {
        console.error('Failed to persist tab session:', error)
      })
    }, SESSION_SAVE_DELAY_MS)
  }

  async _saveSession() {
    clearTimeout(this._sessionSaveTimer)
    this._sessionSaveTimer = null
    if (this._sessionPersistenceDisabled) return

    this._updateSessionTimestamp()
    const session = this.getSessionData()
    const content = JSON.stringify(session)
    if (content === this._lastSessionSaveContent) return this._sessionSavePromise
    // Compare with the last queued snapshot, not the last completed write. A
    // reversion while a write is pending must enqueue the reverted state too.
    this._lastSessionSaveContent = content
    this._sessionSavePromise = saveTabSession(this.sessionId, session)
    if (!await this._sessionSavePromise && this._lastSessionSaveContent === content) {
      this._lastSessionSaveContent = null
    }
  }

  /** Return the state before an operation closed the final tabs, if needed. */
  getSessionDataForWindowClose() {
    return {
      sessionId: this.sessionId,
      ...(this.tabs.size === 0 && this.lastClosedWindowSession
        ? this.lastClosedWindowSession
        : this.getSessionData())
    }
  }

  getSessionData() {
    this._resolveSessionTimestamp()
    // With the tabs that turning tabs off hid, which come back with them
    const tabs = this._tabsWithHidden()
      // A presented tab stays mounted until its replacement is ready, but a
      // shutdown during that handoff must not resurrect the already-closed tab.
      .filter(tab => (
        tab.isTransferStaged !== true &&
        !tab.isIncognito &&
        !isLiveAutoplayTab(tab) &&
        !this._deferredCloseTabIds.has(tab.id)
      ))
      .map(tab => {
        const tabData = {
          id: tab.id,
          url: stripOneTimeTimestampFromUrl(tab.url),
          title: tab.title,
          isPinned: tab.isPinned,
          color: TabManager.normalizeTabColor(tab.color),
          groupId: tab.groupId,
          skipSilence: tab.skipSilence === true,
          // Startup deferral delays mounting without changing the saved load intent.
          automaticallyUnloaded: tab.loadState === 'unloaded' && tab.automaticallyUnloaded === true,
          isUnloaded: (tab.loadState === 'unloaded' && !this._deferredStartupTabIds.has(tab.id)) ||
            this._deferredUnloadTabIds.has(tab.id),
          ...(tab.placementOpenerTabId != null && {
            placementOpenerTabId: tab.placementOpenerTabId
          })
        }

        const previewFileName = normalizeTabPreviewFileName(tab.previewFileName)
        if (previewFileName != null && tab.previewCapturedAt > 0) {
          tabData.previewFileName = previewFileName
          tabData.previewCapturedAt = tab.previewCapturedAt
          if (tab.previewFilter !== '') tabData.previewFilter = tab.previewFilter
        }

        const avatarFileName = normalizeTabPreviewFileName(tab.avatarFileName)
        if (avatarFileName != null) {
          tabData.avatarFileName = avatarFileName
          if (tab.avatarSourceUrl != null) tabData.avatarSourceUrl = tab.avatarSourceUrl
        }

        if (tab.persistNavigationHistory && tab.navigationHistory != null) {
          tabData.history = tab.navigationHistory
          tabData.historyIndex = tab.navigationHistoryIndex
        }

        return tabData
      })
    const activeTabId = tabs.some(tab => tab.id === this.activeTabId)
      ? this.activeTabId
      : tabs[0]?.id ?? null

    return {
      tabs,
      groups: Array.from(this.tabGroups.values(), group => ({ ...group })),
      activeTabId,
      bounds: this._getCurrentBounds(),
      updatedAt: this.sessionUpdatedAt
    }
  }

  /**
   * Return the portable session state used by encrypted sync.
   * @returns {{ sessionId: string, updatedAt: number, activeTabId: string | null, groups: object[], tabs: Array<{ id: string, url: string, title: string, history?: object[], historyIndex?: number }> }}
   */
  getSyncSession() {
    this._resolveSessionTimestamp()
    return { ...this._buildSyncSession(), updatedAt: this.sessionUpdatedAt }
  }

  /** The synced session without its timestamp. */
  _buildSyncSession() {
    // With the hidden tabs, so a session read while tabs turn off or on is never missing them
    const tabs = this._tabsWithHidden()
      .filter(tab => (
        // Its previous window still has it until its page has moved
        tab.isTransferStaged !== true &&
        !tab.isIncognito &&
        !isLiveAutoplayTab(tab) &&
        !this._deferredCloseTabIds.has(tab.id)
      ))
      .map(tab => ({
        id: tab.id,
        url: stripOneTimeTimestampFromUrl(tab.url),
        title: tab.title,
        isPinned: tab.isPinned || false,
        color: TabManager.normalizeTabColor(tab.color),
        groupId: tab.groupId,
        automaticallyUnloaded: tab.loadState === 'unloaded' && tab.automaticallyUnloaded === true,
        isUnloaded: (tab.loadState === 'unloaded' && !this._deferredStartupTabIds.has(tab.id)) ||
          this._deferredUnloadTabIds.has(tab.id),
        ...(tab.placementOpenerTabId != null && {
          placementOpenerTabId: tab.placementOpenerTabId
        }),
        ...(tab.persistNavigationHistory && tab.navigationHistory != null && {
          history: tab.navigationHistory,
          historyIndex: tab.navigationHistoryIndex
        })
      }))
    const activeTabId = tabs.some(tab => tab.id === this.activeTabId)
      ? this.activeTabId
      : tabs[0]?.id ?? null

    return {
      sessionId: this.sessionId,
      tabs,
      groups: Array.from(this.tabGroups.values(), group => ({ ...group })),
      activeTabId
    }
  }

  /**
   * Takes a synced session before its tabs replace this window's, and holds
   * this window's saves until then. Neither a window that opens meanwhile nor
   * a pending save of this window's current tabs can then write to it.
   * @param {unknown} sessionId
   */
  claimSyncSession(sessionId) {
    clearTimeout(this._sessionSaveTimer)
    this._sessionSaveTimer = null
    this._lastSessionSaveContent = null
    this._sessionPersistenceDisabled = true
    this._sessionIdBeforeSyncClaim ??= this.sessionId
    if (typeof sessionId === 'string') this.sessionId = sessionId
  }

  /**
   * Lets a window that claimed a synced session save again. One whose
   * replacement never started still has its own tabs, so it goes back to its
   * own session, or a new one if another window has taken that meanwhile.
   */
  releaseSyncSessionClaim() {
    const previousSessionId = this._sessionIdBeforeSyncClaim
    this._sessionIdBeforeSyncClaim = null
    if (previousSessionId != null) {
      this.sessionId = Array.from(tabManagers.values())
        .some(manager => manager !== this && manager.sessionId === previousSessionId)
        ? randomUUID()
        : previousSessionId
    }
    this._sessionPersistenceDisabled = false
  }

  /**
   * Reconcile this window's live tabs with a synced session.
   * Existing tab objects stay alive so their mounted renderer state is not
   * discarded when another device only adds, removes, or selects a tab.
   * @param {object} sessionData
   * @param {object} [sync]
   * @param {Map<string, string>} [sync.readTabs] the URLs of the tabs that the session is based on.
   *   The user opened other tabs, and other pages in these, since then, so they stay
   * @param {Set<string>} [sync.syncedTabIds] the tabs of all synced sessions
   * @param {boolean} [sync.restoreNavigationHistory] with it, the window changes at once, without waiting for the setting
   * @returns {Promise<boolean>}
   */
  async replaceFromSyncData(sessionData, { readTabs, syncedTabIds, restoreNavigationHistory } = {}) {
    if (!sessionData || !Array.isArray(sessionData.tabs) || sessionData.tabs.length === 0) {
      return false
    }
    this.claimSyncSession(sessionData.sessionId)
    // The synced tabs may replace this window's from here on, so it keeps the synced session
    this._sessionIdBeforeSyncClaim = null
    try {
      restoreNavigationHistory ??= await getStoredRememberTabNavigationHistory()
      this._restoreTabGroups(sessionData.groups)
      const previousTabs = this.tabs
      const syncedTabs = new Map()
      const removedTabs = new Set(previousTabs.values())
      /** Tabs that the user opened, or opened a page in, since the sync read them */
      const changedTabs = new Set(Array.from(previousTabs.values())
        .filter(tab => readTabs !== undefined && readTabs.get(tab.id) !== stripOneTimeTimestampFromUrl(tab.url)))

      for (const tabData of sessionData.tabs) {
        const syncedId = typeof tabData.id === 'string' && tabData.id.length > 0
          ? tabData.id
          : undefined
        let tab = syncedId == null ? null : previousTabs.get(syncedId)

        if (tab) {
          removedTabs.delete(tab)
          const nextUrl = stripOneTimeTimestampFromUrl(tabData.url)
          if (tab.url !== nextUrl && !changedTabs.has(tab)) {
            const previewFileName = tab.previewFileName
            const avatarFileName = tab.avatarFileName
            tab.url = nextUrl
            tab.route = getRouteFromUrl(nextUrl)
            tab.previewDataUrl = null
            tab.previewCapturedAt = 0
            tab.previewFileName = null
            tab.avatarDataUrl = null
            tab.avatarFileName = null
            tab.avatarSourceUrl = null
            const navigationHistory = restoreNavigationHistory
              ? sanitizeNavigationHistory(tabData.history, tabData.historyIndex)
              : null
            tab.navigationHistory = navigationHistory?.history ?? null
            tab.navigationHistoryIndex = navigationHistory?.historyIndex ?? 0
            tab.persistNavigationHistory = restoreNavigationHistory && navigationHistory != null
            // The renderer normally ignores main-process route echoes because
            // it owns live navigation. Mark this remote route as authoritative.
            tab.syncedNavigationRevision += 1
            this._historyAnnouncedTabIds.delete(tab.id)
            tabPreviewStorage.remove(previewFileName).catch(error => {
              console.error('Failed to delete stale synced tab preview:', error)
            })
            this.previews.releaseAvatarFile(avatarFileName).catch(error => {
              console.error('Failed to delete stale synced tab avatar:', error)
            })
          }
          const syncedTitle = normalizeLegacyTabTitle(tabData.title)
          if (syncedTitle.trim().length > 0 && !changedTabs.has(tab)) {
            tab.title = syncedTitle
          }
          tab.isPinned = tabData.isPinned === true
          tab.color = TabManager.normalizeTabColor(tabData.color)
          tab.groupId = typeof tabData.groupId === 'string' && this.tabGroups.has(tabData.groupId)
            ? tabData.groupId
            : null
        } else {
          const savedTitle = normalizeLegacyTabTitle(tabData.title)
          const hasSavedTitle = savedTitle.trim().length > 0
          // createTab inserts into previousTabs through this.tabs. The synced
          // map and restored placement openers below replace that temporary order.
          tab = this.createTab({
            id: syncedId,
            url: stripOneTimeTimestampFromUrl(tabData.url),
            title: hasSavedTitle ? savedTitle : undefined,
            isPinned: tabData.isPinned === true,
            color: tabData.color,
            groupId: tabData.groupId,
            history: restoreNavigationHistory ? tabData.history : null,
            historyIndex: restoreNavigationHistory ? tabData.historyIndex : null,
            persistHistory: restoreNavigationHistory,
            makeActive: false,
            openPosition: 'end',
            automaticallyUnloaded: tabData.automaticallyUnloaded,
            lazyLoad: tabData.isUnloaded === true,
            preloadInBackground: tabData.isUnloaded === false,
            _deferUpdates: true
          })
        }

        syncedTabs.set(tab.id, tab)
      }

      this.tabs = syncedTabs
      restoreTabPlacementOpeners(this.tabs, sessionData.tabs)

      // Incognito tabs, those that play live streams on their own, and those changed
      // while the sync ran aren't synced, so the remote session cannot close them.
      // Ones already closing still close.
      const localTabs = [...removedTabs].filter(tab => !this._deferredCloseTabIds.has(tab.id) && (
        tab.isIncognito || isLiveAutoplayTab(tab) || (changedTabs.has(tab) && !syncedTabIds?.has(tab.id))
      ))
      if (localTabs.length > 0) {
        const keptTabIds = new Set([...syncedTabs.keys(), ...localTabs.map(tab => tab.id)])
        for (const tab of localTabs) {
          removedTabs.delete(tab)
          if (!keptTabIds.has(tab.placementOpenerTabId)) tab.placementOpenerTabId = null
          if (!this.tabGroups.has(tab.groupId)) tab.groupId = null
        }
        // Stable sort, so pinned tabs stay first without reordering the rest
        const orderedTabs = [...syncedTabs.values(), ...localTabs]
          .sort((a, b) => Number(b.isPinned === true) - Number(a.isPinned === true))
        this.tabs = new Map(orderedTabs.map(tab => [tab.id, tab]))
      }
      this._normalizeTabGroups()

      for (const tab of removedTabs) {
        this.previews.clearRefresh(tab)
        this._resolveTabMountWaiters(tab.id, Number.MAX_SAFE_INTEGER, false)
        if (this.presentedTabId === tab.id) {
          this.presentedTabId = null
        }
        tabPreviewStorage.remove(tab.previewFileName).catch(error => {
          console.error('Failed to delete remotely closed tab preview:', error)
        })
        this.previews.releaseAvatarFile(tab.avatarFileName).catch(error => {
          console.error('Failed to delete remotely closed tab avatar:', error)
        })
      }

      const retainedTabIds = new Set(this.tabs.keys())
      this.selectedTabIds = this.selectedTabIds.filter(tabId => retainedTabIds.has(tabId))
      this.contextMenuSelectedTabIds = this.contextMenuSelectedTabIds.filter(tabId => retainedTabIds.has(tabId))
      if (!retainedTabIds.has(this.contextMenuTabId)) {
        this.contextMenuTabId = null
      }
      this._deferredCloseTabIds.clear()
      this._deferredCloseOrder.clear()
      this._deferredUnloadTabIds.clear()
      this._deferredStartupTabIds = new Set(
        [...this._deferredStartupTabIds].filter(tabId => retainedTabIds.has(tabId))
      )
      if (!retainedTabIds.has(this._startupPriorityTabId)) {
        this._startupPriorityTabId = null
        this._startupPriorityLoadingObserved = false
      }

      this.sessionId = sessionData.sessionId
      // Tabs changed here are newer than the synced session
      const keepsChanges = Array.from(changedTabs)
        .some(tab => this.tabs.has(tab.id) && !tab.isIncognito && !isLiveAutoplayTab(tab))
      this.sessionUpdatedAt = Number.isFinite(sessionData.updatedAt) && !keepsChanges
        ? sessionData.updatedAt
        : Date.now()

      // Another device's selection does not pull the user out of an incognito tab or one changed meanwhile
      const activeTab = this.tabs.get(this.activeTabId)
      const nextActiveTabId = activeTab && (activeTab.isIncognito || changedTabs.has(activeTab))
        ? this.activeTabId
        : this.tabs.has(sessionData.activeTabId)
          ? sessionData.activeTabId
          : this.tabs.keys().next().value
      if (nextActiveTabId !== this.activeTabId || this.tabs.get(nextActiveTabId)?.loadState === 'unloaded') {
        this.activateTab(nextActiveTabId)
      } else {
        this._setWindowTitle(this.tabs.get(nextActiveTabId).title)
        this._broadcastStateUpdate()
      }

      return this.tabs.size > 0
    } finally {
      this._updateSessionTimestamp(true)
      this._sessionPersistenceDisabled = false
    }
  }

  /**
   * Removes the tabs that are now in the synced session of another window, and
   * closes this window when it has no others. The sessions must be saved first.
   * @param {Set<string>} tabIds
   */
  async removeTabsMovedBySync(tabIds) {
    const moved = Array.from(this.tabs.values())
      .filter(tab => tabIds.has(tab.id))
      // The active tab last, so only a tab that stays takes its place
      .sort((a, b) => Number(a.id === this.activeTabId) - Number(b.id === this.activeTabId))
    if (moved.length === 0) return
    for (const { id, previewFileName, avatarFileName } of moved) {
      this.detachTabForTransfer(id)
      Promise.all([tabPreviewStorage.remove(previewFileName), this.previews.releaseAvatarFile(avatarFileName)]).catch(error => {
        console.error('Failed to delete the images of a tab moved by sync:', error)
      })
    }
    // Skips the close handler, like for the last tab moved to a new window
    if (Array.from(this.tabs.keys()).every(id => this._deferredCloseTabIds.has(id))) {
      this.browserWindow.destroy()
      // It may have saved its tabs once more meanwhile
      await this.clearSession()
    }
  }

  _getCurrentBounds() {
    const win = this.browserWindow
    if (!win || win.isDestroyed()) return undefined

    try {
      return {
        ...win.getNormalBounds(),
        maximized: win.isMaximized(),
        fullScreen: win.isFullScreen()
      }
    } catch {
      return undefined
    }
  }

  async clearSession({ preservePersistedSession = false } = {}) {
    clearTimeout(this._sessionSaveTimer)
    this._sessionSaveTimer = null
    this._sessionPersistenceDisabled = true
    const clearedTabs = this._tabsWithHidden()
      .filter(tab => tab.isTransferStaged !== true)
    await Promise.all([
      ...clearedTabs.map(tab => tabPreviewStorage.remove(tab.previewFileName)),
      // These tabs are all going away, so none of them counts as a reference
      ...clearedTabs.map(tab => this.previews.releaseAvatarFile(
        tab.avatarFileName,
        new Set(clearedTabs)
      ))
    ])
    if (!preservePersistedSession) {
      await clearTabSession(this.sessionId)
    }
  }

  /**
   * @param {{ tabs?: Array<{id?: string, url: string, title?: string, avatarFileName?: string | null, avatarSourceUrl?: string, isPinned?: boolean, color?: string | null, skipSilence?: boolean, isUnloaded?: boolean, previewFileName?: string | null, previewCapturedAt?: number, previewFilter?: string, placementOpenerTabId?: string | null, history?: object[], historyIndex?: number}>, activeTabId?: string }} sessionData
   * @param {{ loadInactiveTabs?: boolean, restoreTabLoadState?: boolean, loadLandingPage?: boolean }} [options]
   * @returns {Promise<boolean>}
   */
  async restoreFromData(sessionData, { loadInactiveTabs = false, restoreTabLoadState = false, loadLandingPage = false } = {}) {
    if (!sessionData || !Array.isArray(sessionData.tabs) || sessionData.tabs.length === 0) {
      return false
    }

    if (Number.isFinite(sessionData.updatedAt)) {
      this.sessionUpdatedAt = sessionData.updatedAt
    }

    const preserveUpdatedAt = Number.isFinite(sessionData.updatedAt)
    const persistenceWasDisabled = this._sessionPersistenceDisabled
    let stoppedSavingHistories = false
    if (preserveUpdatedAt) this._sessionPersistenceDisabled = true

    try {
      const restoreNavigationHistory = await getStoredRememberTabNavigationHistory()
      this._restoreTabGroups(sessionData.groups)
      const landingRoute = loadLandingPage ? await this.getLandingRoute() : null
      const activeTabData = loadLandingPage
        ? sessionData.tabs.find(tab => getRouteFromUrl(tab.url).path === landingRoute)
        : sessionData.tabs.find(tab => tab.id === sessionData.activeTabId)
      const prioritizeActiveWatchTab = activeTabData != null &&
        getRouteFromUrl(activeTabData.url).path.startsWith('/watch/')
      const deferredStartupTabIds = new Set()
      const avatars = new Map()
      for (const tabData of sessionData.tabs) {
        const fileName = normalizeTabPreviewFileName(tabData.avatarFileName)
        if (fileName != null && !avatars.has(fileName)) {
          avatars.set(fileName, tabPreviewStorage.read(fileName))
        }
      }
      await Promise.all([...avatars].map(async ([fileName, data]) => {
        avatars.set(fileName, await data)
      }))
      // Without tabs, the other tabs stay hidden, so none of them loads
      const tabsEnabled = areTabsEnabled()

      await this.runBatched(() => {
        for (const tabData of sessionData.tabs) {
          const makeActive = tabData === activeTabData
          const savedTitle = normalizeLegacyTabTitle(tabData.title)
          const hasSavedTitle = savedTitle.trim().length > 0
          const previewFileName = normalizeTabPreviewFileName(tabData.previewFileName)
          const avatarFileName = normalizeTabPreviewFileName(tabData.avatarFileName)
          const avatarDataUrl = avatars.get(avatarFileName) ?? null
          const loadInBackground = tabsEnabled && !loadLandingPage && (loadInactiveTabs || (restoreTabLoadState && tabData.isUnloaded === false))
          const deferForActiveWatchTab = prioritizeActiveWatchTab &&
            !makeActive &&
            loadInBackground
          const restoreAsUnloaded = ((loadLandingPage || !tabsEnabled) && !makeActive) || deferForActiveWatchTab || (!loadInactiveTabs && !makeActive && (
            (restoreTabLoadState && tabData.isUnloaded === true) ||
            (!loadInBackground && hasSavedTitle)
          ))

          const tab = this.createTab({
            id: typeof tabData.id === 'string' ? tabData.id : undefined,
            // Strip here as well to heal sessions persisted before the strip on save existed
            url: stripOneTimeTimestampFromUrl(tabData.url),
            title: hasSavedTitle ? savedTitle : undefined,
            avatarDataUrl,
            avatarFileName: avatarDataUrl == null ? null : avatarFileName,
            avatarSourceUrl: tabData.avatarSourceUrl,
            isPinned: tabData.isPinned === true,
            color: tabData.color,
            groupId: tabData.groupId,
            // Legacy sessions did not persist this field and must retain the old
            // disabled behavior instead of inheriting the new-tab default.
            skipSilence: tabData.skipSilence === true,
            // Preview images are only needed when the switcher asks for them.
            // Keep the cache reference and let getTabPreview load it on demand
            // instead of serially reading every restored tab before first paint.
            previewCapturedAt: previewFileName != null && Number.isFinite(tabData.previewCapturedAt)
              ? tabData.previewCapturedAt
              : 0,
            previewFileName,
            previewFilter: tabData.previewFilter,
            history: restoreNavigationHistory ? tabData.history : null,
            historyIndex: restoreNavigationHistory ? tabData.historyIndex : null,
            persistHistory: restoreNavigationHistory,
            makeActive,
            openPosition: 'end',
            openerTabId: typeof tabData.placementOpenerTabId === 'string'
              ? tabData.placementOpenerTabId
              : null,
            automaticallyUnloaded: tabData.automaticallyUnloaded,
            lazyLoad: restoreAsUnloaded,
            _deferMount: !makeActive,
            preloadInBackground: loadInBackground && !makeActive && !deferForActiveWatchTab
          })
          if (deferForActiveWatchTab) {
            deferredStartupTabIds.add(tab.id)
          }
        }

        if (deferredStartupTabIds.size > 0) {
          this._deferredStartupTabIds = deferredStartupTabIds
          this._startupPriorityTabId = this.activeTabId
          this._startupPriorityLoadingObserved = false
        }

        restoreTabPlacementOpeners(this.tabs, sessionData.tabs)

        if (loadLandingPage && !activeTabData) {
          if (tabsEnabled) {
            this.createTab({ route: landingRoute, makeActive: true, openPosition: 'end' })
          } else {
            // Hidden tabs would pile up if every start added one, so it opens in the shown tab
            const shownTab = this.tabs.get(sessionData.activeTabId) ?? this.tabs.values().next().value
            this.updateTabRoute(shownTab.id, { path: landingRoute })
            this.updateTabNavigationHistory(shownTab.id, null, null, false)
            shownTab.title = formatDefaultTabTitle(shownTab.url)
            this.activateTab(shownTab.id)
          }
        }

        if (!this.activeTabId) {
          const firstTabId = this.tabs.keys().next().value
          if (firstTabId) {
            this.activateTab(firstTabId)
          }
        }
      })
      // Without tabs, the window shows only the tab it showed, as on mobile.
      // Checked again, as tabs may have turned off while the avatars loaded.
      if (!areTabsEnabled()) this.hideOtherTabs()
      // Remembering the histories may have turned off while the avatars loaded,
      // and unloaded tabs report none to save until they navigate
      if (restoreNavigationHistory && !await getStoredRememberTabNavigationHistory()) {
        for (const tab of this._tabsWithHidden()) tab.persistNavigationHistory = false
        stoppedSavingHistories = true
      }

      return this.tabs.size > 0
    } finally {
      if (preserveUpdatedAt) this._updateSessionTimestamp(true)
      this._sessionPersistenceDisabled = persistenceWasDisabled
      // Saves were held while restoring
      if (stoppedSavingHistories) this._scheduleSessionSave()
    }
  }

  /**
   * @param {string} url
   */
  navigateActiveTabTo(url) {
    if (!this.activeTabId) return
    this.bridge.send(IpcChannels.OPEN_URL, { tabId: this.activeTabId, url })
  }

  /**
   * @param {number} offset
   */
  navigateHistory(offset) {
    const tabId = this.presentedTabId ?? this.activeTabId
    if (!tabId) return
    this.bridge.send(IpcChannels.TABS_GO_HISTORY, { tabId, offset })
  }
}

export default TabManager
