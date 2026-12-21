import assert from 'node:assert/strict'
import test from 'node:test'
import { withYouTubeTextLanguage } from '../../src/renderer/helpers/youtube-text.js'
import {
  classifyInvidiousAvailability,
  classifyPlayerAvailability,
  findMissingFeedEntries,
  isMeaningfulViewCountDrop,
  parseChannelViewCount
} from '../../src/removedVideos.js'
import { memoryDatastore } from '../helpers/memory-datastore.mjs'
import { createDefaultSettings } from '../../src/settingsDefaults.js'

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
  // YouTube's current error screen
  const interstitial = description => ({ playerInterstitialRenderer: { content: { interstitialViewModel: { title: { content: 'Video unavailable' }, description: { content: description } } } } })
  assert.equal(classifyPlayerAvailability({
    playabilityStatus: { status: 'ERROR', reason: 'Video unavailable', errorScreen: interstitial('This video is no longer available because the YouTube account associated with this video has been terminated.') }
  }, id), 'unavailable')
  for (const playabilityStatus of [
    { status: 'UNPLAYABLE', reason: 'Video unavailable', errorScreen: interstitial('The uploader has not made this video available in your country') },
    { status: 'ERROR', reason: 'Video unavailable' },
    { status: 'UNPLAYABLE', reason: 'The uploader has not made this video available in your country' },
    { status: 'UNPLAYABLE', reason: 'Video unavailable', errorScreen: { playerErrorMessageRenderer: { subreason: { simpleText: 'This video contains content from a label, who has blocked it in your country on copyright grounds.' } } } },
    { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' }
  ]) {
    assert.equal(classifyPlayerAvailability({ playabilityStatus }, id), 'uncertain')
  }
  // YouTube refuses to play videos to sessions without a PO token, but still describes them
  const refused = { status: 'UNPLAYABLE', reason: 'The page needs to be reloaded.' }
  assert.equal(classifyPlayerAvailability(playable({ playabilityStatus: refused, microformat: { playerMicroformatRenderer: {} } }), id), 'available')
  assert.equal(classifyPlayerAvailability(playable({ playabilityStatus: refused, microformat: { playerMicroformatRenderer: { isUnlisted: true } } }), id), 'unlisted')
  assert.equal(classifyPlayerAvailability({ playabilityStatus: refused }, id), 'uncertain')
  // A region block stays uncertain even with the video's details
  assert.equal(classifyPlayerAvailability(playable({
    playabilityStatus: { status: 'UNPLAYABLE', reason: 'The uploader has not made this video available in your country' },
    microformat: { playerMicroformatRenderer: {} }
  }), id), 'uncertain')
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

test('only a meaningful drop in a channel\'s view count asks for a scan', () => {
  assert.equal(isMeaningfulViewCountDrop(1_000_000, 998_000), true)
  // Audits take off a few views, and counts grow
  assert.equal(isMeaningfulViewCountDrop(1_000_000, 999_500), false)
  assert.equal(isMeaningfulViewCountDrop(5_000, 4_950), false)
  assert.equal(isMeaningfulViewCountDrop(5_000, 4_850), true)
  assert.equal(isMeaningfulViewCountDrop(1_000_000, 1_000_100), false)
  // Without a previous count there is nothing to compare
  assert.equal(isMeaningfulViewCountDrop(undefined, 1_000), false)
  assert.equal(isMeaningfulViewCountDrop(1_000_000, null), false)
})

test('channel view counts are read only from exact About page counts', () => {
  assert.equal(parseChannelViewCount('1,234,567 views'), 1_234_567)
  assert.equal(parseChannelViewCount('1.234.567 Aufrufe'), 1_234_567)
  assert.equal(parseChannelViewCount('1.2M views'), null)
  assert.equal(withYouTubeTextLanguage('de', () => parseChannelViewCount('1,2 Mio. Aufrufe')), null)
  assert.equal(withYouTubeTextLanguage('ja', () => parseChannelViewCount('16万回視聴')), null)
  assert.equal(withYouTubeTextLanguage('ja', () => parseChannelViewCount('12,345,678 回視聴')), 12_345_678)
  assert.equal(parseChannelViewCount('No views'), null)
  // A channel that took down all its videos lost all its views.
  assert.equal(parseChannelViewCount('0 views'), 0)
  assert.equal(withYouTubeTextLanguage('ar', () => parseChannelViewCount('١٢٣ مشاهدة')), 123)
  assert.equal(isMeaningfulViewCountDrop(1_000_000, 0), true)
  assert.equal(parseChannelViewCount(undefined), null)
})

/** Loads the main process module once, with datastores the tests can fill. */
let mainModule = null
async function loadMainModule() {
  if (mainModule) {
    for (const store of Object.values(mainModule.stores)) await store.removeAsync({}, { multi: true })
    return mainModule
  }
  const { registerHooks } = await import('node:module')
  globalThis.__removedVideoStores = {
    settings: memoryDatastore('settings'),
    profiles: memoryDatastore('profiles'),
    subscriptionCache: memoryDatastore('subscription-cache'),
    videoMetadataCache: memoryDatastore('video-metadata-cache')
  }
  globalThis.__removedVideoHandlers = new Map()
  globalThis.__removedVideoSettingDefaults = createDefaultSettings({ supportsLocalApi: true, isElectron: true })
  globalThis.__removedVideoBroadcasts = []
  const stubs = {
    '../datastores': 'export const { settings, profiles, subscriptionCache, videoMetadataCache } = globalThis.__removedVideoStores',
    './ipc': 'export const handleTrusted = (channel, handler) => globalThis.__removedVideoHandlers.set(channel, handler); export const sendToAppWindows = channel => globalThis.__removedVideoBroadcasts.push(channel)',
    './settings': 'export const readSetting = async id => (await globalThis.__removedVideoStores.settings.findOneAsync({ _id: id }))?.value ?? globalThis.__removedVideoSettingDefaults[id]',
    './videoMetadataCache': "let queue = Promise.resolve(); export const FEED_TITLES_TYPE = 'feed-titles'; export const enqueueVideoMetadataCacheTask = operation => (queue = queue.then(operation)); export const getVideoMetadataCacheClearedAt = () => 0"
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
  const removedVideos = await import('../../src/main/removedVideos.js')
  hooks.deregister()
  const stores = globalThis.__removedVideoStores
  mainModule = { IpcChannels, ...removedVideos, stores, handlers: globalThis.__removedVideoHandlers, broadcasts: globalThis.__removedVideoBroadcasts }
  return mainModule
}

/** Lets the main process finish what a timer or an IPC call started. */
async function settle(done = () => false) {
  for (let turn = 0; turn < 100 && !await done(); turn++) await new Promise(resolve => setImmediate(resolve))
}

test('a removal is announced once a second check confirms it, and a returning video is dropped', async (t) => {
  const { IpcChannels, observeSubscriptionFeedReplacements, setupRemovedVideosIpc, stores, handlers, broadcasts } = await loadMainModule()
  const { settings, profiles, videoMetadataCache } = stores
  await settings.insertAsync([
    { _id: 'enableVideoMetadataCache', value: true },
    { _id: 'trackRemovedVideos', value: true },
    { _id: 'removedVideoCheckIntervalHours', value: 0 }
  ])
  await profiles.insertAsync({ _id: 'allChannels', subscriptions: [{ id: 'UCchannel' }] })
  const shown = []
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 })
  setupRemovedVideosIpc({
    show: notification => shown.push(notification),
    getTranslator: async () => (key, { channel }) => `${key} ${channel}`,
    getAppUrl: (path, { video }) => `app://bundle/index.html#${path}?video=${video}`
  })
  const call = (channel, ...args) => handlers.get(channel)(null, ...args)

  // The previous write only kept it, so it was last seen when a write last listed it
  const removed = video('b', { title: 'Removed', author: 'Channel', lastListedAt: 300 })
  const replace = entries => observeSubscriptionFeedReplacements([{
    channelId: 'UCchannel', field: 'videos', previous: [video('a'), removed, video('c')], previousTimestamp: 400, entries
  }])
  await replace([video('a'), video('c')])
  const claim = async () => {
    const claimed = await call(IpcChannels.REMOVED_VIDEOS_CLAIM)
    return { ...claimed, report: status => call(IpcChannels.REMOVED_VIDEOS_REPORT, claimed.claim, [{ videoId: removed.videoId, status }]) }
  }
  const abandoned = await claim()
  assert.deepEqual(abandoned.videoIds, [removed.videoId])
  // Claimed videos wait for the window that checks them, until it would have reported them
  assert.deepEqual((await claim()).videoIds, [])
  broadcasts.length = 0
  t.mock.timers.tick(20 * 60_000)
  // The windows hear when a lease ends, as the window that claimed the video may have closed
  await settle(() => broadcasts.length > 0)
  assert.ok(broadcasts.includes(IpcChannels.REMOVED_VIDEOS_PENDING))
  const first = await claim()
  assert.deepEqual(first.videoIds, [removed.videoId])
  await first.report('private')
  // Reports for a claim that ended, or that was reported already, are no confirmation
  t.mock.timers.tick(30 * 60_000)
  await abandoned.report('private')
  await first.report('private')
  assert.equal(shown.length, 0)

  // A contradicting check needs its own confirmation
  const contradicting = await claim()
  assert.deepEqual(contradicting.videoIds, [removed.videoId])
  await contradicting.report('deleted')
  assert.equal(shown.length, 0)

  t.mock.timers.tick(30 * 60_000)
  const confirming = await claim()
  assert.deepEqual(confirming.videoIds, [removed.videoId])
  await confirming.report('deleted')
  await confirming.report('deleted')
  // System notifications open the page, as the video may be gone
  assert.deepEqual(shown.map(({ title, body, url }) => [title, body, url]),
    [['Removed Videos.Notifications.Deleted Channel', 'Removed', `app://bundle/index.html#/removed-videos?video=${removed.videoId}`]])
  assert.deepEqual((await call(IpcChannels.REMOVED_VIDEOS_LIST)).map(({ videoId, status, lastSeenAt }) => [videoId, status, lastSeenAt]), [[removed.videoId, 'deleted', 300]])

  // A write of the cached feed that only kept it, such as a collaboration check, doesn't bring it back
  await observeSubscriptionFeedReplacements([{ channelId: 'UCchannel', field: 'videos', previous: [video('a'), video('c')], previousTimestamp: 0, entries: [video('a'), video('c'), removed] }])
  assert.equal((await call(IpcChannels.REMOVED_VIDEOS_LIST)).length, 1)

  // The video is public again
  const listedAgain = { ...removed }
  delete listedAgain.lastListedAt
  await observeSubscriptionFeedReplacements([{ channelId: 'UCchannel', field: 'videos', previous: [video('a'), video('c')], previousTimestamp: 0, entries: [video('a'), listedAgain, video('c')] }])
  assert.deepEqual(await call(IpcChannels.REMOVED_VIDEOS_LIST), [])
  assert.equal(await videoMetadataCache.countAsync({}), 0)
})

