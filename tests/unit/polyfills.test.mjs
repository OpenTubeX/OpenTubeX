import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

/** Runs the polyfills as on a WebView without AbortSignal.any, such as Chromium 114. */
async function polyfilledAbortSignal() {
  const AbortSignal = {}
  await loadModule('src/renderer/helpers/polyfills.js', { AbortSignal })
  return AbortSignal
}

test('AbortSignal.any polyfill aborts with the first source reason and releases the others', async () => {
  const AbortSignalPolyfill = await polyfilledAbortSignal()
  const request = new AbortController()
  const shutdown = new AbortController()
  let shutdownListeners = 0
  const add = shutdown.signal.addEventListener.bind(shutdown.signal)
  const remove = shutdown.signal.removeEventListener.bind(shutdown.signal)
  shutdown.signal.addEventListener = (type, listener) => { shutdownListeners++; add(type, listener) }
  shutdown.signal.removeEventListener = (type, listener) => { shutdownListeners--; remove(type, listener) }

  const combined = AbortSignalPolyfill.any([request.signal, shutdown.signal])
  assert.equal(combined.aborted, false)
  assert.equal(shutdownListeners, 1)

  request.abort('cancelled')
  assert.equal(combined.aborted, true)
  assert.equal(combined.reason, 'cancelled')
  // A long-lived source must not keep listeners of finished requests.
  assert.equal(shutdownListeners, 0)
  shutdown.abort('shutdown')
  assert.equal(combined.reason, 'cancelled')
})

test('AbortSignal.any polyfill returns an aborted signal for an aborted source', async () => {
  const AbortSignalPolyfill = await polyfilledAbortSignal()
  const combined = AbortSignalPolyfill.any([new AbortController().signal, AbortSignal.abort('gone')])
  assert.equal(combined.aborted, true)
  assert.equal(combined.reason, 'gone')
})
