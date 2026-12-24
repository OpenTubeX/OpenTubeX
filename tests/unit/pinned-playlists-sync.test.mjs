import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

import { NON_SYNCABLE_SETTINGS, settingTraits } from '../../src/settingTraits.js'

const source = await readFile(new URL('../../src/renderer/store/modules/settings.js', import.meta.url), 'utf8')
const start = source.indexOf('export function getSyncableSettingKeys(')
const itemsStart = source.indexOf('const ITEM_SETTINGS_SYNC_OPTIONS')
const syncabilityStart = source.indexOf('export function isSettingSyncable(')
const enabledStart = source.indexOf('export function isSettingSyncEnabled(')
const optionStart = source.indexOf('export function settingSyncOption(')
const getSyncableSettingKeys = vm.runInNewContext(
  `${source.slice(itemsStart, source.indexOf('\n])', itemsStart) + 3)}
${source.slice(syncabilityStart, source.indexOf('\n}\n', syncabilityStart) + 2).replace('export ', '')}
${source.slice(enabledStart, source.indexOf('\n}\n', enabledStart) + 2).replace('export ', '')}
${source.slice(optionStart, source.indexOf('\n}\n', optionStart) + 2).replace('export ', '')}
${source.slice(start, source.indexOf('\n}\n', start) + 2).replace('export ', '')}
getSyncableSettingKeys`,
  {
    state: { followedRssFeeds: [], pinnedChannelMetadata: {}, pinnedChannels: [], pinnedPlaylistIds: [], playlistGroups: [], userPlaylistsPinnedIds: [], userPlaylistsSortBy: 'custom' },
    NON_SYNCABLE_SETTINGS,
    settingTraits,
    SUBSCRIPTION_CHANNEL_SETTINGS_SYNC_KEY: 'subscriptionChannelSettings',
    PLAYLIST_PREFERENCES_SYNC_KEYS: ['playlistPreferences', 'playlistWatchedThresholds', 'playlistAudioOnly', 'playlistMusicMode'],
  }
)

test('channel pins sync independently while playlist pins and groups require playlist sync', () => {
  assert.deepEqual([...getSyncableSettingKeys({ syncServerSyncSettings: true, syncServerSyncPlaylists: true })], ['pinnedChannels', 'pinnedPlaylistIds', 'playlistGroups', 'userPlaylistsPinnedIds', 'userPlaylistsSortBy'])
  assert.deepEqual([...getSyncableSettingKeys({ syncServerSyncSettings: true, syncServerSyncPlaylists: false })], ['pinnedChannels', 'userPlaylistsSortBy'])
})

test('followed feeds sync with the subscriptions instead of the app settings', () => {
  assert.deepEqual([...getSyncableSettingKeys({ syncServerSyncSettings: false, syncServerSyncSubscriptions: true, syncServerSyncPlaylists: true })], ['followedRssFeeds'])
  assert.deepEqual([...getSyncableSettingKeys({ syncServerSyncSettings: true, syncServerSyncSubscriptions: false })], ['pinnedChannels', 'userPlaylistsSortBy'])
})
