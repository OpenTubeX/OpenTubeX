import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import { IpcChannels } from '../../src/constants.js'
import { loadModules } from '../helpers/load-module.mjs'

// Tab IPC only answers OpenTubeX pages
const APP_FRAME = { url: 'app://bundle/index.html' }
const BrowserWindow = {}
const ipcMain = {}
const nativeImage = {}
const settings = { _findOne: async () => null }
const tabSession = {
  saved: null,
  cleared: [],
  async save(id, data) { this.saved = structuredClone(data) },
  async clear(id) { this.cleared.push(id) },
  all: [],
  async loadAll() { return structuredClone(this.all) },
  async replaceAll(sessions) { this.all = structuredClone(sessions) },
}
const [{ TabManager }, { setupTabsIPC }, { getRouteFromUrl }] = await loadModules([
  'src/main/tabs/TabManager.js',
  'src/main/tabs/tabIpc.js',
  'src/main/tabs/tabRoutes.js',
], { app: { getName: () => 'OpenTubeX' }, BrowserWindow, ipcMain, nativeImage }, { modules: { 'src/datastores/handlers/base.js': { settings, tabSession } } })

function createManager(t, sessionId, windowId = 1) {
  const window = new EventEmitter()
  window.id = windowId
  window.webContents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    setWindowOpenHandler() {},
    send() {}
  })
  window.setTitle = () => {}
  window.getBounds = () => ({ x: 0, y: 0, width: 1200, height: 800 })
  window.getNormalBounds = window.getBounds
  window.isDestroyed = () => false
  window.isMaximized = () => false
  window.isFullScreen = () => false
  const manager = new TabManager(window, 'app://bundle/index.html', sessionId)
  manager.previews.previewsEnabled = false
  t.after(() => {
    window.isDestroyed = () => true
    window.emit('closed')
  })
  return manager
}

async function setupIpc(t, managers, options = {}) {
  const handlers = new Map()
  ipcMain.on = ipcMain.handle = (channel, handler) => {
    assert.equal(handlers.has(channel), false, 'register each channel once')
    handlers.set(channel, handler)
  }
  BrowserWindow.fromWebContents = sender => managers
    .find(manager => manager.browserWindow.webContents === sender)?.browserWindow
  t.after(() => {
    delete ipcMain.on
    delete ipcMain.handle
    delete BrowserWindow.fromWebContents
  })
  await setupTabsIPC(options)
  return handlers
}

function session(count) {
  return {
    tabs: Array.from({ length: count }, (_, index) => ({
      id: `tab-${index}`,
      url: 'app://bundle/index.html#/history',
      title: `History ${index}`,
      isUnloaded: false
    })),
    activeTabId: `tab-${count - 1}`
  }
}

test('closed window snapshots restore tab state and groups without a disk save', async t => {
  const manager = createManager(t)
  const saved = session(3)
  saved.tabs[0].isPinned = true
  saved.tabs[1].isUnloaded = true
  saved.tabs[1].color = 'blue'
  saved.tabs[1].skipSilence = true
  saved.groups = [{ id: 'research', name: 'Research', color: 'blue' }]
  saved.tabs[1].groupId = 'research'
  await manager.restoreFromData(saved, { restoreTabLoadState: true })
  const snapshot = structuredClone(manager.getSessionDataForWindowClose())
  assert.equal(snapshot.sessionId, manager.sessionId)
  assert.deepEqual(snapshot.bounds, { x: 0, y: 0, width: 1200, height: 800, maximized: false, fullScreen: false })
  const reopened = createManager(t, snapshot.sessionId)
  await reopened.restoreFromData(snapshot, { restoreTabLoadState: true })
  const restored = reopened.getSessionData()
  assert.deepEqual(restored.tabs, snapshot.tabs)
  assert.deepEqual(restored.groups, snapshot.groups)
  assert.equal(restored.activeTabId, snapshot.activeTabId)
  assert.equal(reopened.sessionId, manager.sessionId)
})

for (const count of [1, 3]) {
  test(`closing all ${count} tabs retains the complete window snapshot`, async t => {
    const manager = createManager(t)
    await manager.restoreFromData(session(count), { restoreTabLoadState: true })
    const before = structuredClone(manager.getSessionDataForWindowClose())
    await manager.closeTabs([...manager.tabs.keys()])
    assert.equal(manager.tabs.size, 0)
    assert.deepEqual(manager.getSessionDataForWindowClose(), before)
  })
}

test('failed closed-window restoration cleans up without deleting its persisted session', async t => {
  const manager = createManager(t, 'closed-window-session')
  manager.createTab({ route: '/history' })
  tabSession.cleared = []
  await manager.clearSession({ preservePersistedSession: true })
  assert.deepEqual(tabSession.cleared, [])

  tabSession.saved = null
  await manager._saveSession()
  assert.equal(tabSession.saved, null)
})

test('foreground tabs become selected before their content mounts', async t => {
  const manager = createManager(t)
  const original = manager.createTab({ route: '/history' })
  presentActive(manager)

  const tab = await manager.createTabWithPreference({ route: '/subscriptions', makeActive: true })
  assert.equal(tab.loadState, 'mounting')
  assert.equal(manager.activeTabId, tab.id)
  assert.equal(manager.presentedTabId, original.id, 'keeps the previous content until the new content is ready')

  manager.markTabMounted(tab.id, tab.mountRevision)
  manager.markTabPresented(tab.id, manager.selectionRevision)
  assert.equal(manager.presentedTabId, tab.id)
})

test('reopening a closed tab while its replacement mounts reopens that tab', async t => {
  const manager = createManager(t)
  const earlier = manager.createTab({ route: '/history' })
  presentActive(manager)
  const closing = manager.createTab({ route: '/post/closing' })
  presentActive(manager)
  const replacement = manager.createTab({ route: '/subscriptions', makeActive: false })
  manager.closeTab(earlier.id)

  // The closed tab stays presented until its replacement presents
  manager.closeTab(closing.id)
  assert.equal(manager.activeTabId, replacement.id)
  assert.equal(manager.presentedTabId, closing.id)

  const restored = await manager.restoreClosedTab()
  assert.equal(restored.id, closing.id)
  assert.equal(manager.activeTabId, closing.id)
  assert.deepEqual([...manager.tabs.keys()], [closing.id, replacement.id])
  assert.equal(manager.getState().tabs.find(tab => tab.id === closing.id).isActivatable, true)
  presentActive(manager)
  assert.deepEqual([...manager.tabs.keys()], [closing.id, replacement.id])
  assert.deepEqual(manager.closedTabs.map(tab => tab.url), [earlier.url])
})

test('reopening while a close waits keeps close order, eligibility and deferred unloads', async t => {
  const manager = createManager(t)
  const first = manager.createTab({ route: '/history' })
  presentActive(manager)
  const replacement = manager.createTab({ route: '/subscriptions', makeActive: false })
  const next = manager.createTab({ route: '/trending', makeActive: false })

  // A tab closed after the waiting one is reopened first
  manager.closeTab(first.id)
  assert.equal(manager.canRestoreClosedTab(), true)
  manager.closeTab(replacement.id)
  assert.equal(manager.presentedTabId, first.id)
  const reopened = await manager.restoreClosedTab()
  assert.equal(reopened.url, replacement.url)
  assert.notEqual(reopened.id, replacement.id)
  assert.equal(manager.tabs.has(first.id), true)
  const restored = await manager.restoreClosedTab()
  assert.equal(restored.id, first.id)
  presentActive(manager)
  assert.equal(manager.tabs.has(next.id), true)

  // An incognito tab cannot come back while it waits either
  const incognito = manager.createTab({ route: '/post/incognito', isIncognito: true })
  presentActive(manager)
  manager.closeTab(incognito.id)
  assert.equal(manager.presentedTabId, incognito.id)
  assert.equal(manager.canRestoreClosedTab(), false)
  assert.equal(await manager.restoreClosedTab(), null)
  manager.closeTab(next.id)
  assert.equal((await manager.restoreClosedTab()).url, next.url)
  presentActive(manager)
  assert.equal(manager.tabs.has(incognito.id), false)

  // A tab whose unload also waits comes back loaded
  const unloading = manager.createTab({ route: '/post/unloading' })
  presentActive(manager)
  assert.equal(await manager.unloadTab(unloading.id), true)
  manager.closeTab(unloading.id)
  assert.equal((await manager.restoreClosedTab()).id, unloading.id)
  assert.equal(manager.activeTabId, unloading.id)
  presentActive(manager)
  assert.notEqual(manager.tabs.get(unloading.id).loadState, 'unloaded')

  // So does one whose unload was still capturing its preview
  const unload = manager.unloadTab(unloading.id)
  manager.closeTab(unloading.id)
  assert.equal((await manager.restoreClosedTab()).id, unloading.id)
  assert.equal(await unload, false)
  assert.equal(manager.activeTabId, unloading.id)
  presentActive(manager)
  assert.notEqual(manager.tabs.get(unloading.id).loadState, 'unloaded')
})

test('a tab that comes back is not unloaded by an unload that was still capturing its preview', async t => {
  t.after(() => TabManager.setTabsSetting('enableMobileTabs', true))
  for (const [comeBack, message] of [
    [() => {
      TabManager.setTabsSetting('enableMobileTabs', false)
      TabManager.setTabsSetting('enableMobileTabs', true)
    }, 'after turning tabs off and on'],
    [(manager, { id }) => {
      manager.detachTabForTransfer(id)
      manager.createTab({ id, route: '/subscriptions', makeActive: false })
    }, 'after moving to another window and back'],
    [async (manager, { id }) => {
      const synced = manager.getSyncSession()
      await manager.replaceFromSyncData({ ...synced, tabs: synced.tabs.filter(tab => tab.id !== id) })
      await manager.replaceFromSyncData(synced)
    }, 'after a sync removed it and another brought it back'],
  ]) {
    const manager = createManager(t)
    const other = manager.createTab({ route: '/history' })
    const tab = manager.createTab({ route: '/subscriptions' })
    presentActive(manager)
    const capture = Promise.withResolvers()
    t.mock.method(manager.previews, 'refresh', () => capture.promise)
    const unload = manager.unloadTab(tab.id)
    manager.activateTab(other.id)
    await comeBack(manager, tab)
    manager.activateTab(tab.id)
    presentActive(manager)

    capture.resolve()
    assert.equal(await unload, false, message)
    assert.equal(manager.activeTabId, tab.id, message)
    presentActive(manager)
    assert.notEqual(manager.tabs.get(tab.id).loadState, 'unloaded', message)
  }
})

