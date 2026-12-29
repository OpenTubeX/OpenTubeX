import assert from 'node:assert/strict'
import test from 'node:test'
import { createRenderer, nextTick, ref } from 'vue'

import {
  createRequestPresentationTracker,
  releaseAnalysisSegmentsBefore,
  useSilenceSkipping
} from '../../src/renderer/components/FtShakaVideoPlayer/opentubex/useSilenceSkipping.js'
import { stubGlobals } from '../helpers/globals.mjs'

test('rejects late responses from an earlier presentation', () => {
  const tracker = createRequestPresentationTracker()
  const previousRequest = {}
  const currentRequest = {}

  tracker.beginRequest(previousRequest)
  tracker.reset()
  tracker.beginRequest(currentRequest)

  assert.equal(tracker.isCurrent(previousRequest), false)
  assert.equal(tracker.isCurrent(currentRequest), true)
})

function analysisFixture (t, { standard = false, managed = false, enabled = true, video = null, levels = null } = {}) {
  const sources = []
  const audioElements = []
  const appended = []
  const contexts = []
  const frames = new Map()
  const skips = []
  let lastFrame = 0
  class Source extends EventTarget {
    static isTypeSupported (type) { return type === 'audio/mp4; codecs="mp4a.40.2"' }
    constructor () {
      super()
      this.readyState = 'closed'
      sources.push(this)
    }

    addSourceBuffer () {
      const buffer = Object.assign(new EventTarget(), {
        updating: false,
        appendBuffer (data) {
          appended.push([...new Uint8Array(data)])
          queueMicrotask(() => buffer.dispatchEvent(new Event('updateend')))
        },
      })
      return buffer
    }
  }
  const node = () => ({ connect () {}, disconnect () {} })
  class ManagedSource extends Source {}
  t.after(() => app.unmount())
  stubGlobals(t, {
    AudioContext: class {
      destination = {}
      state = 'running'
      constructor () { contexts.push(this) }
      resume () {
        this.state = 'running'
        return Promise.resolve()
      }

      suspend () {
        this.state = 'suspended'
        return Promise.resolve()
      }

      close () { return Promise.resolve() }
      createMediaElementSource = node
      createGain = () => ({ ...node(), gain: { value: 1 } })
      createChannelSplitter = () => ({ ...node(), numberOfOutputs: 2 })
      createAnalyser = () => ({ ...node(), fftSize: 32, getFloatTimeDomainData: samples => levels(audioElements[0].currentTime, samples) })
    },
    MediaSource: standard ? Source : undefined,
    ManagedMediaSource: managed ? ManagedSource : undefined,
    requestAnimationFrame (callback) {
      frames.set(++lastFrame, callback)
      return lastFrame
    },
    cancelAnimationFrame: frame => frames.delete(frame),
    document: {
      createElement (tag) {
        assert.equal(tag, 'audio')
        const audio = Object.assign(new EventTarget(), {
          buffered: { length: 0 },
          paused: true,
          play () {
            this.paused = false
            return Promise.resolve()
          },
          pause () { this.paused = true },
          load () {},
          removeAttribute () {},
        })
        audioElements.push(audio)
        return audio
      },
    },
  })
  t.mock.method(URL, 'createObjectURL', () => 'blob:analysis-fixture')
  t.mock.method(URL, 'revokeObjectURL', () => {})
  let analysis
  const enabledRef = ref(enabled)
  const renderer = createRenderer({ createComment: () => ({}), insert () {}, remove () {}, parentNode () {}, nextSibling () {} })
  const app = renderer.createApp({
    setup () {
      analysis = useSilenceSkipping({ enabled: enabledRef, isLive: ref(false), video: ref(video), setCurrentTime: time => skips.push(time) })
      return () => null
    },
  })
  app.mount({})
  function response (segment, bytes = [1, 2, 3]) {
    const context = { stream: { id: 1, type: 'audio', mimeType: 'audio/mp4', codecs: 'mp4a.40.2' }, segment }
    analysis.handleSegmentRequest(context)
    analysis.handleSegmentResponse({ data: new Uint8Array(bytes).buffer }, context)
  }
  async function openSource (index = 0) {
    sources[index].readyState = 'open'
    sources[index].dispatchEvent(new Event('sourceopen'))
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
  }
  return {
    sources,
    audioElements,
    appended,
    contexts,
    skips,
    runFrames () {
      const callbacks = [...frames.values()]
      frames.clear()
      for (const callback of callbacks) callback()
    },
    enabled: enabledRef,
    response,
    openSource,
    Source,
    ManagedSource,
    feed () { response(); response({ startTime: 0, endTime: 5 }) }
  }
}

test('analyses the captured audio while skipping is enabled', async t => {
  const f = analysisFixture(t, { standard: true })
  f.response(undefined, [9])
  f.response({ startTime: 0, endTime: 5 }, [1])
  await f.openSource()
  assert.deepEqual(f.appended, [[9], [1]])
})

test('pauses the look-ahead analysis with playback and resumes it from the same position', async t => {
  const video = Object.assign(new EventTarget(), { paused: false, ended: false, muted: false, volume: 1, seeking: false, currentTime: 0 })
  const f = analysisFixture(t, { standard: true, video })
  f.response(undefined, [9])
  f.response({ startTime: 0, endTime: 5 }, [1])
  const [audio] = f.audioElements
  audio.buffered = { length: 1, start: () => 0, end: () => 10 }
  await f.openSource()
  assert.equal(audio.paused, false)

  video.paused = true
  video.dispatchEvent(new Event('pause'))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(audio.paused, true)
  assert.equal(f.contexts[0].state, 'suspended')

  // Newly buffered audio and media events must not restart it while paused.
  audio.currentTime = 3
  f.response({ startTime: 5, endTime: 10 }, [2])
  audio.dispatchEvent(new Event('seeked'))
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(f.appended, [[9], [1], [2]])
  assert.equal(audio.paused, true)
  assert.equal(f.contexts[0].state, 'suspended')

  video.paused = false
  video.dispatchEvent(new Event('play'))
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(audio.paused, false)
  assert.equal(f.contexts[0].state, 'running')
  assert.equal(audio.currentTime, 3)
})

