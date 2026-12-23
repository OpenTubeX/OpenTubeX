import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getDefaultAudioVariants } from '../../src/renderer/helpers/player/defaultAudioTrack.js'
import { preferOriginalHlsAudio } from '../../src/renderer/helpers/player/hlsAudioTracks.js'
import { getReadableLanguages } from '../../src/renderer/helpers/readable-languages.js'

test('prefers the original HLS audio within each group and preserves quoted commas', () => {
  const dub = '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="234",NAME="Arabic, dubbed",URI="ar.m3u8?a=1,b=2",YT-EXT-AUDIO-CONTENT-ID="ar.10",DEFAULT=YES,AUTOSELECT=YES'
  const original = '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="234",NAME="English original",YT-EXT-AUDIO-CONTENT-ID="en-US.4",DEFAULT=NO,AUTOSELECT=NO'
  const otherGroup = dub.replace('"234"', '"233"')
  const subtitles = '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="234",DEFAULT=YES'
  const manifest = ['#EXTM3U', dub, original, otherGroup, subtitles, ''].join('\n')
  assert.equal(preferOriginalHlsAudio(manifest), [
    '#EXTM3U',
    dub.replace('DEFAULT=YES', 'DEFAULT=NO'),
    original.replace('DEFAULT=NO', 'DEFAULT=YES').replace('AUTOSELECT=NO', 'AUTOSELECT=YES'),
    otherGroup,
    subtitles,
    ''
  ].join('\n'))
})

test('leaves HLS without YouTube original-track metadata unchanged', () => {
  const manifest = '#EXTM3U\r\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English original",DEFAULT=NO\r\n'
  assert.equal(preferOriginalHlsAudio(manifest), manifest)
})

test('selects DASH/SABR main audio and HLS primary audio without discarding unlabelled streams', () => {
  const dub = { audioRoles: ['dub'], primary: false }
  const main = { audioRoles: ['main'], primary: false }
  const hlsOriginal = { audioRoles: [], primary: true }
  assert.deepEqual(getDefaultAudioVariants([dub, main]), [main])
  assert.deepEqual(getDefaultAudioVariants([dub, hlsOriginal]), [hlsOriginal])
  assert.deepEqual(getDefaultAudioVariants([dub]), [dub])
  assert.deepEqual(getDefaultAudioVariants([]), [])
})

test('keeps muxed HLS variants, which have no audio roles', () => {
  const muxed = [{ audioRoles: null, primary: false }, { audioRoles: null, primary: false }]
  assert.deepEqual(getDefaultAudioVariants(muxed), muxed)
})

test('plays a dub in the most preferred readable language when the original audio is in none', () => {
  const readableLanguages = getReadableLanguages({ appLocale: 'en-US', contentLanguage: 'iw', languages: ['de'] })
  assert.deepEqual(readableLanguages, ['he', 'en', 'de'])

  const original = { language: 'it', label: 'Italian original', audioRoles: ['main'] }
  const descriptive = { language: 'en', label: 'English descriptive', audioRoles: ['description'] }
  const germanDub = { language: 'de-DE', label: 'German', audioRoles: ['dubbed-auto'] }
  const englishDub = { language: 'en-US', label: 'English', audioRoles: ['dub'] }
  const englishDub360p = { ...englishDub }
  const variants = [original, descriptive, germanDub, englishDub, englishDub360p]

  assert.deepEqual(getDefaultAudioVariants(variants, readableLanguages), [englishDub, englishDub360p])
  assert.deepEqual(getDefaultAudioVariants(variants, ['de']), [germanDub])
  // Without a setting, a readable original or a readable dub, the original audio plays
  assert.deepEqual(getDefaultAudioVariants(variants), [original])
  assert.deepEqual(getDefaultAudioVariants(variants, ['it', 'en']), [original])
  assert.deepEqual(getDefaultAudioVariants(variants, ['fr']), [original])
})
