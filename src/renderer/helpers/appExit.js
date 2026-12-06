// Closing the Android app destroys its page without `beforeunload`, so work
// that must survive it, such as saving the playback position, runs first.

/** @type {Set<() => unknown>} */
const exitTasks = new Set()

// Quitting must not hang on a write that never settles.
const EXIT_TASKS_TIMEOUT_MS = 2000

/** @param {() => unknown} task may return a promise that quitting waits for */
export function addAppExitTask(task) {
  exitTasks.add(task)
}

/** @param {() => unknown} task */
export function removeAppExitTask(task) {
  exitTasks.delete(task)
}

/** @returns {Promise<void>} once every task has settled, or after the timeout */
export async function runAppExitTasks() {
  let timeout
  await Promise.race([
    Promise.allSettled([...exitTasks].map(async task => task())),
    new Promise(resolve => { timeout = setTimeout(resolve, EXIT_TASKS_TIMEOUT_MS) }),
  ])
  clearTimeout(timeout)
}

/**
 * Keeps the writes that are still running, so that quitting can wait for all
 * of them, not only the latest.
 */
export function createPendingWrites() {
  /** @type {Set<Promise<unknown>>} */
  const writes = new Set()
  return {
    /**
     * @template T
     * @param {Promise<T>} write
     * @returns {Promise<T>} the write
     */
    add(write) {
      writes.add(write)
      const settle = () => writes.delete(write)
      write.then(settle, settle)
      return write
    },
    /** @returns {Promise<unknown>} once every running write has settled */
    settled() {
      return Promise.allSettled(writes)
    },
    /** @returns {Promise<void>} once no write runs, including ones started meanwhile */
    async idle() {
      while (writes.size > 0) await Promise.allSettled(writes)
    },
  }
}
