import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import test from 'node:test'

import { CapacitorTabService } from '../../src/renderer/tabs/CapacitorTabService.js'
import { tabMediaCoordinator } from '../../src/renderer/tabs/TabMediaCoordinator.js'
import {
  activateCapacitorTab,
  addCapacitorTab,
  completeCapacitorTabMount,
  createCapacitorTab,
  restoreCapacitorTabSession,
  toRuntimeTabState,
  unloadCapacitorTab
} from '../../src/renderer/tabs/capacitorTabState.js'

globalThis.window = {
  crypto: webcrypto,
  location: { origin: 'https://localhost' }
}
globalThis.localStorage = { setItem () {} }

const HOME_ROUTE = { path: '/home', fullPath: '/home', query: {} }
const WATCH_ROUTE = { path: '/watch/video', fullPath: '/watch/video', query: {} }

function createStore (session, presentedTabId = session.activeTabId) {
  let runtime = toRuntimeTabState(session, presentedTabId)
  const subscribers = new Set()
  const getters = {
    getLandingPage: 'home',
    getTabById: tabId => runtime.tabs.find(tab => tab.id === tabId),
    getWatchTimestamp: () => 0
  }
  Object.defineProperties(getters, {
    getTabs: { get: () => runtime.tabs },
    getClosedTabs: { get: () => runtime.closedTabs },
    getActiveTabId: { get: () => runtime.activeTabId },
    getActiveTab: { get: () => runtime.tabs.find(tab => tab.id === runtime.activeTabId) },
    getPresentedTabId: { get: () => runtime.presentedTabId },
    getTabsEnabled: { get: () => getters.getEnableMobileTabs !== false }
  })

  const state = { tabs: {} }
  Object.defineProperty(state.tabs, 'selectionRevision', {
    get: () => runtime.selectionRevision
  })

  return {
    get runtime () { return runtime },
    getters,
    state,
    subscribe(callback) {
      subscribers.add(callback)
      return () => subscribers.delete(callback)
    },
    commit (type, payload) {
      if (type === 'setTabsState') runtime = payload
      else if (type === 'setPresentedTab') runtime.presentedTabId = payload
      else if (type === 'setEnableMobileTabs') getters.getEnableMobileTabs = payload
      else if (type === 'setRememberTabNavigationHistory') getters.getRememberTabNavigationHistory = payload
      else throw new Error(`Unexpected mutation: ${type}`)
      for (const subscriber of subscribers) subscriber({ type, payload })
    }
  }
}

function createRouter () {
  return {
    currentRoute: { value: HOME_ROUTE },
    resolve (location) {
      if (typeof location === 'string') {
        return { path: location, fullPath: location, query: {} }
      }
      return {
        ...location,
        fullPath: location.fullPath || location.path,
        query: location.query || {}
      }
    }
  }
}

function createNavigation (store, presented = false) {
  return {
    projectTitle () {},
    requestPresentation: async tabId => {
      if (presented) store.commit('setPresentedTab', tabId)
      return presented
    },
    saveScroll () {}
  }
}

function createLoadedSession () {
  let session = restoreCapacitorTabSession(null, HOME_ROUTE, () => 'tab-a')
  session = completeCapacitorTabMount(session, 'tab-a', 1)
  return session
}

test('does not close or unload the presented tab while another tab is mounting', async () => {
  for (const action of ['closeTab', 'unloadTab']) {
    let session = createLoadedSession()
    session = addCapacitorTab(session, createCapacitorTab(WATCH_ROUTE, 'Video', 'tab-b'))
    const store = createStore(session, 'tab-a')
    const service = new CapacitorTabService(createRouter(), store, createNavigation(store))

    assert.equal(await service[action]('tab-a'), false)
    assert.equal(store.getters.getTabById('tab-a').loadState, 'loaded')
    assert.equal(store.getters.getPresentedTabId, 'tab-a')
  }
})

test('rolls back failed activation without discarding the target tab', async () => {
  let session = createLoadedSession()
  session = addCapacitorTab(session, createCapacitorTab(WATCH_ROUTE, 'Video', 'tab-b'))
  session = completeCapacitorTabMount(session, 'tab-b', 1)
  session = activateCapacitorTab(session, 'tab-a')
  session = unloadCapacitorTab(session, 'tab-b')
  const store = createStore(session)
  const service = new CapacitorTabService(createRouter(), store, createNavigation(store))

  assert.equal(await service.activateTab('tab-b'), false)
  assert.deepEqual(store.getters.getTabs.map(tab => tab.id), ['tab-a', 'tab-b'])
  assert.equal(store.getters.getTabById('tab-b').loadState, 'unloaded')
  assert.equal(store.getters.getActiveTabId, 'tab-a')
  assert.equal(store.getters.getPresentedTabId, 'tab-a')
})

test('rolls back a selection whose tab fails to mount and keeps the failure', async () => {
  let session = createLoadedSession()
  session = addCapacitorTab(session, createCapacitorTab(WATCH_ROUTE, 'Video', 'tab-b'), false)
  const store = createStore(session)
  const navigation = createNavigation(store, true)
  const service = new CapacitorTabService(createRouter(), store, navigation)
  const present = navigation.requestPresentation
  navigation.requestPresentation = async (tabId, revision) => {
    if (tabId !== 'tab-b') return present(tabId, revision)
    service.markTabMountFailed('tab-b', store.getters.getTabById('tab-b').mountRevision)
    return false
  }

  assert.equal(await service.activateTab('tab-b'), false)
  assert.equal(store.getters.getActiveTabId, 'tab-a')
  assert.equal(store.getters.getPresentedTabId, 'tab-a')
  assert.equal(store.getters.getTabById('tab-b').loadState, 'unloaded')
})

