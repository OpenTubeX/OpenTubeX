// Records what the shared JavaScript does with made-up input, for the unit tests
// of the native player's Kotlin code (android/app/src/nativeUiTest). Run it
// again after a change of the player code it imports:
//   node _scripts/android/playerTestVectors.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { mock } from 'node:test'
import vm from 'node:vm'
import * as protos from 'googlevideo/protos'
import { CompositeBuffer, UmpReader, UmpWriter } from 'googlevideo/ump'
import * as utils from 'googlevideo/utils'
import { isAttestedPoToken } from '../../src/main/attestedPoToken.js'
import { validateAbRepeatRange } from '../../src/renderer/helpers/player/abRepeat.js'
import { getAutoQualityFallback } from '../../src/renderer/helpers/player/autoQuality.js'
import { getChapterNavigationTarget } from '../../src/renderer/helpers/player/chapterNavigation.js'
import * as googleVideoFallback from '../../src/renderer/helpers/player/googleVideoFallback.js'
import { preferOriginalHlsAudio } from '../../src/renderer/helpers/player/hlsAudioTracks.js'
import { findLegacyFormatForQuality } from '../../src/renderer/helpers/player/legacyFormats.js'
import { getActiveAudioLoudnessDb, getLoudnessNormalizationGain } from '../../src/renderer/helpers/player/loudnessNormalization.js'
import { getAutoQualityMaxPixels } from '../../src/renderer/helpers/player/networkQualityLimit.js'
import * as protocol from '../../src/renderer/helpers/player/sabrProtocol.js'
import { getListedSeekHistoryEntries, recordSeekHistoryJump, stepSeekHistoryBack, stepSeekHistoryForward } from '../../src/renderer/helpers/player/seekHistory.js'
import { chooseStartVariant } from '../../src/renderer/helpers/player/startQuality.js'
import {
  chooseAutoVariantsWithDisabled, getCodecPrefixes, getFallbackCodecPrefixes, preferredVideoDecodingAttributes,
} from '../../src/renderer/helpers/player/videoCodecPreference.js'
import { getDashQualityFromDimensions } from '../../src/renderer/helpers/player/videoQuality.js'
import { sleep } from '../../src/sharedUtils.js'
import { hasTwitchAd, stripTrailingTwitchAds } from '../../src/twitchLiveAds.js'
import { getMediaNotificationActions, layoutMediaNotificationButtons } from '../../src/renderer/helpers/mediaNotificationButtons.js'

const OUTPUT = new URL('../../android/app/src/nativeUiTest/resources/', import.meta.url)
const hex = bytes => Buffer.from(bytes).toString('hex')

// The transport is written for a bundler, so it is loaded like in tests/unit/sabr-transport.test.mjs.
const transportSource = (await readFile(new URL('../../src/renderer/helpers/player/SabrSchemePlugin.js', import.meta.url), 'utf8'))
  .replace(/^import [\s\S]*? from ['"][^'"]+['"]\n/gm, '').replaceAll('export function ', 'function ')

class Operation {
  constructor(promise, abort = async () => {}) { this.promise = promise; this.abort = abort }
  static completed(value) { return new Operation(Promise.resolve(value)) }
  finally(callback) { this.promise.then(callback, callback) }
}
class ShakaError extends Error {
  static Severity = { RECOVERABLE: 1, CRITICAL: 2 }
  static Category = { NETWORK: 1 }
  static Code = { OPERATION_ABORTED: 7001, BAD_HTTP_STATUS: 1001, HTTP_ERROR: 1002, TIMEOUT: 1003 }
  constructor(severity, category, code, ...data) { super(String(code)); this.code = code; this.severity = severity; this.data = data }
}
const ERROR_NAMES = { 7001: 'aborted', 1001: 'status', 1002: 'failed', 1003: 'timeout' }

const AUDIO = { itag: 140, lastModified: '1700000000000123' }
const VIDEO = { itag: 137, lastModified: '1700000000000456', xtags: 'a-b-c' }
const CAPTION = { itag: 387, lastModified: '0' }
const formatId = ({ itag, lastModified = '0', xtags = '' }) => `${itag}-${lastModified}-${xtags}`
const SESSION = {
  url: 'https://example.test/videoplayback?id=1&sabr=1',
  poToken: 'cG90b2tlbi1fMQ',
  ustreamerConfig: 'Q29uZmlnKy8=',
  clientInfo: { clientName: 1, clientVersion: '2.20261224.00.00', osName: 'X11', osVersion: '1' },
}
/** More than 120 characters, which tells that BotGuard did not trust the attestation. */
const UNATTESTED_TOKEN = 'dW5hdHRlc3RlZA'.repeat(10)

