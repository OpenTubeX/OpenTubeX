import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const bundle = readFileSync(new URL('../../node_modules/shaka-player/dist/shaka-player.ui-es2021.js', import.meta.url), 'utf8')

// From StallDetector's poll, the only code that reads mozParsedFrames, to the end
// of MediaElementImplementation. The names change with every Shaka release.
const start = bundle.lastIndexOf('function ', bundle.indexOf('mozParsedFrames'))
const code = bundle.slice(start, bundle.indexOf('HTMLMediaElement.HAVE_NOTHING', start)).replace(/function [\w$]+\([^)]*\)\{[^{}]*$/, '')
const [, pollName] = code.match(/^function ([\w$]+)\(a\)/)
const [, detectorName] = code.match(/var ([\w$]+)=class\{constructor\(a,b,c\)/)
const [, implementationName, eventManagerName] = code.match(/var ([\w$]+)=class\{constructor\(a,b\)\{[^}]*?new ([\w$]+);/)
const [, getBufferedInfoName] = code.match(/of ([\w$]+)\(b\)\)/)
const clock = { now: 0 }
const { poll, StallDetector, MediaElementImplementation } = vm.runInNewContext(
  `${code}\n({ poll: ${pollName}, StallDetector: ${detectorName}, MediaElementImplementation: ${implementationName} })`,
  {
    Date: { now: () => clock.now * 1000 },
    [getBufferedInfoName]: buffered => buffered,
    [eventManagerName]: function () { return new Proxy({}, { get: () => () => {} }) },
  }
)

function createPlayer() {
  const video = {
    seeking: false,
    paused: false,
    playbackRate: 1,
    currentTime: 20,
    buffered: [{ start: 0, end: 60 }],
    frames: 0,
    getVideoPlaybackQuality() { return { totalVideoFrames: this.frames } },
  }
  const stalls = []
  // Breaks the stall like Shaka's default stallSkip, which seeks again
  const detector = new StallDetector(new MediaElementImplementation(video, () => video.playbackRate), 1, () => {
    stalls.push(clock.now)
    video.currentTime += 0.1
  })
  /** Polls like the gap jumping timer, every 0.25 seconds */
  const run = (seconds, decodedFramesPerPoll) => {
    for (const until = clock.now + seconds; clock.now < until;) {
      clock.now += 0.25
      video.frames += decodedFramesPerPoll
      if (!video.seeking) video.currentTime += 0.25
      poll(detector)
    }
  }
  return { video, stalls, run }
}

test('shipped bundle breaks a seek as stalled only after it decoded nothing for 10 seconds', () => {
  clock.now = 0
  const { video, stalls, run } = createPlayer()
  run(1, 15)

  // Breaking the stall would seek again and restart the decoding from the keyframe
  video.seeking = true
  run(15, 15)
  // Android's hardware decoders can pause for over a second during a seek
  run(0.25, 1)
  run(2, 0)
  run(1, 15)
  assert.deepEqual(stalls, [])

  const lastFrame = clock.now
  run(12, 0)
  assert.ok(stalls[0] - lastFrame >= 10 && stalls[0] - lastFrame <= 11.5, `stalled at ${stalls.map(time => time - lastFrame)}`)
})

test('shipped bundle stops breaking a hung seek at the retry limit when each break decodes a frame', () => {
  clock.now = 0
  const { video, stalls, run } = createPlayer()
  run(1, 15)
  video.seeking = true
  const seekStart = clock.now
  for (let i = 0; i < 320; i++) {
    const before = stalls.length
    run(0.25, 0)
    // The decoder outputs one frame for the seek that broke the stall
    if (stalls.length > before) video.frames++
  }
  assert.equal(stalls.length, 3, `stalled at ${stalls.map(time => time - seekStart)}`)
})

test('shipped bundle gives a seek retargeted during a seek its own grace', () => {
  clock.now = 0
  const { video, stalls, run } = createPlayer()
  run(1, 15)
  video.seeking = true
  run(8, 0)
  video.currentTime = 40
  const retarget = clock.now
  run(12, 0)
  assert.ok(stalls[0] - retarget >= 10 && stalls[0] - retarget <= 11.5, `stalled at ${stalls.map(time => time - retarget)}`)
})
