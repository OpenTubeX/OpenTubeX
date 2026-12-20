import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { computed, effectScope, nextTick, reactive, watch } from 'vue'
import { createMemoryHistory, createRouter, START_LOCATION } from 'vue-router'
import { createStore } from 'vuex'
import { reconcilePendingTabOrder } from '../../src/renderer/tabs/pendingTabOrder.js'
import { cloneRoute, normalizeRoute } from '../../src/renderer/tabs/routes.js'
import { tabLifecycleService } from '../../src/renderer/tabs/TabLifecycleService.js'
import { getRouteDerivedTitle } from '../../src/internalRoutes.js'

const storeSource = readFileSync(new URL('../../src/renderer/store/modules/tabs.js', import.meta.url), 'utf8')
  .replace(/^import .*\n/gm, '')
  .replace(/^export default /m, 'const module = ')
  .replace(/^export /gm, '')
const navigationSource = readFileSync(new URL('../../src/renderer/tabs/TabNavigationService.js', import.meta.url), 'utf8')
  .replace(/^import[\s\S]*?from ['"][^'"]+['"]\n/gm, '')
  .replace(/^export default .*$/gm, '')
  .replace(/^export /gm, '')
const contextSource = readFileSync(new URL('../../src/renderer/tabs/TabContext.js', import.meta.url), 'utf8')
  .replace(/^import .*\n/gm, '')
  .replace(/^export /gm, '')

function mountBrowsingTitle(t, store, navigation, fullPath = '/channel/UC-test') {
  const route = reactive(navigation.resolve(fullPath))
  const unmount = []
  const scope = effectScope()
  const setTitle = scope.run(() => vm.runInNewContext(`${contextSource}; useTabTitle()`, {
    computed,
    watch,
    inject: key => key === 'tabRoute' ? route : key.description === 'logical-tab-id' ? 'tab' : null,
    onBeforeUnmount: callback => unmount.push(callback),
    process: { env: { IS_ELECTRON: true, IS_NATIVE: true } },
    store,
    getTabNavigationService: () => navigation,
  }))
  t.after(() => {
    unmount.forEach(callback => callback())
    scope.stop()
  })
  return { route, setTitle }
}

function setup(viewTransitions = {}) {
  const module = vm.runInNewContext(`${storeSource}; module`, {
    URL,
    URLSearchParams,
    cloneRoute,
    normalizeRoute,
    DEFAULT_VIDEO_ZOOM: 1,
    reconcilePendingTabOrder,
  })
  const store = createStore(module)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/channel/:id', name: 'channel', component: {} },
      { path: '/watch/:id', name: 'watch', component: {} },
      { path: '/external-media', component: {} },
      { path: '/subscriptions', name: 'subscriptions', component: {}, meta: { title: 'Subscriptions' } },
    ],
  })
  const Service = vm.runInNewContext(`${navigationSource}; TabNavigationService`, {
    cloneRoute,
    normalizeRoute,
    tabLifecycleService,
    nextTick,
    START_LOCATION,
    translateWindowTitle: title => title,
    getRouteDerivedTitle,
    runPendingViewTransition: run => run(),
    cancelPendingViewTransition: () => {},
    hasPendingViewTransition: () => false,
    getViewTransitionRequestId: () => 0,
    window: { setTimeout: () => 0, clearTimeout() {} },
    ...viewTransitions,
  })
  const navigation = new Service(router, store)
  store.commit('setTabsState', {
    tabs: [{
      id: 'tab',
      title: 'Test channel',
      loadState: 'loaded',
      route: { path: '/channel/UC-test', fullPath: '/channel/UC-test' },
    }]
  })
  return { store, router, navigation, tab: () => store.getters.getTabById('tab') }
}

test('minimizing Watch restores the loaded channel name without requiring its view to reload', async () => {
  const { navigation, tab } = setup()
  await navigation.push('tab', { path: '/watch/video', state: { tabTitle: 'Test video' } })
  await navigation.back('tab')
  assert.equal(tab().route.path, '/channel/UC-test')
  assert.equal(tab().contentTitle, 'Test channel')
  assert.equal(tab().history[tab().historyIndex].title, 'Test channel')
  await navigation.forward('tab')
  assert.equal(tab().contentTitle, 'Test video')
  await navigation.back('tab')
  assert.equal(tab().contentTitle, 'Test channel')
})

test('a page replacing its own route keeps its title', async () => {
  const { navigation, tab } = setup()
  await navigation.replace('tab', { path: '/channel/UC-test', query: { tab: 'clips' } })
  assert.equal(tab().contentTitle, 'Test channel')
  assert.equal(tab().history[tab().historyIndex].title, 'Test channel')

  await navigation.replace('tab', '/watch/video')
  assert.equal(tab().contentTitle, '/watch/video', 'another page waits for its own title')

  // The next Short in a feed replaces the previous one's history entry.
  navigation.setTitle('tab', 'Test video')
  await navigation.replace('tab', '/watch/other')
  assert.equal(tab().contentTitle, '/watch/other', 'another video waits for its own title')
  assert.equal(tab().history.length, 1)
  assert.equal(tab().history[tab().historyIndex].titlePending, true)
})

test('a Short queued behind Back does not replace the page Back reached', async () => {
  const { navigation, tab } = setup()
  await navigation.push('tab', '/watch/first')
  await Promise.all([
    navigation.back('tab'),
    navigation.replace('tab', { path: '/watch/second', state: { replacesPath: '/watch/first' } }),
  ])
  assert.equal(tab().route.path, '/channel/UC-test')
  assert.equal(tab().history[0].route.path, '/channel/UC-test')
  assert.equal(tab().history.some(entry => entry.route.path === '/watch/second'), false)
})