test('slow foreground tab mounts cannot steal a newer selection', async t => {
  const manager = createManager(t)
  const original = manager.createTab({ route: '/history' })
  presentActive(manager)
  const first = await manager.createTabWithPreference({ route: '/subscriptions', makeActive: true })
  const second = await manager.createTabWithPreference({ route: '/stats', makeActive: true })
  assert.equal(manager.activeTabId, second.id)

  manager.markTabMounted(second.id, second.mountRevision)
  manager.markTabMounted(first.id, first.mountRevision)
  assert.equal(manager.activeTabId, second.id)

  const third = await manager.createTabWithPreference({ route: '/playlists', makeActive: true })
  manager.activateTab(original.id)
  manager.markTabMounted(third.id, third.mountRevision)
  assert.equal(manager.activeTabId, original.id)
})

test('background tab creation and mounting preserve the selected tab', async t => {
  const manager = createManager(t)
  const original = manager.createTab({ route: '/history' })
  presentActive(manager)
  const tab = await manager.createTabWithPreference({ route: '/subscriptions', makeActive: false })
  assert.equal(manager.activeTabId, original.id)
  manager.markTabMounted(tab.id, tab.mountRevision)
  assert.equal(manager.activeTabId, original.id)
})

test('restoring many tabs serializes only one initial renderer snapshot', async t => {
  const manager = createManager(t)
  const getState = manager.getState.bind(manager)
  let serializedTabs = 0
  manager.getState = (...args) => {
    const state = getState(...args)
    serializedTabs += state.tabs.length
    return state
  }
  await manager.restoreFromData(session(100), { restoreTabLoadState: true })
  assert.equal(serializedTabs, 100)
})

for (const persistence of ['disk', 'sync']) {
  test(`restarting from ${persistence} while the selected video loads preserves background video load state`, async t => {
    const manager = createManager(t)
    const saved = session(4)
    saved.tabs[0].url = 'app://bundle/index.html#/watch/background'
    saved.tabs[2].url = 'app://bundle/index.html#/watch/unloaded'
    saved.tabs[2].isUnloaded = true
    saved.tabs[3].url = 'app://bundle/index.html#/watch/selected'
    await manager.restoreFromData(saved, { restoreTabLoadState: true })
    await manager._saveSession()
    const snapshot = persistence === 'disk' ? tabSession.saved : manager.getSyncSession()
    assert.deepEqual(snapshot.tabs.map(tab => tab.isUnloaded), [false, false, true, false])
    const restarted = createManager(t)
    await restarted.restoreFromData(snapshot, { restoreTabLoadState: true })
    restarted.setTabLoading('tab-3', true)
    restarted.setTabLoading('tab-3', false)
    restarted.setTabPlaybackState('tab-3', 'playing')
    await new Promise(setImmediate)
    assert.notEqual(restarted.tabs.get('tab-0').loadState, 'unloaded')
    assert.equal(restarted.tabs.get('tab-2').loadState, 'unloaded')
  })
}

for (const action of ['unload', 'load', 'reload']) {
  test(`${action} overrides a deferred startup video's saved load state`, async t => {
    const manager = createManager(t)
    const saved = session(2)
    for (const tab of saved.tabs) tab.url = `app://bundle/index.html#/watch/${tab.id}`
    await manager.restoreFromData(saved, { restoreTabLoadState: true })
    if (action === 'unload') {
      assert.equal(await manager.unloadTab('tab-0'), true)
    } else {
      if (action === 'load') manager.loadTab('tab-0')
      else manager.reloadTab('tab-0')
      const tab = manager.tabs.get('tab-0')
      manager.markTabMountFailed(tab.id, tab.mountRevision)
    }
    manager.setTabLoading('tab-1', true)
    manager.setTabLoading('tab-1', false)
    await new Promise(setImmediate)
    assert.equal(manager.tabs.get('tab-0').loadState, 'unloaded')
    await manager._saveSession()
    assert.equal(tabSession.saved.tabs[0].isUnloaded, true)
    assert.equal(manager.getSyncSession().tabs[0].isUnloaded, true)
  })
}

async function tick(t, milliseconds = 50) {
  t.mock.timers.tick(milliseconds)
  await new Promise(setImmediate)
}

function presentActive(manager) {
  const tab = manager.tabs.get(manager.activeTabId)
  manager.markTabMounted(tab.id, tab.mountRevision)
  manager.markTabPresented(tab.id, manager.selectionRevision)
}

test('loads background pages one at a time after presentation and mount acknowledgement', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const manager = createManager(t)
  await manager.restoreFromData(session(4), { restoreTabLoadState: true })
  await tick(t, 1000)
  assert.equal(manager.tabs.get('tab-0').mountDeferred, true)
  presentActive(manager)
  await tick(t)
  assert.equal(manager.tabs.get('tab-0').mountDeferred, false)
  assert.equal(manager.tabs.get('tab-1').mountDeferred, true)
  await tick(t, 1000)
  assert.equal(manager.tabs.get('tab-1').mountDeferred, true, 'waits for slow mount')
  manager.markTabMounted('tab-0', 1)
  await tick(t, 0)
  await tick(t)
  assert.equal(manager.tabs.get('tab-1').mountDeferred, false)
  manager.markTabMountFailed('tab-1', 1)
  await tick(t, 0)
  await tick(t)
  assert.equal(manager.tabs.get('tab-2').mountDeferred, false, 'continues after failure')
  manager.markTabMounted('tab-2', 1)
  await tick(t, 0)
  assert.equal(manager._startupMountQueue.size, 0)
})

test('selecting or reloading a queued tab bypasses the startup queue', async t => {
  const manager = createManager(t)
  await manager.restoreFromData(session(4), { loadInactiveTabs: true })
  manager.activateTab('tab-2')
  assert.equal(manager.tabs.get('tab-2').mountDeferred, false)
  assert.equal(manager.activeTabId, 'tab-2')
  assert.equal(manager._startupMountQueue.has('tab-2'), false)
  manager.reloadTab('tab-1')
  assert.equal(manager.tabs.get('tab-1').mountDeferred, false)
  assert.equal(manager._startupMountQueue.has('tab-1'), false)
})

test('skips tabs unloaded while queued and preserves originally unloaded tabs', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const manager = createManager(t)
  const saved = session(4)
  saved.tabs[1].isUnloaded = true
  await manager.restoreFromData(saved, { restoreTabLoadState: true })
  await manager.unloadTab('tab-0')
  presentActive(manager)
  await tick(t)
  assert.equal(manager.tabs.get('tab-0').loadState, 'unloaded')
  assert.equal(manager.tabs.get('tab-1').loadState, 'unloaded')
  assert.equal(manager.tabs.get('tab-2').mountDeferred, false)
  assert.deepEqual(manager.getSyncSession().tabs.map(tab => tab.isUnloaded), [true, true, false, false])
})

test('unloading a background tab during its mount releases the next queued tab', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const manager = createManager(t)
  await manager.restoreFromData(session(3), { restoreTabLoadState: true })
  presentActive(manager)
  await tick(t)
  assert.equal(manager.tabs.get('tab-0').mountDeferred, false)
  await manager.unloadTab('tab-0')
  await tick(t, 0)
  await tick(t)
  assert.equal(manager.tabs.get('tab-1').mountDeferred, false)
})

test('a missing selected tab falls back to a tab that can mount immediately', async t => {
  const manager = createManager(t)
  const saved = session(4)
  saved.activeTabId = 'missing'
  await manager.restoreFromData(saved, { restoreTabLoadState: true })
  assert.equal(manager.activeTabId, 'tab-0')
  assert.equal(manager.tabs.get('tab-0').mountDeferred, false)
})

test('a stalled mount cannot block the rest of the session forever', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const manager = createManager(t)
  await manager.restoreFromData(session(3), { restoreTabLoadState: true })
  presentActive(manager)
  await tick(t)
  await tick(t, 8000)
  await tick(t)
  assert.equal(manager.tabs.get('tab-1').mountDeferred, false)
})

test('closing the window cancels pending background mounts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const manager = createManager(t)
  await manager.restoreFromData(session(3), { loadInactiveTabs: true })
  presentActive(manager)
  manager.browserWindow.isDestroyed = () => true
  manager.browserWindow.emit('closed')
  await tick(t, 10_000)
  assert.equal(manager.tabs.get('tab-0').mountDeferred, true)
  assert.equal(manager._pendingTabMountWaiters.size, 0)
})

for (const existingLanding of [false, true]) {
  test(`landing-page startup ${existingLanding ? 'reuses an existing tab' : 'adds a tab'} and unloads every other tab`, async t => {
    const manager = createManager(t)
    t.mock.method(TabManager, 'getStoredLandingRoute', async () => '/subscriptions')
    const saved = session(3)
    saved.tabs[0].title = ''
    if (existingLanding) {
      saved.tabs[1].url = 'app://bundle/index.html#/subscriptions'
      saved.tabs[1].isUnloaded = true
      saved.tabs[1].isPinned = true
    }
    await manager.restoreFromData(saved, { loadLandingPage: true })
    const tabs = [...manager.tabs.values()]
    assert.equal(tabs.length, existingLanding ? 3 : 4)
    const active = manager.tabs.get(manager.activeTabId)
    assert.equal(getRouteFromUrl(active.url).path, '/subscriptions')
    assert.equal(active.loadState, 'mounting')
    if (existingLanding) {
      assert.equal(active.id, 'tab-1')
      assert.equal(active.isPinned, true)
    }
    assert.ok(tabs.filter(tab => tab !== active).every(tab => tab.loadState === 'unloaded'))
    presentActive(manager)
    assert.equal(manager._startupMountQueue.size, 0)
    assert.deepEqual(saved.tabs.map(tab => tab.id), ['tab-0', 'tab-1', 'tab-2'])
  })
}

