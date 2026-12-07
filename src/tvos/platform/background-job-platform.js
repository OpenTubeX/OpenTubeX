// @ts-check
// The tvOS core runs on its own thread, apart from the app's interface, and
// JavaScriptCore has no workers, so background jobs run inline.
// Replaces src/renderer/helpers/background-job-platform.js.
import { executeBackgroundJob } from '../../renderer/helpers/background-job-operations.js'

/**
 * @param {string} operation
 * @param {any} input
 */
export function runWorkerJob(operation, input) {
  return executeBackgroundJob(operation, input)
}
