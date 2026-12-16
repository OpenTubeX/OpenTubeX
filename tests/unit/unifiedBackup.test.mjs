import assert from 'node:assert/strict'
import test from 'node:test'
import { strToU8, unzipSync, zipSync } from 'fflate'

import { MAIN_PROFILE_ID } from '../../src/constants.js'
import { BACKUP_SECTIONS, createUnifiedBackup, mergeBackupHistoryRecord, mergeBackupPlaylist, mergeBackupProfile, mergeBackupWatchStatsAdjustment, mergeBackupWatchStatsRecord, readUnifiedBackup, validateBackupWatchStats } from '../../src/renderer/helpers/unifiedBackup.js'

const data = {
  settings: { theme: 'dark' },
  profiles: [{ _id: 'main', name: 'Main', subscriptions: [] }],
  playlists: [{ _id: 'favorites', playlistName: 'Favorites', videos: [] }],
  // Saving progress can create a record without `timeWatched`.
  history: [{ videoId: 'abcdefghijk', timeWatched: 1 }, { videoId: 'lmnopqrstuv', watchProgress: 30 }],
  searchHistory: [{ _id: 'search', query: 'music' }],
  watchStats: {
    records: [{ date: '2026-09-26', seconds: 42, historyEstimateApplied: true }],
    adjustment: { defaultSpeed: 1.5 },
  },
  commentPins: [{ _id: 'main:video:abcdefghijk', commentIds: ['comment'], commentSnapshots: [], updatedAt: 1 }],
}
// The sections of backups made before manifests listed them, which had no comment pins
const { commentPins: _, ...dataBeforeManifestList } = data

test('round trips every backup section in a ZIP archive', async () => {
  const backup = createUnifiedBackup(data)
  const result = await readUnifiedBackup(backup)
  assert.equal(result.manifest.format, 'opentubex-backup')
  assert.equal(result.manifest.version, 1)
  assert.deepEqual(result.data, data)
  assert.deepEqual(Object.keys(result.data), BACKUP_SECTIONS)
})

test('partial backups contain and restore only the selected sections', async () => {
  for (const sections of BACKUP_SECTIONS.map(section => [section]).concat([['profiles', 'history']])) {
    const selected = Object.fromEntries(sections.map(section => [section, data[section]]))
    const backup = createUnifiedBackup(selected)
    assert.deepEqual(Object.keys(unzipSync(new Uint8Array(await backup.arrayBuffer()))), ['manifest.json', ...sections.map(section => `${section}.json`)])
    const restored = await readUnifiedBackup(backup)
    assert.deepEqual(restored.manifest.sections, sections)
    assert.deepEqual(restored.data, selected)
  }
  assert.throws(() => createUnifiedBackup({}), /No backup sections selected/)
})

test('complete backups without a sections manifest still restore all data', async () => {
  const files = Object.fromEntries(Object.entries(dataBeforeManifestList).map(([section, value]) => [`${section}.json`, strToU8(JSON.stringify(value))]))
  files['manifest.json'] = strToU8('{"format":"opentubex-backup","version":1}')
  assert.deepEqual((await readUnifiedBackup(new Blob([zipSync(files)]))).data, dataBeforeManifestList)
})

test('backups without comment pins leave their section out, so older versions still read them', async () => {
  const backup = await readUnifiedBackup(createUnifiedBackup({ ...data, commentPins: [] }))
  assert.deepEqual(backup.manifest.sections, Object.keys(dataBeforeManifestList))
  assert.deepEqual((await readUnifiedBackup(createUnifiedBackup({ commentPins: [] }))).data, { commentPins: [] })
})

test('rejects invalid section lists and missing, extra, or malformed selected data', async () => {
  for (const sections of [[], ['unknown'], ['settings', 'settings'], 'settings', [null]]) {
    const files = { 'manifest.json': strToU8(JSON.stringify({ format: 'opentubex-backup', version: 1, sections })) }
    await assert.rejects(readUnifiedBackup(new Blob([zipSync(files)])), /Invalid backup sections/)
  }
  const manifest = strToU8('{"format":"opentubex-backup","version":1,"sections":["settings"]}')
  for (const files of [{}, { 'settings.json': strToU8('{}'), 'history.json': strToU8('[]') }]) {
    await assert.rejects(readUnifiedBackup(new Blob([zipSync({ 'manifest.json': manifest, ...files })])), /missing or unexpected files/)
  }
  await assert.rejects(readUnifiedBackup(createUnifiedBackup({ history: [null] })), /Invalid backup history/)
})

