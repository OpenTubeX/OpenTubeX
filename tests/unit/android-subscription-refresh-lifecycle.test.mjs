import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'

import { loadModule } from '../helpers/load-module.mjs'

const loadHelpers = (native, console = globalThis.console, LocalNotifications = { checkPermissions: async () => ({ display: 'granted' }) }) => (
  loadModule('src/renderer/helpers/androidSubscriptionRefresh.js', {
    process: { env: { IS_CAPACITOR: true, IS_ANDROID: true } },
    registerPluginOnce: () => native,
    LocalNotifications,
    console,
  })
)

const loadFeedRefresh = stand => loadModule('src/renderer/helpers/subscriptionFeedRefresh.js', {
  withSharedChannelRequests: refresh => refresh(),
  getSubscriptionRefreshCancelCount: () => 0,
  ...stand,
}, { shallow: true })

test('Refresh All holds its native batch until every feed and its native finish settle', async () => {
  const firstFinish = Promise.withResolvers()
  const finishing = Promise.withResolvers()
  const ended = Promise.withResolvers()
  const events = []
  let starts = 0
  const helpers = await loadHelpers({
    async beginBatch() { events.push('begin'); return { acquired: true } },
    async start() { events.push(`start${++starts}`); return { acquired: true, token: `token${starts}` } },
    async finish({ token }) {
      events.push(`finish:${token}`)
      if (token === 'token1') {
        finishing.resolve()
        await firstFinish.promise
      }
    },
    async endBatch() { events.push('end'); ended.resolve() },
  })
  const refreshFeed = id => async () => {
    await helpers.startAndroidSubscriptionRefresh(id, 'Refresh', 'Cancel')
    await helpers.finishAndroidSubscriptionRefresh(id)
  }
  const { useRefreshAllSubscriptionFeeds } = await loadModule('src/renderer/composables/useRefreshAllSubscriptionFeeds.js', {
    store: { getters: { getActiveProfile: { subscriptions: [{ id: 'UC1' }] }, getUseRssFeeds: true } },
    supportsYtDlp: false,
    getFollowedChannels: () => [],
    getEnabledSubscriptionFeedSources: () => [{ category: 'videos' }, { category: 'shorts' }],
    refreshSubscriptionFeeds: (await loadFeedRefresh({
      refreshSubscriptionVideosFromRemote: refreshFeed(1),
      refreshSubscriptionShortsFromRemote: refreshFeed(2),
      withAndroidSubscriptionRefreshBatch: helpers.withAndroidSubscriptionRefreshBatch,
    })).refreshSubscriptionFeeds,
  }, { shallow: true })
  const refresh = useRefreshAllSubscriptionFeeds()
  refresh.refresh()
  await finishing.promise
  assert.deepEqual(events, ['begin', 'start1', 'finish:token1'])
  assert.equal(refresh.isRefreshing.value, true)
  firstFinish.resolve()
  await ended.promise
  assert.deepEqual(events, ['begin', 'start1', 'finish:token1', 'start2', 'finish:token2', 'end'])
  await setImmediate()
  assert.equal(refresh.isRefreshing.value, false)
})

