import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createEmptySyncDocument,
  decryptLegacySyncDocument,
  decryptSyncDocument,
  EncryptedSyncAdapter,
  encryptSyncChange,
  encryptSyncDocument,
  encryptSyncEvent,
  migrateLegacyPlaybackSpeedsToSettings,
  preparePrivacyKey,
  readSyncCollection,
  SYNC_EVENT_CONTEXT,
  SYNC_LEGACY_DOCUMENT_CONTEXT,
  syncCollectionContext,
} from '../../src/renderer/helpers/sync-server-privacy.js'
import { applyRemoteHistoryChanges } from '../../src/renderer/helpers/sync-history-merge.js'
import { encryptSyncDocument as encryptSyncDocumentInline } from '../../src/renderer/helpers/sync-server-privacy-crypto.js'
import {
  generateRecoveryPhrase,
  preparePrivacyKeyFromPassphrase,
} from '../../src/renderer/helpers/sync-server-recovery-phrase.js'
import { SYNC_RECOVERY_PHRASE_TYPO_MESSAGE } from '../../src/renderer/helpers/sync-server-errors.js'

import { encryptLegacyDocument } from '../helpers/encrypt-legacy-sync-document.mjs'
import * as released from '../helpers/released-sync-privacy-crypto.mjs'

test('decrypts the original single-document encrypted sync format', async () => {
  const passphrase = 'legacy-privacy-passphrase'
  const privacy = await preparePrivacyKey(null, passphrase)
  const document = {
    version: 1,
    subscriptions: [{ id: 'UC-test' }],
    playlists: [],
    history: [],
    playbackSpeeds: [],
    subscriptionGroups: [],
    playlistBookmarks: [],
  }
  const payload = await encryptLegacyDocument(document, privacy)

  assert.deepEqual(
    await decryptLegacySyncDocument(payload, privacy.key),
    document
  )
  await assert.doesNotReject(() => preparePrivacyKey(payload, passphrase, SYNC_LEGACY_DOCUMENT_CONTEXT))
  await assert.rejects(
    () => decryptSyncDocument(payload, privacy.key, syncCollectionContext('subscriptions')),
    /corrupted sync data/
  )
})

const SUBSCRIPTIONS = syncCollectionContext('subscriptions')

async function encryptedPayload(passphrase) {
  const privacy = await preparePrivacyKeyFromPassphrase(null, passphrase)
  return {
    privacy,
    payload: await encryptSyncDocumentInline([], privacy.key, privacy.salt, SUBSCRIPTIONS),
  }
}

test('a recovery phrase unlocks its data with the case and spacing keyboards add', async () => {
  const phrase = generateRecoveryPhrase()
  assert.equal(phrase.split(' ').length, 12)
  const { privacy, payload } = await encryptedPayload(phrase)

  const typed = `  ${phrase[0].toUpperCase()}${phrase.slice(1).replaceAll(' ', '   ')}\n`
  assert.equal((await preparePrivacyKeyFromPassphrase(payload, typed, SUBSCRIPTIONS)).key, privacy.key)
})

test('a custom passphrase of word-list words still unlocks data saved with it as typed', async () => {
  const passphrase = 'Abandon Ability Able About Above Absent Absorb Abstract Absurd Abuse Access Accident'
  // An earlier version derived the key from the passphrase as typed.
  const privacy = await preparePrivacyKey(null, passphrase)
  const payload = await encryptSyncDocumentInline([], privacy.key, privacy.salt, SUBSCRIPTIONS)

  assert.equal((await preparePrivacyKeyFromPassphrase(payload, passphrase, SUBSCRIPTIONS)).key, privacy.key)
})

test('a custom passphrase unlocks its data whether its accents are typed composed or decomposed', async () => {
  const composed = 'M\u00e4rchen \u00fcber Stra\u00dfen'
  const decomposed = composed.normalize('NFD')
  for (const [created, typed] of [[decomposed, composed], [composed, decomposed]]) {
    const { privacy, payload } = await encryptedPayload(created)
    assert.equal((await preparePrivacyKeyFromPassphrase(payload, typed, SUBSCRIPTIONS)).key, privacy.key)
    // Older versions derive keys from the passphrase as typed, so new data must use that form too.
    assert.equal((await preparePrivacyKey(payload, created, SUBSCRIPTIONS)).key, privacy.key)
  }
})

