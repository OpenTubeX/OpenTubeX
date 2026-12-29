import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/native-core.mjs'

const { parseCaptions } = await import('../../src/nativeCore/watch/captionCues.js')

test('WebVTT keeps times, styles, positions and words that appear later', () => {
  const [styled, placed] = parseCaptions([
    'WEBVTT',
    '',
    'STYLE',
    '::cue(.accent) { color: #ff8000; font-weight: bold; }',
    '',
    'intro',
    '00:01.000 --> 00:03.500',
    '<c.accent>Loud</c> &amp; <i>quiet</i> <00:02.250>later',
    '',
    '01:00:00.000 --> 01:00:02.000 align:start position:10% line:20%',
    'Top left',
  ].join('\n'))
  assert.deepEqual([styled.start, styled.end], [1, 3.5])
  assert.deepEqual(styled.spans, [
    { text: 'Loud', color: '#FFFF8000', bold: true },
    { text: ' & ' },
    { text: 'quiet', italic: true },
    { text: ' ' },
    { text: 'later', start: 2.25 },
  ])
  assert.equal(styled.vertical, 'bottom')
  assert.equal(placed.start, 3600)
  assert.deepEqual([placed.region.left, placed.region.top, placed.align, placed.vertical], [10, 20, 'left', 'top'])
})

test('a WebVTT line places the start, the center or the end of a cue, which stays in the picture', () => {
  const place = line => {
    const [{ region, vertical }] = parseCaptions(`WEBVTT\n\n00:01.000 --> 00:02.000 line:${line}\nText`)
    return [region.top, region.top + region.height, vertical]
  }
  assert.deepEqual(place('80%'), [80, 100, 'top'])
  assert.deepEqual(place('80%,end'), [0, 80, 'bottom'])
  assert.deepEqual(place('80%,center'), [60, 100, 'center'])
  // The app draws nothing in the outer 5 %
  for (const line of ['0%,end', '0%,center', '100%', '100%,center', '50', '-50']) {
    const [top, bottom] = place(line)
    assert.ok(Math.min(95, bottom) - Math.max(5, top) > 5, line)
  }
})

test('SRT files with commas, CRLF, font colors and player tags are read', () => {
  const cues = parseCaptions('\uFEFF2\r\n00:00:05,000 --> 00:00:06,000\r\nSecond\r\n\r\n1\r\n00:00:01,500 --> 00:00:02,000\r\n{\\an8}<font color="#00ff00">First</font>\r\nline\r\n')
  assert.deepEqual(cues.map(({ start, end, spans }) => ({ start, end, spans })), [
    { start: 1.5, end: 2, spans: [{ text: 'First', color: '#FF00FF00' }, { text: '\nline' }] },
    { start: 5, end: 6, spans: [{ text: 'Second' }] },
  ])
})

test('YouTube\'s styled captions keep their colors and lines', () => {
  const [cue] = parseCaptions('<?xml version="1.0" encoding="utf-8" ?><timedtext format="3"><head><pen id="1" b="1" fc="#FF0000"/></head><body><p t="1000" d="2000"><s p="1">Red</s><s> plain\nnext</s></p></body></timedtext>')
  assert.deepEqual([cue.start, cue.end], [1, 3])
  const text = cue.spans.map(span => span.text).join('')
  assert.equal(text, 'Red plain\nnext')
  assert.equal(cue.spans[0].bold, true)
  assert.match(cue.spans[0].color, /^#[\dA-F]{2}FF0000$/)
})

test('automatic captions end with the speech, and two lines at once share a place, where the app stacks them', () => {
  const cues = parseCaptions(`<?xml version="1.0" encoding="utf-8" ?><timedtext format="3">
<head><ws id="0"/><ws id="1" mh="2" ju="0" sd="3"/><wp id="0"/><wp id="1" ap="6" ah="20" av="100" rc="2" cc="40"/></head>
<body>
<w t="0" id="1" wp="1" ws="1"/>
<p t="1000" d="4000" w="1"><s ac="0">first</s><s t="500" ac="0"> line</s></p>
<p t="2990" w="1" a="1">
</p>
<p t="3000" d="3000" w="1"><s ac="0">second</s></p>
<p t="60000" d="2000" w="1">[Music]</p>
</body></timedtext>`)
  assert.deepEqual(cues.map(({ start, end, spans }) => [spans.map(span => span.text).join(''), start, end]),
    [['first line', 1, 5], ['second', 3, 6], ['[Music]', 60, 62]])
  assert.deepEqual(cues[0].spans.map(span => span.start), [undefined, 1.5])
  const place = ({ region, align, vertical }) => ({ region, align, vertical })
  assert.deepEqual(place(cues[0]), place(cues[1]))
  assert.deepEqual([cues[0].align, cues[0].vertical], ['center', 'bottom'])
})
