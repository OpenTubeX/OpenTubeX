import { shallowReactive } from 'vue'
import { getTabPageIcon } from '../../tabs/tabPageIcon'
import { DEFAULT_VIDEO_ZOOM } from '../../helpers/player/videoZoom'
import { sanitizeVideoRotation } from '../../helpers/player/videoRotation'
import { DEFAULT_VOLUME_BOOST } from '../../helpers/player/volumeBoost'
import { reconcilePendingTabOrder } from '../../tabs/pendingTabOrder'
import { isPlayerRoutePath } from '../../tabs/playerDockDestination'
import { tabs as platformTabs } from '../../platform/tabs'
import { cloneRoute, normalizeRoute } from '../../tabs/routes'
import { normalizeTabBarPosition } from '../../constants/tabBarPosition'

const MAX_LOGICAL_HISTORY_ENTRIES = 100
const NAV_HISTORY_DISPLAY_LIMIT = 15
const HALF_NAV_HISTORY_DISPLAY_LIMIT = Math.trunc(NAV_HISTORY_DISPLAY_LIMIT / 2)

// Playback positions by tab, which change on every time update. Keeping them
// out of the state lets Watch set them without a mutation.
// Unit tests run this module without Vue
const watchTimestampsByTabId = typeof shallowReactive === 'function' ? shallowReactive(Object.create(null)) : Object.create(null)

/**
 * @param {string} tabId
 * @param {number | null} value
 */
export function setWatchTimestamp(tabId, value) {
  if (!tabId) return
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    watchTimestampsByTabId[tabId] = value
  } else {
    delete watchTimestampsByTabId[tabId]
  }
}

const state = {
  tabs: [],
  groups: [],
  closedTabs: [],
  pendingTabOrder: null,
  pendingTabOrderRequestId: null,
  /** @type {Record<string, string | null> | null} */
  pendingTabGroupChanges: null,
  activeTabId: null,
  selectedTabIds: [],
  presentedTabId: null,
  mainPresentedTabId: null,
  selectionRevision: 0,
  transitionRevision: 0,
  transitionTargetTabId: null,
  containerIds: [],
  tabBarScrollPosition: 0,
  videoZoomByTabId: {},
  volumeBoostByTabId: {},
  monoAudioByTabId: {},
  lightsOffByTabId: {},
  hideVideoByTabId: {},
  // Kept for the video they were set for, so the next video in the tab starts without them.
  /** @type {Record<string, { videoId: string, value: boolean }>} */
  mirrorVideoByTabId: {},
  /** @type {Record<string, { videoId: string, value: number }>} */
  videoRotationByTabId: {},
  musicModeByTabId: {},
  /**
   * The playlist set to Music Mode that each tab plays, and whether it still
   * plays in it, as the player's toggle changes only this until the tab leaves
   * the playlist and returns to its own choice. A profile switch clears the ID,
   * see `forgetMusicModePlaylists`.
   * @type {Record<string, { playlistId: string | null, enabled: boolean }>}
   */
  musicModePlaylistByTabId: {},
  skipSilenceByTabId: {}
}

