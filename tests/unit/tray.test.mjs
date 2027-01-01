import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test, { after } from 'node:test'

import { IpcChannels } from '../../src/constants.js'
import { loadModule } from '../helpers/load-module.mjs'
import { runMainApp } from '../helpers/main-app.mjs'

// The tray menu and click behavior differ on macOS.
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
const { setupTray } = await loadModule('src/main/tray.js', {
  // Never ready, so the tray does not watch the system color scheme
  app: { whenReady: () => new Promise(() => {}) },
  BrowserWindow: { getFocusedWindow: () => current.windows[0] },
  Menu: { buildFromTemplate: items => items },
  nativeImage: { createFromPath: () => fakeImage(512), createEmpty: () => fakeImage(0) },
  Tray,
  TabManager: { getWindows: () => current.windows, getFromWebContents: () => null },
  handleTrusted() {},
  watchTrayColorScheme: () => () => {},
  getTrayMenuIcon: (name, pack) => `${pack}:${name}`,
  monitorKdeWaylandWindowState: options => { current.kdeCallback = options.onMinimizedState },
})

function fixture({ isX11 = true } = {}) {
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
    restoring = false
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
    restore() { this.restoring = true }
    /** The window manager handles the restore later */
    windowManagerRestores({ focuses = true } = {}) {
      if (!this.restoring) return
      this.restoring = false
      this.minimized = false
      this.emit('restore')
      if (focuses) this.emit('focus')
    }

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
    isX11,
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
  }
}

test('tray toggles a window, and restores it before disabling', () => {
  const { configure, hiddenCount, Window, trays } = fixture()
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

test('background refresh forces the tray without overwriting the preference', () => {
  const { configure, Window, trays } = fixture()
  const window = new Window()
  configure({ enabled: false, background: true })
  trays[0].emit('click')
  configure({ enabled: false })
  assert.equal(trays[0].destroyed, false)
  configure({ background: false })
  assert.equal(window.visible, true)
  assert.equal(trays[0].destroyed, true)
})

test('restoring an untracked window leaves other hidden windows tracked', () => {
  const { tray, hiddenCount, Window } = fixture()
  const hidden = new Window()
  const visible = new Window()
  tray.hideWindow(hidden)
  tray.showWindow(visible)
  assert.equal(hiddenCount(), 1)
  tray.showHiddenWindows()
  assert.equal(hidden.visible, true)
})

test('tray restores minimized and maximized windows and opens a window when none remain', () => {
  const { tray, configure, windows, trays } = fixture()
  configure({ enabled: true })
  trays[0].emit('click')
  assert.equal(windows.length, 1)
  windows[0].maximized = true
  tray.hideWindow(windows[0])
  windows[0].minimized = true
  windows[0].maximized = false
  trays[0].emit('click')
  windows[0].windowManagerRestores()
  assert.equal(windows[0].minimized, false)
  assert.equal(windows[0].maximized, true)
})

for (const focuses of [true, false]) {
  test(`an X11 window hides only once the window manager restored it${focuses ? '' : ' without focusing it'}, and shows again`, t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { tray, configure, attach, hiddenCount, Window, minimizedStates } = fixture()
    const window = new Window()
    attach(window)
    configure({ minimize: true })
    window.minimized = true
    window.emit('minimize')
    // Hiding now would leave a window on screen that ignores every click.
    assert.equal(window.visible, true)
    window.windowManagerRestores({ focuses })
    t.mock.timers.runAll()
    assert.equal(window.minimized, false)
    assert.equal(window.visible, false)
    assert.equal(hiddenCount(), 1)
    // The page never hears that the window was briefly restored.
    assert.equal(minimizedStates.includes(false), false)
    tray.showWindow(window)
    t.mock.timers.runAll()
    assert.equal(window.visible, true)
    assert.equal(hiddenCount(), 0)
  })
}

test('a window only KWin knows is minimized hides right away', () => {
  const { configure, attach, kdeMinimized, hiddenCount, Window } = fixture()
  const window = new Window()
  attach(window)
  configure({ minimize: true })
  kdeMinimized(true)
  assert.equal(window.visible, false)
  assert.equal(hiddenCount(), 1)
})

test('a minimized Wayland window hides right away, as no restore event follows', () => {
  const { configure, attach, hiddenCount, Window } = fixture({ isX11: false })
  const window = new Window()
  attach(window)
  configure({ minimize: true })
  window.minimized = true
  window.emit('minimize')
  assert.equal(window.visible, false)
  assert.equal(hiddenCount(), 1)
})

for (const interruption of ['show', 'disable', 'quit', 'closed']) {
  test(`pending minimize-to-tray is cancelled by ${interruption}`, t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { tray, configure, attach, Window } = fixture()
    const window = new Window()
    attach(window)
    configure({ minimize: true })
    window.minimized = true
    window.emit('minimize')
    if (interruption === 'show') tray.showWindow(window)
    else if (interruption === 'disable') configure({ enabled: false })
    else if (interruption === 'quit') configure({ quitting: true })
    else window.emit('closed')
    window.windowManagerRestores()
    t.mock.timers.runAll()
    assert.equal(window.visible, true)
  })
}

test('KWin restore polling does not clear minimized state while hidden in the tray', () => {
  const { tray, configure, attach, kdeMinimized, Window, minimizedStates } = fixture()
  const window = new Window()
  attach(window)
  configure({ minimize: true })
  kdeMinimized(true)
  assert.equal(window.visible, false)
  kdeMinimized(false)
  assert.equal(minimizedStates.at(-1), true)
  tray.showWindow(window)
  assert.equal(minimizedStates.at(-1), false)
})

test('a recreated tray receives a menu even when its contents are unchanged', () => {
  const { configure, Window, trays } = fixture()
  // eslint-disable-next-line no-new -- the constructor registers the window with the fixture
  new Window()
  configure({ enabled: true })
  configure({ enabled: false })
  configure({ enabled: true })
  assert.ok(trays[1].menu.length > 0)
})

const quitCases = {
  'watch queue write': write => ({ watchQueues: { settled: () => write } }),
  'session write of a window closed just before': write => ({ windowSessionWrites: new Set([write]) }),
  'closed window history of a window closed just before': write => ({ closedWindows: { settled: () => write } }),
}
for (const [pending, stand] of Object.entries(quitCases)) {
  test(`quit waits for the ${pending}`, async () => {
    const write = Promise.withResolvers()
    const app = await runMainApp(stand(write.promise))
    let finished = false
    const cleanup = app.cleanUpResources().then(() => { finished = true })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(finished, false)
    write.resolve()
    await cleanup
    assert.equal(finished, true)
  })
}
