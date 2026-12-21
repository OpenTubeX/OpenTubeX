import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DIRECT_PLAYER_RETRY_DELAY_MS,
  disableDirectPlayer,
  forgetDirectPlayerFallback,
  getDirectPlayerFallbackReason,
  isDirectPlayerEnabled,
  recordDirectPlayerRefusal
} from '../../src/renderer/helpers/api/direct-player.js'

const playable = { playabilityStatus: { status: 'OK' }, streamingData: { serverAbrStreamingUrl: 'https://sabr.test' } }

test('a playable direct /player response is used', () => {
  assert.equal(getDirectPlayerFallbackReason(playable), null)
})

test('age-restricted videos keep the direct response for the embedded player fallback', () => {
  assert.equal(getDirectPlayerFallbackReason({
    playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm your age' }
  }), null)
})

for (const [name, response] of [
  ['a bot check', { playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' } }],
  ['missing streaming data', { playabilityStatus: { status: 'OK' } }],
  ['a missing SABR URL', { playabilityStatus: { status: 'OK' }, streamingData: { adaptiveFormats: [] } }],
]) {
  test(`${name} falls back to the watch page`, () => {
    assert.equal(typeof getDirectPlayerFallbackReason(response), 'string')
  })
}

/** @param {import('node:test').TestContext} t */
function useSessionStorage(t) {
  const items = new Map()
  globalThis.sessionStorage = {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: key => items.delete(key)
  }
  t.after(() => { delete globalThis.sessionStorage })
  t.mock.method(console, 'warn', () => {})
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
}

test('one refused video only loads itself through the watch page, for a while', t => {
  useSessionStorage(t)
  recordDirectPlayerRefusal('oddVideo001', 'playability status LOGIN_REQUIRED')
  assert.equal(isDirectPlayerEnabled('oddVideo001'), false)
  assert.equal(isDirectPlayerEnabled('otherVideo1'), true)

  t.mock.timers.tick(DIRECT_PLAYER_RETRY_DELAY_MS)
  assert.equal(isDirectPlayerEnabled('oddVideo001'), true)
})

test('a second refused video turns the direct requests off for a while', t => {
  useSessionStorage(t)
  recordDirectPlayerRefusal('oddVideo001', 'refused')
  t.mock.timers.tick(DIRECT_PLAYER_RETRY_DELAY_MS - 1)
  recordDirectPlayerRefusal('oddVideo002', 'refused')
  assert.equal(isDirectPlayerEnabled('otherVideo1'), false)

  t.mock.timers.tick(DIRECT_PLAYER_RETRY_DELAY_MS)
  assert.equal(isDirectPlayerEnabled('otherVideo1'), true)
})

test('refusals further apart than the delay leave the direct requests on', t => {
  useSessionStorage(t)
  recordDirectPlayerRefusal('oddVideo001', 'refused')
  t.mock.timers.tick(DIRECT_PLAYER_RETRY_DELAY_MS)
  recordDirectPlayerRefusal('oddVideo002', 'refused')
  assert.equal(isDirectPlayerEnabled('otherVideo1'), true)
})

test('a new IP address tries the direct requests again at once', t => {
  useSessionStorage(t)
  disableDirectPlayer('SABR reported a session pending attestation')
  recordDirectPlayerRefusal('oddVideo001', 'refused')
  forgetDirectPlayerFallback()
  assert.equal(isDirectPlayerEnabled('oddVideo001'), true)
})
