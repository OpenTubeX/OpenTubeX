import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

import { withLock } from '../../src/renderer/helpers/locks.js'

const source = (await readFile(new URL('../../src/renderer/helpers/locks.js', import.meta.url), 'utf8')).replace(/^export /m, '')

/** `withLock` where Web Locks are missing, as in the Apple TV app */
function withoutWebLocks() {
  const context = vm.createContext({ navigator: {} })
  vm.runInContext(source, context)
  return context.withLock
}

for (const [platform, lock] of [['Web Locks', withLock], ['no Web Locks', withoutWebLocks()]]) {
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
    // The lock is free as soon as its work ends, as with Web Locks. `then`
    // continues right away, also with the promises of the other context.
    const next = await lock(name, () => 'held').then(() => lock(name, () => 'next', { ifAvailable: true }))
    assert.equal(next, 'next')
  })
}