test('rejects a backup entry whose data no longer matches its checksum', async () => {
  const archive = zipSync({
    'manifest.json': strToU8('{"format":"opentubex-backup","version":1,"sections":["history"]}'),
    'history.json': strToU8('[{"videoId":"abcdefghijk","timeWatched":1}]'),
  }, { level: 0 })
  // Altered stored data that still parses as valid history.
  const offset = Buffer.from(archive).indexOf('"timeWatched":1') + '"timeWatched":'.length
  archive[offset] = '9'.charCodeAt(0)
  await assert.rejects(readUnifiedBackup(new Blob([archive])), /Damaged ZIP entry: history\.json/)
})

test('rejects an incomplete archive before restoring data', async () => {
  const backup = new Blob([zipSync({ 'manifest.json': strToU8('{"format":"opentubex-backup","version":1}') })])
  await assert.rejects(readUnifiedBackup(backup), /missing or unexpected files/)
})

test('rejects malformed records before restoring data', async () => {
  const malformed = { ...data, playlists: [{ _id: 'broken', videos: [] }] }
  await assert.rejects(readUnifiedBackup(createUnifiedBackup(malformed)), /Invalid backup playlists/)
  await assert.rejects(readUnifiedBackup(createUnifiedBackup({
    ...data,
    profiles: [{ _id: 'broken', name: 'Broken', subscriptions: [null] }],
  })), /Invalid backup profiles/)
  // A separate profile whose ID can't name its datastores would share the others' data.
  await assert.rejects(readUnifiedBackup(createUnifiedBackup({
    ...data,
    profiles: [{ _id: 'é'.repeat(33), name: 'Separate', separate: true, subscriptions: [] }],
  })), /Invalid backup profiles/)
  // Only the main profile may lack a name; sorting reads every other name.
  await assert.rejects(readUnifiedBackup(createUnifiedBackup({
    ...data,
    profiles: [{ _id: 'unnamed', name: null, subscriptions: [] }],
  })), /Invalid backup profiles/)
  // The profile editor doesn't allow an empty name either.
  await assert.rejects(readUnifiedBackup(createUnifiedBackup({
    ...data,
    profiles: [{ _id: 'empty', name: '', subscriptions: [] }],
  })), /Invalid backup profiles/)
  await readUnifiedBackup(createUnifiedBackup({
    ...data,
    profiles: [{ _id: MAIN_PROFILE_ID, name: null, subscriptions: [] }],
  }))
  await assert.rejects(readUnifiedBackup(createUnifiedBackup({
    ...data,
    playlists: [{ _id: 'broken', playlistName: 'Broken', videos: [null] }],
  })), /Invalid backup playlists/)
})

test('rejects non-finite history timestamps and progress', async () => {
  const files = Object.fromEntries(Object.entries(dataBeforeManifestList).map(([section, value]) => [`${section}.json`, strToU8(JSON.stringify(value))]))
  files['manifest.json'] = strToU8('{"format":"opentubex-backup","version":1}')
  files['history.json'] = strToU8('[{"videoId":"abcdefghijk","timeWatched":1e400,"watchProgress":1e400}]')
  await assert.rejects(readUnifiedBackup(new Blob([zipSync(files)])), /Invalid backup history/)
})

test('rejects malformed watch statistics before a datastore write', () => {
  assert.throws(() => validateBackupWatchStats({ records: null, adjustment: null }), /Invalid backup watchStats/)
  assert.throws(() => validateBackupWatchStats({ records: [{ date: 'bad', seconds: 42 }], adjustment: null }), /Invalid backup watchStats/)
  assert.throws(() => validateBackupWatchStats({ records: [{ date: '2026-09-26', seconds: -1 }], adjustment: null }), /Invalid backup watchStats/)
  assert.throws(() => validateBackupWatchStats({ records: [], adjustment: [] }), /Invalid backup watchStats/)
  assert.doesNotThrow(() => validateBackupWatchStats(data.watchStats))
})

