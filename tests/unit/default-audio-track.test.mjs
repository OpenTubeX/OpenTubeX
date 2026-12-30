import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getAudioTrackLanguage, getDefaultAudioVariants } from '../../src/renderer/helpers/player/defaultAudioTrack.js'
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

  assert.deepEqual(getDefaultAudioVariants(variants, { dubLanguages: readableLanguages }), [englishDub, englishDub360p])
  assert.deepEqual(getDefaultAudioVariants(variants, { dubLanguages: ['de'] }), [germanDub])
  // Without a setting, a readable original or a readable dub, the original audio plays
  assert.deepEqual(getDefaultAudioVariants(variants), [original])
  assert.deepEqual(getDefaultAudioVariants(variants, { dubLanguages: ['it', 'en'] }), [original])
  assert.deepEqual(getDefaultAudioVariants(variants, { dubLanguages: ['fr'] }), [original])
})

test('plays the picked track, else the channel language, else what the video would play without them', () => {
  const original = { language: 'en-US', label: 'English original', audioRoles: ['main'] }
  const stableVolume = { language: 'en-US', label: 'English original (Stable Volume)', audioRoles: ['drc'] }
  const descriptive = { language: 'fr', label: 'French descriptive', audioRoles: ['descriptive'] }
  const spanishDub = { language: 'es-US', label: 'Spanish (United States)', audioRoles: ['dubbed'] }
  const germanDub = { language: 'de-DE', label: 'German', audioRoles: ['dubbed-auto'] }
  const variants = [stableVolume, descriptive, spanishDub, original, germanDub]
  const choose = choice => getDefaultAudioVariants(variants, choice)

  assert.deepEqual(choose({ channelLanguage: 'de-DE' }), [germanDub])
  // Videos can have another variant of the language
  assert.deepEqual(choose({ channelLanguage: 'es-419' }), [spanishDub])
  // Never the audio description, and what plays anyway when the video lacks the language
  assert.deepEqual(choose({ channelLanguage: 'fr' }), [original])
  assert.deepEqual(choose({ channelLanguage: 'ja', dubLanguages: ['de'] }), [germanDub])
  // Keeps automatic dubs off for the channel
  assert.deepEqual(choose({ channelLanguage: 'original', dubLanguages: ['de'] }), [original])

  assert.deepEqual(choose({ picked: { label: 'English original (Stable Volume)', language: 'original' }, channelLanguage: 'de-DE' }), [stableVolume])
  // Another source of the video can label its tracks differently
  assert.deepEqual(choose({ picked: { label: 'Deutsch - dubbed-auto', language: 'de' }, channelLanguage: 'es' }), [germanDub])
  assert.deepEqual(choose({ picked: { label: 'Englisch - original', language: 'original' }, channelLanguage: 'es' }), [original])

  // or lack the picked track, which leaves the channel's
  assert.deepEqual(choose({ picked: { label: 'Japanese', language: 'ja' }, channelLanguage: 'es', dubLanguages: ['de'] }), [spanishDub])

  // HLS tracks have no roles, and some players mark none as the original
  const hls = [{ language: 'en', label: 'English', primary: true }, { language: 'de', label: 'German', primary: false }]
  assert.deepEqual(getDefaultAudioVariants(hls, { channelLanguage: 'de' }), [hls[1]])
  const unmarked = hls.map(variant => ({ ...variant, primary: false }))
  assert.deepEqual(getDefaultAudioVariants(unmarked, { channelLanguage: 'de' }), [unmarked[1]])
})

test('plays the Stable Volume version of the track that would play, unless the user picked one', () => {
  const original = { language: 'en-US', label: 'English original', audioRoles: ['main'] }
  const stableVolume = { language: 'en-US', label: 'English original (Stable Volume)', audioRoles: ['main', 'enhanced-audio-intelligibility'] }
  const voiceBoost = { language: 'en-US', label: 'English original (Voice Boost)', audioRoles: ['voice-boost'] }
  const germanDub = { language: 'de-DE', label: 'German', audioRoles: ['dubbed-auto'] }
  const variants = [voiceBoost, original, stableVolume, germanDub]
  const choose = choice => getDefaultAudioVariants(variants, { stableVolume: true, ...choice })

  assert.deepEqual(choose(), [stableVolume])
  assert.deepEqual(choose({ channelLanguage: 'original' }), [stableVolume])
  assert.deepEqual(choose({ channelLanguage: 'de' }), [germanDub], 'The dub has no such version')
  assert.deepEqual(choose({ dubLanguages: ['de'] }), [germanDub])
  assert.deepEqual(choose({ picked: { label: 'English original', language: 'original' } }), [original])

  // DASH gives the original's Voice Boost version its role too
  const boosted = { ...voiceBoost, audioRoles: ['main', 'enhanced-audio-intelligibility'] }
  assert.deepEqual(getDefaultAudioVariants([boosted, original], { stableVolume: true }), [original])
  assert.deepEqual(getDefaultAudioVariants([boosted, stableVolume, original]), [original])

  const single = [{ language: 'und', label: 'Original', audioRoles: ['main'] }, { language: 'und', label: 'Stable Volume', audioRoles: ['drc'] }]
  assert.deepEqual(getDefaultAudioVariants(single, { stableVolume: true }), [single[1]])
  const unlabeled = [{ language: 'und', label: null, audioRoles: [] }]
  assert.deepEqual(getDefaultAudioVariants(unlabeled, { stableVolume: true }), unlabeled)
})

test('saves the original audio or a language only for videos with several languages', () => {
  const original = { language: 'en-US', audioRoles: ['main'] }
  const stableVolume = { language: 'en-US', audioRoles: ['drc'] }
  const dub = { language: 'de-DE', audioRoles: ['dubbed'] }
  assert.equal(getAudioTrackLanguage([original, stableVolume, dub], 'en-US'), 'original')
  assert.equal(getAudioTrackLanguage([original, stableVolume, dub], 'de-DE'), 'de-DE')
  assert.equal(getAudioTrackLanguage([original, stableVolume], 'en-US'), null)
  assert.equal(getAudioTrackLanguage([], undefined), null)
})
