import assert from 'node:assert/strict'
import test from 'node:test'

let instance = 0
/** A fresh module, as its cache lives for the whole app */
async function load() {
  return import(`../../src/renderer/helpers/player/decodingInfoCache.js?instance=${++instance}`)
}

function fakeMediaCapabilities(answer = () => ({ supported: true, smooth: true, powerEfficient: true })) {
  const queries = []
  return {
    queries,
    decodingInfo: async config => {
      queries.push(config)
      return { configuration: config, keySystemAccess: null, ...answer(config) }
    }
  }
}

const video = (codecs, height, bitrate) => ({ contentType: `video/webm; codecs="${codecs}"`, width: height * 16 / 9, height, bitrate, framerate: 30, colorGamut: 'srgb' })
const audio = (codecs, bitrate) => ({ contentType: `audio/webm; codecs="${codecs}"`, channels: 2, bitrate, samplerate: 48000, spatialRendering: false })

test('each track is asked about once for all of its pairings', async () => {
  const { installDecodingInfoCache } = await load()
  const mediaCapabilities = fakeMediaCapabilities(config => config.video
    ? { supported: config.video.height !== 2160, smooth: config.video.height !== 1440, powerEfficient: true }
    // Like WebKit, which sets neither flag for audio
    : { supported: true, smooth: false, powerEfficient: false })
  installDecodingInfoCache(mediaCapabilities)
  const videos = [video('vp09.00.41.08', 2160, 18e6), video('vp09.00.41.08', 1440, 9e6), video('vp09.00.41.08', 720, 9e5)]
  const audios = [audio('opus', 50e3), audio('opus', 70e3), audio('opus', 160e3)]
  const answers = []
  for (const v of videos) {
    for (const a of audios) answers.push(await mediaCapabilities.decodingInfo({ type: 'media-source', video: v, audio: a }))
  }
  // Three videos and one audio track, as the bitrate doesn't change the answer
  assert.equal(mediaCapabilities.queries.length, 4)
  // The video track decides the flags, like a query for both tracks
  assert.deepEqual(answers.map(answer => [answer.supported, answer.smooth, answer.powerEfficient]), [
    [false, true, true], [false, true, true], [false, true, true],
    [true, false, true], [true, false, true], [true, false, true],
    [true, true, true], [true, true, true], [true, true, true],
  ])
})

test('the tracks of a DASH manifest are asked about before Shaka pairs them', async () => {
  const { getDashDecodingConfigs, installDecodingInfoCache, prewarmDecodingInfo } = await load()
  const mediaCapabilities = fakeMediaCapabilities()
  installDecodingInfoCache(mediaCapabilities)
  const element = (tagName, attributes, children = []) => ({ tagName, attributes, children })
  const cicp = (name, value) => element('SupplementalProperty', { schemeIdUri: `urn:mpeg:mpegB:cicp:${name}`, value })
  const mpd = element('MPD', {}, [element('Period', {}, [
    element('AdaptationSet', { mimeType: 'audio/webm', codecs: 'opus', audioSamplingRate: '48000' }, [
      element('AudioChannelConfiguration', { value: '2' }),
      element('Representation', { id: '250', bandwidth: '70000' }),
      element('Representation', { id: '251', bandwidth: '160000' }),
    ]),
    element('AdaptationSet', { mimeType: 'video/webm', codecs: 'vp9', frameRate: '30' }, [
      cicp('ColourPrimaries', '1'),
      cicp('TransferCharacteristics', '1'),
      element('Representation', { id: '247', bandwidth: '900000', width: '1280', height: '720' }),
    ]),
    element('AdaptationSet', { mimeType: 'text/vtt' }, [element('Representation', { id: 'en' })]),
  ])])
  prewarmDecodingInfo(getDashDecodingConfigs(mpd))
  assert.equal(mediaCapabilities.queries.length, 2, 'Both tracks are asked about at once')
  // Shaka corrects the short VP9 codec string before asking
  assert.equal(mediaCapabilities.queries.find(config => config.video).video.contentType, 'video/webm; codecs="vp09.00.41.08"')

  // As Shaka asks for the pairing
  const answer = await mediaCapabilities.decodingInfo({
    type: 'media-source',
    video: { contentType: 'video/webm; codecs="vp09.00.41.08"', width: 1280, height: 720, bitrate: 900000, framerate: 30, colorGamut: 'srgb' },
    audio: { contentType: 'audio/webm; codecs="opus"', channels: 2, bitrate: 70000, samplerate: 48000, spatialRendering: false },
  })
  assert.equal(answer.supported, true)
  assert.equal(mediaCapabilities.queries.length, 2)
})

test('encrypted media keeps its own query, and a failed or unanswered one is asked again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { installDecodingInfoCache } = await load()
  let answer = 'never'
  const queries = []
  const mediaCapabilities = {
    decodingInfo: config => {
      queries.push(config)
      // Some Android WebViews never answer
      if (answer === 'never') return new Promise(() => {})
      if (answer === 'fail') return Promise.reject(new Error('decoder unavailable'))
      return Promise.resolve({ supported: true, smooth: true, powerEfficient: true, keySystemAccess: null })
    }
  }
  installDecodingInfoCache(mediaCapabilities)
  const config = { type: 'media-source', video: video('vp09.00.41.08', 720, 9e5) }
  mediaCapabilities.decodingInfo(config)
  t.mock.timers.tick(5000)
  answer = 'fail'
  await assert.rejects(mediaCapabilities.decodingInfo(config), /decoder unavailable/)
  answer = 'answer'
  assert.equal((await mediaCapabilities.decodingInfo(config)).supported, true)
  assert.equal(queries.length, 3)
  const encrypted = { ...config, keySystemConfiguration: { keySystem: 'com.widevine.alpha' } }
  await mediaCapabilities.decodingInfo(encrypted)
  await mediaCapabilities.decodingInfo(encrypted)
  assert.equal(queries.filter(query => query.keySystemConfiguration).length, 2)
})

test('codec strings are corrected like Shaka corrects them', async () => {
  const { normalizeContentType } = await load()
  assert.equal(normalizeContentType('video/mp4; codecs="avc1.66.30"'), 'video/mp4; codecs="avc1.42001e"')
  assert.equal(normalizeContentType('video/webm;codecs=vp9'), 'video/webm; codecs="vp09.00.41.08"')
  assert.equal(normalizeContentType('video/mp4; codecs="av01.0.08M.08"'), 'video/mp4; codecs="av01.0.08M.08"')
  assert.equal(normalizeContentType('audio/mp4'), 'audio/mp4')
})
