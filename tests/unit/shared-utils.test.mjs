import assert from 'node:assert/strict'
import test from 'node:test'

import { isPlainObject, isRecord, isVideoId, sleep, withRequestTimeout, withTimeout, withTimeoutFallback } from '../../src/sharedUtils.js'

test('recognizes video IDs and objects', () => {
  assert.equal(isVideoId('abc_DEF-123'), true)
  for (const value of ['abc_DEF-12', 'abc_DEF-1234', 'abc DEF-123', 12345678901, ['abc_DEF-123'], null]) assert.equal(isVideoId(value), false, String(value))
  assert.equal(isRecord({}), true)
  assert.equal(isRecord(new Date()), true)
  assert.equal(isPlainObject(new Date()), false)
  assert.equal(isPlainObject(Object.create(null)), true)
  for (const value of [null, [], 'text']) assert.equal(isRecord(value) || isPlainObject(value), false, String(value))
})

test('timeouts settle once and stop their timer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const slow = new Promise(() => {})
  const rejected = assert.rejects(withTimeout(slow, 100, 'Too slow'), { message: 'Too slow' })
  const fallback = withTimeoutFallback(slow, 100, 'fallback')
  t.mock.timers.tick(100)
  await rejected
  assert.equal(await fallback, 'fallback')

  assert.equal(await withTimeout(Promise.resolve('fast'), 100), 'fast')
  await assert.rejects(withTimeoutFallback(Promise.reject(new Error('Failed')), 100), { message: 'Failed' })
})

test('sleeping and requests stop with the signal', async () => {
  const controller = new AbortController()
  const sleeping = sleep(60_000, controller.signal)
  const request = withRequestTimeout(controller.signal, 60_000)
  controller.abort(new Error('Gave up'))
  await assert.rejects(sleeping, { message: 'Gave up' })
  assert.equal(request.reason.message, 'Gave up')
  await assert.rejects(sleep(10, controller.signal), { message: 'Gave up' })
  await sleep(1)
})