test('does not roll back over a newer tab selection', async () => {
  let session = createLoadedSession()
  session = addCapacitorTab(session, createCapacitorTab(WATCH_ROUTE, 'Video', 'tab-b'))
  session = activateCapacitorTab(session, 'tab-a')
  const previousRevision = session.selectionRevision
  const store = createStore(session)
  const navigation = createNavigation(store)
  navigation.requestPresentation = async () => {
    const newer = activateCapacitorTab(service.currentSession(), 'tab-a')
    store.commit('setTabsState', toRuntimeTabState(newer, 'tab-a'))
    return false
  }
  const service = new CapacitorTabService(createRouter(), store, navigation)

  assert.equal(await service.activateTab('tab-b'), false)
  assert.equal(store.getters.getActiveTabId, 'tab-a')
  assert.equal(store.runtime.selectionRevision, previousRevision + 2)
  assert.deepEqual(store.getters.getTabs.map(tab => tab.id), ['tab-a', 'tab-b'])
})

test('does not roll back over a reload while presentation is pending', async () => {
  let session = createLoadedSession()
  session = addCapacitorTab(session, createCapacitorTab(WATCH_ROUTE, 'Video', 'tab-b'))
  session = completeCapacitorTabMount(session, 'tab-b', 1)
  session = activateCapacitorTab(session, 'tab-a')
  const store = createStore(session)
  let finishPresentation
  const navigation = createNavigation(store)
  navigation.requestPresentation = () => new Promise(resolve => {
    finishPresentation = resolve
  })
  const service = new CapacitorTabService(createRouter(), store, navigation)

  const activation = service.activateTab('tab-b')
  assert.equal(await service.reloadTab('tab-b'), true)
  finishPresentation(false)

  assert.equal(await activation, false)
  assert.equal(store.getters.getActiveTabId, 'tab-b')
  assert.equal(store.getters.getTabById('tab-b').refreshKey, 1)
  assert.equal(store.getters.getTabById('tab-b').mountRevision, 2)
})

test('rolls back newly created tabs when presentation fails', async () => {
  const store = createStore(createLoadedSession())
  const service = new CapacitorTabService(createRouter(), store, createNavigation(store))
  const previousRevision = store.runtime.selectionRevision

  assert.equal(await service.createTab(WATCH_ROUTE), null)
  assert.deepEqual(store.getters.getTabs.map(tab => tab.id), ['tab-a'])
  assert.equal(store.getters.getActiveTabId, 'tab-a')
  assert.equal(store.getters.getPresentedTabId, 'tab-a')
  assert.equal(store.runtime.selectionRevision, previousRevision + 2)
})

test('restores the previous session when synced-tab presentation fails', async () => {
  const store = createStore(createLoadedSession())
  const service = new CapacitorTabService(createRouter(), store, createNavigation(store))

  const applied = await service.applySyncSessions([{
    activeTabId: 'tab-synced',
    tabs: [{
      id: 'tab-synced',
      title: 'Synced video',
      url: 'https://localhost/watch/synced',
      isPinned: false
    }]
  }])

  assert.equal(applied, false)
  assert.deepEqual(store.getters.getTabs.map(tab => tab.id), ['tab-a'])
  assert.equal(store.getters.getActiveTabId, 'tab-a')
  assert.equal(store.getters.getPresentedTabId, 'tab-a')
})

for (const action of ['openSyncedSession', 'applySyncSessions']) {
  test(`${action} opens Electron hash routes on mobile`, async () => {
    const store = createStore(createLoadedSession())
    const service = new CapacitorTabService(createRouter(), store, createNavigation(store, true))
    const synced = {
      activeTabId: 'desktop-watch',
      tabs: [{
        id: 'desktop-watch',
        title: 'Desktop video',
        url: 'app://bundle/index.html#/watch/video?timestamp=42#details',
        isPinned: true
      }]
    }

    assert.equal(await service[action](action === 'applySyncSessions' ? [synced] : synced), true)
    assert.equal(store.getters.getActiveTab.route.fullPath, '/watch/video?timestamp=42#details')
    assert.equal(store.getters.getActiveTab.isPinned, true)
  })
}

test('applied sessions keep unchanged pages mounted, load the others once selected, and follow each change', async t => {
  let session = createLoadedSession()
  session = addCapacitorTab(session, createCapacitorTab(WATCH_ROUTE, 'Video', 'tab-b'), false, 'end')
  session = completeCapacitorTabMount(session, 'tab-b', 1)
  session.closedTabs = [createCapacitorTab(WATCH_ROUTE, 'Closed video', 'closed')]
  const store = createStore(session)
  const service = new CapacitorTabService(createRouter(), store, createNavigation(store, true))
  t.after(() => service.dispose())
  const synced = (id, route) => ({ id, url: `app://bundle/index.html#${route}`, title: id })
  const windows = tabs => [
    { sessionId: 'other', activeTabId: 'x', tabs: [synced('x', '/stats')] },
    { sessionId: 'shown', activeTabId: 'tab-a', tabs }
  ]
  // The first window of a new set, and that one from then on
  assert.equal(await service.applySyncSessions(windows([synced('tab-a', '/home')]).reverse()), true)
  assert.equal(service.getSyncSessions()[0].sessionId, 'shown')
  assert.equal(store.getters.getTabById('tab-a').loadState, 'loaded')
  assert.deepEqual(store.getters.getClosedTabs.map(tab => tab.id), ['closed'])

  assert.equal(await service.applySyncSessions(windows([synced('tab-a', '/home'), synced('tab-c', '/history')])), true)
  assert.deepEqual(store.getters.getTabs.map(tab => [tab.id, tab.loadState]), [['tab-a', 'loaded'], ['tab-c', 'unloaded']])

  // The store follows applied pages only under another revision, and mounts them only under a newer one
  let { syncedNavigationRevision, mountRevision } = store.getters.getTabById('tab-a')
  for (const route of ['/stats', '/history']) {
    assert.equal(await service.applySyncSessions(windows([synced('tab-a', route)])), true)
    const tab = store.getters.getTabById('tab-a')
    assert.equal(tab.route.fullPath, route)
    assert.equal(tab.loadState, 'mounting')
    assert.ok(tab.syncedNavigationRevision > syncedNavigationRevision)
    assert.ok(tab.mountRevision > mountRevision);
    ({ syncedNavigationRevision, mountRevision } = tab)
    service.markTabMounted('tab-a', mountRevision)
  }
})

