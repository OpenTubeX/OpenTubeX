import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

const { window } = new JSDOM('')
globalThis.DOMParser = window.DOMParser
// shaka-player's compiled build reads `self` while loading, which Node lacks
globalThis.self ??= globalThis

const { default: shaka } = await import('shaka-player')
const { toNativeWebVtt, toStyledYouTubeCaptionUrl } = await import('../../src/renderer/helpers/player/youtubeTimedText.js')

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

test('lines that are stacked for several edges show once', () => {
  const cues = parse(`<?xml version="1.0" encoding="utf-8" ?><timedtext format="3">
<head><pen id="1" fc="#00BCE7" et="4"/><pen id="2" fc="#E64783" et="3"/><wp id="1" ap="7" ah="50" av="90"/><wp id="2" ap="1" ah="50" av="10"/></head>
<body><p t="0" d="1000" wp="1"><s p="1">Hello</s></p><p t="0" d="1000" wp="1"><s p="2">Hello</s></p><p t="0" d="1000" wp="2"><s p="1">Hello</s></p></body></timedtext>`)
  assert.deepEqual(cues.map(cue => cue.nestedCues[0].color), ['rgb(230 71 131)', 'rgb(0 188 231)'])

  // A copy on top that only adds an edge has transparent text
  const [edged] = parse(`<?xml version="1.0" encoding="utf-8" ?><timedtext format="3">
<head><pen id="1" fc="#00BCE7" fo="255"/><pen id="2" fo="0" et="3"/></head>
<body><p t="0" d="1000" p="1">Hello</p><p t="0" d="1000" p="2">Hello</p></body></timedtext>`)
  assert.equal(edged.nestedCues[0].color, 'rgb(0 188 231)')

  // The second line of a karaoke effect highlights the words of the first one as they are sung
  const karaoke = parse(`<?xml version="1.0" encoding="utf-8" ?><timedtext format="3">
<head><pen id="1" fc="#FFFFFF"/><pen id="2" fc="#E64783"/></head>
<body><p t="0" d="1000" p="1">Hello world</p><p t="0" d="1000" p="2"><s t="500">Hello</s><s t="750"> world</s></p></body></timedtext>`)
  assert.equal(karaoke.length, 2)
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

test('automatic YouTube captions end when the speech does instead of when the next line starts', () => {
  const automatic = `<?xml version="1.0" encoding="utf-8" ?><timedtext format="3">
<head>
<ws id="0"/>
<ws id="1" mh="2" ju="0" sd="3"/>
<wp id="0"/>
<wp id="1" ap="6" ah="20" av="100" rc="2" cc="40"/>
</head>
<body>
<w t="0" id="1" wp="1" ws="1"/>
<p t="1000" d="4000" w="1"><s ac="0">first</s><s t="500" ac="0"> line</s></p>
<p t="2990" w="1" a="1">
</p>
<p t="3000" d="3000" w="1"><s ac="0">second</s></p>
<p t="59990" w="1" a="1">
</p>
<p t="60000" d="2000" w="1">[Music]</p>
</body>
</timedtext>`
  const cues = parse(automatic)
  assert.deepEqual(cues.map(cue => [textOf(cue), cue.startTime, cue.endTime]),
    [['first line', 1, 5], ['second', 3, 6], ['[Music]', 60, 62]])
  // Each word shows up when it is said
  assert.deepEqual(cues[0].nestedCues.map(nested => nested.startTime), [1, 1.5])
  // Lines shown at the same time have no position, or track elements would draw them over each other
  assert.equal(toNativeWebVtt(automatic), `WEBVTT

00:00:01.000 --> 00:00:05.000
first<00:00:01.500> line

00:00:03.000 --> 00:00:06.000
second

00:01:00.000 --> 00:01:02.000
[Music]
`)
  // Captions at the top keep their position
  assert.match(toNativeWebVtt('<timedtext format="3"><head><wp id="1" ap="1" ah="50" av="0"/></head><body><p t="0" d="1000" wp="1">Top</p></body></timedtext>'),
    /^00:00:00\.000 --> 00:00:01\.000 line:2% position:50% align:center\nTop$/m)
})

test('YouTube captions load as srv3', () => {
  for (const params of ['lang=en', 'lang=en&caps=asr&kind=asr']) {
    const url = `https://www.youtube.com/api/timedtext?v=abcdefghijk&${params}`
    assert.equal(toStyledYouTubeCaptionUrl(`${url}&fmt=vtt`), `${url}&fmt=srv3`)
  }
  // Translations and other sites keep their WebVTT
  for (const unchanged of [
    'https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en&tlang=de&fmt=vtt',
    'https://invidious.example.test/api/v1/captions/abcdefghijk?label=English&fmt=vtt',
    'data:text/vtt;charset=utf-8,WEBVTT',
  ]) {
    assert.equal(toStyledYouTubeCaptionUrl(unchanged), unchanged)
  }
})