test('history restores an unresolved Watch title without marking its metadata resolved', async () => {
  const { navigation, tab } = setup()
  await navigation.push('tab', { path: '/watch/video', state: { tabTitle: 'Test video' } })
  await navigation.push('tab', '/subscriptions')
  // Model an unresolved entry restored from a saved session.
  tab().history[1].title = '/watch/video'
  tab().history[1].titlePending = true
  await navigation.back('tab')
  assert.equal(tab().contentTitle, '/watch/video')
  assert.equal(tab().history[1].titlePending, true)
  await navigation.back('tab')
  assert.equal(tab().contentTitle, 'Test channel')
  assert.equal(tab().history.length, 2, 'the unresolved Watch entry is still discarded on exit')
})

test('a channel finishing behind Watch cannot replace the video tab title or history', async t => {
  const { store, navigation, tab } = setup()
  const channel = mountBrowsingTitle(t, store, navigation)
  await navigation.push('tab', { path: '/watch/video', state: { tabTitle: 'Test video' } })
  channel.setTitle('Test channel')
  assert.equal(tab().contentTitle, 'Test video')
  assert.equal(tab().history[tab().historyIndex].title, 'Test video')
  await navigation.push('tab', '/channel/UC-test')
  assert.equal(tab().contentTitle, 'Test channel', 'the late channel title is available when reopened')
  await navigation.back('tab')
  assert.equal(tab().contentTitle, 'Test video', 'returning to the video preserves its history title')
})

test('a retained channel title cannot carry over to a different channel', async t => {
  const { store, navigation, tab } = setup()
  const channel = mountBrowsingTitle(t, store, navigation)
  channel.setTitle('Test channel')
  await navigation.push('tab', { path: '/watch/video', state: { tabTitle: 'Test video' } })
  await navigation.push('tab', '/channel/UC-other')
  Object.assign(channel.route, navigation.resolve('/channel/UC-other'))
  await nextTick()
  assert.equal(tab().contentTitle, '/channel/UC-other', 'the new channel waits for its own metadata')
  channel.setTitle('Another channel')
  assert.equal(tab().contentTitle, 'Another channel')
})

for (const mode of ['push', 'replace']) {
  test(`${mode} to the same restored external URL preserves its resolved title and history`, async () => {
    const { store, navigation } = setup()
    const query = { url: 'https://www.twitch.tv/videos/123456789' }
    // The main process serializes saved tab routes with URLSearchParams,
    // which escapes ':' and '/' differently from Vue Router.
    const route = { path: '/external-media', query, fullPath: `/external-media?${new URLSearchParams(query)}` }
    store.commit('setTabsState', { tabs: [{ id: 'restored', route, title: 'A Twitch broadcast', loadState: 'loaded' }] })
    await navigation[mode]('restored', { path: '/external-media', query })
    assert.equal(store.getters.getTabById('restored').contentTitle, 'A Twitch broadcast')
    assert.equal(store.getters.getTabById('restored').history.length, 1)

    await navigation.push('restored', { path: '/external-media', query: { url: 'https://www.twitch.tv/other' } })
    const changed = store.getters.getTabById('restored')
    assert.equal(changed.contentTitle, changed.route.fullPath, 'different media still clears the old title')
    assert.equal(changed.history.length, 2)
  })
}

test('a known title shows from the start of a navigation, and loading placeholders keep it', async t => {
  const { store, navigation, tab } = setup()
  const titles = []
  const original = navigation.setTitle.bind(navigation)
  navigation.setTitle = (tabId, title, options) => {
    titles.push(title)
    return original(tabId, title, options)
  }
  await navigation.push('tab', { path: '/channel/UC-other', state: { tabTitle: 'Another channel' } })
  assert.deepEqual(titles, ['Another channel', 'Another channel'], 'the route never shows as the title')

  const page = mountBrowsingTitle(t, store, navigation, '/channel/UC-other')
  page.setTitle('Twitch', { placeholder: true })
  assert.equal(tab().contentTitle, 'Another channel')

  await navigation.push('tab', '/channel/UC-third')
  Object.assign(page.route, navigation.resolve('/channel/UC-third'))
  await nextTick()
  page.setTitle('Twitch', { placeholder: true })
  assert.equal(tab().contentTitle, 'Twitch', 'a page without a known title shows the placeholder')
})

test('a click made while a navigation waits for its morph destination opens without a morph', async () => {
  let requestId = 1
  const loads = []
  const morphed = []
  const cancelled = []
  const { store, router, navigation, tab } = setup({
    hasPendingViewTransition: () => !cancelled.length,
    getViewTransitionRequestId: () => requestId,
    cancelPendingViewTransition: id => cancelled.push(id),
    loadMorphDestination: () => new Promise(resolve => loads.push(resolve)),
    runPendingViewTransition: async update => {
      await update()
      morphed.push(store.getters.getTabById('tab').route.path)
    },
    // A presented navigation waits for a frame and restores the scroll position.
    isAppHidden: () => true,
    window: { setTimeout: () => 0, clearTimeout() {}, scrollX: 0, scrollY: 0, scrollTo() {} },
  })
  await router.push('/channel/UC-test')
  store.commit('setPresentedTab', 'tab')
  const first = navigation.push('tab', '/watch/first')
  await new Promise(resolve => setTimeout(resolve))
  // The second click requests its own morph while the first navigation waits.
  requestId = 2
  const second = navigation.push('tab', '/watch/second')
  loads.shift()()
  await Promise.all([first, second])
  assert.equal(tab().route.path, '/watch/second')
  assert.deepEqual(cancelled, [2], 'the first navigation hides the second click\'s thumbnail')
  assert.deepEqual(morphed, ['/watch/second'], 'the second navigation runs without its cancelled morph')
})