test('the saved session always names the shared window its tabs come from', async t => {
  const writes = []
  t.mock.method(globalThis.localStorage, 'setItem', (_key, value) => writes.push(JSON.parse(value)))
  const store = createStore(createLoadedSession())
  const navigation = createNavigation(store, true)
  const service = new CapacitorTabService(createRouter(), store, navigation)
  t.after(() => service.dispose())
  const windows = ids => ids.map(id => ({
    sessionId: `window of ${id}`, activeTabId: id, tabs: [{ id, url: 'app://bundle/index.html#/stats', title: id }]
  }))

  // Phones that never named their window find it by its tabs
  assert.equal(await service.applySyncSessions(windows(['tab-x', 'tab-a'])), true)
  assert.equal(service.getSyncSessions()[0].sessionId, 'window of tab-a')

  // The app may stop while the first page of another window opens, which may also fail
  navigation.requestPresentation = async () => { service.persist(); return false }
  assert.equal(await service.applySyncSessions(windows(['tab-x'])), false)
  service.persist()
  assert.deepEqual(writes.map(({ syncSessionId, tabs }) => [syncSessionId, tabs.map(tab => tab.id)]).slice(-2), [
    ['window of tab-x', ['tab-x']],
    ['window of tab-a', ['tab-a']],
  ])
})

test('tabs opened, and pages opened in a tab, since a sync read them stay', async t => {
  let session = createLoadedSession()
  session = addCapacitorTab(session, createCapacitorTab(WATCH_ROUTE, 'Closed elsewhere', 'closed'), false, 'end')
  const store = createStore(session)
  const service = new CapacitorTabService(createRouter(), store, createNavigation(store, true))
  t.after(() => service.dispose())
  const readTabs = service.getSyncSessions()[0].tabs
  const openedId = await service.createTab('/history', 'Opened')
  const apply = (route, tabs) => service.applySyncSessions([{
    sessionId: 'window', updatedAt: 5, activeTabId: 'tab-a', tabs: [{ id: 'tab-a', url: `app://bundle/index.html#${route}`, title: route }]
  }], tabs)
  const isNewer = () => service.getSyncSessions()[0].updatedAt > 5
  assert.equal(await apply('/home', readTabs), true)
  assert.deepEqual(store.getters.getTabs.map(tab => tab.id), ['tab-a', openedId])
  assert.equal(store.getters.getActiveTabId, openedId)

  const page = () => store.getters.getTabById('tab-a').route.fullPath
  assert.equal(await apply('/stats', readTabs.map(tab => ({ ...tab, url: 'app://bundle/index.html#/notes' }))), true)
  assert.equal(page(), '/home')
  // Newer than the synced session, so an older change of another device doesn't replace it
  assert.equal(isNewer(), true)
  assert.equal(await apply('/stats', readTabs), true)
  assert.equal(page(), '/stats')
})

test('opening the tabs of another device loads only the last one', async t => {
  const store = createStore(createLoadedSession())
  const service = new CapacitorTabService(createRouter(), store, createNavigation(store, true))
  t.after(() => service.dispose())
  const tabs = ['/history', '/stats', '/home'].map((route, index) => ({ id: `synced-${index}`, url: `https://localhost${route}`, title: route, isPinned: index === 0 }))
  assert.equal(await service.openSyncedSession({ tabs }), true)
  assert.deepEqual(store.getters.getTabs.map(tab => [tab.title, tab.isPinned, tab.loadState]), [
    ['/history', true, 'unloaded'],
    ['Home', false, 'loaded'],
    ['/stats', false, 'unloaded'],
    ['/home', false, 'mounting'],
  ])
})

test('mobile incognito tabs stay out of saved, synced and closed tabs', async t => {
  const writes = []
  t.mock.method(globalThis.localStorage, 'setItem', (_key, value) => writes.push(JSON.parse(value)))
  const store = createStore(createLoadedSession())
  const service = new CapacitorTabService(createRouter(), store, createNavigation(store, true))
  t.after(() => service.dispose())
  const incognitoId = await service.createTab('/watch/video', 'Private video', true, { incognito: true })
  assert.equal(store.getters.getTabById(incognitoId).isIncognito, true)

  service.persist()
  assert.deepEqual(writes.at(-1).tabs.map(tab => tab.id), ['tab-a'])
  assert.equal(writes.at(-1).activeTabId, 'tab-a')
  const [synced] = service.getSyncSessions()
  assert.deepEqual(synced.tabs.map(tab => tab.id), ['tab-a'])
  assert.equal(synced.activeTabId, 'tab-a')

  // Another device's session neither closes the incognito tab, leaves it, nor remounts its page
  const { mountRevision } = store.getters.getTabById(incognitoId)
  service.markTabMounted(incognitoId, mountRevision)
  assert.equal(store.getters.getTabById(incognitoId).loadState, 'loaded')
  assert.equal(await service.applySyncSessions([{
    activeTabId: 'tab-b',
    tabs: [{ id: 'tab-b', title: 'Synced', url: 'https://localhost/home', isPinned: false }]
  }]), true)
  assert.deepEqual(store.getters.getTabs.map(tab => tab.id), ['tab-b', incognitoId])
  assert.equal(store.getters.getActiveTabId, incognitoId)
  assert.equal(store.getters.getTabById(incognitoId).isIncognito, true)
  assert.equal(store.getters.getTabById(incognitoId).loadState, 'loaded')
  assert.equal(store.getters.getTabById(incognitoId).mountRevision, mountRevision)

  assert.equal(await service.closeTab(incognitoId), true)
  assert.deepEqual(store.getters.getClosedTabs, [])
})

