// @ts-check
import { observeAndroidGamepadConnected } from './androidUi'

/**
 * Reports whether a gamepad is connected while this window has the focus,
 * without which the app ignores gamepads.
 * @param {(usable: boolean) => void} onChange
 * @param {AbortSignal} signal
 */
async function observeDesktopGamepadUsable(onChange, signal) {
  let connected = false
  let changed = false
  const report = () => onChange(connected && document.hasFocus())
  window.addEventListener('focus', report, { signal })
  window.addEventListener('blur', report, { signal })
  const unsubscribe = window.ftElectron.handleGamepadConnectedChanged(value => {
    changed = true
    connected = value
    report()
  })
  signal.addEventListener('abort', () => unsubscribe(), { once: true })
  const current = await window.ftElectron.getGamepadConnected()
  // A change that arrived in the meantime is newer than this reading.
  if (changed) return
  connected = current
  report()
}

/**
 * Runs `start` while a game controller can be used, and the cleanup it returns
 * once none can. Listening for gamepads makes Chromium poll them all the time,
 * which wakes a phone 60 times a second and a computer 250 times.
 * Once a page has read gamepads, Chromium resumes polling whenever the page
 * becomes visible again, so this saves the most when no controller was used.
 * @param {() => () => void} start
 * @returns {() => void} stops watching
 */
export function whileGamepadUsable(start) {
  if (!process.env.IS_ANDROID && !process.env.IS_ELECTRON) return start()

  /** @type {(() => void) | null} */
  let stop = null
  const controller = new AbortController()
  /** @param {boolean} usable */
  const update = usable => {
    if (usable && !controller.signal.aborted) {
      stop ??= start()
    } else {
      stop?.()
      stop = null
    }
  }
  const observe = process.env.IS_ANDROID ? observeAndroidGamepadConnected : observeDesktopGamepadUsable
  observe(update, controller.signal).catch(error => console.warn('Could not check for game controllers', error))
  return () => {
    controller.abort()
    update(false)
  }
}