/** @param {[number, Uint8Array][]} parts */
function ump(parts) {
  const buffer = new CompositeBuffer([])
  const writer = new UmpWriter(buffer)
  for (const [type, data] of parts) writer.write(type, data)
  return utils.concatenateChunks(buffer.chunks)
}
const { UMPPartId } = protos
const policy = (value) => [UMPPartId.NEXT_REQUEST_POLICY, protos.NextRequestPolicy.encode(value).finish()]
const protection = status => [UMPPartId.STREAM_PROTECTION_STATUS, protos.StreamProtectionStatus.encode({ status }).finish()]
const context = value => [UMPPartId.SABR_CONTEXT_UPDATE, protos.SabrContextUpdate.encode(value).finish()]
/** The parts of a segment, whose header ID takes one or two bytes. */
function media(data, header = {}) {
  const headerId = header.headerId ?? 1
  const id = headerId < 128 ? [headerId] : [0x80 | (headerId & 0x3f), headerId >> 6]
  const half = data.length >> 1
  return [
    [UMPPartId.MEDIA_HEADER, protos.MediaHeader.encode({
      headerId, formatId: AUDIO, segmentNum: 1, startMs: '0', segmentLengthBytes: String(data.length), ...header,
    }).finish()],
    [UMPPartId.MEDIA, Uint8Array.of(...id, ...data.slice(0, half))],
    [UMPPartId.MEDIA, Uint8Array.of(...id, ...data.slice(half))],
    [UMPPartId.MEDIA_END, Uint8Array.of(...id)],
  ]
}

/** Runs one or more requests against scripted responses, and records everything the transport does. */
async function record(name, { requests, responses, tokens = null, buffered = 0, rate = 1 }) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 })
  const sent = []
  const events = []
  const at = () => Date.now()
  let isActive = false
  const answer = async (url, init) => {
    isActive = true
    const index = sent.length
    sent.push({ atMs: at(), url, body: hex(init.body) })
    const response = typeof responses === 'function' ? responses(index, at()) : responses[Math.min(index, responses.length - 1)]
    if (response.error) throw new TypeError(response.error)
    const chunks = [...response.chunks]
    return {
      status: response.status ?? 200,
      ok: (response.status ?? 200) < 300,
      headers: { has: () => false },
      body: {
        getReader: () => ({
          read: async () => {
            isActive = true
            return chunks.length > 0 ? { done: false, value: chunks.shift() } : { done: true }
          }
        })
      },
    }
  }
  const { createSabrTransport } = vm.runInNewContext(`${transportSource}\n({ createSabrTransport })`, {
    ...utils,
    ...protos,
    ...protocol,
    ...googleVideoFallback,
    CompositeBuffer,
    UmpReader,
    isAttestedPoToken,
    shaka: { util: { AbortableOperation: Operation, Error: ShakaError }, net: { NetworkingEngine: {} } },
    fetch: answer,
    process: { env: {} },
    disableDirectPlayer: () => {},
    console: { ...console, warn() {}, error() {} },
    URL,
    AbortController,
    Date,
    setTimeout,
    clearTimeout,
    sleep,
  })
  const pendingTokens = [...tokens ?? []]
  const transport = createSabrTransport({
    ...SESSION,
    scheme: 'sabr1',
    mintPoToken: tokens && (async () => {
      const token = pendingTokens.shift()
      if (token?.delayMs) await new Promise(resolve => setTimeout(resolve, token.delayMs))
      return token?.token
    }),
  }, uri => requests.find(request => request.uri === uri).context)
  transport.onBackoffRequested(({ backoffMs }) => events.push({ atMs: at(), backoffMs }))
  transport.onReloadOnce((context, reason) => events.push({
    atMs: at(), reload: context?.reloadPlaybackParams?.token ?? '', mediaWithheld: reason?.mediaWithheld === true,
  }))
  transport.onAttestationFailed(() => events.push({ atMs: at(), attestationFailed: true }))

  const results = []
  for (const request of requests) {
    request.context = {
      audioFormatId: AUDIO,
      videoFormatId: VIDEO,
      bufferedRanges: [],
      drcEnabled: false,
      enableVoiceBoost: false,
      bandwidthEstimate: 2345678,
      playbackRate: rate,
      width: 1280,
      height: 720,
      ...request.context,
      getBufferedAheadSeconds: () => Math.max(0, buffered - at() / 1000),
      getPlaybackRate: () => rate,
    }
    const operation = transport.request(request.uri, { uris: [request.uri], retryParameters: { timeout: request.timeoutMs ?? 60_000 } }, 1)
    const count = results.length
    operation.promise.then(
      ({ data }) => results.push({ atMs: at(), data: hex(data) }),
      error => results.push({ atMs: at(), error: ERROR_NAMES[error.code], recoverable: error.severity === ShakaError.Severity.RECOVERABLE }))
    for (let ticks = 0; results.length === count; ticks++) {
      if (ticks > 200_000) throw new Error(`${name} does not end`)
      // Time only goes on once the transport waits for it.
      for (let idleTurns = 0; idleTurns < 400 && results.length === count; idleTurns++) {
        await null
        if (isActive) idleTurns = 0
        isActive = false
      }
      if (results.length === count) mock.timers.tick(1)
    }
  }
  transport.cleanup()
  mock.timers.reset()
  return {
    name,
    tokens,
    bufferedSeconds: buffered,
    playbackRate: rate,
    responses: sent.map((_, index) => {
      const response = typeof responses === 'function' ? responses(index, sent[index].atMs) : responses[Math.min(index, responses.length - 1)]
      return { status: response.status ?? 200, error: response.error ?? null, chunks: (response.chunks ?? []).map(hex) }
    }),
    requests: requests.map(({ uri, context, timeoutMs = 60_000 }) => {
      const url = new URL(uri)
      const parameter = key => url.searchParams.get(key)
      return {
        kind: { audio: 'AUDIO', video: 'VIDEO', text: 'TEXT', live: 'LIVE_HEAD' }[url.pathname],
        format: parameter('formatId'),
        isInit: url.searchParams.has('init'),
        sequenceNumber: parameter('sq') === null ? null : Number(parameter('sq')),
        startTimeMs: Number(parameter('startTimeMs') ?? 0),
        resolution: parameter('resolution') === null ? null : Number(parameter('resolution')),
        targetDurationMs: parameter('targetDurationMs') === null ? null : Number(parameter('targetDurationMs')),
        timeoutMs,
        audioFormat: formatId(context.audioFormatId),
        videoFormat: formatId(context.videoFormatId),
        captionFormat: context.captionFormatId ? formatId(context.captionFormatId) : null,
        drc: context.drcEnabled,
        voiceBoost: context.enableVoiceBoost,
        ranges: context.bufferedRanges.map(range => ({
          format: formatId(range.formatId),
          startMs: Number(range.startTimeMs),
          durationMs: Number(range.durationMs),
          start: range.startSegmentIndex,
          end: range.endSegmentIndex,
          everything: range.timeRange !== undefined,
        })),
      }
    }),
    sent,
    events,
    results,
  }
}

