// @ts-check
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rm, statfs, writeFile } from 'node:fs/promises'
import { promises as originalFs } from 'original-fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { app, net } from 'electron'

import packageDetails from '../../package.json'
import { IpcChannels } from '../constants'
import { isOlderRelease } from '../renderer/helpers/releaseUpdates.js'
import { isPortableBuild } from './applicationDataPaths'
import { handleTrusted, onTrusted, sendToAppWindows } from './ipc'
import { NEW_APP_DIRECTORY_NAME, PREVIOUS_APP_DIRECTORY_NAME, UPDATE_DIRECTORY_NAME } from './portableUpdate'
import { downloadVerifiedFile, updateError } from './verifiedDownload'

const execFileAsync = promisify(execFile)

const RELEASE_DOWNLOADS = 'https://github.com/OpenTubeX/OpenTubeX/releases/download/'
const TAG_PATTERN = /^v\d+\.\d+\.\d+-(?:beta|nightly-\d+)$/
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/
const EXECUTABLE_NAME = `${packageDetails.productName}.exe`
// Names the update the app restarted for, until the next start
const PENDING_UPDATE_FILE_NAME = 'pending-update'
const HELPER_DIRECTORY_NAME = 'helper'
// The archive, the app extracted from it, and the copy that replaces the files
const PORTABLE_SPACE_FACTOR = 6

/**
 * @typedef {{ tagName: string, state: 'downloading' | 'preparing' | 'ready', percent: number }} AppUpdateStatus
 * @typedef {{ tagName: string, digest: string, size: number }} AppUpdateRequest
 * @typedef {{ error: string, message: string } | null} AppUpdateResult
 */

/**
 * How this copy of the app can update itself. Others, such as those from Scoop,
 * need their package manager or a manual download.
 * @returns {{ portable: boolean, appDirectory: string, updateDirectory: string } | null}
 */
function findInstallation() {
  if (process.platform !== 'win32' || !app.isPackaged) return null
  const appDirectory = path.dirname(process.execPath)
  if (isPortableBuild()) {
    return process.env.PORTABLE_EXECUTABLE_DIR === appDirectory
      ? { portable: true, appDirectory, updateDirectory: path.join(appDirectory, UPDATE_DIRECTORY_NAME) }
      : null
  }
  return existsSync(path.join(appDirectory, `Uninstall ${EXECUTABLE_NAME}`))
    ? { portable: false, appDirectory, updateDirectory: path.join(app.getPath('temp'), UPDATE_DIRECTORY_NAME) }
    : null
}

/** @param {string} directory */
function removeDirectory(directory) {
  // Electron's fs takes app.asar for a directory, which it then cannot remove.
  // The installer or helper that started the app can still be exiting.
  return originalFs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}

/**
 * Removes the files of the last update.
 * @param {string} updateDirectory
 * @returns {Promise<boolean>} whether the app restarted for an update that is not installed
 */
async function finishPreviousUpdate(updateDirectory) {
  const pendingTag = await readFile(path.join(updateDirectory, PENDING_UPDATE_FILE_NAME), 'utf8').catch(() => '')
  const failed = isOlderRelease(packageDetails.version, pendingTag)
  // Files of the app that the helper could not put back stay until another update replaces them.
  const unrestored = failed ? await readdir(path.join(updateDirectory, PREVIOUS_APP_DIRECTORY_NAME)).catch(() => []) : []
  if (unrestored.length === 0) {
    await removeDirectory(updateDirectory).catch(error => console.warn('Could not remove the files of the last update', error))
  }
  return failed
}

/** @param {unknown} error @returns {AppUpdateResult} */
function toResult(error) {
  const { code, message } = /** @type {Error & { code?: string }} */ (error)
  if (code === 'ENOSPC') return { error: 'storage', message }
  return { error: ['canceled', 'download', 'storage', 'verification'].includes(code ?? '') ? /** @type {string} */ (code) : 'install', message }
}

/**
 * Extracts the archive of a portable update and prepares the helper that
 * replaces the app with it.
 * @param {string} updateDirectory
 * @param {string} archiveName
 * @param {AbortSignal} signal
 */
async function preparePortableUpdate(updateDirectory, archiveName, signal) {
  const newDirectory = path.join(updateDirectory, NEW_APP_DIRECTORY_NAME)
  const helperDirectory = path.join(updateDirectory, HELPER_DIRECTORY_NAME)
  await mkdir(newDirectory)
  await mkdir(helperDirectory)
  // Windows includes bsdtar. Relative names avoid its trouble with non-ASCII paths.
  await execFileAsync(
    path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'),
    ['-xf', archiveName, '-C', NEW_APP_DIRECTORY_NAME],
    { cwd: updateDirectory, windowsHide: true, signal }
  )
  await rm(path.join(updateDirectory, archiveName))
  for (const entry of await readdir(newDirectory, { withFileTypes: true })) {
    signal.throwIfAborted()
    // Without the interposer, the helper leaves the portable registry alone.
    if (entry.isFile() && entry.name !== 'version.dll') {
      await copyFile(path.join(newDirectory, entry.name), path.join(helperDirectory, entry.name))
    }
  }
  await writeFile(
    path.join(helperDirectory, 'update.cjs'),
    await readFile(path.join(__dirname, 'portableUpdateHelper.js'))
  )
}

/**
 * Updates installed and portable copies of the app on Windows.
 * @param {object} options
 * @param {(scheduleStart: () => void) => Promise<void>} options.restart quits
 *   the app after `scheduleStart` arranged what starts once it has exited
 */
