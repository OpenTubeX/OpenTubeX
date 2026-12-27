import assert from 'node:assert/strict'
import test from 'node:test'

import { inert, loadModule } from '../helpers/load-module.mjs'
import { loadSyncServer, loadSyncStore } from '../helpers/sync-server.mjs'

const loadUtils = stand => loadModule('src/renderer/helpers/utils.js', { rememberOpenedTabAvatar() {}, ...stand }, { shallow: true })

test('Android background tab confirmation waits for successful creation', async () => {
  const { promise: creation, resolve: finishCreation } = Promise.withResolvers()
  const toasts = []
  const { openInternalPath } = await loadUtils({
    process: { env: { IS_CAPACITOR: true, IS_IOS: false } },
    getCapacitorTabService: () => ({
      tabsEnabled: true,
      // An incognito tab leaves the news of what it shows unread.
      store: { getters: { getTabIncognito: () => true } },
      createTab: (route, title, active, { incognito }) => {
        assert.deepEqual(route, { path: '/history', query: undefined })
        assert.equal(title, 'History')
        assert.equal(active, false)
        assert.equal(incognito, true, 'a link from an incognito tab stays incognito after a switch to another tab')
        return creation
      }
    }),
    getTabNavigationService: () => ({
      store: { getters: { getTabIncognito: tabId => tabId === 'incognito' } },
      getPresentedTabId: () => 'regular'
    }),
    i18n: { global: { t: key => key } },
    showToast: message => toasts.push(message)
  })
  const opening = openInternalPath({ path: '/history', title: 'History', thumbnail: 'video-thumbnail.jpg', doCreateNewTab: true, makeActive: false, tabId: 'incognito' })
  assert.deepEqual(toasts, [])
  finishCreation('new-tab')
  assert.equal(await opening, 'new-tab')
  assert.deepEqual(toasts, [{ message: 'Context Menu.Opened in a Background Tab', image: 'video-thumbnail.jpg' }])
})

test('Android does not confirm a background tab when creation rejects', async () => {
  const error = new Error('Creation failed')
  const { openInternalPath } = await loadUtils({
    process: { env: { IS_CAPACITOR: true } },
    getCapacitorTabService: () => ({
      tabsEnabled: true,
      createTab: () => Promise.reject(error)
    }),
    getTabNavigationService: () => ({
      store: { getters: { getTabIncognito: () => false } },
      getPresentedTabId: () => 'regular'
    }),
    showToast: () => assert.fail('Confirmed an unsuccessful tab creation')
  })
  const opening = openInternalPath({ path: '/history', doCreateNewTab: true, makeActive: false })
  await assert.rejects(opening, error)
})

for (const newWindow of [true, false]) {
  test(`mobile modified navigation stays in the current page with tabs disabled (${newWindow ? 'window' : 'tab'})`, async () => {
    const calls = []
    const { openInternalPath } = await loadUtils({
      process: { env: { IS_CAPACITOR: true } },
      getCapacitorTabService: () => ({
        tabsEnabled: false,
        createTab: () => assert.fail('Created a hidden tab')
      }),
      getTabNavigationService: () => ({
        store: { getters: { getTabIncognito: () => false } },
        getPresentedTabId: () => 'regular',
        pushPresented: route => calls.push(route)
      })
    })
    openInternalPath({
      path: '/history',
      query: { search: 'test' },
      doCreateNewTab: !newWindow,
      doCreateNewWindow: newWindow,
      makeActive: false
    })
    // A regular tab would keep an incognito page in its history
    openInternalPath({ path: '/search/private', doCreateNewTab: !newWindow, doCreateNewWindow: newWindow, incognito: true })
    assert.deepEqual(calls, [{ path: '/history', query: { search: 'test' }, state: undefined }])
  })
}

