import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from '../helpers/load-module.mjs'

process.env.IS_CAPACITOR = 'true'
process.env.IS_NATIVE = 'true'

const queues = []
const dismissedQueues = []
const added = []
const markedRead = []
const readElsewhere = new Set()
const toasts = []
const dispatched = []
const opened = []
const committed = []
const removed = []
let listed = []
const getters = { getNotificationMode: 'both', getHistoryCacheById: {} }
let gate = null
const { collectNotificationHistory, openNotificationEntry } = await loadModule('src/renderer/helpers/notificationHistory.js', {
  isAndroidBackgroundRenderer: false,
  takeAndroidUploadNotifications: async () => {
    const notifications = queues.shift() ?? []
    const dismissed = dismissedQueues.shift() ?? []
    await gate?.promise
    return { notifications, dismissed }
  },
  capacitorNotificationHistory: {
    markRead: () => {},
    list: async () => listed,
    remove: id => { removed.push(id) },
    markTargetsRead: targets => { markedRead.push(...targets) },
    add: additions => {
      added.push(...additions)
      return additions.map((addition, index) => ({ ...addition, id: String(index), read: readElsewhere.has(addition.body) }))
    }
  },
  collectFiredCapacitorReminders: () => {},
  getMediumVideoThumbnailUrl: () => null,
  openInternalPath: options => { opened.push(options.path) },
  showToast: (...args) => { toasts.push(args) },
  i18n: { global: { t: key => key } },
  store: { getters, commit: (...args) => { committed.push(args) }, dispatch: action => { dispatched.push(action) } },
})

const upload = id => ({ feedType: 'videos', id, live: false, title: 'New video', body: id, createdAt: 1, inApp: true })

test('a collection requested while one runs also takes what Android queued meanwhile', async () => {
  queues.push([upload('first')])
  gate = Promise.withResolvers()
  const running = collectNotificationHistory()
  // The running pass already took the queue when Android adds the next upload.
  await Promise.resolve()
  queues.push([upload('second')])
  const requested = collectNotificationHistory()
  gate.resolve()
  await Promise.all([running, requested])
  assert.deepEqual(added.map(addition => addition.body), ['first', 'second'])
})

test('uploads Android left to the app show no toast once notifications are off', async () => {
  toasts.length = 0
  queues.push([upload('third')])
  gate = Promise.withResolvers()
  const running = collectNotificationHistory()
  // The user turns notifications off while the pass waits for Android.
  await Promise.resolve()
  getters.getNotificationMode = 'off'
  gate.resolve()
  await running
  assert.deepEqual(toasts, [])
  getters.getNotificationMode = 'both'
})

test('opening a notification from settings closes them, unless it leads to the downloads or a section there', () => {
  openNotificationEntry({ id: '1', read: true, path: '/watch/abc' })
  assert.deepEqual(dispatched, ['hideSettingsWindow'])
  assert.deepEqual(opened, ['/watch/abc'])

  dispatched.length = 0
  openNotificationEntry({ id: '2', read: true, path: '/downloads' })
  assert.deepEqual(dispatched, ['showSettingsWindow'])

  dispatched.length = 0
  openNotificationEntry({ id: '3', read: true, path: '/settings', query: { section: 'sync' } })
  assert.deepEqual(committed, [['setSettingsWindowSection', 'sync']])
  assert.deepEqual(dispatched, ['showSettingsWindow'])
})

test('uploads opened or dismissed in Android are marked read after the shown ones are added', async () => {
  added.length = 0
  markedRead.length = 0
  queues.push([upload('fourth')])
  dismissedQueues.push([{ feedType: 'videos', id: 'fourth', live: false }, { feedType: 'shorts', id: 'fifth' }, { feedType: 'videos', id: '../invalid' }])
  await collectNotificationHistory()
  assert.deepEqual(added.map(addition => addition.body), ['fourth'])
  assert.deepEqual(markedRead, [
    { kind: 'video', path: '/watch/fourth' },
    { kind: 'short', path: '/watch/fifth', query: { short: 'true' } }
  ])
})

test('videos that Android marked as watched without the app leave the list', async () => {
  const [watched, opened] = ['watchedfrom', 'openedvideo']
  getters.getHistoryCacheById = { [watched]: { videoId: watched, isWatched: true }, [opened]: { videoId: opened, isWatched: false } }
  listed = [watched, opened].map(id => ({ id, kind: 'video', path: `/watch/${id}`, read: true }))
  dismissedQueues.push([watched, opened].map(id => ({ feedType: 'videos', id, live: false })))
  await collectNotificationHistory()
  assert.deepEqual(removed, [watched])
})

test('the hidden Android renderer removes entries that the app collected before it closed', async () => {
  const { removeWatchedVideoNotifications, markVideoNotificationsRead } = await loadModule('src/renderer/helpers/notificationHistory.js', {
    isAndroidBackgroundRenderer: true,
    capacitorNotificationHistory: { list: async () => listed, remove: id => { removed.push(id) }, markRead: id => { markedRead.push(id) } },
  })
  removed.length = 0
  markedRead.length = 0
  listed = ['watchedfrom', 'openedvideo'].map(id => ({ id, kind: 'video', path: `/watch/${id}`, read: false }))
  await removeWatchedVideoNotifications(['watchedfrom'])
  await markVideoNotificationsRead('openedvideo')
  assert.deepEqual(removed, ['watchedfrom'])
  assert.deepEqual(markedRead, [])
})

test('uploads another device already dismissed show no toast', async () => {
  toasts.length = 0
  readElsewhere.add('sixth')
  queues.push([upload('sixth'), upload('seventh')])
  await collectNotificationHistory()
  assert.deepEqual(toasts.map(([toast]) => toast.message), ['Display Label'])
})