test('rejects backup versions the importer cannot read', async () => {
  const files = Object.fromEntries(BACKUP_SECTIONS.map(section => [`${section}.json`, strToU8(JSON.stringify(data[section]))]))
  files['manifest.json'] = strToU8('{"format":"opentubex-backup","version":3}')
  await assert.rejects(readUnifiedBackup(new Blob([zipSync(files)])), /Unsupported backup version/)
})

test('backups keep each separate profile’s data apart from the shared data', async () => {
  const profileData = {
    separate: { history: [{ videoId: 'zyxwvutsrqp', timeWatched: 2 }], searchHistory: [{ _id: 'other', query: 'news' }] },
  }
  const result = await readUnifiedBackup(createUnifiedBackup({ ...data, profileData }))
  // Older versions refuse these archives instead of restoring part of them.
  assert.equal(result.manifest.version, 2)
  assert.deepEqual(result.data, { ...data, profileData })

  // Only the selected sections of each profile go into the archive.
  const partial = await readUnifiedBackup(createUnifiedBackup({ history: data.history, profileData }))
  assert.deepEqual(partial.data, { history: data.history, profileData: { separate: { history: profileData.separate.history } } })

  // Older versions must not restore a separate profile as one that shares its data.
  const profiles = [...data.profiles, { _id: 'separate', name: 'Kids', separate: true, subscriptions: [] }]
  const profilesOnly = await readUnifiedBackup(createUnifiedBackup({ profiles }))
  assert.equal(profilesOnly.manifest.version, 2)
  assert.deepEqual(profilesOnly.data, { profiles })

  const files = unzipSync(new Uint8Array(await createUnifiedBackup({ ...data, profileData }).arrayBuffer()))
  files['profile-data/0/history.json'] = strToU8('[{"timeWatched":2}]')
  await assert.rejects(readUnifiedBackup(new Blob([zipSync(files)])), /Invalid backup history/)
  delete files['profile-data/0/history.json']
  await assert.rejects(readUnifiedBackup(new Blob([zipSync(files)])), /missing or unexpected files/)
})

test('merges subscriptions and playlist videos without dropping local entries', () => {
  const currentProfile = { _id: 'main', name: 'Local', subscriptions: [{ id: 'local' }] }
  const incomingProfile = { _id: 'main', name: 'Imported', subscriptions: [{ id: 'imported' }] }
  assert.deepEqual(mergeBackupProfile(currentProfile, incomingProfile).subscriptions.map(channel => channel.id), ['local', 'imported'])

  const currentPlaylist = { _id: 'favorites', playlistName: 'Local', videos: [{ videoId: 'local', timeAdded: 1 }] }
  const incomingPlaylist = { _id: 'favorites', playlistName: 'Imported', videos: [{ videoId: 'imported', timeAdded: 2 }] }
  const merged = mergeBackupPlaylist(currentPlaylist, incomingPlaylist)
  assert.deepEqual(merged.videos.map(video => video.videoId), ['local', 'imported'])
  assert.deepEqual(mergeBackupPlaylist(merged, incomingPlaylist).videos, merged.videos)

  const protectedLocal = { ...currentPlaylist, protected: true }
  const unprotectedImport = { ...incomingPlaylist, protected: false }
  assert.equal(mergeBackupPlaylist(protectedLocal, unprotectedImport).protected, true)
})

test('clears a conflicting adjustment when both sets contain watch-time estimates', () => {
  const estimated = [{ date: '2026-09-26', seconds: 42, historyEstimateApplied: true }]
  assert.equal(mergeBackupWatchStatsAdjustment(estimated, { defaultSpeed: 2 }, estimated, null), null)
  assert.deepEqual(mergeBackupWatchStatsAdjustment(estimated, { defaultSpeed: 2 }, estimated, { defaultSpeed: 2 }), { defaultSpeed: 2 })
  assert.deepEqual(mergeBackupWatchStatsAdjustment(estimated, { defaultSpeed: 2 }, [], null), { defaultSpeed: 2 })
})

