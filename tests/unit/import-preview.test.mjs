import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'
import { strToU8, zipSync } from 'fflate'
import { previewBackupImport, previewNewPipeImport, previewTakeoutImport } from '../../src/renderer/helpers/import-preview.js'
import { parseTakeoutSubscriptions, parseTakeoutWatchHistory } from '../../src/renderer/helpers/import/takeout.js'
import { mergeTakeoutHistoryRecord } from '../../src/history.js'
import { mergeBackupProfile, mergeBackupPlaylist } from '../../src/renderer/helpers/unifiedBackup.js'
import { processToBeAddedPlaylistVideo } from '../../src/renderer/helpers/playlists.js'
import { SqliteDatastore } from '../../src/datastores/sqlite.js'
import { createNodeSqliteDriver } from '../../src/datastores/sqliteNode.js'
import { forEachTakeoutImportEntry, listYouTubeTakeoutZipEntries } from '../../src/renderer/helpers/youtube-takeout-zip.js'

/** Set the uncompressed size that the central directory records for the archive's first entry. */
function setFirstEntrySize(archive, size) {
  const view = new DataView(archive.buffer)
  // The directory offset sits 6 bytes before the end of a comment-free archive.
  view.setUint32(view.getUint32(archive.length - 6, true) + 24, size, true)
}

const counts = row => [row.added, row.existing, row.skipped]

test('backup preview counts distinct identities and subscription memberships without changing data', () => {
  const data = {
    settings: { uiScale: 125, unknown: true, syncServerToken: 'private' },
    profiles: [{ _id: 'primary', subscriptions: [{ id: 'old' }, { id: 'new' }] }, { _id: 'new', subscriptions: [{ id: 'new' }] }],
    playlists: [{ _id: 'same' }, { _id: 'new' }],
    history: [{ videoId: 'old' }, { videoId: 'new' }, { videoId: 'new' }],
    searchHistory: [{ _id: 'different-id', query: 'query' }, { _id: 'filters', query: 'query', searchSettings: { type: 'video' } }],
    watchStats: { records: [{ date: '2026-10-01' }, { date: '2026-10-02' }], adjustment: null },
  }
  const current = {
    settings: { uiScale: 100 },
    profiles: [{ _id: 'primary', subscriptions: [{ id: 'old' }] }],
    playlists: [{ _id: 'same' }],
    history: [{ videoId: 'old' }],
    searchHistory: [{ _id: 'original-id', query: 'query' }],
    watchStats: [{ date: '2026-10-01' }],
  }
  const before = structuredClone({ data, current })
  const rows = previewBackupImport(data, current)
  assert.deepEqual(rows.map(counts), [[0, 1, 2], [1, 1, 0], [2, 1, 0], [1, 1, 0], [1, 1, 0], [1, 1, 0], [1, 1, 0]])
  assert.deepEqual({ data, current }, before)
})

