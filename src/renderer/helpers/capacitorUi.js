import { Capacitor } from '@capacitor/core'
import { OrientationType, ScreenOrientation } from '@capawesome/capacitor-screen-orientation'
import { SettingsLauncher } from '@capawesome/capacitor-settings-launcher'

// Native code applies orientation requests in order, so the last one wins.
/** @type {'portrait' | 'landscape' | null} */
let lockedOrientation = null

/**
 * While the display is locked to landscape, a portrait orientation event comes
 * from a rotation requested earlier, which a busy device can deliver late.
 */
export function isLandscapeLocked() {
  return lockedOrientation === 'landscape'
}

// The screen reports a turn once its rotation animation ends, about 300 ms
// after the request, but up to a second on a busy device. The user can hardly
// turn the device again this soon.
const REQUESTED_TURN_MS = 1500
let requestedTurnUntil = 0

// iPads keep their own orientation whatever the app requests, see
// AppDelegate.swift, so only the user turns them. Their web view identifies
// itself as a Mac.
const isIPad = /ipad|macintosh/i.test(navigator.userAgent)

/**
 * Whether an orientation event can come from a turn that the app requested,
 * also from one that a newer request has replaced, rather than from the user
 * turning the device.
 */
export function isRequestedTurnPending() {
  return performance.now() < requestedTurnUntil
}

/**
 * @param {'portrait' | 'landscape' | null} orientation `null` frees the screen.
 * @param {string} [type] The exact orientation to lock
 */
function requestOrientation(orientation, type) {
  const current = globalThis.screen?.orientation?.type ?? ''
  // Large Android screens can ignore the lock too, so freeing it only turns a
  // screen that it holds.
  const canTurn = !isIPad && (isRequestedTurnPending() || (orientation
    ? !current.startsWith(orientation)
    : lockedOrientation !== null && current.startsWith(lockedOrientation)))
  lockedOrientation = orientation
  const request = orientation
    ? ScreenOrientation.lock({ type: type ?? (orientation === 'landscape' ? OrientationType.LANDSCAPE : OrientationType.PORTRAIT) })
    : ScreenOrientation.unlock()
  if (canTurn) {
    const expectTurn = () => { requestedTurnUntil = performance.now() + REQUESTED_TURN_MS }
    expectTurn()
    // A busy device can take a while to apply the request.
    request.then(expectTurn, () => {})
  }
  return request
}

export function getFullscreenAspectRatio(videoAspectRatio, shortsPlayer) {
  return videoAspectRatio > 0 ? videoAspectRatio : shortsPlayer ? 9 / 16 : null
}

export function shouldRotateFullscreenToLandscape(fullscreen, video, enabled = true, aspectRatio = null) {
  const videoAspectRatio = video?.videoWidth > 0 && video?.videoHeight > 0
    ? video.videoWidth / video.videoHeight
    : aspectRatio

  return Boolean(
    enabled &&
    fullscreen &&
    videoAspectRatio > 1
  )
}

export function setLandscapeOrientation(landscape) {
  return requestOrientation(landscape ? 'landscape' : null)
}

/**
 * Turns the screen to the orientation, also while the system locks rotation.
 * @param {'portrait' | 'landscape'} orientation
 */
export function lockScreenOrientation(orientation) {
  return requestOrientation(orientation)
}

/** @param {() => boolean} stillWanted Checked once the orientation is known. */
export async function lockCurrentOrientation(stillWanted) {
  const { type } = await ScreenOrientation.getCurrentOrientation()
  if (!stillWanted()) return
  await requestOrientation(type.startsWith('landscape') ? 'landscape' : 'portrait', type)
}

export async function setFullscreenOrientation(fullscreen, video, enabled = true, aspectRatio = null) {
  if (!Capacitor.isNativePlatform()) return

  // Track replacement briefly clears the video size. Keep the current lock
  // until the new dimensions arrive unless metadata already has its aspect ratio.
  if (fullscreen && enabled && !(video?.videoWidth > 0 && video?.videoHeight > 0) && !(aspectRatio > 0)) return

  return setLandscapeOrientation(shouldRotateFullscreenToLandscape(fullscreen, video, enabled, aspectRatio))
}

export async function openNotificationSettings() {
  if (!Capacitor.isNativePlatform()) return

  try {
    await SettingsLauncher.openNotificationSettings()
  } catch {
    await SettingsLauncher.openAppSettings()
  }
}