test('names a typo in a recovery phrase that fails to unlock data, but accepts it for new data', async () => {
  const words = generateRecoveryPhrase().split(' ')
  const { payload } = await encryptedPayload(words.join(' '))
  const mistyped = words.with(3, `${words[3]}x`).join(' ')

  await assert.rejects(() => preparePrivacyKeyFromPassphrase(payload, mistyped, SUBSCRIPTIONS), {
    message: SYNC_RECOVERY_PHRASE_TYPO_MESSAGE,
  })
  // Without data it may be a custom passphrase that only resembles a phrase.
  assert.ok((await preparePrivacyKeyFromPassphrase(null, mistyped)).key)
})

test('moves legacy playback speeds into settings while preserving local values', () => {
  const document = {
    settings: [],
    playbackSpeeds: [
      { channel_id: 'remote', playback_speed: 1.25 },
      { channel_id: 'shared', playback_speed: 1.5 },
    ],
  }

  assert.equal(migrateLegacyPlaybackSpeedsToSettings(
    document,
    JSON.stringify({ local: 0.75, shared: 2 }),
    123
  ), true)
  assert.deepEqual(document.settings, [{
    key: 'channelPlaybackSpeeds',
    value: JSON.stringify({ remote: 1.25, shared: 2, local: 0.75 }),
    updatedAt: 123,
  }])
})

test('keeps the current settings collection instead of legacy playback speeds', () => {
  const current = {
    key: 'channelPlaybackSpeeds',
    value: JSON.stringify({ current: 1.75 }),
    updatedAt: 456,
  }
  const document = {
    settings: [current],
    playbackSpeeds: [{ channel_id: 'legacy', playback_speed: 1.25 }],
  }

  assert.equal(migrateLegacyPlaybackSpeedsToSettings(document, '{}', 789), false)
  assert.deepEqual(document.settings, [current])
})

test('stores playlist bookmarks in the encrypted sync document', async () => {
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  const bookmark = {
    playlist: { id: 'saved-playlist', title: 'Saved playlist' },
    uploader: { id: 'saved-channel', name: 'Saved channel' },
  }

  await adapter.createPlaylistBookmark(bookmark)
  assert.deepEqual(await adapter.getPlaylistBookmarks(), [bookmark])

  await adapter.deletePlaylistBookmark('saved-playlist')
  assert.deepEqual(await adapter.getPlaylistBookmarks(), [])
})

test('keeps versioned sessions isolated from older clients', async () => {
  const legacySessions = [{ sessionId: 'legacy-desktop', tabs: [] }]
  const versionedSessions = {
    version: 1,
    mode: 'separate',
    devices: {},
    shared: [],
  }
  const document = createEmptySyncDocument()
  document.sessions = legacySessions
  const adapter = new EncryptedSyncAdapter(document)

  assert.deepEqual(await adapter.getSessions(), legacySessions)
  await adapter.putSessions(versionedSessions)
  assert.deepEqual(document.sessions, legacySessions)
  assert.deepEqual(await adapter.getSessions(), versionedSessions)

  document.sessions = [{ sessionId: 'changed-by-older-client', tabs: [] }]
  assert.deepEqual(await adapter.getSessions(), versionedSessions)
})

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

