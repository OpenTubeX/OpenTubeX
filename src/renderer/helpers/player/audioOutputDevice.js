// @ts-check
import { shallowReadonly, shallowRef } from 'vue'

/** @type {import('vue').ShallowRef<string | null>} */
const device = shallowRef(null)
let listening = false
let latestRefresh = 0

/**
 * The name of the device that plays the audio, or `null` while it's unknown.
 * Only the desktop app can tell, once `refreshAudioOutputDevice` was called.
 */
export const audioOutputDevice = shallowReadonly(device)

/** Chromium only names the default device on Windows and macOS. */
async function getDefaultDeviceLabel() {
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.find(({ kind, deviceId }) => kind === 'audiooutput' && deviceId === 'default')?.label
}

/**
 * Updates `audioOutputDevice`, and keeps it up to date from the first call on.
 */
export async function refreshAudioOutputDevice() {
  if (!process.env.IS_ELECTRON) return

  const refresh = ++latestRefresh
  try {
    if (!listening) {
      listening = true
      window.ftElectron.handleAudioOutputDeviceChanged(name => {
        latestRefresh++
        device.value = name
      })
      navigator.mediaDevices.addEventListener('devicechange', refreshAudioOutputDevice)
    }
    // The main process only knows the device on Linux
    const name = await window.ftElectron.getAudioOutputDevice() ?? await getDefaultDeviceLabel()
    // Keep the last known device while there is none, such as while switching
    if (name && refresh === latestRefresh) device.value = name
  } catch (error) {
    console.warn('Unable to get the audio output device', error)
  }
}
