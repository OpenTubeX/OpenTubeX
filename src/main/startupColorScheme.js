// @ts-check
import { nativeTheme } from 'electron'
import dbus from 'dbus-native'

const NAMESPACE = 'org.freedesktop.appearance'
const KEY = 'color-scheme'
// Window creation waits at most this long for a portal that is slow to answer.
const WAIT_TIMEOUT = 1000
// The synchronous startup work after the read starts can block the main thread
// for longer than the wait, with the portal's answer already waiting on the
// socket. Timers run before Node reads it, so only a portal that does not
// answer at all may time out the calls themselves.
const CALL_TIMEOUT = 10_000

/** @type {Promise<boolean | null> | null} */
let portalPrefersDark = null
let nativeThemeUpdated = false

/**
 * Chromium on Linux asks the XDG settings portal for the desktop's color
 * scheme only once the app is ready. Until the answer arrives, Electron 45
 * reports light colors, so the first window could paint its splash light on a
 * dark desktop. Ask the portal directly, before the app is ready.
 */
export function readStartupColorScheme() {
  if (process.platform !== 'linux' || portalPrefersDark) return
  // Once Chromium has heard from the portal, or the scheme changed, it is current.
  nativeTheme.once('updated', () => { nativeThemeUpdated = true })
  portalPrefersDark = new Promise(resolve => {
    /** @type {ReturnType<typeof dbus.sessionBus> | null} */
    let bus = null
    /** @param {boolean | null} dark */
    const finish = (dark) => {
      bus?.connection.end()
      resolve(dark)
    }
    try {
      // Throws synchronously without a session bus address
      bus = dbus.sessionBus({ timeout: CALL_TIMEOUT })
      bus.connection.on('error', () => finish(null))
      bus.getService('org.freedesktop.portal.Desktop')
        .getInterface('/org/freedesktop/portal/desktop', 'org.freedesktop.portal.Settings')
        // Version 1 portals lack ReadOne, and dbus-native unwraps the nested variant Read returns.
        .then(settings => settings.Read(NAMESPACE, KEY))
        // 0 means no preference, which leaves the choice to Chromium.
        .then(value => finish(value === 1 ? true : value === 2 ? false : null), () => finish(null))
    } catch {
      finish(null)
    }
  })
}

/**
 * Whether a new window should start in dark colors, before its renderer can
 * follow the system itself.
 * @returns {Promise<boolean>}
 */
export async function systemPrefersDark() {
  if (portalPrefersDark && !nativeThemeUpdated && nativeTheme.themeSource === 'system') {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer
    // The wait starts here rather than with the read, so a busy startup
    // cannot use it up before the answer has been read.
    const dark = await Promise.race([
      portalPrefersDark,
      new Promise(resolve => { timer = setTimeout(() => resolve(null), WAIT_TIMEOUT) })
    ])
    clearTimeout(timer)
    if (dark !== null && !nativeThemeUpdated) return dark
  }
  return nativeTheme.shouldUseDarkColors
}
