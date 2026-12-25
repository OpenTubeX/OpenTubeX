import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

import { convertFreeTubeWatchHistory } from '../../src/renderer/helpers/import/freetube.js'
import { detectImportFormat } from '../../src/renderer/helpers/import/formats.js'
import { parseLineDelimitedJson } from '../../src/renderer/helpers/line-delimited-json.js'
import { getSearchHistoryEntryKeyFromEntry, normalizeSearchHistoryEntry } from '../../src/search-history.js'

const freeTubeRecord = {
  _id: 'aaaaaaaaaaa',
  author: 'Channel',
  authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa',
  isLive: false,
  lengthSeconds: 60,
  published: 1,
  timeWatched: 2,
  title: 'Exported',
  type: 'video',
  videoId: 'aaaaaaaaaaa',
  watchProgress: 30,
}
const youTubeWatch = { header: 'YouTube', title: 'Watched Example', titleUrl: 'https://www.youtube.com/watch?v=ccccccccccc', time: '2025-01-01T00:00:00Z', products: ['YouTube'] }

// One representative file of each format, as the import parses it
const historyFiles = [
  ['history.db', [freeTubeRecord], 'OpenTubeX', 'replace', 'aaaaaaaaaaa'],
  ['libretube.json', { format: 'Piped', watchHistory: [{ videoId: 'bbbbbbbbbbb', title: 'LibreTube', duration: 60 }] }, 'LibreTube', 'undated', 'bbbbbbbbbbb'],
  ['invidious.json', { watch_history: ['ddddddddddd'], playlists: [] }, 'Invidious', 'undated', 'ddddddddddd'],
  ['watch-history.json', [youTubeWatch], 'YouTube', 'takeout', 'ccccccccccc'],
]

test('history imports detect each format and convert it to records', () => {
  for (const [filename, data, name, rule, videoId] of historyFiles) {
    const format = detectImportFormat('history', filename, data)
    assert.deepEqual([format?.name, format?.rule], [name, rule], filename)
    const { records, skipped, unknownKeys } = format.convert(data)
    assert.deepEqual([records.map(record => record.videoId), skipped, unknownKeys], [[videoId], 0, []], filename)
  }
  // A JSON array is a YouTube export, the rows of a database are OpenTubeX's
  assert.equal(detectImportFormat('history', 'HISTORY.DB', [youTubeWatch]).name, 'OpenTubeX')
  assert.equal(detectImportFormat('history', 'other.json', { subscriptions: [] }), null)
})

test('imports every detail of the media that the history export has', () => {
  const record = {
    ...freeTubeRecord,
    _id: 'https://media.example.test/videos/1',
    videoId: 'https://media.example.test/videos/1',
    description: '',
    thumbnail: 'https://media.example.test/thumbnail.jpg',
    authorThumbnail: 'https://media.example.test/avatar.jpg',
    isMusic: true,
    isUpcoming: false,
    liveNow: false,
  }
  assert.deepEqual(convertFreeTubeWatchHistory([record]), { records: [record], skipped: 0, unknownKeys: [] })
  const { records: [unsafe] } = convertFreeTubeWatchHistory([{ ...record, thumbnail: 'file:///etc/passwd', authorThumbnail: {} }])
  assert.deepEqual([unsafe.thumbnail, unsafe.authorThumbnail], [undefined, undefined])
})

test('search history and playlist imports detect each format', () => {
  const searches = [
    ['search-history.db', [{ _id: 'query', lastUpdatedAt: 1 }], 'OpenTubeX'],
    ['libretube.json', { format: 'Piped', searchHistory: [{ query: 'query' }] }, 'LibreTube'],
    ['search-history.json', [{ title: 'Searched for query', titleUrl: 'https://www.youtube.com/results?search_query=query', time: '2025-01-01T00:00:00Z', products: ['YouTube'] }], 'YouTube'],
  ]
  for (const [filename, data, name] of searches) {
    const format = detectImportFormat('searchHistory', filename, data)
    assert.equal(format?.name, name, filename)
    assert.deepEqual(format.convert(data).records.map(entry => entry.query), ['query'], filename)
  }
  const playlists = { title: 'Music', description: '', privacy: 'Private', videos: ['eeeeeeeeeee'] }
  assert.equal(detectImportFormat('playlists', 'invidious.json', { watch_history: [], playlists: [playlists] }).name, 'Invidious')
  assert.equal(detectImportFormat('playlists', 'libretube.json', { format: 'Piped', playlists: [{ name: 'Music', videos: [] }] }).name, 'LibreTube')
  // A playlist database with one row is a JSON object too
  assert.equal(detectImportFormat('playlists', 'playlists.db', { playlistName: 'Music', videos: [] }), null)
})

