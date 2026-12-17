import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import test, { after } from 'node:test'
import vm from 'node:vm'

import { IpcChannels } from '../../src/constants.js'
import { importWithElectron } from '../helpers/main-process.mjs'
import { sourceUrl } from '../helpers/module-stubs.mjs'

const source = await readFile(new URL('../../src/main/index.js', import.meta.url), 'utf8')

// The tray hides minimized windows with Linux's restore-before-hide workaround.
const platform = Object.getOwnPropertyDescriptor(process, 'platform')
Object.defineProperty(process, 'platform', { value: 'linux' })
after(() => Object.defineProperty(process, 'platform', platform))

// The fixture of the running test, which the module stand-ins below use.
let current
const fakeImage = height => ({ height, isEmpty: () => true, resize: ({ height: resized }) => fakeImage(resized) })
class Tray extends EventEmitter {
  destroyed = false
  constructor(image) { super(); this.image = image; current.trays.push(this) }
  setToolTip() {}
  setIgnoreDoubleClickEvents() {}
  setContextMenu(menu) { this.menu = menu }
  popUpContextMenu(menu) { this.menu = menu }
  setImage(image) { this.image = image }
  destroy() { this.destroyed = true }
  isDestroyed() { return this.destroyed }
}
const [{ setupTray }] = await importWithElectron([
  sourceUrl('src/main/tray.js'),
], {
  // Never ready, so the tray does not watch the system color scheme
  app: { whenReady: () => new Promise(() => {}) },
  BrowserWindow: { getFocusedWindow: () => current.windows[0] },
  Menu: { buildFromTemplate: items => items },
  nativeImage: { createFromPath: () => fakeImage(512), createEmpty: () => fakeImage(0) },
  Tray,
}, {
  [sourceUrl('src/main/tabs/TabManager.js')]: { TabManager: { getWindows: () => current.windows, getFromWebContents: () => null } },
  [sourceUrl('src/main/ipc.js')]: { handleTrusted() {}, onTrusted() {} },
  [sourceUrl('src/main/trayColorScheme.js')]: { watchTrayColorScheme: () => () => {} },
  [sourceUrl('src/main/trayMenuIcons.js')]: { getTrayMenuIcon: (name, pack) => `${pack}:${name}` },
  [sourceUrl('src/main/kdeWaylandWindowState.js')]: {
    monitorKdeWaylandWindowState: options => { current.kdeCallback = options.onMinimizedState }
  },
})

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const windows = []
  const trays = []
  const minimizedStates = []
  const state = { mainWindow: undefined, isQuitting: false, refreshingInBackground: false }
  current = { windows, trays, kdeCallback: null }
  class Window extends EventEmitter {
    id = windows.length + 1
    visible = true
    minimized = false
    maximized = false
    destroyed = false
    webContents = {
      isDestroyed: () => false,
      send(channel, value) { if (channel === IpcChannels.WINDOW_MINIMIZED_STATE) minimizedStates.push(value) }
    }

    constructor() { super(); windows.push(this) }
    isVisible() { return this.visible }
    isMinimized() { return this.minimized }
    isMaximized() { return this.maximized }
    isDestroyed() { return this.destroyed }
    getTitle() { return `Window ${this.id}` }
    show() { this.visible = true; this.emit('show') }
    hide() { this.visible = false; this.emit('hide') }
    restore() { this.minimized = false; this.emit('restore') }
    maximize() { this.maximized = true; this.emit('maximize') }
    focus() { this.emit('focus') }
  }
  const tray = setupTray({
    userDataPath: '/user-data',
    defaultIconPath: '/icon.png',
    getMainWindow: () => state.mainWindow,
    setMainWindow: window => { state.mainWindow = window },
    createWindow: () => new Window(),
    requestQuit: () => {},
    isQuitting: () => state.isQuitting,
    isRefreshingInBackground: () => state.refreshingInBackground,
    isMinimizeSupported: () => true,
    getIconPack: () => 'material',
    createMediaMenuItems: () => [],
    getNewWindowLabel: () => 'New Window',
  })
  return {
    tray,
    windows,
    trays,
    Window,
    minimizedStates,
    configure(values) {
      if ('enabled' in values) tray.configure({ useTrayIcon: values.enabled })
      if ('background' in values) state.refreshingInBackground = values.background
      if ('minimize' in values) tray.configure({ hideToTrayOnMinimize: values.minimize })
      if ('quitting' in values) state.isQuitting = values.quitting
      tray.updateEnabled()
    },
    /** Follows a window like createWindow does */
    attach(window) {
      tray.followWindow(window, { kdeBackend: Promise.resolve({}), identity: { apply() {}, release() {} } })
    },
    kdeMinimized: minimized => current.kdeCallback(minimized),
    hiddenCount: () => windows.filter(window => tray.isHidden(window)).length,
    flushTimers: () => t.mock.timers.runAll(),
  }
}