test('scheduled scans check the older videos and view counts of tracked channels only', async (t) => {
  const { IpcChannels, observeSubscriptionFeedReplacements, setupRemovedVideosIpc, stores, handlers } = await loadMainModule()
  const { settings, profiles, subscriptionCache, videoMetadataCache } = stores
  await settings.insertAsync([
    { _id: 'enableVideoMetadataCache', value: true },
    { _id: 'trackRemovedVideos', value: true },
    { _id: 'removedVideoCheckIntervalHours', value: 24 }
  ])
  // A separate profile that tracks a channel keeps it tracked; groups that share All Channels' channels have no say.
  await profiles.insertAsync([
    { _id: 'allChannels', subscriptions: [{ id: 'UCtracked' }, { id: 'UCoff', trackRemovedVideos: false }, { id: 'UCown', trackRemovedVideos: false }] },
    { _id: 'separate', separate: true, subscriptions: [{ id: 'UCown' }] },
    { _id: 'group', subscriptions: [{ id: 'UCoff' }] }
  ])
  // The feed only kept p after a refresh no longer listed it
  await subscriptionCache.insertAsync({ _id: 'UCtracked', videos: [video('l'), video('p', { lastListedAt: 200 })] })
  const known = (letter, channelId, observedAt) => ({
    _id: `feed-titles:${letter.repeat(11)}`, type: 'feed-titles', titles: [{ title: `Video ${letter}`, observedAt }], observedAt, channelId, channelName: channelId, feed: 'videos'
  })
  await videoMetadataCache.insertAsync([
    // Still listed, so available
    known('l', 'UCtracked', 300),
    // A translated feed title whose original is not looked up yet
    { ...known('o', 'UCtracked', 100), titles: [], pendingTitle: { feedTitle: 'Video o', observedAt: 100 } },
    known('p', 'UCtracked', 200),
    known('w', 'UCown', 50),
    known('x', 'UCoff', 100),
    // Listed as removed already
    known('r', 'UCtracked', 100),
    { _id: `removed-video:${'r'.repeat(11)}`, type: 'removed-video', channelId: 'UCtracked', status: 'unverified', detectedAt: 0 }
  ])
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100_000_000 })
  setupRemovedVideosIpc({ show: () => {}, getTranslator: async () => key => key, getAppUrl: () => '' })
  await settle(async () => await videoMetadataCache.countAsync({ _id: 'removed-video-scan' }) > 0)
  await settle()
  const call = (channel, ...args) => handlers.get(channel)(null, ...args)
  const claim = () => call(IpcChannels.REMOVED_VIDEOS_CLAIM)

  const report = (claimed, viewCounts = {}) => call(IpcChannels.REMOVED_VIDEOS_REPORT, claimed.claim,
    claimed.videoIds.map(videoId => ({ videoId, status: 'available' })),
    claimed.channelIds.map(channelId => ({ channelId, viewCount: viewCounts[channelId] ?? null })))
  const next = async () => {
    t.mock.timers.tick(30_000)
    return await claim()
  }

  // Checks come due one after another, the videos that left the feeds most recently first, then the channels
  const first = await claim()
  assert.deepEqual([first.videoIds, first.channelIds], [['p'.repeat(11)], []])
  await report(first)
  // A late claim moves the checks after it back, so they stay apart and in order
  t.mock.timers.tick(45_000)
  const late = await claim()
  assert.deepEqual([late.videoIds, late.channelIds], [['o'.repeat(11)], []])
  await report(late)
  t.mock.timers.tick(15_000)
  const moved = await claim()
  assert.deepEqual([moved.videoIds, moved.channelIds], [[], []])
  for (const expected of [[['w'.repeat(11)], []], [[], ['UCtracked']], [[], ['UCown']]]) {
    const claimed = await next()
    assert.deepEqual([claimed.videoIds, claimed.channelIds], expected)
    await report(claimed, { UCtracked: 1_000_000 })
  }

  // Feeds of channels that are not tracked queue nothing, and the next scan waits for the interval
  await observeSubscriptionFeedReplacements([{
    channelId: 'UCoff', field: 'videos', previous: [video('a'), video('b'), video('c')], previousTimestamp: 0, entries: [video('a'), video('c')]
  }])
  assert.equal(await videoMetadataCache.countAsync({ type: 'removed-video', channelId: 'UCoff' }), 0)
  t.mock.timers.tick(15 * 60_000)
  await settle()
  const idle = await claim()
  assert.deepEqual([idle.videoIds, idle.channelIds], [[], []])

  // Dismissed videos stay dismissed in later scans
  await call(IpcChannels.REMOVED_VIDEOS_DISMISS, ['r'.repeat(11)])

  // A day later, a drop in the channel's view count checks its known videos again
  const scanned = async () => (await videoMetadataCache.findOneAsync({ _id: 'removed-video-scan' })).scannedAt
  const firstScan = await scanned()
  t.mock.timers.tick(24 * 60 * 60_000)
  await settle(async () => await scanned() > firstScan)
  await settle()
  const rescan = await claim()
  assert.deepEqual([rescan.videoIds, rescan.channelIds], [['p'.repeat(11)], []])
  await report(rescan)
  for (const videoId of ['o'.repeat(11), 'w'.repeat(11)]) {
    const rescanned = await next()
    assert.deepEqual([rescanned.videoIds, rescanned.channelIds], [[videoId], []])
    await report(rescanned)
  }
  // A failed count takes its turn too, so the channel counted longest ago comes first
  const recount = await next()
  assert.deepEqual([recount.videoIds, recount.channelIds], [[], ['UCtracked']])
  await report(recount, { UCtracked: 990_000 })
  // The videos it queues start after the channel check like any other check
  const queued = await claim()
  assert.deepEqual([queued.videoIds, queued.channelIds], [[], []])
  // The drop checks the channel's known videos again, even the one just found available.
  // Checks that are overdue together still come one at a time.
  const dropped = await next()
  assert.deepEqual([dropped.videoIds, dropped.channelIds], [['p'.repeat(11)], []])
  await report(dropped)
  const early = await claim()
  assert.deepEqual([early.videoIds, early.channelIds], [[], []])

  // Turning tracking off for a channel drops its checks
  const { subscriptions } = await profiles.findOneAsync({ _id: 'allChannels' })
  subscriptions[0].trackRemovedVideos = false
  await profiles.updateAsync({ _id: 'allChannels' }, { $set: { subscriptions } })
  t.mock.timers.tick(30_000)
  const untracked = await claim()
  assert.deepEqual([untracked.videoIds, untracked.channelIds], [[], []])
  // The other channel's check still comes due
  const broadcasts = globalThis.__removedVideoBroadcasts
  broadcasts.length = 0
  t.mock.timers.tick(30_000)
  await settle(() => broadcasts.length > 0)
  assert.ok(broadcasts.includes(IpcChannels.REMOVED_VIDEOS_PENDING))
  const off = await claim()
  assert.deepEqual([off.videoIds, off.channelIds], [[], ['UCown']])
  assert.equal(await videoMetadataCache.countAsync({ channelId: 'UCtracked', type: { $in: ['removed-video', 'removed-video-channel'] }, status: { $ne: 'unverified' } }), 0)
})