const split = (bytes, size) => Array.from({ length: Math.ceil(bytes.length / size) }, (_, index) => bytes.slice(index * size, (index + 1) * size))
const respond = (parts, size) => ({ chunks: size ? split(ump(parts), size) : [ump(parts)] })
const audioUri = (query = 'sq=1&startTimeMs=0') => `sabr1:audio?formatId=${encodeURIComponent(formatId(AUDIO))}&${query}`
const videoUri = (query = 'sq=1&startTimeMs=0') => `sabr1:video?formatId=${encodeURIComponent(formatId(VIDEO))}&resolution=1080&${query}`
const everything = formatId => ({
  formatId,
  durationMs: utils.MAX_INT32_VALUE,
  startTimeMs: '0',
  startSegmentIndex: 2147483647,
  endSegmentIndex: 2147483647,
  timeRange: { durationTicks: utils.MAX_INT32_VALUE, startTicks: '0', timescale: 1000 },
})
const DATA = Uint8Array.from({ length: 300 }, (_, index) => index * 7)
const cuepoints = (...identifiers) => [UMPPartId.CUEPOINT_LIST, protos.CuepointList.encode({
  ssapInfos: identifiers.map((identifier, index) => ({
    cuepoint: { identifier, totalDurationSec: 15.02, playheadTimeSec: index + 0.25 },
    timeRange: { startTicks: String(900000 * (index + 1)), durationTicks: '1', timescale: 90000 },
  })),
}).finish()]
const liveMetadata = [UMPPartId.LIVE_METADATA, protos.SabrLiveMetadata.encode({
  headSequenceNumber: '1000',
  headTimeMs: '5000000',
  minSeekableTimeTicks: '405000000',
  minSeekableTimescale: 90000,
  maxSeekableTimeTicks: '4980000',
  maxSeekableTimescale: 1000,
}).finish()]