const getters = {
  // The TV layout has no tab bar to reach other tabs with. The setting keeps
  // its mobile name, but desktop turns tabs off with it too. The web build uses
  // the browser's tabs, so it ignores a setting that a backup brought.
  getTabsEnabled: (_state, getters) => !getters.getTvLayout && (!process.env.IS_NATIVE || getters.getEnableMobileTabs !== false),
  // Where desktop shows its tab bar, or null without one
  getShownTabBarPosition: (_state, getters) => process.env.IS_ELECTRON && getters.getTabsEnabled
    ? normalizeTabBarPosition(getters.getTabBarPosition)
    : null,
  // The web build opens links in browser tabs, which cannot keep the history out
  // Like in browsers, desktop opens tabs from "Open in a New Tab" behind the
  // current one unless the user chose to switch to them.
  getOpenNewTabsInBackground: (_state, getters) => !!process.env.IS_ELECTRON && !getters.getSwitchToNewTabs,
  getIncognitoTabsEnabled: (_state, getters) => process.env.IS_NATIVE && getters.getTabsEnabled,
  getTabLightsOff: (state) => (tabId) => state.lightsOffByTabId[tabId] ?? false,
  getTabHideVideo: (state) => (tabId) => state.hideVideoByTabId[tabId] ?? false,
  getTabMirrorVideo: (state) => (tabId, videoId) => {
    const mirror = state.mirrorVideoByTabId[tabId]
    return mirror?.videoId === videoId && mirror.value
  },
  getTabVideoRotation: (state) => (tabId, videoId) => {
    const rotation = state.videoRotationByTabId[tabId]
    return rotation?.videoId === videoId ? rotation.value : 0
  },
  getTabMusicMode: (state) => (tabId) => state.musicModePlaylistByTabId[tabId]?.enabled ?? state.musicModeByTabId[tabId] ?? false,
  getTabs: (state) => state.tabs,
  getTabGroups: (state) => state.groups,
  getClosedTabs: (state) => state.closedTabs,
  getActiveTabId: (state) => state.activeTabId,
  getTabsById: (state) => new Map(state.tabs.map(tab => [tab.id, tab])),
  getActiveTab: (state, getters) => getters.getTabsById.get(state.activeTabId) ?? null,
  getSelectedTabIds: (state) => state.selectedTabIds,
  getPresentedTabId: (state) => state.presentedTabId,
  getPresentedTab: (state, getters) => getters.getTabsById.get(state.presentedTabId) ?? null,
  getTabById: (_state, getters) => (tabId) => getters.getTabsById.get(tabId) ?? null,
  // Incognito tabs keep watch and search history and recommendation signals to themselves
  getTabIncognito: (_state, getters) => (tabId) => tabId != null && getters.getTabsById.get(tabId)?.isIncognito === true,
  getTabCount: (state) => state.tabs.length,
  getTabContainerIds: (state) => state.containerIds,
  getTabBarScrollPosition: (state) => state.tabBarScrollPosition,
  getCurrentWatchTimestamp: (state) => watchTimestampsByTabId[state.activeTabId] ?? null,
  getWatchTimestamp: () => (tabId) => watchTimestampsByTabId[tabId] ?? null,
  getTabVideoZoom: (state) => (tabId) => state.videoZoomByTabId[tabId] ?? DEFAULT_VIDEO_ZOOM,
  getTabVolumeBoost: (state) => (tabId) => state.volumeBoostByTabId[tabId] ?? DEFAULT_VOLUME_BOOST,
  getTabMonoAudio: (state) => (tabId) => state.monoAudioByTabId[tabId] ?? false,
  getTabSkipSilence: (state) => (tabId) => state.skipSilenceByTabId[tabId] ?? false,
  getTabHistoryState: (state) => (tabId) => {
    const tab = state.tabs.find(candidate => candidate.id === tabId)
    if (!tab) {
      return { canGoBack: false, canGoForward: false, options: [] }
    }

    const historyLength = tab.history.length
    let end
    if (tab.historyIndex < HALF_NAV_HISTORY_DISPLAY_LIMIT) {
      end = Math.min(historyLength - 1, NAV_HISTORY_DISPLAY_LIMIT - 1)
    } else if (historyLength - tab.historyIndex < HALF_NAV_HISTORY_DISPLAY_LIMIT + 1) {
      end = historyLength - 1
    } else {
      end = tab.historyIndex + HALF_NAV_HISTORY_DISPLAY_LIMIT
    }

    const options = []
    for (let index = end; index >= Math.max(0, end + 1 - NAV_HISTORY_DISPLAY_LIMIT); index--) {
      const entry = tab.history[index]
      options.push({
        label: entry.title || entry.route.fullPath,
        value: index - tab.historyIndex,
        active: index === tab.historyIndex,
        icon: getTabPageIcon(entry)
      })
    }

    return {
      canGoBack: tab.historyIndex > 0,
      canGoForward: tab.historyIndex < historyLength - 1,
      options
    }
  }
}

