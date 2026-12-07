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
  // Bounded, so a promise that no timer can settle fails the test instead of hanging the run.
  for (let iteration = 0; !settled; iteration++) {
    if (iteration === 10_000) throw new Error('The promise did not settle after running every pending timer')
    await new Promise(resolve => setImmediate(resolve))
    t.mock.timers.runAll()
  }
  return promise
}
