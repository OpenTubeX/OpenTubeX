import assert from 'node:assert/strict'
import test from 'node:test'
import { connectNativeCore } from '../helpers/native-core.mjs'

const { default: store } = await import('../../src/renderer/store/index.js')
const { restoreCapacitorTabSession } = await import('../../src/renderer/tabs/capacitorTabState.js')
const { syncSessions } = await import('../../src/renderer/helpers/sync-server.js')
const { tabApi } = await import('../../src/nativeCore/shell/tabs.js')
const { playerApi, playerSlices } = await import('../../src/nativeCore/api/player.js')
const { setTabServiceState } = await import('../../src/nativeCore/tabs/CapacitorTabService.js')
const core = await connectNativeCore(tabApi, playerApi)

/** A tab as TabStore.kt sends it. */
const tab = (id, routes, more = {}) => ({
  id,
  title: `Title of ${id}`,
  isPinned: false,
  isIncognito: false,
  isPlaying: false,
  isUnloaded: false,
  isLoading: false,
  loadState: 'loaded',
  mountRevision: 1,
  history: routes.map(route => ({ route, title: `Title of ${id}`, titlePending: false })),
  historyIndex: routes.length - 1,
  ...more,
})

test('sync leaves the tabs alone until the app told which are open, which it never does in the hidden page', async t => {
  t.after(() => store.commit('setSyncServerSharedTabs', false))
  const deviceId = 'A'.repeat(22)
  store.commit('setSyncServerDeviceId', deviceId)
  const session = id => ({ sessionId: 'mobile', updatedAt: 1, activeTabId: id, tabs: [{ id, url: 'app://bundle/index.html#/history', title: 'History', isPinned: false }] })
  /** Syncs with a server that has what the last sync left there. Returns the tabs it gets, if any. */
  const sync = async mode => {
    store.commit('setSyncServerSharedTabs', mode === 'shared')
    const known = {
      version: 1, mode, devices: { [deviceId]: { platform: 'mobile', sessions: [session('a')] } }, shared: mode === 'shared' ? [session('a')] : [], deletedSessions: {},
    }
    let uploaded
    await syncSessions({ getSessions: async () => structuredClone(known), putSessions: async document => { uploaded = document } }, store, known)
    return (mode === 'shared' ? uploaded?.shared : uploaded?.devices[deviceId].sessions)?.map(({ tabs }) => tabs.map(({ id }) => id))
  }
  assert.deepEqual([await sync('separate'), await sync('shared')], [undefined, undefined])
  setTabServiceState({ syncSessions: [session('b')] })
  assert.deepEqual([await sync('separate'), await sync('shared')], [[['b']], [['b']]])
})

test('the WebView interface and this one read the tabs that the app keeps', async () => {
  await core.call('shell.saveTabs', {
    tabs: [
      tab('a', ['/home'], { isPinned: true }),
      tab('b', ['/search/test?features=hd&features=live', '/watch/abcdefghijk?timestamp=5&oneTimeTimestamp=9'], { isUnloaded: true, placementOpenerTabId: 'a' }),
    ],
    closedTabs: [tab('x', ['/watch/abcdefghijk?oneTimeTimestamp=9', '/history'])],
    activeTabId: 'b',
    selectionRevision: 7,
    syncSessionId: 'shared-1',
    updatedAt: 1700000000000,
  })
  const saved = JSON.parse(localStorage.getItem('opentubex-capacitor-tabs'))
  assert.deepEqual(await core.call('shell.savedTabs'), saved)
  assert.deepEqual([saved.updatedAt, saved.syncSessionId], [1700000000000, 'shared-1'])
  const restored = restoreCapacitorTabSession(saved, { path: '/home', fullPath: '/home' })
  assert.deepEqual(restored.tabs.map(({ id, isPinned, loadState }) => [id, isPinned, loadState]), [['a', true, 'mounting'], ['b', false, 'unloaded']])
  assert.deepEqual(restored.tabs[1].history.map(entry => entry.route.fullPath), ['/search/test?features=hd&features=live', '/watch/abcdefghijk?timestamp=5'])
  assert.deepEqual(restored.tabs[1].history[0].route.query, { features: ['hd', 'live'] })
  assert.deepEqual([restored.tabs[1].route.path, restored.tabs[1].route.query], ['/watch/abcdefghijk', { timestamp: '5' }])
  assert.deepEqual([restored.activeTabId, restored.closedTabs.map(({ id }) => id)], ['b', ['x']])
  assert.equal(restored.closedTabs[0].history[0].route.fullPath, '/watch/abcdefghijk')
})

test('a tab with a broken address does not cost the core the other tabs', async () => {
  await core.call('shell.setTabs', {
    tabs: [tab('broken', ['//[']), tab('private', ['/home'], { isIncognito: true })],
    closedTabs: [tab('closed', ['//:'])],
    activeTabId: 'broken',
    presentedTabId: 'broken',
    selectionRevision: 1,
    syncSessions: [],
  })
  assert.equal(store.getters.getTabIncognito('private'), true)
  assert.equal(store.getters.getTabById('broken').route.path, '/')
})

test('the player options of a tab outlive changes to the tabs, but not the setting that shows their control', async t => {
  const settings = ['ShowSkipSilenceButton', 'EnableSkipSilenceByDefault', 'ShowHideVideoToggle']
  t.after(() => settings.forEach(name => store.commit(`set${name}`, false)))
  settings.forEach(name => store.commit(`set${name}`, true))
  const options = tabId => {
    const { skipSilence, hideVideo } = playerSlices['player.options']({ tabId })
    return { skipSilence, hideVideo }
  }
  const setTabs = () => core.call('shell.setTabs', {
    tabs: ['own', 'usual'].map(id => tab(id, ['/home'])), closedTabs: [], activeTabId: 'own', presentedTabId: 'own', selectionRevision: 1, syncSessions: [],
  })
  await setTabs()
  await core.call('player.setOption', { tabId: 'own', option: 'skipSilence', value: false })
  await core.call('player.setOption', { tabId: 'own', option: 'hideVideo', value: true })
  await setTabs()
  assert.deepEqual([options('own'), options('usual')], [{ skipSilence: false, hideVideo: true }, { skipSilence: true, hideVideo: false }])

  await store.dispatch('updateShowSkipSilenceButton', false)
  await store.dispatch('updateShowHideVideoToggle', false)
  await setTabs()
  assert.deepEqual([options('own'), options('usual')], Array(2).fill({ skipSilence: false, hideVideo: false }))
})
