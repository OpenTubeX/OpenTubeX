import assert from 'node:assert/strict'
import test from 'node:test'

import { setUpComponent } from '../helpers/mount-component.mjs'

async function loadParseTranscript() {
  const parsedMarkup = []
  const { parseTranscript } = await setUpComponent('src/renderer/components/WatchVideoTranscript/WatchVideoTranscript.vue', {
    stand: {
      formatDurationAsTimestamp: seconds => `t${seconds}`,
      DOMParser: class {
        parseFromString(markup) {
          parsedMarkup.push(markup)
          return { body: { textContent: markup.replaceAll('&amp;', '&') } }
        }
      },
    },
  })
  return { parseTranscript, parsedMarkup }
}

test('transcript cues carry their formatted timestamp from parsing', async () => {
  const { parseTranscript } = await loadParseTranscript()
  const segments = parseTranscript('WEBVTT\n\n00:00:01.500 --> 00:00:03.000\nHello\n\n01:02:03.900 --> 01:02:05.000\nWorld')
  assert.deepEqual(segments.map(({ text, timestamp }) => ({ text, timestamp })), [
    { text: 'Hello', timestamp: 't1' },
    { text: 'World', timestamp: 't3723' },
  ])
})

test('lines that styled captions repeat for each highlighted word are one segment', async () => {
  const { parseTranscript } = await loadParseTranscript()
  const cues = [
    // Two lines shown at once, each repeated with the next word highlighted
    '00:00:01.000 --> 00:00:01.400\n<c.colorFF>You,</c><c.color80> you</c>',
    '00:00:01.200 --> 00:00:01.500\n<c.colorFF>you\'re</c><c.color80> right</c>',
    '00:00:01.400 --> 00:00:02.000\n<c.colorFF>You,</c><c.colorFF> you</c>',
    '00:00:01.500 --> 00:00:02.000\n<c.colorFF>you\'re</c><c.colorFF> right</c>',
    // Repeated without a change of the colors, as when its size changes
    '00:00:02.000 --> 00:00:02.500\n<c.colorFF>You,</c><c.colorFF> you</c>',
    '00:00:05.000 --> 00:00:06.000\n<c.colorFF>You, you</c>',
  ]
  const styled = parseTranscript([
    'WEBVTT\nKind: captions\nLanguage: en\nStyle:\n::cue(c.colorFF) { color: rgb(255,255,255);\n }\n##',
    ...cues,
  ].join('\n\n'))
  assert.deepEqual(styled.map(({ start, end, text }) => ({ start, end, text })), [
    { start: 1, end: 2.5, text: 'You, you' },
    { start: 1.2, end: 2, text: 'you\'re right' },
    { start: 5, end: 6, text: 'You, you' },
  ])

  // Other captions keep lines said twice
  const other = parseTranscript(['WEBVTT', ...cues].join('\n\n'))
  assert.equal(other.length, cues.length)
})

test('styled transcript cues skip the HTML parser, other markup does not', async () => {
  const { parseTranscript, parsedMarkup } = await loadParseTranscript()
  // Long auto-generated tracks have thousands of cues like the first two.
  const segments = parseTranscript([
    'WEBVTT',
    '00:00:01.000 --> 00:00:03.000 align:start position:0%\n \n<00:00:01.200><c> first</c><00:00:01.600><c> words</c>',
    '00:00:03.000 --> 00:00:05.000 align:start position:0%\nfirst words\n<00:00:03.400><c.colorE5E5E5> more</c>',
    '00:00:05.000 --> 00:00:07.000\n<v Speaker Name><i title="a>b">Said</i> <font color="#ffffff">this</font></v>',
    '00:00:07.000 --> 00:00:09.000\nSalt &amp; pepper',
  ].join('\n\n'))

  assert.deepEqual(segments.map(({ text }) => text), ['first words', 'more', 'Said this', 'Salt & pepper'])
  assert.deepEqual(parsedMarkup, ['Salt &amp; pepper'])
})
