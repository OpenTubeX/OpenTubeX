import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

const { window } = new JSDOM('')
globalThis.DOMParser = window.DOMParser
// shaka-player's compiled build reads `self` while loading, which Node lacks
globalThis.self ??= globalThis

const { default: shaka } = await import('shaka-player')
const { CaptionTextParser, toStyledYouTubeCaptionUrl } = await import('../../src/renderer/helpers/player/youtubeTimedText.js')

const TIME = { periodStart: 0, segmentStart: 0, segmentEnd: Infinity, vttOffset: 0 }

/** @param {string} text */
function parse(text) {
  return shaka.text.TextEngine.findParser('text/vtt')().parseMedia(new TextEncoder().encode(text), TIME, null, [])
}

/**
 * The text of a cue's spans and its line breaks
 * @param {shaka.text.Cue} cue
 */
function textOf(cue) {
  return cue.nestedCues.map(nested => nested.lineBreak ? '\n' : nested.payload).join('')
}

test('Shaka parses WebVTT with the caption parser', () => {
  assert.ok(shaka.text.TextEngine.findParser('text/vtt')() instanceof CaptionTextParser)
})

test('styled YouTube captions keep the spaces, colors, sizes, backgrounds and positions of their spans', () => {
  // Like YouTube's karaoke captions: each word is highlighted with its own pen, the spaces between them have another one
  const cues = parse(`<?xml version="1.0" encoding="utf-8" ?><timedtext format="3">
<head>
<pen id="1" fc="#33B5FF" fo="254" bo="191" sz="200" et="3" ec="#000000"/>
<pen id="2" fc="#1C648C" fo="254" bo="191"/>
<pen id="3" b="1" i="1"/>
<ws id="1" ju="1" pd="0" sd="0"/>
<wp id="1" ap="4" ah="50" av="91"/>
<wp id="2" ap="0" ah="0" av="0"/>
</head>
<body>
<p t="1000" d="2000" wp="1" ws="1" p="1"><s>you&#39;re</s><s p="2"> </s><s t="500">actually</s><s p="2"> </s><s>stupid.</s></p>
<p t="1500" d="1000" wp="2" p="3">Second&#8203;
line</p>
<p t="2000" d="100" p="1">&#8203;</p>
</body>
</timedtext>`)

  // A paragraph of zero-width spaces, which work around YouTube's upload, shows nothing
  assert.equal(cues.length, 2)
  const [cue, other] = cues
  assert.equal(cue.startTime, 1)
  assert.equal(cue.endTime, 3)
  // Spaces start the next span: Shaka keeps them as no-break spaces at the end of a span
  assert.deepEqual(cue.nestedCues.map(nested => nested.payload), ['you\'re', ' actually', ' stupid.'])
  const [first, second] = cue.nestedCues
  assert.equal(first.color, 'rgb(51 181 255 / 0.996)')
  assert.equal(first.fontSize, '1.25em')
  assert.equal(first.textShadow, Array(5).fill('0 0 0.0625em rgb(0 0 0)').join(', '))
  assert.equal(first.backgroundColor, 'rgb(8 8 8 / 0.749)')
  // A span's own start shows it later
  assert.equal(second.startTime, 1.5)
  // The cue paints no background of its own behind the spans, and is centered on its window position
  assert.equal(cue.backgroundColor, 'transparent')
  assert.equal(cue.textAlign, shaka.text.Cue.textAlign.CENTER)
  assert.equal(cue.displayAlign, shaka.text.Cue.displayAlign.CENTER)
  const y = 2 + 0.96 * 91
  assert.deepEqual([cue.region.viewportAnchorX, cue.region.width, cue.region.viewportAnchorY, cue.region.height],
    [2, 96, Math.round((y - (100 - y)) * 100) / 100, Math.round((100 - y) * 2 * 100) / 100])

  // Text without background colors keeps the background of the captions settings
  assert.equal(textOf(other), 'Second\nline')
  assert.equal(other.backgroundColor, '')
  assert.equal(other.nestedCues[0].fontWeight, shaka.text.Cue.fontWeight.BOLD)
  assert.equal(other.nestedCues[0].fontStyle, shaka.text.Cue.fontStyle.ITALIC)
  assert.equal(other.textAlign, shaka.text.Cue.textAlign.LEFT)
  assert.equal(other.displayAlign, shaka.text.Cue.displayAlign.BEFORE)
  assert.deepEqual([other.region.viewportAnchorX, other.region.viewportAnchorY], [2, 2])
})

test('YouTube\'s WebVTT keeps the spaces and colors of uploaded captions', () => {
  const [cue] = parse(`WEBVTT
Kind: captions
Language: en
Style:
::cue(c.color33B5FF) { color: rgb(51,181,255);
 }
::cue(c.color1C648C) { color: rgb(28,100,140);
 }
##

00:00:01.000 --> 00:00:03.000 align:end position:100% line:92%
<c.color33B5FF>you're</c><c.color1C648C> </c><c.color33B5FF>actually</c> <i>stupid.</i>
`)

  assert.deepEqual(cue.nestedCues.map(nested => [nested.payload, nested.color]),
    [['you\'re', 'rgb(51,181,255)'], [' actually', 'rgb(51,181,255)'], [' stupid.', '']])
  // The export moves centered windows to the side, only their vertical position is kept
  assert.deepEqual([cue.textAlign, cue.position, cue.line], [shaka.text.Cue.textAlign.CENTER, null, 92])
})

test('uploaded YouTube captions load as srv3', () => {
  const url = 'https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en&fmt=vtt'
  assert.equal(toStyledYouTubeCaptionUrl(url), 'https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en&fmt=srv3')
  // Automatic captions, translations and other sites keep their WebVTT
  for (const unchanged of [
    'https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en&caps=asr&kind=asr&fmt=vtt',
    'https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en&tlang=de&fmt=vtt',
    'https://invidious.example.test/api/v1/captions/abcdefghijk?label=English&fmt=vtt',
    'data:text/vtt;charset=utf-8,WEBVTT',
  ]) {
    assert.equal(toStyledYouTubeCaptionUrl(unchanged), unchanged)
  }
})
