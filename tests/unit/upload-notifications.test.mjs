import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import * as newUploadNotifications from '../../src/newUploadNotifications.js'
import { createUploadNotifier } from '../../src/main/uploadNotifications.js'
import { loadModule } from '../helpers/load-module.mjs'

const {
  createUploadNotificationConfiguration,
  createUploadNotificationState,
  getUploadUrl,
  normalizeUploadEntries,
  takeNewUploads,
  takeVisibleUploads,
} = newUploadNotifications

const NOW = Date.UTC(2026, 9, 19)
const HOUR = 3_600_000

function entry(id, published = NOW - HOUR, extra = {}) {
  return { id, title: `Title ${id}`, published, live: false, upcoming: false, membersOnly: false, ...extra }
}

/** A notifier with its own state directory. By default, only the videos feed of UC1 notifies. */
async function notifierFixture(t, options) {
  const directory = await mkdtemp(path.join(tmpdir(), 'upload-notifications-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = path.join(directory, 'state.json')
  const shown = []
  const notifier = createUploadNotifier({ file, show: ({ isWanted, ...notification }) => shown.push(notification), ...options })
  return {
    directory,
    file,
    shown,
    notifier,
    configure: changes => notifier.configure({ enabled: true, titles: { videos: '{channel}' }, channels: videosOf('UC1', 'One'), ...changes }),
    observe: (...entries) => notifier.observe({ channelId: 'UC1', feedType: 'videos', entries }),
  }
}

const videosOf = (id, name) => ({ [id]: { name, feedTypes: ['videos'], membersOnly: false } })

test('the first observation of a feed only records a baseline', () => {
  const state = createUploadNotificationState()
  assert.deepEqual(takeNewUploads(state, 'UC1', 'videos', [entry('b'), entry('a')], NOW), [])
  assert.deepEqual(state.known['UC1:videos'], ['b', 'a'])
})

test('entries ahead of the newest known entry are new uploads, once', () => {
  const state = createUploadNotificationState()
  takeNewUploads(state, 'UC1', 'videos', [entry('b'), entry('a')], NOW)

  const uploads = takeNewUploads(state, 'UC1', 'videos', [entry('d'), entry('c'), entry('b'), entry('a')], NOW)
  assert.deepEqual(uploads.map(upload => upload.id), ['d', 'c'])
  assert.deepEqual(takeNewUploads(state, 'UC1', 'videos', [entry('d'), entry('c'), entry('b')], NOW), [])
})

test('responses without overlap, old entries, and upcoming entries do not notify', () => {
  const state = createUploadNotificationState()
  takeNewUploads(state, 'UC1', 'live', [entry('a')], NOW)

  assert.deepEqual(takeNewUploads(state, 'UC1', 'live', [entry('x'), entry('y')], NOW), [])
  assert.deepEqual(takeNewUploads(state, 'UC1', 'live', [entry('old', NOW - 8 * 24 * HOUR), entry('a')], NOW), [])

  const scheduled = entry('stream', NOW + HOUR, { upcoming: true })
  assert.deepEqual(takeNewUploads(state, 'UC1', 'live', [scheduled, entry('a')], NOW), [])
  const live = entry('stream', NOW + HOUR, { live: true })
  assert.deepEqual(takeNewUploads(state, 'UC1', 'live', [live, entry('a')], NOW).map(upload => upload.id), ['stream'])
})

test('a scheduled video notifies once it airs, even below a newer upload', () => {
  const state = createUploadNotificationState()
  const scheduled = entry('premiere', NOW + HOUR, { upcoming: true })
  takeNewUploads(state, 'UC1', 'videos', [entry('a')], NOW)
  assert.deepEqual(takeNewUploads(state, 'UC1', 'videos', [entry('b'), scheduled, entry('a')], NOW).map(upload => upload.id), ['b'])

  const feed = [entry('b'), entry('premiere', NOW, { live: true }), entry('a')]
  assert.deepEqual(takeNewUploads(state, 'UC1', 'videos', feed, NOW).map(upload => upload.id), ['premiere'])
  assert.deepEqual(takeNewUploads(state, 'UC1', 'videos', feed, NOW), [])
  assert.deepEqual(state.upcoming, {})
})

test('a scheduled video notifies when a newly watched feed lists it first', () => {
  const state = createUploadNotificationState()
  const premiere = entry('premiere', NOW, { live: true })
  takeNewUploads(state, 'UC1', 'live', [entry('premiere', NOW + HOUR, { upcoming: true }), entry('a')], NOW)

  assert.deepEqual(takeNewUploads(state, 'UC1', 'videos', [entry('b'), premiere], NOW).map(upload => upload.id), ['premiere'])
  assert.deepEqual(takeNewUploads(state, 'UC1', 'live', [premiere, entry('a')], NOW), [])
})

test('a feed that was empty notifies its first entries, and other feeds do not repeat them', () => {
  const state = createUploadNotificationState()
  takeNewUploads(state, 'UC1', 'shorts', [], NOW)
  takeNewUploads(state, 'UC1', 'videos', [entry('a')], NOW)

  assert.deepEqual(takeNewUploads(state, 'UC1', 'shorts', [entry('s', 0)], NOW).map(upload => upload.id), ['s'])
  assert.deepEqual(takeNewUploads(state, 'UC1', 'videos', [entry('s', 0), entry('a')], NOW), [])
})

test('feed entries are normalized for videos and posts', () => {
  assert.deepEqual(normalizeUploadEntries([
    { videoId: 'v', title: 'Video', published: 5, liveNow: true, isMembersOnly: true, author: 'One and Two', authorId: 'UC1', collaborators: [{ id: 'UC1' }, { id: 'UC2' }] },
    { postId: 'p', postText: 'Hello <a href="x">world</a> &amp; more', publishedTime: 6 },
    { title: 'missing id' }
  ]), [
    { id: 'v', title: 'Video', published: 5, live: true, upcoming: false, membersOnly: true, author: 'One and Two', channelIds: ['UC1', 'UC1', 'UC2'] },
    { id: 'p', title: 'Hello world & more', published: 6, live: false, upcoming: false, membersOnly: false, author: undefined, channelIds: [] }
  ])
  assert.equal(getUploadUrl('posts', 'p1'), 'https://www.youtube.com/post/p1')
  assert.equal(getUploadUrl('shorts', 's1'), 'https://www.youtube.com/shorts/s1')
  assert.equal(getUploadUrl('live', 'v1'), 'https://www.youtube.com/watch?v=v1')
})

test('only channels with notifications turned on are configured', () => {
  const input = {
    enabled: true,
    subscriptions: [
      { id: 'UC1', name: 'One' },
      { id: 'UC2', name: 'Two', notificationFeedTypes: ['posts', 'invalid', 'videos'], showMembersOnly: true },
      { id: 'UC3', name: 'Three', notificationFeedTypes: [] }
    ],
    showMembersOnly: true,
    titles: {}
  }
  assert.deepEqual(createUploadNotificationConfiguration(input).channels, {
    UC2: { name: 'Two', feedTypes: ['videos', 'posts'], membersOnly: true }
  })
  assert.deepEqual(createUploadNotificationConfiguration({ ...input, enabled: false }), { enabled: false })
  assert.deepEqual(createUploadNotificationConfiguration({ ...input, subscriptions: [{ id: 'UC1' }] }), { enabled: false })
})

test('a channel that several separate profiles follow notifies for each of them', async () => {
  const { default: { getters } } = await loadModule('src/renderer/store/modules/profiles.js')
  const state = {
    profileList: [
      { _id: 'allChannels', subscriptions: [{ id: 'UC1', name: 'One', feedTypes: ['videos', 'posts'], notificationFeedTypes: ['posts'] }] },
      { _id: 'shared', subscriptions: [] },
      { _id: 'kids', separate: true, subscriptions: [{ id: 'UC1', name: 'One', feedTypes: ['videos', 'shorts'], notificationFeedTypes: ['videos', 'posts'], showMembersOnly: true }] }
    ]
  }
  const configuration = createUploadNotificationConfiguration({
    enabled: true, subscriptions: getters.getAllRootSubscriptions(state), showMembersOnly: true, titles: {}
  })
  // Posts are hidden in the separate profile, so only All Channels notifies about them.
  assert.deepEqual(configuration.channels, { UC1: { name: 'One', feedTypes: ['videos', 'posts'], membersOnly: true } })
})

test('the desktop notifier persists state and shows localized notifications', async t => {
  const { file, shown, notifier, configure, observe } = await notifierFixture(t)
  const titles = { live: '{channel} is live' }
  await configure({ titles })
  await observe(entry('a'))
  await notifier.observe({ channelId: 'UC1', feedType: 'posts', entries: [entry('p')] })

  // Uploads already in the watch history, for example from another device, need no notification.
  const restarted = createUploadNotifier({ file, show: ({ isWanted, ...notification }) => shown.push(notification), isWatched: async id => id === 'w' })
  await restarted.configure({
    enabled: true,
    thumbnailUrl: 'https://i.ytimg.com/vi/{id}/mqdefault.jpg',
    titles,
    channels: videosOf('UC1', 'One')
  })
  await restarted.observe({
    channelId: 'UC1',
    feedType: 'videos',
    entries: [entry('m', NOW, { membersOnly: true }), entry('l', Date.now(), { live: true }), entry('w', Date.now()), entry('b', Date.now()), entry('a')]
  })
  assert.deepEqual(shown, [
    { title: 'One is live', body: 'Title l', url: 'https://www.youtube.com/watch?v=l', silent: false, target: { kind: 'live', path: '/watch/l' }, thumbnail: 'https://i.ytimg.com/vi/l/mqdefault.jpg' },
    { title: 'One', body: 'Title b', url: 'https://www.youtube.com/watch?v=b', silent: false, target: { kind: 'video', path: '/watch/b' }, thumbnail: 'https://i.ytimg.com/vi/b/mqdefault.jpg' }
  ])

  await restarted.configure({ enabled: false })
  await assert.rejects(readFile(file))
})

test('saved state without known upload IDs per feed is kept as a backup and replaced', async t => {
  t.mock.method(console, 'error', () => {})
  const { directory } = await notifierFixture(t)
  for (const [index, known] of [true, { 'UC1:videos': 42 }].entries()) {
    const file = path.join(directory, `state-${index}.json`)
    const saved = JSON.stringify({ known, notified: [] })
    await writeFile(file, saved)
    const notifier = createUploadNotifier({ file, show: () => {} })
    await notifier.configure({ enabled: true, titles: {}, channels: videosOf('UC1', 'One') })
    await notifier.observe({ channelId: 'UC1', feedType: 'videos', entries: [entry('a')] })
    const [backup] = (await readdir(directory)).filter(name => name.startsWith(`state-${index}.json.corrupt-`))
    assert.equal(await readFile(path.join(directory, backup), 'utf8'), saved)
  }
})

test('turning a channel off and on again starts from a fresh baseline', async t => {
  const { shown, configure: configureChannels, observe } = await notifierFixture(t)
  const configure = feedTypes => configureChannels({
    channels: { UC1: { name: 'One', feedTypes, membersOnly: false }, ...videosOf('UC2', 'Two') }
  })
  await configure(['videos'])
  await observe(entry('a', Date.now()))
  await configure([])
  await configure(['videos'])
  await observe(entry('b', Date.now()), entry('a', Date.now()))
  assert.deepEqual(shown, [])
  await observe(entry('c', Date.now()), entry('b', Date.now()), entry('a', Date.now()))
  assert.deepEqual(shown.map(notification => notification.body), ['Title c'])
})

test('members-only uploads seen while hidden stay known once they become visible', async t => {
  const { shown, configure: configureChannels, observe } = await notifierFixture(t)
  const configure = membersOnly => configureChannels({ channels: { UC1: { name: 'One', feedTypes: ['videos'], membersOnly } } })
  await configure(false)
  await observe(entry('a', Date.now()))
  await observe(entry('m', Date.now(), { membersOnly: true }), entry('a', Date.now()))
  await configure(true)
  await observe(entry('m', Date.now(), { membersOnly: true }), entry('a', Date.now()))
  assert.deepEqual(shown, [])
  await observe(entry('n', Date.now(), { membersOnly: true }), entry('m', Date.now(), { membersOnly: true }), entry('a', Date.now()))
  assert.deepEqual(shown.map(notification => notification.body), ['Title n'])
})

test('the desktop notifier shows original video titles when untranslated text is preferred', async t => {
  const requested = []
  const { shown, notifier, observe } = await notifierFixture(t, {
    fetch: async (url, init) => {
      const videoId = new URL(new URL(url).searchParams.get('url')).searchParams.get('v')
      assert.equal(init.credentials, 'omit')
      requested.push(videoId)
      if (videoId === 'missing') return new Response('Not Found', { status: 404 })
      return Response.json({ title: `Original ${videoId}` })
    }
  })
  const configure = originalTitles => notifier.configure(createUploadNotificationConfiguration({
    enabled: true,
    subscriptions: [{ id: 'UC1', name: 'One', feedTypes: ['videos', 'posts'], notificationFeedTypes: ['videos', 'posts'] }],
    showMembersOnly: false,
    titles: { videos: '{channel}', posts: '{channel}' },
    originalTitles
  }))
  await configure(true)
  await observe(entry('a'))
  await notifier.observe({ channelId: 'UC1', feedType: 'posts', entries: [entry('p')] })
  await observe(entry('missing', Date.now()), entry('b', Date.now()), entry('a'))
  await notifier.observe({ channelId: 'UC1', feedType: 'posts', entries: [entry('q', Date.now()), entry('p')] })
  await configure(false)
  await observe(entry('c', Date.now()), entry('missing', Date.now()), entry('b', Date.now()), entry('a'))

  assert.deepEqual(shown.map(notification => notification.body), ['Title missing', 'Original b', 'Title q', 'Title c'])
  assert.deepEqual(requested, ['missing', 'b'])
})

test('the desktop notifier drops notifications turned off during the original title lookup', async t => {
  const { promise: lookup, resolve: requested } = Promise.withResolvers()
  let respond
  const { shown, configure, observe } = await notifierFixture(t, {
    fetch: () => {
      requested()
      return new Promise(resolve => { respond = resolve })
    }
  })
  await configure({ originalTitles: true })
  await observe(entry('a'))
  const observed = observe(entry('b', Date.now()), entry('a'))
  await lookup
  await configure({ enabled: false })
  respond(Response.json({ title: 'Original b' }))
  await observed
  assert.deepEqual(shown, [])
})

test('the desktop notifier settles once alerts waiting for an original title are shown', async t => {
  const responders = []
  let requested
  const nextLookup = () => new Promise(resolve => { requested = resolve })
  let lookup = nextLookup()
  const { shown, notifier, configure, observe } = await notifierFixture(t, {
    fetch: url => new Promise(resolve => {
      responders.push(() => resolve(Response.json({ title: `Original ${new URL(new URL(url).searchParams.get('url')).searchParams.get('v')}` })))
      requested()
    })
  })
  await configure({ originalTitles: true })
  await observe(entry('a'))
  observe(entry('b', Date.now()), entry('a'))
  await lookup
  // The upload is already saved as notified, so quitting now must wait for its alert.
  let settled = false
  const settling = notifier.settle().then(() => { settled = true })
  // An alert that starts while settling is waited for too.
  lookup = nextLookup()
  observe(entry('c', Date.now()), entry('b', Date.now()), entry('a'))
  await lookup
  responders.shift()()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, false)
  responders.shift()()
  await settling
  assert.deepEqual(shown.map(notification => notification.body), ['Original b', 'Original c'])
})

test('withheld members-first uploads notify once they become public', () => {
  const state = createUploadNotificationState()
  const ids = uploads => uploads.map(upload => upload.id)
  takeVisibleUploads(state, 'UC1', 'videos', [entry('a', NOW)], false, NOW)
  assert.deepEqual(ids(takeVisibleUploads(state, 'UC1', 'videos', [entry('m', NOW, { membersOnly: true }), entry('a', NOW)], false, NOW)), [])
  assert.deepEqual(ids(takeVisibleUploads(state, 'UC1', 'videos', [entry('m', NOW), entry('a', NOW)], false, NOW + 8 * 24 * HOUR)), ['m'])
  assert.deepEqual(ids(takeVisibleUploads(state, 'UC1', 'videos', [entry('m', NOW), entry('a', NOW)], false, NOW)), [])
})

test('a failed save keeps detected uploads for the next refresh', async t => {
  const { file, shown, configure, observe } = await notifierFixture(t)
  await configure()
  await observe(entry('a', Date.now()))
  const saved = await readFile(file, 'utf8')
  await rm(file)
  // A directory in place of the file makes the rename fail.
  await mkdir(file)
  const feed = [entry('b', Date.now()), entry('a', Date.now())]
  await assert.rejects(observe(...feed))
  await rm(file, { recursive: true })
  await writeFile(file, saved)
  await observe(...feed)
  assert.deepEqual(shown.map(notification => notification.body), ['Title b'])
})

test('entries another feed of the channel already recorded are not new', () => {
  const state = createUploadNotificationState()
  takeNewUploads(state, 'UC1', 'videos', [entry('s', NOW), entry('a', NOW)], NOW)
  takeNewUploads(state, 'UC1', 'shorts', [], NOW)
  takeNewUploads(state, 'UC2', 'shorts', [], NOW)
  assert.deepEqual(takeNewUploads(state, 'UC1', 'shorts', [entry('s', NOW)], NOW), [])
  assert.deepEqual(takeNewUploads(state, 'UC2', 'shorts', [entry('s', NOW)], NOW).map(upload => upload.id), ['s'])
})

const loadUploadNotifications = stand => loadModule('src/renderer/helpers/uploadNotifications.js', {
  process: { env: { IS_ELECTRON: true } },
  ...stand,
}, { shallow: true, modules: { 'src/newUploadNotifications.js': newUploadNotifications } })

test('the renderer reports only feeds with notifications turned on', async () => {
  const reported = []
  const context = await loadUploadNotifications({
    store: { getters: { getEnableUploadNotifications: true } },
    window: {
      ftElectron: {
        subscriptionAutoRefresh: {
          configureUploadNotifications: async () => {},
          observeUploads: async value => { reported.push(`${value.channelId}/${value.feedType}`) }
        }
      }
    },
  })
  context.reportSubscriptionUploads('UCa', 'videos', [])
  await context.configureUploadNotifications({ enabled: true, channels: { UCa: { feedTypes: ['videos'] } } })
  context.reportSubscriptionUploads('UCa', 'videos', [])
  context.reportSubscriptionUploads('UCa', 'shorts', [])
  context.reportSubscriptionUploads('UCb', 'videos', [])
  await context.configureUploadNotifications({ enabled: false })
  context.reportSubscriptionUploads('UCa', 'videos', [])
  assert.deepEqual(reported, ['UCa/videos'])
})

test('collaborations listed after known uploads still notify, and uploads the cache only kept are no overlap', async () => {
  const state = createUploadNotificationState()
  const notified = []
  const getters = { getEnableUploadNotifications: true, getIncludeSubscriptionCollaborations: true }
  const context = await loadUploadNotifications({
    store: { getters },
    window: {
      ftElectron: {
        subscriptionAutoRefresh: {
          configureUploadNotifications: async () => {},
          observeUploads: async ({ channelId, feedType, entries }) => {
            notified.push(...takeNewUploads(state, channelId, feedType, entries).map(upload => upload.id))
          }
        }
      }
    },
  })
  await context.configureUploadNotifications({ enabled: true, channels: { UCa: { feedTypes: ['videos'] } } })
  const video = (videoId, extra) => ({ videoId, title: videoId, published: Date.now() - HOUR, ...extra })
  const knownCollaboration = video('known-collaboration', { isCollaboration: true })

  context.reportSubscriptionUploads('UCa', 'videos', [video('known-upload'), knownCollaboration])
  context.reportSubscriptionUploads('UCa', 'videos', [video('known-upload'), video('new-collaboration', { isCollaboration: true }), knownCollaboration])
  getters.getIncludeSubscriptionCollaborations = false
  context.reportSubscriptionUploads('UCa', 'videos', [video('known-upload'), video('hidden-collaboration', { isCollaboration: true }), knownCollaboration])
  // An older upload that the cache only kept is no overlap, so a list without a known upload starts a new baseline
  context.reportSubscriptionUploads('UCa', 'videos', [video('unrelated-upload'), video('known-upload', { lastListedAt: Date.now() - HOUR })])
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(notified, ['new-collaboration'])
})

test('refreshes of another profile also fetch channels with notifications turned on', async () => {
  const alpha = { id: 'UCa' }
  const beta = { id: 'UCb' }
  const gamma = { id: 'UCc' }
  const context = await loadUploadNotifications({
    store: { getters: { getEnableUploadNotifications: true, getAllRootSubscriptions: [alpha, beta, gamma] } },
    window: { ftElectron: { subscriptionAutoRefresh: { configureUploadNotifications: async () => {} } } },
  })
  const fetched = (subscriptions, feedType) => context.includeNotificationChannels(subscriptions, feedType).map(channel => channel.id)
  assert.deepEqual(fetched([alpha], 'videos'), ['UCa'])
  await context.configureUploadNotifications({ enabled: true, channels: { UCa: { feedTypes: ['videos'] }, UCb: { feedTypes: ['videos'] }, UCc: { feedTypes: ['posts'] } } })
  assert.deepEqual(fetched([alpha], 'videos'), ['UCa', 'UCb'])
  assert.deepEqual(fetched([], 'posts'), ['UCc'])
  context.store.getters.getEnableUploadNotifications = false
  assert.deepEqual(fetched([alpha], 'videos'), ['UCa'])
})

test('settling waits for notifications that are still being delivered', async t => {
  let delivered = false
  const { notifier, configure, observe } = await notifierFixture(t, {
    // Delivery can wait for a history write and a thumbnail.
    show: () => new Promise(resolve => setTimeout(() => { delivered = true; resolve() }, 50))
  })
  await configure()
  await observe(entry('a'))
  observe(entry('b', Date.now()), entry('a'))
  await notifier.settle()
  assert.equal(delivered, true)
})
