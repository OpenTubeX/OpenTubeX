import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from '../helpers/load-module.mjs'
import { createNotificationActions } from '../../src/main/notificationActions.js'

test('a button acts on the profile and playlist of the window used last when it appeared', () => {
  const [separate, shared] = [{}, {}]
  let lastUsed = separate
  const actions = createNotificationActions({ notifyWindows: async () => {}, getLastUsedWindow: () => lastUsed })
  const target = { kind: 'video', path: '/watch/abcdefghijk' }
  // Nothing to press until a window told the buttons
  assert.deepEqual(actions.getButtons(target), [])
  actions.configure(separate, { labels: { playlist: 'Watch Later', queue: 'Add to Queue' }, playlistId: 'watchLater', scope: 'separate-profile' })
  // A window in the background that changes its own doesn't replace them.
  actions.configure(shared, { labels: { playlist: 'Music' }, playlistId: 'music', scope: null })
  const [save, queue] = actions.getButtons(target)
  assert.deepEqual([save.label, queue.label], ['Watch Later', 'Add to Queue'])

  lastUsed = shared
  assert.deepEqual(actions.getButtons(target).map(({ label }) => label), ['Music'])
  save.run()
  assert.equal(actions.take(null), null)
  assert.deepEqual(actions.take('separate-profile'), { action: 'playlist', text: 'https://www.youtube.com/watch?v=abcdefghijk', playlistId: 'watchLater' })
  assert.equal(actions.take('separate-profile'), null)
  // Without a window, notifications keep the last ones, also of a window that closed before one appeared.
  lastUsed = null
  assert.deepEqual(actions.getButtons(target).map(({ label }) => label), ['Music'])
  actions.use(separate)
  assert.deepEqual(actions.getButtons(target).map(({ label }) => label), ['Watch Later', 'Add to Queue'])
})

test('a window runs one notification action at a time, so a profile switch leaves the others queued', async () => {
  const store = {
    getters: { getActiveDataScope: 'one', getPlaylistsReady: true },
    watch(getter, callback) {
      callback(getter())
      return () => {}
    },
  }
  const queued = [{ action: 'queue', text: 'first' }, { action: 'queue', text: 'second' }]
  const configured = []
  const ran = []
  let finishFirst
  let actionsQueued
  const { window, document } = globalThis
  globalThis.document = { hasFocus: () => true }
  globalThis.window = {
    ftElectron: {
      notificationHistory: {
        configureActions: buttons => configured.push(buttons),
        takeAction: async scope => scope === 'one' ? queued.shift() ?? null : null,
        onActionsQueued(callback) {
          actionsQueued = callback
          return () => {}
        },
      },
    },
  }
  try {
    const { startSystemNotificationActions } = await loadModule('src/renderer/helpers/systemNotificationActions.js', {
      store,
      getDataScope: () => 'one',
      dataScopeLoading: () => null,
      showToast: () => {},
      systemNotificationButtons: () => ({ labels: {}, playlistId: null }),
      async runShareAction(_action, text) {
        ran.push(text)
        if (text === 'first') await new Promise(resolve => { finishFirst = resolve })
        return { ok: true, message: '' }
      },
    })
    const settle = () => new Promise(resolve => setImmediate(resolve))
    const stop = startSystemNotificationActions()
    await settle()
    actionsQueued()
    await settle()
    assert.deepEqual(ran, ['first'])

    // The store still has the first profile's playlists until the switch loads the other's.
    store.getters.getActiveDataScope = 'two'
    finishFirst()
    await settle()
    assert.deepEqual(queued.map(({ text }) => text), ['second'])
    stop()
    configured.length = 0
    startSystemNotificationActions()()
    assert.deepEqual(configured, [])

    store.getters.getActiveDataScope = 'one'
    const stopAgain = startSystemNotificationActions()
    await settle()
    assert.deepEqual(ran, ['first', 'second'])
    stopAgain()
  } finally {
    Object.assign(globalThis, { window, document })
  }
})
