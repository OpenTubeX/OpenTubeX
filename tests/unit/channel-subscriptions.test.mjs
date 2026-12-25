import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../../src/renderer/helpers/channel-subscriptions.js', import.meta.url), 'utf8')
  .replace(/^import[\s\S]*?from '[^']+'\n/gm, '')
  .replaceAll('export ', '')

test('a separate profile subscribes and unsubscribes only itself, without the YouTube account', async () => {
  const channel = 'UCaaaaaaaaaaaaaaaaaaaaaa'
  const profiles = [
    { _id: 'allChannels', subscriptions: [] },
    { _id: 'shared', subscriptions: [{ id: channel }] },
    { _id: 'separate', separate: true, subscriptions: [] },
  ]
  const dispatched = []
  const mirrored = []
  const helpers = vm.runInNewContext(`${source}\n({ subscribeToChannel, unsubscribeFromChannel })`, {
    MAIN_PROFILE_ID: 'allChannels',
    getCurrentYouTubeAccount: () => null,
    store: {
      getters: { getProfileList: profiles, getSubscribedChannelsById: new Map() },
      dispatch: async (type, payload) => { dispatched.push([type, [...payload.profileIds]]); return true },
    },
    normalizeChannelHandle: () => null,
    normalizeSubscriptionChannelSettings: () => ({ feedTypes: [], notificationFeedTypes: [], showMembersOnly: false }),
    showToast: () => {},
    mirrorYouTubeSubscription: (...args) => mirrored.push(args),
  })
  const t = key => key

  assert.equal(await helpers.subscribeToChannel(profiles[2], { id: channel, name: 'Channel' }, t), true)
  profiles[2].subscriptions.push({ id: channel })
  assert.equal(await helpers.unsubscribeFromChannel(profiles[2], channel, t), true)
  assert.deepEqual(dispatched, [['addChannelToProfiles', ['separate']], ['removeChannelFromProfiles', ['separate']]])
  assert.deepEqual(mirrored, [])

  // Unsubscribing All Channels still unsubscribes the shared profiles and the account.
  dispatched.length = 0
  await helpers.unsubscribeFromChannel(profiles[0], channel, t)
  assert.deepEqual(dispatched, [['removeChannelFromProfiles', ['allChannels', 'shared']]])
  assert.deepEqual(structuredClone(mirrored), [[[channel], false, null]])
})

test('a queued subscription is dropped when its profile is replaced by one that shares subscriptions', async () => {
  const profiles = [
    { _id: 'allChannels', subscriptions: [] },
    { _id: 'separate', separate: true, subscriptions: [] },
  ]
  const dispatched = []
  const toasts = []
  let releaseFirst, firstStarted
  const firstSaved = new Promise(resolve => { releaseFirst = resolve })
  const firstSaving = new Promise(resolve => { firstStarted = resolve })
  const helpers = vm.runInNewContext(`${source}\n({ subscribeToChannel })`, {
    MAIN_PROFILE_ID: 'allChannels',
    getCurrentYouTubeAccount: () => null,
    store: {
      getters: { getProfileList: profiles, getSubscribedChannelsById: new Map(), getSubscriptionGroupList: [] },
      dispatch: async (type, payload) => {
        dispatched.push([type, [...payload.profileIds], payload.channel.id])
        if (dispatched.length === 1) {
          firstStarted()
          await firstSaved
        }
        return true
      },
    },
    normalizeChannelHandle: () => null,
    normalizeSubscriptionChannelSettings: () => ({ feedTypes: [], notificationFeedTypes: [], showMembersOnly: false }),
    showToast: toast => toasts.push(toast.message),
    mirrorYouTubeSubscription: () => {},
  })
  const t = key => key

  const first = helpers.subscribeToChannel(profiles[1], { id: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'First' }, t)
  const queued = helpers.subscribeToChannel(profiles[1], { id: 'UCbbbbbbbbbbbbbbbbbbbbbb', name: 'Queued' }, t)
  // An import recreates the deleted profile's ID as a shared profile while the second waits.
  await firstSaving
  profiles[1] = { _id: 'separate', subscriptions: [] }
  releaseFirst()
  assert.equal(await first, true)
  assert.equal(await queued, false)
  assert.deepEqual(dispatched, [['addChannelToProfiles', ['separate'], 'UCaaaaaaaaaaaaaaaaaaaaaa']])
  assert.deepEqual(toasts, ['Channel.Added channel to your subscriptions', 'Channel.Failed to save subscription settings'])
})
