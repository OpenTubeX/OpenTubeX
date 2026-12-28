import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '@playwright/test'
import { DEFAULT_CUSTOM_THEME } from '../../src/customTheme.js'
import { appPage } from '../helpers/android-app-page.mjs'
import { androidAppId } from '../helpers/android-webview.mjs'

// Updates the released interface to the native one and back, as both have the
// same application ID and data. It installs the app itself and deletes its data
// on the device. Build an APK of each interface, see android/AGENTS.md, then run
//   ANDROID_SERIAL=... ANDROID_WEBVIEW_APK=... ANDROID_NATIVE_APK=... node --test tests/android/interface-update.test.mjs
// Both have to be debug builds of the same version, and may come from different
// machines. The device's log goes to ANDROID_ARTIFACT_DIR, if that is set.
for (const name of ['ANDROID_SERIAL', 'ANDROID_WEBVIEW_APK', 'ANDROID_NATIVE_APK']) {
  if (!process.env[name]) throw new Error(`${name} is not set`)
}
const { ANDROID_SERIAL: serial, ANDROID_WEBVIEW_APK: webViewApk, ANDROID_NATIVE_APK: nativeApk, ANDROID_ARTIFACT_DIR: artifacts } = process.env

const appId = androidAppId()
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim()
const asApp = command => adb('shell', `run-as ${appId} sh -c '${command}'`)
const nativeFile = name => JSON.parse(asApp(`cat no_backup/native-ui-${name}.json`))

async function waitFor(what, check, timeout = 120_000) {
  const deadline = Date.now() + timeout
  for (;;) {
    let last
    try {
      const value = await check()
      if (value) return value
    } catch (error) {
      last = error
    }
    if (Date.now() > deadline) throw new Error(`Timed out waiting until ${what}`, { cause: last })
    await delay(250)
  }
}

/** Installs an interface over the other one, as an update does, and opens it. */
async function update(apk, isReady) {
  adb('install', '-r', '-t', apk)
  return open(isReady)
}

let browser
// A connection that a failed test left open would keep the process alive.
after(() => browser?.close())
after(() => adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'disable'))
if (artifacts) after(() => writeFileSync(join(artifacts, 'interface-update-logcat.txt'), adb('logcat', '-d', '-v', 'threadtime', '-b', 'main,system,crash')))

