import { getCapacitorTabService } from '../tabs/CapacitorTabService'
import { getSyncTabRoute } from '../helpers/sync-sessions'

/**
 * The app's own tabs. Electron's main process owns the tabs of every window
 * and sends their state to the store; Capacitor keeps them in
 * CapacitorTabService. The web build has none, so its methods do nothing.
 *
 * Methods that change several tabs at once, groups, colors and the tab
 * organizer exist only in Electron and do nothing elsewhere.
 *
 * @typedef {object} TabsPlatform
 * @property {(listener: (state: object) => void) => () => void} onStateUpdated
 * @property {() => Promise<object | null>} getState `null` when the store keeps its own state
 * @property {(options: { route?: string, url?: string, title?: string, isPinned?: boolean, makeActive?: boolean, isIncognito?: boolean }) => Promise<unknown>} create
 *   resolves to the new tab or its ID, or `null` when no tab was opened
 * @property {(tabId: string) => void} activate
 * @property {(tabIds: string[]) => boolean} setSelected whether the platform keeps a tab selection
 * @property {(tabId: string) => Promise<boolean>} close whether tabs remain open
 * @property {(tabIds: string[]) => Promise<boolean>} closeMultiple whether tabs remain open
 * @property {(tabId: string) => Promise<object | null>} duplicate
 * @property {(tabId: string, toIndex: number) => void} move
 * @property {(tabIds: string[], groupChanges: Record<string, string | null> | null) => string | null} reorder
 *   the ID of the request that the new tab state confirms, or `null` when the platform cannot reorder tabs
 * @property {(tabId: string, isPinned: boolean) => void} setPinned
 * @property {(tabId: string, color: string | null) => void} setColor
 * @property {(closedTabId: string | null) => Promise<unknown>} restoreClosed resolves to `null` when nothing was restored
 * @property {() => Promise<boolean>} clearClosed
 * @property {(group: object) => Promise<object | null>} createGroup
 * @property {(groupId: string, changes: object) => Promise<boolean>} updateGroup
 * @property {(groupId: string) => Promise<boolean>} deleteGroup
 * @property {(tabIds: string[], groupId: string | null) => Promise<number>} setGroup the number of tabs moved
 * @property {(action: string, tabIds: string[]) => Promise<{ success: boolean, hasRemainingTabs: boolean }>} runOrganizerAction
 * @property {(tabId: string) => unknown} reload
 * @property {(value: boolean, tabId: string) => void} setSkipSilence
 * @property {(session: { tabs: { url: string, title?: string, isPinned?: boolean }[] }) => Promise<boolean>} openSyncedSession
 *   opens the tabs of another device's session, and resolves to whether it did
 */

/** @type {TabsPlatform} */
const none = {
  onStateUpdated: () => () => {},
  getState: async () => null,
  create: async () => null,
  activate: () => {},
  setSelected: () => false,
  close: async () => false,
  closeMultiple: async () => false,
  duplicate: async () => null,
  move: () => {},
  reorder: () => null,
  setPinned: () => {},
  setColor: () => {},
  restoreClosed: async () => null,
  clearClosed: async () => false,
  createGroup: async () => null,
  updateGroup: async () => false,
  deleteGroup: async () => false,
  setGroup: async () => 0,
  runOrganizerAction: async () => ({ success: false, hasRemainingTabs: true }),
  reload: () => {},
  setSkipSilence: () => {},
  openSyncedSession: async () => false,
}

/** @type {TabsPlatform} */
const capacitor = {
  ...none,
  create: options => getCapacitorTabService().createTab(options.route, options.title ?? '', options.makeActive !== false, {
    incognito: options.isIncognito === true,
  }),
  activate: tabId => { getCapacitorTabService().activateTab(tabId) },
  async close(tabId) {
    // Closing the last tab replaces it with a landing tab
    await getCapacitorTabService().closeTab(tabId)
    return true
  },
  restoreClosed: closedTabId => getCapacitorTabService().restoreClosedTab(closedTabId),
  clearClosed: async () => getCapacitorTabService().clearClosedTabs(),
  reload: tabId => getCapacitorTabService().reloadTab(tabId),
  openSyncedSession: session => getCapacitorTabService().openSyncedSession(session),
}

/** @type {TabsPlatform} */
const electron = {
  onStateUpdated: listener => window.ftElectron.tabs.onStateUpdated(listener),
  getState: () => window.ftElectron.tabs.getState(),
  create: options => window.ftElectron.tabs.create(options),
  activate: tabId => window.ftElectron.tabs.activate(tabId),
  setSelected(tabIds) {
    window.ftElectron.tabs.setSelected(tabIds)
    return true
  },
  async close(tabId) {
    const result = await window.ftElectron.tabs.close(tabId)
    return result?.hasRemainingTabs ?? false
  },
  async closeMultiple(tabIds) {
    try {
      const result = await window.ftElectron.tabs.closeMultiple(tabIds)
      return result?.hasRemainingTabs ?? false
    } catch (error) {
      console.error('Failed to close tabs:', error)
      return true
    }
  },
  duplicate: tabId => window.ftElectron.tabs.duplicate(tabId),
  move: (tabId, toIndex) => window.ftElectron.tabs.move(tabId, toIndex),
  reorder(tabIds, groupChanges) {
    const requestId = window.crypto.randomUUID()
    window.ftElectron.tabs.reorder(tabIds, requestId, groupChanges)
    return requestId
  },
  setPinned: (tabId, isPinned) => window.ftElectron.tabs.setPinned(tabId, isPinned),
  setColor: (tabId, color) => window.ftElectron.tabs.setColor(tabId, color),
  restoreClosed: closedTabId => window.ftElectron.tabs.restoreClosed(closedTabId),
  clearClosed: () => window.ftElectron.tabs.clearClosed(),
  createGroup: group => window.ftElectron.tabs.createGroup(group),
  updateGroup: (groupId, changes) => window.ftElectron.tabs.updateGroup(groupId, changes),
  deleteGroup: groupId => window.ftElectron.tabs.deleteGroup(groupId),
  setGroup: (tabIds, groupId) => window.ftElectron.tabs.setGroup(tabIds, groupId),
  runOrganizerAction: (action, tabIds) => window.ftElectron.tabs.runOrganizerAction(action, tabIds),
  reload: tabId => window.ftElectron.tabs.reload(tabId),
  setSkipSilence: (value, tabId) => window.ftElectron?.tabs?.setSkipSilence?.(value, tabId),
  async openSyncedSession(session) {
    for (const [index, tab] of session.tabs.entries()) {
      // Without tabs, which may turn off meanwhile, the rest have nowhere to open
      if (!await window.ftElectron.tabs.create({
        route: getSyncTabRoute(tab.url),
        title: tab.title ?? '',
        isPinned: tab.isPinned === true,
        makeActive: index === session.tabs.length - 1,
      })) return false
    }
    return true
  },
}

export const tabs = process.env.IS_ELECTRON ? electron : process.env.IS_CAPACITOR ? capacitor : none
