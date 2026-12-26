import { EventEmitter } from 'node:events'

import { loadModule } from './load-module.mjs'

/** An IPC event from the app's focused window */
export const appEvent = { sender: { isFocused: () => true } }

/** A yt-dlp process that prints only what a test makes it print. */
function createProcess(args) {
  const child = new EventEmitter()
  child.stdout = Object.assign(new EventEmitter(), { setEncoding() {} })
  child.stderr = Object.assign(new EventEmitter(), { setEncoding() {} })
  child.exitCode = null
  child.signalCode = null
  child.args = args
  child.signals = []
  child.kill = signal => {
    child.signals.push(signal)
    return true
  }
  /** The prefix of a kind of line, with the token of the download if it has one */
  child.prefix = name => args.map(arg => new RegExp(`__OPENTUBEX_${name}_\\w+__:`).exec(arg)?.[0]).find(Boolean) ?? `__OPENTUBEX_${name}__:`
  /** Prints a line, whose prefix gets the token. */
  child.print = (line, stream = 'stdout') => {
    child[stream].emit('data', `${line.replace(/^__OPENTUBEX_([A-Z]+)__:/, (_, name) => child.prefix(name))}\n`)
  }
  /** Ends the process as its exit code or signal does. */
  child.close = (code = 0) => {
    child.exitCode = code
    child.emit('close', code)
  }
  return child
}

/**
 * Loads `ytDlpDownloads.js` with yt-dlp processes that don't run.
 * @param {string} folder the app's data and downloads folder
 * @param {object} [options]
 * @param {Record<string, any>} [options.settings]
 * @param {Record<string, any>} [options.stand] replaces more, as `loadModule` does
 */
export async function loadDownloads(folder, { settings = {}, stand = {} } = {}) {
  settings.ytDlpDownloadFolderPath ??= folder
  /** @type {ReturnType<typeof createProcess>[]} */
  const processes = []
  const waiting = []
  const downloads = await loadModule('src/main/ytDlpDownloads.js', {
    app: { getPath: () => folder },
    baseHandlers: { settings: { _findOne: async key => ({ value: settings[key] }) } },
    checkOutYtDlpCookies: args => ({ args, release() {} }),
    // Signals reach the process the same way on every platform.
    interruptProcess: async child => child.kill('SIGINT'),
    isTrustedSender: () => true,
    killProcessTreeSync() {},
    powerMonitor: { isOnBatteryPower: () => false, on() {} },
    prependJsRuntimeArgument: async () => {},
    prependPluginArguments: async () => {},
    pushProxyArgument: async () => {},
    resolveExecutable: async sourceKey => ({ source: 'system', executable: sourceKey === 'ytDlpSource' ? 'yt-dlp' : 'ffmpeg' }),
    sendToAppWindows() {},
    shouldUseGioTrash: () => false,
    showAutomaticDownloadNotification() {},
    signalProcessTree: (child, signal = 'SIGTERM') => child.kill(signal),
    spawn: (_executable, args) => {
      const child = createProcess(args)
      processes.push(child)
      waiting.splice(0).forEach(check => check())
      return child
    },
    ytDlpEnvironment: () => ({}),
    ...stand,
  })
  /** Waits until this many processes were started. */
  const untilStarted = async count => {
    while (processes.length < count) await new Promise(resolve => waiting.push(resolve))
  }
  return {
    downloads,
    processes,
    untilStarted,
    /** Starts a download, whose record shows its changes. */
    async start(payload) {
      const started = processes.length
      const result = await downloads.handleYtDlpDownload(appEvent, { videoId: 'aaaaaaaaaaa', mode: 'video', ...payload })
      if (!Number.isInteger(result?.id)) throw new Error(`The download did not start: ${JSON.stringify(result)}`)
      const { id } = result
      await untilStarted(started + 1)
      const { parts } = downloads.activeDownloads.get(id)
      return { id, parts, children: parts.map(part => part.child), child: parts[0].child, status: downloads.downloadRecords.get(id) }
    },
  }
}