test('Takeout preview matches import names, empty playlists, deduplication, filters and excluded history', async () => {
  const watched = videoId => ({ products: ['YouTube'], title: 'Watched video', titleUrl: `https://www.youtube.com/watch?v=${videoId}`, time: '2025-01-01T00:00:00Z' })
  const searched = settings => ({ products: ['YouTube'], titleUrl: 'https://www.youtube.com/results?search_query=query', time: '2025-01-01T00:00:00Z', searchSettings: settings })
  const channel = id => `${id},http://www.youtube.com/channel/${id}`
  const [oldId, newId] = [`UC${'o'.repeat(22)}`, `UC${'n'.repeat(22)}`]
  const file = new Blob([zipSync({
    'Account/subscriptions/subscriptions.csv': strToU8(`Channel Id,Channel Url,Channel Title\n${channel(oldId)},Old\n${channel(newId)},"New, channel"\n${channel(newId)},Duplicate\n`),
    'Account/history/watch-history.json': strToU8(JSON.stringify([
      watched('abcdefghijk'), watched('abcdefghijk'), watched('lmnopqrstuv'),
      { ...watched('adadadadada'), details: [{}] }, { products: ['YouTube'], title: 'Deleted' },
      { ...watched('otherproduct'), products: ['Google Search'] }, { ...watched('invalidtime'), time: 'invalid' },
    ])),
    'Account/history/search-history.json': strToU8(JSON.stringify([
      searched(), searched(), searched({ type: 'video' }), { ...searched(), time: 'invalid' },
      { ...searched(), details: [{}] }, { products: ['YouTube'], title: 'Removed search' },
      { ...searched(), products: ['Google Search'] },
    ])),
    'Account/playlists/List-videos.csv': strToU8('Video ID,Playlist video creation timestamp\nabcdefghijk,2025-01-01T00:00:00Z\n'),
    'Another/playlists/List-videos.csv': strToU8('Video ID,Playlist video creation timestamp\nabcdefghijk,2025-01-01T00:00:00Z\n'),
    'Account/playlists/playlists.csv': strToU8('Playlist ID,Playlist Title (Original)\nPLlist,List\nPLempty,Empty\nPLreserved,List (2)\n'),
    'Broken/history/search-history.json': strToU8('[{"titleUrl": "https://www.youtube.com/results?search_query=broken"'),
    'Account/videos/unrelated.mp4': new Uint8Array(128),
  })])
  const entries = await listYouTubeTakeoutZipEntries(file)
  const current = { subscriptions: [{ id: oldId }], playlists: [{ playlistName: 'List' }], history: [{ videoId: 'abcdefghijk' }], searchHistory: [{ _id: 'id', query: 'query' }] }
  const before = structuredClone(current)
  const rows = await previewTakeoutImport(file, entries, current)
  assert.deepEqual(counts(rows.find(row => row.category === 'subscriptions')), [1, 1, 0])
  assert.deepEqual(counts(rows.find(row => row.category === 'history')), [1, 1, 1])
  assert.deepEqual(counts(rows.find(row => row.category === 'searchHistory')), [1, 1, 1])
  assert.equal(rows.find(row => row.category === 'searchHistory').failedFiles, 1)
  assert.deepEqual(counts(rows.find(row => row.category === 'playlists')), [3, 1, 0])
  const names = []
  await forEachTakeoutImportEntry(file, new Set(['playlists']), entries, entry => names.push(entry.playlist.playlistName), error => { throw error })
  assert.deepEqual(names, ['List', 'List (3)', 'Empty', 'List (2)'])
  assert.deepEqual(current, before)
})

test('Takeout preview reports unsupported playlist files while preserving usable accounts', async () => {
  const file = new Blob([zipSync({
    // A translated header gives no column names, and no file matches a title column.
    'Bad/playlists/playlists.csv': strToU8(`Playlist-ID,Titel\nPL${'b'.repeat(32)},Unknown\n`),
    'Bad/playlists/Broken-videos.csv': strToU8('Video ID,Playlist video creation timestamp\nabcdefghijk,2025-01-01T00:00:00Z\ninvalid row\n'),
    'Good/playlists/playlists.csv': strToU8('Playlist ID,Playlist Title (Original)\nPLempty,Empty\n'),
  })])
  const rows = await previewTakeoutImport(file, await listYouTubeTakeoutZipEntries(file), { playlists: [] })
  assert.deepEqual(counts(rows[0]), [1, 0, 0])
  assert.equal(rows[0].failedFiles, 2)
})

const component = await readFile(new URL('../../src/renderer/components/Settings/Data/DataSettings.vue', import.meta.url), 'utf8')

function componentSection(startMarker, endMarker) {
  const start = component.indexOf(startMarker)
  const end = component.indexOf(endMarker)
  assert.ok(start >= 0, `Missing component section start: ${startMarker}`)
  assert.ok(end > start, `Missing or misplaced component section end: ${endMarker}`)
  return component.slice(start, end)
}