test('desktop Ctrl- and middle-clicks stay in the current page with tabs disabled', async () => {
  const calls = []
  let presentedTabId = 'regular'
  const { openInternalPath } = await loadUtils({
    process: { env: { IS_ELECTRON: true } },
    window: { ftElectron: { tabs: { create: () => assert.fail('Created a hidden tab') } } },
    getTabNavigationService: () => ({
      store: { getters: { getTabsEnabled: false, getTabIncognito: tabId => tabId === 'incognito' } },
      getPresentedTabId: () => presentedTabId,
      pushPresented: route => calls.push(route)
    })
  })
  openInternalPath({ path: '/history', title: 'History', doCreateNewTab: true, makeActive: false })
  // A regular tab would keep an incognito page in its history
  openInternalPath({ path: '/search/private', doCreateNewTab: true, incognito: true })
  // unless it opens in the incognito tab it was requested in
  openInternalPath({ path: '/search/requested', incognito: true, tabId: 'incognito' })
  presentedTabId = 'incognito'
  openInternalPath({ path: '/search/private', doCreateNewTab: true, incognito: true })
  assert.deepEqual(calls, [
    { path: '/history', query: undefined, state: { tabTitle: 'History' } },
    { path: '/search/requested', query: undefined, state: undefined },
    { path: '/search/private', query: undefined, state: undefined }
  ])
})

/** A store whose tabs turn off with the setting, read when sync checks it */
function syncStore(settings, extra = {}) {
  const store = { state: { settings }, ...extra }
  store.getters = { get getTabsEnabled() { return store.state.settings.enableMobileTabs !== false } }
  return store
}
for (const disableWhileFetching of [false, true]) {
  test(`disabled mobile tabs skip session sync ${disableWhileFetching ? 'during a fetch' : 'before a fetch'}`, async () => {
    const store = syncStore({ enableMobileTabs: disableWhileFetching })
    const { syncSessions } = await loadSyncServer({
      process: { env: { IS_CAPACITOR: true } },
      getCapacitorTabService: () => {
        assert.ok(disableWhileFetching, 'Sync must not access the tab service while disabled')
        return {
          getSyncSessions: () => [],
          applySyncSessions: () => assert.fail('Applied a disabled session')
        }
      }
    })
    const result = await syncSessions({
      getSessions: () => { store.state.settings.enableMobileTabs = false; return [] },
      putSessions: () => assert.fail('Overwrote other devices’ tabs')
    }, store)
    assert.equal(result, null)
  })
}

for (const disableDuringApply of [true, false]) {
  test(`session sync ${disableDuringApply ? 'disabling tabs' : 'keeping tabs enabled'} during application`, async () => {
    const { promise: applying, resolve: markApplying } = Promise.withResolvers()
    const { promise: applied, resolve: finishApply } = Promise.withResolvers()
    const writes = []
    const settingUpdates = []
    const store = syncStore({ enableMobileTabs: true, syncServerSharedTabs: false }, {
      dispatch: (...args) => settingUpdates.push(args)
    })
    const merged = { sessionsToApply: [{ id: 'remote' }], document: { mode: 'shared' }, mode: 'shared' }
    const { syncSessions } = await loadSyncServer({
      process: { env: { IS_CAPACITOR: false } },
      getCapacitorTabService: () => ({
        getSyncSessions: () => [],
        applySyncSessions: () => { markApplying(); return applied }
      }),
      getTabSessionDeviceIdentity: () => ({ deviceId: 'local', legacyDeviceIds: [] }),
      mergeSyncSessions: () => merged
    })
    const sync = syncSessions({
      getSessions: () => [],
      putSessions: document => writes.push(document)
    }, store)
    await applying
    store.state.settings.enableMobileTabs = !disableDuringApply
    finishApply(true)
    const skipped = disableDuringApply
    assert.equal(await sync, skipped ? null : merged)
    assert.deepEqual(writes, skipped ? [] : [merged.document])
    assert.deepEqual(settingUpdates, skipped ? [] : [['updateSyncServerSharedTabs', true]])
  })
}

