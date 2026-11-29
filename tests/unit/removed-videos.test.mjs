import assert from 'node:assert/strict'
import test from 'node:test'

import {
  classifyInvidiousAvailability,
  classifyPlayerAvailability,
  findMissingFeedEntries
} from '../../src/removedVideos.js'

const video = (letter, fields = {}) => ({ videoId: letter.repeat(11), ...fields })

test('only videos newer than one the new feed still lists are missing', () => {
  const previous = [video('a'), video('b'), video('c'), video('d')]
  // b was removed; d fell off the end as e was uploaded
  assert.deepEqual(findMissingFeedEntries(previous, [video('e'), video('a'), video('c')]).map(entry => entry.videoId), ['b'.repeat(11)])
  // Without overlap the list was replaced, for example after a source change
  assert.deepEqual(findMissingFeedEntries(previous, [video('x'), video('y')]), [])
  assert.deepEqual(findMissingFeedEntries(previous, []), [])
  // Collaborations and members-only videos leave the feed with their settings
  assert.deepEqual(findMissingFeedEntries(
    [video('a', { isCollaboration: true }), video('b', { isMembersOnly: true }), video('c')],
    [video('c')]
  ), [])
})

test('player responses tell removed videos from blocked ones', () => {
  const id = 'a'.repeat(11)
  const playable = (fields = {}) => ({ videoDetails: { videoId: id }, playabilityStatus: { status: 'OK' }, ...fields })
  assert.equal(classifyPlayerAvailability(playable(), id), 'available')
  assert.equal(classifyPlayerAvailability(playable({ microformat: { playerMicroformatRenderer: { isUnlisted: true } } }), id), 'unlisted')
  assert.equal(classifyPlayerAvailability({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Private video' } }, id), 'private')
  assert.equal(classifyPlayerAvailability({ playabilityStatus: { status: 'ERROR', reason: 'This video has been removed by the uploader' } }, id), 'deleted')
  assert.equal(classifyPlayerAvailability({
    playabilityStatus: {
      status: 'ERROR',
      reason: 'Video unavailable',
      errorScreen: { playerErrorMessageRenderer: { subreason: { runs: [{ text: 'This video is no longer available because the YouTube account associated with this video has been terminated.' }] } } }
    }
  }, id), 'unavailable')
  for (const playabilityStatus of [
    { status: 'ERROR', reason: 'Video unavailable' },
    { status: 'UNPLAYABLE', reason: 'The uploader has not made this video available in your country' },
    { status: 'UNPLAYABLE', reason: 'Video unavailable', errorScreen: { playerErrorMessageRenderer: { subreason: { simpleText: 'This video contains content from a label, who has blocked it in your country on copyright grounds.' } } } },
    { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' }
  ]) {
    assert.equal(classifyPlayerAvailability({ playabilityStatus }, id), 'uncertain')
  }
  // Another video's response says nothing about this one
  assert.equal(classifyPlayerAvailability({ videoDetails: { videoId: 'b'.repeat(11) }, playabilityStatus: { status: 'OK' } }, id), 'uncertain')
})

test('Invidious responses keep a bare unavailable error uncertain', () => {
  const id = 'a'.repeat(11)
  assert.equal(classifyInvidiousAvailability({ videoId: id, isListed: false }, id), 'unlisted')
  assert.equal(classifyInvidiousAvailability({ videoId: id, isListed: true }, id), 'available')
  assert.equal(classifyInvidiousAvailability({ error: 'This video is private' }, id), 'private')
  assert.equal(classifyInvidiousAvailability({ detail: 'This video has been removed for violating YouTube\'s Terms of Service' }, id), 'unavailable')
  assert.equal(classifyInvidiousAvailability({ error: 'Video unavailable' }, id), 'uncertain')
  assert.equal(classifyInvidiousAvailability(null, id), 'uncertain')
})

test('a removal is announced once a second check confirms it, and a returning video is dropped', async (t) => {
  const { default: Datastore } = await import('@seald-io/nedb')
  const { registerHooks } = await import('node:module')
  globalThis.__removedVideoStores = {
    settings: new Datastore(),
    videoMetadataCache: new Datastore()
  }
  const handlers = globalThis.__removedVideoHandlers = new Map()
  const broadcasts = globalThis.__removedVideoBroadcasts = []
  const stubs = {
    '../datastores': 'export const { settings, videoMetadataCache } = globalThis.__removedVideoStores',
    './ipc': 'export const handleTrusted = (channel, handler) => globalThis.__removedVideoHandlers.set(channel, handler); export const sendToAppWindows = channel => globalThis.__removedVideoBroadcasts.push(channel)',
    './videoMetadataCache': 'let queue = Promise.resolve(); export const enqueueVideoMetadataCacheTask = operation => (queue = queue.then(operation)); export const getVideoMetadataCacheClearedAt = () => 0'
  }
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL?.endsWith('/src/main/removedVideos.js') && specifier in stubs) {
        return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stubs[specifier])}` }
      }
      if (specifier.startsWith('.') && !/\.m?js$/.test(specifier)) return nextResolve(`${specifier}.js`, context)
      return nextResolve(specifier, context)
    }
  })
  const { IpcChannels } = await import('../../src/constants.js')
  const { observeSubscriptionFeedReplacements, setupRemovedVideosIpc } = await import('../../src/main/removedVideos.js')
  hooks.deregister()

  const { settings, videoMetadataCache } = globalThis.__removedVideoStores
  await settings.insertAsync([{ _id: 'enableVideoMetadataCache', value: true }, { _id: 'trackRemovedVideos', value: true }])
  const shown = []
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 })
  setupRemovedVideosIpc({
    show: notification => shown.push(notification),
    getTranslator: async () => (key, { channel }) => `${key} ${channel}`,
    getAppUrl: (path, { video }) => `app://bundle/index.html#${path}?video=${video}`
  })
  const call = (channel, ...args) => handlers.get(channel)(null, ...args)

  const removed = video('b', { title: 'Removed', author: 'Channel' })
  const replace = entries => observeSubscriptionFeedReplacements([{
    channelId: 'UCchannel', field: 'videos', previous: [video('a'), removed, video('c')], previousTimestamp: 0, entries
  }])
  await replace([video('a'), video('c')])
  assert.deepEqual(await call(IpcChannels.REMOVED_VIDEOS_CLAIM), [removed.videoId])
  // Claimed videos wait for the window that checks them, until it would have reported them
  assert.deepEqual(await call(IpcChannels.REMOVED_VIDEOS_CLAIM), [])
  broadcasts.length = 0
  t.mock.timers.tick(10 * 60_000)
  // The windows hear when a lease ends, as the window that claimed the video may have closed
  for (let turn = 0; turn < 100 && broadcasts.length === 0; turn++) await new Promise(resolve => setImmediate(resolve))
  assert.ok(broadcasts.includes(IpcChannels.REMOVED_VIDEOS_PENDING))
  assert.deepEqual(await call(IpcChannels.REMOVED_VIDEOS_CLAIM), [removed.videoId])
  await call(IpcChannels.REMOVED_VIDEOS_REPORT, [{ videoId: removed.videoId, status: 'private' }])
  // A late report from the window whose lease ended is no confirmation
  await call(IpcChannels.REMOVED_VIDEOS_REPORT, [{ videoId: removed.videoId, status: 'private' }])
  assert.equal(shown.length, 0)
  assert.deepEqual(await call(IpcChannels.REMOVED_VIDEOS_CLAIM), [])

  // A contradicting check needs its own confirmation
  t.mock.timers.tick(30 * 60_000)
  assert.deepEqual(await call(IpcChannels.REMOVED_VIDEOS_CLAIM), [removed.videoId])
  await call(IpcChannels.REMOVED_VIDEOS_REPORT, [{ videoId: removed.videoId, status: 'deleted' }])
  assert.equal(shown.length, 0)

  t.mock.timers.tick(30 * 60_000)
  assert.deepEqual(await call(IpcChannels.REMOVED_VIDEOS_CLAIM), [removed.videoId])
  await call(IpcChannels.REMOVED_VIDEOS_REPORT, [{ videoId: removed.videoId, status: 'deleted' }])
  // A late duplicate report does not announce it again
  await call(IpcChannels.REMOVED_VIDEOS_REPORT, [{ videoId: removed.videoId, status: 'deleted' }])
  // System notifications open the page, as the video may be gone
  assert.deepEqual(shown.map(({ title, body, url }) => [title, body, url]),
    [['Removed Videos.Notifications.Deleted Channel', 'Removed', `app://bundle/index.html#/removed-videos?video=${removed.videoId}`]])
  assert.deepEqual((await call(IpcChannels.REMOVED_VIDEOS_LIST)).map(({ videoId, status }) => [videoId, status]), [[removed.videoId, 'deleted']])

  // The video is public again
  await observeSubscriptionFeedReplacements([{ channelId: 'UCchannel', field: 'videos', previous: [video('a'), video('c')], previousTimestamp: 0, entries: [video('a'), removed, video('c')] }])
  assert.deepEqual(await call(IpcChannels.REMOVED_VIDEOS_LIST), [])
  assert.equal(await videoMetadataCache.countAsync({}), 0)
})