const sessions = [
  await record('a segment in one response', { requests: [{ uri: audioUri() }], responses: [respond(media(DATA))] }),
  await record('a segment that arrives in small pieces', {
    requests: [{ uri: audioUri(), context: { bufferedRanges: [], drcEnabled: true } }],
    responses: [respond([protection(1), policy({ backoffTimeMs: 0, playbackCookie: Uint8Array.of(1, 2, 3) }), ...media(DATA, { headerId: 130 })], 7)],
  }),
  await record('buffered ranges and the cookie of the session', {
    requests: [
      { uri: audioUri('init') },
      { uri: videoUri('init') },
      {
        uri: videoUri('sq=3&startTimeMs=8367'),
        context: { bufferedRanges: [everything(AUDIO), { formatId: VIDEO, startTimeMs: '0', durationMs: '8367', startSegmentIndex: 0, endSegmentIndex: 2 }] },
      },
      { uri: audioUri('sq=2&startTimeMs=9985'), context: { enableVoiceBoost: true, bufferedRanges: [everything(VIDEO)] } },
    ],
    responses: [
      respond([policy({ playbackCookie: Uint8Array.of(9, 8) }), ...media(DATA, { isInitializationSegment: true })]),
      respond(media(DATA, { formatId: VIDEO, isInitializationSegment: true })),
      respond(media(DATA, { formatId: VIDEO, segmentNum: 3 })),
      respond(media(DATA, { segmentNum: 2 })),
    ],
  }),
  await record('omitted zero fields and an unknown length', {
    requests: [{ uri: 'sabr1:audio?formatId=140-0-&sq=0' }],
    responses: [respond([
      [UMPPartId.MEDIA_HEADER, protos.MediaHeader.encode({ formatId: { itag: 140 } }).finish()],
      [UMPPartId.MEDIA, Uint8Array.of(0, 1, 2, 3)],
      [UMPPartId.MEDIA_END, Uint8Array.of(0)],
    ])],
  }),
  await record('another format and an initialization segment before the wanted one', {
    requests: [{ uri: audioUri() }],
    responses: [respond([
      ...media([5, 5], { headerId: 1, formatId: VIDEO }),
      ...media([6, 6], { headerId: 2, isInitializationSegment: true }),
      ...media([7, 7], { headerId: 3 }),
    ])],
  }),
  await record('a redirect', {
    requests: [{ uri: audioUri() }, { uri: audioUri('sq=2&startTimeMs=5000') }],
    responses: [
      respond([[UMPPartId.SABR_REDIRECT, protos.SabrRedirect.encode({ url: 'https://redirected.test/videoplayback?a=b' }).finish()]]),
      respond(media(DATA)),
      respond(media(DATA, { segmentNum: 2 })),
    ],
  }),
  await record('contexts that are kept, activated, stopped and discarded', {
    requests: [{ uri: audioUri() }],
    responses: [
      respond([context({ type: 1, value: Uint8Array.of(42), sendByDefault: false, writePolicy: 1 }), context({ type: 7, value: Uint8Array.of(1, 1), sendByDefault: true })]),
      respond([context({ type: 1, value: Uint8Array.of(99), sendByDefault: true, writePolicy: 2 })]),
      respond([context({ type: 3, value: Uint8Array.of(3), sendByDefault: true }), [UMPPartId.SABR_CONTEXT_SENDING_POLICY,
        protos.SabrContextSendingPolicy.encode({ startPolicy: [], stopPolicy: [7], discardPolicy: [1] }).finish()]]),
      respond(media(DATA)),
    ],
  }),
  await record('a context that changes nothing', {
    requests: [{ uri: audioUri() }],
    responses: [respond([context({ type: 1, value: Uint8Array.of(42), sendByDefault: true })])],
  }),
  await record('contexts without end', {
    requests: [{ uri: audioUri() }],
    responses: index => respond([context({ type: 1, value: Uint8Array.of(index), sendByDefault: true })]),
  }),
  await record('a backoff before the first media', {
    requests: [{ uri: audioUri() }],
    responses: [respond([policy({ backoffTimeMs: 1500, playbackCookie: Uint8Array.of(4) })]), respond([policy({ backoffTimeMs: 700 })]), respond(media(DATA))],
  }),
  await record('a backoff that the buffer outlasts, and one that it does not', {
    buffered: 6,
    rate: 2,
    requests: [{ uri: audioUri() }, { uri: audioUri('sq=2&startTimeMs=5000') }, { uri: audioUri('sq=3&startTimeMs=10000') }],
    responses: [
      respond(media(DATA)), respond([policy({ backoffTimeMs: 1000 })]), respond(media(DATA, { segmentNum: 2 })),
      respond([policy({ backoffTimeMs: 4000 })]), respond(media(DATA, { segmentNum: 3 })),
    ],
  }),
  await record('a retry policy without any fields', { requests: [{ uri: audioUri() }], responses: [respond([[UMPPartId.NEXT_REQUEST_POLICY, new Uint8Array()]]), respond(media(DATA))] }),
  await record('backoffs without media ask for a reload', { requests: [{ uri: videoUri() }], responses: [respond([policy({ backoffTimeMs: 9000 })])] }),
  await record('short backoffs without media ask for a reload', { requests: [{ uri: videoUri() }], responses: [respond([policy({ backoffTimeMs: 300 })])] }),
  await record('captions that keep backing off skip their segment', {
    requests: [{
      uri: `sabr1:text?formatId=${formatId(CAPTION)}&sq=5&startTimeMs=27500&targetDurationMs=5000`,
      context: { captionFormatId: CAPTION, bufferedRanges: [everything(AUDIO), everything(VIDEO)] },
    }],
    responses: [respond([policy({ backoffTimeMs: 300 })])],
  }),
  await record('withheld media asks for a reload once the buffer runs low', {
    buffered: 60,
    requests: [{ uri: audioUri() }, { uri: audioUri('sq=2&startTimeMs=5000') }],
    responses: index => index === 0 ? respond(media(DATA)) : respond([protection(2), policy({ backoffTimeMs: 2000 })]),
  }),
  await record('an attested token gets withheld media', {
    buffered: 60,
    tokens: [{ token: UNATTESTED_TOKEN }, { token: 'YXR0ZXN0ZWQ', delayMs: 20_500 }],
    requests: [{ uri: audioUri() }, { uri: audioUri('sq=2&startTimeMs=5000') }],
    responses: (index, now) => index === 0
      ? respond(media(DATA))
      : now < 20_000 ? respond([protection(2), policy({ backoffTimeMs: 2000 })]) : respond(media(DATA, { segmentNum: 2 })),
  }),
  await record('tokens that never get the session attested', {
    buffered: 600,
    tokens: Array.from({ length: 12 }, (_, index) => ({ token: UNATTESTED_TOKEN + 'AAAA'.repeat(index) })),
    requests: Array.from({ length: 13 }, (_, index) => ({ uri: audioUri(`sq=${index + 1}&startTimeMs=${index * 5000}`) })),
    responses: index => respond([protection(2), ...media(DATA, { segmentNum: index + 1 })]),
  }),
  await record('a request that never ends', { requests: [{ uri: audioUri(), timeoutMs: 12_000 }], responses: [respond([policy({ backoffTimeMs: 11_000 })])] }),
  await record('a required token', { requests: [{ uri: audioUri() }], responses: [respond([protection(3)])] }),
  await record('a server error with a retry policy', {
    requests: [{ uri: audioUri() }],
    responses: [respond([policy({ backoffTimeMs: 5000 }), [UMPPartId.SABR_ERROR, protos.SabrError.encode({ type: 'sabr.no_media', code: 5 }).finish()]])],
  }),
  await record('HTTP 403 with media', { requests: [{ uri: audioUri() }], responses: [{ ...respond(media(DATA)), status: 403 }] }),
  await record('HTTP 503', { requests: [{ uri: audioUri() }], responses: [{ ...respond([]), status: 503 }] }),
  await record('a lost connection', { requests: [{ uri: audioUri() }], responses: [{ error: 'Failed to fetch' }] }),
  await record('a segment with the wrong length', { requests: [{ uri: audioUri() }], responses: [respond(media(DATA, { segmentLengthBytes: '301' }))] }),
  await record('a segment without its end', { requests: [{ uri: audioUri() }], responses: [respond([...media(DATA).slice(0, 3), policy({ backoffTimeMs: 3000 })])] }),
  await record('an empty response', { requests: [{ uri: audioUri() }], responses: [respond([])] }),
  await record('a reload that YouTube requests', {
    requests: [{ uri: audioUri() }, { uri: audioUri('sq=2') }],
    responses: [respond([[UMPPartId.RELOAD_PLAYER_RESPONSE, protos.ReloadPlaybackContext.encode({ reloadPlaybackParams: { token: 'reload-token' } }).finish()]])],
  }),
  await record('ad breaks are reported in later requests', {
    requests: [{ uri: audioUri() }, { uri: audioUri('sq=2&startTimeMs=5000') }],
    responses: [
      respond([cuepoints('first', 'second'), ...media(DATA)]),
      respond([cuepoints(...Array.from({ length: 8 }, (_, index) => `break ${index}`)), policy({ backoffTimeMs: 0 })]),
      respond(media(DATA, { segmentNum: 2 })),
    ],
  }),
  await record('a live segment that is not out yet', {
    requests: [{ uri: audioUri('targetDurationMs=5000&startTimeMs=7500&sq=1') }],
    responses: (_, now) => now >= 2000 ? respond(media(DATA, { segmentNum: 900, startMs: '4500000' })) : respond([policy({ targetAudioReadaheadMs: 15000 })]),
  }),
  await record('live segments answered with their neighbors', {
    requests: [
      { uri: audioUri('targetDurationMs=5000&startTimeMs=4502500&sq=900') },
      { uri: audioUri('targetDurationMs=5000&startTimeMs=4507500&sq=901') },
    ],
    responses: [
      respond(media(DATA, { segmentNum: 895, startMs: '4501000' })),
      respond(media(DATA, { segmentNum: 895, startMs: '4501000' })),
      respond(media(DATA, { segmentNum: 898, startMs: '4506500' })),
      respond(media(DATA, { segmentNum: 897, startMs: '4504200' })),
      respond(media(DATA, { segmentNum: 896, startMs: '4502800' })),
    ],
  }),
  await record('the live head', {
    requests: [{
      context: { bandwidthEstimate: 0 },
      uri: `sabr1:live?formatId=${formatId(AUDIO)}&videoFormatId=${encodeURIComponent(formatId(VIDEO))}`,
    }],
    responses: [respond([protection(1), liveMetadata, ...media(DATA)])],
  }),
]

