import assert from 'node:assert/strict'
import test from 'node:test'
import { NOTIFICATION_HISTORY_LIMIT } from '../../src/notificationHistory.js'
import { memoryStorage } from '../helpers/globals.mjs'
import { loadModule } from '../helpers/load-module.mjs'

const storage = new Map()
globalThis.localStorage = memoryStorage(storage)
const closed = []
let suppressed = null
const { capacitorNotificationHistory: history } = await loadModule('src/renderer/helpers/capacitorNotificationHistory.js', {
  closeCapacitorSystemNotifications: targets => { closed.push(...targets.map(({ path }) => path)) },
  suppressDismissedAndroidNotifications: dismissals => { suppressed = dismissals },
})

let dismissed = 0
history.onDismissed(() => { dismissed++ })

const video = (id, createdAt) => ({ kind: 'video', title: id, body: '', path: `/watch/${id}`, createdAt })

test('the mobile history keeps dismissals for other devices and closes outdated system notifications', async () => {
  const [first, second] = history.add([video('a', 2), video('b', 1)])
  await history.markRead(first.id)
  assert.deepEqual(closed, ['/watch/a'])
  await history.remove(second.id)
  assert.deepEqual(closed, ['/watch/a', '/watch/b'])
  assert.equal(dismissed, 2)
  assert.deepEqual((await history.getDismissals()).dismissals.map(({ key, removedAt }) => [key, removedAt !== undefined]).sort(),
    [['video:/watch/a', false], ['video:/watch/b', true]])

  // Android reports a notification the user opened or dismissed.
  history.add([video('c', 3)])
  history.markTargetsRead([{ kind: 'video', path: '/watch/c' }, { kind: 'video', path: '/watch/unknown' }])
  assert.deepEqual((await history.list()).map(entry => [entry.title, entry.read]), [['c', true], ['a', true]])
  assert.equal(dismissed, 3)
})

test('opening the notification of a download marks only its entry read', async () => {
  const download = (id, kind = 'download-completed') => ({ kind, title: id, body: '', path: '/downloads', query: { downloadId: id }, createdAt: 3 })
  const added = history.add([download('1'), download('2'), download('1', 'download-failed')])
  history.markTargetsRead([{ kind: 'download-completed', path: '/downloads', query: { downloadId: '1' } }])
  const entries = await history.list()
  assert.deepEqual(added.map(({ id }) => entries.find(entry => entry.id === id).read), [true, false, false])
  // Other devices don't have the download.
  assert.equal(dismissed, 3)
  for (const { id } of added) await history.remove(id)
})

test('dismissals from other devices apply to existing and later entries without being reported as new', async () => {
  closed.length = 0
  history.add([video('d', 4), video('e', 4)])
  const now = Date.now()
  await history.mergeDismissals({
    readThrough: 0,
    clearedThrough: 0,
    dismissals: [{ key: 'video:/watch/d', at: now, removedAt: now }, { key: 'video:/watch/f', at: now }]
  })
  assert.deepEqual(closed, ['/watch/d'])
  assert.equal(dismissed, 3)
  // Android leaves them out, also when the renderer syncing while the app is closed merged them.
  assert.deepEqual(suppressed, await history.getDismissals())

  // Collected later, such as an upload Android showed while the app was closed.
  const added = history.add([video('d', 5), video('f', 5), video('g', 5)])
  assert.deepEqual(added.map(entry => [entry.title, entry.read]), [['f', true], ['g', false]])
  assert.deepEqual(closed, ['/watch/d', '/watch/d', '/watch/f'])

  await history.clear()
  assert.deepEqual(await history.list(), [])
  assert.ok((await history.getDismissals()).clearedThrough >= now)
  assert.equal(dismissed, 4)
})

test('entries that make room for new ones keep their system notifications', async () => {
  await history.clear()
  history.add(Array.from({ length: NOTIFICATION_HISTORY_LIMIT }, (_, index) => video(`full${index}`, Date.now() + index)))
  closed.length = 0
  history.add([video('newest', Date.now() + NOTIFICATION_HISTORY_LIMIT)])
  assert.equal((await history.list()).length, NOTIFICATION_HISTORY_LIMIT)
  assert.deepEqual(closed, [])
})

test('opening or dismissing a reminder the system showed alone still reaches other devices', async () => {
  await history.clear()
  const before = dismissed
  // In the system-only mode, this device keeps no entry for the reminder.
  history.markTargetsRead([{ kind: 'live-reminder', path: '/watch/premiere' }])
  assert.deepEqual(await history.list(), [])
  assert.equal(dismissed, before + 1)
  const dismissal = (await history.getDismissals()).dismissals.find(({ key }) => key === 'live-reminder:/watch/premiere')
  assert.ok(dismissal && dismissal.removedAt === undefined)
})
