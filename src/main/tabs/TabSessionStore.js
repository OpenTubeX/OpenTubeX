/**
 * TabSessionStore - Persists tab session data for restore on restart.
 *
 * Each BrowserWindow owns its own session record keyed by a stable
 * per-window session id, so that launching with multiple windows open
 * (e.g. Ctrl+Q on a multi-window session) restores every window.
 */
import { randomUUID } from 'node:crypto'

import { toSyncedSession } from './tabRoutes.js'
import * as baseHandlers from '../../datastores/handlers/base.js'

/**
 * @typedef {object} TabSessionBounds
 * @property {number} x
 * @property {number} y
 * @property {number} width
 * @property {number} height
 * @property {boolean} [maximized]
 * @property {boolean} [fullScreen]
 */

/**
 * @typedef {object} TabSessionData
 * @property {Array<{id: string, url: string, title: string, avatarFileName?: string | null, avatarSourceUrl?: string, isPinned?: boolean, color?: string | null, isUnloaded?: boolean, previewFileName?: string | null, previewCapturedAt?: number, previewFilter?: string, history?: object[], historyIndex?: number}>} tabs
 * @property {string} activeTabId
 * @property {string | null} [syncedActiveTabId] the tab that was active before one that other devices don't get
 * @property {TabSessionBounds} [bounds]
 * @property {number} [updatedAt]
 */

/**
 * @typedef {TabSessionData & { sessionId: string }} PersistedTabSession
 */

/**
 * Load all persisted tab sessions (one per window).
 * @returns {Promise<PersistedTabSession[]>}
 */
export async function loadAllTabSessions() {
  try {
    return await baseHandlers.tabSession.loadAll()
  } catch (err) {
    console.error('Failed to load tab sessions:', err)
  }
  return []
}

/**
 * The saved sessions without an open window, as tab sync sends them. Synced
 * sessions beyond this device's windows wait here for the next start, and so
 * do those whose windows are still opening. Rejects when they can't be read, as
 * missing sessions would count as closed.
 * @param {() => Iterable<string>} getOpenSessionIds
 * @param {boolean} rememberHistory whether the setting keeps the tabs' history, which older saved sessions may still have
 */
export async function loadUnopenedSyncSessions(getOpenSessionIds, rememberHistory) {
  const sessions = await baseHandlers.tabSession.loadAll()
  const openSessionIds = new Set(getOpenSessionIds())
  return sessions
    .filter(({ sessionId, tabs }) => !openSessionIds.has(sessionId) && Array.isArray(tabs))
    // Window bounds and preview files stay on this device
    .map(({ sessionId, updatedAt, activeTabId, syncedActiveTabId, groups, tabs }) => toSyncedSession({
      sessionId,
      updatedAt,
      activeTabId,
      syncedActiveTabId,
      groups: groups ?? [],
      isUnopened: true,
      tabs: tabs.map(({
        previewFileName, previewCapturedAt, previewFilter, avatarFileName, avatarSourceUrl, skipSilence, history, historyIndex, ...tab
      }) => rememberHistory && history !== undefined ? { ...tab, history, historyIndex } : tab)
    }))
}

/**
 * Save a single window's tab session to the tab session datastore.
 * @param {string} sessionId
 * @param {TabSessionData} sessionData
 * @returns {Promise<boolean>} whether the write succeeded
 */
export async function saveTabSession(sessionId, sessionData) {
  try {
    await baseHandlers.tabSession.save(sessionId, sessionData)
    return true
  } catch (err) {
    console.error('Failed to save tab session:', err)
    return false
  }
}

/**
 * Clear a single window's saved tab session.
 * @param {string} sessionId
 * @returns {Promise<void>}
 */
export async function clearTabSession(sessionId) {
  try {
    await baseHandlers.tabSession.clear(sessionId)
  } catch (err) {
    console.error('Failed to clear tab session:', err)
  }
}

/**
 * Clear all saved tab sessions.
 * @returns {Promise<void>}
 */
export async function clearAllTabSessions() {
  try {
    await baseHandlers.tabSession.clearAll()
  } catch (err) {
    console.error('Failed to clear all tab sessions:', err)
  }
}

/**
 * Replace every persisted session with a synced, device-independent snapshot.
 * Window bounds and preview cache references are intentionally local-only.
 * The sessions replace the saved ones in one transaction, so a failed write
 * keeps the previously saved sessions.
 * @param {PersistedTabSession[]} sessions
 * @returns {Promise<boolean>} whether the sessions were written
 */
export async function replaceAllTabSessions(sessions) {
  try {
    await baseHandlers.tabSession.replaceAll(sessions)
    return true
  } catch (err) {
    console.error('Failed to replace tab sessions:', err)
    return false
  }
}

/**
 * Gives the tabs of a session other ids, and everything in it that names them.
 * @template {{ tabs: Array<{ id?: string, placementOpenerTabId?: string | null }>, activeTabId?: string, syncedActiveTabId?: string | null }} T
 * @param {T} session
 * @param {Map<string | undefined, string>} ids the new ids by the old ones, which other tabs keep
 * @returns {T}
 */
export function renameSessionTabs(session, ids) {
  const known = new Set(session.tabs.map(tab => tab.id))
  return {
    ...session,
    tabs: session.tabs.map(tab => ({
      ...tab,
      id: ids.get(tab.id) ?? tab.id,
      ...(typeof tab.placementOpenerTabId === 'string' && {
        placementOpenerTabId: ids.get(tab.placementOpenerTabId) ?? (known.has(tab.placementOpenerTabId) ? tab.placementOpenerTabId : null)
      })
    })),
    ...(typeof session.activeTabId === 'string' && { activeTabId: ids.get(session.activeTabId) ?? session.activeTabId }),
    ...(typeof session.syncedActiveTabId === 'string' && { syncedActiveTabId: ids.get(session.syncedActiveTabId) ?? session.syncedActiveTabId })
  }
}

/**
 * Copies a session under new tab ids and without its session id, for a window
 * whose session another open window already has. Tab ids must be unique across
 * windows, as moving a tab finds its window by the tab id.
 * @template {{ sessionId?: string, tabs: Array<{ id?: string, placementOpenerTabId?: string | null }>, activeTabId?: string, syncedActiveTabId?: string | null }} T
 * @param {T} session
 * @returns {Omit<T, 'sessionId'>}
 */
export function copyTabSessionWithNewIds({ sessionId: _sessionId, ...session }) {
  return renameSessionTabs(session, new Map(session.tabs.map(tab => [tab.id, randomUUID()])))
}