function getUmpVectors() {
  return [0, 1, 127, 128, 129, 300, 16383, 16384, 70000, 2097151, 2097152, 9999999, 268435455, 268435456, 4294967295].map(value => {
    const buffer = new CompositeBuffer([])
    new UmpWriter(buffer).writeVarInt(value)
    return { value, bytes: hex(utils.concatenateChunks(buffer.chunks)) }
  })
}

/** [itag, codecs, width, height, frame rate, bitrate, HDR], as YouTube lists the formats of a 4K video. */
const FORMATS = [
  ['315', 'vp9', 3840, 2160, 60, 26529656, 'SDR'], ['401', 'av01.0.13M.08', 3840, 2160, 60, 14778824, 'SDR'],
  ['308', 'vp9', 2560, 1440, 60, 13188954, 'SDR'], ['400', 'av01.0.12M.08', 2560, 1440, 60, 7029953, 'SDR'],
  ['299', 'avc1.64002A', 1920, 1080, 60, 6731967, 'SDR'], ['303', 'vp9', 1920, 1080, 60, 5117752, 'SDR'],
  ['399', 'av01.0.09M.08', 1920, 1080, 60, 3356214, 'SDR'], ['298', 'avc1.4D4020', 1280, 720, 60, 3489032, 'SDR'],
  ['302', 'vp9', 1280, 720, 60, 2844991, 'SDR'], ['398', 'av01.0.08M.08', 1280, 720, 60, 1752178, 'SDR'],
  ['135', 'avc1.4D401F', 854, 480, 30, 1129343, 'SDR'], ['244', 'vp9', 854, 480, 30, 876478, 'SDR'],
  ['397', 'av01.0.04M.08', 854, 480, 30, 636127, 'SDR'], ['134', 'avc1.4D401E', 640, 360, 30, 648111, 'SDR'],
  ['243', 'vp9', 640, 360, 30, 506268, 'SDR'], ['396', 'av01.0.01M.08', 640, 360, 30, 366327, 'SDR'],
  ['160', 'avc1.4D400C', 256, 144, 30, 111324, 'SDR'], ['278', 'vp9', 256, 144, 30, 105718, 'SDR'],
]
const FORMAT_SETS = {
  all: FORMATS,
  withoutAv1: FORMATS.filter(([, codecs]) => !codecs.startsWith('av01')),
  av1OnlyOnce: FORMATS.filter(([itag, codecs]) => !codecs.startsWith('av01') || itag === '397'),
  portrait: FORMATS.map(([itag, codecs, width, height, ...rest]) => [itag, codecs, height, width, ...rest]),
  ultrawide: FORMATS.map(([itag, codecs, width, , ...rest]) => [itag, codecs, width, Math.round(width / 2.4), ...rest]),
}
const DEVICES = {
  everything: () => ({ powerEfficient: true, smooth: true }),
  withoutAv1Hardware: codecs => ({ powerEfficient: !codecs.startsWith('av01'), smooth: true }),
  h264Hardware: (codecs, width) => ({ powerEfficient: codecs.startsWith('avc1'), smooth: width <= 1920 }),
  software: (_, width) => ({ powerEfficient: false, smooth: width <= 1280 }),
}

