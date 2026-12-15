import assert from 'node:assert/strict'
import test from 'node:test'

import { fetchOriginalTitle } from '../../src/main/originalTitle.js'

const respondWith = (status, body = {}) => async () => new Response(JSON.stringify(body), { status })

test('returns the original title', async () => {
  assert.equal(await fetchOriginalTitle(respondWith(200, { title: 'Original title' }), 'abcdefghijk'), 'Original title')
})

test('saves no title for videos that answer the same way every time', async () => {
  for (const status of [400, 401, 404]) {
    assert.equal(await fetchOriginalTitle(respondWith(status), 'abcdefghijk'), null, `HTTP ${status}`)
  }
})

test('retries a lookup that YouTube refused while it blocks the network', async () => {
  for (const status of [403, 429, 503]) {
    assert.equal(await fetchOriginalTitle(respondWith(status), 'abcdefghijk'), undefined, `HTTP ${status}`)
  }
})
