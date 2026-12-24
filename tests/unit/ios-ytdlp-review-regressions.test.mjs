import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

import { getOriginalAudioLanguage, mapDownloadSubtitleLanguages, mapPlaybackCaptions } from '../../src/ytDlpMetadata.js'
import { buildYtDlpDownloadArguments, extractWithRateLimitFallback, isRateLimitedExtraction, ytDlpMediaInput } from '../../src/ytDlpArguments.js'
import { isKickUrl } from '../../src/kickUrls.js'
import { isVideoId } from '../../src/sharedUtils.js'

const read = path => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

test('iOS restores arguments for saved paused downloads without changing completed files', async () => {
  const source = await read('src/renderer/helpers/ytDlp.js')
  const start = source.indexOf('  async ytDlpListDownloads(ids)')
  const end = source.indexOf('  ytDlpClearDownloads:', start)
  const downloads = [
    { id: 1, status: 'paused', retryPayload: { mode: 'video', videoId: 'abcdefghijk', quality: '720' } },
    { id: 2, status: 'completed', retryPayload: { mode: 'audio', videoId: 'abcdefghijk' }, files: [{ path: '/saved.m4a' }] },
    { id: 3, status: 'paused', args: ['existing arguments'], retryPayload: { mode: 'video', videoId: 'abcdefghijk' } }
  ]
  const calls = []
  const context = vm.createContext({
    isVideoId,
    process: { env: { IS_IOS: true } },
    native: { list: async () => ({ downloads }), configure: async value => calls.push(value) },
    store: { getters: { getYtDlpDownloadCustomArgs: '' } },
    configuration: () => ({ enabled: true }),
    buildYtDlpDownloadArguments,
  })
  vm.runInContext(`globalThis.list = ({${source.slice(start, end)}}).ytDlpListDownloads`, context)
  assert.equal(await context.list(), downloads)
  assert.equal(calls.length, 1)
  assert.deepEqual(Object.keys(calls[0].resumeArguments), ['1'])
  const args = calls[0].resumeArguments[1]
  assert.equal(args[args.indexOf('-S') + 1], 'res:720')
  assert.equal(args.at(-1), 'https://www.youtube.com/watch?v=abcdefghijk')
  assert.equal(downloads[1].files[0].path, '/saved.m4a')
})

test('iOS reports argument restoration failures and returns the updated native status', async () => {
  const source = await read('src/renderer/helpers/ytDlp.js')
  const start = source.indexOf('  async ytDlpListDownloads(ids)')
  const end = source.indexOf('  ytDlpClearDownloads:', start)
  for (const customArgs of ['', '--exec command']) {
    const downloads = [
      { id: 1, status: 'queued', retryPayload: { mode: 'video', videoId: 'invalid' } },
      { id: 2, status: 'paused', retryPayload: { mode: 'audio', videoId: 'abcdefghijk' } },
      { id: 3, status: 'completed', retryPayload: { mode: 'video', videoId: 'invalid' } },
      { id: 4, status: 'cancelled', retryPayload: { mode: 'video', videoId: 'invalid' } },
    ]
    let updated = downloads
    const calls = []
    const context = vm.createContext({
      isVideoId,
      process: { env: { IS_IOS: true } },
      console: { warn() {} },
      native: {
        list: async () => ({ downloads: updated }),
        configure: async value => {
          calls.push(value)
          updated = downloads.map(download => value.failedResumeArguments?.[download.id]
            ? { ...download, status: 'failed', errorMessage: value.failedResumeArguments[download.id] }
            : download)
        },
      },
      store: { getters: { getYtDlpDownloadCustomArgs: customArgs } },
      configuration: () => ({ enabled: true }),
      buildYtDlpDownloadArguments,
    })
    vm.runInContext(`globalThis.list = ({${source.slice(start, end)}}).ytDlpListDownloads`, context)
    const result = await context.list()
    assert.equal(calls.length, 1)
    assert.deepEqual(Object.keys(calls[0].failedResumeArguments), customArgs ? ['1', '2'] : ['1'])
    assert.equal(result[0].status, 'failed')
    assert.equal(result[0].errorMessage, 'invalid-video-id')
    assert.equal(result[1].status, customArgs ? 'failed' : 'paused')
    assert.equal(result[1].errorMessage, customArgs ? 'unsupported-custom-argument' : undefined)
    assert.equal(result[2].status, 'completed')
    assert.equal(result[3].status, 'cancelled')
    assert.deepEqual(Object.keys(calls[0].resumeArguments), customArgs ? [] : ['2'])
  }
})

