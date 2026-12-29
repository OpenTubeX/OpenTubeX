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
const core = await connectNativeCore({ ...groupsApi, ...feedsApi })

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
