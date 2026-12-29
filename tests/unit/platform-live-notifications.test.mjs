import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createPlatformLiveNotifier } from '../../src/main/platformLiveNotifications.js'

const CHANNEL = { id: '1001', login: 'streamer', name: 'Streamer', notify: true }
const OTHER = { id: '1002', login: 'other', name: 'Other', notify: true }

function user({ id, login, name }, stream) {
  return { id, login, displayName: name, stream: stream ? { id: stream, title: `${name} stream`, previewImageURL: 'https://cdn.example.test/live.jpg' } : null }
}

async function setup(t, platform = 'twitch', respond = null) {
  const directory = await mkdtemp(path.join(tmpdir(), 'platform-live-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const state = { streams: {}, shown: [], live: [], checks: 0, waiters: [], timers: new Set() }
  const file = path.join(directory, 'live-notifications.json')
  const create = () => createPlatformLiveNotifier({
    platform,
    file,
    intervalMs: 60_000,
    configureDelayMs: 0,
    // Real timers, whose pending ones the tests can see
    timers: {
      setTimeout: (callback, delay) => {
        const timer = setTimeout(() => {
          state.timers.delete(timer)
          callback()
        }, delay)
        state.timers.add(timer)
        return timer
      },
      clearTimeout: (timer) => {
        state.timers.delete(timer)
        clearTimeout(timer)
      }
    },
    fetch: async (url, options) => {
      if (respond) return respond(url, options)
      const { query, variables } = JSON.parse(options.body)
      state.requested = variables.ids
      const users = variables.ids.map(id => user(id === CHANNEL.id ? CHANNEL : OTHER, state.streams[id]))
      if (!query.includes('guestStarChannelCollaboration')) return Response.json({ data: { users } })
      // The channel streams together with the other one, which takes part without its own stream
      const guests = [user(CHANNEL, null), user(OTHER, null)].map(guest => ({ user: guest }))
      return Response.json({ data: { users, guestStarChannelCollaboration: [{ id: CHANNEL.id, session: { guests } }] } })
    },
    show: async ({ isWanted, ...notification }) => { state.shown.push(notification) },
    onLive: (live, configuration, channelIds) => {
      state.live = live
      state.configuration = configuration
      state.checkedIds = channelIds
      state.checks++
      state.waiters.splice(0).forEach(resolve => resolve())
    }
  })
  // Waits for a check to load the live streams. It saves them and shows its
  // notifications after that.
  const checked = () => new Promise(resolve => state.waiters.push(resolve))
  const readKnown = async () => {
    try {
      return JSON.parse(await readFile(file, 'utf8')).known
    } catch {
      return null
    }
  }
  return { state, file, create, checked, readKnown }
}

/**
 * @param {() => unknown} condition
 */
async function until(condition) {
  for (let attempt = 0; !(await condition()); attempt++) {
    if (attempt >= 1000) throw new Error('The condition never held')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

test('announces each broadcast once, starting from the streams live at the first check', async t => {
  const { state, file, create, checked, readKnown } = await setup(t)
  let notifier = create()
  t.after(() => notifier.stop())
  const configuration = { enabled: true, channels: [CHANNEL], title: '{channel} is live' }

  state.streams = { [CHANNEL.id]: 's1' }
  notifier.configure(configuration)
  await checked()
  await until(async () => (await readKnown())?.[CHANNEL.id]?.includes('s1'))
  // Live before the first check, so not news
  assert.deepEqual(state.shown, [])
  assert.deepEqual(state.live.map(stream => stream.id), ['s1'])
  // The feed takes these streams over, so they keep the channels they stream together with
  assert.deepEqual(state.live[0].collaborators?.map(channel => channel.name), [OTHER.name])

  // A later broadcast, after a restart, is announced once
  notifier.stop()
  state.streams = { [CHANNEL.id]: 's2' }
  notifier = create()
  notifier.configure(configuration)
  await until(() => state.shown.length > 0)
  assert.deepEqual(state.shown, [{
    title: 'Streamer is live',
    body: 'Streamer stream',
    url: 'https://www.twitch.tv/streamer',
    thumbnail: 'https://cdn.example.test/live.jpg',
    silent: false,
    target: { kind: 'live', path: '/external-media', query: { url: 'https://www.twitch.tv/streamer', stream: 's2' } }
  }])
  // Nor again after another restart
  notifier.stop()
  notifier = create()
  notifier.configure(configuration)
  await checked()

  // A newly followed channel that is live is not news either. Checks run one
  // at a time, so once this one saved, the one before has finished too.
  state.streams = { [CHANNEL.id]: 's2', [OTHER.id]: 'o1' }
  notifier.configure({ ...configuration, channels: [CHANNEL, OTHER] })
  await until(async () => (await readKnown())?.[OTHER.id])
  assert.equal(state.shown.length, 1)
  assert.deepEqual(await readKnown(), { [CHANNEL.id]: ['s2', 's1'], [OTHER.id]: ['o1'] })

  // Turning notifications off forgets the streams, and stops the checks
  await until(() => state.timers.size > 0)
  await notifier.configure({ ...configuration, enabled: false })
  await assert.rejects(readFile(file, 'utf8'), { code: 'ENOENT' })
  assert.equal(state.timers.size, 0)
})

test('accepts only valid channels and a title for the channel name', async t => {
  const { state, create, checked } = await setup(t)
  const notifier = create()
  t.after(() => notifier.stop())
  state.streams = {}
  notifier.configure({ enabled: true, title: 'Live', channels: [CHANNEL, { id: 'x', login: 'bad' }, { id: '1003', login: '../x' }] })
  await checked()
  state.streams = { [CHANNEL.id]: 's1' }
  notifier.configure({ enabled: true, title: 'Live!', channels: [CHANNEL, OTHER] })
  await until(() => state.shown.length > 0)
  // Titles without the channel fall back to its name
  assert.deepEqual(state.shown.map(notification => notification.title), ['Streamer'])
})

test('checks for the channels whose streams play on their own while notifications are off', async t => {
  const { state, file, create, checked } = await setup(t)
  const notifier = create()
  t.after(() => notifier.stop())
  state.streams = { [OTHER.id]: 'o1' }
  await notifier.configure({ enabled: false, title: '{channel} is live', channels: [CHANNEL, { ...OTHER, autoplay: true }] })
  await checked()
  // Twitch learns only of that channel
  assert.deepEqual(state.requested, [OTHER.id])
  assert.deepEqual(state.live.map(stream => stream.id), ['o1'])
  assert.deepEqual(state.configuration.channels.map(channel => channel.autoplay ?? false), [false, true])

  // Without notifications, nothing is announced or saved. A change of the
  // channels checks again right away.
  state.streams = { [CHANNEL.id]: 's1', [OTHER.id]: 'o2' }
  await until(() => state.timers.size > 0)
  notifier.configure({ enabled: false, title: '{channel} is live', channels: [{ ...CHANNEL, name: 'Renamed' }, { ...OTHER, autoplay: true }] })
  await checked()
  await until(() => state.timers.size > 0)
  assert.deepEqual(state.live.map(stream => stream.id), ['o2'])
  assert.deepEqual(state.shown, [])
  await assert.rejects(readFile(file, 'utf8'), { code: 'ENOENT' })

  // Nor do the checks run without such channels
  await notifier.configure({ enabled: false, title: '{channel} is live', channels: [CHANNEL, OTHER] })
  assert.equal(state.timers.size, 0)
})

test('announces only the channels with notifications, and checks the others only for their own streams', async t => {
  const { state, create, checked } = await setup(t)
  const notifier = create()
  t.after(() => notifier.stop())
  const { notify: _, ...muted } = OTHER
  const configuration = { enabled: true, title: '{channel} is live', channels: [CHANNEL, muted] }
  await notifier.configure(configuration)
  await checked()
  // Twitch learns only of the channel with notifications
  assert.deepEqual(state.requested, [CHANNEL.id])
  assert.deepEqual(state.checkedIds, [CHANNEL.id])

  // A muted channel whose streams play on its own is checked, but not announced
  state.streams = { [CHANNEL.id]: 's1', [OTHER.id]: 'o1' }
  await until(() => state.timers.size > 0)
  await notifier.configure({ ...configuration, channels: [CHANNEL, { ...muted, autoplay: true }] })
  await until(() => state.shown.length > 0)
  assert.deepEqual(state.checkedIds, [CHANNEL.id, OTHER.id])
  assert.deepEqual(state.live.map(stream => stream.id).sort(), ['o1', 's1'])
  assert.deepEqual(state.shown.map(notification => notification.title), ['Streamer is live'])

  // Without a channel to announce, notifications count as off
  await until(() => state.timers.size > 0)
  await notifier.configure({ ...configuration, channels: [{ ...CHANNEL, notify: false }, muted] })
  assert.equal(state.timers.size, 0)
})

// Kick's requests are paced, also across tests, and ones that wait can start in any order.
// A clock that jumps past the pacing before each check lets its requests start right away.
let kickClock = Date.now()

test('announces Kick streams, and keeps the known streams of channels it could not check', async t => {
  const recording = '01234567-89ab-4def-8123-456789abcdef'
  /** Stream IDs by slug, null while offline, undefined while Kick fails, and false while it sends something else */
  let streams = { streamer: 1, other: null }
  const { state, create, checked, readKnown } = await setup(t, 'kick', (url) => {
    const [, slug, list] = new URL(url).pathname.match(/^\/api\/v2\/channels\/([^/]+)\/(livestream|videos)$/)
    const id = streams[slug]
    if (id === undefined) return new Response('', { status: 503 })
    if (id === false) return Response.json({ data: {} })
    if (list === 'videos') return Response.json([{ id, is_live: true, video: { uuid: recording } }])
    return Response.json({ data: id && { id, session_title: `Stream ${id}`, created_at: '2026-01-31T12:00:00.000000Z', viewers: 5, thumbnail: { src: 'https://images.example.test/live.jpg' } } })
  })
  const channels = [
    { id: 'streamer', login: 'streamer', name: 'Streamer', notify: true },
    { id: 'other', login: 'other', name: 'Other', notify: true },
    // Not a channel's address
    { id: '../videos', login: '../videos', name: 'Invalid', notify: true }
  ]
  const notifier = create()
  t.after(() => notifier.stop())
  t.mock.timers.enable({ apis: ['Date'], now: kickClock })
  // Another title is another configuration, which checks again right away
  const check = async (title) => {
    t.mock.timers.setTime(kickClock += 10_000)
    const done = checked()
    notifier.configure({ enabled: true, title, channels })
    await done
    await until(() => state.timers.size > 0)
  }

  await check('{channel} is live')
  assert.deepEqual(state.live.map(({ id, archiveId, author, channelId }) => ({ id, archiveId, author, channelId })),
    [{ id: '1', archiveId: recording, author: 'Streamer', channelId: 'streamer' }])
  assert.deepEqual(await readKnown(), { streamer: ['1'], other: [] })

  streams = { other: 2 }
  await check('{channel} is live!')
  assert.deepEqual(state.checkedIds, ['other'])
  assert.deepEqual(state.shown, [{
    title: 'Other is live!',
    body: 'Stream 2',
    url: 'https://kick.com/other',
    thumbnail: 'https://images.example.test/live.jpg',
    silent: false,
    target: { kind: 'live', path: '/external-media', query: { url: 'https://kick.com/other', stream: '2' } }
  }])

  // The stream known before the failed check isn't news, and the one that started since is
  streams = { streamer: 1, other: 2 }
  await check('{channel} is live!!')
  assert.equal(state.shown.length, 1)
  streams = { streamer: false, other: 2 }
  await check('{channel} is live')
  assert.deepEqual(state.checkedIds, ['other'])
  streams = { streamer: 3, other: 2 }
  await check('{channel} is live!')
  assert.deepEqual(state.shown.map(notification => notification.body), ['Stream 2', 'Stream 3'])
})

test('ends the requests of a check once its channels are outdated', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: kickClock += 10_000 })
  const requested = []
  const { state, create, checked } = await setup(t, 'kick', async (url, { signal }) => {
    const slug = new URL(url).pathname.split('/')[4]
    requested.push(slug)
    if (slug === 'other') return Response.json({ data: null })
    // Kick never answers
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  })
  const notifier = create()
  t.after(() => notifier.stop())
  const channel = id => ({ id, login: id, name: id, notify: true })
  // More than run at the same time, so some requests are still to come
  notifier.configure({ enabled: true, title: '{channel}', channels: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map(channel) })
  await until(() => requested.length === 4)
  const done = checked()
  notifier.configure({ enabled: true, title: '{channel}', channels: [channel('other')] })
  await done
  assert.deepEqual(requested, ['a1', 'a2', 'a3', 'a4', 'other'])
  assert.deepEqual(state.checkedIds, ['other'])
})