test('byte-range probes send a Range header through the iOS proxy and to other CDNs than googlevideo', async () => {
  const source = await read('src/renderer/helpers/player/streamByteRanges.js')
  const start = source.indexOf('export async function probeStreamByteRanges(')
  const requests = []
  const context = vm.createContext({
    AbortSignal,
    INITIAL_PROBE_BYTES: 16 * 1024,
    MAX_PROBE_ATTEMPTS: 3,
    PROBE_TIMEOUT: 10_000,
    fetchGoogleVideo: async (url, options) => {
      requests.push({ url, options })
      return { ok: false, status: 416, statusText: 'fixture' }
    },
  })
  vm.runInContext(`${source.slice(start).replace('export ', '')}\nglobalThis.probe = probeStreamByteRanges`, context)

  const mediaUrl = 'capacitor://localhost/_opentubex_media/fixture'
  await assert.rejects(context.probe(mediaUrl, false), /416 fixture/)
  assert.equal(requests[0].url, mediaUrl)
  assert.equal(requests[0].options.headers.Range, 'bytes=0-16383')

  await assert.rejects(context.probe('https://rr.googlevideo.com/videoplayback?token=fixture', false), /416 fixture/)
  assert.equal(requests[1].url, 'https://rr.googlevideo.com/videoplayback?token=fixture&range=0-16383')
  assert.equal(requests[1].options.headers, undefined)

  // Other platforms' CDNs ignore the parameter, and their streams' headers are registered for the unchanged URL
  const cdnUrl = 'https://cdn.example.test/video.m4s?token=fixture'
  await assert.rejects(context.probe(cdnUrl, false), /416 fixture/)
  assert.equal(requests[2].url, cdnUrl)
  assert.equal(requests[2].options.headers.Range, 'bytes=0-16383')
})

test('iOS does not select an HLS manifest rejected by every probe', async () => {
  const source = await read('src/renderer/helpers/player/ytDlpPlayback.js')
  const start = source.indexOf('async function getExternalYtDlpPlaybackSourceFromYtDlp(')
  const end = source.indexOf('/**\n * @param {YtDlpPlaybackFormat} format', start)
  const context = vm.createContext({
    process: { env: { IS_IOS: true } },
    ytDlp: {
      ytDlpGetPlaybackInfo: async () => ({
        formats: [{ protocol: 'm3u8', url: 'https://example.test/broken.m3u8', manifestUrl: 'https://example.test/broken.m3u8' }],
        hlsManifestUrl: 'https://example.test/broken.m3u8',
        isLive: true,
      })
    },
    parseTwitchVodId: () => null,
    parseTwitchChannelLogin: () => null,
    hasNoVideo: () => false,
    isAudioFormat: () => false,
    isVideoFormat: () => true,
    isExternalProgressiveVideoFormat: () => false,
    convertLegacyFormats: async () => [],
    convertAdaptiveFormats: async () => [],
    getCompatibleAdaptiveFormats: () => [],
    probeYtDlpHlsManifest: async () => false,
    MANIFEST_TYPE_HLS: 'application/x-mpegurl',
  })
  vm.runInContext(`${source.slice(start, end).replaceAll(/^export /gm, '')}\nglobalThis.load = getExternalYtDlpPlaybackSource`, context)
  await assert.rejects(context.load('https://example.test/watch'), /stream URLs could not be accessed/)
})