test('landing-page startup selects only the first matching tab', async t => {
  const manager = createManager(t)
  t.mock.method(TabManager, 'getStoredLandingRoute', async () => '/history')
  await manager.restoreFromData(session(3), { loadLandingPage: true })
  assert.equal(manager.activeTabId, 'tab-0')
  assert.equal(manager.tabs.size, 3)
  assert.deepEqual([...manager.tabs.values()].map(tab => tab.loadState), ['mounting', 'unloaded', 'unloaded'])
})

test('group icons are validated, updated and restored from session metadata', t => {
  const manager = createManager(t)
  const group = manager.createTabGroup({ name: 'Research', icon: 'bookmark' })
  assert.equal(group.icon, 'bookmark')
  assert.equal(manager.updateTabGroup(group.id, { icon: 'flask' }), true)
  assert.equal(manager.tabGroups.get(group.id).icon, 'flask')
  manager._restoreTabGroups([...manager.tabGroups.values()])
  assert.equal(manager.tabGroups.get(group.id).icon, 'flask')
  manager.updateTabGroup(group.id, { icon: '../invalid.svg' })
  assert.equal(manager.tabGroups.get(group.id).icon, 'layer-group')
})

test('tab groups keep their tabs together and unpinned', async t => {
  const manager = createManager(t)
  await manager.restoreFromData(session(5), { restoreTabLoadState: true })
  const ids = () => [...manager.tabs.keys()]
  const groupOf = tabId => manager.tabs.get(tabId).groupId
  const group = manager.createTabGroup({ name: 'Research' })

  // Tabs joining a group gather at its end, and grouped tabs are never pinned
  manager.setTabPinned('tab-4', true)
  manager.setTabsGroup(['tab-1', 'tab-3'], group.id)
  manager.setTabsGroup(['tab-4'], group.id)
  assert.deepEqual(ids(), ['tab-0', 'tab-1', 'tab-3', 'tab-4', 'tab-2'])
  assert.equal(manager.tabs.get('tab-4').isPinned, false)

  // Links from a grouped tab join its group
  const link = await manager.createTabWithPreferenceFromOpener({ route: '/home', makeActive: false, openPosition: 'end' }, 'tab-1')
  assert.equal(link.groupId, group.id)
  assert.deepEqual(ids(), ['tab-0', 'tab-1', 'tab-3', 'tab-4', link.id, 'tab-2'])

  // Dropping tabs into or out of a group regroups only unpinned tabs
  manager.reorderTabs(['tab-0', 'tab-1', 'tab-2', 'tab-3', 'tab-4', link.id], null, new Map([['tab-2', group.id], [link.id, null]]))
  assert.deepEqual(ids(), ['tab-0', 'tab-1', 'tab-2', 'tab-3', 'tab-4', link.id])
  assert.equal(groupOf('tab-2'), group.id)
  assert.equal(groupOf(link.id), null)

  // Tabs moved to an edge leave the group, even next to another of its tabs
  manager.moveTab('tab-0', 10)
  manager.moveTab('tab-2', 0)
  assert.deepEqual(ids(), ['tab-2', 'tab-1', 'tab-3', 'tab-4', link.id, 'tab-0'])
  assert.equal(groupOf('tab-2'), null)
  assert.equal(groupOf('tab-1'), group.id)
  // Pinned tabs leave the group
  manager.setTabPinned('tab-3', true)
  assert.equal(groupOf('tab-3'), null)
  assert.equal(groupOf('tab-4'), group.id)

  // Saved sessions with scattered or pinned group tabs are gathered once
  const scattered = createManager(t, undefined, 2)
  await scattered.restoreFromData({
    ...session(4),
    groups: [{ id: 'saved', name: 'Saved' }],
    tabs: session(4).tabs.map((tab, index) => ({ ...tab, groupId: index % 2 === 0 ? 'saved' : null, isPinned: index === 0 }))
  })
  assert.deepEqual([...scattered.tabs.keys()], ['tab-0', 'tab-1', 'tab-2', 'tab-3'])
  assert.deepEqual([...scattered.tabs.values()].map(tab => tab.groupId), [null, null, 'saved', null])
})

test('a transferred tab joins its group without moving other tabs until the transfer commits', async t => {
  const source = createManager(t, undefined, 1)
  const target = createManager(t, undefined, 2)
  await source.restoreFromData(session(2), { restoreTabLoadState: true })
  await target.restoreFromData({ ...session(2), tabs: session(2).tabs.map(tab => ({ ...tab, id: `target-${tab.id}` })), activeTabId: 'target-tab-0' })
  const group = source.createTabGroup({ name: 'Research' })
  source.setTabsGroup(['tab-0', 'tab-1'], group.id)
  target.adoptTransferredTab(source.createTransferSnapshot('tab-0')).isTransferStaged = false
  target.moveTab('target-tab-1', 1)
  target.setTabsGroup(['tab-0'], group.id)
  const order = [...target.tabs.keys()]
  assert.deepEqual(order, ['target-tab-0', 'target-tab-1', 'tab-0'])

  target.adoptTransferredTab(source.createTransferSnapshot('tab-1'))
  assert.deepEqual([...target.tabs.keys()], [...order, 'tab-1'])
  target.removeStagedTransferredTab('tab-1')
  assert.deepEqual([...target.tabs.keys()], order)
})

test('closing tabs returns through activation history instead of tab order', async t => {
  TabManager.setTabCloseFocus('lastActiveTab')
  const manager = createManager(t)
  await manager.restoreFromData(session(5), { restoreTabLoadState: true })
  manager.activateTab('tab-0')
  manager.activateTab('tab-2')
  manager.closeTab('tab-2')
  assert.equal(manager.activeTabId, 'tab-0')
  manager.closeTab('tab-0')
  assert.equal(manager.activeTabId, 'tab-4')
})

test('closing tabs opened from one page goes through them and then back to that page', async t => {
  TabManager.setTabCloseFocus('lastActiveTab')
  const manager = createManager(t)
  await manager.restoreFromData(session(2), { restoreTabLoadState: true })
  manager.activateTab('tab-0')
  const [first, second, third, fourth] = ['/watch/a', '/watch/b', '/watch/c', '/watch/d']
    .map(route => manager.createTab({ route, makeActive: false, openPosition: 'afterCurrentInOrder' }).id)
  assert.deepEqual([...manager.tabs.keys()], ['tab-0', first, second, third, fourth, 'tab-1'])

  manager.activateTab(second)
  manager.closeTab(second)
  assert.equal(manager.activeTabId, third)
  manager.closeTab(third)
  assert.equal(manager.activeTabId, fourth)
  manager.closeTab(fourth)
  assert.equal(manager.activeTabId, first)
  manager.closeTab(first)
  assert.equal(manager.activeTabId, 'tab-0')

  // A tab reached from an unrelated one returns to that one
  const fifth = manager.createTab({ route: '/watch/e', makeActive: false }).id
  manager.createTab({ route: '/watch/f', makeActive: false })
  manager.activateTab('tab-1')
  manager.activateTab(fifth)
  manager.closeTab(fifth)
  assert.equal(manager.activeTabId, 'tab-1')
})

test('last active focus skips unavailable tabs and falls back right then left', async t => {
  TabManager.setTabCloseFocus('lastActiveTab')
  const manager = createManager(t)
  await manager.restoreFromData(session(5), { restoreTabLoadState: true })
  manager.activateTab('tab-0')
  manager.activateTab('tab-2')
  manager._deferredCloseTabIds.add('tab-0')
  assert.equal(manager._getNeighborTabId('tab-2'), 'tab-4')
  assert.equal(manager._getNeighborTabId('tab-2', false, new Set(['tab-4'])), 'tab-3')
  manager.tabs.get('tab-3').isTransferStaged = true
  assert.equal(manager._getNeighborTabId('tab-2', false, new Set(['tab-4'])), 'tab-1')
})

test('unloading the active tab prefers a loading tab over an unloaded last active tab', async t => {
  TabManager.setTabCloseFocus('lastActiveTab')
  const manager = createManager(t)
  await manager.restoreFromData(session(5), { restoreTabLoadState: true })
  manager.activateTab('tab-0')
  manager.activateTab('tab-2')
  for (const tabId of ['tab-0', 'tab-1', 'tab-4']) manager.tabs.get(tabId).loadState = 'unloaded'
  manager.tabs.get('tab-3').loadState = 'mounting'
  assert.equal(manager._getNeighborTabId('tab-2', true), 'tab-3')
})

for (const focus of ['lastActiveTab', 'nextTab', 'previousTab']) {
  test(`closing the active tab with ${focus} selects a loaded tab over unloaded ones`, async t => {
    TabManager.setTabCloseFocus(focus)
    const manager = createManager(t)
    await manager.restoreFromData(session(5), { restoreTabLoadState: true })
    manager.activateTab('tab-3')
    manager.activateTab('tab-2')
    // The last active tab and both neighbors were unloaded
    for (const tabId of ['tab-1', 'tab-3', 'tab-4']) manager.tabs.get(tabId).loadState = 'unloaded'
    manager.tabs.get('tab-0').loadState = 'loaded'

    manager.closeTab('tab-2')
    assert.equal(manager.activeTabId, 'tab-0')
    assert.deepEqual(['tab-1', 'tab-3', 'tab-4'].map(tabId => manager.tabs.get(tabId).loadState), ['unloaded', 'unloaded', 'unloaded'])
  })
}

test('incognito tabs stay out of saved, synced and closed tabs, and links from them stay incognito', async t => {
  const manager = createManager(t)
  await manager.restoreFromData(session(2), { restoreTabLoadState: true })
  const incognito = manager.createTab({ route: '/history', isIncognito: true })
  const link = await manager.createTabWithPreferenceFromOpener({ route: '/home', makeActive: false }, incognito.id)
  assert.equal(link.isIncognito, true)
  assert.equal(manager.getState().tabs.find(tab => tab.id === incognito.id).isIncognito, true)

  const regularIds = ['tab-0', 'tab-1']
  assert.deepEqual(manager.getSessionData().tabs.map(tab => tab.id), regularIds)
  assert.equal(manager.getSessionData().activeTabId, 'tab-1')
  assert.deepEqual(manager.getSyncSession().tabs.map(tab => tab.id), regularIds)

  // Another device's session neither closes incognito tabs nor leaves the selected one
  manager.tabs.get(incognito.id).placementOpenerTabId = 'tab-1'
  manager.setTabPinned(incognito.id, true)
  // One already closing still closes
  const closing = manager.createTab({ route: '/home', isIncognito: true, makeActive: false })
  manager._deferredCloseTabIds.add(closing.id)
  await manager.replaceFromSyncData({ ...manager.getSyncSession(), tabs: [manager.getSyncSession().tabs[0]], activeTabId: 'tab-0' })
  // Pinned tabs stay first, and only openers the remote session closed are dropped
  assert.deepEqual([...manager.tabs.keys()], [incognito.id, 'tab-0', link.id])
  assert.equal(manager.tabs.get(incognito.id).placementOpenerTabId, null)
  assert.equal(manager.tabs.get(link.id).placementOpenerTabId, incognito.id)
  assert.equal(manager.activeTabId, incognito.id)

  manager.closeTab(link.id)
  assert.deepEqual(manager.getState().closedTabs, [])
})