test('sessions with only incognito tabs stay unpublished', async () => {
  const store = syncStore({ enableMobileTabs: true, syncServerSharedTabs: false }, { dispatch: () => {} })
  let localSessions = [{ sessionId: 'private', tabs: [] }]
  const merges = []
  const { syncSessions } = await loadSyncServer({
    process: { env: { IS_CAPACITOR: false } },
    getCapacitorTabService: () => ({ getSyncSessions: () => localSessions, applySyncSessions: () => true }),
    getTabSessionDeviceIdentity: () => ({ deviceId: 'local', legacyDeviceIds: [] }),
    mergeSyncSessions: ({ localSessions }) => {
      merges.push(localSessions)
      return { sessionsToApply: localSessions, document: { mode: 'separate' }, mode: 'separate' }
    }
  })
  const client = { getSessions: () => assert.fail('Synced a device with only incognito tabs'), putSessions: () => {} }
  assert.equal(await syncSessions(client, store), null)

  localSessions = [{ sessionId: 'private', tabs: [] }, { sessionId: 'regular', tabs: [{ id: 'tab' }] }]
  client.getSessions = () => []
  await syncSessions(client, store)
  assert.deepEqual(merges.map(sessions => sessions.map(session => session.sessionId)), [['regular']])
})

test('incoming video requests wait while tabs are disabled', async () => {
  for (const mobile of [true, false]) {
    for (const enabled of [true, false]) {
      const opened = []
      const acknowledged = []
      const { default: { actions } } = await loadSyncStore({
        SyncServerClient: class {
          async getSyncEvents() { return [{ id: 'event', recipient: 'device', payload: 'encrypted', expires_at: Infinity }] }
          async acknowledgeDeviceRequest(id) { acknowledged.push(id) }
        },
        decryptSyncDocument: async () => ({
          version: 1, type: 'openVideo', recipient: 'device', videoId: 'aaaaaaaaaaa', title: 'Video', position: 0, expiresAt: Date.now() + 1000,
        }),
        platformTabs: { create: async ({ route }) => opened.push(route) },
        process: { env: { IS_CAPACITOR: mobile, IS_ELECTRON: !mobile, IS_NATIVE: true } },
        isAppHidden: () => false,
        window: { ftElectron: inert },
      })
      const settings = { syncServerEnabled: true, syncServerToken: 'token', syncServerPrivacyKey: 'key', syncServerDeviceId: 'device' }
      await actions.refreshSyncServerEvents({ commit() {}, dispatch() {}, rootGetters: { getTabsEnabled: enabled }, rootState: { settings }, state: { syncServerActivity: [] } })
      assert.deepEqual(opened, enabled ? ['/watch/aaaaaaaaaaa?timestamp=0'] : [])
      assert.deepEqual(acknowledged, enabled ? ['event'] : [])
    }
  }
})

for (const supportsYtDlp of [true, false]) {
  test(`received media from other sites ${supportsYtDlp ? 'opens in a tab' : 'offers its link in builds that cannot play it'}`, async () => {
    const url = 'https://media.example/videos/1?quality=high&part=2'
    const opened = []
    const links = []
    const toasts = []
    const { default: { actions } } = await loadSyncStore({
      SyncServerClient: class {
        async getSyncEvents() { return [{ id: 'event', recipient: 'device', payload: 'encrypted', expires_at: Infinity }] }
        async acknowledgeDeviceRequest() {}
      },
      decryptSyncDocument: async () => ({
        version: 1, type: 'openVideo', recipient: 'device', videoId: url, title: 'Media', position: 42.5, expiresAt: Date.now() + 1000,
      }),
      platformTabs: { create: async ({ route }) => opened.push(route) },
      process: { env: { IS_CAPACITOR: true, IS_ELECTRON: false, IS_NATIVE: true } },
      isAppHidden: () => false,
      supportsYtDlp,
      showToast: toast => toasts.push(toast),
      showToastOnAllTabs() {},
      openExternalLink: link => links.push(link),
    })
    const settings = { syncServerEnabled: true, syncServerToken: 'token', syncServerPrivacyKey: 'key', syncServerDeviceId: 'device' }
    await actions.refreshSyncServerEvents({ commit() {}, dispatch() {}, rootGetters: { getTabsEnabled: true }, rootState: { settings }, state: { syncServerActivity: [] } })
    assert.deepEqual(opened.map(route => Object.fromEntries(new URL(route, 'https://app.invalid').searchParams)), supportsYtDlp ? [{ url, timestamp: '42' }] : [])
    toasts[0]?.buttons[0].action()
    assert.deepEqual(links, supportsYtDlp ? [] : [`${url}&t=42`])
  })
}