test('uses tab actions on Android WebViews without Array.toReversed', async () => {
  let session = createLoadedSession()
  session = addCapacitorTab(session, createCapacitorTab(WATCH_ROUTE, 'Video', 'tab-b'))
  session = completeCapacitorTabMount(session, 'tab-b', 1)
  session = activateCapacitorTab(session, 'tab-a')
  const store = createStore(session)
  const service = new CapacitorTabService(createRouter(), store, createNavigation(store, true))
  const toReversed = Array.prototype.toReversed
  Array.prototype.toReversed = undefined

  try {
    assert.equal(await service.closeTab('tab-a'), true)
    assert.deepEqual(store.getters.getTabs.map(tab => tab.id), ['tab-b'])
  } finally {
    Array.prototype.toReversed = toReversed
  }
})

function createThreeTabSession() {
  let session = createLoadedSession()
  for (const id of ['tab-b', 'tab-c']) {
    session = addCapacitorTab(session, createCapacitorTab(WATCH_ROUTE, id, id), false)
    session = completeCapacitorTabMount(session, id, 1)
  }
  return activateCapacitorTab(session, 'tab-b')
}

for (const position of ['end', 'afterCurrent', 'afterCurrentInOrder']) {
  test(`mobile creates background tabs with position ${position}`, async () => {
    const store = createStore(createThreeTabSession())
    store.getters.getNewTabPosition = position
    const service = new CapacitorTabService(createRouter(), store, createNavigation(store, true))
    const first = await service.createTab(WATCH_ROUTE, '', false)
    const second = await service.createTab(WATCH_ROUTE, '', false)
    const expected = position === 'end'
      ? ['tab-a', 'tab-b', 'tab-c', first, second]
      : ['tab-a', 'tab-b', ...(position === 'afterCurrent' ? [second, first] : [first, second]), 'tab-c']
    assert.deepEqual(store.getters.getTabs.map(tab => tab.id), expected)
    assert.equal(store.getters.getActiveTabId, 'tab-b')
  })
}

for (const [action, focus] of [['closeTab', 'previousTab'], ['unloadTab', 'nextTab']]) {
  test(`mobile ${action} respects ${focus}`, async () => {
    const store = createStore(createThreeTabSession())
    store.getters.getTabCloseFocus = focus
    const service = new CapacitorTabService(createRouter(), store, createNavigation(store, true))
    assert.equal(await service[action]('tab-b'), true)
    assert.equal(store.getters.getActiveTabId, focus === 'previousTab' ? 'tab-a' : 'tab-c')
  })
}

for (const [action, focus] of ['unloadTab', 'closeTab'].flatMap(action => ['lastActiveTab', 'nextTab', 'previousTab'].map(focus => [action, focus]))) {
  test(`mobile ${action} of the active tab with ${focus} selects a loaded tab over unloaded ones`, async () => {
    let session = createLoadedSession()
    for (const id of ['tab-b', 'tab-c', 'tab-d']) {
      session = addCapacitorTab(session, createCapacitorTab(WATCH_ROUTE, id, id), false)
      session = completeCapacitorTabMount(session, id, 1)
    }
    const store = createStore(session)
    store.getters.getTabCloseFocus = focus
    const service = new CapacitorTabService(createRouter(), store, createNavigation(store, true))
    // The last active tab and both neighbors were unloaded to free memory
    await service.activateTab('tab-c')
    await service.activateTab('tab-b')
    await service.unloadTab('tab-a')
    await service.unloadTab('tab-c')

    assert.equal(await service[action]('tab-b'), true)
    assert.equal(store.getters.getActiveTabId, 'tab-d')
    assert.deepEqual(
      store.getters.getTabs.filter(tab => tab.id !== 'tab-d').map(tab => tab.loadState),
      action === 'closeTab' ? ['unloaded', 'unloaded'] : ['unloaded', 'unloaded', 'unloaded']
    )

    // Without a loaded tab left, one of the unloaded tabs loads instead
    assert.equal(await service[action]('tab-d'), true)
    assert.equal(store.getters.getActiveTab.loadState, 'mounting')
  })
}

test('mobile closes tabs opened from one page in turn, then returns to that page', async () => {
  let session = createLoadedSession()
  for (const id of ['tab-b', 'tab-c', 'tab-d']) {
    session = addCapacitorTab(session, createCapacitorTab(WATCH_ROUTE, id, id), false)
    session = completeCapacitorTabMount(session, id, 1)
  }
  const store = createStore(session)
  store.getters.getTabCloseFocus = 'lastActiveTab'
  const service = new CapacitorTabService(createRouter(), store, createNavigation(store, true))
  await service.activateTab('tab-c')

  for (const [closing, next] of [['tab-c', 'tab-d'], ['tab-d', 'tab-b'], ['tab-b', 'tab-a']]) {
    assert.equal(await service.closeTab(closing), true)
    assert.equal(store.getters.getActiveTabId, next)
  }
})

