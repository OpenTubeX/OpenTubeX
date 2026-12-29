/**
 * Waits for a promise started with mocked timers, running every timer it schedules
 * immediately, so retry and back-off delays don't cost real time.
 * @template T
 * @param {import('node:test').TestContext} t
 * @param {Promise<T>} promise
 * @returns {Promise<T>}
 */
export async function settleRunningTimers(t, promise) {
  let settled = false
  promise.then(() => { settled = true }, () => { settled = true })
  // Real I/O can still be in flight, so give up only after a generous real-time
  // deadline. A promise that nothing settles then fails the test instead of
  // hanging the run. performance.now() is not mocked.
  const deadline = performance.now() + 30_000
  while (!settled) {
    if (performance.now() > deadline) throw new Error('The promise did not settle after running every pending timer')
    await new Promise(resolve => setImmediate(resolve))
    t.mock.timers.runAll()
  }
  return promise
}
