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
