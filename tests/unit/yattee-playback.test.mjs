import assert from 'node:assert/strict'
import test from 'node:test'
import { Misc } from 'youtubei.js'

import { loadModule } from '../helpers/load-module.mjs'

const { convertYatteeToLocalFormat } = await loadModule('src/renderer/helpers/player/yatteePlayback.js', { Misc })

test('audio track IDs become language tags when the stream URL has no language', () => {
  const format = convertYatteeToLocalFormat({
    itag: '140',
    type: 'audio/mp4; codecs="mp4a.40.2"',
    bitrate: '128000',
    url: 'https://rr1---sn-abc.googlevideo.com/videoplayback?itag=140&dur=6.000',
    audioTrack: { id: 'en.4', displayName: 'English original', isDefault: true }
  }, { initRange: { start: 0, end: 600 }, indexRange: { start: 601, end: 700 } }, 6)

  assert.equal(format.language, 'en')
  assert.doesNotThrow(() => new Intl.DisplayNames('en-US', { type: 'language' }).of(format.language))
})