test('sync adapter edits replace shared collections and record what they touched', async () => {
  const video = { id: 'video', title: 'Video', uploader: { id: 'UC-channel', name: 'Channel' } }
  const shared = deepFreeze({
    subscriptions: [{ id: 'UC-channel', name: 'Channel' }],
    playlists: [{ playlist: { id: 'playlist', title: 'Playlist' }, videos: [video] }],
    playlistBookmarks: [{ playlist: { id: 'bookmark', title: 'Bookmark' } }],
    history: [{ video, metadata: { added_date: 1, watched_state: 'watching', position_millis: 1 } }],
    profiles: [{ group: { id: 'profile', title: 'Profile' }, channels: [] }],
    settings: [{ key: 'baseTheme', value: 'dark' }],
  })
  const calls = {
    subscribe: ['subscriptions', { id: 'UC-other' }],
    subscribeBulk: ['subscriptions', [{ id: 'UC-other' }]],
    unsubscribe: ['subscriptions', 'UC-channel'],
    createPlaylistBookmark: ['playlistBookmarks', { playlist: { id: 'other' } }],
    deletePlaylistBookmark: ['playlistBookmarks', 'bookmark'],
    createPlaylist: ['playlists', { id: 'other', title: 'Other' }],
    updatePlaylist: ['playlists', 'playlist', { title: 'Renamed' }],
    deletePlaylist: ['playlists', 'playlist'],
    addPlaylistVideos: ['playlists', 'playlist', [{ ...video, title: 'Renamed' }, { ...video, id: 'other' }]],
    removePlaylistVideo: ['playlists', 'playlist', 'video'],
    removePlaylistVideos: ['playlists', 'playlist', ['video']],
    reorderPlaylistVideos: ['playlists', 'playlist', ['video']],
    putWatchStats: ['watchStats', []],
    putLiveReminders: ['liveReminders', []],
    putNotificationDismissals: ['notificationDismissals', { readThrough: 0, clearedThrough: 1, dismissals: [] }],
    putSearchHistory: ['searchHistory', { entries: [], removals: [], clearedAt: 1 }],
    putCommentPins: ['commentPins', { 'main:video:video-a': { commentIds: [], commentSnapshots: [], updatedAt: 1 } }],
    putSeenVideos: ['seenVideos', []],
    putSeenPosts: ['seenPosts', []],
    putSeenRssItems: ['seenRssItems', []],
    putSessions: ['sessionsV2', { version: 2 }],
    putWatchHistory: ['history', { ...shared.history[0], metadata: { ...shared.history[0].metadata, added_date: 2 } }],
    putWatchHistoryBulk: ['history', [{ video: { ...video, id: 'other' }, metadata: shared.history[0].metadata }]],
    applyWatchHistoryChanges: ['history', [], ['video']],
    deleteWatchHistory: ['history', 'video'],
    createSubscriptionGroup: ['profiles', { id: 'other', title: 'Other' }],
    updateSubscriptionGroup: ['profiles', 'profile', { title: 'Renamed' }],
    deleteSubscriptionGroup: ['profiles', 'profile'],
    addSubscriptionGroupChannel: ['profiles', 'profile', 'UC-channel'],
    removeSubscriptionGroupChannel: ['profiles', 'profile', 'UC-channel'],
    putSettings: ['settings', [{ key: 'baseTheme', value: 'light' }]],
    putSeparateProfiles: ['separateProfiles', [{ id: 'separate', name: 'Separate', bgColor: '#000000', textColor: '#FFFFFF' }]],
  }
  const editors = Object.getOwnPropertyNames(EncryptedSyncAdapter.prototype)
    .filter(name => name !== 'constructor' && !/^(get|supports)/.test(name))
  // A new editor must be listed so this test checks that it copies on write.
  assert.deepEqual(editors.sort(), Object.keys(calls).sort())

  for (const [method, [collection, ...args]] of Object.entries(calls)) {
    const adapter = new EncryptedSyncAdapter({ ...shared })
    // Frozen values reject in-place edits, which would also change the cache.
    await adapter[method](...args)
    assert.deepEqual([...adapter.touched], [collection], method)
    assert.notEqual(adapter.document[collection], shared[collection], method)
    for (const other of Object.keys(shared).filter(key => key !== collection)) {
      assert.equal(adapter.document[other], shared[other], `${method} left ${other} alone`)
    }
  }
})

const historyEntry = (id, addedDate = 1) => ({
  video: { id, title: id, uploader: { id: 'UC-channel', name: 'Channel' } },
  metadata: { added_date: addedDate, watched_state: 'watching', position_millis: 1 },
})

test('a combined history change turns the loaded collection into the edited one', async () => {
  const loaded = deepFreeze(['a', 'b', 'c', 'd'].map(id => historyEntry(id)))
  const adapter = new EncryptedSyncAdapter({ history: loaded })
  assert.equal(adapter.getChange('history'), null)
  await adapter.applyWatchHistoryChanges([historyEntry('a', 2), historyEntry('e')], ['b'])
  await adapter.putWatchHistory(historyEntry('b', 3))
  await adapter.deleteWatchHistory('e')
  await adapter.putWatchHistoryBulk([historyEntry('a', 4), historyEntry('f')])
  const change = adapter.getChange('history')
  assert.deepEqual(applyRemoteHistoryChanges({ history: loaded, ...change }), adapter.document.history)
  assert.deepEqual(adapter.document.history.map(entry => entry.video.id), ['c', 'd', 'b', 'a', 'f'])
  assert.equal(adapter.getChange('settings'), null)
})

