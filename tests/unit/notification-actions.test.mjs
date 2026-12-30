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
  assert.equal(actions.take(shared, null), null)
  assert.deepEqual(actions.take(separate, 'separate-profile'), { action: 'playlist', text: 'https://www.youtube.com/watch?v=abcdefghijk', playlistId: 'watchLater' })
  // Another window finishes what the first one took when it closes or reloads.
  actions.release(separate)
  assert.equal(actions.take(shared, 'separate-profile').action, 'playlist')
  // Asking for the next one tells that it ran.
  assert.equal(actions.take(shared, undefined), null)
  actions.release(shared)
  assert.equal(actions.take(separate, 'separate-profile'), null)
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
  const queued = [{ action: 'queue', text: 'first' }, { action: 'queue', text: 'second' }, { action: 'watched', text: 'third' }]
  const taken = []
  const reportedWhileSaving = {}
  const configured = []
  const ran = []
  let finish
  let actionsQueued
  const { window, document } = globalThis
  globalThis.document = { hasFocus: () => true }
  globalThis.window = {
    ftElectron: {
      notificationHistory: {
        configureActions: buttons => configured.push(buttons),
        async takeAction(scope) {
          taken.push(scope)
          return scope === 'one' ? queued.shift() ?? null : null
        },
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
      async runShareAction(action, text, _signal, canWrite) {
        ran.push(text)
        if (text !== 'first') assert.equal(canWrite(), true)
        await new Promise(resolve => { finish = resolve })
        reportedWhileSaving[action] = taken.at(-1) === undefined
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
    finish()
    await settle()
    assert.deepEqual(queued.map(({ text }) => text), ['second', 'third'])
    // Also without a profile to run more for, the main process learns that the first one ran.
    assert.deepEqual(taken.slice(0, 2), ['one', undefined])
    stop()
    configured.length = 0
    startSystemNotificationActions()()
    assert.deepEqual(configured, [])

    store.getters.getActiveDataScope = 'one'
    const stopAgain = startSystemNotificationActions()
    await settle()
    finish()
    await settle()
    assert.deepEqual(ran, ['first', 'second', 'third'])
    finish()
    await settle()
    // If this window closes during the save, another one must not add to the queue twice, but finish what can repeat.
    assert.deepEqual(reportedWhileSaving, { queue: true, watched: false })
    assert.equal(taken.at(-1), 'one')
    stopAgain()
  } finally {
    Object.assign(globalThis, { window, document })
  }
})
