// @ts-check
import { randomUUID } from 'node:crypto'

import { IpcChannels } from '../../constants.js'
import { handleTrusted, onTrusted } from '../ipc.js'
import { TabManager } from './TabManager.js'
import { getStoredRememberTabNavigationHistory, loadTabPreferences } from './tabPreferences.js'
import { loadUnopenedSyncSessions, renameSessionTabs, replaceAllTabSessions } from './TabSessionStore.js'
import { getSyncedTabUrl, isDeviceTab } from './tabRoutes.js'
import { isYtDlpMediaUrl } from '../../ytDlpMediaUrl.js'
import { getSyncTabRoute } from '../../renderer/helpers/sync-sessions.js'

/**
 * @param {object} [options]
 * @param {(browserWindow: import('electron').BrowserWindow) => boolean | Promise<boolean>} [options.confirmCloseWindow]
 * @param {(manager: TabManager, count: number, action: 'close' | 'load' | 'unload') => boolean | Promise<boolean>} [options.confirmMultipleTabsAction]
 * @param {(browserWindow: import('electron').BrowserWindow) => void} [options.markWindowCloseConfirmed]
 * @param {(manager: TabManager, state: object) => void} [options.mediaSessionStateChanged]
 */
export async function setupTabsIPC(options = {}) {
  const {
    confirmCloseWindow = () => true,
    confirmMultipleTabsAction = () => true,
    markWindowCloseConfirmed = () => {},
    mediaSessionStateChanged = () => {}
  } = options

  // Load synchronous tab-lifecycle preferences before the first window exists.
  await loadTabPreferences()

  // handleTrusted and onTrusted keep frames and documents that navigated
  // elsewhere from controlling tabs. Each window controls only its own.
  const getManager = event => TabManager.getFromWebContents(event.sender)

  /**
   * Closes tabs, and the window once it has none left.
   * @param {TabManager} manager
   * @param {string[]} tabIds
   * @returns {Promise<boolean | null>} whether tabs remain, or null when the user kept the window
   */
  const closeTabs = async (manager, tabIds) => {
    if (await manager.closingTabsClosesWindow(tabIds.length) && !await confirmCloseWindow(manager.browserWindow)) return null

    let hasRemainingTabs
    try {
      hasRemainingTabs = await manager.closeTabs(tabIds)
    } catch (error) {
      // A window without tabs still closes
      if (manager.tabs.size > 0) throw error
      console.error('Failed to close tabs:', error)
      hasRemainingTabs = false
    }
    if (!hasRemainingTabs) {
      markWindowCloseConfirmed(manager.browserWindow)
      manager.browserWindow.close()
    }
    return hasRemainingTabs
  }

  onTrusted(IpcChannels.TABS_RENDERER_READY, (event) => {
    getManager(event)?.markRendererReady()
  })

  handleTrusted(IpcChannels.TABS_GET_STATE, (event) => {
    return getManager(event)?.getState() ?? null
  }, null)

  // Every window's tab URLs, so only app windows may read them
  handleTrusted(IpcChannels.TABS_GET_SYNC_SESSIONS, async (event, includeUnopened) => {
    if (!getManager(event)) return []
    const unopened = includeUnopened === true
      ? await loadUnopenedSyncSessions(
          () => Array.from(TabManager.getAll(), manager => manager.sessionId),
          await getStoredRememberTabNavigationHistory()
        )
      : []
    return [...Array.from(TabManager.getAll(), manager => manager.getSyncSession()), ...unopened]
  }, [])

  handleTrusted(IpcChannels.TABS_APPLY_SYNC_SESSIONS, async (event, sessions, tabsRead) => {
    const manager = getManager(event)
    // Sync pauses without tabs
    if (!manager || !Array.isArray(sessions) || sessions.length === 0 || !TabManager.areTabsEnabled()) return false

    let validSessions = sessions.filter(session => (
      session &&
      typeof session.sessionId === 'string' &&
      session.sessionId.length > 0 &&
      Array.isArray(session.tabs) &&
      session.tabs.length > 0 &&
      session.tabs.every(tab => tab && typeof tab.url === 'string')
    )).map(session => ({
      ...session,
      // The mobile apps have other URLs, which open the landing page here
      tabs: session.tabs.map(tab => ({ ...tab, url: `${manager.rootAppUrl}#${getSyncTabRoute(tab.url)}` }))
    }))
    if (validSessions.length === 0) return false

    // Moves that start from here on wait for `runSyncApply`
    while (TabManager.isMovingTabs) await TabManager.whenTabMovesSettled()
    if (!TabManager.areTabsEnabled() || manager.browserWindow.isDestroyed()) return false
    const liveManagers = Array.from(TabManager.getAll())
    const readTabs = new Map((Array.isArray(tabsRead)
      ? tabsRead.filter(tab => typeof tab?.id === 'string')
      : liveManagers.flatMap(liveManager => liveManager.getSyncSession().tabs)
    ).map(({ id, url }) => [id, url]))
    /** The sessions with the pages that the user opened in their tabs since then, also in tabs that move */
    const withOpenedPages = sessions => {
      const openedPages = new Map(Array.from(TabManager.getAll()).flatMap(liveManager => liveManager.getSyncSession().tabs)
        .filter(tab => readTabs.has(tab.id) && readTabs.get(tab.id) !== tab.url)
        .map(({ id, url, title, history, historyIndex }) => [id, { url, title, history, historyIndex }]))
      return sessions.map(session => session.tabs.some(tab => openedPages.has(tab.id))
        ? { ...session, updatedAt: Date.now(), tabs: session.tabs.map(tab => ({ ...tab, ...openedPages.get(tab.id) })) }
        : session)
    }
    // Those that the tabs are in, as the windows claim their new ones below
    const sessionIds = new Map(liveManagers.map(liveManager => [liveManager, liveManager.sessionId]))
    /**
     * The sessions without the IDs of tabs that play a local file. Those stay in their window, also after
     * another device moved the page that was open in one before, which then needs an ID of its own.
     * @param {typeof validSessions} sessions
     */
    const withoutHeldIds = sessions => {
      const holders = new Map(Array.from(TabManager.getAll()).flatMap(liveManager => Array.from(liveManager.tabs.values())
        .filter(isDeviceTab)
        .map(tab => [tab.id, sessionIds.get(liveManager) ?? liveManager.sessionId])))
      return sessions.map(session => {
        const ids = new Map(session.tabs
          .filter(({ id }) => holders.has(id) && holders.get(id) !== session.sessionId)
          .map(({ id }) => [id, randomUUID()]))
        return ids.size > 0 ? { ...renameSessionTabs(session, ids), updatedAt: Date.now() } : session
      })
    }
    validSessions = withoutHeldIds(validSessions)
    const remaining = new Map(validSessions.map(session => [session.sessionId, session]))
    const assignments = new Map()

    for (const liveManager of liveManagers) {
      const matching = remaining.get(liveManager.sessionId)
      if (matching) {
        assignments.set(liveManager, matching)
        remaining.delete(liveManager.sessionId)
      }
    }
    // Another device may have moved all of a window's tabs to a new one
    const syncedTabIds = new Set(validSessions.flatMap(session => session.tabs.map(tab => tab.id)))
    for (const liveManager of liveManagers) {
      if (assignments.has(liveManager)) continue
      const moved = Array.from(remaining.values()).find(session => session.tabs.some(tab => liveManager.tabs.has(tab.id)))
      if (moved && liveManager.getSyncSession().tabs.every(tab => syncedTabIds.has(tab.id) || !readTabs.has(tab.id))) {
        assignments.set(liveManager, moved)
        remaining.delete(moved.sessionId)
      }
    }
    if (!assignments.has(manager) && remaining.size > 0) {
      const first = remaining.values().next().value
      assignments.set(manager, first)
      remaining.delete(first.sessionId)
    }

    // Claim every session before the first replacement awaits, so a window
    // that opens meanwhile, such as a reopened closed window, takes none of
    // them, and no window saves its current tabs to the session it now has.
    // The other windows keep theirs, but don't save tabs that are about to move.
    for (const liveManager of liveManagers) {
      liveManager.claimSyncSession(assignments.get(liveManager)?.sessionId ?? liveManager.sessionId)
    }
    // Turning tabs off or on meanwhile waits, so every window takes its session
    return TabManager.runSyncApply(async () => {
      const assignedManagers = new Map(Array.from(assignments, ([liveManager, session]) => [session.sessionId, liveManager]))
      // Windows that got no synced session stay open, and keep the tabs that aren't in one
      const otherManagers = liveManagers.filter(liveManager => !assignments.has(liveManager))
      try {
        // First, so that all windows change or none
        if (!await replaceAllTabSessions([
          ...withOpenedPages(validSessions).map(session => {
            const liveManager = assignedManagers.get(session.sessionId)
            if (!liveManager) return session
            const { activeTabId, bounds, tabs } = liveManager.getSessionData()
            const keptTabs = tabs.filter(tab => !syncedTabIds.has(tab.id) && readTabs.get(tab.id) !== getSyncedTabUrl(tab.url))
            return {
              ...session,
              tabs: [...session.tabs, ...keptTabs],
              ...(keptTabs.some(tab => tab.id === activeTabId) && { activeTabId }),
              ...(bounds && { bounds })
            }
          }),
          ...otherManagers.map(liveManager => {
            const session = liveManager.getSessionData()
            return { sessionId: liveManager.sessionId, ...session, tabs: session.tabs.filter(tab => !syncedTabIds.has(tab.id)) }
          }).filter(session => session.tabs.length > 0)
        ])) return false

        const restoreNavigationHistory = await getStoredRememberTabNavigationHistory()
        // The user reopened a window that tabs were about to move to. The next sync finds it open
        if (Array.from(TabManager.getAll()).some(liveManager => !liveManagers.includes(liveManager) &&
          validSessions.some(session => session.sessionId === liveManager.sessionId))) return false

        // All at once, so the user can't open a page in a tab that has left one window and not reached the other
        const shownSessions = withoutHeldIds(withOpenedPages(validSessions))
        for (const session of shownSessions) {
          await assignedManagers.get(session.sessionId)
            ?.replaceFromSyncData(session, { readTabs, syncedTabIds, restoreNavigationHistory })
        }
        for (const liveManager of otherManagers) liveManager.removeTabsMovedBySync(syncedTabIds)

        // With what the user changed since the first save, and without the windows closed since then
        const openManagers = Array.from(TabManager.getAll()).filter(liveManager => !liveManager.browserWindow.isDestroyed())
        const openSessionIds = new Set([...assignedManagers.keys(), ...openManagers.map(liveManager => liveManager.sessionId)])
        return await replaceAllTabSessions([
          ...openManagers.map(liveManager => ({ sessionId: liveManager.sessionId, ...liveManager.getSessionData() }))
            .filter(session => session.tabs.length > 0),
          ...shownSessions.filter(session => !openSessionIds.has(session.sessionId))
        ])
      } finally {
        for (const liveManager of liveManagers) {
          // A failed replacement would otherwise keep holding the later windows' saves
          liveManager.releaseSyncSessionClaim()
          // What the claim held, and what a failed save left out
          if (!liveManager.browserWindow.isDestroyed()) liveManager._scheduleSessionSave()
        }
      }
    })
  }, false)

  handleTrusted(IpcChannels.TABS_CREATE, async (event, options) => {
    const manager = getManager(event)
    if (!manager) return null

    const {
      inheritFromOpener = false,
      openerTabId,
      // Never let a renderer choose the internal tab id; it is always generated.
      id,
      // Silence skipping starts from the main-owned default, not renderer input.
      skipSilence,
      // Restored tabs alone may choose their previous position.
      _preferredIndex,
      ...tabOptions
    } = options != null && typeof options === 'object' ? options : {}
    // The renderer opens pages in the current page itself while tabs are off,
    // so its requests open nothing then, also once tabs turn off meanwhile
    tabOptions.newTabOnly = true

    const resolvedOpenerTabId = typeof openerTabId === 'string'
      ? openerTabId
      : manager.presentedTabId ?? manager.activeTabId
    const tab = inheritFromOpener === true
      ? await manager.createTabWithPreferenceFromOpener(tabOptions, resolvedOpenerTabId)
      : await manager.createTabWithPreference({ ...tabOptions, openerTabId: resolvedOpenerTabId })
    if (!tab) return null

    return {
      id: tab.id,
      url: tab.url,
      route: tab.route,
      title: tab.title,
      isPinned: tab.isPinned,
      isIncognito: tab.isIncognito,
      color: tab.color
    }
  }, null)

  onTrusted(IpcChannels.TABS_ACTIVATE, (event, tabId) => {
    const manager = getManager(event)
    if (manager && typeof tabId === 'string') {
      manager.activateTab(tabId)
    }
  })

  onTrusted(IpcChannels.TABS_SET_SELECTED, (event, tabIds) => {
    const manager = getManager(event)
    if (!manager) return

    manager.selectedTabIds = Array.isArray(tabIds)
      ? Array.from(new Set(tabIds.filter(tabId => {
          return typeof tabId === 'string' && manager.tabs.has(tabId)
        })))
      : []
  })

  handleTrusted(IpcChannels.TABS_IS_ACTIVE, (event, tabId) => {
    const manager = getManager(event)
    if (!manager) return false
    return typeof tabId === 'string' ? manager.activeTabId === tabId : manager.activeTabId != null
  }, false)

  handleTrusted(IpcChannels.TABS_CLOSE, async (event, tabId) => {
    const manager = getManager(event)
    return { hasRemainingTabs: manager != null && typeof tabId === 'string' && (await closeTabs(manager, [tabId]) ?? true) }
  }, { hasRemainingTabs: false })

  handleTrusted(IpcChannels.TABS_CLOSE_MULTIPLE, async (event, tabIds) => {
    const manager = getManager(event)
    if (!manager || !Array.isArray(tabIds)) {
      return { hasRemainingTabs: false }
    }

    const closingTabIds = Array.from(new Set(
      tabIds.filter(tabId => typeof tabId === 'string' && manager.tabs.has(tabId))
    ))
    if (closingTabIds.length === 0) {
      return { hasRemainingTabs: manager.tabs.size > 0 }
    }

    return { hasRemainingTabs: await closeTabs(manager, closingTabIds) ?? true }
  }, { hasRemainingTabs: false })

  onTrusted(IpcChannels.TABS_MOVE, (event, tabId, toIndex) => {
    const manager = getManager(event)
    if (manager && typeof tabId === 'string' && typeof toIndex === 'number') {
      manager.moveTab(tabId, toIndex)
    }
  })

  onTrusted(IpcChannels.TABS_REORDER, (event, tabIds, requestId, groupChanges = null) => {
    const manager = getManager(event)
    const normalizedTabIds = Array.isArray(tabIds) ? Array.from(tabIds) : null
    const normalizedGroupChanges = groupChanges != null && typeof groupChanges === 'object' && !Array.isArray(groupChanges)
      ? new Map(Object.entries(groupChanges))
      : null
    if (
      manager &&
      normalizedTabIds?.every(tabId => typeof tabId === 'string') &&
      (requestId === null || typeof requestId === 'string') &&
      (groupChanges == null || (
        normalizedGroupChanges != null &&
        [...normalizedGroupChanges.values()].every(groupId => groupId === null || typeof groupId === 'string')
      ))
    ) {
      manager.reorderTabs(normalizedTabIds, requestId, normalizedGroupChanges)
    }
  })

  onTrusted(IpcChannels.TABS_SET_PINNED, (event, tabId, isPinned) => {
    const manager = getManager(event)
    if (manager && typeof tabId === 'string') {
      manager.setTabPinned(tabId, isPinned === true)
    }
  })

  onTrusted(IpcChannels.TABS_SET_COLOR, (event, tabId, color) => {
    const manager = getManager(event)
    if (manager && typeof tabId === 'string') {
      manager.setTabColor(tabId, color)
    }
  })

  handleTrusted(IpcChannels.TABS_CREATE_GROUP, (event, group) => {
    return getManager(event)?.createTabGroup(group) ?? null
  }, null)

  handleTrusted(IpcChannels.TABS_UPDATE_GROUP, (event, groupId, changes) => {
    const manager = getManager(event)
    return manager != null && typeof groupId === 'string'
      ? manager.updateTabGroup(groupId, changes)
      : false
  }, false)

  handleTrusted(IpcChannels.TABS_DELETE_GROUP, (event, groupId) => {
    const manager = getManager(event)
    return manager != null && typeof groupId === 'string'
      ? manager.deleteTabGroup(groupId)
      : false
  }, false)

  handleTrusted(IpcChannels.TABS_SET_GROUP, (event, tabIds, groupId) => {
    const manager = getManager(event)
    if (!manager || !Array.isArray(tabIds) || (groupId !== null && typeof groupId !== 'string')) {
      return 0
    }
    return manager.setTabsGroup(tabIds.filter(tabId => typeof tabId === 'string'), groupId)
  }, 0)

  handleTrusted(IpcChannels.TABS_UNLOAD_LEAST_RECENTLY_USED, async (event, percentage, keptTabIds) => {
    return await getManager(event)?.unloadLeastRecentlyUsedTabs(percentage, keptTabIds) ?? 0
  }, 0)

  handleTrusted(IpcChannels.TABS_RUN_ORGANIZER_ACTION, async (event, action, tabIds) => {
    const manager = getManager(event)
    if (!manager || !['close', 'load', 'unload'].includes(action) || !Array.isArray(tabIds)) {
      return { success: false, hasRemainingTabs: (manager?.tabs.size ?? 0) > 0 }
    }

    const uniqueTabIds = Array.from(new Set(tabIds.filter(tabId => (
      typeof tabId === 'string' && manager.tabs.has(tabId)
    ))))
    const actionableTabIds = action === 'load'
      ? uniqueTabIds.filter(tabId => manager.tabs.get(tabId)?.loadState === 'unloaded')
      : action === 'unload'
        ? uniqueTabIds.filter(tabId => manager.tabs.get(tabId)?.loadState !== 'unloaded')
        : uniqueTabIds
    if (actionableTabIds.length === 0) {
      return { success: true, hasRemainingTabs: manager.tabs.size > 0 }
    }
    if (!await confirmMultipleTabsAction(manager, actionableTabIds.length, action)) {
      return { success: false, hasRemainingTabs: manager.tabs.size > 0 }
    }

    if (action === 'load') {
      await manager.runBatched(() => {
        for (const tabId of actionableTabIds) manager.loadTab(tabId)
      })
      return { success: true, hasRemainingTabs: true }
    }
    if (action === 'unload') {
      await manager.unloadTabs(actionableTabIds)
      return { success: true, hasRemainingTabs: true }
    }

    const hasRemainingTabs = await closeTabs(manager, actionableTabIds)
    return { success: hasRemainingTabs !== null, hasRemainingTabs: hasRemainingTabs ?? true }
  }, { success: false, hasRemainingTabs: false })

  handleTrusted(IpcChannels.TABS_GET_MOVE_TARGETS, (event) => {
    const manager = getManager(event)
    return manager ? TabManager.listMoveTargets(manager.browserWindow.id) : []
  }, [])

  handleTrusted(IpcChannels.TABS_MOVE_TO_WINDOW, async (event, tabIds, targetWindowId) => {
    const manager = getManager(event)
    if (!manager || !Array.isArray(tabIds) || !Number.isInteger(targetWindowId)) return 0

    let moved = 0
    for (const tabId of new Set(tabIds)) {
      if (typeof tabId === 'string' && manager.tabs.has(tabId) && await TabManager.moveTabToWindow(tabId, targetWindowId, manager)) {
        moved += 1
      }
    }
    return moved
  }, 0)

  handleTrusted(IpcChannels.TABS_CAPTURE_PREVIEW, (event, tabId) => {
    const manager = getManager(event)
    return manager && typeof tabId === 'string' ? manager.previews.capture(tabId) : null
  }, null)

  handleTrusted(IpcChannels.TABS_GET_CACHED_PREVIEWS, (event, tabIds) => {
    const manager = getManager(event)
    if (!manager) {
      return {}
    }

    const validTabIds = Array.isArray(tabIds)
      ? tabIds.filter(tabId => typeof tabId === 'string' && manager.tabs.has(tabId))
      : []
    return manager.previews.getCached(validTabIds)
  }, {})

  onTrusted(IpcChannels.TABS_SET_PREVIEWS_ENABLED, (event, enabled) => {
    getManager(event)?.previews.setPreviewsEnabled(enabled === true).catch(error => {
      console.error('Failed to update tab previews:', error)
    })
  })

  onTrusted(IpcChannels.TABS_SET_PREVIEW_FILTER, (event, filter) => {
    getManager(event)?.previews.setPreviewFilter(filter)
  })

  onTrusted(IpcChannels.TABS_SET_PREVIEW_CAPTURE_PAUSED, (event, paused) => {
    getManager(event)?.previews.setCapturePaused(paused === true)
  })

  onTrusted(IpcChannels.TABS_REQUEST_PREVIEW_REFRESH, (event, options = {}) => {
    const manager = getManager(event)
    const tabId = typeof options?.tabId === 'string' ? options.tabId : null
    const tab = tabId ? manager?.tabs.get(tabId) : null
    if (!manager || !tab) {
      return
    }

    const delayMs = Number.isFinite(options.delayMs)
      ? Math.max(0, Math.min(5000, options.delayMs))
      : undefined
    manager.previews.scheduleRefresh(tab, delayMs)
  })

  handleTrusted(IpcChannels.TABS_RESTORE_CLOSED, async (event, closedTabId = null) => {
    const manager = getManager(event)
    const tab = await manager?.restoreClosedTab(typeof closedTabId === 'string' ? closedTabId : null)
    return tab
      ? { id: tab.id, url: tab.url, route: tab.route, title: tab.title, isPinned: tab.isPinned, color: tab.color }
      : null
  }, null)

  handleTrusted(IpcChannels.TABS_CLEAR_CLOSED, (event) => {
    return getManager(event)?.clearClosedTabs() ?? false
  }, false)

  onTrusted(IpcChannels.TABS_RELOAD, (event, tabId) => {
    const manager = getManager(event)
    if (manager && typeof tabId === 'string') {
      manager.reloadTab(tabId)
    }
  })

  onTrusted(IpcChannels.TABS_UPDATE_TITLE, (event, title, tabId) => {
    const manager = getManager(event)
    const tab = typeof tabId === 'string' ? manager?.tabs.get(tabId) : null
    if (manager && tab && typeof title === 'string') {
      manager.applyTabTitle(tab, title)
    }
  })

  handleTrusted(IpcChannels.TABS_UPDATE_AVATAR, async (event, avatarBytes, tabId, routePath, sourceUrl) => {
    const manager = getManager(event)
    const tab = typeof tabId === 'string' ? manager?.tabs.get(tabId) : null
    if (manager && tab && typeof routePath === 'string') {
      return await manager.previews.applyAvatar(tab, avatarBytes, routePath, sourceUrl)
    }
    return false
  }, false)

  onTrusted(IpcChannels.TABS_SET_AVATARS_ENABLED, (event, enabled) => {
    getManager(event)?.previews.setAvatarsEnabled(enabled === true).catch(error => {
      console.error('Failed to update tab avatar caching:', error)
    })
  })

  onTrusted(IpcChannels.TABS_UPDATE_ROUTE, (event, payload) => {
    const manager = getManager(event)
    if (
      manager &&
      typeof payload?.tabId === 'string' &&
      typeof payload?.route?.path === 'string' &&
      (payload.url == null || typeof payload.url === 'string')
    ) {
      manager.updateTabRoute(payload.tabId, payload.route, payload.url)
    }
  })

  onTrusted(IpcChannels.TABS_UPDATE_NAV_HISTORY, (event, payload) => {
    const manager = getManager(event)
    if (manager && typeof payload?.tabId === 'string') {
      manager.updateTabNavigationHistory(
        payload.tabId,
        payload.history,
        payload.historyIndex,
        payload.persistHistory
      )
    }
  })

  onTrusted(IpcChannels.TABS_SET_TAB_BAR_SCROLL, (event, position) => {
    const manager = getManager(event)
    if (manager && typeof position === 'number') {
      manager.tabBarScrollPosition = position
    }
  })

  onTrusted(IpcChannels.TABS_SET_CONTEXT_MENU_TAB, (event, payload) => {
    const manager = getManager(event)
    if (!manager) return

    manager.contextMenuTabId = typeof payload?.tabId === 'string' && manager.tabs.has(payload.tabId)
      ? payload.tabId
      : null
    manager.contextMenuSelectedTabIds = Array.isArray(payload?.selectedTabIds)
      ? Array.from(new Set(payload.selectedTabIds.filter(tabId => {
          return typeof tabId === 'string' && manager.tabs.has(tabId)
        })))
      : []
    if (
      manager.contextMenuTabId &&
      !manager.contextMenuSelectedTabIds.includes(manager.contextMenuTabId)
    ) {
      manager.contextMenuSelectedTabIds = [manager.contextMenuTabId]
    }
    // Only copied to the clipboard, so any web address will do
    manager.contextMenuPlatformLinks = new Map(manager.contextMenuSelectedTabIds.flatMap(tabId => {
      const url = Object.hasOwn(payload?.platformLinks ?? {}, tabId) ? payload.platformLinks[tabId] : null
      return isYtDlpMediaUrl(url) ? [[tabId, url]] : []
    }))
    manager.contextMenuSurface = ['tab', 'tabBar', 'tabGroup', 'content', 'subscriptionFeedTab'].includes(payload?.surface)
      ? payload.surface
      : payload?.isTabBar === true ? 'tabBar' : 'content'
    manager.contextMenuTabGroupId = manager.contextMenuSurface === 'tabGroup' &&
      typeof payload?.groupId === 'string' && manager.tabGroups.has(payload.groupId)
      ? payload.groupId
      : null
    manager.contextMenuSubscriptionFeedTab = manager.contextMenuSurface === 'subscriptionFeedTab' &&
      ['videos', 'shorts', 'live', 'posts', 'all', 'feeds', 'platforms'].includes(payload?.feedTab)
      ? payload.feedTab
      : null
    manager.contextMenuSubscriptionNewFeedTab = manager.contextMenuSubscriptionFeedTab !== null &&
      payload?.isNewFeedTab === true
    manager.contextMenuSubscriptionFeedHasNewContent = manager.contextMenuSubscriptionFeedTab !== null &&
      payload?.hasNewContent === true
    manager.contextMenuTabBarVertical = payload?.verticalLayout === true
  })

  onTrusted(IpcChannels.TABS_SET_PLAYBACK_STATE, (event, playbackState, tabId) => {
    const manager = getManager(event)
    const tab = typeof tabId === 'string' ? manager?.tabs.get(tabId) : null
    if (manager && tab && typeof playbackState === 'string') {
      manager.setTabPlaybackState(tabId, playbackState)
    }
  })

  onTrusted(IpcChannels.TABS_SET_MEDIA_SESSION_STATE, (event, state) => {
    const manager = getManager(event)
    if (manager && state && typeof state === 'object') {
      mediaSessionStateChanged(manager, state)
    }
  })

  onTrusted(IpcChannels.TABS_SET_SKIP_SILENCE, (event, enabled, tabId) => {
    const manager = getManager(event)
    const tab = typeof tabId === 'string' ? manager?.tabs.get(tabId) : null
    const skipSilence = enabled === true
    if (manager && tab && tab.skipSilence !== skipSilence) {
      tab.skipSilence = skipSilence
      manager._broadcastStateUpdate()
      manager._scheduleSessionSave()
    }
  })

  onTrusted(IpcChannels.TABS_SET_LOADING, (event, isLoading, tabId) => {
    const manager = getManager(event)
    if (manager && typeof tabId === 'string') {
      manager.setTabLoading(tabId, isLoading === true)
    }
  })

  onTrusted(IpcChannels.TABS_MOUNT_READY, (event, payload) => {
    const manager = getManager(event)
    if (manager && typeof payload?.tabId === 'string' && Number.isInteger(payload?.mountRevision)) {
      manager.markTabMounted(payload.tabId, payload.mountRevision)
    }
  })

  onTrusted(IpcChannels.TABS_MOUNT_FAILED, (event, payload) => {
    const manager = getManager(event)
    if (manager && typeof payload?.tabId === 'string' && Number.isInteger(payload?.mountRevision)) {
      manager.markTabMountFailed(payload.tabId, payload.mountRevision)
    }
  })

  onTrusted(IpcChannels.TABS_PRESENTED, (event, payload) => {
    const manager = getManager(event)
    if (manager && typeof payload?.tabId === 'string' && Number.isInteger(payload?.selectionRevision)) {
      manager.markTabPresented(payload.tabId, payload.selectionRevision)
    }
  })

  handleTrusted(IpcChannels.TABS_REQUEST_PICTURE_IN_PICTURE, async (event, tabId, enabled) => {
    const manager = getManager(event)
    if (
      !manager ||
      typeof tabId !== 'string' ||
      typeof enabled !== 'boolean' ||
      !manager.tabs.has(tabId) ||
      manager._deferredCloseTabIds.has(tabId) ||
      manager._deferredUnloadTabIds.has(tabId)
    ) {
      return false
    }

    return manager.browserWindow.webContents.executeJavaScript(`
      (async () => {
        const root = Array.from(document.querySelectorAll('.tabContent[data-tab-id]'))
          .find(element => element.dataset.tabId === ${JSON.stringify(tabId)})
        const detachedPlayer = Array.from(document.querySelectorAll('.ftVideoPlayer[data-tab-id]'))
          .find(element => element.dataset.tabId === ${JSON.stringify(tabId)})
        const target = root?.querySelector('video.player') ?? detachedPlayer?.querySelector('video.player')
        if (!target?.ui?.getControls) return false

        // The request may arrive after the user changed the PiP state, e.g. a
        // close requested on focus after "Back to tab" already closed it.
        // Toggling then would reopen the window.
        const enabled = ${JSON.stringify(enabled)}
        if ((document.pictureInPictureElement === target) === enabled) return true

        if (enabled && document.pictureInPictureElement) {
          try { await document.exitPictureInPicture() } catch {}
        }

        target.ui.getControls().togglePiP()
        return true
      })()
    `, true)
  }, false)

  handleTrusted(IpcChannels.TABS_REQUEST_FULLSCREEN, (event, tabId) => {
    const manager = getManager(event)
    if (!manager || typeof tabId !== 'string' || !manager.tabs.has(tabId)) {
      return false
    }

    return manager.browserWindow.webContents.executeJavaScript(`
      Array.from(document.querySelectorAll('.tabContent[data-tab-id]'))
        .find(element => element.dataset.tabId === ${JSON.stringify(tabId)})
        ?.querySelector('video.player')
        ?.ui?.getControls?.().toggleFullScreen()
    `, true)
  }, false)
}
