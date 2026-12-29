// @ts-check
import dbus from 'dbus-native'

// The portal can still be starting when the app opens at login.
const RETRY_DELAYS = [3_000, 10_000, 30_000]

/**
 * Follows a setting of the XDG settings portal, which also works inside Flatpak.
 * @param {string} namespace
 * @param {string} key
 * @param {(value: unknown) => void} onValue called with the current value and on changes
 * @param {() => void} [onUnavailable] called after each failed attempt to read it
 * @returns {() => void} stop following
 */
export function watchPortalSetting(namespace, key, onValue, onUnavailable = () => {}) {
  let stopped = false
  let failedReads = 0
  /** @type {ReturnType<typeof dbus.sessionBus> | null} */
  let bus = null
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let retryTimer

  async function connect() {
    let signalled = false
    try {
      // Throws synchronously without a session bus address
      bus = dbus.sessionBus({ timeout: 2_000 })
      bus.connection.on('error', () => {})
      const settings = await bus.getService('org.freedesktop.portal.Desktop')
        .getInterface('/org/freedesktop/portal/desktop', 'org.freedesktop.portal.Settings')
      if (stopped) return
      settings.on('SettingChanged', (changedNamespace, changedKey, value) => {
        if (changedNamespace !== namespace || changedKey !== key) return
        signalled = true
        onValue(value)
      })
      // Version 1 portals lack ReadOne, and dbus-native unwraps the nested variant Read returns.
      const value = await settings.Read(namespace, key)
      // The portal can signal a change before it answers the read, so the signal is newer
      if (!signalled && !stopped) onValue(value)
    } catch {
      bus?.connection.end()
      bus = null
      if (stopped) return
      onUnavailable()
      if (failedReads < RETRY_DELAYS.length) {
        retryTimer = setTimeout(connect, RETRY_DELAYS[failedReads++])
        retryTimer.unref?.()
      }
    }
  }

  connect()
  return () => {
    stopped = true
    clearTimeout(retryTimer)
    bus?.connection.end()
  }
}
