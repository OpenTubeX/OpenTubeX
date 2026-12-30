import assert from 'node:assert/strict'
import test from 'node:test'
import { connectNativeCore } from '../helpers/native-core.mjs'

// Only the full app follows channels of other platforms.
globalThis.Capacitor.PluginHeaders.push({ name: 'YtDlp', methods: [] })
const { default: store } = await import('../../src/renderer/store/index.js')
const { groupsApi } = await import('../../src/nativeCore/api/playlists.js')
const { libraryApi, librarySlices } = await import('../../src/nativeCore/api/library.js')
const { confirmUnsubscription } = await import('../../src/renderer/helpers/contextMenuPrompts.js')
const { feedsApi } = await import('../../src/nativeCore/api/feeds.js')
const { settingListSlices } = await import('../../src/nativeCore/api/settingsLists.js')
const { subscriptionApi, subscriptionSlices } = await import('../../src/nativeCore/actions/subscriptions.js')
const core = await connectNativeCore({ ...groupsApi, ...feedsApi, ...subscriptionApi })

test('saving what the editor of a group started with keeps its icon', async () => {
  await store.dispatch('grabAllProfiles', 'All Channels')
  for (const [kind, getter] of [['subscription', 'getSubscriptionGroupList'], ['playlist', 'getPlaylistGroupList']]) {
    for (const icon of ['bookmark', 'emoji:🎵']) {
      const id = await core.call('groups.save', { kind, name: 'Music', icon })
      const icons = () => store.getters[getter].find(group => group.id === id).icon
      const saved = structuredClone(icons())
      const editor = await core.call('groups.edit', { kind, id })
      await core.call('groups.save', { kind, id, name: 'Renamed', icon: editor.icon })
      assert.ok(saved)
      assert.deepEqual(icons(), saved, `${kind} ${icon}`)
    }
  }
})

test('an answer to a question that another one replaced does not answer the new one', async () => {
  await store.dispatch('updateUnsubscriptionPopupStatus', true)
  const current = librarySlices['prompt.current']
  const first = confirmUnsubscription('Unsubscribe from A?')
  const { id: firstId } = current()
  const second = confirmUnsubscription('Unsubscribe from B?')
  assert.equal(await first, false)
  libraryApi['prompt.answer']({ kind: 'confirm', id: firstId, confirmed: true })
  assert.equal(current()?.message, 'Unsubscribe from B?')
  libraryApi['prompt.answer']({ kind: 'confirm', id: current().id, confirmed: true })
  assert.equal(await second, true)
  assert.equal(current(), null)
})

test('a group keeps the channels of other platforms and the feeds in it, and opens in a tab that shows them', async () => {
  await store.dispatch('grabAllProfiles', 'All Channels')
  const channel = { platform: 'twitch', id: 'streamer', name: 'A streamer', url: 'https://www.twitch.tv/streamer' }
  const feed = { url: 'https://feeds.example/podcast', title: 'A podcast' }
  store.commit('setFollowedChannels', [channel])
  store.commit('setFollowedRssFeeds', [feed])
  store.commit('setEnableRssFeeds', true)
  const members = ['twitch:streamer', `rss:${feed.url}`]
  const id = await core.call('groups.save', { kind: 'subscription', name: 'Mixed', addedIds: members })
  const { items } = await core.call('groups.edit', { kind: 'subscription', id })
  assert.deepEqual(items.map(item => [item.id, item.included]), [[members[1], true], [members[0], true]])
  assert.deepEqual(await core.call('feeds.openGroup', { id, tab: 'videos', newFeedTab: 'videos' }), { tab: 'new', newFeedTab: 'platforms' })
  assert.deepEqual(await core.call('feeds.openGroup', { id, tab: 'feeds', newFeedTab: 'feeds' }), { tab: 'feeds', newFeedTab: 'feeds' })
})

test('the subscription settings also list followed channels of other sites, and change several together', async () => {
  await store.dispatch('grabAllProfiles', 'All Channels')
  await store.dispatch('updateFollowedChannels', [
    { platform: 'twitch', id: '1001', name: 'Streamer', url: 'https://www.twitch.tv/streamer', notifications: [] },
    { platform: 'kick', id: 'kicker', name: 'Kicker', url: 'https://kick.com/kicker' },
    { platform: 'odysee', id: '@other:1', name: 'Other', url: 'https://odysee.com/@other:1' },
  ])
  const states = () => settingListSlices['settings.subscriptionChannels']({}).channels
    .filter(({ platform }) => platform)
    .map(({ id, limit, notifications }) => [id, limit, ...notifications.map(({ id, state }) => `${id} ${state}`)])
  assert.deepEqual(states(), [
    ['kick:kicker', 'global', 'live on', 'videos off'],
    ['odysee:@other:1', 'global', 'videos off'],
    ['twitch:1001', 'global', 'live off', 'videos off', 'clips off'],
  ])

  const ids = ['twitch:1001', 'kick:kicker']
  const { preferences, follow } = subscriptionSlices['subscription.options']({ ids })
  assert.equal(preferences, null)
  assert.deepEqual(follow.platforms.map(({ name }) => name), ['Twitch', 'Kick'])
  assert.deepEqual(follow.notifications.map(({ id, state }) => `${id} ${state}`), ['live mixed', 'videos off', 'clips off'])
  await core.call('follow.toggleNotification', { ids, type: 'live' })
  await core.call('follow.toggleNotification', { ids, type: 'clips' })
  await core.call('follow.setDailyLimit', { ids: ['twitch:1001'], limit: 2 })
  assert.equal(subscriptionSlices['subscription.options']({ ids }).follow.dailyLimit.choice, 'mixed')
  await core.call('follow.setBell', { platform: 'odysee', id: '@other:1', enabled: true })
  assert.deepEqual(states(), [
    ['kick:kicker', 'global', 'live on', 'videos off'],
    ['odysee:@other:1', 'global', 'videos on'],
    ['twitch:1001', 2, 'live on', 'videos off', 'clips on'],
  ])
  assert.deepEqual(store.getters.getFollowedChannels.map(({ notifications, dailyVideoLimit }) => [notifications, dailyVideoLimit]), [[['live', 'clips'], 2], [undefined, undefined], [['videos'], undefined]])
  await core.call('follow.setDailyLimit', { ids: ['twitch:1001'], limit: 'unlimited' })
  assert.equal(store.getters.getFollowedChannels[0].dailyVideoLimit, null)
  await core.call('follow.setDailyLimit', { ids: ['twitch:1001'], limit: 'global' })
  assert.equal('dailyVideoLimit' in store.getters.getFollowedChannels[0], false)
  await store.dispatch('updateFollowedChannels', [])
})