/** Resolves to the page of the interface, or of the core that serves the native one. */
async function open(isReady) {
  adb('shell', 'am', 'force-stop', appId)
  adb('shell', 'am', 'start', '-W', '-n', `${appId}/org.opentubex.app.MainActivity`)
  const pid = await waitFor('the app runs', () => adb('shell', 'pidof', appId))
  await waitFor('its page opens', () => adb('shell', 'cat', '/proc/net/unix').includes(`@webview_devtools_remote_${pid}`))
  const port = adb('forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`)
  browser = await waitFor('its page can be reached', () => chromium.connectOverCDP(`http://127.0.0.1:${port}`, { noDefaults: true }))
  const page = await waitFor('its page loads', () => appPage(browser))
  await waitFor('the library loads', () => isReady(page))
  return {
    page,
    /** Closes the app once Chromium has written the web storage, which it does a while after a change. */
    async close() {
      const marker = `closed-${Date.now()}`
      await page.evaluate(marker => localStorage.setItem('interface-update-test', marker), marker)
      await waitFor('the web storage is written', () => asApp('cat app_webview/Default/Local\\ Storage/leveldb/*.log app_webview/Default/Local\\ Storage/leveldb/*.ldb 2>/dev/null | grep -c ' + marker + ' || true') !== '0')
      await browser.close()
      adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
      adb('forward', '--remove', `tcp:${port}`)
    },
  }
}

const vueIsReady = page => page.evaluate(() => {
  const store = document.querySelector('#app .app') && document.querySelector('#app').__vue_app__.config.globalProperties.$store
  return Boolean(store) && !store.state.history.historyDeferred && store.getters.getPlaylistsReady !== false && store.getters.getTabs.length > 0
})
const coreIsReady = () => /The library loaded/.test(adb('logcat', '-d', `--pid=${adb('shell', 'pidof', appId)}`, '-s', 'OpenTubeXCore:I'))

/** Calls the core of the native interface, see CoreCallReceiver.kt. */
async function callCore(method, input = {}) {
  const answers = () => adb('logcat', '-d', '-v', 'raw', '-s', 'CoreCall:I').split('\n').filter(line => line.startsWith(`${method} `))
  const before = answers().length
  adb('shell', `am broadcast -n ${appId}/org.opentubex.app.CoreCallReceiver --es method ${method} --es input '${JSON.stringify(input)}'`)
  const answer = (await waitFor(`${method} answers`, () => answers()[before])).replace(/^\S+ \d+ ms: /, '')
  assert.ok(!answer.startsWith('failed: '), `${method} ${answer}`)
  return JSON.parse(answer)
}

/** Every document of every database, and all of the web storage. */
async function readData(page) {
  const databases = asApp('ls databases').split('\n').flatMap(file => /^library-(.*)\.sqlite$/.exec(file)?.[1] ?? [])
  return page.evaluate(async databases => {
    const data = {}
    for (const name of databases) {
      const read = async sql => (await window.Capacitor.nativePromise('LibraryDatabase', 'execute', { name, statements: [[sql, []]] })).results[0]
      for (const [table] of await read("SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('docs', 'children')")) {
        for (const [id, value] of await read(`SELECT ${table === 'docs' ? 'id' : "parent || '/' || pos"}, data FROM ${table}`)) data[`${name}/${table}/${id}`] = value
      }
    }
    for (const [key, value] of Object.entries(localStorage)) data[`storage/${key}`] = value
    return data
  }, databases)
}

/** What the WebView interface shows and keeps, as its pages read it. */
const readStore = page => page.evaluate(() => {
  const { $store: { state, getters } } = document.querySelector('#app').__vue_app__.config.globalProperties
  return JSON.parse(JSON.stringify({
    settings: state.settings,
    themes: getters.getCustomThemes.map(({ name }) => name),
    history: getters.getHistoryCacheSorted.map(({ videoId, watchProgress }) => ({ videoId, watchProgress })),
    playlists: getters.getAllPlaylists.map(({ playlistName, videos }) => ({ playlistName, videos: videos.map(({ videoId }) => videoId) })),
    queue: getters.getWatchQueue.map(({ videoId }) => videoId),
    closedTabs: getters.getClosedTabs.map(({ history }) => history.at(-1).route.fullPath),
    tabs: getters.getTabs.map(({ title, isPinned, isActive, history, historyIndex }) => ({ title, isPinned, isActive, historyIndex, routes: history.map(({ route }) => route.fullPath) })),
  }))
})

/** What each start of the app may write anew: caches, times of checks, and the tabs, which are checked on their own. */
const isTransient = key => TRANSIENT.some(pattern => pattern.test(key))
const TRANSIENT = [
  /^storage\/interface-update-test$/,
  /^storage\/opentubex-capacitor-tabs$/,
  /^storage\/opentubex-startup-/,
]

/** What of [before] is not in [after] any more. */
const lost = (before, after) => Object.fromEntries(Object.entries(before).filter(([key, value]) => !isTransient(key) && after[key] !== value).map(([key, value]) => [key, { before: value, after: after[key] }]))

test('the native interface and the WebView one keep all data of each other', { timeout: 1_200_000 }, async () => {
  if (adb('shell', 'pm', 'list', 'packages', appId) !== '') adb('uninstall', appId)
  adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'enable')
  adb('install', '-t', webViewApk)
  adb('shell', 'pm', 'grant', appId, 'android.permission.POST_NOTIFICATIONS')

  let app = await open(vueIsReady)
  await app.page.locator('.tutorialSkip button').click({ timeout: 120_000 })
  await app.page.evaluate(async theme => {
    const { $store: store } = document.querySelector('#app').__vue_app__.config.globalProperties
    const channels = [{ id: 'UC0000000000000000000001', name: 'First channel', thumbnail: '' }, { id: 'UC0000000000000000000002', name: 'Second channel', thumbnail: '' }]
    const now = Date.now()
    const video = (id, title) => ({ videoId: id, title, author: 'First channel', authorId: channels[0].id, published: now, lengthSeconds: 600, type: 'video' })
    await store.dispatch('updateProfile', { ...store.getters.getProfileList[0], subscriptions: channels })
    await store.dispatch('createProfile', { _id: 'profile-music', name: 'Music "ä 日本"', bgColor: '#112233', textColor: '#FFFFFF', subscriptions: [channels[1]] })
    await store.dispatch('updateHistory', { ...video('sample00001', 'Watched “ä” 日本 & <b>'), description: '', viewCount: 5, watchProgress: 123.5, timeWatched: now, isLive: false })
    await store.dispatch('addPlaylist', { playlistName: 'Moved playlist', description: 'Kept', protected: false, videos: [1, 2, 3].map(index => ({ ...video(`sample0001${index}`, `Listed ${index}`), playlistItemId: `item-${index}`, timeAdded: now + index })) })
    await store.dispatch('updateSearchHistoryEntry', { _id: 'moved search', lastUpdatedAt: now })
    await store.dispatch('recordWatchTime', { date: '2026-10-08', seconds: 3600 })
    store.dispatch('selectSubscriptionGroup', await store.dispatch('createSubscriptionGroup', { name: 'Moved group', channelIds: [channels[0].id] }))
    for (const [setting, value] of Object.entries({
      BaseTheme: 'dracula',
      DefaultPlayback: 1.25,
      LandingPage: 'userplaylists',
      StartupBehavior: 'loadLastActiveTab',
      RememberTabNavigationHistory: true,
      UiScale: 95,
      HideWatchedSubs: true,
      YatteePassword: 'päss "word"',
      SyncServerToken: 'token',
    })) await store.dispatch(`update${setting}`, value)
    store.commit('addVideosToWatchQueue', { videos: [video('sample00021', 'Queued 1'), video('sample00022', 'Queued 2')] })
    // What the user gave a place in the web storage alone.
    for (const [key, value] of Object.entries({
      'opentubex-capacitor-live-reminders': JSON.stringify([{ videoId: 'sample00031', notificationId: 31, startTimestamp: now + 86_400_000 * 300, title: 'Coming stream', notificationTitle: 'Coming stream', notificationBody: 'First channel' }]),
      'opentubex-queue-panel-height': '333',
      'opentubex-custom-theme': JSON.stringify([theme]),
    })) localStorage.setItem(key, value)
    if (!await store.dispatch('openSyncServerSession', { tabs: [{ url: 'app://bundle/index.html#/notes', title: 'Notes', isPinned: true }] })) throw new Error('The pinned tab does not open')
    const closedTabId = await store.dispatch('createTab', { route: '/stats' })
    await store.dispatch('closeTab', closedTabId)
    if (!await store.dispatch('createTab', { route: '/subscribedchannels', makeActive: true })) throw new Error('The active tab does not open')
  }, { ...DEFAULT_CUSTOM_THEME, id: 'moved-theme', name: 'Moved theme' })
  await app.close()

  // The first start after the import above still writes what it finds missing.
  app = await open(vueIsReady)
  const before = await readData(app.page)
  const shownBefore = await readStore(app.page)
  assert.equal(shownBefore.tabs.length, 3)
  assert.ok(shownBefore.tabs.some(tab => tab.isPinned))
  assert.deepEqual(shownBefore.closedTabs, ['/stats'])
  assert.deepEqual(shownBefore.themes, ['Moved theme'])
  await app.close()

  app = await update(nativeApk, coreIsReady)
  assert.deepEqual(lost(before, await readData(app.page)), {}, 'the native interface lost data')
  const { tabs, closedTabs, activeTabId } = await waitFor('the tabs are taken over', () => nativeFile('tabs').session)
  assert.deepEqual(tabs.map(({ id, title, isPinned = false, historyIndex = 0, history }) => ({ title, isPinned, isActive: id === activeTabId, historyIndex, routes: history.map(entry => entry.route) })), shownBefore.tabs)
  assert.deepEqual(closedTabs.map(({ history }) => history.at(-1).route), shownBefore.closedTabs)
  const settings = nativeFile('settings')
  for (const id of ['baseTheme', 'defaultPlayback', 'landingPage', 'uiScale', 'hideWatchedSubs']) assert.deepEqual(settings[id], shownBefore.settings[id], id)
  assert.equal(await callCore('settings.readPassword', { id: 'yatteePassword' }), 'päss "word"')
  assert.deepEqual(await callCore('watch.panelHeights'), { queue: 393 })

  // The user goes on in the native interface.
  await callCore('settings.update', { id: 'landingPage', value: 'subscriptions' })
  await callCore('settings.update', { id: 'yatteePassword', value: 'newer' })
  await callCore('watch.setPanelHeight', { panel: 'queue', height: 460 })
  await callCore('playlists.create', { name: 'Native playlist' })
  adb('shell', 'am', 'broadcast', '-n', `${appId}/org.opentubex.app.CoreCallReceiver`, '--es', 'route', '/history')
  await waitFor('the page opens and is saved', () => nativeFile('tabs').session.tabs.some(tab => tab.history.at(-1).route === '/history'))
  const changed = await readData(app.page)
  await app.close()

  app = await update(webViewApk, vueIsReady)
  assert.deepEqual(lost(changed, await readData(app.page)), {}, 'the WebView interface lost data')
  const shownAfter = await readStore(app.page)
  assert.equal(shownAfter.settings.landingPage, 'subscriptions')
  assert.equal(shownAfter.settings.yatteePassword, 'newer')
  assert.equal(shownAfter.settings.syncServerToken, 'token')
  assert.deepEqual(shownAfter.history, shownBefore.history)
  assert.deepEqual(shownAfter.queue, shownBefore.queue)
  assert.deepEqual(shownAfter.themes, shownBefore.themes)
  assert.deepEqual(shownAfter.playlists.map(({ playlistName }) => playlistName).sort(), [...shownBefore.playlists.map(({ playlistName }) => playlistName), 'Native playlist'].sort())
  assert.equal(await app.page.evaluate(() => localStorage.getItem('opentubex-queue-panel-height')), '400')
  assert.deepEqual(shownAfter.closedTabs, shownBefore.closedTabs)
  assert.deepEqual(shownAfter.tabs.map(({ routes, isPinned }) => ({ route: routes.at(-1), isPinned })), shownBefore.tabs.map(({ routes, isPinned, isActive }) => ({ route: isActive ? '/history' : routes.at(-1), isPinned })))
  await app.close()
})