test('older backups cannot reduce watch progress or daily watch time', () => {
  const currentHistory = { videoId: 'abcdefghijk', timeWatched: 20, watchProgress: 90, isWatched: true, title: 'Latest' }
  const olderHistory = { videoId: 'abcdefghijk', timeWatched: 10, watchProgress: 30, isWatched: false, title: 'Old' }
  assert.deepEqual(mergeBackupHistoryRecord(currentHistory, olderHistory), currentHistory)
  assert.deepEqual(mergeBackupHistoryRecord(olderHistory, currentHistory), currentHistory)

  // `updateWatchProgress` can save progress for a video before its history record exists
  const progressOnly = { videoId: 'abcdefghijk', watchProgress: 95 }
  assert.deepEqual(mergeBackupHistoryRecord(progressOnly, olderHistory), { ...olderHistory, watchProgress: 95 })

  const currentStats = { date: '2026-09-26', seconds: 90 }
  const olderStats = { date: '2026-09-26', seconds: 30 }
  assert.deepEqual(mergeBackupWatchStatsRecord(currentStats, olderStats), currentStats)
  assert.deepEqual(mergeBackupWatchStatsRecord(olderStats, currentStats), currentStats)
})

test('merges playlist videos like comparing each with every saved one', () => {
  // The previous quadratic merge, kept as the reference behavior.
  const reference = (current, imported) => {
    const videos = [...current.videos]
    for (const video of imported.videos) {
      const exists = videos.some(saved => video.playlistItemId != null
        ? saved.playlistItemId === video.playlistItemId
        : saved.videoId === video.videoId && saved.timeAdded === video.timeAdded)
      if (!exists) videos.push(video)
    }
    return videos
  }
  let seed = 7
  const random = (limit) => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed % limit
  }
  const video = () => ({
    videoId: `video${random(20)}`,
    timeAdded: random(4),
    ...(random(3) === 0 ? {} : { playlistItemId: `item${random(30)}` })
  })
  for (let run = 0; run < 50; run++) {
    const current = { _id: 'playlist', videos: Array.from({ length: random(40) }, video) }
    const imported = { _id: 'playlist', videos: Array.from({ length: random(40) }, video) }
    assert.deepEqual(mergeBackupPlaylist(current, imported).videos, reference(current, imported))
  }

  const large = count => ({
    _id: 'large',
    videos: Array.from({ length: count }, (_, index) => ({ videoId: `video${index}`, timeAdded: index, playlistItemId: `item${index}` }))
  })
  const merged = mergeBackupPlaylist(large(20_000), { ...large(20_000), videos: large(30_000).videos.slice(10_000) })
  assert.equal(merged.videos.length, 30_000)
})

test('restored playlist options become a new local edit so sync keeps them', () => {
  const current = { _id: 'playlist', videos: [], shuffleByDefault: true, preferencesUpdatedAt: 20 }
  const backup = { _id: 'playlist', videos: [], shuffleByDefault: false, preferencesUpdatedAt: 10 }
  assert.ok(mergeBackupPlaylist(current, backup).preferencesUpdatedAt > 20)
  // Unchanged options keep their edit time instead of the backup's older one.
  assert.equal(mergeBackupPlaylist(current, { ...backup, shuffleByDefault: true }).preferencesUpdatedAt, 20)
  assert.ok(mergeBackupPlaylist(undefined, backup).preferencesUpdatedAt > 10)
  assert.equal(Object.hasOwn(mergeBackupPlaylist(undefined, { _id: 'old', videos: [] }), 'preferencesUpdatedAt'), false)

  // The removal threshold has its own edit time.
  const restored = mergeBackupPlaylist({ ...current, removeWatchedVideosThreshold: null, watchedThresholdUpdatedAt: 30 },
    { ...backup, shuffleByDefault: true, removeWatchedVideosThreshold: 100, watchedThresholdUpdatedAt: 5 })
  assert.equal(restored.preferencesUpdatedAt, 20)
  assert.ok(restored.watchedThresholdUpdatedAt > 30)
})
