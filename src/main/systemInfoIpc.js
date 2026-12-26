// @ts-check
import { app, systemPreferences } from 'electron'
import { getFonts } from 'font-list'
import { hostname, release } from 'node:os'

import { IpcChannels } from '../constants'
import { normalizeSystemAccentColor } from '../materialThemeConstants.js'
import { createAudioOutputDeviceWatcher } from './audioOutputDevice'
import { createGamepadWatcher } from './gamepadWatcher'
import { handleTrusted, sendToAppWindows } from './ipc'
import { getLinuxDistributionInfo } from './linuxDistribution'
import { getPackageManagerUpdate } from './packageManagerUpdate'

/** @returns {string | null} */
export function getSystemAccentColor() {
  try {
    return normalizeSystemAccentColor(systemPreferences.getAccentColor())
  } catch {
    return null
  }
}

/**
 * Answers questions about the device for sync device names, diagnostics,
 * update prompts, font and accent color settings, the volume of each audio
 * output device and gamepad navigation, and tells windows when the accent
 * color, that device or the presence of a gamepad changes.
 */
export function setupSystemInfoIpc() {
  handleTrusted(IpcChannels.GET_DEVICE_NAME, () => hostname())

  /** @type {Promise<import('./packageManagerUpdate').PackageManagerUpdate | null> | null} */
  let packageManagerUpdate = null
  handleTrusted(IpcChannels.GET_PACKAGE_MANAGER_UPDATE, () => {
    packageManagerUpdate ??= getPackageManagerUpdate(app.getAppPath())
    return packageManagerUpdate
  }, null)

  handleTrusted(IpcChannels.GET_DEVICE_INFO, async () => {
    const linuxDistribution = process.platform === 'linux'
      ? await getLinuxDistributionInfo()
      : null
    return {
      platform: linuxDistribution?.platform || process.platform,
      architecture: process.arch,
      release: linuxDistribution?.release || release(),
    }
  })

  handleTrusted(IpcChannels.GET_SYSTEM_FONTS, async () => {
    const fonts = await getFonts({ disableQuoting: true })
    return [...new Set(fonts
      .filter(font => typeof font === 'string')
      .map(font => font.trim())
      .filter(Boolean))]
  }, [])

  const audioOutputDevice = process.platform === 'linux'
    ? createAudioOutputDeviceWatcher({
        onChange: device => sendToAppWindows(IpcChannels.AUDIO_OUTPUT_DEVICE_CHANGED, device),
      })
    : null
  handleTrusted(IpcChannels.GET_AUDIO_OUTPUT_DEVICE, () => audioOutputDevice?.getDevice() ?? null, null)
  app.once('will-quit', () => audioOutputDevice?.stop())

  const gamepads = process.platform === 'linux'
    ? createGamepadWatcher(connected => sendToAppWindows(IpcChannels.GAMEPAD_CONNECTED_CHANGED, connected))
    : null
  handleTrusted(IpcChannels.GET_GAMEPAD_CONNECTED, () => gamepads?.isConnected() ?? true, true)

  handleTrusted(IpcChannels.GET_SYSTEM_ACCENT_COLOR, getSystemAccentColor, null)

  const publishSystemAccentColor = () => {
    sendToAppWindows(IpcChannels.SYSTEM_ACCENT_COLOR_UPDATED, getSystemAccentColor())
  }
  systemPreferences.on('accent-color-changed', publishSystemAccentColor)
  if (process.platform === 'darwin') {
    const subscription = systemPreferences.subscribeNotification('AppleColorPreferencesChangedNotification', publishSystemAccentColor)
    app.once('will-quit', () => systemPreferences.unsubscribeNotification(subscription))
  }
}
