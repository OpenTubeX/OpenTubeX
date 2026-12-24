const VOLUME_KEY = 'playerVolume'
const MUTED_KEY = 'playerMuted'
const DEVICE_VOLUMES_KEY = 'playerVolumePerOutputDevice'

/**
 * @returns {Record<string, unknown>}
 */
function getDeviceVolumes() {
  try {
    return JSON.parse(localStorage.getItem(DEVICE_VOLUMES_KEY)) ?? {}
  } catch {
    return {}
  }
}

/**
 * The volume last used on the output device. A device without one gets the
 * volume last used on any device.
 * @param {string | null} device `null` if it's unknown
 * @returns {{ volume: number, muted: boolean } | null}
 */
export function getRememberedPlayerVolume(device) {
  const deviceVolume = device === null ? undefined : getDeviceVolumes()[device]
  const volume = typeof deviceVolume === 'number'
    ? deviceVolume
    : parseFloat(localStorage.getItem(VOLUME_KEY))
  if (Number.isNaN(volume)) {
    return null
  }

  return {
    volume: Math.min(1, Math.max(0, volume)),
    muted: localStorage.getItem(MUTED_KEY) === 'true'
  }
}

/**
 * A device doesn't get a volume of 0, which would silence an unmuted video when switching to it.
 * @param {number} volume
 * @param {boolean} muted
 * @param {string | null} device `null` if it's unknown
 */
export function setRememberedPlayerVolume(volume, muted, device) {
  const clampedVolume = Math.min(1, Math.max(0, volume))
  try {
    localStorage.setItem(VOLUME_KEY, clampedVolume.toString())
    localStorage.setItem(MUTED_KEY, String(muted))
    if (device !== null && clampedVolume > 0) {
      localStorage.setItem(DEVICE_VOLUMES_KEY, JSON.stringify({ ...getDeviceVolumes(), [device]: clampedVolume }))
    }
  } catch (error) {
    // The storage can be full. Playback must go on without remembering the volume.
    console.warn('Unable to remember the volume', error)
  }
}
