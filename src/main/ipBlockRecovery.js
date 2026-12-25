import { app, session } from 'electron'
import path from 'path'
import cp from 'child_process'
import asyncFs from 'fs/promises'

import { IpcChannels } from '../constants'
import { readSetting } from './settings'
import { choosePathSetting } from './pathSettingPicker'
import { PROCESS_TREE_SPAWN_OPTIONS, stopProcessTree } from './processTree'
import { handleTrusted, sendToAppWindows } from './ipc'
import { discardPoTokenAttestation } from './poTokenGenerator'
import { clearYtDlpPlaybackCacheOfEarlierExtractions } from './ytDlpPlaybackCache'

/** @type {Promise<{ exitCode: number | null, signal: NodeJS.Signals | null, stdout: string, stderr: string }> | null} */
let ipBlockRecoveryScriptPromise = null
/** Whether a run is in progress, unlike the promise, which outlives it by the cooldown */
let ipBlockRecoveryScriptRunning = false

/**
 * @param {string} scriptPath
 * @param {number} [timeoutMs] subscription refreshes wait for the run, so a hung script must not block them for the rest of the session
 * @param {() => void} [onStart] runs once the script passed its checks, right before it starts
 * @returns {Promise<{ exitCode: number | null, signal: NodeJS.Signals | null, stdout: string, stderr: string }>}
 */
async function executeIpBlockRecoveryScript(scriptPath, timeoutMs = 5 * 60_000, onStart = () => {}) {
  const configuredPath = await readSetting('videoIpBlockScriptPath')
  if (typeof configuredPath !== 'string' || configuredPath.trim().length === 0 ||
    path.resolve(scriptPath) !== path.resolve(configuredPath)) {
    throw new Error('Requested recovery script does not match the saved setting')
  }
  const normalizedPath = path.normalize(path.resolve(configuredPath))
  if (!(await asyncFs.stat(normalizedPath)).isFile()) {
    throw new Error('Recovery script must be a file')
  }

  let command = normalizedPath
  let args = []
  let windowsVerbatimArguments = false
  if (process.platform === 'win32') {
    const systemDirectory = path.join(process.env.SystemRoot, 'System32')
    const extension = path.extname(normalizedPath).toLowerCase()
    if (extension === '.bat' || extension === '.cmd') {
      // Batch files require cmd.exe. Reject expansion and command syntax even
      // inside quotes, and disable AutoRun and delayed environment expansion.
      // eslint-disable-next-line no-control-regex -- Control characters must not reach cmd.exe.
      if (/[\x00-\x1f"%!&|<>^]/.test(normalizedPath)) {
        throw new Error('Recovery batch script path contains shell syntax')
      }
      command = path.join(systemDirectory, 'cmd.exe')
      args = ['/d', '/v:off', '/s', '/c', `""${normalizedPath}""`]
      windowsVerbatimArguments = true
    } else if (extension === '.ps1') {
      command = path.join(systemDirectory, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      // Windows' default Restricted policy refuses every script. Bypass it for this
      // process only, as the user chose to run this script.
      args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', normalizedPath]
    } else if (extension === '.vbs') {
      command = path.join(systemDirectory, 'cscript.exe')
      args = ['//Nologo', normalizedPath]
    }
  }
  const maxOutputLength = 16_384

  onStart()
  return new Promise((resolve, reject) => {
    const child = cp.spawn(command, args, {
      ...PROCESS_TREE_SPAWN_OPTIONS,
      shell: false,
      // Close stdin so a script that prompts fails instead of waiting forever.
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsVerbatimArguments,
      windowsHide: true
    })

    let timedOut = false

    const timeout = setTimeout(async () => {
      timedOut = true
      // Subprocesses such as a VPN client must not outlive a timed-out run, or
      // they could still be running when the next run starts after the cooldown.
      try {
        await stopProcessTree(child)
      } catch (error) {
        // The run must still end, or no later recovery could start.
        console.error('Could not stop the timed-out IP block recovery script', error)
      }
      reject(new Error(`Recovery script did not finish within ${timeoutMs / 1000} seconds`))
    }, timeoutMs)

    let stdout = ''
    let stderr = ''

    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString()
      if (stdout.length > maxOutputLength) {
        stdout = stdout.slice(-maxOutputLength)
      }
    })

    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString()
      if (stderr.length > maxOutputLength) {
        stderr = stderr.slice(-maxOutputLength)
      }
    })

    child.once('error', (error) => {
      clearTimeout(timeout)
      if (timedOut) {
        return
      }
      reject(error)
    })

    child.once('close', (exitCode, signal) => {
      clearTimeout(timeout)
      if (timedOut) {
        return
      }
      resolve({
        exitCode,
        signal,
        stdout,
        stderr
      })
    })
  })
}

const ipBlockRecoveryScriptCooldownMs = 10_000

