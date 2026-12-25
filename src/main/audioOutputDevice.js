// @ts-check
import { execFile, spawn } from 'child_process'
import { createInterface } from 'readline'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

// Collects the bursts of events that switching devices or dragging the system volume causes
const REFRESH_DELAY_MS = 50

// How long to wait before following the audio server again after it stopped, doubled for each attempt
const MIN_RESTART_DELAY_MS = 1000
const MAX_RESTART_DELAY_MS = 30_000

/** @param {string[]} args */
async function runPactl(args) {
  const { stdout } = await execFileAsync('pactl', args, { env: { ...process.env, LC_ALL: 'C' }, timeout: 5000 })
  return stdout
}

/**
 * Names the default output device from pactl's output in the C locale. The
 * name includes the port, since a laptop's speakers and its headphone jack
 * are ports of the same device. It uses the description, because the internal
 * name can change each time a USB device is connected.
 * @param {string} info from `pactl info`
 * @param {string} sinks from `pactl list sinks`
 * @returns {string | null}
 */
export function parseAudioOutputDevice(info, sinks) {
  const name = /^Default Sink: (.+)$/m.exec(info)?.[1]
  const sink = sinks.split(/^Sink #/m).find(block => /^\tName: (.+)$/m.exec(block)?.[1] === name)
  if (!name || !sink) return null

  const description = /^\tDescription: (.+)$/m.exec(sink)?.[1] ?? name
  const port = /^\tActive Port: (.+)$/m.exec(sink)?.[1]
  return port ? `${description} | ${port}` : description
}

async function queryAudioOutputDevice() {
  const [info, sinks] = await Promise.all([runPactl(['info']), runPactl(['list', 'sinks'])])
  return parseAudioOutputDevice(info, sinks)
}

/**
 * @param {() => void} onEvent
 * @param {() => void} onExit
 * @returns {() => void} stops the subscription
 */
function subscribeToAudioServer(onEvent, onExit) {
  const child = spawn('pactl', ['subscribe'], { env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'ignore'] })
  // Without pactl, 'error' is emitted instead of 'exit'
  child.once('error', onExit)
  child.once('exit', onExit)
  createInterface({ input: child.stdout }).on('line', line => {
    if (/ on (?:server|sink) #/.test(line)) onEvent()
  })
  return () => { child.kill() }
}

/**
 * Follows which device plays the audio on Linux, where Chromium only knows it
 * as "Default" and doesn't notice when it changes. It asks the PulseAudio or
 * PipeWire server through pactl. Without pactl, the device stays unknown.
 *
 * @param {{
 *   onChange: (device: string) => void,
 *   query?: () => Promise<string | null>,
 *   subscribe?: (onEvent: () => void, onExit: () => void) => () => void
 * }} options
 */
export function createAudioOutputDeviceWatcher({
  onChange,
  query = queryAudioOutputDevice,
  subscribe = subscribeToAudioServer,
}) {
  /** @type {string | null} */
  let device = null
  /** @type {Promise<void> | null} */
  let refreshing = null
  let refreshAgain = false
  // Whether `device` holds since the last event, which a failed query leaves open
  let current = false
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let refreshTimer
  /** @type {(() => void) | null} */
  let unsubscribe = null
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let restartTimer
  let restartDelay = MIN_RESTART_DELAY_MS
  let stopped = false

  function refresh() {
    // An answer from before the latest change must not be the last one
    if (refreshing) {
      refreshAgain = true
      return refreshing
    }
    refreshing = (async () => {
      do {
        refreshAgain = false
        current = true
        const name = await query().catch(() => null)
        if (name === null) {
          current = false
        } else if (name !== device) {
          device = name
          onChange(device)
        }
      } while (refreshAgain)
    })().finally(() => { refreshing = null })
    return refreshing
  }

  function handleEvent() {
    restartDelay = MIN_RESTART_DELAY_MS
    current = false
    refreshTimer ??= setTimeout(() => {
      refreshTimer = undefined
      refresh()
    }, REFRESH_DELAY_MS)
  }

  function follow() {
    clearTimeout(restartTimer)
    unsubscribe ??= subscribe(handleEvent, () => {
      unsubscribe = null
      // Without a device by now, pactl or the audio server is probably missing
      if (stopped || (device === null && restartDelay === MAX_RESTART_DELAY_MS)) return
      clearTimeout(restartTimer)
      restartTimer = setTimeout(follow, restartDelay)
      restartDelay = Math.min(restartDelay * 2, MAX_RESTART_DELAY_MS)
    })
    return refresh()
  }

  return {
    /**
     * Also starts following the device. While the subscription runs, its
     * events keep the device current, so opening a player asks nothing.
     * @returns {Promise<string | null>} `null` if the device is unknown
     */
    async getDevice() {
      if (unsubscribe && current && device !== null) await refreshing
      else await follow()
      return device
    },
    stop() {
      stopped = true
      clearTimeout(refreshTimer)
      clearTimeout(restartTimer)
      unsubscribe?.()
    },
  }
}