test('desktop background closes preserve focus and closed history entries are skipped', async t => {
  TabManager.setTabCloseFocus('lastActiveTab')
  const manager = createManager(t)
  await manager.restoreFromData(session(5), { restoreTabLoadState: true })
  manager.activateTab('tab-0')
  manager.activateTab('tab-2')
  manager.closeTab('tab-0')
  assert.equal(manager.activeTabId, 'tab-2')
  manager.closeTab('tab-2')
  assert.equal(manager.activeTabId, 'tab-4')
})

test('navigation metadata shares one bounded session write and explicit saves flush it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const manager = createManager(t)
  const saves = t.mock.method(tabSession, 'save', async () => {})
  const tab = manager.createTab({ route: '/history' })
  manager.updateTabRoute(tab.id, { path: '/home' })
  manager.updateTabNavigationHistory(tab.id, [{ route: { path: '/home' }, title: 'Home' }], 0, true)
  manager.applyTabTitle(tab, 'Home title')
  assert.equal(saves.mock.callCount(), 0, 'metadata must wait for the coalescing window')
  t.mock.timers.tick(250)
  await Promise.resolve()
  assert.equal(saves.mock.callCount(), 1)
  assert.equal(saves.mock.calls[0].arguments[1].tabs[0].title, 'Home title')
  manager.applyTabTitle(tab, 'Latest title')
  await manager._saveSession()
  assert.equal(saves.mock.callCount(), 2)
  t.mock.timers.tick(250)
  assert.equal(saves.mock.callCount(), 2, 'flush cancels the pending timer')
})

function pngHeader(width, height) {
  const buffer = Buffer.alloc(24)
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(buffer)
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  return buffer
}

function jpegHeader(width, height) {
  // Start of image, a JFIF segment and a baseline start of frame
  const buffer = Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0000b08000000000101110000', 'hex')
  buffer.writeUInt16BE(height, 25)
  buffer.writeUInt16BE(width, 27)
  return buffer
}

test('avatar images are only decoded when their header dimensions fit the pixel budget', async t => {
  const manager = createManager(t)
  const tab = manager.createTab({ route: '/channel/UCchannel' })
  const decoded = []
  nativeImage.createFromBuffer = buffer => {
    decoded.push(buffer)
    return { isEmpty: () => true }
  }
  t.after(() => { delete nativeImage.createFromBuffer })
  for (const bytes of [pngHeader(20_000, 20_000), jpegHeader(65_535, 65_535), Buffer.from('not an image')]) {
    assert.equal(await manager.previews.applyAvatar(tab, bytes, tab.route.path), false)
  }
  assert.equal(decoded.length, 0)
  for (const bytes of [pngHeader(900, 900), jpegHeader(900, 900)]) {
    await manager.previews.applyAvatar(tab, bytes, tab.route.path)
  }
  assert.equal(decoded.length, 2)
})

test('clearing a session cancels pending writes instead of resurrecting it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const manager = createManager(t)
  const saves = t.mock.method(tabSession, 'save', async () => {})
  manager.createTab({ route: '/history' })
  await manager.clearSession()
  t.mock.timers.tick(250)
  await Promise.resolve()
  assert.equal(saves.mock.callCount(), 0)
})

test('a claimed synced session holds the window\'s pending save of its current tabs', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const manager = createManager(t, 'local')
  const saves = t.mock.method(tabSession, 'save', async () => {})
  manager.createTab({ route: '/subscriptions' })
  // Claimed before the replacement awaits, so a window opening meanwhile cannot take it too
  manager.claimSyncSession('remote')
  assert.equal(manager.sessionId, 'remote')
  t.mock.timers.tick(1000)
  await Promise.resolve()
  assert.equal(saves.mock.callCount(), 0)
  await manager.replaceFromSyncData({ ...session(1), sessionId: 'remote' })
  assert.deepEqual(manager.getSessionData().tabs.map(tab => tab.url), ['app://bundle/index.html#/history'])
  manager.releaseSyncSessionClaim()
  assert.equal(manager.sessionId, 'remote')
})

test('a window whose synced replacement never ran gets its own session back, or a new one if it was taken', async t => {
  const manager = createManager(t, 'local')
  manager.claimSyncSession('remote')
  manager.releaseSyncSessionClaim()
  assert.equal(manager.sessionId, 'local')

  manager.claimSyncSession('remote')
  createManager(t, 'local', 2)
  manager.releaseSyncSessionClaim()
  assert.notEqual(manager.sessionId, 'local')
  assert.notEqual(manager.sessionId, 'remote')
})

test('turning tabs off during a synced replacement waits for it, then hides the synced tabs', async t => {
  t.after(() => TabManager.setTabsSetting('enableMobileTabs', true))
  const manager = createManager(t, 'local')
  manager.createTab({ route: '/subscriptions' })
  const synced = { ...session(3), sessionId: 'remote', activeTabId: 'tab-1' }
  manager.claimSyncSession('remote')
  const replacement = TabManager.runSyncApply(() => manager.replaceFromSyncData(synced))
  TabManager.setTabsSetting('enableMobileTabs', false)
  assert.equal(await replacement, true)
  manager.releaseSyncSessionClaim()
  assert.equal(manager.sessionId, 'remote')
  assert.deepEqual([...manager.tabs.keys()], ['tab-1'])
  // The session sync reads never misses the hidden tabs
  assert.deepEqual(manager.getSyncSession().tabs.map(tab => tab.id), ['tab-0', 'tab-1', 'tab-2'])
  assert.deepEqual(manager.getSessionData().tabs.map(tab => tab.id), ['tab-0', 'tab-1', 'tab-2'])
})

test('applied sessions open the pages of the mobile apps, keep other windows, and wait for a window until the next start', async t => {
  const first = createManager(t, 'first', 1)
  const second = createManager(t, 'second', 2)
  first.createTab({ route: '/history' })
  second.createTab({ route: '/stats' })
  t.after(() => { tabSession.all = [] })
  const handlers = await setupIpc(t, [first, second])
  const sender = { senderFrame: APP_FRAME, sender: first.browserWindow.webContents }
  const tab = { title: 'Video', previewFileName: 'local.jpg', previewCapturedAt: 1 }
  assert.equal(await handlers.get(IpcChannels.TABS_APPLY_SYNC_SESSIONS)(sender, [
    { sessionId: 'first', updatedAt: 5, activeTabId: 'phone', tabs: [{ ...tab, id: 'phone', url: 'https://localhost/watch/video?list=PL1' }] },
    { sessionId: 'third', updatedAt: 6, activeTabId: 'other', tabs: [{ ...tab, id: 'other', url: 'app://bundle/index.html#/notes' }] },
  ]), true)
  assert.equal(first.tabs.get('phone').route.fullPath, '/watch/video?list=PL1')
  assert.deepEqual(tabSession.all.map(session => session.sessionId), ['first', 'second', 'third'])

  assert.equal((await handlers.get(IpcChannels.TABS_GET_SYNC_SESSIONS)(sender)).length, 2)
  const synced = await handlers.get(IpcChannels.TABS_GET_SYNC_SESSIONS)(sender, true)
  assert.deepEqual(synced.map(session => session.sessionId), ['first', 'second', 'third'])
  assert.deepEqual(synced[2], {
    sessionId: 'third',
    updatedAt: 6,
    activeTabId: 'other',
    groups: [],
    isUnopened: true,
    tabs: [{ id: 'other', url: 'app://bundle/index.html#/notes', title: 'Video' }],
  })

  // Without the saved windows, the others would count as closed
  t.mock.method(tabSession, 'loadAll', () => Promise.reject(new Error('Unreadable')))
  await assert.rejects(handlers.get(IpcChannels.TABS_GET_SYNC_SESSIONS)(sender, true), /Unreadable/)
})

test('a tab that plays a local file neither syncs nor shares its ID with the page it had before', async t => {
  const local = getRouteFromUrl('app://bundle/index.html#/external-media?url=local:0f8fad5b-d9cb-469f-a165-70867728950e')
  const first = createManager(t, 'first', 1)
  const second = createManager(t, 'second', 2)
  first.createTab({ id: 'stays', route: '/history' })
  const { id } = first.createTab({ id: 'moved', route: '/subscriptions' })
  second.createTab({ id: 'other', route: '/stats' })
  t.after(() => { tabSession.all = [] })
  const handlers = await setupIpc(t, [first, second])
  const sender = { senderFrame: APP_FRAME, sender: first.browserWindow.webContents }
  const sessions = await handlers.get(IpcChannels.TABS_GET_SYNC_SESSIONS)(sender)
  first.updateTabRoute(id, local, `app://bundle/index.html#${local.fullPath}`)

  // Another device moves the page to the other window
  const page = sessions[0].tabs.pop()
  sessions[1].tabs.push(page, { ...page, id: 'opened', url: 'app://bundle/index.html#/history', placementOpenerTabId: page.id })
  sessions[1].activeTabId = page.id
  assert.equal(await handlers.get(IpcChannels.TABS_APPLY_SYNC_SESSIONS)(sender, sessions), true)
  assert.equal(first.tabs.get(id).route.fullPath, local.fullPath)
  assert.equal(second.tabs.has(id), false)
  const [, moved, opened] = second.tabs.values()
  assert.equal(moved.route.fullPath, '/subscriptions')
  assert.equal(second.activeTabId, moved.id)
  assert.equal(opened.placementOpenerTabId, moved.id)

  // To a window that isn't open here, and then without its former window
  const unopened = { ...sessions[1], sessionId: 'unopened', tabs: [page], activeTabId: page.id }
  assert.equal(await handlers.get(IpcChannels.TABS_APPLY_SYNC_SESSIONS)(sender, [sessions[0], { ...sessions[1], tabs: [{ ...page, id: 'other' }] }, unopened]), true)
  const saved = tabSession.all.find(session => session.sessionId === 'unopened')
  assert.notEqual(saved.tabs[0].id, id)
  assert.equal(saved.activeTabId, saved.tabs[0].id)
  first.closeTab('stays')
  assert.equal(await handlers.get(IpcChannels.TABS_APPLY_SYNC_SESSIONS)(sender, [unopened]), true)
  assert.deepEqual(first.getSyncSession().tabs.map(tab => tab.url), ['app://bundle/index.html#/subscriptions'])
  assert.equal(first.tabs.get(id).route.fullPath, local.fullPath)

  const { updatedAt } = first.getSyncSession()
  t.mock.method(Date, 'now', () => updatedAt + 1000)
  first.createTab({ route: local.fullPath })
  assert.equal(first.getSyncSession().updatedAt, updatedAt)
})