/**
 * A recovery script, such as one that switches a VPN or proxy server, may have
 * changed the IP address even when it failed, while the proxy URL stays the
 * same. Pooled connections would keep the previous route, and the PO token
 * attestation and the stored yt-dlp stream URLs were issued to the previous
 * address, so none of them may outlive the run.
 */
async function forgetPreviousIpAddress() {
  const results = await Promise.allSettled([
    session.defaultSession.closeAllConnections(),
    discardPoTokenAttestation(),
    clearYtDlpPlaybackCacheOfEarlierExtractions()
  ])
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error('Could not reset the network state after the IP block recovery script', result.reason)
    }
  }
  ipBlockRecoveryScriptRunning = false
  // The window that ran the script resets its own state before it reloads,
  // as this message can arrive after the run's result.
  sendToAppWindows(IpcChannels.IP_BLOCK_RECOVERY_SCRIPT_FINISHED)
}

/**
 * @param {string} scriptPath
 * @returns {boolean} whether a new run was started
 */
function startIpBlockRecoveryScript(scriptPath) {
  if (ipBlockRecoveryScriptPromise != null) {
    return false
  }

  let started = false
  ipBlockRecoveryScriptPromise = executeIpBlockRecoveryScript(scriptPath, undefined, () => {
    started = true
    ipBlockRecoveryScriptRunning = true
    // The script may take the connection down, for example to switch VPN
    // servers. Windows hold off their connection and sync errors until it ends.
    sendToAppWindows(IpcChannels.IP_BLOCK_RECOVERY_SCRIPT_STARTED)
  })
    // A script that was refused cannot have changed the address
    .finally(() => started ? forgetPreviousIpAddress() : undefined)
    .finally(() => {
      setTimeout(() => {
        ipBlockRecoveryScriptPromise = null
      }, ipBlockRecoveryScriptCooldownMs)
    })

  // The execute handler still observes and forwards the rejection. Attaching a
  // handler here prevents a fast spawn failure from becoming unhandled before
  // the renderer has time to invoke it.
  ipBlockRecoveryScriptPromise.catch(() => {})
  return true
}

/**
 * @param {unknown} scriptPath
 * @returns {scriptPath is string}
 */
function isValidIpBlockRecoveryScriptPath(scriptPath) {
  return typeof scriptPath === 'string' && scriptPath.trim().length > 0
}

/**
 * The recovery script run that is in progress or cooling down, if any.
 * Automatic subscription refreshes wait for it to finish.
 */
export function getIpBlockRecoveryScriptRun() {
  return ipBlockRecoveryScriptPromise
}

/**
 * Registers the handlers that choose and run the user's IP block recovery
 * script. A new run starts only once the previous one has cooled down.
 * @param {object} options
 * @param {(settingKey: string, value: unknown) => Promise<unknown>} options.updateSettingFromMain
 */
export function setupIpBlockRecoveryIpc({ updateSettingFromMain }) {
  handleTrusted(IpcChannels.CHOOSE_IP_BLOCK_RECOVERY_SCRIPT, async (event) => {
    /** @type {import('electron').FileFilter[]} */
    const filters = process.platform === 'win32'
      ? [
          { name: 'Windows Script Files', extensions: ['bat', 'ps1', 'vbs'] },
          { name: 'All Files', extensions: ['*'] }
        ]
      : [
          { name: 'Shell Script Files', extensions: ['sh'] },
          { name: 'All Files', extensions: ['*'] }
        ]

    return await choosePathSetting({
      webContents: event.sender,
      settingId: 'videoIpBlockScriptPath',
      fallbackPath: app.getPath('home'),
      dialogOptions: { properties: ['openFile'], filters },
      updateSettingFromMain
    })
  })

  handleTrusted(IpcChannels.START_IP_BLOCK_RECOVERY_SCRIPT, (_event, scriptPath) => {
    if (!isValidIpBlockRecoveryScriptPath(scriptPath)) {
      return false
    }

    return startIpBlockRecoveryScript(scriptPath)
  }, false)

  handleTrusted(IpcChannels.EXECUTE_IP_BLOCK_RECOVERY_SCRIPT, async (_event, scriptPath) => {
    if (!isValidIpBlockRecoveryScriptPath(scriptPath)) {
      return
    }

    try {
      startIpBlockRecoveryScript(scriptPath)

      return await ipBlockRecoveryScriptPromise
    } catch (error) {
      console.error('EXECUTE_IP_BLOCK_RECOVERY_SCRIPT failed', error)
      throw new Error('Failed to execute script', { cause: error })
    }
  })

  handleTrusted(IpcChannels.IS_IP_BLOCK_RECOVERY_SCRIPT_RUNNING, () => ipBlockRecoveryScriptRunning, false)

  handleTrusted(IpcChannels.WAIT_FOR_IP_BLOCK_RECOVERY_SCRIPT, async () => {
    try {
      await ipBlockRecoveryScriptPromise
    } catch {
      // Resume subscription fetching after the recovery attempt finishes.
    }
  })
}
