import assert from 'node:assert/strict'
import test from 'node:test'

import { withLock } from '../../src/renderer/helpers/locks.js'
import { loadModule } from '../helpers/load-module.mjs'

/** `withLock` where Web Locks are missing, as in the Apple TV app */
const { withLock: withoutWebLocks } = await loadModule('src/renderer/helpers/locks.js', { navigator: {} })

for (const [platform, lock] of [['Web Locks', withLock], ['no Web Locks', withoutWebLocks]]) {
  test(`work takes turns per lock, and work that needn't wait skips while it is held (${platform})`, async () => {
    const name = `test-${platform}`
    const order = []
    const first = Promise.withResolvers()
    const running = lock(name, async () => {
      order.push('first')
      await first.promise
      throw new Error('failed')
    })
    const waiting = lock(name, () => order.push('second'))
    const other = await lock(`${name}-other`, () => 'other')
    assert.equal(other, 'other')
    assert.equal(await lock(name, () => order.push('skipped'), { ifAvailable: true }), null)

    first.resolve()
    await assert.rejects(running, /failed/)
    await waiting
    // A failure releases the lock.
    assert.equal(await lock(name, () => 'free', { ifAvailable: true }), 'free')
    assert.deepEqual(order, ['first', 'second'])
    // The lock is free as soon as its work ends, as with Web Locks.
    const next = await lock(name, () => 'held').then(() => lock(name, () => 'next', { ifAvailable: true }))
    assert.equal(next, 'next')
  })
}
