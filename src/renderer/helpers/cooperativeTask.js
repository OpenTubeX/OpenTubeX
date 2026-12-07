/**
 * Lets input, rendering, timers, IPC replies, and media events run. A posted
 * task queues behind work that is already waiting, without the 4 ms clamp of
 * nested timeouts. scheduler.yield() would resume ahead of all other tasks,
 * delaying them until the whole run finishes.
 * @returns {Promise<void>}
 */
function yieldToBrowser() {
  const scheduler = /** @type {{ postTask?: (callback: () => void) => Promise<void> } | undefined} */ (globalThis.scheduler)
  return typeof scheduler?.postTask === 'function'
    ? scheduler.postTask(() => {})
    : new Promise(resolve => setTimeout(resolve, 0))
}

/** Run CPU work in small batches, allowing other tasks to run between them. */
export async function runCooperatively(steps, isCancelled = () => false) {
  let batchStarted = performance.now()
  while (!isCancelled()) {
    const step = steps.next()
    if (step.done) return step.value
    if (performance.now() - batchStarted >= 8) {
      await yieldToBrowser()
      batchStarted = performance.now()
    }
  }
  return null
}

/** Use the same algorithm for synchronous callers and unit tests. */
export function runSynchronously(steps) {
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}
