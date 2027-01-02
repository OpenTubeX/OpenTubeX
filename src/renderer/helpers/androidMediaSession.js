import { registerPluginOnce } from './capacitorPlugins.js'
import { DEFAULT_MEDIA_NOTIFICATION_BUTTONS, getMediaNotificationActions, layoutMediaNotificationButtons } from './mediaNotificationButtons.js'

export const ANDROID_MEDIA_SESSION_ACTIONS = [
  'play',
  'pause',
  'stop',
  'seekbackward',
  'seekforward',
  'seekto',
  'previoustrack',
  'nexttrack',
  // Buttons that users can add to the notification, see mediaNotificationButtons.js
  'previouschapter',
  'nextchapter',
  'enableloop',
  'disableloop',
  // Saves a timestamp marker, offered by the notification and the system media controls
  'mark',
]

const SUPPORTED_ACTIONS = new Set(ANDROID_MEDIA_SESSION_ACTIONS)

// Despite the file's name, iOS registers its own plugin with the same methods.
const AndroidMediaSession = process.env.IS_CAPACITOR
  ? registerPluginOnce(process.env.IS_IOS ? 'IOSMediaSession' : 'AndroidMediaSession')
  : null
let lastSentPayload = null
let lastSentAt = 0
let lastState = null
let notificationButtons = DEFAULT_MEDIA_NOTIFICATION_BUTTONS
let pictureInPictureSeek = false
/** @type {{ rewindInterval?: number, skipInterval?: number }} */
let seekIntervals = {}

