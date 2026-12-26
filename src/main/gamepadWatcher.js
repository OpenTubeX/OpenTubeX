// @ts-check
import { readdirSync, watch } from 'node:fs'

const INPUT_DEVICES = '/dev/input'

/**
 * Follows whether a gamepad is connected on Linux, where Chromium reads them
 * from the joystick devices. When that can't be told, one counts as connected,
 * so windows keep looking for it.
 * @param {(connected: boolean) => void} onChange
 */
export function createGamepadWatcher(onChange) {
  let connected = true

  function read() {
    try {
      return readdirSync(INPUT_DEVICES).some(name => /^js\d+$/.test(name))
    } catch (error) {
      // Sandboxes without access to input devices hide the directory
      return /** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT'
    }
  }

  /** @param {boolean} value */
  function update(value) {
    if (value === connected) return
    connected = value
    onChange(connected)
  }

  try {
    // Watched before the first reading, so no change falls in between
    const watcher = watch(INPUT_DEVICES, { persistent: false }, () => update(read()))
    watcher.on('error', () => {
      watcher.close()
      update(true)
    })
    connected = read()
  } catch (error) {
    connected = /** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT'
  }

  return { isConnected: () => connected }
}
