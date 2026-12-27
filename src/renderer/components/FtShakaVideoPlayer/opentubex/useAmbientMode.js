import { isAppHidden } from '../../../helpers/appVisibility.js'
import { ambientBackdropCanvas } from '../../../helpers/ambientBackdrop.js'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const AMBIENT_FRAME_INTERVAL_MS = 100
const AMBIENT_FRAME_BLEND_ALPHA = 0.14
const AMBIENT_FRAME_SETTLE_TICKS = 16
// Chromium draws canvases with fewer than 128 * 129 pixels without the GPU, and copies
// each video frame out of GPU memory for them, which takes more power on phones
// than the rest of the glow.
const AMBIENT_FRAME_WIDTH = 192
const AMBIENT_FRAME_HEIGHT = 108
// The blurred glow reaches past its canvas.
const AMBIENT_VISIBILITY_MARGIN = '64px'
// The window's backdrop is blurred on its small canvas and scaled up, because a
// blur filter across the whole window would be redrawn on every scroll frame.
export const AMBIENT_BACKDROP_WIDTH = 48
export const AMBIENT_BACKDROP_HEIGHT = 27
const AMBIENT_BACKDROP_BLUR = 3

// The player whose frame the shared backdrop shows. Another player clears it
// before it shows, so a new player never shows its predecessor's frame.
/** @type {object | null} */
let backdropOwner = null

/**
 * Renders low-resolution video frames for the ambient glow behind the player,
 * and for Expanded Ambient Mode's backdrop behind the whole window.
 * @param {object} options
 * @param {import('vue').ComputedRef<boolean>} options.enabled whether the glow around the player shows
 * @param {import('vue').ComputedRef<boolean>} options.backdropEnabled whether to draw the window's backdrop
 * @param {import('vue').ComputedRef<boolean>} options.fullscreen whether the glow shows on the fullscreen canvas instead of the page's
 * @param {import('vue').Ref<boolean>} options.mirrored
 * @param {import('vue').Ref<number>} options.rotation clockwise, in degrees
 * @param {import('vue').Ref<HTMLVideoElement | null>} options.video
 */