test('replays many history changes with one pass over the history, keeping the last change of each entry', async () => {
  const privacy = await preparePrivacyKey(null, 'change-log-passphrase')
  const changeList = [
    { upserts: [historyEntry('new'), historyEntry('a', 2)], deletions: ['b'] },
    { upserts: [historyEntry('b', 3)], deletions: ['new'] },
    { upserts: [historyEntry('c', 4)], deletions: [] },
    { upserts: [historyEntry('a', 5)], deletions: ['d'] },
    { upserts: [historyEntry('d', 6)], deletions: ['c'] },
  ]
  const changes = await Promise.all(changeList.map(async (change, index) => ({
    revision: index + 2, payload: await encryptSyncChange(change, privacy.key, privacy.salt, 'history'),
  })))
  // Arrays derived from it count each pass over the history too.
  let passes = 0
  class CountedHistory extends Array {
    filter(...args) { passes++; return super.filter(...args) }
  }
  const history = CountedHistory.from(['a', 'b', 'c', 'd', 'e'].map(id => historyEntry(id)))
  const base = deepFreeze({ revision: 1, data: history })

  const result = await readSyncCollection('history', { revision: 6, payload: null, base_revision: 1, changes }, base, privacy.key)

  const expected = changeList.reduce((data, change) => applyRemoteHistoryChanges({ history: data, ...change }), [...history])
  assert.deepEqual({ ...result, data: [...result.data] }, { revision: 6, data: expected })
  assert.equal(passes, 1)
  assert.equal(base.data, history, 'leaves the cached collection unchanged')
  assert.equal(history.length, 5)
})

test('reads full and incremental collection responses with their changes', async () => {
  const privacy = await preparePrivacyKey(null, 'change-log-passphrase')
  const base = [historyEntry('a'), historyEntry('b')]
  const payload = await encryptSyncDocument(base, privacy.key, privacy.salt, syncCollectionContext('history'))
  const changes = [
    { revision: 3, payload: await encryptSyncChange({ upserts: [historyEntry('a', 2)], deletions: [] }, privacy.key, privacy.salt, 'history') },
    { revision: 4, payload: await encryptSyncChange({ upserts: [], deletions: ['b'] }, privacy.key, privacy.salt, 'history') },
  ]
  // Small changes are not padded to the size of a collection.
  assert.ok(changes[0].payload.length < payload.length / 4)

  // Servers without change logs return only the payload.
  assert.deepEqual(await readSyncCollection('history', { revision: 2, payload }, null, privacy.key), { revision: 2, data: base })
  assert.deepEqual(await readSyncCollection('history', { revision: 0, payload: null }, null, privacy.key), { revision: 0, data: undefined })

  const full = await readSyncCollection('history', { revision: 4, payload, base_revision: 2, changes }, null, privacy.key)
  assert.deepEqual(full, { revision: 4, data: [historyEntry('a', 2)] })
  const incremental = await readSyncCollection(
    'history', { revision: 4, payload: null, base_revision: 2, changes: changes.slice(1) },
    { revision: 3, data: [historyEntry('b'), historyEntry('a', 2)] }, privacy.key
  )
  assert.deepEqual(incremental, full)
  const unchanged = { revision: 4, data: full.data }
  assert.equal((await readSyncCollection('history', { revision: 4, payload: null, base_revision: 2, changes: [] }, unchanged, privacy.key)).data, full.data)

  for (const response of [
    { revision: 4, payload, base_revision: 2, changes: changes.slice(1) },
    { revision: 5, payload, base_revision: 2, changes },
    { revision: 4, payload: null, base_revision: 2, changes: changes.slice(1) },
  ]) {
    await assert.rejects(readSyncCollection('history', response, null, privacy.key), /Invalid encrypted sync response/)
  }
  // A collection whose change format this version does not know cannot be applied.
  const settingsChange = { revision: 3, payload: await encryptSyncChange({ key: 'value' }, privacy.key, privacy.salt, 'settings') }
  await assert.rejects(
    readSyncCollection('settings', {
      revision: 3,
      payload: await encryptSyncDocument([], privacy.key, privacy.salt, syncCollectionContext('settings')),
      base_revision: 2,
      changes: [settingsChange],
    }, null, privacy.key),
    /newer OpenTubeX version/
  )
})

test('reads collections and passphrase checks that released versions encrypted without a collection', async () => {
  const passphrase = 'released-privacy-passphrase'
  const privacy = await released.preparePrivacyKey(null, passphrase)
  const subscriptions = [{ id: 'UC-released', name: 'Released' }]
  const payload = await released.encryptSyncDocument(subscriptions, privacy.key, privacy.salt)

  assert.deepEqual(
    await readSyncCollection('subscriptions', { revision: 1, payload }, null, privacy.key),
    { revision: 1, data: subscriptions }
  )
  assert.equal((await preparePrivacyKey(payload, passphrase, SUBSCRIPTIONS)).key, privacy.key)
  // Their history changes too.
  const change = await released.encryptSyncDocument({ upserts: [historyEntry('a')], deletions: [] }, privacy.key, privacy.salt)
  assert.deepEqual(
    (await readSyncCollection('history', { revision: 2, payload: null, base_revision: 1, changes: [{ revision: 2, payload: change }] },
      { revision: 1, data: [] }, privacy.key)).data,
    [historyEntry('a')]
  )
})

