// Closing the Android app destroys its page without `beforeunload`, so work
// that must survive it, such as saving the playback position, runs first.

/** @type {Set<() => unknown>} */
const exitTasks = new Set()
/** @type {Set<Promise<unknown>>} */
const runningWrites = new Set()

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

/**
 * Lets quitting wait for a write, such as a history save, even after the page
 * that started it has closed, and not only for the latest one.
 * @template T
 * @param {Promise<T>} write
 * @returns {Promise<T>} the write
 */
export function trackAppExitWrite(write) {
  runningWrites.add(write)
  const settle = () => runningWrites.delete(write)
  write.then(settle, settle)
  return write
}

/** @returns {Promise<void>} once every task and tracked write has settled, or after the timeout */
export async function runAppExitTasks() {
  let timeout
  await Promise.race([
    (async () => {
      await Promise.allSettled([...exitTasks].map(async task => task()))
      // Including the writes that the tasks started, and ones that playback,
      // which goes on meanwhile, starts during this wait
      while (runningWrites.size > 0) await Promise.allSettled(runningWrites)
    })(),
    new Promise(resolve => { timeout = setTimeout(resolve, EXIT_TASKS_TIMEOUT_MS) }),
  ])
  clearTimeout(timeout)
}