for (const behavior of ['loadAllTabs', 'restoreTabLoadState', 'loadLastActiveTab', 'emptySession']) {
  test(`mobile startup applies ${behavior}`, async () => {
    const session = unloadCapacitorTab(createThreeTabSession(), 'tab-c')
    const persisted = {
      ...session,
      tabs: session.tabs.map(({ loadState, ...tab }) => ({ ...tab, isUnloaded: loadState === 'unloaded' })),
    }
    const previousStorage = globalThis.localStorage
    let saved
    globalThis.localStorage = {
      getItem: () => JSON.stringify(saved ?? persisted),
      setItem: (_key, value) => { saved = JSON.parse(value) },
    }
    const store = createStore(createLoadedSession())
    store.getters.getStartupBehavior = behavior
    store.getters.getLandingPage = 'subscriptions'
    store.subscribe = () => () => {}
    const router = createRouter()
    router.afterEach = () => () => {}
    const navigation = createNavigation(store, true)
    navigation.projectRoute = async route => { router.currentRoute.value = route }
    navigation.restoreScroll = () => {}
    const service = new CapacitorTabService(router, store, navigation)
    try {
      await service.initialize({ path: '/', fullPath: '/' })
      if (behavior === 'emptySession') {
        assert.equal(store.getters.getTabs.length, 1)
        assert.equal(store.getters.getActiveTab.route.fullPath, '/subscriptions')
        assert.equal(store.getters.getClosedTabs.length, 0)
      } else {
        assert.equal(store.getters.getActiveTabId, 'tab-b')
        assert.deepEqual(store.getters.getTabs.map(tab => tab.loadState), {
          loadAllTabs: ['mounting', 'mounting', 'mounting'],
          restoreTabLoadState: ['mounting', 'mounting', 'unloaded'],
          loadLastActiveTab: ['unloaded', 'mounting', 'unloaded'],
        }[behavior])
        assert.deepEqual(saved.tabs.map(tab => tab.isUnloaded), store.getters.getTabs.map(tab => tab.isUnloaded))
        store.getters.getNewTabPosition = 'afterCurrentInOrder'
        const first = await service.createTab(WATCH_ROUTE, '', false)
        const second = await service.createTab(WATCH_ROUTE, '', false)
        service.persist()
        service.dispose()
        await service.initialize(HOME_ROUTE)
        const third = await service.createTab(WATCH_ROUTE, '', false)
        assert.deepEqual(store.getters.getTabs.map(tab => tab.id), ['tab-a', 'tab-b', first, second, third, 'tab-c'])
      }
    } finally {
      service.dispose()
      globalThis.localStorage = previousStorage
    }
  })
}

for (const rememberHistory of [true, false, undefined]) {
  test(`mobile navigation history persistence honors ${rememberHistory ?? 'the default'}`, async () => {
    const history = [HOME_ROUTE, WATCH_ROUTE, { path: '/history', fullPath: '/history' }]
      .map((route, index) => ({ route, title: route.fullPath, scroll: { left: 0, top: index * 100 } }))
    const tab = { ...createCapacitorTab(WATCH_ROUTE, 'Video', 'tab-a'), history, historyIndex: 1 }
    let saved = { tabs: [tab], closedTabs: [{ ...tab, id: 'closed-tab' }], activeTabId: tab.id }
    const previousStorage = globalThis.localStorage
    globalThis.localStorage = {
      getItem: () => JSON.stringify(saved),
      setItem: (_key, value) => { saved = JSON.parse(value) },
    }
    const store = createStore(createLoadedSession())
    store.getters.getRememberTabNavigationHistory = rememberHistory
    const router = createRouter()
    router.afterEach = () => () => {}
    const navigation = createNavigation(store, true)
    navigation.projectRoute = async route => { router.currentRoute.value = route }
    navigation.restoreScroll = () => {}
    const service = new CapacitorTabService(router, store, navigation)
    try {
      await service.initialize(HOME_ROUTE)
      for (const restored of [store.getters.getActiveTab, store.getters.getClosedTabs[0]]) {
        assert.equal(restored.history.length, rememberHistory === true ? 3 : 1)
        assert.equal(restored.historyIndex, rememberHistory === true ? 1 : 0)
        assert.equal(restored.route.fullPath, WATCH_ROUTE.fullPath)
      }
      for (const persisted of [...saved.tabs, ...saved.closedTabs]) {
        assert.equal(Object.hasOwn(persisted, 'history'), rememberHistory === true)
        assert.equal(Object.hasOwn(persisted, 'historyIndex'), rememberHistory === true)
      }
      if (rememberHistory === true) {
        assert.equal(store.getters.getActiveTab.history[1].scroll.top, 100)
        store.commit('setRememberTabNavigationHistory', false)
        for (const persisted of [...saved.tabs, ...saved.closedTabs]) {
          assert.equal(Object.hasOwn(persisted, 'history'), false)
          assert.equal(Object.hasOwn(persisted, 'historyIndex'), false)
        }
        // Turning persistence off must leave in-session back/forward navigation intact.
        assert.equal(store.getters.getActiveTab.history.length, 3)
        store.commit('setRememberTabNavigationHistory', true)
        assert.equal(saved.tabs[0].history.length, 3)
        assert.equal(saved.closedTabs[0].history.length, 3)
      }
    } finally {
      service.dispose()
      globalThis.localStorage = previousStorage
    }
  })
}