test('Takeout selection opens before decoding and previews only selected categories', async () => {
  const file = { name: 'large-history.zip' }
  const entries = [{ type: 'history', path: 'history/watch-history.json' }, { type: 'subscriptions', path: 'subscriptions/subscriptions.csv' }]
  const previewCalls = []
  const reads = []
  const errors = []
  const context = vm.createContext({
    ref: value => ({ value }),
    shallowRef: value => ({ value }),
    computed: getter => ({ get value() { return getter() } }),
    pickFileWithPicker: async () => file,
    platformFiles: { pickFile: async () => file },
    listYouTubeTakeoutZipEntries: async () => entries,
    readImportState: async (categories, scope) => { reads.push({ categories, scope }); return {} },
    // Takeout imports into a separate profile compare with its data.
    store: { getters: { getActiveDataScope: 'separate' } },
    primaryProfile: { value: { subscriptions: [] } },
    IMPORT_DIRECTORY_ID: '',
    START_IN_DIRECTORY: '',
    t: key => key,
    showToast: error => errors.push(error),
    previewTakeoutImport: async (_file, selected) => {
      previewCalls.push(selected)
      return selected.map(entry => ({ category: entry.type, added: 1, existing: 0, skipped: 0 }))
    },
  })
  vm.runInContext(componentSection('const showTakeoutImport =', 'async function importSelectedTakeoutData()'), context)
  await context.selectTakeoutZip()
  assert.equal(vm.runInContext('showTakeoutImport.value', context), true)
  assert.equal(previewCalls.length, 0, 'Opening category selection must not parse history')
  assert.equal(reads.length, 0, 'Opening category selection must not load current history')
  vm.runInContext('selectedTakeoutTypes.value = ["subscriptions"]', context)
  await context.previewSelectedTakeoutData()
  assert.deepEqual(previewCalls, [[entries[1]]])
  assert.deepEqual(Array.from(reads[0].categories), [])
  assert.equal(reads[0].scope, 'separate')
  assert.equal(vm.runInContext('takeoutPreviewReady.value', context), true)
  vm.runInContext('selectedTakeoutTypes.value.push("history")', context)
  assert.equal(vm.runInContext('takeoutPreviewReady.value', context), false, 'Newly selected categories need a preview before importing')
  assert.deepEqual(errors, [])
})

test('duplicate backup identities accumulate subscriptions and videos promised by the preview', async (t) => {
  const data = {
    profiles: ['A', 'B'].map(id => ({ _id: 'same-profile', name: 'Profile', subscriptions: [{ id }] })),
    playlists: ['A', 'B'].map(videoId => ({ _id: 'same-playlist', playlistName: 'Playlist', videos: [{ videoId, timeAdded: 100 }] })),
  }
  const rows = previewBackupImport(data, { profiles: [], playlists: [] })
  assert.equal(rows.find(row => row.unit).added, 2)
  const store = options => {
    const driver = createNodeSqliteDriver(':memory:')
    t.after(() => driver.close())
    return new SqliteDatastore({ ...options, driver })
  }
  const db = { profiles: store(), playlists: store({ childField: 'videos' }) }
  const handlers = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')
  const { Profiles, Playlists } = vm.runInNewContext(
    handlers.slice(handlers.indexOf('async function saveRestoredRecord('), handlers.indexOf('\nclass SearchHistory {')) + '\n({ Profiles, Playlists })',
    { db, mergeBackupProfile, mergeBackupPlaylist, processToBeAddedPlaylistVideo, crypto }
  )
  const context = vm.createContext({
    backupBusy: { value: false },
    backupSource: { value: 'opentubex' },
    backupData: { value: data },
    selectedBackupSections: { value: ['profiles', 'playlists'] },
    authorizeAutomaticDownloadRulesWrite: () => null,
    DBProfileHandlers: Profiles,
    normalizeImportedPlaylistThumbnail: async () => {},
    store: {
      getters: { getActiveDataScope: null },
      async dispatch(action, playlists) {
        if (action === 'mergePlaylistBackup') for (const playlist of playlists) await Playlists.mergeBackup(playlist)
        return true
      },
    },
    withDataScope: (_scope, operation) => operation(),
    getDataScope: () => null,
    compactAllDatastores: async () => true,
    closeBackupImport() {},
    showToast() {},
    t: key => key,
  })
  vm.runInContext(componentSection('async function importUnifiedBackup()', 'const showTakeoutImport'), context)
  vm.runInContext(componentSection('async function restoreBackupSections(', 'function openBackupExport()'), context)
  await context.importUnifiedBackup()
  assert.deepEqual((await db.profiles.findOneAsync({ _id: 'same-profile' })).subscriptions.map(channel => channel.id), ['A', 'B'])
  assert.deepEqual((await db.playlists.findOneAsync({ _id: 'same-playlist' })).videos.map(video => video.videoId), ['A', 'B'])
})

