import assert from 'node:assert/strict'
import test from 'node:test'
import { defineSearchFields, filterBySearch, filterBySearchAsync, filterPlaylistsBySearch, filterPlaylistsBySearchAsync, VIDEO_SEARCH_FIELDS } from '../../src/renderer/helpers/localSearch.js'

const videos = [
  { title: 'city night walking tour', author: 'Example Channel' },
  { title: 'Another video', author: 'Other creator' },
  { title: 'city river walking tour', author: 'Example Channel' },
]

const search = (items, query, options) => filterBySearch(items, query, VIDEO_SEARCH_FIELDS, options)

test('search matches separated and reordered terms while preserving order', () => {
  assert.deepEqual(search(videos, 'city tour'), [videos[0], videos[2]])
  assert.deepEqual(search(videos, ' tour   city '), [videos[0], videos[2]])
})

test('search matches every term across fields and tolerates typos', () => {
  assert.deepEqual(search(videos, 'night exmaple'), [videos[0]])
  assert.deepEqual(search(videos, 'night zzzzzz'), [])
})

test('search handles missing metadata and empty queries', () => {
  assert.deepEqual(search([{}, { title: null }], 'night'), [])
  assert.deepEqual(search(videos, '   '), videos)
  assert.deepEqual(search(videos, '""'), videos)
})

test('search retains case-sensitive matching without fuzzy terms', () => {
  assert.deepEqual(search(videos, 'City tour', { caseSensitive: true }), [])
  assert.deepEqual(search(videos, 'city tour', { caseSensitive: true }), [videos[0], videos[2]])
  assert.deepEqual(search(videos, 'exmaple', { caseSensitive: true }), [])
})

test('search normalizes case and accents for the default search', () => {
  const records = [{ title: 'Résumé vidéo', author: 'Créateur' }]
  assert.deepEqual(search(records, 'VIDEO resume'), records)
  assert.deepEqual(search(records, 'resume', { caseSensitive: true }), [])
})

test('quoted phrases match only as typed', () => {
  assert.deepEqual(search(videos, '"walking tour" river'), [videos[2]])
  assert.deepEqual(search(videos, '"tour walking"'), [])
  assert.deepEqual(search(videos, '"exmaple"'), [])
  // An unclosed quote doesn't become part of the term
  assert.deepEqual(search(videos, '"river'), [videos[2]])
})

test('exact fields only match terms as typed, and identifiers the whole query', () => {
  const videos = [
    { title: 'Morning show', description: 'Cooking pasta at home', id: 'UCzq81ab' },
    { title: 'Evening show', description: 'A walk in the park', id: 'UCxy22cd' },
  ]
  const fields = defineSearchFields(['title'], { exact: ['description'], identifiers: ['id'] })
  assert.deepEqual(filterBySearch(videos, 'mornign pasta', fields), [videos[0]])
  assert.deepEqual(filterBySearch(videos, 'pastaa', fields), [])
  assert.deepEqual(filterBySearch(videos, 'UCzq81', fields), [videos[0]])
  assert.deepEqual(filterBySearch(videos, 'uczq18', fields), [])
  // Short terms don't match parts of identifiers
  assert.deepEqual(filterBySearch(videos, 'show 22', fields), [])
})

test('computed and list fields are searched, and edited records are searched again', () => {
  const fields = defineSearchFields([item => item.files.map(file => file.title)])
  const record = { files: [{ title: 'First part' }, { title: 'Second part' }] }
  assert.deepEqual(filterBySearch([record], 'secnod', fields), [record])
  const video = { title: 'Morning show', author: 'Example' }
  assert.deepEqual(search([video], 'evening'), [])
  video.title = 'Evening show'
  assert.deepEqual(search([video], 'evening'), [video])
})

test('batched search preserves matches and order for a large library', async () => {
  const library = Array.from({ length: 5000 }, (_, index) => ({
    title: `Night city tour ${index}`, author: index % 2 ? 'Example Channel' : 'Other Channel',
  }))
  for (const [query, caseSensitive, locale] of [['night exmaple', false, 'en-US'], ['Night', true, 'en-US'], ['tour', false, 'de-DE']]) {
    assert.deepEqual(
      await filterBySearchAsync(library, query, VIDEO_SEARCH_FIELDS, { caseSensitive, locale }),
      search(library, query, { caseSensitive, locale }),
    )
  }
  let cancellationChecks = 0
  assert.equal(await filterBySearchAsync(library, 'exmaple', VIDEO_SEARCH_FIELDS, {}, () => ++cancellationChecks > 1), null)
})

test('playlists match by name, or by their videos when asked', async () => {
  const playlists = [
    { playlistName: 'Road trip songs', videos: [{ title: 'Evening drive', author: 'Example' }] },
    { playlistName: 'Cooking', videos: [{ title: 'Pasta at home', author: 'Example Kitchen' }] },
    { playlistName: null, videos: [{ title: 'Pasta again', author: 'Example' }] },
  ]
  assert.deepEqual(filterPlaylistsBySearch(playlists, 'raod trip'), [playlists[0]])
  assert.deepEqual(await filterPlaylistsBySearchAsync(playlists, 'psata'), [])
  assert.deepEqual(await filterPlaylistsBySearchAsync(playlists, 'psata', { matchVideos: true }), [playlists[1]])
  assert.deepEqual(await filterPlaylistsBySearchAsync(playlists, '  ', { matchVideos: true }), playlists)
})