export function useAmbientMode({ enabled: glowEnabled, backdropEnabled, fullscreen, mirrored, rotation, video }) {
  const enabled = computed(() => glowEnabled.value || backdropEnabled.value)
  const backdropToken = {}

  /** @type {import('vue').Ref<HTMLCanvasElement | null>} */
  const ambientCanvas = ref(null)
  /** @type {import('vue').Ref<HTMLCanvasElement | null>} */
  const ambientLayoutCanvas = ref(null)
  /** @type {import('vue').Ref<HTMLCanvasElement | null>} */
  const ambientFullscreenCanvas = ref(null)

  /** @type {number|null} */
  let frameInterval = null
  /** @type {HTMLVideoElement | null} */
  let playbackListenersAttached = null
  let lastVideoTime = -1
  let blendTicksRemaining = 0
  let hasAmbientFrame = false
  let hasLoggedRenderError = false
  /** @type {IntersectionObserver | null} */
  let visibilityObserver = null
  /** The canvases that are on screen, once the observer has reported them. */
  const visibleCanvases = new Set()
  let visibilityKnown = false

  // A player scrolled off the page, or hidden in a background tab, draws no glow.
  // The backdrop fills the window, so it is always on screen.
  function isOffScreen() {
    return !backdropEnabled.value && visibilityKnown && visibleCanvases.size === 0
  }

  function drawAmbientFrame() {
    const canvas = ambientCanvas.value
    const videoElement = video.value

    // The element only shows up once the player is ready, so keep trying until
    // there is something to listen to.
    attachPlaybackListeners()

    const videoTimeChanged = videoElement?.currentTime !== lastVideoTime

    if (!enabled.value || isAppHidden() || isOffScreen() || !canvas || !videoElement ||
      videoElement.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      (!videoTimeChanged && blendTicksRemaining === 0)) {
      // Nothing left to draw and no new frames coming: 'play' restarts the timer.
      // While the app is hidden or the glow is off screen, showing it again
      // restarts the timer.
      if (isAppHidden() || isOffScreen() || (playbackListenersAttached && videoElement?.paused && blendTicksRemaining === 0)) {
        pauseAmbientTicking()
      }

      return
    }

    const context = canvas.getContext('2d')
    if (!context) {
      return
    }

    if (videoTimeChanged) {
      blendTicksRemaining = AMBIENT_FRAME_SETTLE_TICKS
    }

    const wasInitialized = hasAmbientFrame
    try {
      context.globalAlpha = wasInitialized ? AMBIENT_FRAME_BLEND_ALPHA : 1
      // Match the glow to a rotated or mirrored video, stretching a quarter
      // turn over the whole canvas like any other frame.
      const quarterTurned = rotation.value % 180 !== 0
      const width = quarterTurned ? canvas.height : canvas.width
      const height = quarterTurned ? canvas.width : canvas.height
      context.setTransform(mirrored.value ? -1 : 1, 0, 0, 1, canvas.width / 2, canvas.height / 2)
      context.rotate(rotation.value * Math.PI / 180)
      context.drawImage(videoElement, -width / 2, -height / 2, width, height)
      hasAmbientFrame = true
      lastVideoTime = videoElement.currentTime
      blendTicksRemaining = wasInitialized ? Math.max(0, blendTicksRemaining - 1) : 0

      if (glowEnabled.value) copyToShownCanvas(canvas)
      if (backdropEnabled.value) drawBackdrop(canvas)
    } catch (error) {
      if (!hasLoggedRenderError) {
        console.warn('Unable to render ambient mode frame', error)
        hasLoggedRenderError = true
      }
    } finally {
      context.globalAlpha = 1
      context.resetTransform()
    }
  }

  /** @param {HTMLCanvasElement} canvas */
  function copyToShownCanvas(canvas) {
    const shownCanvas = fullscreen.value ? ambientFullscreenCanvas.value : ambientLayoutCanvas.value
    const context = shownCanvas?.getContext('2d')
    if (!shownCanvas || !context) return
    context.clearRect(0, 0, shownCanvas.width, shownCanvas.height)
    context.drawImage(canvas, 0, 0, shownCanvas.width, shownCanvas.height)
  }

  function startAmbientFrames() {
    if (frameInterval !== null) {
      return
    }

    lastVideoTime = -1
    blendTicksRemaining = 0
    hasAmbientFrame = false
    if (backdropEnabled.value && backdropOwner !== backdropToken) clearBackdrop()
    drawAmbientFrame()
    resumeAmbientTicking()
  }

  function stopAmbientFrames() {
    pauseAmbientTicking()
    detachPlaybackListeners()
  }

  function resumeAmbientTicking() {
    if (frameInterval !== null || !enabled.value || isAppHidden() || isOffScreen()) {
      return
    }

    frameInterval = window.setInterval(drawAmbientFrame, AMBIENT_FRAME_INTERVAL_MS)
    attachPlaybackListeners()
  }

  function pauseAmbientTicking() {
    if (frameInterval !== null) {
      window.clearInterval(frameInterval)
      frameInterval = null
    }
  }

  // A paused video produces no new frames, so the timer stops itself once the
  // blend has settled (see drawAmbientFrame) and playing or seeking restarts it.
  function attachPlaybackListeners() {
    const videoElement = video.value
    if (!videoElement || playbackListenersAttached === videoElement) {
      return
    }

    detachPlaybackListeners()
    videoElement.addEventListener('play', resumeAmbientTicking)
    videoElement.addEventListener('seeked', resumeAmbientTicking)
    playbackListenersAttached = videoElement
  }

  function detachPlaybackListeners() {
    if (!playbackListenersAttached) {
      return
    }

    playbackListenersAttached.removeEventListener('play', resumeAmbientTicking)
    playbackListenersAttached.removeEventListener('seeked', resumeAmbientTicking)
    playbackListenersAttached = null
  }

  watch(enabled, (isEnabled) => {
    if (isEnabled) {
      startAmbientFrames()
    } else {
      stopAmbientFrames()
    }
  })

  // The backdrop may still show a frame of another video, so replace it at
  // once, even while paused.
  watch(backdropEnabled, (isEnabled) => {
    if (!isEnabled) return
    clearBackdrop()
    lastVideoTime = -1
    drawAmbientFrame()
    // The glow may have stopped the timer while it was off screen.
    resumeAmbientTicking()
  })

  // While the glow is hidden, the backdrop keeps the frames coming, which the
  // glow's own canvases miss, so they need the current one when it shows again.
  watch(glowEnabled, (isEnabled) => {
    if (!isEnabled || !backdropEnabled.value) return
    lastVideoTime = -1
    drawAmbientFrame()
  })

  // The canvas that shows now missed the frames since it was last shown.
  watch(fullscreen, () => {
    if (glowEnabled.value && ambientCanvas.value) copyToShownCanvas(ambientCanvas.value)
  })

  /** @param {HTMLCanvasElement} canvas */
  function drawBackdrop(canvas) {
    const backdrop = ambientBackdropCanvas.value
    const context = backdrop?.getContext('2d')
    if (!backdrop || !context) return
    context.clearRect(0, 0, backdrop.width, backdrop.height)
    // Browsers without canvas filters, such as older Safari versions, only scale the frame down.
    context.filter = `blur(${AMBIENT_BACKDROP_BLUR}px) saturate(1.05)`
    // Reach past the edges, where the blur would otherwise fade out.
    const overscan = AMBIENT_BACKDROP_BLUR * 2
    context.drawImage(canvas, -overscan, -overscan, backdrop.width + 2 * overscan, backdrop.height + 2 * overscan)
    context.filter = 'none'
    backdropOwner = backdropToken
  }

  function clearBackdrop() {
    const backdrop = ambientBackdropCanvas.value
    backdrop?.getContext('2d')?.clearRect(0, 0, backdrop.width, backdrop.height)
    backdropOwner = null
  }

  // Redraw at once, even while paused, instead of blending in the flip or turn.
  watch([mirrored, rotation], () => {
    if (enabled.value) {
      stopAmbientFrames()
      startAmbientFrames()
    }
  })

  onMounted(() => {
    const canvas = ambientCanvas.value
    if (!canvas) {
      return
    }

    canvas.width = AMBIENT_FRAME_WIDTH
    canvas.height = AMBIENT_FRAME_HEIGHT

    for (const mirrorCanvas of [ambientLayoutCanvas.value, ambientFullscreenCanvas.value]) {
      if (mirrorCanvas) {
        mirrorCanvas.width = AMBIENT_FRAME_WIDTH
        mirrorCanvas.height = AMBIENT_FRAME_HEIGHT
      }
    }

    visibilityObserver = new IntersectionObserver(entries => {
      const wasOffScreen = isOffScreen()
      for (const entry of entries) {
        if (entry.isIntersecting) {
          visibleCanvases.add(entry.target)
        } else {
          visibleCanvases.delete(entry.target)
        }
      }
      visibilityKnown = true
      if (!isOffScreen()) {
        // Start from the current frame instead of blending in the one from
        // before the player left the screen
        if (wasOffScreen) hasAmbientFrame = false
        resumeAmbientTicking()
      }
    }, { rootMargin: AMBIENT_VISIBILITY_MARGIN })
    for (const observed of [canvas, ambientLayoutCanvas.value, ambientFullscreenCanvas.value]) {
      if (observed) visibilityObserver.observe(observed)
    }

    if (enabled.value) {
      startAmbientFrames()
    }
  })

  function handleVisibilityChange() {
    if (!isAppHidden()) resumeAmbientTicking()
  }

  document.addEventListener('visibilitychange', handleVisibilityChange)

  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    visibilityObserver?.disconnect()
    visibleCanvases.clear()
    stopAmbientFrames()
    if (backdropOwner === backdropToken) clearBackdrop()
  })

  return {
    ambientCanvas,
    ambientFullscreenCanvas,
    ambientLayoutCanvas,
  }
}