test('a feed refreshes the feeds chosen to refresh with it after itself, and only when started by the user', async () => {
  const liveRefresh = Promise.withResolvers()
  const calls = []
  let batch
  const { refreshSubscriptionFeed } = await loadFeedRefresh({
    store: { getters: { getSubscriptionFeedsRefreshedTogether: ['videos', 'live', 'posts'] } },
    // Posts are hidden, Shorts aren't chosen
    getEnabledSubscriptionFeedSources: () => [{ category: 'videos' }, { category: 'shorts' }, { category: 'live' }],
    withAndroidSubscriptionRefreshBatch: refresh => (batch = refresh()),
    async refreshSubscriptionVideosFromRemote({ automatic }) { calls.push(`videos:${automatic}`); return 'videos' },
    async refreshSubscriptionShortsFromRemote() { calls.push('shorts') },
    async refreshSubscriptionLiveFromRemote() { calls.push('live'); await liveRefresh.promise },
    async refreshSubscriptionPostsFromRemote() { calls.push('posts') },
  })
  // The feed shows its own results without waiting for the other feeds
  assert.equal(await refreshSubscriptionFeed('videos', { t: value => value }), 'videos')
  assert.deepEqual(calls, ['videos:undefined', 'live'])
  liveRefresh.resolve()
  await batch
  // Hidden Posts and unchosen Shorts don't follow
  assert.deepEqual(calls, ['videos:undefined', 'live'])

  calls.length = 0
  assert.equal(await refreshSubscriptionFeed('videos', { t: value => value, automatic: true }), 'videos')
  await setImmediate()
  assert.deepEqual(calls, ['videos:true'])
})

test('failed batch acquisition does not run or release another refresh', async () => {
  const { withAndroidSubscriptionRefreshBatch } = await loadHelpers({
    async beginBatch() { return { acquired: false } },
    endBatch() { assert.fail('must not release another batch') },
  })
  await withAndroidSubscriptionRefreshBatch(() => assert.fail('must not start overlapping work'))
})

test('empty and failed queues release their acquired batch', async () => {
  let ended = 0
  const { withAndroidSubscriptionRefreshBatch } = await loadHelpers({
    async beginBatch() { return { acquired: true } },
    async endBatch() { ended++ },
  })
  await withAndroidSubscriptionRefreshBatch(async () => {})
  await assert.rejects(withAndroidSubscriptionRefreshBatch(async () => { throw new Error('refresh failed') }), /refresh failed/)
  assert.equal(ended, 2)
})

test('a rejected native batch acquisition is handled without starting or releasing work', async () => {
  const errors = []
  const { withAndroidSubscriptionRefreshBatch } = await loadHelpers({
    async beginBatch() { throw new Error('renderer destroyed') },
    endBatch() { assert.fail('unacquired batch must not be released') },
  }, { error: (...args) => errors.push(args) })
  await withAndroidSubscriptionRefreshBatch(() => assert.fail('unacquired batch must not run'))
  assert.equal(errors.length, 1)
})

test('a batch reuses its permission result for every feed and clears it afterward', async () => {
  let requests = 0
  const helpers = await loadHelpers({
    async beginBatch() { return { acquired: true } },
    async start() { return { acquired: true, token: 'token' } },
    async finish() {},
    async endBatch() {},
  }, console, {
    async checkPermissions() { return { display: 'prompt-with-rationale' } },
    async requestPermissions() { requests++; return { display: 'denied' } },
  })
  await helpers.withAndroidSubscriptionRefreshBatch(async () => {
    for (const id of [1, 2]) {
      const result = await helpers.startAndroidSubscriptionRefresh(id, 'Refresh', 'Cancel')
      assert.equal(result.notificationsDenied, true)
      await helpers.finishAndroidSubscriptionRefresh(id)
    }
  })
  assert.equal(requests, 1)
  await helpers.startAndroidSubscriptionRefresh(3, 'Refresh', 'Cancel')
  await helpers.finishAndroidSubscriptionRefresh(3)
  assert.equal(requests, 2)
})

test('a failed native fingerprint reset reaches the cache clear that requested it', async () => {
  const requests = []
  const helpers = await loadHelpers({
    async forgetFingerprints(options) {
      requests.push(options)
      throw new Error('Unable to reset pending subscription refresh fingerprints')
    },
  })
  await assert.rejects(helpers.forgetAndroidSubscriptionRefreshFingerprints(['UCchannel']), /Unable to reset/)
  await assert.rejects(helpers.forgetAndroidSubscriptionRefreshFingerprints(), /Unable to reset/)
  assert.equal(JSON.stringify(requests), JSON.stringify([{ channelIds: ['UCchannel'] }, {}]))
})