for (const existingLanding of [false, true]) {
  test(`mobile landing-page startup ${existingLanding ? 'reuses' : 'adds'} the landing tab and unloads the previous active tab`, async () => {
    const session = createThreeTabSession()
    const persisted = {
      ...session,
      tabs: session.tabs.map(tab => ({ ...tab, isUnloaded: false })),
    }
    const previousStorage = globalThis.localStorage
    globalThis.localStorage = { getItem: () => JSON.stringify(persisted), setItem() {} }
    const store = createStore(createLoadedSession())
    store.getters.getStartupBehavior = 'loadLandingPage'
    store.getters.getLandingPage = existingLanding ? 'home' : 'subscriptions'
    const router = createRouter()
    router.afterEach = () => () => {}
    const navigation = createNavigation(store, true)
    navigation.projectRoute = async route => { router.currentRoute.value = route }
    navigation.restoreScroll = () => {}
    const service = new CapacitorTabService(router, store, navigation)
    try {
      await service.initialize({ path: '/', fullPath: '/' })
      assert.equal(store.getters.getTabs.length, existingLanding ? 3 : 4)
      assert.equal(store.getters.getActiveTab.route.path, existingLanding ? '/home' : '/subscriptions')
      assert.equal(store.getters.getActiveTab.loadState, 'mounting')
      if (existingLanding) assert.equal(store.getters.getActiveTabId, 'tab-a')
      assert.ok(store.getters.getTabs.filter(tab => tab.id !== store.getters.getActiveTabId).every(tab => tab.loadState === 'unloaded'))
    } finally {
      service.dispose()
      globalThis.localStorage = previousStorage
    }
  })
}

test('tab mutation bursts produce one deferred session write and dispose flushes it', async t => {
  const store = createStore(createLoadedSession())
  const router = createRouter()
  router.afterEach = () => () => {}
  const navigation = createNavigation(store, true)
  const saved = []
  t.mock.method(localStorage, 'setItem', (_key, value) => saved.push(JSON.parse(value)))
  localStorage.getItem = () => null
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const service = new CapacitorTabService(router, store, navigation)
  await service.initialize(HOME_ROUTE)
  saved.length = 0
  service.setPinned(store.getters.getActiveTabId, true)
  service.setPinned(store.getters.getActiveTabId, false)
  assert.equal(saved.length, 0)
  t.mock.timers.tick(250)
  assert.equal(saved.length, 1)
  service.setPinned(store.getters.getActiveTabId, true)
  service.dispose()
  assert.equal(saved.length, 2)
  assert.equal(saved[1].tabs[0].isPinned, true)
  t.mock.timers.tick(1000)
  assert.equal(saved.length, 2)
})

test('the mobile tab budget protects pinned tabs, entered forms, editing and playback', t => {
  const originalDocument = globalThis.document
  globalThis.document = {
    querySelectorAll: () => [{
      dataset: { tabId: 'browse-2' },
      querySelector: () => null,
      querySelectorAll: () => [{ type: 'text', value: 'Unsaved draft', defaultValue: '' }],
    }],
    removeEventListener() {},
  }
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  })
  let session = createLoadedSession()
  for (let index = 0; index < 6; index++) {
    const tab = createCapacitorTab({ path: '/history', fullPath: '/history', query: {} }, '', `browse-${index}`)
    session = addCapacitorTab(session, tab, false)
    session.tabs = session.tabs.map(entry => ({ ...entry, loadState: 'loaded', isLoading: false }))
  }
  for (const [id, path] of [['player', '/watch/video'], ['editor', '/playlist/test']]) {
    session = addCapacitorTab(session, createCapacitorTab({ path, fullPath: path, query: {} }, '', id), false)
  }
  session.tabs = session.tabs.map(entry => ({ ...entry, loadState: 'loaded', isLoading: false, isPinned: entry.id === 'browse-0' }))
  const store = createStore(session)
  const service = new CapacitorTabService(createRouter(), store, createNavigation(store))
  service.lastPresented.set('browse-1', 10)
  service.enforceTabBudget()
  assert.deepEqual(store.getters.getTabs.filter(tab => tab.loadState === 'unloaded').map(tab => tab.id), ['browse-3', 'browse-4'])
  for (const id of ['tab-a', 'browse-0', 'browse-1', 'browse-2', 'browse-5', 'player', 'editor']) {
    assert.equal(store.getters.getTabById(id).loadState, 'loaded', id)
  }
  service.dispose()
})

test('memory pressure unloads the oldest background tabs, including pinned and player tabs', t => {
  let session = createLoadedSession()
  for (const [id, path] of [['browse-0', '/history'], ['browse-1', '/channel/a'], ['player', '/watch/video'], ['playing', '/watch/playing'], ['kept', '/history']]) {
    session = addCapacitorTab(session, createCapacitorTab({ path, fullPath: path, query: {} }, '', id), false)
  }
  session.tabs = session.tabs.map(entry => ({ ...entry, loadState: 'loaded', isLoading: false, isPinned: entry.id === 'browse-0' }))
  const store = createStore(session)
  const service = new CapacitorTabService(createRouter(), store, createNavigation(store))
  tabMediaCoordinator.setPlaybackState('playing', 'playing')
  t.after(() => tabMediaCoordinator.unregister('playing'))
  for (const [id, order] of [['player', 1], ['browse-0', 2], ['kept', 3], ['browse-1', 4]]) {
    service.lastPresented.set(id, order)
  }
  assert.equal(service.unloadLeastRecentlyUsedTabs(50, ['kept']), 2)
  assert.deepEqual(store.getters.getTabs.filter(tab => tab.loadState === 'unloaded').map(tab => tab.id), ['browse-0', 'player'])
  assert.equal(service.unloadLeastRecentlyUsedTabs(100, ['kept']), 1)
  assert.equal(store.getters.getTabById('browse-1').loadState, 'unloaded')
  for (const id of ['tab-a', 'playing', 'kept']) {
    assert.equal(store.getters.getTabById(id).loadState, 'loaded', id)
  }
  assert.equal(service.unloadLeastRecentlyUsedTabs(100, ['kept']), 0)
  service.dispose()
})