const mutations = {
  setTabsState(state, payload = {}) {
    const previousTabsById = new Map(state.tabs.map(tab => [tab.id, tab]))
    const incomingTabs = Array.isArray(payload.tabs) ? payload.tabs : []
    const incomingIds = new Set(incomingTabs.map(tab => tab.id))

    const containerIds = state.containerIds.filter(tabId => incomingIds.has(tabId))
    const containerIdSet = new Set(containerIds)
    for (const tab of incomingTabs) {
      if (!containerIdSet.has(tab.id)) {
        containerIds.push(tab.id)
        containerIdSet.add(tab.id)
      }
    }
    state.containerIds = reuseEqualSnapshot(state.containerIds, containerIds)

    const reconciledTabs = incomingTabs.map(tab => reconcileTab(previousTabsById.get(tab.id), tab))
    const pendingOrderAcknowledged = payload.reorderRequestId === state.pendingTabOrderRequestId
    const reconciledOrder = reconcilePendingTabOrder(
      reconciledTabs,
      state.pendingTabOrder,
      pendingOrderAcknowledged
    )
    if (reconciledOrder.pendingTabOrder == null) {
      state.pendingTabGroupChanges = null
    }
    state.tabs = reuseEqualSnapshot(state.tabs, applyTabGroupChanges(reconciledOrder.tabs, state.pendingTabGroupChanges))
    state.groups = reconcileSnapshotList(state.groups, payload.groups)
    state.closedTabs = reconcileSnapshotList(state.closedTabs, payload.closedTabs)
    state.pendingTabOrder = reconciledOrder.pendingTabOrder
    if (reconciledOrder.pendingTabOrder == null) {
      state.pendingTabOrderRequestId = null
    }
    for (const tab of incomingTabs) {
      state.skipSilenceByTabId[tab.id] = tab.skipSilence === true
    }
    // Keep the array when nothing was removed, so the tab bar does not re-render.
    state.selectedTabIds = reuseEqualSnapshot(state.selectedTabIds, state.selectedTabIds.filter(tabId => incomingIds.has(tabId)))
    state.activeTabId = payload.activeTabId ?? null
    state.mainPresentedTabId = payload.presentedTabId ?? null
    state.selectionRevision = Number.isInteger(payload.selectionRevision)
      ? payload.selectionRevision
      : state.selectionRevision

    if (payload.tabBarScrollPosition != null) {
      state.tabBarScrollPosition = payload.tabBarScrollPosition
    }

    for (const tabId of Object.keys(watchTimestampsByTabId)) {
      if (!incomingIds.has(tabId)) {
        delete watchTimestampsByTabId[tabId]
      }
    }
    for (const tabId of Object.keys(state.videoZoomByTabId)) {
      if (tabId !== 'web' && !incomingIds.has(tabId)) {
        delete state.videoZoomByTabId[tabId]
      }
    }
    for (const tabId of Object.keys(state.volumeBoostByTabId)) {
      if (tabId !== 'web' && !incomingIds.has(tabId)) {
        delete state.volumeBoostByTabId[tabId]
      }
    }
    for (const tabId of Object.keys(state.monoAudioByTabId)) {
      if (tabId !== 'web' && !incomingIds.has(tabId)) {
        delete state.monoAudioByTabId[tabId]
      }
    }
    for (const tabId of Object.keys(state.lightsOffByTabId)) {
      if (tabId !== 'web' && !incomingIds.has(tabId)) {
        delete state.lightsOffByTabId[tabId]
      }
    }
    for (const tabId of Object.keys(state.hideVideoByTabId)) {
      if (tabId !== 'web' && !incomingIds.has(tabId)) {
        delete state.hideVideoByTabId[tabId]
      }
    }
    for (const tabId of Object.keys(state.mirrorVideoByTabId)) {
      if (tabId !== 'web' && !incomingIds.has(tabId)) {
        delete state.mirrorVideoByTabId[tabId]
      }
    }
    for (const tabId of Object.keys(state.videoRotationByTabId)) {
      if (tabId !== 'web' && !incomingIds.has(tabId)) {
        delete state.videoRotationByTabId[tabId]
      }
    }
    for (const tabId of Object.keys(state.skipSilenceByTabId)) {
      if (tabId !== 'web' && !incomingIds.has(tabId)) {
        delete state.skipSilenceByTabId[tabId]
      }
    }
    for (const tabId of Object.keys(state.musicModeByTabId)) {
      if (tabId !== 'web' && !incomingIds.has(tabId)) {
        delete state.musicModeByTabId[tabId]
      }
    }
    for (const tabId of Object.keys(state.musicModePlaylistByTabId)) {
      if (tabId !== 'web' && !incomingIds.has(tabId)) {
        delete state.musicModePlaylistByTabId[tabId]
      }
    }
  },

  setPresentedTab(state, tabId) {
    state.presentedTabId = tabId
  },

  setSelectedTabIds(state, tabIds) {
    const existingIds = new Set(state.tabs.map(tab => tab.id))
    state.selectedTabIds = Array.from(new Set(tabIds.filter(tabId => existingIds.has(tabId))))
  },

  reorderTabsOptimistically(state, { tabIds, requestId, groupChanges = null }) {
    const tabsById = new Map(state.tabs.map(tab => [tab.id, tab]))
    if (
      tabIds.length !== state.tabs.length ||
      new Set(tabIds).size !== tabIds.length ||
      !tabIds.every(tabId => tabsById.has(tabId))
    ) {
      return
    }

    state.pendingTabOrder = [...tabIds]
    state.pendingTabOrderRequestId = requestId
    // Earlier group changes stay until main acknowledges this newer order
    state.pendingTabGroupChanges = groupChanges == null
      ? state.pendingTabGroupChanges
      : { ...state.pendingTabGroupChanges, ...groupChanges }
    state.tabs = applyTabGroupChanges(tabIds.map(tabId => tabsById.get(tabId)), groupChanges)
  },

  setTabTransition(state, { revision, tabId }) {
    state.transitionRevision = revision
    state.transitionTargetTabId = tabId
  },

  setTabNavigation(state, { tabId, route, history, historyIndex }) {
    const tab = state.tabs.find(candidate => candidate.id === tabId)
    if (!tab) {
      return
    }

    tab.route = normalizeRoute(route)
    tab.history = history.map(normalizeHistoryEntry).slice(-MAX_LOGICAL_HISTORY_ENTRIES)
    tab.historyIndex = Math.max(0, Math.min(historyIndex, tab.history.length - 1))
  },

  prepareTabReloadRoute(state, { tabId, route }) {
    const tab = state.tabs.find(candidate => candidate.id === tabId)
    if (!tab) {
      return
    }

    tab.pendingReloadRoute = normalizeRoute(route)
    const entry = tab.history[tab.historyIndex]
    if (entry) {
      entry.route = cloneRoute(tab.pendingReloadRoute)
    }
  },

  applyPendingReloadRoute(state, tabId) {
    const tab = state.tabs.find(candidate => candidate.id === tabId)
    if (tab?.pendingReloadRoute) {
      tab.route = tab.pendingReloadRoute
      tab.pendingReloadRoute = null
    }
  },

  setHistoryEntryScroll(state, { tabId, historyIndex, scroll }) {
    const tab = state.tabs.find(candidate => candidate.id === tabId)
    const entry = tab?.history[historyIndex]
    if (entry) {
      entry.scroll = normalizeScroll(scroll)
    }
  },

  setTabContentTitle(state, {
    tabId,
    title,
    skipHistoryEntry = false,
    resolveHistoryEntry = true
  }) {
    const tab = state.tabs.find(candidate => candidate.id === tabId)
    if (!tab) {
      return
    }

    tab.contentTitle = title
    if (skipHistoryEntry) {
      return
    }
    const entry = tab.history[tab.historyIndex]
    if (entry) {
      if (resolveHistoryEntry) {
        entry.titlePending = false
      }
      const resolvedTitle = title || entry.route.fullPath
      // A caller can provide a title it already knows before a dynamic page
      // finishes loading. Do not replace that useful history label with the
      // route placeholder while the page is mounting.
      if (resolvedTitle !== entry.route.fullPath || entry.title === entry.route.fullPath) {
        entry.title = resolvedTitle
      }
    }
  },

  setCurrentWatchTimestamp(state, payload) {
    const tabId = typeof payload === 'object' ? payload.tabId : state.activeTabId
    const value = typeof payload === 'object' ? payload.value : payload
    setWatchTimestamp(tabId, value)
  },

  setTabVideoZoom(state, { tabId, value }) {
    state.videoZoomByTabId[tabId] = value
  },

  setTabVolumeBoost(state, { tabId, value }) {
    state.volumeBoostByTabId[tabId] = value
  },

  clearTabVolumeBoosts(state) {
    state.volumeBoostByTabId = {}
  },

  setTabMonoAudio(state, { tabId, value }) {
    state.monoAudioByTabId[tabId] = value === true
  },

  clearTabMonoAudio(state) {
    state.monoAudioByTabId = {}
  },

  setTabLightsOff(state, { tabId, value }) {
    state.lightsOffByTabId[tabId] = value === true
  },

  setTabHideVideo(state, { tabId, value }) {
    state.hideVideoByTabId[tabId] = value === true
  },

  setTabMirrorVideo(state, { tabId, videoId, value }) {
    state.mirrorVideoByTabId[tabId] = { videoId, value: value === true }
  },

  setTabVideoRotation(state, { tabId, videoId, value }) {
    state.videoRotationByTabId[tabId] = { videoId, value: sanitizeVideoRotation(value) }
  },

  setTabMusicMode(state, { tabId, value }) {
    const playlist = state.musicModePlaylistByTabId[tabId]
    if (playlist) {
      playlist.enabled = value === true
    } else {
      state.musicModeByTabId[tabId] = value === true
    }
  },

  /**
   * Set for each video a tab starts, so that a playlist set to Music Mode plays
   * in it, and the tab returns to its own choice after the playlist.
   * @param {any} state
   * @param {{ tabId: string, playlist: { _id: string, musicMode?: boolean } | null | undefined }} payload the user playlist the video plays from
   */
  setTabMusicModePlaylist(state, { tabId, playlist }) {
    if (playlist?.musicMode !== true) {
      delete state.musicModePlaylistByTabId[tabId]
    } else if (state.musicModePlaylistByTabId[tabId]?.playlistId !== playlist._id) {
      state.musicModePlaylistByTabId[tabId] = { playlistId: playlist._id, enabled: true }
    }
  },

  /**
   * Another profile's playlists can have the same IDs, such as its Favorites,
   * and don't take over the choice. What plays keeps its mode.
   */
  forgetMusicModePlaylists(state) {
    for (const playlist of Object.values(state.musicModePlaylistByTabId)) playlist.playlistId = null
  },

  /**
   * Ends the playlist's Music Mode when a player page closes. While the tab
   * still shows a player page, such as after a reload or for the playlist's
   * next entry on the other page, that page sets its own.
   */
  endTabMusicModePlaylist(state, tabId) {
    const tab = state.tabs.find(tab => tab.id === tabId)
    if (!tab || !isPlayerRoutePath(tab.route.path)) delete state.musicModePlaylistByTabId[tabId]
  },

  setTabSkipSilence(state, { tabId, value }) {
    state.skipSilenceByTabId[tabId] = value === true
  },

  clearTabSkipSilence(state) {
    for (const tabId of Object.keys(state.skipSilenceByTabId)) {
      state.skipSilenceByTabId[tabId] = false
    }
  }
}