test('does not copy media segments while skipping is disabled', async t => {
  const f = analysisFixture(t, { standard: true, enabled: false })
  f.response(undefined, [9])
  f.response({ startTime: 0, endTime: 5 }, [1])
  assert.equal(f.sources.length, 0)

  // Enabling mid-playback starts the analysis from the next segment.
  f.enabled.value = true
  await nextTick()
  assert.equal(f.sources.length, 1)
  f.response({ startTime: 5, endTime: 10 }, [2])
  await f.openSource()
  assert.deepEqual(f.appended, [[9], [2]])
})

test('drops captured media segments when skipping is disabled', async t => {
  const f = analysisFixture(t, { standard: true })
  f.response(undefined, [9])
  f.response({ startTime: 0, endTime: 5 }, [1])
  f.enabled.value = false
  await nextTick()
  f.enabled.value = true
  await nextTick()
  assert.equal(f.sources.length, 2)
  await f.openSource(1)
  assert.deepEqual(f.appended, [[9]])
})

test('managed-only media support does not break the main player response filter', t => {
  const f = analysisFixture(t, { managed: true })
  assert.doesNotThrow(() => f.feed())
  assert.equal(f.sources.length, 0)
  assert.equal(f.audioElements.length, 0)
})

test('keeps using MediaSource when both media source APIs are available', t => {
  const f = analysisFixture(t, { standard: true, managed: true })
  f.feed()
  assert.equal(f.sources.length, 1)
  assert.equal(f.sources[0].constructor, f.Source)
})

test('unsupported media source APIs do not break the main player response filter', t => {
  const f = analysisFixture(t)
  assert.doesNotThrow(() => f.feed())
  assert.equal(f.sources.length, 0)
  assert.equal(f.audioElements.length, 0)
})

test('does not relabel a retried request after the presentation changes', () => {
  const tracker = createRequestPresentationTracker()
  const retriedRequest = {}

  tracker.beginRequest(retriedRequest)
  tracker.reset()
  tracker.beginRequest(retriedRequest)

  assert.equal(tracker.isCurrent(retriedRequest), false)
})

test('allows evicted analysis segments to be queued again after a backward seek', () => {
  const initSegment = { end: Number.NEGATIVE_INFINITY, key: 'init' }
  const evictedSegment = { end: 20, key: 'old' }
  const retainedSegment = { end: 50, key: 'current' }
  const analysisSegments = new Map([
    [initSegment.key, initSegment],
    [evictedSegment.key, evictedSegment],
    [retainedSegment.key, retainedSegment]
  ])
  const appendQueue = [evictedSegment, retainedSegment]

  releaseAnalysisSegmentsBefore(analysisSegments, appendQueue, 30)

  assert.deepEqual([...analysisSegments.keys()], ['init', 'current'])
  assert.deepEqual(appendQueue, [retainedSegment])
})

test('suspends an analysis graph that finishes starting after playback paused', async t => {
  const video = Object.assign(new EventTarget(), { paused: false, ended: false, muted: false, volume: 1, seeking: false, currentTime: 0 })
  const f = analysisFixture(t, { standard: true, video })
  f.response(undefined, [9])
  f.response({ startTime: 0, endTime: 5 }, [1])
  const [audio] = f.audioElements
  audio.buffered = { length: 1, start: () => 0, end: () => 10 }

  video.paused = true
  video.dispatchEvent(new Event('pause'))
  await f.openSource()
  assert.equal(audio.paused, true)
  assert.equal(f.contexts[0].state, 'suspended')
})

// Analyzes 60 seconds whose volume `volumeDb` returns for each time, then plays
// them and returns where playback jumped to.
async function skippedTo (t, volumeDb) {
  const video = Object.assign(new EventTarget(), { paused: false, ended: false, muted: false, volume: 1, seeking: false, currentTime: 0 })
  const f = analysisFixture(t, {
    standard: true,
    video,
    levels (time, samples) {
      // One peak 14 dB above the average, like the sounds of footsteps or speech
      const volume = 10 ** (volumeDb(time) / 20)
      samples.fill(volume * 0.47)
      samples[0] = volume * 5
    },
  })
  f.response(undefined, [9])
  f.response({ startTime: 0, endTime: 60 }, [1])
  const [audio] = f.audioElements
  Object.assign(audio, { currentTime: 0, buffered: { length: 1, start: () => 0, end: () => 60 } })
  await f.openSource()
  for (; audio.currentTime < 60; audio.currentTime += 1 / 15) f.runFrames()

  for (video.currentTime = 0; video.currentTime < 60; video.currentTime += 0.1) {
    video.dispatchEvent(new Event('play'))
    f.runFrames()
    if (f.skips.length > 0 && f.skips.at(-1) > video.currentTime) video.currentTime = f.skips.at(-1)
  }
  return f.skips.map(time => Math.round(time))
}

test('skips the pauses of speech', async t => {
  // Two seconds of room tone at the end of every ten seconds
  assert.deepEqual(await skippedTo(t, time => time % 10 < 8 ? -20 : -50), [10, 20, 30, 40, 50, 60])
})

test('keeps the quiet moments of constant sound', async t => {
  // Issue #4972: a game's ambient sound between footsteps and shots
  assert.deepEqual(await skippedTo(t, time => time % 10 < 2 ? -22 : time % 10 < 7 ? -34 : -41), [])
})
