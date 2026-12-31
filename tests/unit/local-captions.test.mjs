import assert from 'node:assert/strict'
import test from 'node:test'

import { createLocalCaption, decodeLocalCaption, normalizeLocalCaptionText, toWebVtt } from '../../src/renderer/helpers/player/localCaptions.js'

const srt = '1\n00:00:01,000 --> 00:00:02,000\nÜbersetzung & mehr\n'

test('keeps the subtitle file local in a data URL of the matching Shaka text type', () => {
  for (const [fileName, mimeType] of [['movie.srt', 'text/srt'], ['movie.en.VTT', 'text/vtt']]) {
    const caption = createLocalCaption(fileName, srt, [])
    assert.deepEqual(caption, {
      url: `data:${mimeType};charset=utf-8,${encodeURIComponent(srt)}`,
      label: fileName,
      language: 'und',
      mimeType,
    })
    assert.equal(decodeURIComponent(caption.url.slice(caption.url.indexOf(',') + 1)), srt)
  }
})

test('decodes subtitle files that are not UTF-8', () => {
  const utf8 = new TextEncoder().encode(srt)
  assert.equal(decodeLocalCaption(utf8), srt)
  assert.equal(decodeLocalCaption(Uint8Array.of(0xEF, 0xBB, 0xBF, ...utf8)), srt)
  assert.equal(decodeLocalCaption(Uint8Array.from(srt, character => character.charCodeAt(0))), srt)
  for (const [bom, littleEndian] of [[[0xFF, 0xFE], true], [[0xFE, 0xFF], false]]) {
    const bytes = [...srt].flatMap(character => {
      const code = character.charCodeAt(0)
      return littleEndian ? [code & 0xFF, code >> 8] : [code >> 8, code & 0xFF]
    })
    assert.equal(decodeLocalCaption(Uint8Array.of(...bom, ...bytes)), srt)
  }
})

test('converts SRT timing and separators that Shaka cannot parse', () => {
  assert.equal(
    normalizeLocalCaptionText('movie.SRT', '1\r\n00:00:01.000 --> 00:00:02,500 X1:10\r\nAt 1.5 seconds\r\n \t\r\n2\r00:00:03.000 --> 00:00:04.000\rWorld\r'),
    '1\n00:00:01,000 --> 00:00:02,500 X1:10\nAt 1.5 seconds\n\n2\n00:00:03,000 --> 00:00:04,000\nWorld\n'
  )
  const vtt = 'WEBVTT\r\n\r\n00:00:01.000 --> 00:00:02.000\r\nHello\r\n'
  assert.equal(normalizeLocalCaptionText('movie.vtt', vtt), vtt)
})

test('rejects files that are not subtitles as text', () => {
  for (const fileName of ['movie.sub', 'movie.txt', 'srt', 'movie.srt.zip']) {
    assert.equal(createLocalCaption(fileName, srt, []), null, fileName)
  }
})

test('gives a file loaded again a distinct label', () => {
  assert.equal(createLocalCaption('movie.srt', srt, ['English', 'movie.srt']).label, 'movie.srt (2)')
  assert.equal(createLocalCaption('movie.srt', srt, ['movie.srt', 'movie.srt (2)']).label, 'movie.srt (3)')
})

test('converts SRT with its tags and coordinates to WebVTT', () => {
  assert.equal(
    toWebVtt('film.srt', '\uFEFF1\r\n0:00:01,5 --> 00:00:02,500 X1:10 X2:20\r\n{\\an8}<font color="red"><I>Tom</I> & 1 < 2 &amp; &lt;b&gt; &#39;</font>\r\nTom --> Ann and Bob at 1:23.4\r\n'),
    'WEBVTT\n\n1\n00:00:01.500 --> 00:00:02.500\n<i>Tom</i> &amp; 1 &lt; 2 &amp; &lt;b&gt; &#39;\nTom --&gt; Ann and Bob at 1:23.4\n'
  )
})

test('converts SRT times without hours', () => {
  assert.equal(toWebVtt('film.srt', '1\n00:01.500 --> 1:03,5\nHello\n'), 'WEBVTT\n\n1\n00:00:01.500 --> 00:01:03.500\nHello\n')
})

test('converts the text of SubStation Alpha to WebVTT, in the order it shows', () => {
  const ass = `[V4+ Styles]
Format: Name, Fontname
Style: Default,Arial

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:01:02.50,0:01:04.00,Default,,0,0,0,,{\\an8\\i1}Yes, {\\i0}really\\N1 < 2
Comment: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Not shown
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0{\\p0}
Dialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,{\\pos(1,2)\\p1}m 0 0{\\p0}Beside a {\\p2}m 1 1{\\b1}2 2{\\p0}drawing
Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,First\\hline
`
  assert.equal(
    toWebVtt('film.ass', ass.replaceAll('\n', '\r\n')),
    'WEBVTT\n\n00:00:02.000 --> 00:00:03.000\nBeside a drawing\n\n00:00:03.000 --> 00:00:04.000\nFirst\u00A0line\n\n00:01:02.500 --> 00:01:04.000\nYes, really\n1 &lt; 2\n\n'
  )
})