function finiteOr(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

/**
 * Converts the presented tab's browser media-session state into the small,
 * serializable payload understood by Android's foreground media service.
 */
export function createAndroidMediaSessionState({
  playbackState = 'none',
  metadata = null,
  positionState = null,
  actionHandlers = {},
} = {}, buttons = DEFAULT_MEDIA_NOTIFICATION_BUTTONS, seekInPictureInPicture = false) {
  const duration = Math.max(0, finiteOr(positionState?.duration, 0))
  const position = Math.min(duration, Math.max(0, finiteOr(positionState?.position, 0)))
  const playbackRate = Math.max(0, finiteOr(positionState?.playbackRate, 1))
  const actions = Object.entries(actionHandlers)
    .filter(([action, handler]) => SUPPORTED_ACTIONS.has(action) && typeof handler === 'function')
    .map(([action]) => action)
  const { left, right, extras } = layoutMediaNotificationButtons(getMediaNotificationActions(buttons, new Set(actions)))

  return {
    playbackState: ['playing', 'paused'].includes(playbackState) ? playbackState : 'none',
    title: typeof metadata?.title === 'string' ? metadata.title : '',
    artist: typeof metadata?.artist === 'string' ? metadata.artist : '',
    artwork: typeof metadata?.artwork?.[0]?.src === 'string' ? metadata.artwork[0].src : '',
    duration,
    position,
    playbackRate,
    actions,
    // The notification's buttons: left and right of play and pause, empty without one, and after them
    notificationActions: [left ?? '', right ?? '', ...extras],
    // Whether Picture-in-Picture prefers rewind and fast forward over previous and next
    pictureInPictureSeek: seekInPictureInPicture,
  }
}

// Android advances a playing position from its rate on its own, so only a
// seek or a stall needs a position update.
const POSITION_DRIFT_TOLERANCE_SECONDS = 1

function sameStringList(a, b) {
  if (a === b) return true
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function shouldSendAndroidMediaSessionState(previous, next, elapsedMs) {
  if (!previous) return true
  if (
    previous.playbackState !== next.playbackState ||
    previous.title !== next.title ||
    previous.artist !== next.artist ||
    previous.artwork !== next.artwork ||
    previous.duration !== next.duration ||
    previous.playbackRate !== next.playbackRate ||
    previous.pictureInPictureSeek !== next.pictureInPictureSeek ||
    previous.rewindInterval !== next.rewindInterval ||
    previous.skipInterval !== next.skipInterval ||
    !sameStringList(previous.actions, next.actions) ||
    !sameStringList(previous.notificationActions, next.notificationActions)
  ) return true
  // iOS restarts the position's clock when late artwork arrives. Its updates
  // stay in the app, so they keep correcting that every second.
  if (process.env.IS_IOS) return elapsedMs >= 1000
  if (previous.playbackState !== 'playing') return next.position !== previous.position
  const expected = Math.min(previous.duration, previous.position + elapsedMs / 1000 * previous.playbackRate)
  return Math.abs(next.position - expected) > POSITION_DRIFT_TOLERANCE_SECONDS
}

/**
 * @param {object} state the media session's state
 * @param {() => void} [onRefused] called when Android doesn't start or update the playback service for the latest state
 */
export function updateAndroidMediaSession(state, onRefused) {
  if (!AndroidMediaSession) return

  lastState = state
  const payload = { ...createAndroidMediaSessionState(state, notificationButtons, pictureInPictureSeek), ...seekIntervals }
  const now = performance.now()
  if (!shouldSendAndroidMediaSessionState(lastSentPayload, payload, now - lastSentAt)) return
  lastSentPayload = payload
  lastSentAt = now
  const operation = payload.playbackState === 'none'
    ? AndroidMediaSession.clear()
    : AndroidMediaSession.update({ state: payload })
  operation.catch(error => {
    console.error('Failed to update Android media controls', error)
    // A newer state gets its own answer.
    if (lastSentPayload !== payload) return
    lastSentPayload = null
    onRefused?.()
  })
}

/**
 * Sets the buttons of the media notification and updates a shown one.
 * @param {string[]} buttons
 */
export function setAndroidMediaNotificationButtons(buttons) {
  if (sameStringList(buttons, notificationButtons)) return
  notificationButtons = buttons
  if (lastState) updateAndroidMediaSession(lastState)
}

/**
 * Sets the buttons beside play and pause in Picture-in-Picture and updates shown ones.
 * @param {'previousNext' | 'seek'} buttons
 */
export function setAndroidPictureInPictureButtons(buttons) {
  const seek = buttons === 'seek'
  if (seek === pictureInPictureSeek) return
  pictureInPictureSeek = seek
  if (lastState) updateAndroidMediaSession(lastState)
}

/**
 * Sets the seconds that the system's rewind and fast forward buttons show and
 * seek by. Only iOS needs them, as its buttons come with their own.
 * @param {[rewindInterval: number, skipInterval: number]} intervals
 */
export function setIosSeekIntervals([rewindInterval, skipInterval]) {
  seekIntervals = { rewindInterval, skipInterval }
  if (lastState) updateAndroidMediaSession(lastState)
}

/** @param {boolean} ignored */
export function setAndroidMediaButtonsIgnored(ignored) {
  if (!AndroidMediaSession || process.env.IS_IOS) return
  AndroidMediaSession.setIgnoreMediaButtons({ ignored }).catch(error => {
    console.error('Failed to update Android media button handling', error)
  })
}

/** @param {boolean} enabled whether next and previous keys seek instead of changing videos */
export function setAndroidMediaButtonsSeek(enabled) {
  if (!AndroidMediaSession || process.env.IS_IOS) return
  AndroidMediaSession.setSeekWithMediaButtons({ enabled }).catch(error => {
    console.error('Failed to update Android media button seeking', error)
  })
}

export async function addAndroidMediaSessionActionListener(listener) {
  if (!AndroidMediaSession) return () => {}
  const handle = await AndroidMediaSession.addListener('action', listener)
  return () => handle.remove()
}

/**
 * Calls the listener when the headphones or Bluetooth device playing the audio
 * disconnect, before the device switches the audio to its speaker.
 * @param {() => void} listener
 * @returns {Promise<() => void>} Stops listening
 */
export async function addAudioOutputLostListener(listener) {
  if (!AndroidMediaSession) return () => {}
  const handle = await AndroidMediaSession.addListener('audioOutputLost', listener)
  return () => handle.remove()
}

export function shouldPauseAndroidPlaybackOnAppStateChange(isActive, continuePlayback) {
  return !isActive && !continuePlayback
}

/**
 * The device's media volume from 0 to 1. Unlike `@capawesome/capacitor-volume`
 * on iOS, this leaves the audio session that WebKit plays through alone.
 * @returns {Promise<number>}
 */
export async function getDeviceMediaVolume() {
  if (!AndroidMediaSession) throw new Error('The device media volume is only available in the mobile app')
  return (await AndroidMediaSession.getMediaVolume()).volume
}

/**
 * Calls the listener with whether the device's media volume is 0, first with
 * its current state (`initial` is true) and then on every change. Platforms
 * other than Android and iOS never call it.
 * @param {(muted: boolean, initial: boolean) => void} listener
 * @returns {() => void} Stops listening
 */
export function watchDeviceMediaVolumeMuted(listener) {
  if (!AndroidMediaSession) return () => {}

  let stopped = false
  let handle = null
  // A change that arrives before the first reading is newer than it.
  let changed = false
  AndroidMediaSession.addListener('mediaVolume', ({ volume }) => {
    changed = true
    if (!stopped) listener(volume === 0, false)
  }).then(listenerHandle => {
    handle = listenerHandle
    if (stopped) {
      handle.remove()
      return
    }
    return getDeviceMediaVolume().then(volume => {
      if (!stopped && !changed) listener(volume === 0, true)
    })
  }).catch(error => {
    console.error('Failed to watch the device media volume', error)
  })

  return () => {
    stopped = true
    handle?.remove()
  }
}
