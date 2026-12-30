import assert from 'node:assert/strict'
import test from 'node:test'
import { createNotificationActions } from '../../src/main/notificationActions.js'

test('a button acts only in a window that shows the profile it was labeled for', () => {
  const actions = createNotificationActions(async () => {})
  const target = { kind: 'video', path: '/watch/abcdefghijk' }
  // Nothing to press until a window told the labels
  assert.deepEqual(actions.getButtons(target), [])
  actions.configure({ playlist: 'Watch Later', queue: 'Add to Queue' }, 'separate-profile')
  const [save, queue] = actions.getButtons(target)
  // Another window, with the shared data, is used before the press.
  actions.configure({ playlist: 'Music' }, null)
  save.run()
  assert.equal(queue.label, 'Add to Queue')
  assert.deepEqual(actions.take(null), [])
  assert.deepEqual(actions.take('separate-profile'), [{ action: 'playlist', text: 'https://www.youtube.com/watch?v=abcdefghijk' }])
  assert.deepEqual(actions.take('separate-profile'), [])
})
