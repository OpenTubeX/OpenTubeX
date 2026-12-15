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
const getSyncableSettingKeys = vm.runInNewContext(
  `${source.slice(itemsStart, source.indexOf('\n])', itemsStart) + 3)}
${source.slice(syncabilityStart, source.indexOf('\n}\n', syncabilityStart) + 2).replace('export ', '')}
${source.slice(enabledStart, source.indexOf('\n}\n', enabledStart) + 2).replace('export ', '')}
${source.slice(start, source.indexOf('\n}\n', start) + 2).replace('export ', '')}
getSyncableSettingKeys`,
  {
    state: { defaultProfile: 'main', pinnedChannelMetadata: {}, pinnedChannels: [], pinnedPlaylistIds: [], playlistGroups: [], userPlaylistsPinnedIds: [], userPlaylistsSortBy: 'custom' },
    NON_SYNCABLE_SETTINGS,
    settingTraits,
    SUBSCRIPTION_CHANNEL_SETTINGS_SYNC_KEY: 'subscriptionChannelSettings',
    PLAYLIST_PREFERENCES_SYNC_KEYS: ['playlistPreferences', 'playlistWatchedThresholds', 'playlistAudioOnly'],
  }
)

test('channel pins sync independently while playlist pins and groups require playlist sync', () => {
  assert.deepEqual([...getSyncableSettingKeys({ syncServerSyncPlaylists: true })], ['pinnedChannels', 'pinnedPlaylistIds', 'playlistGroups', 'userPlaylistsPinnedIds', 'userPlaylistsSortBy'])
  assert.deepEqual([...getSyncableSettingKeys({ syncServerSyncPlaylists: false })], ['pinnedChannels', 'userPlaylistsSortBy'])
})

test('the default profile syncs only with the profiles it names', () => {
  assert.equal(getSyncableSettingKeys({ syncServerSyncProfiles: true }).includes('defaultProfile'), true)
  assert.equal(getSyncableSettingKeys({ syncServerSyncProfiles: false }).includes('defaultProfile'), false)
})