const actions = {
  async initializeTabs({ commit, state }) {
    const applyState = (tabState) => {
      commit('setTabsState', tabState)
      // Caches kept by other modules for closed tabs are no longer reachable.
      commit('pruneTabCaches', new Set(state.tabs.map(tab => tab.id)))
    }
    const removeStateListener = platformTabs.onStateUpdated(applyState)
    const tabState = await platformTabs.getState()
    if (tabState) {
      applyState(tabState)
    }

    return () => {
      removeStateListener()
    }
  },

  updateTabSkipSilence({ commit }, { tabId, value }) {
    commit('setTabSkipSilence', { tabId, value })
    platformTabs.setSkipSilence(value, tabId)
  },

  clearTabSkipSilence({ commit, state }) {
    commit('clearTabSkipSilence')
    for (const tab of state.tabs) {
      platformTabs.setSkipSilence(false, tab.id)
    }
  },

  async createTab({ rootGetters }, options = {}) {
    return await platformTabs.create(options.route || options.url
      ? options
      : { ...options, route: '/' + rootGetters.getLandingPage })
  },

  activateTab(_context, tabId) {
    platformTabs.activate(tabId)
  },

  setTabSelection({ commit }, tabIds) {
    if (platformTabs.setSelected(tabIds)) commit('setSelectedTabIds', tabIds)
  },

  async closeTab(_context, tabId) {
    return await platformTabs.close(tabId)
  },

  async closeTabs(_context, tabIds) {
    return await platformTabs.closeMultiple(tabIds)
  },

  async closeActiveTab({ state, dispatch }) {
    return state.activeTabId ? await dispatch('closeTab', state.activeTabId) : false
  },

  async duplicateTab(_context, tabId) {
    return await platformTabs.duplicate(tabId)
  },

  moveTab(_context, { tabId, toIndex }) {
    platformTabs.move(tabId, toIndex)
  },

  /**
   * @param {object} context
   * @param {Function} context.commit
   * @param {{tabIds: string[], groupChanges?: Record<string, string | null> | null}} payload
   */
  reorderTabs({ commit }, { tabIds, groupChanges = null }) {
    // The platform confirms the request only after this synchronous commit.
    const requestId = platformTabs.reorder(tabIds, groupChanges)
    if (requestId) commit('reorderTabsOptimistically', { tabIds, requestId, groupChanges })
  },

  setTabPinned(_context, { tabId, isPinned }) {
    platformTabs.setPinned(tabId, isPinned)
  },

  setTabColor(_context, { tabId, color }) {
    platformTabs.setColor(tabId, color)
  },

  async restoreClosedTab(_context, closedTabId = null) {
    return await platformTabs.restoreClosed(closedTabId)
  },

  async clearClosedTabs() {
    return await platformTabs.clearClosed()
  },

  async createTabGroup(_context, group) {
    return await platformTabs.createGroup(group)
  },

  async updateTabGroup(_context, { groupId, changes }) {
    return await platformTabs.updateGroup(groupId, changes)
  },

  async deleteTabGroup(_context, groupId) {
    return await platformTabs.deleteGroup(groupId)
  },

  async setTabsGroup(_context, { tabIds, groupId }) {
    return await platformTabs.setGroup(tabIds, groupId)
  },

  async runTabOrganizerAction(_context, { action, tabIds }) {
    return await platformTabs.runOrganizerAction(action, tabIds)
  },

  reloadTab(_context, tabId) {
    if (tabId) return platformTabs.reload(tabId)
  },

  reloadActiveTab({ state, dispatch }) {
    if (state.activeTabId) {
      dispatch('reloadTab', state.activeTabId)
    }
  },

  nextTab({ state, dispatch }) {
    if (state.tabs.length <= 1) return
    const currentIndex = state.tabs.findIndex(tab => tab.id === state.activeTabId)
    dispatch('activateTab', state.tabs[(currentIndex + 1) % state.tabs.length].id)
  },

  prevTab({ state, dispatch }) {
    if (state.tabs.length <= 1) return
    const currentIndex = state.tabs.findIndex(tab => tab.id === state.activeTabId)
    dispatch('activateTab', state.tabs[(currentIndex - 1 + state.tabs.length) % state.tabs.length].id)
  }
}