test('iOS excludes external HLS manifests whose segments cannot use native transport', async () => {
  const source = await read('src/renderer/helpers/ytDlp.js')
  const start = source.indexOf('  async ytDlpGetPlaybackInfo(')
  const end = source.indexOf('  async ytDlpGetRecommendations(', start)
  const manifest = 'https://external.test/master.m3u8'
  const context = vm.createContext({
    isKickUrl,
    isVideoId,
    process: { env: { IS_IOS: true } },
    URL,
    native: {
      info: async () => ({ ytDlp: { version: 'fixture' } }),
      registerMedia: async ({ formats }) => ({ urls: formats.map((_, index) => `capacitor://localhost/_opentubex_media/${index}`) }),
    },
    extract: async () => ({
      manifest_url: manifest,
      formats: [{ protocol: 'm3u8_native', url: manifest, manifest_url: manifest }],
    }),
    playbackSubtitleArguments: () => [],
    playbackClientArguments: () => [],
    extractWithRateLimitFallback,
    isRateLimitedExtraction,
    ytDlpMediaInput,
    EXTERNAL_PLAYBACK_FORMAT_SELECTOR: 'best',
    EXTERNAL_PLAYBACK_INFO_OUTPUT_TEMPLATE: '',
    PLAYBACK_INFO_OUTPUT_TEMPLATE: '',
    parseYtDlpPlaybackInfo: value => value,
    mapPlaybackCaptions: () => ({ captions: [], captionTranslations: [] }),
    getOriginalAudioLanguage,
    mapDownloadSubtitleLanguages,
    mapExternalPlaybackMetadata: () => null,
    mapPlaybackFormat: value => value,
    buildYtDlpStoryboardVtt: () => null,
    loadCreatorAvatarLookup: async () => ({ completeYtDlpCreator: async info => info, getCreatorUrl: () => null, resolveYtDlpCreatorAvatarUrl: async () => null }),
    NO_CREATOR_LOOKUP: { completeYtDlpCreator: async info => info, getCreatorUrl: () => null, resolveYtDlpCreatorAvatarUrl: async () => null },
    appFetch: async () => { throw new Error('Unexpected request') },
    toNonEmptyString: value => typeof value === 'string' && value.length > 0 ? value : null,
    toFiniteNumber: value => Number.isFinite(value) ? value : null,
  })
  vm.runInContext(`globalThis.load = ({${source.slice(start, end)}}).ytDlpGetPlaybackInfo`, context)
  const result = await context.load('https://external.test/watch')
  assert.equal(result.error, undefined, result.error)
  assert.equal(result.hlsManifestUrl, null)
  assert.equal(result.formats.length, 0)
  // Kick's segments allow WebKit's origin, and its main playlists load natively
  const kick = await context.load('https://kick.com/example')
  assert.equal(kick.hlsManifestUrl, manifest)
  assert.equal(kick.formats.length, 1)
})

