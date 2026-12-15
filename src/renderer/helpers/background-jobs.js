/** App sync processing stays off the UI thread, including collection transfer. */
export async function runBackgroundJob(operation, input) {
  if (!process.env.IS_NATIVE) {
    const { executeBackgroundJob } = await import('./background-job-operations.js')
    return executeBackgroundJob(operation, input)
  }
  const { runWorkerJob } = await import('./background-job-platform.js')
  return runWorkerJob(operation, input)
}
