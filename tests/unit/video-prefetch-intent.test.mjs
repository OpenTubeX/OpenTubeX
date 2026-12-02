import assert from 'node:assert/strict'
import test from 'node:test'
import { findWatchLinkVideoId, installVideoPrefetchIntent, TOUCH_PRESS_DELAY_MS } from '../../src/renderer/helpers/videoPrefetchIntent.js'

class FakeElement {
  constructor({ href = null, parent = null } = {}) {
    this.href = href
    this.parent = parent
  }

  closest(selector) {
    assert.equal(selector, 'a[href^="#/watch/"]')
    for (let element = this; element; element = element.parent) {
      if (element.href?.startsWith('#/watch/')) return element
    }
    return null
  }

  getAttribute(name) {
    assert.equal(name, 'href')
    return this.href
  }
}
globalThis.Element = FakeElement

const videoLink = new FakeElement({ href: '#/watch/abcdefghijk?playlistId=PL1' })
const thumbnail = new FakeElement({ parent: videoLink })
const channelLink = new FakeElement({ href: '#/channel/UC123' })

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const listeners = new Map()
  const target = {
    addEventListener: (type, listener, options) => {
      assert.deepEqual(options, { capture: true, passive: true })
      listeners.set(type, listener)
    },
    removeEventListener: type => listeners.delete(type)
  }
  const prefetched = []
  const remove = installVideoPrefetchIntent({ target, prefetch: videoId => prefetched.push(videoId) })
  const fire = (type, event = {}) => listeners.get(type)?.({ pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0, button: 0, ...event })
  return { listeners, prefetched, remove, fire }
}

test('finds the video of watch links only', () => {
  assert.equal(findWatchLinkVideoId(thumbnail), 'abcdefghijk')
  assert.equal(findWatchLinkVideoId(channelLink), null)
  assert.equal(findWatchLinkVideoId(new FakeElement({ href: '#/watch/short' })), null)
  assert.equal(findWatchLinkVideoId(null), null)
})

test('a mouse press on a video link loads its streams at once', (t) => {
  const { prefetched, fire } = setup(t)
  fire('pointerdown', { pointerType: 'mouse', target: thumbnail })
  fire('pointerdown', { pointerType: 'mouse', target: channelLink })
  fire('pointerdown', { pointerType: 'mouse', button: 2, target: thumbnail })
  assert.deepEqual(prefetched, ['abcdefghijk'])
})

test('a touch loads them once it rests or taps, but not when it scrolls the list', (t) => {
  const { prefetched, fire } = setup(t)
  fire('pointerdown', { target: thumbnail })
  fire('pointermove', { clientY: 30 })
  t.mock.timers.tick(TOUCH_PRESS_DELAY_MS)
  fire('pointerup')
  assert.deepEqual(prefetched, [], 'A scroll that starts on a video must not tell YouTube about it')

  fire('pointerdown', { target: thumbnail })
  fire('scroll')
  t.mock.timers.tick(TOUCH_PRESS_DELAY_MS)
  assert.deepEqual(prefetched, [])

  fire('pointerdown', { target: thumbnail })
  fire('pointermove', { clientX: 3 })
  t.mock.timers.tick(TOUCH_PRESS_DELAY_MS)
  assert.deepEqual(prefetched, ['abcdefghijk'])

  fire('pointerdown', { target: thumbnail })
  fire('pointerup')
  t.mock.timers.tick(TOUCH_PRESS_DELAY_MS)
  assert.deepEqual(prefetched, ['abcdefghijk', 'abcdefghijk'])
})

test('Enter on a focused video link loads its streams', (t) => {
  const { prefetched, fire, listeners, remove } = setup(t)
  fire('keydown', { key: 'Enter', target: videoLink })
  fire('keydown', { key: 'Enter', repeat: true, target: videoLink })
  fire('keydown', { key: ' ', target: videoLink })
  assert.deepEqual(prefetched, ['abcdefghijk'])
  remove()
  assert.equal(listeners.size, 0)
})