test('hiding the app flushes a pending session save immediately', async t => {
  const originalDocument = globalThis.document
  const document = new EventTarget()
  document.hidden = false
  globalThis.document = document
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  })
  const store = createStore(createLoadedSession())
  const router = createRouter()
  router.afterEach = () => () => {}
  localStorage.getItem = () => null
  const write = t.mock.method(localStorage, 'setItem')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const service = new CapacitorTabService(router, store, createNavigation(store, true))
  await service.initialize(HOME_ROUTE)
  const before = write.mock.callCount()
  service.setPinned(store.getters.getActiveTabId, true)
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(write.mock.callCount(), before + 1)
  assert.equal(JSON.parse(write.mock.calls.at(-1).arguments[1]).tabs[0].isPinned, true)
  service.dispose()
  t.mock.timers.tick(1000)
  assert.equal(write.mock.callCount(), before + 1)
})

test('mobile session writes coalesce across tasks and skip transient tab state', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const writes = []
  t.mock.method(globalThis.localStorage, 'setItem', (_key, value) => writes.push(JSON.parse(value)))
  const store = createStore(createLoadedSession())
  const service = new CapacitorTabService(createRouter(), store, createNavigation(store, true))
  t.after(() => service.dispose())
  service.persist()
  writes.length = 0
  store.runtime.tabs[0].title = 'First'
  service.schedulePersistence()
  t.mock.timers.tick(20)
  store.runtime.tabs[0].title = 'Final'
  service.schedulePersistence()
  assert.equal(writes.length, 0)
  t.mock.timers.tick(230)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].tabs[0].title, 'Final')
  store.runtime.tabs[0].isPlaying = true
  service.schedulePersistence()
  t.mock.timers.tick(250)
  assert.equal(writes.length, 1, 'runtime-only state does not write localStorage')
  store.runtime.tabs[0].title = 'Flushed on hide'
  service.schedulePersistence()
  service.flushOnPageHide()
  assert.equal(writes.length, 2)
  t.mock.timers.tick(250)
  assert.equal(writes.length, 2)
})

for (const behavior of ['loadLastActiveTab', 'loadLandingPage']) {
  test(`disabled mobile tabs show a single page with ${behavior} and keep the others across restarts`, async t => {
    let saved = createThreeTabSession()
    saved.closedTabs = [createCapacitorTab(WATCH_ROUTE, 'Closed video', 'closed')]
    const ids = saved.tabs.map(tab => tab.id)
    const activeId = saved.activeTabId
    let shownPath = saved.tabs.find(tab => tab.id === activeId).route.fullPath
    const storage = globalThis.localStorage
    globalThis.localStorage = {
      getItem: () => JSON.stringify(saved),
      setItem: (_key, value) => { saved = JSON.parse(value) }
    }
    t.after(() => { globalThis.localStorage = storage })
    const store = createStore(createLoadedSession())
    store.getters.getEnableMobileTabs = false
    store.getters.getStartupBehavior = behavior
    store.getters.getLandingPage = 'subscriptions'
    const router = createRouter()
    router.afterEach = () => () => {}
    const navigation = createNavigation(store, true)
    navigation.projectRoute = async route => { router.currentRoute.value = route }
    navigation.restoreScroll = () => {}
    let service
    for (let start = 0; start < 2; start++) {
      service = new CapacitorTabService(router, store, navigation)
      await service.initialize({ path: '/', fullPath: '/' })
      assert.deepEqual(store.getters.getTabs.map(tab => tab.id), [activeId])
      assert.equal(store.getters.getActiveTab.route.fullPath, behavior === 'loadLandingPage' ? '/subscriptions' : shownPath)
      assert.equal(store.getters.getClosedTabs.length, 0)
      // The saved session keeps the hidden tabs, and a landing page adds none
      assert.deepEqual(saved.tabs.map(tab => tab.id), ids)
      assert.equal(saved.activeTabId, activeId)
      assert.deepEqual(saved.closedTabs.map(tab => tab.id), ['closed'])
      assert.deepEqual(service.hiddenTabs.map(tab => tab.id), ids.filter(id => id !== activeId))
      if (start === 1) break
      // Another page is open when the app closes
      const current = service.currentSession()
      shownPath = '/stats'
      current.tabs[0].route = router.resolve(shownPath)
      service.commitSession(current)
      service.schedulePersistence()
      service.dispose()
    }
    t.after(() => service.dispose())
    assert.equal(await service.createTab(WATCH_ROUTE), null)
    assert.equal(await service.createTab(WATCH_ROUTE, 'Background video', false), null)
    assert.equal(await service.duplicateTab(store.getters.getActiveTabId), null)
    assert.equal(await service.restoreClosedTab(), null)
    const synced = { tabs: [{ id: 'synced', url: 'https://localhost/#/history' }], activeTabId: 'synced' }
    assert.equal(await service.applySyncSessions([synced]), false)
    assert.equal(await service.openSyncedSession(synced), false)
    assert.equal(store.getters.getTabs.length, 1)
    store.commit('setEnableMobileTabs', true)
    assert.deepEqual(store.getters.getTabs.map(tab => tab.id), ids)
    assert.deepEqual(service.hiddenTabs, [])
    assert.equal(store.getters.getActiveTabId, activeId)
    assert.ok(store.getters.getTabs.filter(tab => tab.id !== activeId).every(tab => tab.loadState === 'unloaded'))
    assert.deepEqual(store.getters.getClosedTabs.map(tab => tab.id), ['closed'])
    assert.ok(await service.createTab(WATCH_ROUTE, '', false))
    assert.equal(store.getters.getTabs.length, ids.length + 1)
  })
}

