import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createTimestampNote,
  findNearbyTimestampNote,
  getObsidianNoteName,
  formatTimestampNoteGroups,
  getTimestampNoteRoute,
  groupTimestampNotes,
  normalizeTimestampNotes,
} from '../../src/renderer/helpers/timestampNotes.js'

const formatTime = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

test('drops synced entries that are not notes', () => {
  const valid = createTimestampNote({ videoId: 'abc', title: 'Video' }, 61.8, ' text ', 5)
  assert.equal(valid.seconds, 61)
  assert.equal(valid.text, 'text')
  const notes = normalizeTimestampNotes([valid, { ...valid }, null, { id: 'x', videoId: 'abc', text: 1, seconds: 1, createdAt: 1, updatedAt: 1 }])
  assert.deepEqual(notes, [valid])
  assert.deepEqual(normalizeTimestampNotes('[]'), [])
})

test('keeps the thumbnails of other platforms only when they can be loaded later', () => {
  assert.equal(createTimestampNote({ videoId: 'abc', thumbnail: 'https://i.ytimg.com/x.jpg' }, 1, '').thumbnail, '')
  const external = { videoId: 'x', externalUrl: 'https://example.com/v' }
  assert.equal(createTimestampNote({ ...external, thumbnail: 'https://example.com/t.jpg' }, 1, '').thumbnail, 'https://example.com/t.jpg')
  assert.equal(createTimestampNote({ ...external, thumbnail: 'blob:file' }, 1, '').thumbnail, '')
})

test('groups notes by video, ordered by time, and searches titles, channels and text', () => {
  const youtube = { videoId: 'abc', title: 'Cooking', channelName: 'Chef' }
  const external = { videoId: 'abc', externalUrl: 'https://example.com/v', title: 'Hiking' }
  const notes = [
    createTimestampNote(youtube, 90, 'salt', 1),
    createTimestampNote(external, 5, 'trail start', 2),
    createTimestampNote(youtube, 10, 'pan', 3),
  ]
  const groups = groupTimestampNotes(notes)
  assert.deepEqual(groups.map(group => group.title), ['Cooking', 'Hiking'], 'The same ID on another platform is another video')
  assert.deepEqual(groups[0].notes.map(note => note.text), ['pan', 'salt'])

  assert.deepEqual(groupTimestampNotes(notes, { query: 'chef' })[0].notes.length, 2, 'A matching video shows all its notes')
  assert.deepEqual(groupTimestampNotes(notes, { query: 'SALT' }).map(group => group.notes.map(note => note.text)), [['salt']])
  assert.deepEqual(groupTimestampNotes(notes, { query: 'nothing' }), [])
  assert.deepEqual(groupTimestampNotes(notes, { sort: 'oldest' }).map(group => group.title), ['Cooking', 'Hiking'])
  assert.deepEqual(groupTimestampNotes(notes, { sort: 'newest' }).map(group => group.title), ['Cooking', 'Hiking'])
  assert.deepEqual(groupTimestampNotes([notes[0], notes[1]], { sort: 'newest' }).map(group => group.title), ['Hiking', 'Cooking'])
  assert.deepEqual(groupTimestampNotes(notes, { sort: 'title', locale: 'en' }).map(group => group.title), ['Cooking', 'Hiking'])
})

test('tells markers apart from notes and keeps repeated markers out', () => {
  const video = { videoId: 'abc', title: 'Podcast' }
  const marker = createTimestampNote(video, 300, '', 1)
  const note = createTimestampNote(video, 20, 'quote', 2)
  assert.deepEqual(groupTimestampNotes([marker, note], { type: 'markers' })[0].notes, [marker])
  assert.deepEqual(groupTimestampNotes([marker, note], { type: 'notes' })[0].notes, [note])

  assert.equal(findNearbyTimestampNote([marker, note], createTimestampNote(video, 302, '')), marker)
  assert.equal(findNearbyTimestampNote([marker, note], createTimestampNote(video, 303, '')), null)
  assert.equal(findNearbyTimestampNote([marker], createTimestampNote({ ...video, externalUrl: 'https://example.com/v' }, 300, '')), null,
    'Another platform reusing the ID is another video')
})

test('links notes to their moment in the app and in Markdown', () => {
  const note = createTimestampNote({ videoId: 'abc', title: 'A [b] (c)' }, 75, 'first\nsecond', 2)
  assert.deepEqual(getTimestampNoteRoute(note), { path: '/watch/abc', query: { timestamp: '75' } })
  const external = createTimestampNote({ videoId: 'x', externalUrl: 'https://example.com/v?id=1' }, 3, '', 1)
  assert.deepEqual(getTimestampNoteRoute(external), { path: '/external-media', query: { url: 'https://example.com/v?id=1', timestamp: '3' } })

  assert.equal(
    formatTimestampNoteGroups(groupTimestampNotes([note, external]), formatTime),
    '## [A \\[b\\] (c)](https://youtu.be/abc)\n\n- [1:15](https://youtu.be/abc?t=75) first\n  second\n\n' +
    '## [x](https://example.com/v?id=1)\n\n- [0:03](https://example.com/v?id=1&t=3)\n'
  )

  // Nothing in a title or URL can end its link early
  const crafted = createTimestampNote({ videoId: 'y', externalUrl: 'https://example.com/a\\b)\n# c', title: 'end\\' }, 1, '', 1)
  assert.equal(
    formatTimestampNoteGroups(groupTimestampNotes([crafted]), formatTime),
    '## [end\\\\](https://example.com/a%5Cb%29%0A#%20c)\n\n- [0:01](https://example.com/a%5Cb%29%0A?t=1#%20c)\n'
  )
})

test('names exported notes even when nothing of the title or video ID remains', () => {
  assert.equal(getObsidianNoteName('A: b/c', 'id'), 'A b c')
  assert.equal(getObsidianNoteName('###', 'id'), 'id')
  assert.equal(getObsidianNoteName('...', ''), 'OpenTubeX notes', 'A name starting with a dot would hide the file')
})