test('iOS native subtitle registration retains translated and authored track identities', async () => {
  const source = await read('src/renderer/helpers/ytDlp.js')
  const start = source.indexOf('  async ytDlpGetPlaybackInfo(')
  const end = source.indexOf('  async ytDlpGetRecommendations(', start)
  const original = 'https://www.youtube.com/api/timedtext?lang=en'
  const translated = `${original}&tlang=de`
  const headers = { Referer: 'https://example.test/' }
  const registered = []
  const context = vm.createContext({
    isKickUrl,
    isVideoId,
    process: { env: { IS_IOS: true } },
    URL,
    native: {
      info: async () => ({ ytDlp: { version: 'fixture' } }),
      registerMedia: async ({ formats }) => {
        registered.push(...formats)
        return { urls: formats.map((_, index) => `capacitor://localhost/_opentubex_media/${index}`) }
      },
    },
    extract: async () => ({
      requested_subtitles: {
        en: { ext: 'vtt', url: original, name: 'English', http_headers: headers },
        de: { ext: 'vtt', url: translated, name: 'German' },
      },
      subtitles: { en: [{ ext: 'vtt', url: original }] },
      formats: [],
    }),
    playbackSubtitleArguments: () => [],
    playbackClientArguments: () => [],
    extractWithRateLimitFallback,
    isRateLimitedExtraction,
    ytDlpMediaInput,
    EXTERNAL_PLAYBACK_FORMAT_SELECTOR: 'best',
    EXTERNAL_PLAYBACK_INFO_OUTPUT_TEMPLATE: '',
    PLAYBACK_INFO_OUTPUT_TEMPLATE: '',
    parseYtDlpPlaybackInfo: value => value,
    mapPlaybackCaptions,
    getOriginalAudioLanguage,
    mapDownloadSubtitleLanguages,
    mapExternalPlaybackMetadata: () => null,
    mapPlaybackFormat: value => value,
    buildYtDlpStoryboardVtt: () => null,
    loadCreatorAvatarLookup: async () => ({ completeYtDlpCreator: async info => info, getCreatorUrl: () => null, resolveYtDlpCreatorAvatarUrl: async () => null }),
    NO_CREATOR_LOOKUP: { completeYtDlpCreator: async info => info, getCreatorUrl: () => null, resolveYtDlpCreatorAvatarUrl: async () => null },
    appFetch: async () => { throw new Error('Unexpected request') },
    toNonEmptyString: value => typeof value === 'string' && value.length > 0 ? value : null,
    toFiniteNumber: value => Number.isFinite(value) ? value : null,
  })
  vm.runInContext(`globalThis.load = ({${source.slice(start, end)}}).ytDlpGetPlaybackInfo`, context)
  const result = await context.load('https://example.test/watch')
  assert.equal(result.error, undefined, result.error)
  assert.equal(result.captions[0].isAutoGenerated, false)
  assert.equal(result.captionTranslations[0].language, 'de')
  assert.equal(result.captionTranslations[0].originalLanguage, 'en')
  assert.match(result.captionTranslations[0].url, /^capacitor:\/\/localhost\//)
  // The native proxy needs the headers yt-dlp requires for the subtitle
  assert.deepEqual({ ...registered.find(entry => entry.url === original).http_headers }, headers)
})

test('iOS routes YouTube playback formats through the native media bridge', async () => {
  const source = await read('src/renderer/helpers/ytDlp.js')
  const start = source.indexOf('  async ytDlpGetPlaybackInfo(')
  const end = source.indexOf('  async ytDlpGetRecommendations(', start)
  const format = {
    format_id: '140',
    protocol: 'https',
    url: 'https://rr1.googlevideo.com/videoplayback?expire=2000000000',
    http_headers: { 'User-Agent': 'yt-dlp fixture' },
    acodec: 'mp4a.40.2',
    vcodec: 'none',
  }
  const registered = []
  const context = vm.createContext({
    isVideoId,
    process: { env: { IS_IOS: true } },
    URL,
    native: {
      info: async () => ({ ytDlp: { version: 'fixture' } }),
      registerMedia: async ({ formats }) => {
        registered.push(...formats)
        return { urls: formats.map((_, index) => `capacitor://localhost/_opentubex_media/${index}`) }
      },
    },
    extract: async () => ({ formats: [format] }),
    playbackSubtitleArguments: () => [],
    playbackClientArguments: () => [],
    extractWithRateLimitFallback,
    isRateLimitedExtraction,
    ytDlpMediaInput,
    EXTERNAL_PLAYBACK_FORMAT_SELECTOR: 'best',
    EXTERNAL_PLAYBACK_INFO_OUTPUT_TEMPLATE: '',
    PLAYBACK_INFO_OUTPUT_TEMPLATE: '',
    parseYtDlpPlaybackInfo: value => value,
    mapPlaybackCaptions: () => ({ captions: [], captionTranslations: [] }),
    getOriginalAudioLanguage,
    mapDownloadSubtitleLanguages,
    mapExternalPlaybackMetadata: () => null,
    mapPlaybackFormat: value => value,
    buildYtDlpStoryboardVtt: () => null,
    loadCreatorAvatarLookup: async () => ({ completeYtDlpCreator: async info => info, getCreatorUrl: () => null, resolveYtDlpCreatorAvatarUrl: async () => null }),
    NO_CREATOR_LOOKUP: { completeYtDlpCreator: async info => info, getCreatorUrl: () => null, resolveYtDlpCreatorAvatarUrl: async () => null },
    appFetch: async () => { throw new Error('Unexpected request') },
    toNonEmptyString: value => typeof value === 'string' && value.length > 0 ? value : null,
    toFiniteNumber: value => Number.isFinite(value) ? value : null,
  })
  vm.runInContext(`globalThis.load = ({${source.slice(start, end)}}).ytDlpGetPlaybackInfo`, context)
  const result = await context.load('jNQXAC9IVRw')
  assert.equal(result.error, undefined, result.error)
  assert.equal(registered.length, 1)
  assert.equal(registered[0].url, format.url)
  assert.equal(registered[0].http_headers['User-Agent'], 'yt-dlp fixture')
  assert.equal(result.formats[0].url, 'capacitor://localhost/_opentubex_media/0')
})

test('mobile playback retries YouTube extractions that YouTube rate-limited with the fallback clients', async () => {
  const source = await read('src/renderer/helpers/ytDlp.js')
  const start = source.indexOf('  async ytDlpGetPlaybackInfo(')
  const end = source.indexOf('  async ytDlpGetRecommendations(', start)
  const rateLimitWarning = 'WARNING: [youtube] jNQXAC9IVRw: Unable to download webpage: HTTP Error 429: Too Many Requests'
  const format = { format_id: '137', protocol: 'https', url: 'https://rr1.googlevideo.com/videoplayback', vcodec: 'avc1.640028', acodec: 'none' }
  let responses
  const extractions = []
  const context = vm.createContext({
    isVideoId,
    process: { env: {} },
    URL,
    native: { info: async () => ({ ytDlp: { version: 'fixture' } }) },
    extract: async (args, _auth, _external, parse) => {
      extractions.push(args)
      const response = responses.shift()
      if (response instanceof Error) throw response
      return parse(response.stdout, response.stderr)
    },
    playbackSubtitleArguments: () => [],
    playbackClientArguments: () => [],
    extractWithRateLimitFallback,
    isRateLimitedExtraction,
    ytDlpMediaInput,
    EXTERNAL_PLAYBACK_FORMAT_SELECTOR: 'best',
    EXTERNAL_PLAYBACK_INFO_OUTPUT_TEMPLATE: '',
    PLAYBACK_INFO_OUTPUT_TEMPLATE: '',
    parseYtDlpPlaybackInfo: stdout => JSON.parse(stdout),
    mapPlaybackCaptions: () => ({ captions: [], captionTranslations: [] }),
    getOriginalAudioLanguage,
    mapDownloadSubtitleLanguages,
    mapExternalPlaybackMetadata: () => null,
    mapPlaybackFormat: value => value,
    buildYtDlpStoryboardVtt: () => null,
    loadCreatorAvatarLookup: async () => ({ completeYtDlpCreator: async info => info, getCreatorUrl: () => null, resolveYtDlpCreatorAvatarUrl: async () => null }),
    NO_CREATOR_LOOKUP: { completeYtDlpCreator: async info => info, getCreatorUrl: () => null, resolveYtDlpCreatorAvatarUrl: async () => null },
    appFetch: async () => { throw new Error('Unexpected request') },
    toNonEmptyString: value => typeof value === 'string' && value.length > 0 ? value : null,
    toFiniteNumber: value => Number.isFinite(value) ? value : null,
  })
  vm.runInContext(`globalThis.load = ({${source.slice(start, end)}}).ytDlpGetPlaybackInfo`, context)
  const fallbackClients = ['--extractor-args', 'youtube:player_client=web_embedded,ios_producer']
  const usesFallbackClients = args => args.join('\n').includes(fallbackClients.join('\n'))

  // --ignore-no-formats-error turns the rate limit into an extraction without formats
  responses = [
    { stdout: JSON.stringify({ formats: [{ format_id: 'sb0', protocol: 'mhtml' }] }), stderr: `${rateLimitWarning}\nWARNING: No video formats found!` },
    { stdout: JSON.stringify({ formats: [format] }), stderr: rateLimitWarning },
  ]
  let result = await context.load('jNQXAC9IVRw')
  assert.equal(result.error, undefined, result.error)
  assert.equal(result.rateLimitFallback, true)
  assert.deepEqual(result.formats.map(entry => entry.format_id), ['137'])
  assert.deepEqual(extractions.map(usesFallbackClients), [false, true])

  // A failed fallback is reported as such, so the player does not retry it
  extractions.length = 0
  responses = [new Error(`${rateLimitWarning}\nERROR: [youtube] jNQXAC9IVRw: Requested format is not available`), new Error('ERROR: fallback failed')]
  result = await context.load('jNQXAC9IVRw')
  assert.equal(result.error, 'ERROR: fallback failed')
  assert.equal(result.rateLimitFallback, true)
  assert.deepEqual(extractions.map(usesFallbackClients), [false, true])

  // Formats from the default clients play despite a rate-limited webpage request
  extractions.length = 0
  responses = [{ stdout: JSON.stringify({ formats: [format] }), stderr: rateLimitWarning }]
  result = await context.load('jNQXAC9IVRw')
  assert.equal(result.rateLimitFallback, false)
  assert.equal(extractions.length, 1)

  // Other failures keep their error without another extraction
  extractions.length = 0
  responses = [new Error('ERROR: [youtube] jNQXAC9IVRw: Video unavailable')]
  result = await context.load('jNQXAC9IVRw')
  assert.equal(result.error, 'ERROR: [youtube] jNQXAC9IVRw: Video unavailable')
  assert.equal(result.rateLimitFallback, undefined)
  assert.equal(extractions.length, 1)
})