test('binds each payload to its collection, which released versions refuse instead of misreading', async () => {
  const privacy = await preparePrivacyKey(null, 'bound-privacy-passphrase')
  const subscriptions = [{ id: 'UC-bound', name: 'Bound' }]
  const payload = await encryptSyncDocument(subscriptions, privacy.key, privacy.salt, SUBSCRIPTIONS)
  assert.equal(JSON.parse(payload).version, 2)
  assert.deepEqual(await readSyncCollection('subscriptions', { revision: 1, payload }, null, privacy.key), { revision: 1, data: subscriptions })
  // A separate profile's collection is a different one.
  assert.deepEqual(
    await readSyncCollection('subscriptions', {
      revision: 1, payload: await encryptSyncDocument(subscriptions, privacy.key, privacy.salt, syncCollectionContext('subscriptions.profile')),
    }, null, privacy.key, 'subscriptions.profile'),
    { revision: 1, data: subscriptions }
  )

  // A server serves another collection's payload, a separate profile's, a change, or an event in its place.
  const history = { upserts: [historyEntry('a')], deletions: [] }
  for (const swapped of [
    await encryptSyncDocument([], privacy.key, privacy.salt, syncCollectionContext('seenPosts')),
    await encryptSyncDocument([], privacy.key, privacy.salt, syncCollectionContext('subscriptions.profile')),
    await encryptSyncChange(history, privacy.key, privacy.salt, 'subscriptions'),
    await encryptSyncEvent([], privacy.key, privacy.salt),
  ]) {
    await assert.rejects(readSyncCollection('subscriptions', { revision: 2, payload: swapped }, null, privacy.key), /corrupted sync data/)
  }
  const activity = { version: 1, type: 'activity', deviceId: 'device', deviceName: 'Device', changes: [{ key: 'theme' }] }
  assert.deepEqual(
    await decryptSyncDocument(await encryptSyncEvent(activity, privacy.key, privacy.salt), privacy.key, SYNC_EVENT_CONTEXT),
    activity
  )
  const fullHistory = await encryptSyncDocument(history, privacy.key, privacy.salt, syncCollectionContext('history'))
  await assert.rejects(
    readSyncCollection('history', { revision: 2, payload: null, base_revision: 1, changes: [{ revision: 2, payload: fullHistory }] },
      { revision: 1, data: [] }, privacy.key),
    /corrupted sync data/
  )

  // A released version stops the sync before it merges or uploads anything.
  await assert.rejects(released.decryptSyncDocument(payload, privacy.key), /Unsupported or invalid encrypted sync data/)
  await assert.rejects(released.preparePrivacyKey(payload, 'bound-privacy-passphrase'), /Unsupported or invalid encrypted sync data/)
  // This version tells the user to update when a later one changes the format again.
  await assert.rejects(
    readSyncCollection('subscriptions', { revision: 2, payload: JSON.stringify({ ...JSON.parse(payload), version: 3 }) }, null, privacy.key),
    /newer OpenTubeX version/
  )
})

test('refuses a decrypted collection of the wrong form', async () => {
  const privacy = await released.preparePrivacyKey(null, 'shape-privacy-passphrase')
  // Released versions encrypted every collection alike, so only the form tells them apart.
  for (const [collection, data] of [
    ['subscriptions', { upserts: [], deletions: [] }],
    ['history', { version: 1, type: 'activity', changes: [] }],
    ['notificationDismissals', []],
    ['settings', null],
    ['separateProfiles', 'profiles'],
  ]) {
    const payload = await released.encryptSyncDocument(data, privacy.key, privacy.salt)
    await assert.rejects(readSyncCollection(collection, { revision: 1, payload }, null, privacy.key), /Invalid encrypted sync data/, collection)
  }
  const dismissals = { readThrough: 0, clearedThrough: 0, dismissals: [] }
  assert.deepEqual((await readSyncCollection('notificationDismissals', {
    revision: 1, payload: await released.encryptSyncDocument(dismissals, privacy.key, privacy.salt),
  }, null, privacy.key)).data, dismissals)
  // A sync uploads empty tab sets as null.
  assert.equal((await readSyncCollection('sessionsV2', {
    revision: 1, payload: await released.encryptSyncDocument(null, privacy.key, privacy.salt),
  }, null, privacy.key)).data, null)
})