test('opening a local file selects no other tab on other devices, also after a restart', async t => {
  const manager = createManager(t)
  await manager.restoreFromData({ ...session(2), activeTabId: 'tab-1', updatedAt: 5 })
  const local = manager.createTab({ route: '/external-media?url=local:0f8fad5b-d9cb-469f-a165-70867728950e' })
  assert.deepEqual([manager.activeTabId, manager.getSyncSession().activeTabId, manager.getSyncSession().updatedAt], [local.id, 'tab-1', 5])

  const restarted = createManager(t, 'restarted', 2)
  await restarted.restoreFromData(manager.getSessionData())
  assert.deepEqual([restarted.activeTabId, restarted.getSyncSession().activeTabId, restarted.getSyncSession().updatedAt], [local.id, 'tab-1', 5])

  // The selection of another device goes on to the others while the file stays open here
  await restarted.replaceFromSyncData({ ...restarted.getSyncSession(), activeTabId: 'tab-0', updatedAt: 6 })
  assert.deepEqual([restarted.activeTabId, restarted.getSyncSession().activeTabId, restarted.getSyncSession().updatedAt], [local.id, 'tab-0', 6])
})

// Windows with these tabs, of which the first syncs
async function createSyncingWindows(t, windows) {
  const open = (manager, ...ids) => ids.forEach(id => manager.createTab({ id, route: '/history', title: id }))
  const managers = Object.entries(windows).map(([sessionId, ids], index) => {
    const manager = createManager(t, sessionId, index + 1)
    open(manager, ...ids)
    manager.browserWindow.focus = () => {}
    manager.browserWindow.destroy = () => {
      manager.browserWindow.isDestroyed = () => true
      manager.browserWindow.emit('closed')
    }
    return manager
  })
  t.after(() => { tabSession.all = [] })
  const handlers = await setupIpc(t, managers)
  const sender = { senderFrame: APP_FRAME, sender: managers[0].browserWindow.webContents }
  const tab = id => ({ id, url: 'app://bundle/index.html#/history', title: id })
  return {
    managers,
    open,
    tab,
    apply: (sessions, readTabs) => handlers.get(IpcChannels.TABS_APPLY_SYNC_SESSIONS)(sender, Object.entries(sessions)
      .map(([sessionId, ids]) => ({ sessionId, updatedAt: 5, activeTabId: ids[0], tabs: ids.map(tab) })), readTabs),
    openTabs: () => Array.from(TabManager.getAll()).filter(manager => managers.includes(manager))
      .map(manager => [manager.sessionId, [...manager.tabs.keys()]]),
  }
}

test('tabs that another device moved to a synced window leave their previous one', async t => {
  const { apply, managers, open, openTabs } = await createSyncingWindows(t, {
    first: ['a'], second: ['b', 'kept'], third: ['c'], fourth: ['other', 'e'], fifth: ['d']
  })
  // The windows closed here stay saved until the new set is, and don't save their moved tabs again after that
  const writes = []
  for (const method of ['save', 'clear', 'replaceAll']) {
    const write = tabSession[method]
    t.mock.method(tabSession, method, function (...args) {
      writes.push(method === 'replaceAll' ? method : `${method} ${args[0]}`)
      return write.apply(this, args)
    })
  }
  const applying = apply({ first: ['a', 'b', 'c'], new: ['d', 'e'] })
  // Tabs that the user opens meanwhile
  await Promise.resolve()
  open(managers[1], 'opened')
  managers[2]._scheduleSessionSave()
  await managers[2]._saveSession()
  assert.equal(await applying, true)
  assert.deepEqual(writes.filter(write => /replaceAll|third/.test(write)), ['replaceAll', 'replaceAll'])

  assert.deepEqual(openTabs(), [
    ['first', ['a', 'b', 'c']],
    ['second', ['kept', 'opened']],
    ['fourth', ['other']],
    // A window whose tabs all moved to a new one becomes that window
    ['new', ['d', 'e']],
  ])
  assert.deepEqual(tabSession.all.map(session => session.sessionId), openTabs().map(([sessionId]) => sessionId))
})

test('tabs opened since a sync read the open ones stay open, active and saved', async t => {
  const { apply, managers, open, openTabs, tab } = await createSyncingWindows(t, { first: ['a', 'closed'], second: ['b'], third: ['c'], fourth: ['d'] })
  const readTabs = ['a', 'closed', 'b', 'c', 'd'].map(tab)
  open(managers[1], 'during download')
  open(managers[2], 'saved')
  await managers[2]._saveSession()
  const writes = []
  t.mock.method(tabSession, 'replaceAll', async sessions => { writes.push(structuredClone(sessions)) })
  const applying = apply({ first: ['a'], new: ['b'], third: ['c'], fourth: ['d'] }, readTabs)
  open(managers[0], 'during apply')
  assert.equal(await applying, true)
  assert.deepEqual(openTabs(), [
    ['first', ['a', 'during apply']], ['new', ['b', 'during download']], ['third', ['c', 'saved']], ['fourth', ['d']]
  ])
  assert.deepEqual(managers.map(manager => manager.activeTabId), ['during apply', 'during download', 'saved', 'd'])
  assert.deepEqual(writes.map(sessions => sessions.map(({ sessionId, tabs }) => [sessionId, tabs.map(tab => tab.id)])), [
    [['first', ['a']], ...openTabs().slice(1)],
    openTabs()
  ])
  assert.deepEqual(writes[0].map(session => session.activeTabId), ['a', 'during download', 'saved', 'd'])
  // They are newer than the synced sessions, so an older change of another device doesn't close them
  assert.deepEqual(managers.map(manager => manager.getSyncSession().updatedAt === 5), [false, false, false, true])
})

test('a page opened in a tab since a sync read it stays, and other pages follow the sync', async t => {
  const { apply, managers: [first, second, third], tab } = await createSyncingWindows(t, {
    first: ['a', 'b', 'closed', 'moved'], second: ['c'], third: ['d']
  })
  const readTabs = [tab('a'), { ...tab('b'), url: 'app://bundle/index.html#/notes' }, tab('closed'), tab('moved'), tab('c'), tab('d')]
  first.tabs.get('b').url = 'app://bundle/index.html#/notes'
  first.updateTabRoute('closed', { path: '/playlists' })
  first.updateTabRoute('moved', { path: '/playlists' })
  first.activateTab('a')
  first.updateTabRoute('a', { path: '/stats' })
  assert.equal(await apply({ first: ['b', 'a'], second: ['c', 'moved'], third: ['d'] }, readTabs), true)
  assert.deepEqual(Array.from(first.tabs.values(), ({ id, url }) => [id, url]), [
    ['b', 'app://bundle/index.html#/history'], ['a', 'app://bundle/index.html#/stats'],
    // Closed on another device, but in use here
    ['closed', 'app://bundle/index.html#/playlists']
  ])
  assert.equal(first.activeTabId, 'a')
  // Moved on another device, with the page opened here
  assert.deepEqual(Array.from(second.tabs.values(), ({ id, url }) => [id, url]), [
    ['c', 'app://bundle/index.html#/history'], ['moved', 'app://bundle/index.html#/playlists']
  ])
  assert.deepEqual([first, second, third].map(manager => manager.getSyncSession().updatedAt === 5), [false, false, true])
})

test('a page opened in a moved tab just before the windows change moves along', async t => {
  const { apply, managers: [first, second] } = await createSyncingWindows(t, { first: ['a', 'moved'], second: ['c'] })
  // While the sessions are written and the settings are read
  t.mock.method(settings, '_findOne', async () => {
    await new Promise(resolve => setImmediate(resolve))
    first.updateTabRoute('moved', { path: '/playlists' })
    return null
  })
  assert.equal(await apply({ first: ['a'], second: ['c', 'moved'] }), true)
  assert.equal(second.tabs.get('moved').url, 'app://bundle/index.html#/playlists')

  // Also to a window that is not open here
  t.mock.method(settings, '_findOne', async () => {
    await new Promise(resolve => setImmediate(resolve))
    second.updateTabRoute('moved', { path: '/stats' })
    return null
  })
  assert.equal(await apply({ first: ['a'], elsewhere: ['moved'] }), true)
  assert.deepEqual([...second.tabs.keys()], ['c'])
  assert.equal(tabSession.all.find(session => session.sessionId === 'elsewhere').tabs[0].url, 'app://bundle/index.html#/stats')
})

test('a window that the user closes or reopens during a sync keeps the sync from bringing back or losing tabs', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { apply, managers: [, second, third], openTabs } = await createSyncingWindows(t, { first: ['a'], second: ['b', 'moved'], third: ['c'] })
  const save = t.mock.method(tabSession, 'save')
  const replaceAll = tabSession.replaceAll
  let meanwhile = () => third.browserWindow.destroy()
  t.mock.method(tabSession, 'replaceAll', async function (sessions) {
    meanwhile()
    meanwhile = () => {}
    return replaceAll.call(this, sessions)
  })
  assert.equal(await apply({ first: ['a'], second: ['b', 'moved'], third: ['c'] }), true)
  t.mock.timers.tick(250)
  assert.equal(save.mock.calls.some(({ arguments: [id] }) => id === 'third'), false)
  assert.deepEqual(tabSession.all.map(session => session.sessionId), ['first', 'second'])

  // The set has a tab for the window that opens
  let reopened
  meanwhile = () => {
    reopened = createManager(t, 'reopened', 4)
    reopened.createTab({ id: 'd', route: '/history' })
  }
  assert.equal(await apply({ first: ['a'], second: ['b'], reopened: ['d', 'moved'] }), false)
  assert.deepEqual(openTabs(), [['first', ['a']], ['second', ['b', 'moved']]])
  assert.deepEqual([...reopened.tabs.keys()], ['d'])
  assert.equal(second._sessionPersistenceDisabled, false)
})