test('a restore while a profile switch is pending, with the other profile selected but not yet loaded, writes each profile\'s history to its own data', async () => {
  const writes = []
  let dataScope = null
  const context = vm.createContext({
    // The switch to the separate profile waits for running writes.
    store: {
      getters: { getActiveDataScope: 'separate' },
      dispatch: async action => { writes.push([action, dataScope]); return true },
    },
    getDataScope: () => dataScope,
    withDataScope: (scope, operation) => {
      const previous = dataScope
      dataScope = scope
      try { return operation() } finally { dataScope = previous }
    },
    DBHistoryHandlers: { mergeBackup: async () => { writes.push(['mergeBackup', dataScope]) } },
  })
  vm.runInContext(componentSection('async function restoreBackupSections(', 'function openBackupExport()'), context)
  for (const scope of [null, 'separate']) {
    await context.restoreBackupSections(scope, new Set(['history']), { history: [{ videoId: 'video' }] })
  }
  assert.deepEqual(writes, [['mergeBackup', null], ['mergeBackup', 'separate']])
  // A failed write in another profile's data fails the restore.
  context.DBHistoryHandlers.mergeBackup = async () => { throw new Error('disk full') }
  await assert.rejects(context.restoreBackupSections('separate', new Set(['history']), { history: [{ videoId: 'video' }] }), /disk full/)
})

test('a backup whose settings fail to save reports them instead of the backup as imported', async () => {
  const toasts = []
  const context = vm.createContext({
    backupBusy: { value: false },
    backupSource: { value: 'opentubex' },
    backupData: { value: { settings: { uiScale: 125, rememberHistory: false } } },
    selectedBackupSections: { value: ['settings'] },
    authorizeAutomaticDownloadRulesWrite: () => null,
    applyImportedSettings: async () => ({ total: 2, failed: 1 }),
    compactAllDatastores: async () => true,
    closeBackupImport () { toasts.push('closed') },
    showToast: toast => toasts.push(toast.message),
    t: (key, values) => values ? `${key} ${JSON.stringify(values)}` : key,
  })
  vm.runInContext(componentSection('async function importUnifiedBackup()', 'const showTakeoutImport'), context)
  vm.runInContext(componentSection('async function restoreBackupSections(', 'function openBackupExport()'), context)
  vm.runInContext(componentSection('function settingsImportFailureMessage(', 'async function applyImportedSettings('), context)
  await context.importUnifiedBackup()
  assert.deepEqual(toasts, ['Settings.Data Settings.Some settings could not be imported {"failed":1,"total":2}'])
  assert.equal(context.backupBusy.value, false)
})

test('watch history with empty subtitles imports the record counted in the preview', async () => {
  const record = { products: ['YouTube'], title: 'Watched Example', titleUrl: 'https://www.youtube.com/watch?v=abcdefghijk', time: '2025-01-01T00:00:00Z', subtitles: [] }
  const file = new Blob([zipSync({ 'Takeout/YouTube/history/watch-history.json': strToU8(JSON.stringify([record])) })])
  const rows = await previewTakeoutImport(file, await listYouTubeTakeoutZipEntries(file), { history: [] })
  assert.equal(rows[0].added, 1)
  let imported
  const context = vm.createContext({
    store: { dispatch: async (action, payload) => { imported = { action, ...payload }; return true } },
    showToast() {},
    t: key => key,
    getDataScope: () => null,
  })
  vm.runInContext(componentSection('function createImportWarnings()', 'const subscriptionsExportOptions'), context)
  // Like the Takeout ZIP import
  await context.runImport('history', parseTakeoutWatchHistory([record]), 'takeout')
  // The datastore merges the records with the saved ones
  assert.equal(imported.action, 'importHistory')
  assert.equal(imported.rule, 'takeout')
  assert.equal(imported.records[0].isWatched, true)
  assert.equal(imported.records[0].author, '')
})

