// @ts-check
import { execFile } from 'node:child_process'

import { watchPortalSetting } from './portalSettings'

// Windows announces no taskbar-only theme change that Electron exposes, so poll it.
const WINDOWS_POLL_INTERVAL = 10_000

/**
 * Watches whether the taskbar or panel is dark, so a monochrome tray icon can
 * contrast with it. macOS needs no watcher because it recolors template images.
 *
 * The app forces `nativeTheme.themeSource` to its own theme, and Electron only
 * refreshes the taskbar theme when the app theme changes. So Windows reads the
 * taskbar theme from the registry and Linux asks the XDG settings portal. Linux
 * exposes no panel color, so the desktop color scheme stands in for it. Without
 * a light preference the panel counts as dark, like GNOME's top bar.
 * @param {(dark: boolean) => void} onChange called with the initial value and on changes
 * @returns {() => void} stop watching
 */
export function watchTrayColorScheme(onChange) {
  onChange(true)
  if (process.platform === 'win32') {
    let stopped = false
    const read = () => execFile('reg', [
      'query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', '/v', 'SystemUsesLightTheme'
    ], { windowsHide: true }, (error, stdout) => {
      // Windows versions without light taskbars lack the value.
      if (!stopped) onChange(error !== null || !/SystemUsesLightTheme\s+REG_DWORD\s+0x1\b/.test(stdout))
    })
    read()
    const timer = setInterval(read, WINDOWS_POLL_INTERVAL)
    timer.unref?.()
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }

  if (process.platform !== 'linux') return () => {}

  return watchPortalSetting('org.freedesktop.appearance', 'color-scheme', value => onChange(value !== 2))
}