test('tray toggles a window, and restores it before disabling', t => {
  const { configure, hiddenCount, Window, trays } = fixture(t)
  const window = new Window()
  configure({ enabled: true })
  assert.equal(trays.length, 1)
  trays[0].emit('click')
  assert.equal(window.visible, false)
  assert.equal(hiddenCount(), 1)
  trays[0].emit('click')
  assert.equal(window.visible, true)
  assert.equal(hiddenCount(), 0)
  trays[0].emit('click')
  configure({ enabled: false })
  assert.equal(window.visible, true)
  assert.equal(trays[0].destroyed, true)
})

test('background refresh forces the tray without overwriting the preference', t => {
  const { configure, Window, trays } = fixture(t)
  const window = new Window()
  configure({ enabled: false, background: true })
  trays[0].emit('click')
  configure({ enabled: false })
  assert.equal(trays[0].destroyed, false)
  configure({ background: false })
  assert.equal(window.visible, true)
  assert.equal(trays[0].destroyed, true)
})

test('restoring an untracked window leaves other hidden windows tracked', t => {
  const { tray, hiddenCount, Window } = fixture(t)
  const hidden = new Window()
  const visible = new Window()
  tray.hideWindow(hidden)
  tray.showWindow(visible)
  assert.equal(hiddenCount(), 1)
  tray.showHiddenWindows()
  assert.equal(hidden.visible, true)
})

test('tray restores minimized and maximized windows and opens a window when none remain', t => {
  const { tray, configure, windows, trays } = fixture(t)
  configure({ enabled: true })
  trays[0].emit('click')
  assert.equal(windows.length, 1)
  windows[0].maximized = true
  tray.hideWindow(windows[0])
  windows[0].minimized = true
  windows[0].maximized = false
  trays[0].emit('click')
  assert.equal(windows[0].minimized, false)
  assert.equal(windows[0].maximized, true)
})

for (const trigger of ['native', 'kde']) {
  test(`${trigger} minimize uses the Linux restore-before-hide workaround`, t => {
    const { tray, configure, attach, kdeMinimized, hiddenCount, Window, flushTimers } = fixture(t)
    const window = new Window()
    attach(window)
    configure({ minimize: true })
    window.minimized = true
    if (trigger === 'kde') kdeMinimized(true)
    else window.emit('minimize')
    flushTimers()
    assert.equal(window.minimized, false)
    assert.equal(window.visible, false)
    assert.equal(hiddenCount(), 1)
    tray.showWindow(window)
    assert.equal(window.visible, true)
    assert.equal(hiddenCount(), 0)
  })
}

for (const interruption of ['restore', 'show', 'focus', 'disable', 'quit', 'closed']) {
  test(`pending minimize-to-tray is cancelled by ${interruption}`, t => {
    const { configure, attach, Window, flushTimers } = fixture(t)
    const window = new Window()
    attach(window)
    configure({ minimize: true })
    window.emit('minimize')
    if (interruption === 'disable') configure({ enabled: false })
    else if (interruption === 'quit') configure({ quitting: true })
    else window.emit(interruption)
    flushTimers()
    assert.equal(window.visible, true)
  })
}

