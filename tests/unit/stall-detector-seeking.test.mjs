import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const bundle = readFileSync(new URL('../../node_modules/shaka-player/dist/shaka-player.ui-es2021.js', import.meta.url), 'utf8')

// StallDetector's poll (bn), the StallDetector itself (Zm) and
// MediaElementImplementation#shouldBeMakingProgress (en)
const start = bundle.indexOf('function bn(a){')
const end = bundle.indexOf('var $m=', start)
const clock = { now: 0 }
const { poll, StallDetector } = vm.runInNewContext(`${bundle.slice(start, end)}\n({ poll: bn, StallDetector: Zm })`, {
  Date: { now: () => clock.now * 1000 },
  Al: buffered => buffered,
})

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
  const detector = new StallDetector({ h: video, j: false }, 1, () => stalls.push(clock.now))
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

test('shipped bundle spaces out stall breaks for a seek that decodes a frame after each one', () => {
  clock.now = 0
  const { video, stalls, run } = createPlayer()
  run(1, 15)
  video.seeking = true
  const seekStart = clock.now
  for (let i = 0; i < 80; i++) {
    const before = stalls.length
    run(0.25, 0)
    // The nudge seeks again, and the decoder outputs one frame
    if (stalls.length > before) video.frames++
  }
  assert.ok(stalls.length <= 2, `stalled at ${stalls.map(time => time - seekStart)}`)
})
