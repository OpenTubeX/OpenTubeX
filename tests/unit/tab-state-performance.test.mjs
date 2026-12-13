import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { createStore } from 'vuex'
import { reconcilePendingTabOrder } from '../../src/renderer/tabs/pendingTabOrder.js'
import { cloneRoute, normalizeRoute } from '../../src/renderer/tabs/routes.js'

const source = readFileSync(new URL('../../src/renderer/store/modules/tabs.js', import.meta.url), 'utf8')
  .replace(/^import .*\n/gm, '')
  .replace(/^export default /m, 'const module = ')
  .replace(/^export /gm, '')

function createTabStore() {
  const module = vm.runInNewContext(`${source}; module`, {
    URL,
    URLSearchParams,
    cloneRoute,
    normalizeRoute,
    DEFAULT_VIDEO_ZOOM: 1,
    reconcilePendingTabOrder,
  })
  return createStore(module)
}

function snapshot(count = 100) {
  return {
    tabs: Array.from({ length: count }, (_, index) => ({
      id: `tab-${index}`,
      title: 'History',
      loadState: 'loaded',
      route: { path: '/history', fullPath: '/history' }
    })),
    groups: [{ id: 'group', name: 'Research' }],
    closedTabs: [{ id: 'closed', route: { path: '/home' }, title: 'Home' }],
  }
}

test('metadata updates preserve unrelated tab objects and collections', () => {
  const store = createTabStore()
  const payload = snapshot()
  store.commit('setTabsState', payload)
  const before = store.getters.getTabs.slice()
  const collections = [store.state.containerIds, store.state.groups, store.state.closedTabs]
  const next = structuredClone(payload)
  next.tabs[0].isLoading = true
  store.commit('setTabsState', next)
  assert.notEqual(store.getters.getTabs[0], before[0])
  for (let index = 1; index < before.length; index++) assert.equal(store.getters.getTabs[index], before[index])
  assert.equal(store.getters.getTabs[0].route, before[0].route)
  assert.equal(store.getters.getTabs[0].history, before[0].history)
  assert.equal(store.state.containerIds, collections[0])
  assert.equal(store.state.groups, collections[1])
  assert.equal(store.state.closedTabs, collections[2])
  const tabs = store.getters.getTabs
  store.commit('setTabsState', structuredClone(next))
  assert.equal(store.getters.getTabs, tabs, 'an unchanged snapshot does not invalidate the tab list')
})

test('tab ID lookup indexes once and follows additions, removals and navigation', () => {
  const store = createTabStore()
  const payload = snapshot()
  let reads = 0
  store.commit('setTabsState', payload)
  for (const tab of store.state.tabs) {
    const id = tab.id
    Object.defineProperty(tab, 'id', { enumerable: true, get() { reads++; return id } })
  }
  reads = 0
  for (let index = 0; index < 100; index++) assert.equal(store.getters.getTabById(`tab-${index}`).title, 'History')
  assert.ok(reads <= 100, `expected at most 100 ID reads, got ${reads}`)
  store.commit('setTabNavigation', { tabId: 'tab-0', route: { path: '/home' }, history: [], historyIndex: 0 })
  assert.equal(store.getters.getTabById('tab-0').route.path, '/home')
  store.commit('setTabsState', { tabs: [{ ...snapshot(1).tabs[0], id: 'new' }] })
  assert.equal(store.getters.getTabById('tab-0'), null)
  assert.equal(store.getters.getTabById('new').id, 'new')
})

test('stable snapshots retain local navigation and acknowledge optimistic reorders', () => {
  const store = createTabStore()
  const payload = snapshot(2)
  store.commit('setTabsState', payload)
  store.commit('setTabNavigation', { tabId: 'tab-0', route: { path: '/home' }, history: [{ route: { path: '/home' } }], historyIndex: 0 })
  store.commit('reorderTabsOptimistically', { tabIds: ['tab-1', 'tab-0'], requestId: 'reorder' })
  store.commit('setTabsState', structuredClone(payload))
  assert.equal(store.getters.getTabs[0].id, 'tab-1')
  assert.equal(store.getters.getTabById('tab-0').route.path, '/home')
  store.commit('setTabsState', { ...payload, tabs: payload.tabs.toReversed(), reorderRequestId: 'reorder' })
  assert.equal(store.state.pendingTabOrder, null)
  const remote = structuredClone(payload)
  remote.tabs[0].syncedNavigationRevision = 1
  store.commit('setTabsState', remote)
  assert.equal(store.getters.getTabById('tab-0').route.path, '/history')
})

test('unloading and reloading a tab keeps its back and forward history', () => {
  const store = createTabStore()
  const payload = snapshot(1)
  store.commit('setTabsState', payload)
  store.commit('setTabNavigation', {
    tabId: 'tab-0',
    route: { path: '/history', fullPath: '/history' },
    history: [
      { route: { path: '/home', fullPath: '/home' } },
      { route: { path: '/history', fullPath: '/history' } },
      { route: { path: '/trending', fullPath: '/trending' } }
    ],
    historyIndex: 1
  })
  for (const loadState of ['unloaded', 'mounting', 'loaded']) {
    const next = structuredClone(payload)
    next.tabs[0].loadState = loadState
    store.commit('setTabsState', next)
    const tab = store.getters.getTabById('tab-0')
    assert.deepEqual(tab.history.map(entry => entry.route.path), ['/home', '/history', '/trending'], loadState)
    assert.equal(tab.historyIndex, 1, loadState)
  }
})

test('tabs dropped into a group stay there until main acknowledges the drop, through later reorders', () => {
  const store = createTabStore()
  store.commit('setTabsState', snapshot(3))
  store.commit('reorderTabsOptimistically', { tabIds: ['tab-1', 'tab-0', 'tab-2'], requestId: 'join', groupChanges: { 'tab-1': 'group' } })
  store.commit('reorderTabsOptimistically', { tabIds: ['tab-1', 'tab-2', 'tab-0'], requestId: 'move', groupChanges: null })
  // Main acknowledges the first reorder, but the snapshot predates the second
  const ungrouped = { ...snapshot(3), tabs: snapshot(3).tabs.map(tab => ({ ...tab, groupId: null })) }
  store.commit('setTabsState', { ...ungrouped, reorderRequestId: 'join' })
  assert.deepEqual(store.state.tabs.map(tab => [tab.id, tab.groupId ?? null]), [['tab-1', 'group'], ['tab-2', null], ['tab-0', null]])
  store.commit('setTabsState', {
    ...snapshot(3),
    tabs: ['tab-1', 'tab-2', 'tab-0'].map(id => ({ ...snapshot(3).tabs.find(tab => tab.id === id), groupId: id === 'tab-1' ? 'group' : null })),
    reorderRequestId: 'move'
  })
  assert.equal(store.state.pendingTabGroupChanges, null)
  assert.equal(store.state.tabs[0].groupId, 'group')
})