test('OpenTubeX history keeps only the keys history saves, and skips records that lack required ones', t => {
  t.mock.method(console, 'error', () => {})
  const { records, skipped, unknownKeys } = convertFreeTubeWatchHistory([
    { ...freeTubeRecord, paid: false, injected: 'value' },
    // Without a title
    Object.fromEntries(Object.entries({ ...freeTubeRecord, videoId: 'bbbbbbbbbbb' }).filter(([key]) => key !== 'title')),
    { ...freeTubeRecord, timeWatched: 3, description: 'Later row' },
    'not a record',
  ])
  assert.deepEqual(records, [{ ...freeTubeRecord, timeWatched: 3, description: 'Later row' }])
  assert.deepEqual([skipped, unknownKeys], [2, ['injected']])
  // Videos marked as watched by hand have no description
  assert.equal(convertFreeTubeWatchHistory([freeTubeRecord]).records[0].description, '')
})

const component = await readFile(new URL('../../src/renderer/components/Settings/Data/DataSettings.vue', import.meta.url), 'utf8')
const pipeline = component.slice(component.indexOf('function parseImportedJson('), component.indexOf('const subscriptionsExportOptions'))

function loadPipeline(savedSearches = []) {
  const toasts = []
  const writes = []
  const context = vm.createContext({
    detectImportFormat,
    parseLineDelimitedJson,
    getSearchHistoryEntryKeyFromEntry,
    normalizeSearchHistoryEntry,
    searchHistoryEntries: { value: savedSearches },
    getDataScope: () => null,
    // Plain copies, as the datastore receives them
    store: { dispatch: async (action, payload) => { writes.push({ action, payload: structuredClone(payload) }); return true } },
    showToast: toast => toasts.push(toast.message),
    t: key => key,
    console: { error() {} },
  })
  vm.runInContext(pipeline, context)
  const file = (name, data) => ({ name, text: async () => name.endsWith('.db') ? data.map(row => JSON.stringify(row)).join('\n') : JSON.stringify(data) })
  return { context, file, toasts, writes }
}

test('a picked history file saves its records with the merge rule of its format', async () => {
  for (const [filename, data, , rule, videoId] of historyFiles) {
    const { context, file, toasts, writes } = loadPipeline()
    await context.importDetectedFormat('history', file(filename, data))
    assert.deepEqual(writes.map(({ action, payload }) => [action, payload.rule, payload.records.map(record => record.videoId)]), [['importHistory', rule, [videoId]]], filename)
    assert.deepEqual(toasts, ['Settings.Data Settings.All watched history has been successfully imported'], filename)
  }

  // A file with nothing to import says so instead of reporting success
  const { context, file, toasts, writes } = loadPipeline()
  await context.importDetectedFormat('history', file('libretube.json', { format: 'Piped', watchHistory: [{ title: 'No ID' }] }))
  assert.deepEqual(writes, [])
  assert.deepEqual(toasts, ['Settings.Data Settings.History object has insufficient data, skipping item', 'Settings.Data Settings.Invalid history file'])

  // So does an empty export of an empty history or search history
  for (const kind of ['history', 'searchHistory']) {
    const empty = loadPipeline()
    await empty.context.importDetectedFormat(kind, { name: 'opentubex-history.db', text: async () => '\n' })
    assert.deepEqual([empty.writes, empty.toasts], [[], ['Settings.Data Settings.Invalid history file']], kind)
  }
})

test('LibreTube searches, which have no times, keep the times of searches saved already', async () => {
  const { context, file, writes } = loadPipeline([{ _id: 'saved', query: 'saved', lastUpdatedAt: 1 }])
  await context.importDetectedFormat('searchHistory', file('libretube.json', { format: 'Piped', searchHistory: [{ query: 'saved' }, { query: 'new' }] }))
  assert.deepEqual(writes.map(({ action, payload }) => [action, payload.map(entry => entry.query)]), [['importSearchHistory', ['new']]])
})
