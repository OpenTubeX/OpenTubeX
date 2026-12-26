import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { createRouter, createWebHashHistory } from 'vue-router'
import { createStore } from 'vuex'

import { stubGlobals } from '../helpers/globals.mjs'
import { loadModule } from '../helpers/load-module.mjs'

const paths = tab => tab.history.map(entry => entry.route.fullPath)

async function waitFor(condition, message) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (condition()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.fail(message)
}

/** A browser window that the app can load in more than once, which keeps its history like a reload. */
function openBrowser(t, address = '') {
  const { window } = new JSDOM('<!doctype html><body></body>', { url: `http://localhost/${address}`, pretendToBeVisual: true })
  window.scrollTo = () => {}
  t.after(() => window.close())
  stubGlobals(t, {
    window,
    document: window.document,
    history: window.history,
    location: window.location,
    sessionStorage: window.sessionStorage,
  })

  let stopPrevious = () => {}
  return {
    window,
    async load() {
      stopPrevious()
      const { TabNavigationService } = await loadModule('src/renderer/tabs/TabNavigationService.js', { isAppHidden: () => true })
      const { WebTab } = await loadModule('src/renderer/tabs/WebTab.js')
      const store = createStore({
        modules: { tabs: (await loadModule('src/renderer/store/modules/tabs.js')).default },
        mutations: { setAppTitle() {} },
      })
      Object.defineProperty(store.getters, 'getLandingPage', { value: 'subscriptions' })
      const history = createWebHashHistory()
      const router = createRouter({
        history,
        routes: ['/', '/subscriptions', '/history', '/search/:query', '/watch/:id'].map(path => ({ path, component: {} })),
      })
      const navigation = new TabNavigationService(router, store)
      const webTab = new WebTab(router, store, navigation)
      stopPrevious = () => {
        window.dispatchEvent(new window.Event('pagehide'))
        webTab.dispose()
        history.destroy()
      }
      await router.push(window.location.hash.slice(1) || '/')
      await webTab.initialize()

      const app = {
        navigation,
        get tab() { return store.getters.getTabById('web') },
        /** Waits until the browser's address and the tab both show the page. */
        async shows(path, message) {
          await waitFor(() => app.tab.route.fullPath === path && window.location.hash === `#${path}` && webTab.isInSync(),
            `${message}: tab ${app.tab.route.fullPath}, address ${window.location.hash}`)
        },
      }
      return app
    },
  }
}

test('the web app\'s tab and the browser\'s history move together', async t => {
  const { window, load } = openBrowser(t)
  const app = await load()
  await app.shows('/subscriptions', 'starts on the landing page')

  await app.navigation.push('web', '/watch/one')
  await app.navigation.push('web', '/history')
  await app.shows('/history', 'opens pages')
  const { length } = window.history

  window.history.back()
  await app.shows('/watch/one', 'follows the browser\'s Back button')
  await app.navigation.go('web', -1)
  await app.shows('/subscriptions', 'takes the browser back')
  window.history.go(2)
  await app.shows('/history', 'follows a jump over several entries')
  assert.deepEqual(paths(app.tab), ['/subscriptions', '/watch/one', '/history'])
  assert.equal(window.history.length, length, 'moving adds no entries')

  window.history.back()
  await app.shows('/watch/one', 'goes back before the edited address')
  window.location.hash = '#/search/edited'
  await app.shows('/search/edited', 'follows an edited address')
  assert.deepEqual(paths(app.tab), ['/subscriptions', '/watch/one', '/search/edited'], 'replaces the forward entries')
  window.history.back()
  await app.shows('/watch/one', 'leaves the edited address')
})

test('a reload gives the web app\'s tab its history back', async t => {
  const { window, load } = openBrowser(t, '#/search/deep')
  let app = await load()
  await app.navigation.push('web', '/watch/one')
  await app.navigation.push('web', '/history')
  window.history.back()
  await app.shows('/watch/one', 'goes back before the reload')

  app = await load()
  await app.shows('/watch/one', 'keeps the page')
  assert.deepEqual(paths(app.tab), ['/search/deep', '/watch/one', '/history'])
  await app.navigation.go('web', 1)
  await app.shows('/history', 'goes forward after the reload')

  // Such as after a browser crash
  window.history.back()
  await app.shows('/watch/one', 'goes back before the storage is lost')
  const reload = load()
  window.sessionStorage.clear()
  app = await reload
  await app.shows('/watch/one', 'keeps the page without its saved history')
  assert.deepEqual(paths(app.tab), ['/search/deep', '/watch/one', '/history'], 'the browser still knows the pages beside it')
  window.history.back()
  await app.shows('/search/deep', 'goes back without the saved history')
})

test('the mini player\'s next video replaces the entry that the browser goes back to', async t => {
  const { window, load } = openBrowser(t, '#/watch/one')
  const app = await load()
  await app.navigation.push('web', '/history')
  await app.shows('/history', 'leaves the video')

  const route = app.navigation.resolve('/watch/two')
  app.navigation.updateRetainedWatchEntry('web', 0, '/watch/one', { route, title: 'Two' })
  window.history.back()
  await app.shows('/watch/two', 'returns to the video that plays')
  assert.deepEqual(paths(app.tab), ['/watch/two', '/history'])
  window.history.forward()
  await app.shows('/history', 'keeps the page after it')
})