test('a sync whose last save fails reports it, and saves again', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { apply, managers: [first], open, openTabs } = await createSyncingWindows(t, { first: ['a'] })
  let writes = 0
  t.mock.method(tabSession, 'replaceAll', async () => { if (++writes === 2) throw new Error('Disk full') })
  const save = t.mock.method(tabSession, 'save')
  const applying = apply({ first: ['a'] })
  open(first, 'opened')
  assert.equal(await applying, false)
  assert.deepEqual(openTabs(), [['first', ['a', 'opened']]])
  t.mock.timers.tick(250)
  assert.deepEqual(save.mock.calls.at(-1).arguments[1].tabs.map(tab => tab.id), ['a', 'opened'])
})

test('saved windows share their tab history only while it is remembered', async t => {
  const manager = createManager(t, 'open')
  manager.createTab({ route: '/history' })
  t.after(() => { tabSession.all = [] })
  tabSession.all = [{ sessionId: 'saved', tabs: [{ id: 'a', url: 'app://bundle/index.html#/stats', history: [{ route: { path: '/history' } }], historyIndex: 0 }] }]
  const handlers = await setupIpc(t, [manager])
  const sender = { senderFrame: APP_FRAME, sender: manager.browserWindow.webContents }
  for (const value of [false, true]) {
    t.mock.method(settings, '_findOne', async id => id === 'rememberTabNavigationHistory' ? { value } : null)
    const synced = await handlers.get(IpcChannels.TABS_GET_SYNC_SESSIONS)(sender, true)
    assert.equal('history' in synced[1].tabs[0], value)
  }
})

test('a sync that waited for a tab move does nothing once tabs are off', async t => {
  t.after(() => TabManager.setTabsSetting('enableMobileTabs', true))
  const { apply, managers: [first, second] } = await createSyncingWindows(t, { first: ['a'], second: ['b', 'c'] })
  const moving = TabManager.moveTabToWindow('b', 1, second)
  const applying = apply({ first: ['a', 'b'], second: ['c', 'new'] })
  TabManager.setTabsSetting('enableMobileTabs', false)
  first.markTabMounted('b', first.tabs.get('b')?.mountRevision)
  await moving
  assert.equal(await applying, false)
  assert.deepEqual([first, second].flatMap(manager => manager.getSyncSession().tabs.map(tab => tab.id)).sort(), ['a', 'b', 'c'])
})

for (const [name, synced, expected] of [
  ['there too', { first: ['a'], second: ['b', 'c'], third: ['d', 'moving'] }, [['first', ['a']], ['second', ['b', 'c']], ['third', ['d', 'moving']]]],
  ['there too, and its window became a new one', { third: ['d', 'moving'], new: ['b', 'c'] }, [['first', ['a']], ['new', ['b', 'c']], ['third', ['d', 'moving']]]],
  ['elsewhere', { first: ['a', 'moving'] }, [['first', ['a', 'moving']], ['second', ['b', 'c']], ['third', ['d']]]],
]) {
  for (const mounts of [true, false]) {
    test(`a tab whose move ${mounts ? 'finishes' : 'fails'} during a sync that moved it ${name} is in one window`, async t => {
      const { apply, managers: [, second, third], openTabs } = await createSyncingWindows(t, {
        first: ['a'], second: ['b', 'c', 'moving'], third: ['d']
      })
      const moving = TabManager.moveTabToWindow('moving', 3, second)
      const applying = apply(synced)
      await new Promise(resolve => setImmediate(resolve))
      const { mountRevision } = third.tabs.get('moving')
      if (mounts) third.markTabMounted('moving', mountRevision)
      else third.markTabMountFailed('moving', mountRevision)
      await moving
      assert.equal(await applying, true)
      assert.deepEqual(openTabs(), expected)
    })
  }
}

test('a tab that the user moves during a sync moves after it', async t => {
  const { apply, managers: [first, second], openTabs } = await createSyncingWindows(t, { first: ['a'], second: ['b', 'c'] })
  const applying = apply({ first: ['a'], second: ['b', 'c'] })
  const moving = TabManager.moveTabToWindow('b', 1, second)
  assert.equal(first.tabs.has('b'), false)
  await applying
  await new Promise(resolve => setImmediate(resolve))
  first.markTabMounted('b', first.tabs.get('b').mountRevision)
  assert.equal(await moving, true)
  assert.deepEqual(openTabs(), [['first', ['a', 'b']], ['second', ['c']]])
})

test('synced tabs that could not be saved change no window', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { apply, managers: [, second], open, openTabs } = await createSyncingWindows(t, { first: ['a'], second: ['b', 'kept'], third: ['c'] })
  open(second, 'unsaved')
  const replaceAll = t.mock.method(tabSession, 'replaceAll', () => Promise.reject(new Error('Disk full')))
  const before = openTabs()
  const save = t.mock.method(tabSession, 'save')
  assert.equal(await apply({ new: ['b', 'kept', 'unsaved'], third: ['c', 'a'] }), false)
  assert.deepEqual(openTabs(), before)
  // What the window had not saved yet still is
  t.mock.timers.tick(250)
  assert.equal(save.mock.calls.some(({ arguments: [id] }) => id === 'second'), true)
  replaceAll.mock.restore()
  assert.equal(await apply({ new: ['b', 'kept', 'unsaved'], third: ['c', 'a'] }), true)
  assert.deepEqual(openTabs(), [['new', ['b', 'kept', 'unsaved']], ['third', ['c', 'a']]])
})

test('a sync that waited for a tab move does nothing once its window is closed', async t => {
  const { apply, managers: [first, second, third], openTabs } = await createSyncingWindows(t, { first: ['a'], second: ['b', 'c'], third: ['d'] })
  const moving = TabManager.moveTabToWindow('b', 3, second)
  const applying = apply({ new: ['e'] })
  first.browserWindow.destroy()
  third.markTabMounted('b', third.tabs.get('b').mountRevision)
  await moving
  assert.equal(await applying, false)
  assert.deepEqual(openTabs(), [['second', ['c']], ['third', ['d', 'b']]])
})

for (const initialization of ['creation', 'restore', 'sync replacement']) {
  test(`local session metadata preserves synchronized timestamps after ${initialization}`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let now = 1000
    t.mock.method(Date, 'now', () => now)
    const manager = createManager(t, 'desktop')
    if (initialization !== 'creation') {
      await manager.restoreFromData({ ...session(1), updatedAt: 500 })
      if (initialization === 'sync replacement') {
        await manager.replaceFromSyncData({ ...manager.getSyncSession(), updatedAt: 750 })
      }
    } else {
      manager.createTab({ route: '/history', title: 'History' })
    }
    const before = structuredClone(manager.getSyncSession())
    const tab = manager.tabs.values().next().value
    now = 2000
    tab.previewFileName = '00000000-0000-4000-8000-000000000001.jpg'
    tab.previewCapturedAt = now
    manager._scheduleSessionSave()
    assert.deepEqual(manager.getSyncSession(), before)
    await manager._saveSession()
    assert.deepEqual(manager.getSyncSession(), before)
    assert.equal(tabSession.saved.tabs[0].previewFileName, '00000000-0000-4000-8000-000000000001.jpg')
    assert.equal(tabSession.saved.updatedAt, before.updatedAt)

    now = 3000
    tab.skipSilence = true
    await manager._saveSession()
    assert.deepEqual(manager.getSyncSession(), before)
    assert.equal(tabSession.saved.tabs[0].skipSilence, true)

    now = 4000
    manager.applyTabTitle(tab, 'Changed title')
    assert.equal(manager.getSyncSession().updatedAt, now)
    now = 5000
    await manager._saveSession()
    assert.equal(tabSession.saved.updatedAt, 4000)
    assert.equal(tabSession.saved.tabs[0].title, 'Changed title')

    now = 6000
    tab.title = 'Changed before closing'
    await manager._saveSession()
    assert.equal(manager.getSyncSession().updatedAt, now)
    assert.equal(tabSession.saved.updatedAt, now)
  })
}

test('extracted IPC handlers keep tab commands scoped to the sender window', async t => {
  const first = createManager(t, 'first', 1)
  const second = createManager(t, 'second', 2)
  const firstTab = first.createTab({ route: '/history' })
  const secondTab = second.createTab({ route: '/home' })
  const handlers = await setupIpc(t, [first, second])
  const sender = { senderFrame: APP_FRAME, sender: first.browserWindow.webContents }
  handlers.get(IpcChannels.TABS_UPDATE_TITLE)(sender, 'First title', firstTab.id)
  assert.equal(firstTab.title, 'First title')
  const originalTitle = secondTab.title
  handlers.get(IpcChannels.TABS_UPDATE_TITLE)(sender, 'Foreign title', secondTab.id)
  assert.equal(secondTab.title, originalTitle)
  assert.equal(handlers.get(IpcChannels.TABS_GET_STATE)({ senderFrame: APP_FRAME, sender: {} }), null)
  const created = await handlers.get(IpcChannels.TABS_CREATE)(sender, { route: '/stats', id: secondTab.id })
  assert.notEqual(created.id, secondTab.id)
  assert.equal(created.route.path, '/stats')
  assert.equal(first.tabs.has(created.id), true)
  assert.equal(second.tabs.has(created.id), false)
  assert.equal((await handlers.get(IpcChannels.TABS_GET_SYNC_SESSIONS)(sender)).length, 2)
  assert.deepEqual(await handlers.get(IpcChannels.TABS_GET_SYNC_SESSIONS)({ senderFrame: APP_FRAME, sender: {} }), [])
  // A frame of the window that shows another page reads no tab URLs
  const foreign = { senderFrame: { url: 'https://example.com/' }, sender: first.browserWindow.webContents }
  assert.deepEqual(handlers.get(IpcChannels.TABS_GET_SYNC_SESSIONS)(foreign), [])
  assert.equal(handlers.get(IpcChannels.TABS_GET_STATE)(foreign), null)
})

