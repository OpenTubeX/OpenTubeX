import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

const { getSyncableSettingKeys } = await loadModule('src/renderer/store/modules/settings.js')

const LIST_SETTINGS = ['followedRssFeeds', 'pinnedChannels', 'pinnedPlaylistIds', 'pinnedSubscriptionGroupIds', 'playlistGroups', 'subscribedChannelsCustomOrder', 'subscriptionGroups', 'userPlaylistsPinnedIds', 'userPlaylistsSortBy']
const syncedLists = settings => getSyncableSettingKeys(settings).filter(key => LIST_SETTINGS.includes(key)).sort()

test('channel pins sync independently while playlist pins and groups require playlist sync', () => {
  assert.deepEqual(syncedLists({ syncServerSyncSettings: true, syncServerSyncPlaylists: true }), ['pinnedChannels', 'pinnedPlaylistIds', 'playlistGroups', 'userPlaylistsPinnedIds', 'userPlaylistsSortBy'])
  assert.deepEqual(syncedLists({ syncServerSyncSettings: true, syncServerSyncPlaylists: false }), ['pinnedChannels', 'userPlaylistsSortBy'])
})

test('followed feeds sync with the subscriptions instead of the app settings', () => {
  assert.deepEqual(syncedLists({ syncServerSyncSettings: false, syncServerSyncSubscriptions: true, syncServerSyncPlaylists: true }), ['followedRssFeeds'])
  assert.deepEqual(syncedLists({ syncServerSyncSettings: true, syncServerSyncSubscriptions: false }), ['pinnedChannels', 'userPlaylistsSortBy'])
})

test('subscription groups and the channel order, which name followed channels and feeds, only sync while the subscriptions do', () => {
  assert.deepEqual(syncedLists({ syncServerSyncSettings: true, syncServerSyncSubscriptions: true }), ['followedRssFeeds', 'pinnedChannels', 'pinnedSubscriptionGroupIds', 'subscribedChannelsCustomOrder', 'subscriptionGroups', 'userPlaylistsSortBy'])
})