export function setupAppUpdateIpc({ restart }) {
  const installation = findInstallation()
  if (installation === null) {
    handleTrusted(IpcChannels.GET_APP_UPDATE, () => null, null)
    return
  }

  const { portable, appDirectory, updateDirectory } = installation
  // Users who run the x64 app on Arm get the faster Arm64 one.
  const arch = process.arch === 'arm64' || app.runningUnderARM64Translation ? 'arm64' : 'x64'
  const assetSuffix = portable ? `win-${arch}-portable.zip` : `setup-${arch}.exe`

  /** @type {AppUpdateStatus | null} */
  let status = null
  /** @type {{ tagName: string, controller: AbortController, result: Promise<AppUpdateResult> } | null} */
  let attempt = null
  const previousUpdate = finishPreviousUpdate(updateDirectory)
  let reportedFailure = false
  let installing = false

  /** @param {AppUpdateStatus | null} newStatus */
  function setStatus(newStatus) {
    status = newStatus
    sendToAppWindows(IpcChannels.APP_UPDATE_STATUS, status)
  }

  /** @param {string} tagName */
  const getAssetName = tagName => `opentubex-${tagName.slice(1)}-${assetSuffix}`

  /**
   * @param {AppUpdateRequest} update
   * @param {AbortSignal} signal
   * @returns {Promise<AppUpdateResult>}
   */
  async function download({ tagName, digest, size }, signal) {
    try {
      setStatus({ tagName, state: 'downloading', percent: 0 })
      await removeDirectory(updateDirectory)
      await mkdir(updateDirectory)
      const { bavail, bsize } = await statfs(updateDirectory)
      if (bavail * bsize < size * (portable ? PORTABLE_SPACE_FACTOR : 1)) {
        throw updateError('storage', 'There is not enough free space')
      }
      const assetName = getAssetName(tagName)
      let lastPercent = 0
      await downloadVerifiedFile(`${RELEASE_DOWNLOADS}${tagName}/${assetName}`, path.join(updateDirectory, assetName), {
        digest,
        size,
        signal,
        // Electron's net module uses the configured proxy.
        fetch: (url, init) => net.fetch(url, init),
        onProgress(percent) {
          if (percent === lastPercent) return
          lastPercent = percent
          setStatus({ tagName, state: 'downloading', percent })
        }
      })
      if (portable) {
        setStatus({ tagName, state: 'preparing', percent: 100 })
        await preparePortableUpdate(updateDirectory, assetName, signal)
      }
      signal.throwIfAborted()
      setStatus({ tagName, state: 'ready', percent: 100 })
      return null
    } catch (error) {
      await removeDirectory(updateDirectory).catch(() => {})
      setStatus(null)
      return signal.aborted ? { error: 'canceled', message: '' } : toResult(error)
    }
  }

  function startPortableHelper() {
    const helperDirectory = path.join(updateDirectory, HELPER_DIRECTORY_NAME)
    spawn(
      path.join(helperDirectory, EXECUTABLE_NAME),
      [path.join(helperDirectory, 'update.cjs'), String(process.pid), appDirectory, EXECUTABLE_NAME],
      { cwd: appDirectory, detached: true, stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }
    ).on('error', error => console.error('Could not start the update', error)).unref()
  }

  handleTrusted(IpcChannels.GET_APP_UPDATE, async () => {
    // Only the first window tells the user.
    const failed = await previousUpdate && !reportedFailure
    reportedFailure = true
    return { assetSuffix, status, failed }
  }, null)

  handleTrusted(IpcChannels.DOWNLOAD_APP_UPDATE, (_event, /** @type {AppUpdateRequest} */ update) => {
    if (
      !TAG_PATTERN.test(update?.tagName) || !isOlderRelease(packageDetails.version, update.tagName) ||
      !DIGEST_PATTERN.test(update.digest) || !Number.isSafeInteger(update.size) || update.size <= 0
    ) {
      throw new TypeError('Invalid app update')
    }
    // Another window may not show this update, and its download would remove the files being installed.
    if (installing) return { error: 'canceled', message: '' }
    // Windows that ask for the same update share its download.
    if (attempt?.tagName === update.tagName && !attempt.controller.signal.aborted) return attempt.result
    attempt?.controller.abort()
    const controller = new AbortController()
    const current = {
      tagName: update.tagName,
      controller,
      result: Promise.resolve(attempt?.result ?? previousUpdate).then(() => download(update, controller.signal)).finally(() => {
        if (attempt === current) attempt = null
      })
    }
    attempt = current
    return current.result
  })

  onTrusted(IpcChannels.CANCEL_APP_UPDATE, () => attempt?.controller.abort())

  handleTrusted(IpcChannels.INSTALL_APP_UPDATE, async () => {
    if (status?.state !== 'ready') throw new Error('No app update is ready')
    const { tagName } = status
    installing = true
    try {
      await writeFile(path.join(updateDirectory, PENDING_UPDATE_FILE_NAME), tagName)
      await restart(() => {
        if (portable) {
          app.once('quit', startPortableHelper)
          return
        }
        const scheduled = /** @type {unknown} */ (app.relaunch({
          execPath: path.join(updateDirectory, getAssetName(tagName)),
          // The installer expects the folder last, see installer.nsh.
          args: ['--updated', `/D=${appDirectory}`]
        }))
        if (scheduled === false) throw new Error('Could not start the installer')
      })
    } catch (error) {
      installing = false
      throw error
    }
  })
}