test('a change reverted during an in-flight write still persists the latest state', async t => {
  const manager = createManager(t)
  const tab = manager.createTab({ route: '/history', title: 'Original' })
  await manager._saveSession()
  let finishWrite
  const saves = t.mock.method(tabSession, 'save', () => new Promise(resolve => { finishWrite = resolve }))
  manager.applyTabTitle(tab, 'Temporary')
  const first = manager._saveSession()
  const finishFirst = finishWrite
  manager.applyTabTitle(tab, 'Original')
  const second = manager._saveSession()
  const calls = saves.mock.callCount()
  finishFirst()
  finishWrite()
  await Promise.all([first, second])
  assert.equal(calls, 2, 'the pending temporary snapshot must be followed by the reversion')
  assert.equal(saves.mock.calls[1].arguments[1].tabs[0].title, 'Original')
})

test('failed session writes can retry the same snapshot', async t => {
  const manager = createManager(t)
  manager.createTab({ route: '/history' })
  let attempts = 0
  t.mock.method(console, 'error', () => {})
  t.mock.method(tabSession, 'save', async () => {
    if (++attempts === 1) throw new Error('disk write failed')
  })
  await manager._saveSession()
  await manager._saveSession()
  await manager._saveSession()
  assert.equal(attempts, 2)
})

test('duplicate tab IDs cannot bypass close confirmation', async t => {
  const manager = createManager(t)
  const tabs = Array.from({ length: 2 }, () => manager.createTab({ route: '/history' }))
  let confirmations = 0
  let windowCloses = 0
  let allowClose = false
  manager.browserWindow.close = () => { windowCloses++ }
  const handlers = await setupIpc(t, [manager], {
    confirmCloseWindow: () => { confirmations++; return allowClose }
  })
  const close = handlers.get(IpcChannels.TABS_CLOSE_MULTIPLE)
  const event = { senderFrame: APP_FRAME, sender: manager.browserWindow.webContents }
  const ids = [...tabs.flatMap(tab => [tab.id, tab.id]), 'missing', null, 123]
  const cancelled = await close(event, ids)
  assert.equal(confirmations, 1)
  assert.equal(cancelled.hasRemainingTabs, true)
  assert.equal(manager.tabs.size, 2)
  assert.equal(windowCloses, 0)
  allowClose = true
  const approved = await close(event, ids)
  assert.equal(confirmations, 2)
  assert.equal(approved.hasRemainingTabs, false)
  assert.equal(manager.tabs.size, 0)
  assert.equal(manager.closedTabs.length, 2)
  assert.equal(windowCloses, 1)
})

test('a failed close is not reported as closed tabs', async t => {
  const manager = createManager(t)
  const { id } = manager.createTab({ route: '/history' })
  let windowCloses = 0
  manager.browserWindow.close = () => { windowCloses++ }
  const handlers = await setupIpc(t, [manager], { confirmCloseWindow: () => true })
  const event = { senderFrame: APP_FRAME, sender: manager.browserWindow.webContents }
  t.mock.method(manager, 'closeTabs', async () => { throw new Error('close failed') })
  await assert.rejects(handlers.get(IpcChannels.TABS_CLOSE)(event, id), /close failed/)
  await assert.rejects(handlers.get(IpcChannels.TABS_CLOSE_MULTIPLE)(event, [id]), /close failed/)
  await assert.rejects(handlers.get(IpcChannels.TABS_RUN_ORGANIZER_ACTION)(event, 'close', [id]), /close failed/)
  assert.equal(windowCloses, 0)
})

test('saved tab URLs leave out bare query keys, which pages read as missing rather than empty', () => {
  // Earlier versions saved post links without a channel as `?authorId`
  const route = getRouteFromUrl('app://bundle/index.html#/post/post-id?authorId&commentId=comment-id&empty=')
  assert.deepEqual(route.query, { commentId: 'comment-id', empty: '' })
  assert.equal(route.fullPath, '/post/post-id?commentId=comment-id&empty=')
})

test('route IPC rejects malformed URL values and permits omitted URLs', async t => {
  const manager = createManager(t)
  const tab = manager.createTab({ route: '/history' })
  const handlers = await setupIpc(t, [manager])
  const update = handlers.get(IpcChannels.TABS_UPDATE_ROUTE)
  const event = { senderFrame: APP_FRAME, sender: manager.browserWindow.webContents }
  const originalUrl = tab.url
  for (const url of [{ path: '/home' }, [], true, 42]) {
    update(event, { tabId: tab.id, route: { path: '/home' }, url })
    assert.equal(tab.url, originalUrl)
    assert.equal(tab.route.path, '/history')
  }
  for (const url of [undefined, null, 'app://bundle/index.html#/home']) {
    update(event, { tabId: tab.id, route: { path: '/home' }, url })
    assert.equal(tab.url, 'app://bundle/index.html#/home')
    assert.equal(tab.route.path, '/home')
  }
  await manager._saveSession()
  assert.equal(tabSession.saved.tabs[0].url, 'app://bundle/index.html#/home')
})

for (const outcome of ['playing', 'paused', 'failed']) {
  test(`startup waits for active playback before releasing all background tabs: ${outcome}`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const manager = createManager(t)
    const saved = session(4)
    saved.tabs[0].url = 'app://bundle/index.html#/watch/background'
    saved.tabs[2].isUnloaded = true
    saved.tabs[3].url = 'app://bundle/index.html#/watch/active'
    await manager.restoreFromData(saved, { restoreTabLoadState: true })
    const handlers = await setupIpc(t, [manager])
    const playback = state => handlers.get(IpcChannels.TABS_SET_PLAYBACK_STATE)(
      { senderFrame: APP_FRAME, sender: manager.browserWindow.webContents }, state, 'tab-3')
    presentActive(manager)
    manager.setTabLoading('tab-3', true)
    manager.setTabLoading('tab-3', false)
    playback('waiting')
    playback('none')
    manager.setTabPlaybackState('tab-0', 'playing')
    await tick(t, 1000)
    for (const id of ['tab-0', 'tab-1']) {
      const tab = manager.getState().tabs.find(tab => tab.id === id)
      assert.equal(tab.isLoading, true, 'queued tabs show a spinner')
      assert.equal(tab.isUnloaded, false, 'queued tabs do not look unloaded')
      assert.ok(tab.loadState === 'unloaded' || tab.mountDeferred, 'metadata and buffering do not release background work')
    }
    playback(outcome)
    await tick(t)
    assert.equal(manager.tabs.get('tab-0').mountDeferred, false)
    assert.equal(manager.tabs.get('tab-0').loadState, 'mounting')
    assert.equal(manager.tabs.get('tab-2').loadState, 'unloaded')
  })
}

for (const action of ['closeTab', 'detachTabForTransfer']) {
  test(`startup queue drops tabs removed by ${action}`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const manager = createManager(t)
    const saved = session(3)
    saved.tabs[2].url = 'app://bundle/index.html#/watch/active'
    await manager.restoreFromData(saved, { restoreTabLoadState: true })
    presentActive(manager)

    manager.selectedTabIds = ['tab-0', 'tab-1']
    manager[action]('tab-0')
    assert.deepEqual([...manager._deferredStartupTabIds], ['tab-1'])
    manager[action]('tab-1')
    assert.equal(manager._deferredStartupTabIds.size, 0)
    // Close Tab and Reload Tab act on the selection
    assert.deepEqual(manager.selectedTabIds, [])

    const tab = manager.createTab({ route: '/watch/new', makeActive: false })
    manager.activateTab(tab.id)
    assert.equal(manager._startupPriorityTabId, 'tab-2', 'removed tabs cannot redirect startup priority')
  })
}

for (const action of ['select', 'close', 'navigate', 'unload queued']) {
  test(`startup playback wait handles ${action}`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const manager = createManager(t)
    const saved = session(3)
    saved.tabs[2].url = 'app://bundle/index.html#/watch/active'
    await manager.restoreFromData(saved, { restoreTabLoadState: true })
    presentActive(manager)
    if (action === 'select') {
      manager.activateTab('tab-1')
      presentActive(manager)
    } else if (action === 'close') {
      manager.closeTab('tab-2')
      presentActive(manager)
    } else if (action === 'navigate') {
      manager.updateTabRoute('tab-2', { path: '/history' })
    } else {
      await manager.unloadTab('tab-0')
      const tab = manager.getState().tabs.find(tab => tab.id === 'tab-0')
      assert.equal(tab.isLoading, false)
      assert.equal(tab.isUnloaded, true)
      manager.setTabPlaybackState('tab-2', 'playing')
      await tick(t)
      assert.equal(manager.tabs.get('tab-0').loadState, 'unloaded')
      return
    }
    await tick(t)
    assert.equal(manager.tabs.get('tab-0').loadState, 'mounting')
    assert.equal(manager.tabs.get('tab-0').mountDeferred, false)
  })
}

test('memory pressure unloads the older half of idle background tabs', async t => {
  const manager = createManager(t)
  const selected = manager.createTab({ route: '/history' })
  presentActive(manager)
  const tabs = []
  for (let index = 0; index < 5; index++) {
    const tab = await manager.createTabWithPreference({ route: `/channel/${index}`, makeActive: false })
    manager.markTabMounted(tab.id, tab.mountRevision)
    tab.lastActiveAt = index
    tabs.push(tab)
  }
  tabs[0].isPlaying = true
  selected.lastActiveAt = -1

  assert.equal(await manager.unloadLeastRecentlyUsedTabs(), 2)
  assert.deepEqual(
    [selected, ...tabs].map(tab => tab.loadState),
    ['loaded', 'loaded', 'unloaded', 'unloaded', 'loaded', 'loaded']
  )
})

test('memory pressure keeps the tabs the renderer still needs loaded', async t => {
  const manager = createManager(t)
  manager.createTab({ route: '/history' })
  presentActive(manager)
  const tabs = []
  for (let index = 0; index < 4; index++) {
    const tab = await manager.createTabWithPreference({ route: `/channel/${index}`, makeActive: false })
    manager.markTabMounted(tab.id, tab.mountRevision)
    tab.lastActiveAt = index
    tabs.push(tab)
  }

  assert.equal(await manager.unloadLeastRecentlyUsedTabs(100, [tabs[0].id, tabs[2].id, 'missing']), 2)
  assert.deepEqual(tabs.map(tab => tab.loadState), ['loaded', 'unloaded', 'loaded', 'unloaded'])
})