function getQualityVectors() {
  const vectors = []
  for (const [set, formats] of Object.entries(FORMAT_SETS)) {
    for (const [device, decoding] of Object.entries(DEVICES)) {
      for (const [preferred, fallback] of [['auto', 'auto'], ['av1', 'auto'], ['h264', 'auto'], ['h264', 'vp9'], ['vp9', 'av1'], ['av1', 'h264']]) {
        for (const disabled of [[], ['299', '303'], formats.filter(([, codecs]) => codecs.startsWith('avc1')).map(([itag]) => itag)]) {
          const variants = formats.map(([itag, codecs, width, height, frameRate, bandwidth, hdr]) => ({
            video: { id: itag, codecs, width, height, frameRate, bandwidth, hdr },
            audio: { id: 'audio', bandwidth: 128000 },
            bandwidth,
            decodingInfos: [decoding(codecs, width)],
            disabledUntilTime: disabled.includes(itag) ? 1 : 0,
            allowedByApplication: true,
            allowedByKeySystem: true,
          }))
          const auto = chooseAutoVariantsWithDisabled(
            variants.filter(variant => variant.disabledUntilTime === 0), variants, getCodecPrefixes(preferred),
            getFallbackCodecPrefixes(preferred, fallback), preferredVideoDecodingAttributes)
          vectors.push({
            set,
            device,
            preferred,
            fallback,
            disabled,
            auto: auto.map(variant => variant.video.id),
            start: Object.fromEntries([2160, 1080, 720, 480, 240, 100].map(quality => [quality, chooseStartVariant(auto, quality)?.video.id])),
          })
        }
      }
    }
  }
  return {
    formats: Object.fromEntries(Object.entries(FORMAT_SETS).map(([name, formats]) => [name, formats.map(
      ([id, codecs, width, height, frameRate, bitrate]) => ({ id, codecs, width, height, frameRate, bitrate }))])),
    devices: Object.fromEntries(Object.entries(DEVICES).map(([device, decoding]) => [device, Object.fromEntries(
      Object.values(FORMAT_SETS).flat().map(([, codecs, width]) => [`${codecs} ${width}`, decoding(codecs, width)]))])),
    vectors,
  }
}

