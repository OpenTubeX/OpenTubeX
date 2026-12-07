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
  while (!settled) {
    await new Promise(resolve => setImmediate(resolve))
    t.mock.timers.runAll()
  }
  return promise
}