test('re-enabling mobile tabs restores the previous tabs', async t => {
  const storage = globalThis.localStorage
  let saved = createThreeTabSession()
  saved.tabs[1].isPinned = true
  saved.tabs.unshift(saved.tabs.splice(1, 1)[0])
  saved.closedTabs = [createCapacitorTab(WATCH_ROUTE, 'Closed video', 'closed')]
  globalThis.localStorage = {
    getItem: () => JSON.stringify(saved),
    setItem: (_key, value) => { saved = JSON.parse(value) }
  }
  t.after(() => { globalThis.localStorage = storage })
  const store = createStore(createLoadedSession())
  store.getters.getRememberTabNavigationHistory = true
  const router = createRouter()
  router.afterEach = () => () => {}
  const navigation = createNavigation(store, true)
  navigation.projectRoute = async route => { router.currentRoute.value = route }
  navigation.restoreScroll = () => {}
  const service = new CapacitorTabService(router, store, navigation)
  t.after(() => service.dispose())
  await service.initialize(HOME_ROUTE)
  const ids = store.getters.getTabs.map(tab => tab.id)
  const activeId = store.getters.getActiveTabId

  for (let cycle = 0; cycle < 2; cycle++) {
    store.commit('setEnableMobileTabs', false)
    assert.deepEqual(store.getters.getTabs.map(tab => tab.id), [activeId])
    assert.deepEqual(saved.tabs.map(tab => tab.id), ids)
    assert.deepEqual(saved.closedTabs.map(tab => tab.id), ['closed'])
    const current = service.currentSession()
    const tab = current.tabs[0]
    const route = router.resolve(cycle === 0 ? '/stats' : '/history')
    tab.route = route
    tab.history.push({ route, title: route.fullPath, scroll: { left: 0, top: 120 } })
    tab.historyIndex = tab.history.length - 1
    service.commitSession(current)
    store.commit('setEnableMobileTabs', true)
    assert.deepEqual(store.getters.getTabs.map(tab => tab.id), ids)
    assert.equal(store.getters.getActiveTabId, activeId)
    assert.equal(store.getters.getPresentedTabId, activeId)
    assert.equal(store.getters.getActiveTab.route.fullPath, route.fullPath)
    assert.equal(store.getters.getActiveTab.history.at(-1).scroll.top, 120)
    assert.equal(store.getters.getActiveTab.isPinned, true)
    assert.ok(store.getters.getTabs.filter(tab => tab.id !== activeId).every(tab => tab.loadState === 'unloaded'))
    assert.deepEqual(store.getters.getClosedTabs.map(tab => tab.id), ['closed'])
    assert.deepEqual(saved.tabs.map(tab => tab.id), ids)
  }

  // Also after a restart, with the page and history the shown tab had then
  store.commit('setEnableMobileTabs', false)
  const visited = () => store.getters.getActiveTab.history.map(({ route, scroll }) => [route.fullPath, scroll.top])
  const history = visited()
  service.dispose()
  const restarted = new CapacitorTabService(router, store, navigation)
  t.after(() => restarted.dispose())
  await restarted.initialize(HOME_ROUTE)
  assert.deepEqual(store.getters.getTabs.map(tab => tab.id), [activeId])
  store.commit('setEnableMobileTabs', true)
  assert.deepEqual(store.getters.getTabs.map(tab => tab.id), ids)
  assert.deepEqual(visited(), history)
  assert.equal(store.getters.getActiveTab.isPinned, true)
  assert.deepEqual(store.getters.getClosedTabs.map(tab => tab.id), ['closed'])
})

test('disabling mobile tabs preserves the presented page and history during a pending activation', async t => {
  const store = createStore(createLoadedSession())
  const router = createRouter()
  router.afterEach = () => () => {}
  const storage = globalThis.localStorage
  globalThis.localStorage = { getItem: () => null, setItem() {} }
  t.after(() => { globalThis.localStorage = storage })
  const navigation = createNavigation(store, true)
  const service = new CapacitorTabService(router, store, navigation)
  t.after(() => service.dispose())
  await service.initialize(HOME_ROUTE)
  const presented = store.getters.getActiveTab
  const history = presented.history
  let resolveActivation
  navigation.requestPresentation = (tabId) => {
    if (tabId === presented.id) return Promise.resolve(true)
    return new Promise(resolve => { resolveActivation = resolve })
  }
  const activation = service.createTab(WATCH_ROUTE)
  assert.equal(store.getters.getTabs.length, 2)
  assert.notEqual(store.getters.getActiveTabId, presented.id)
  store.commit('setEnableMobileTabs', false)
  resolveActivation(false)
  assert.equal(await activation, null)
  assert.deepEqual(store.getters.getTabs.map(tab => tab.id), [presented.id])
  assert.equal(store.getters.getPresentedTabId, presented.id)
  assert.equal(store.getters.getActiveTabId, presented.id)
  assert.deepEqual(store.getters.getActiveTab.history, history)
  assert.equal(store.getters.getClosedTabs.length, 0)
  store.commit('setEnableMobileTabs', true)
  assert.equal(store.getters.getTabs.length, 2)
  assert.equal(store.getters.getActiveTabId, presented.id)
  assert.equal(store.getters.getTabs[1].loadState, 'unloaded')
})