test('re-importing older watch history keeps the saved duration, resume position and newer watch time', async () => {
  const takeout = (videoId, time) => ({ products: ['YouTube'], title: 'Watched Takeout title', titleUrl: `https://www.youtube.com/watch?v=${videoId}`, time, subtitles: [{ name: 'Channel', url: 'https://www.youtube.com/channel/UCchannel' }] })
  const saved = {
    videoId: 'abcdefghijk',
    title: 'Saved title',
    author: '',
    authorId: 'UCchannel',
    type: 'video',
    published: 1,
    description: 'Saved description',
    lengthSeconds: 600,
    watchProgress: 321,
    timeWatched: Date.parse('2026-01-01T00:00:00Z'),
    isWatched: false,
    lastViewedPlaylistId: 'PLsaved',
  }
  const [older] = parseTakeoutWatchHistory([takeout('abcdefghijk', '2025-01-01T00:00:00Z')]).records
  assert.deepEqual(mergeTakeoutHistoryRecord(saved, older), { ...saved, author: 'Channel', isWatched: true, isLive: false })

  const newer = mergeTakeoutHistoryRecord(saved, parseTakeoutWatchHistory([takeout('abcdefghijk', '2026-06-01T00:00:00Z')]).records[0])
  assert.equal(newer.timeWatched, Date.parse('2026-06-01T00:00:00Z'))
  assert.deepEqual([newer.title, newer.lengthSeconds, newer.watchProgress, newer.published], ['Saved title', 600, 321, 1])

  // Neither half of another channel's name and ID joins a record that has the other half
  const otherChannel = mergeTakeoutHistoryRecord({ ...saved, authorId: 'UCsaved' }, parseTakeoutWatchHistory([takeout('abcdefghijk', '2025-01-01T00:00:00Z')]).records[0])
  assert.deepEqual([otherChannel.author, otherChannel.authorId], ['', 'UCsaved'])
  const unnamedChannel = mergeTakeoutHistoryRecord({ ...saved, author: 'Other', authorId: '' }, parseTakeoutWatchHistory([takeout('abcdefghijk', '2025-01-01T00:00:00Z')]).records[0])
  assert.deepEqual([unnamedChannel.author, unnamedChannel.authorId], ['Other', ''])
})

test('subscription CSVs with Windows line endings import only the listed channels', () => {
  const id = 'UC' + 'a'.repeat(22)
  const content = `Channel Id,Channel Url,Channel Title\r\n${id},https://www.youtube.com/channel/${id},Plain\r\n\r\n`
  assert.deepEqual(parseTakeoutSubscriptions({ path: 'subscriptions.csv', content }), [{ id, name: 'Plain', thumbnail: null, groups: [] }])
})

test('watch history parsing excludes malformed records from preview counts and preserves usable entries', () => {
  const valid = { products: ['YouTube'], title: 'Watched Example', titleUrl: 'https://www.youtube.com/watch?v=abcdefghijk', time: '2025-01-01T00:00:00Z', subtitles: [] }
  const { records: entries, skipped } = parseTakeoutWatchHistory([valid, { ...valid, title: null }, { ...valid, time: 'invalid' }, { ...valid, details: [{}] }, null])
  assert.equal(entries.length, 1)
  assert.equal(entries[0].videoId, 'abcdefghijk')
  assert.equal(skipped, 2)
})

test('watch history parsing removes localized title text around the video title', () => {
  const record = (title, videoId = 'abcdefghijk') => ({ products: ['YouTube'], title, titleUrl: `https://www.youtube.com/watch?v=${videoId}`, time: '2025-01-01T00:00:00Z' })
  const removedUrl = 'https://www.youtube.com/watch?v=removedvide'
  // A removed video's URL title shows the exact template, even when every remaining title shares more text.
  const templated = parseTakeoutWatchHistory([
    record('「Song (Live)」を視聴しました'), record('「Talk (Live)」を視聴しました'), record(`「${removedUrl}」を視聴しました`, 'removedvide'),
  ])
  assert.deepEqual(templated.records.map(entry => entry.title), ['Song (Live)', 'Talk (Live)', removedUrl])
  const shared = parseTakeoutWatchHistory([record('Bekeken: Eerste video'), record('Bekeken: Tweede'), record('Bekeken: Derde video')])
  assert.deepEqual(shared.records.map(entry => entry.title), ['Eerste video', 'Tweede', 'Derde video'])
  const english = parseTakeoutWatchHistory([record('Watched Introduction to Python'), record('Watched Advanced Python')])
  assert.deepEqual(english.records.map(entry => entry.title), ['Introduction to Python', 'Advanced Python'])
  const repeated = parseTakeoutWatchHistory([record('Erstes Video angesehen'), record('Erstes Video angesehen')])
  assert.deepEqual(repeated.records.map(entry => entry.title), ['Erstes Video angesehen', 'Erstes Video angesehen'])
})