// Snapshots contain plain serializable data. Keep existing references when IPC
// supplies equal values so unrelated metadata does not invalidate Vue consumers.
function equalSnapshot(left, right) {
  if (left === right) return true
  if (left == null || right == null || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  const keys = Object.keys(right)
  return Object.keys(left).length === keys.length && keys.every(key => (
    Object.hasOwn(left, key) && equalSnapshot(left[key], right[key])
  ))
}

function reuseEqualSnapshot(previous, incoming) {
  return equalSnapshot(previous, incoming) ? previous : incoming
}

function reconcileSnapshotList(previous, incoming) {
  const previousById = new Map(previous.map(item => [item.id, item]))
  const items = (Array.isArray(incoming) ? incoming : []).map(item => (
    reuseEqualSnapshot(previousById.get(item.id), item)
  ))
  return reuseEqualSnapshot(previous, items)
}

/**
 * Show tabs dropped into or out of a group there until main confirms it.
 * @param {Array<{id: string, groupId?: string | null}>} tabs
 * @param {Record<string, string | null> | null} groupChanges
 */
function applyTabGroupChanges(tabs, groupChanges) {
  if (groupChanges == null) return tabs
  return tabs.map(tab => Object.hasOwn(groupChanges, tab.id) && tab.groupId !== groupChanges[tab.id]
    ? { ...tab, groupId: groupChanges[tab.id] }
    : tab)
}

function reconcileTab(previous, incoming) {
  if (!previous) {
    return createRuntimeTab(incoming, normalizeRoute(incoming.route ?? routeFromUrl(incoming.url)))
  }

  let history = previous.history
  let historyIndex = previous.historyIndex
  let route = previous.route
  let pendingReloadRoute = previous.pendingReloadRoute
  let contentTitle = previous.contentTitle

  // Ordinary incoming routes echo renderer-owned navigation and can be stale.
  // A sync revision explicitly hands authority to the remote session instead.
  if (
    Number.isInteger(incoming.syncedNavigationRevision) &&
    incoming.syncedNavigationRevision !== previous.syncedNavigationRevision
  ) {
    const incomingRoute = normalizeRoute(incoming.route ?? routeFromUrl(incoming.url))
    const title = incoming.title || incomingRoute.fullPath
    const restored = restoredHistoryState(incoming, incomingRoute, title)
    history = restored.history
    historyIndex = restored.historyIndex
    route = incomingRoute
    pendingReloadRoute = null
    contentTitle = title
  }
  // Unloading keeps the history: an unloaded tab still goes back and forward
  // once it loads again, as it does after restoring a session.

  const next = {
    ...previous,
    ...incoming,
    route,
    history,
    historyIndex,
    pendingReloadRoute,
    contentTitle,
    refreshKey: incoming.refreshKey ?? previous.refreshKey ?? 0
  }
  // Main leaves the avatar out of updates that did not change it; null clears it.
  if (incoming.avatarUrl === undefined && previous.avatarUrl !== undefined) {
    next.avatarUrl = previous.avatarUrl
  }

  return reuseEqualSnapshot(previous, next)
}

function createRuntimeTab(incoming, route) {
  const title = incoming.title || route.fullPath
  return {
    ...incoming,
    route,
    ...restoredHistoryState(incoming, route, title),
    pendingReloadRoute: null,
    contentTitle: title,
    refreshKey: incoming.refreshKey ?? 0
  }
}

/**
 * Seed a new runtime tab's back/forward history from a persisted history
 * (restored tab sessions), falling back to a single entry for the current
 * route. The tab's live route and title stay authoritative for the current
 * entry, as persisted history can lag slightly behind them.
 */
function restoredHistoryState(incoming, route, title) {
  if (!Array.isArray(incoming.history) || incoming.history.length === 0) {
    return {
      history: [{ route: cloneRoute(route), title, scroll: { left: 0, top: 0 } }],
      historyIndex: 0
    }
  }

  const history = incoming.history.map(normalizeHistoryEntry)
  const historyIndex = Number.isInteger(incoming.historyIndex)
    ? Math.max(0, Math.min(incoming.historyIndex, history.length - 1))
    : history.length - 1

  const currentEntry = history[historyIndex]
  if (currentEntry.route.fullPath !== route.fullPath) {
    currentEntry.route = cloneRoute(route)
  }
  if (title) {
    currentEntry.title = title
  }

  return { history, historyIndex }
}

function normalizeHistoryEntry(entry) {
  return {
    route: cloneRoute(entry?.route),
    title: typeof entry?.title === 'string' ? entry.title : entry?.route?.fullPath || '/',
    titlePending: entry?.titlePending === true,
    scroll: normalizeScroll(entry?.scroll)
  }
}

function normalizeScroll(scroll) {
  return {
    left: Number.isFinite(scroll?.left) ? scroll.left : 0,
    top: Number.isFinite(scroll?.top) ? scroll.top : 0
  }
}

function searchParamsToQuery(searchParams) {
  const query = {}
  for (const [key, value] of searchParams) {
    if (key in query) {
      const existing = query[key]
      query[key] = Array.isArray(existing) ? [...existing, value] : [existing, value]
    } else {
      query[key] = value
    }
  }
  return query
}

function routeFromUrl(url) {
  try {
    const parsed = new URL(url)
    const hashRoute = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash
    const routeUrl = new URL(hashRoute || '/', parsed.origin)
    // Like Vue Router, leave out bare keys such as `a` in `?a&b=1`
    const search = routeUrl.search.slice(1).split('&').filter(part => part.includes('=')).join('&')
    return normalizeRoute({
      path: routeUrl.pathname,
      query: searchParamsToQuery(new URLSearchParams(search)),
      hash: routeUrl.hash
    })
  } catch {
    return normalizeRoute({ path: '/' })
  }
}

export default {
  state,
  getters,
  mutations,
  actions
}
