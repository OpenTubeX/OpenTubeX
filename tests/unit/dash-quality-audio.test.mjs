import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

test('a quality change keeps an unlabeled audio language instead of the default audio', async () => {
  const source = await readFile(new URL('../../src/renderer/components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue', import.meta.url), 'utf8')
  const setDashQualitySource = source.match(/^function setDashQuality\([\s\S]*?^}/m)[0]
  const variant = (id, language, height) => ({ id, language, label: null, width: height * 16 / 9, height, active: id === 'de-1080' })
  const variants = [
    variant('en-1080', 'en', 1080), variant('en-360', 'en', 360),
    variant('de-1080', 'de', 1080), variant('de-360', 'de', 360),
  ]
  let selected = null
  const context = {
    player: {
      getVariantTracks: () => variants,
      selectVariantTrack: track => { selected = track.id },
    },
    hasMultipleAudioTracks: { value: true },
    // The original audio, which playback starts with
    getDefaultAudioVariants: tracks => tracks.filter(track => track.language === 'en'),
    getAutoDubLanguages: () => null,
    autoQualityVideoIds: new Set(),
    getDashQualityFromDimensions: (width, height) => Math.min(width, height),
    findMostSimilarAudioBandwidth: tracks => tracks[0],
  }
  const setDashQuality = runInNewContext(`(${setDashQualitySource})`, context)

  setDashQuality(360, undefined, undefined, { language: 'de' })
  assert.equal(selected, 'de-360')
})