test('watch history parsing keeps title text that every video happens to share', () => {
  const record = title => ({ products: ['YouTube'], title, titleUrl: 'https://www.youtube.com/watch?v=abcdefghijk', time: '2025-01-01T00:00:00Z' })
  // Ads are not imported, but they show the same localized text.
  const series = parseTakeoutWatchHistory([
    record('Watched Episode 1'), record('Watched Episode 2'), { ...record('Watched Some ad'), details: [{ name: 'From Google Ads' }] },
  ])
  assert.deepEqual(series.records.map(entry => entry.title), ['Episode 1', 'Episode 2'])
  // Titles that share more than the verb, or a single title, lose only the verb
  const lectures = parseTakeoutWatchHistory([record('Watched Lecture 1'), record('Watched Lecture 2')])
  assert.deepEqual(lectures.records.map(entry => entry.title), ['Lecture 1', 'Lecture 2'])
  assert.equal(parseTakeoutWatchHistory([record('Watched Lecture 1')]).records[0].title, 'Lecture 1')
  // Other activity without a video URL does not share the template.
  const visited = parseTakeoutWatchHistory([
    { products: ['YouTube'], title: 'Visited YouTube Music', time: '2025-01-01T00:00:00Z' }, record('Watched Apple pie'), record('Watched Banana bread'),
  ])
  assert.deepEqual(visited.records.map(entry => entry.title), ['Apple pie', 'Banana bread'])
  assert.equal(visited.skipped, 0)
})

test('watch history parsing reads the video ID from the watch URL query', () => {
  const record = titleUrl => ({ products: ['YouTube'], title: 'Watched Example', titleUrl, time: '2025-01-01T00:00:00Z' })
  const { records: entries, skipped } = parseTakeoutWatchHistory([
    record('https://www.youtube.com/watch?v=abcdefghijk&t=40'),
    record('https://www.youtube.com/watch?t=40&v=bcdefghijkl'),
    record('https://www.youtube.com/watch?v=not a video id'),
  ])
  assert.deepEqual(entries.map(entry => entry.videoId), ['abcdefghijk', 'bcdefghijkl'])
  assert.equal(skipped, 1)
})

test('preview reports existing generated playlist names as merge targets on repeated imports', async () => {
  const file = new Blob([zipSync({
    'First/playlists/List-videos.csv': strToU8('Video ID,Playlist video creation timestamp\nabcdefghijk,2025-01-01T00:00:00Z\n'),
    'Second/playlists/List-videos.csv': strToU8('Video ID,Playlist video creation timestamp\nlmnopqrstuv,2025-01-01T00:00:00Z\n'),
  })])
  const paths = await listYouTubeTakeoutZipEntries(file)
  const playlists = {
    value: [
      { _id: 'first', playlistName: 'List', videos: [] },
      { _id: 'second', playlistName: 'List (2)', videos: [{ videoId: 'zzzzzzzzzzz', timeAdded: 10 }] },
    ]
  }
  const context = vm.createContext({
    allPlaylists: playlists,
    deepCopy: structuredClone,
    processToBeAddedPlaylistVideo() {},
    store: {
      dispatch: async (action, playlist) => {
        assert.equal(action, 'importPlaylist', 'Matching names must merge rather than create renamed duplicates')
        const index = playlists.value.findIndex(saved => saved._id === playlist._id)
        playlists.value[index] = playlist
      }
    },
  })
  vm.runInContext(componentSection('async function importExternalPlaylist(', 'async function importPlaylists()'), context)
  for (let attempt = 0; attempt < 2; attempt++) {
    const preview = await previewTakeoutImport(file, paths, { playlists: playlists.value })
    assert.deepEqual(counts(preview[0]), [0, 2, 0])
    await forEachTakeoutImportEntry(file, new Set(['playlists']), paths, entry => context.importExternalPlaylist(entry.playlist), error => { throw error })
    assert.equal(playlists.value.length, 2)
    assert.deepEqual(Array.from(playlists.value[1].videos, video => video.videoId), ['zzzzzzzzzzz', 'lmnopqrstuv'])
  }
})