function getSeekHistoryVectors() {
  let history = { entries: [], index: 0 }
  let now = 1000
  // The last value of each step tells whether the viewer stayed at the place they leave.
  const steps = [['jump', 10, true], ['jump', 100, false], ['jump', 12, false], ['back', 300, false], ['back', 100, false], ['forward', 13, false],
    ['jump', 500, true], ['back', 40, false], ['back', 41, true], ['back', 42, false], ['forward', 43, false], ['jump', 44, false], ['forward', 1, false],
    ...Array.from({ length: 55 }, (_, index) => ['jump', index * 20, index % 3 === 0])]
  return steps.map(([action, position, stayed]) => {
    now += 1000
    let target = null
    if (action === 'jump') history = recordSeekHistoryJump(history, position, stayed, now)
    else {
      const step = action === 'back' ? stepSeekHistoryBack(history, position, stayed, now) : stepSeekHistoryForward(history, position, stayed, now)
      if (step) ({ history, target } = step)
    }
    return {
      action,
      position,
      stayed,
      now,
      target,
      index: history.index,
      entries: history.entries.map(({ position, leftAt, stayed }) => ({ position, leftAt, stayed })),
      listed: getListedSeekHistoryEntries(history).map(entry => entry.position),
    }
  })
}

const HLS_MASTER = [
  '#EXTM3U',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="233",URI="https://a.test/dub",NAME="Deutsch, dubbed",LANGUAGE="de",DEFAULT=YES,YT-EXT-AUDIO-CONTENT-ID="de.10"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="233",URI="https://a.test/original",NAME="English original",LANGUAGE="en",DEFAULT=NO,YT-EXT-AUDIO-CONTENT-ID="en.4"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="234",URI="https://a.test/other",NAME="English",DEFAULT=YES',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="vtt",NAME="English",URI="https://a.test/vtt"',
  '#EXT-X-STREAM-INF:BANDWIDTH=1000,AUDIO="233"',
  'https://a.test/video',
].join('\n')

const TWITCH_LIVE = '#EXTM3U\n#EXTINF:2.000,live\nhttps://a.test/1.ts\n#EXTINF:2.000,live\nhttps://a.test/2.ts\n'
const TWITCH_AD = '#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad"\n#EXTINF:2.000,Advertiser\nhttps://a.test/ad.ts\n'
const TWITCH_PLAYLISTS = [
  TWITCH_LIVE, TWITCH_LIVE + TWITCH_AD, `#EXTM3U\n${TWITCH_AD}`, `#EXTM3U\n${TWITCH_AD}#EXTINF:2.000,live\nhttps://a.test/3.ts\n`,
  `${TWITCH_LIVE}#EXTINF:2.000,Advertiser\nhttps://a.test/ad.ts`, `${TWITCH_LIVE}#EXT-X-CUE-OUT:30\n`,
]

const streamUrl = host => `https://${host}.googlevideo.com/videoplayback?expire=1&mn=sn-dead-1%2Csn-backup-2&fvip=4&itag=251`
const FALLBACK_URLS = [
  streamUrl('rr10---sn-dead-1'), streamUrl('rr4---sn-backup-2'), 'https://rr1---sn-a.googlevideo.com/videoplayback?itag=251',
  'https://example.com/videoplayback?mn=sn-a,sn-b&fvip=1',
  'https://rr3---sn-dead-1.googlevideo.com/videoplayback/id/1/mn/sn-dead-1,sn-backup-2/fvip/3/playlist/index.m3u8/begin/0/file/seg.ts',
  'https://rr3---sn-a.googlevideo.com/videoplayback/mn/sn-a%2csn-b/fvip/3', 'https://rr3---sn-a.googlevideo.com/videoplayback/mn/%E0%A4%A/fvip/3',
  'https://rr3---sn-a.googlevideo.com/videoplayback?mn=sn-a,evil.test&fvip=3',
]