test('a renderer crash unloads every background tab, including playing ones', async t => {
  const manager = createManager(t)
  const selected = manager.createTab({ route: '/history' })
  presentActive(manager)
  const tabs = []
  for (let index = 0; index < 3; index++) {
    const tab = await manager.createTabWithPreference({ route: `/channel/${index}`, makeActive: false })
    if (index > 0) manager.markTabMounted(tab.id, tab.mountRevision)
    tabs.push(tab)
  }
  tabs[1].isPlaying = true

  await manager.unloadBackgroundTabs()
  assert.deepEqual([selected, ...tabs].map(tab => tab.loadState), ['loaded', 'unloaded', 'unloaded', 'unloaded'])
})

test('a renderer crash during a tab switch also unloads the previously presented tab', async t => {
  const manager = createManager(t)
  const previous = manager.createTab({ route: '/history' })
  presentActive(manager)
  const next = await manager.createTabWithPreference({ route: '/subscriptions', makeActive: true })
  assert.equal(manager.presentedTabId, previous.id)

  await manager.unloadBackgroundTabs()
  assert.equal(previous.loadState, 'unloaded')
  assert.notEqual(next.loadState, 'unloaded')
})

for (const [percentage, count] of [[25, 1], [75, 3], [NaN, 2]]) {
  test(`memory pressure unload percentage ${percentage} selects ${count} oldest tabs`, async t => {
    const manager = createManager(t)
    manager.createTab({ route: '/history' })
    presentActive(manager)
    const tabs = []
    for (let index = 0; index < 4; index++) {
      const tab = await manager.createTabWithPreference({ route: `/channel/${index}`, makeActive: false })
      manager.markTabMounted(tab.id, tab.mountRevision)
      tab.lastActiveAt = index
      tabs.push(tab)
    }
    assert.equal(await manager.unloadLeastRecentlyUsedTabs(percentage), count)
    assert.deepEqual(tabs.map(tab => tab.automaticallyUnloaded), tabs.map((_, index) => index < count))
    assert.equal(manager.getState().tabs.filter(tab => tab.automaticallyUnloaded).length, count)
    const snapshot = manager.getSessionData()
    const restored = createManager(t, 'restored-auto-unloaded', 2)
    await restored.restoreFromData(snapshot, { restoreTabLoadState: true })
    assert.equal(restored.getState().tabs.filter(tab => tab.automaticallyUnloaded).length, count)

    manager.loadTab(tabs[0].id)
    assert.equal(tabs[0].automaticallyUnloaded, false)
    manager.markTabMounted(tabs[0].id, tabs[0].mountRevision)
    await manager.unloadTab(tabs[0].id)
    assert.equal(tabs[0].automaticallyUnloaded, false, 'manual unloading has no automatic badge')
    if (count > 1) {
      manager.activateTab(tabs[1].id)
      assert.equal(tabs[1].automaticallyUnloaded, false, 'activation clears the badge')
    }
  })
}

test('app windows cannot navigate their document to another origin', t => {
  const manager = createManager(t)
  for (const [url, prevented] of [
    ['https://github.com/OpenTubeX/OpenTubeX/pull/1', true],
    ['file:///etc/passwd', true],
    ['app://bundle/index.html#/history', false]
  ]) {
    let defaultPrevented = false
    manager.browserWindow.webContents.emit('will-navigate', { url, preventDefault: () => { defaultPrevented = true } })
    assert.equal(defaultPrevented, prevented, url)
  }
})

test('repeated query parameters are collected without copying the accumulated values', () => {
  const count = 2_000
  // Rebuilding the array per occurrence copies about count² / 2 values. Count
  // the copied values, since a time limit also fails on a busy machine.
  let copied = 0
  const methods = ['concat', 'slice', 'flat', Symbol.iterator]
  const originals = methods.map(method => Array.prototype[method])
  methods.forEach((method, index) => {
    Array.prototype[method] = function (...args) {
      const result = originals[index].apply(this, args)
      copied += result.length ?? this.length
      return result
    }
  })
  let route
  try {
    route = getRouteFromUrl(`app://bundle/index.html#/search/test?${'q=x&'.repeat(count)}`)
  } finally {
    methods.forEach((method, index) => { Array.prototype[method] = originals[index] })
  }
  assert.equal(route.query.q.length, count)
  assert.ok(copied < 10 * count, `${copied} values copied`)
})

test('turning tabs off keeps the selected tab, opens pages in it, and brings the others back in place', async t => {
  t.after(() => TabManager.setTabsSetting('enableMobileTabs', true))
  const manager = createManager(t)
  const sent = []
  manager.browserWindow.webContents.send = (channel, payload) => sent.push([channel, payload])
  manager.markRendererReady()
  const saved = session(3)
  saved.activeTabId = 'tab-1'
  await manager.restoreFromData(saved, { restoreTabLoadState: true })
  presentActive(manager)

  // Also tabs that were opening when tabs turned off stay out of reach, and a
  // renderer request, such as the last tab of another device's session, leaves
  // the shown page as it is
  const opening = manager.createTabWithPreference({ route: '/history', makeActive: false })
  sent.length = 0
  const openingFromRenderer = manager.createTabWithPreference({ route: '/history', newTabOnly: true })
  TabManager.setTabsSetting('enableMobileTabs', false)
  assert.equal(await opening, null)
  assert.equal(await openingFromRenderer, null)
  assert.deepEqual(sent.filter(([channel]) => channel === IpcChannels.CHANGE_VIEW), [])
  assert.deepEqual([...manager.tabs.keys()], ['tab-1'])
  // The session keeps them for a restart
  assert.deepEqual(manager.getSessionData().tabs.map(tab => tab.id), ['tab-0', 'tab-1', 'tab-2'])
  assert.equal(manager.getSessionData().activeTabId, 'tab-1')

  sent.length = 0
  const opened = await manager.createTabWithPreference({ route: '/subscriptions', query: { tab: 'videos' } })
  assert.equal(opened.id, 'tab-1')
  assert.deepEqual(sent, [[IpcChannels.CHANGE_VIEW, { tabId: 'tab-1', route: '/subscriptions?tab=videos' }]])
  // A page sent to the background, such as from another device, waits for tabs
  assert.equal(await manager.createTabWithPreference({ route: '/history', makeActive: false }), null)
  // And the renderer's requests, such as another device's session, open nothing
  assert.equal(await manager.createTabWithPreference({ route: '/history', newTabOnly: true }), null)
  // A regular tab would keep an incognito page in the history
  assert.equal(await manager.createTabWithPreference({ route: '/history', isIncognito: true }), null)
  assert.equal(sent.length, 1)
  assert.equal(await manager.restoreClosedTab(), null)
  assert.equal(manager.duplicateTab('tab-1'), null)
  assert.equal(manager.tabs.size, 1)

  // A hidden tab saves its history only while it is remembered, and keeps it
  manager._hiddenTabs.tabs.get('tab-0').navigationHistory = [{ route: { path: '/history', query: {} }, title: 'History' }]
  manager._hiddenTabs.tabs.get('tab-0').persistNavigationHistory = true
  assert.ok(manager.getSessionData().tabs[0].history)
  TabManager.setHiddenNavigationHistoriesSaved(false)
  assert.equal(manager.getSessionData().tabs[0].history, undefined)
  TabManager.setHiddenNavigationHistoriesSaved(true)
  assert.ok(manager.getSessionData().tabs[0].history)

  TabManager.setTabsSetting('enableMobileTabs', true)
  assert.deepEqual([...manager.tabs.keys()], ['tab-0', 'tab-1', 'tab-2'])
  assert.equal(manager.activeTabId, 'tab-1')
  assert.deepEqual([...manager.tabs.values()].map(tab => tab.loadState), ['unloaded', 'loaded', 'unloaded'])
})

test('windows restore only their selected tab while tabs are off, and keep the others', async t => {
  t.after(() => TabManager.setTabsSetting('tvLayout', false))
  TabManager.setTabsSetting('tvLayout', true)
  const manager = createManager(t)
  const saved = session(3)
  saved.activeTabId = 'tab-1'
  await manager.restoreFromData(saved, { restoreTabLoadState: true })
  assert.deepEqual([...manager.tabs.keys()], ['tab-1'])
  assert.equal(manager.activeTabId, 'tab-1')
  assert.deepEqual(manager.getSessionData().tabs.map(tab => tab.id), ['tab-0', 'tab-1', 'tab-2'])

  TabManager.setTabsSetting('tvLayout', false)
  assert.deepEqual([...manager.tabs.keys()], ['tab-0', 'tab-1', 'tab-2'])
  assert.equal(manager.activeTabId, 'tab-1')
})

test('landing-page startups while tabs are off open it in the shown tab instead of adding hidden tabs', async t => {
  t.after(() => TabManager.setTabsSetting('enableMobileTabs', true))
  TabManager.setTabsSetting('enableMobileTabs', false)
  t.mock.method(TabManager, 'getStoredLandingRoute', async () => '/subscriptions')
  let saved = session(3)
  saved.activeTabId = 'tab-1'
  saved.tabs[1].isPinned = true
  for (let start = 0; start < 2; start++) {
    const manager = createManager(t)
    await manager.restoreFromData(saved, { loadLandingPage: true })
    const shown = [...manager.tabs.values()]
    assert.deepEqual(shown.map(tab => [tab.id, tab.route.path, tab.loadState]), [['tab-1', '/subscriptions', 'mounting']])
    assert.notEqual(shown[0].title, saved.tabs.find(tab => tab.id === 'tab-1').title)
    assert.equal(manager.activeTabId, 'tab-1')
    // Another page is open when the app closes
    manager.updateTabRoute('tab-1', { path: '/watch/video' })
    shown[0].title = 'Video'
    saved = structuredClone(manager.getSessionData())
    assert.deepEqual(saved.tabs.map(tab => tab.id).sort(), ['tab-0', 'tab-1', 'tab-2'])
    assert.equal(saved.tabs.find(tab => tab.id === 'tab-1').isPinned, true)
  }
})
