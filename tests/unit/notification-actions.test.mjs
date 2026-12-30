import assert from 'node:assert/strict'
import test from 'node:test'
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
  // Without a window, notifications keep the last ones.
  lastUsed = null
  assert.deepEqual(actions.getButtons(target).map(({ label }) => label), ['Music'])
})