const rules = {
  umpNumbers: getUmpVectors(),
  qualities: [[1920, 1080], [3840, 2160], [2560, 1080], [1080, 1920], [854, 480], [640, 480], [1920, 800], [608, 1080], [1080, 1080], [256, 144]]
    .map(([width, height]) => ({ width, height, quality: getDashQualityFromDimensions(width, height) })),
  maxPixels: [144, 240, 360, 480, 720, 1080, 1440, 2160].map(limit => ({ limit, pixels: getAutoQualityMaxPixels(String(limit)) })),
  autoFallbacks: [[1080, 1], [360, 3], [800, 1], [100, 1], [2160, 1]].map(([width, ratio]) => ({
    shortSide: width * ratio, quality: Number(getAutoQualityFallback({ width, height: 4000 }, ratio)),
  })),
  videoStreams: getQualityVectors(),
  legacyFormats: [[[640, 360], [1280, 720]], [[360, 640], [720, 1280]], [[null, 480], [null, null], [null, 720]], [[null, null]]].flatMap(sizes =>
    [1080, 720, 480, 360, 100].map(quality => {
      const formats = sizes.map(([width, height], index) => ({ width, height, bitrate: 1000 + index, index }))
      return { sizes, quality, index: findLegacyFormatForQuality(formats, quality).index }
    })),
  loudness: [null, -3, 0, 6.5, 20].map(db => ({ db, gain: getLoudnessNormalizationGain(db) })),
  formatLoudness: ['251-en.4', '140-en.4', '999-de.3', '999'].map(id => ({
    id, db: getActiveAudioLoudnessDb({ '251-en.4': 1.5, 'en.4': 2.5, '': 3.5 }, id) ?? null,
  })),
  fallbackUrls: FALLBACK_URLS.map(url => ({ url, fallback: googleVideoFallback.getGoogleVideoFallbackUrl(url) })),
  hlsMaster: { input: HLS_MASTER, output: preferOriginalHlsAudio(HLS_MASTER) },
  twitchPlaylists: TWITCH_PLAYLISTS.map(input => ({ input, hasAd: hasTwitchAd(input), output: stripTrailingTwitchAds(input) })),
  abRanges: [[null, null], [1, null], [null, 5], [1, 5], [5, 5], [6, 5], [-1, 5], [1, 100], [1, 101]].map(([start, end]) => ({
    start, end, problem: validateAbRepeatRange(start, end, 100),
  })),
  seekHistory: getSeekHistoryVectors(),
  chapterTargets: ['next', 'previous', 'restart'].flatMap(action => [0, 9.9995, 11, 14, 29, 30, 100].map(position => ({
    action, position, target: getChapterNavigationTarget([{ startSeconds: 0 }, { startSeconds: 10 }, { startSeconds: 30 }], position, action),
  }))),
  mediaButtons: [
    [['seekbackward', 'seekforward', 'mark'], ['seekbackward', 'seekforward', 'mark']],
    [['loop', 'mark', 'nextchapter', 'seekforward'], ['disableloop', 'seekforward', 'nextchapter']],
    [['previoustrack', 'nexttrack', 'seekforward'], ['seekforward', 'previoustrack', 'nexttrack']],
    // Next stays on the right side, and previous on the left one.
    [['previoustrack', 'nexttrack', 'seekbackward', 'seekforward'], ['seekbackward', 'seekforward', 'nexttrack']],
    [['nexttrack'], ['nexttrack']],
    [['seekbackward', 'previoustrack', 'nexttrack'], ['seekbackward', 'previoustrack', 'nexttrack']],
    // Buttons of the user's list only
    [['seekbackward', 'seekforward', 'previouschapter', 'nextchapter'], ['seekbackward', 'seekforward', 'previouschapter', 'nextchapter', 'nexttrack']],
    [[], ['seekforward', 'nexttrack']],
  ].map(([buttons, available]) => {
    const actions = getMediaNotificationActions(buttons, new Set(available))
    return { buttons, available, actions, ...layoutMediaNotificationButtons(actions) }
  }),
}

await mkdir(OUTPUT, { recursive: true })
await writeFile(new URL('sabr-sessions.json', OUTPUT), JSON.stringify({ session: SESSION, sessions }) + '\n')
await writeFile(new URL('player-rules.json', OUTPUT), JSON.stringify(rules) + '\n')
console.log(`Recorded ${sessions.length} SABR sessions and ${Object.keys(rules).length} sets of rules`)