test('NewPipe preview counts playlists that share a name as the numbered playlists the import adds', () => {
  const playlists = [{ playlistName: 'Mix' }, { playlistName: 'Mix ' }]
  assert.deepEqual(counts(previewNewPipeImport({ playlists }, { playlists: [] })[0]), [2, 0, 0])
  assert.deepEqual(counts(previewNewPipeImport({ playlists }, { playlists: [{ playlistName: 'Mix' }] })[0]), [1, 1, 0])
})

test('oversized history is reported without preventing smaller subscription previews or imports', async () => {
  const archive = zipSync({
    'Takeout/YouTube/history/watch-history.json': strToU8('[{"titleUrl": "https://www.youtube.com/watch?v=abcdefghijk"}]'),
    'Takeout/YouTube/subscriptions/subscriptions.csv': strToU8(`Channel Id,Channel Url,Channel Title\nUC${'s'.repeat(22)},http://www.youtube.com/channel/UC${'s'.repeat(22)},Small channel\n`),
  })
  setFirstEntrySize(archive, 256 * 1024 * 1024 + 1)
  const file = new Blob([archive])
  const paths = await listYouTubeTakeoutZipEntries(file)
  const rows = await previewTakeoutImport(file, paths, { history: [], subscriptions: [] })
  assert.equal(rows.find(row => row.category === 'history').failedFiles, 1)
  assert.equal(rows.find(row => row.category === 'subscriptions').added, 1)
  const imported = []
  const errors = []
  await forEachTakeoutImportEntry(file, new Set(['history', 'subscriptions']), paths, entry => imported.push(entry.type), (_error, type) => errors.push(type))
  assert.deepEqual(imported, ['subscriptions'])
  assert.deepEqual(errors, ['history'])
})

test('unreadable playlist video files are not restored as empty metadata-only playlists', async () => {
  const archive = zipSync({
    'Takeout/YouTube/playlists/List-videos.csv': strToU8('Video ID,Playlist video creation timestamp\nabcdefghijk,2025-01-01T00:00:00Z\n'),
    'Takeout/YouTube/playlists/playlists.csv': strToU8('Playlist ID,Playlist Title (Original)\nPLlist,List\nPLempty,Empty\n'),
  })
  setFirstEntrySize(archive, 256 * 1024 * 1024 + 1)
  const file = new Blob([archive])
  const paths = await listYouTubeTakeoutZipEntries(file)
  const rows = await previewTakeoutImport(file, paths, { playlists: [] })
  assert.equal(rows[0].failedFiles, 1)
  assert.equal(rows[0].added, 1)
  const names = []
  await forEachTakeoutImportEntry(file, new Set(['playlists']), paths, entry => names.push(entry.playlist.playlistName), () => {})
  assert.deepEqual(names, ['Empty'])
})

test('repeated Takeout playlist names get suffixes in linear time', async () => {
  const count = 2000
  const files = { 'Account/playlists/playlists.csv': strToU8('Playlist ID,Playlist Title (Original)\nPLreserved,List (3)\n') }
  for (let index = 0; index < count; index++) {
    files[`Account${index}/playlists/List-videos.csv`] = strToU8('Video ID,Playlist video creation timestamp\nabcdefghijk,2025-01-01T00:00:00Z\n')
  }
  const file = new Blob([zipSync(files)])
  const entries = await listYouTubeTakeoutZipEntries(file)
  const names = []
  const has = Set.prototype.has
  let lookups = 0
  Set.prototype.has = function (...args) {
    lookups++
    return has.apply(this, args)
  }
  try {
    await forEachTakeoutImportEntry(file, new Set(['playlists']), entries, entry => names.push(entry.playlist.playlistName), error => { throw error })
  } finally {
    Set.prototype.has = has
  }
  // Rescanning every allocated suffix for each repeated name took quadratic time.
  assert.ok(lookups < count * 20, `${lookups} lookups`)
  assert.deepEqual(names.slice(0, 4), ['List', 'List (2)', 'List (4)', 'List (5)'])
  assert.equal(new Set(names).size, names.length)
})
