import { nextTick, onBeforeUnmount, watch } from 'vue'
import { bindAndroidFullscreen } from '../../../helpers/player/androidFullscreen'
import { bindIosFullscreen } from '../../../helpers/player/iosFullscreen'
import { bindMacFullscreen } from '../../../helpers/player/macFullscreen'
import { isRequestedTurnPending, setLandscapeOrientation, shouldRotateFullscreenToLandscape } from '../../../helpers/capacitorUi'
import {
  coverAndroidFullscreenEntry,
  prepareAndroidFullscreenRotation,
  uncoverAndroidFullscreenEntry,
  getAndroidDisplayOrientation,
} from '../../../helpers/androidUi'

/**
 * Connects the platforms' own full screen to the player, and keeps Android's full screen on screen until the device has turned back.
 * @param {import('./playerContext').PlayerContext & {
 *   fullscreenOrientation: import('./useFullscreenOrientation').FullscreenOrientation,
 *   fullscreenPanels: import('./useFullscreenPanels').FullscreenPanels,
 *   gestures: import('./useMobileGestures').MobileGestures,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   getAndroidFullscreenHost: () => any,
 * }} options
 */
export function usePlatformFullscreen({
  events,
  video,
  isActiveTab,
  fullscreenOrientation,
  fullscreenPanels,
  gestures,
  presentation,
  getAndroidFullscreenHost,
}) {
  let iosFullscreenCleanup = null
  let androidFullscreenCleanup = null
  let macFullscreenCleanup = null

  let androidFullscreenEntryCovered = false

  /** @type {(preserveOrientation?: boolean) => void} */
  let finishAndroidFullscreenExit = () => {}
  onBeforeUnmount(() => finishAndroidFullscreenExit())
  watch(isActiveTab, active => {
    if (!active) {
      finishAndroidFullscreenExit()
      fullscreenOrientation.setAndroidFullscreenRotationRequested(false)
    }
  })

  /** @param {Promise<void> | undefined} unlocked Settles once native code applied the exit orientation. */
  function retainAndroidFullscreenDuringRotation(unlocked) {
    if (!getAndroidFullscreenHost() || !fullscreenOrientation.getAndroidFullscreenRotationRequested()) return
    const portraitBeforeUnlock = window.innerHeight >= window.innerWidth

    // The device may have turned while fullscreen locked its display, even
    // when entry and exit viewports match. Retain the surface until an unlocked
    // orientation arrives, or the delayed native check confirms no rotation.
    const host = getAndroidFullscreenHost()
    host.setAttribute('popover', 'manual')
    host.showPopover()
    presentation.androidFullscreenHostActive.value = true
    fullscreenPanels.suppressPanelTransitions(5000)
    let restoredFrame = null
    const finish = (preserveOrientation = false) => {
      clearTimeout(timeout)
      cancelAnimationFrame(restoredFrame)
      window.removeEventListener('resize', resized)
      finishAndroidFullscreenExit = () => {}
      // When preserving the orientation, another fullscreen request takes over
      // this surface, including any swipe preview on it.
      if (!preserveOrientation) {
        fullscreenOrientation.setAndroidFullscreenRotationRequested(false)
        gestures.releaseMobileFullscreenSwipe()
      }
      if (host.matches(':popover-open')) host.hidePopover()
      host.removeAttribute('popover')
      presentation.androidFullscreenHostActive.value = document.fullscreenElement === host
      fullscreenPanels.suppressPanelTransitions(100)
    }
    const resized = () => {
      if ((window.innerHeight >= window.innerWidth) === portraitBeforeUnlock || restoredFrame !== null) return
      // Android's rotation already captured the swiped surface, and holds the
      // window until the rotated viewport has drawn.
      gestures.releaseMobileFullscreenSwipe()
      // Paint the restored viewport before replacing its fullscreen surface.
      restoredFrame = requestAnimationFrame(() => {
        restoredFrame = requestAnimationFrame(() => finish())
      })
    }
    // Auto-rotate or a different display can keep the device in landscape.
    // Only check for that case after allowing the rotation to settle. Never
    // replace the expected orientation with an immediate, potentially stale
    // read after unlock. If native rotation has arrived but the WebView has
    // not resized yet, keep protecting it until resize or the safety deadline.
    // A busy device can take seconds to apply the unlock itself, so the
    // settling time starts once it has, or after 5 s if it never answers.
    let settling = false
    const settle = () => {
      if (settling || finishAndroidFullscreenExit !== finish) return
      settling = true
      clearTimeout(timeout)
      timeout = window.setTimeout(() => {
        timeout = window.setTimeout(finish, 4500)
        getAndroidDisplayOrientation().then(orientation => {
          if (finishAndroidFullscreenExit !== finish) return
          if (orientation.startsWith('portrait') === portraitBeforeUnlock) finish()
        }).catch(() => {
          if (finishAndroidFullscreenExit === finish) finish()
        })
      }, 500)
    }
    let timeout = window.setTimeout(settle, 5000)
    Promise.resolve(unlocked).then(settle)
    finishAndroidFullscreenExit = finish
    window.addEventListener('resize', resized)
  }

  async function uncoverAndroidFullscreenEntryAfterUpdate(entered) {
    // Chromium can resolve the request before it dispatches fullscreenchange,
    // which applies the fullscreen layout. The cover times out if it never comes.
    if (entered && !presentation.isFullscreen.value) {
      await new Promise(resolve => document.addEventListener('fullscreenchange', resolve, { once: true }))
    }
    await nextTick()
    uncoverAndroidFullscreenEntry().catch(() => {})
  }

  /**
   * Connects the platform's own fullscreen to the player's fullscreen controls.
   * @param {shaka.ui.Controls} controls
   * @param {HTMLVideoElement} videoElement
   */
  function bindPlatformFullscreen(controls, videoElement) {
    if (process.env.IS_ANDROID) {
      androidFullscreenCleanup = bindAndroidFullscreen(controls, {
        isActive: () => isActiveTab.value,
        prepareEnter: async () => {
          finishAndroidFullscreenExit(true)
          // The orientation event must not start a competing popover entry.
          fullscreenOrientation.setAndroidFullscreenEntering(true)
          // The rotation hides the entry. Without one, cover it until finishEnter.
          androidFullscreenEntryCovered = window.innerHeight <= window.innerWidth ||
            !shouldRotateFullscreenToLandscape(true, video.value, fullscreenOrientation.rotateFullscreenToLandscape.value, fullscreenOrientation.fullscreenAspectRatio.value)
          await (androidFullscreenEntryCovered ? coverAndroidFullscreenEntry() : prepareAndroidFullscreenRotation()).catch(() => {})
          fullscreenOrientation.requestFullscreenOrientation(true)
        },
        finishEnter: entered => {
          fullscreenOrientation.setAndroidFullscreenEntering(false)
          if (androidFullscreenEntryCovered) {
            androidFullscreenEntryCovered = false
            uncoverAndroidFullscreenEntryAfterUpdate(entered)
          }
          if (!entered) {
            fullscreenOrientation.setAndroidFullscreenRotationRequested(false)
            setLandscapeOrientation(false).catch(() => {})
          }
        },
      })
    }
    if (process.env.IS_ELECTRON && process.platform === 'darwin') {
      macFullscreenCleanup = bindMacFullscreen(controls, {
        enterWindowFullscreen: () => window.ftElectron.enterWindowFullscreenForVideo(),
        leaveWindowFullscreen: () => window.ftElectron.leaveWindowFullscreenForVideo(),
      })
    }
    if (process.env.IS_IOS) {
      iosFullscreenCleanup = bindIosFullscreen(controls, {
        isEnabled: () => presentation.fullWindowEnabled.value,
        setEnabled: enabled => {
          if (enabled && !presentation.fullWindowEnabled.value) fullscreenOrientation.chosenFullscreenOrientation.value = null
          events.dispatchEvent(new CustomEvent('setFullWindow', { detail: enabled }))
        },
        // The screen keeps the orientation that the Rotate Screen button chose.
        // Fullscreen turns the screen itself, which must not toggle it again.
        canRotate: () => isActiveTab.value && !isRequestedTurnPending() && fullscreenOrientation.fullscreenOnRotationEnabled.value && videoElement.readyState > 0 &&
          !(presentation.fullWindowEnabled.value && fullscreenOrientation.chosenFullscreenOrientation.value),
      })
    }
  }

  function releasePlatformFullscreen() {
    androidFullscreenCleanup?.()
    androidFullscreenCleanup = null
    macFullscreenCleanup?.()
    macFullscreenCleanup = null
    iosFullscreenCleanup?.()
    iosFullscreenCleanup = null
  }

  return {
    getFinishAndroidFullscreenExit: () => finishAndroidFullscreenExit,
    retainAndroidFullscreenDuringRotation,
    bindPlatformFullscreen,
    releasePlatformFullscreen,
  }
}

/** @typedef {ReturnType<typeof usePlatformFullscreen>} PlatformFullscreen */
