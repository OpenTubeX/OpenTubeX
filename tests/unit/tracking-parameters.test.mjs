import assert from 'node:assert/strict'
import test from 'node:test'

import { removeTrackingParameters } from '../../src/trackingParameters.js'

test('removes tracking parameters and leaves the rest of the link as it was written', () => {
  assert.equal(
    removeTrackingParameters('https://example.com/a?q=a%20b&flag&utm_source=yt&x=%7E&fbclid=1#part?utm_source=2'),
    'https://example.com/a?q=a%20b&flag&x=%7E#part?utm_source=2'
  )
  assert.equal(removeTrackingParameters('https://example.com/?%75tm_source=x&q=%E0%A4%A'), 'https://example.com/?q=%E0%A4%A')
  assert.equal(removeTrackingParameters('https://example.com/?UTM_Campaign=a&gclid=b#top'), 'https://example.com/#top')
})

test('keeps affiliate parameters and links without tracking parameters', () => {
  for (const url of [
    'https://example.com/product?tag=creator-21&ref=creator&aff=1',
    'https://example.com/?next=utm_source&my_fbclid=1',
    'https://example.com/?&a=+&&b',
    'example.com/shop',
    'mailto:someone@example.com?subject=utm_source',
  ]) assert.equal(removeTrackingParameters(url), url)
})