test('KWin restore polling does not clear minimized state while hidden in the tray', t => {
  const { tray, configure, attach, kdeMinimized, Window, flushTimers, minimizedStates } = fixture(t)
  const window = new Window()
  attach(window)
  configure({ minimize: true })
  kdeMinimized(true)
  flushTimers()
  assert.equal(window.visible, false)
  kdeMinimized(false)
  assert.equal(minimizedStates.at(-1), true)
  tray.showWindow(window)
  assert.equal(minimizedStates.at(-1), false)
})

test('a recreated tray receives a menu even when its contents are unchanged', t => {
  const { configure, Window, trays } = fixture(t)
  // eslint-disable-next-line no-new -- the constructor registers the window with the fixture
  new Window()
  configure({ enabled: true })
  configure({ enabled: false })
  configure({ enabled: true })
  assert.ok(trays[1].menu.length > 0)
})

test('quit waits for pending watch queue writes', async () => {
  let finishWrite
  const queueWrite = new Promise(resolve => { finishWrite = resolve })
  const context = vm.createContext({
    tray: { settled: async () => {} },
    appIcon: { flush: async () => {} },
    closedWindows: { settled: async () => {} },
    clearInterval,
    scheduledBackupTimer: undefined,
    scheduledBackups: { stop: async () => {} },
    windowSessionWrites: new Set(),
    watchQueues: { settled: () => queueWrite },
    baseHandlers: { compactAllDatastores: async () => {} },
    shutdownYtDlpDownloads: async () => {},
    uploadNotifier: { settle: async () => {} },
    twitchLiveAutoplay: { stop: async () => {} },
    pictureInPicture: { close: async () => {} },
    session: { defaultSession: { clearCache: async () => {}, clearData: async () => {}, clearStorageData: async () => {} } },
    ROOT_APP_ORIGIN: 'app://bundle',
  })
  vm.runInContext(`let resourcesCleanUpDone = false; let resourcesCleanUpPromise = null; ${source.slice(source.indexOf('  async function cleanUpResources()'), source.indexOf('  // MacOS event'))}`, context)
  let finished = false
  const cleanup = context.cleanUpResources().then(() => { finished = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(finished, false)
  finishWrite()
  await cleanup
  assert.equal(finished, true)
})

for (const pending of ['session write', 'closed window history']) {
  test(`quit waits for the ${pending} of a window closed just before`, async () => {
    let finishWrite
    const write = new Promise(resolve => { finishWrite = resolve })
    const context = vm.createContext({
      tray: { settled: async () => {} },
      appIcon: { flush: async () => {} },
      closedWindows: { settled: () => pending === 'closed window history' ? write : Promise.resolve() },
      clearInterval,
      scheduledBackupTimer: undefined,
      scheduledBackups: { stop: async () => {} },
      windowSessionWrites: new Set(pending === 'session write' ? [write] : []),
      watchQueues: { settled: async () => {} },
      baseHandlers: { compactAllDatastores: async () => {} },
      shutdownYtDlpDownloads: async () => {},
      uploadNotifier: { settle: async () => {} },
      twitchLiveAutoplay: { stop: async () => {} },
      pictureInPicture: { close: async () => {} },
      session: { defaultSession: { clearCache: async () => {}, clearData: async () => {}, clearStorageData: async () => {} } },
      ROOT_APP_ORIGIN: 'app://bundle',
    })
    vm.runInContext(`let resourcesCleanUpDone = false; let resourcesCleanUpPromise = null; ${source.slice(source.indexOf('  async function cleanUpResources()'), source.indexOf('  // MacOS event'))}`, context)
    let finished = false
    const cleanup = context.cleanUpResources().then(() => { finished = true })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(finished, false)
    finishWrite()
    await cleanup
    assert.equal(finished, true)
  })
}
