// @ts-check
// Runs as a Node.js script in a copy of the updated app, as Windows locks the
// files of a running one. appUpdate.js starts it when the portable app quits.
import { spawn } from 'node:child_process'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { replacePortableApp } from './portableUpdate.js'

const EXIT_TIMEOUT_MS = 60_000

/** @param {number} pid */
function isRunning(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

async function run() {
  const [appPid, appDirectory, executableName] = process.argv.slice(2)
  const deadline = Date.now() + EXIT_TIMEOUT_MS
  while (isRunning(Number(appPid))) {
    if (Date.now() > deadline) return
    await delay(100)
  }

  // The app finds out by its version whether this worked.
  await replacePortableApp(appDirectory).catch(error => console.error(error))

  const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env
  spawn(path.join(appDirectory, executableName), [], { cwd: appDirectory, detached: true, stdio: 'ignore', env }).unref()
}

run()
