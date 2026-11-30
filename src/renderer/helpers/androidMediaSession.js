import { registerPlugin } from '@capacitor/core'

export const ANDROID_MEDIA_SESSION_ACTIONS = [
  'play',
  'pause',
  'stop',
  'seekbackward',
  'seekforward',
  'seekto',
  'previoustrack',
  'nexttrack',
]

const SUPPORTED_ACTIONS = new Set(ANDROID_MEDIA_SESSION_ACTIONS)

const AndroidMediaSession = process.env.IS_CAPACITOR
  ? registerPlugin(process.env.IS_IOS ? 'IOSMediaSession' : 'AndroidMediaSession')
  : null
let lastSentPayload = null
let lastSentAt = 0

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
} = {}) {
  const duration = Math.max(0, finiteOr(positionState?.duration, 0))
  const position = Math.min(duration, Math.max(0, finiteOr(positionState?.position, 0)))
  const playbackRate = Math.max(0, finiteOr(positionState?.playbackRate, 1))

  return {
    playbackState: ['playing', 'paused'].includes(playbackState) ? playbackState : 'none',
    title: typeof metadata?.title === 'string' ? metadata.title : '',
    artist: typeof metadata?.artist === 'string' ? metadata.artist : '',
    artwork: typeof metadata?.artwork?.[0]?.src === 'string' ? metadata.artwork[0].src : '',
    duration,
    position,
    playbackRate,
    actions: Object.entries(actionHandlers)
      .filter(([action, handler]) => SUPPORTED_ACTIONS.has(action) && typeof handler === 'function')
      .map(([action]) => action),
  }
}

// Android advances a playing position from its rate on its own, so only a
// seek or a stall needs a position update.
const POSITION_DRIFT_TOLERANCE_SECONDS = 1

export function shouldSendAndroidMediaSessionState(previous, next, elapsedMs) {
  if (!previous) return true
  if (JSON.stringify({ ...previous, position: 0 }) !== JSON.stringify({ ...next, position: 0 })) return true
  // iOS restarts the position's clock when late artwork arrives. Its updates
  // stay in the app, so they keep correcting that every second.
  if (process.env.IS_IOS) return elapsedMs >= 1000
  if (previous.playbackState !== 'playing') return next.position !== previous.position
  const expected = Math.min(previous.duration, previous.position + elapsedMs / 1000 * previous.playbackRate)
  return Math.abs(next.position - expected) > POSITION_DRIFT_TOLERANCE_SECONDS
}

export function updateAndroidMediaSession(state) {
  if (!AndroidMediaSession) return

  const payload = createAndroidMediaSessionState(state)
  const now = performance.now()
  if (!shouldSendAndroidMediaSessionState(lastSentPayload, payload, now - lastSentAt)) return
  lastSentPayload = payload
  lastSentAt = now
  const operation = payload.playbackState === 'none'
    ? AndroidMediaSession.clear()
    : AndroidMediaSession.update({ state: payload })
  operation.catch(error => {
    if (lastSentPayload === payload) lastSentPayload = null
    console.error('Failed to update Android media controls', error)
  })
}

/** @param {boolean} ignored */
export function setAndroidMediaButtonsIgnored(ignored) {
  if (!AndroidMediaSession || process.env.IS_IOS) return
  AndroidMediaSession.setIgnoreMediaButtons({ ignored }).catch(error => {
    console.error('Failed to update Android media button handling', error)
  })
}

export async function addAndroidMediaSessionActionListener(listener) {
  if (!AndroidMediaSession) return () => {}
  const handle = await AndroidMediaSession.addListener('action', listener)
  return () => handle.remove()
}

export function shouldPauseAndroidPlaybackOnAppStateChange(isActive, continuePlayback) {
  return !isActive && !continuePlayback
}
