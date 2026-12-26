import assert from 'node:assert/strict'
import test from 'node:test'

class FakeElement {
  constructor ({ animations = [], feed = false, managed = false, timeout = false } = {}) {
    this.animations = animations
    this.feed = feed
    this.managed = managed
    this.timeout = timeout
  }

  matches () {
    return this.feed
  }

  closest () {
    return this.managed || this.timeout ? this : null
  }

  getAnimations () {
    return this.animations
  }
}

globalThis.Element = FakeElement
globalThis.ScrollTimeline = class ScrollTimeline {}

const activeAnimations = []
const listeners = new Map()
globalThis.document = {
  addEventListener (type, listener) {
    listeners.set(type, listener)
  },
  getAnimations () {
    return activeAnimations
  }
}

const { setAnimationSpeed } = await import('../../src/renderer/helpers/animationSpeed.js')

test('lets CSS run at its default speed without querying animations for each event', async () => {
  let queries = 0
  const target = new FakeElement()
  target.getAnimations = () => { queries++; return [] }
  setAnimationSpeed(100)
  for (let index = 0; index < 100; index++) {
    listeners.get('animationstart')({ target })
    listeners.get('transitionrun')({ target })
  }
  await Promise.resolve()
  assert.equal(queries, 0)
})

test('keeps scroll-linked animations tied to scroll position when speed changes', async () => {
  const playbackRates = []
  const target = new FakeElement()
  const animation = {
    effect: { target },
    timeline: new ScrollTimeline(),
    updatePlaybackRate: rate => playbackRates.push(rate),
  }
  target.animations = [animation]
  activeAnimations.push(animation)
  try {
    setAnimationSpeed(50)
    setAnimationSpeed(200)
    listeners.get('animationstart')({ target })
    listeners.get('transitionrun')({ target })
    await Promise.resolve()
    setAnimationSpeed(100)
    assert.deepEqual(playbackRates, [])
  } finally {
    activeAnimations.length = 0
  }
})
