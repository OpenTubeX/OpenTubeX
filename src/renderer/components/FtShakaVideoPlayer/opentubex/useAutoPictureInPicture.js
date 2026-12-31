import { isAppHidden } from '../../../helpers/appVisibility.js'
import { computed, inject, watch } from 'vue'

import store from '../../../store/index'
import { watchNavigationKey } from '../../../tabs/TabContext'
import { setAndroidAutoPictureInPicture } from '../../../helpers/androidUi'
import { bindIosAutoPictureInPicture } from '../../../helpers/player/iosAutoPictureInPicture'
import {
  applyFocusState,
  applyMinimizedState,
  applyPictureInPictureState,
  BLUR_TRIGGER_RECHECK_DELAY_MS,
  createAutoPictureInPictureState,
  markPictureInPictureRequested,
  markPictureInPictureRequestFailed,
  resolveAndroidAutoPictureInPictureUpdate,
  resolveAutoPictureInPictureAction,
  shouldAutoPictureInPicture
} from './autoPictureInPictureState'

// Chrome closes a window that it offered once its tab shows again. Closing it at
// the same time leaves the page stuck in Picture-in-Picture, so let Chrome go first.
const BROWSER_EXIT_DELAY_MS = 300

// Android browsers open Picture-in-Picture as an app window of its own. The page
// loses focus as soon as a swipe to the home screen starts, and Android often
// closes a window that opens that early again. It blocks one that opens after the
// home screen has taken over.
const ANDROID_BROWSER_BLUR_DELAY_MS = 300
const isAndroidBrowser = !process.env.IS_NATIVE && /android/i.test(navigator.userAgent)

/**
 * OpenTubeX tab-awareness and automatic Picture-in-Picture behavior.
 *
 * @param {{
 *   getUi: () => import('shaka-player').ui.Overlay | null,
 *   props: { format: string },
 *   video: import('vue').Ref<HTMLVideoElement | null>,
 *   tabId: string | null,
 *   isActiveTab: import('vue').ComputedRef<boolean>,
 *   isCrossTabMiniPlayerPresented: import('vue').Ref<boolean>,
 *   isPictureInPictureRestorePending: () => boolean,
 *   initialState: import('./autoPictureInPictureState').AutoPictureInPictureState | null
 * }} options
 */
export function useAutoPictureInPicture({
  getUi,
  props,
  video,
  tabId,
  isActiveTab,
  isCrossTabMiniPlayerPresented,
  isPictureInPictureRestorePending,
  initialState
}) {
  const watchNavigation = inject(watchNavigationKey, null)
  const isPictureInPictureTabActive = computed(() => watchNavigation?.tabPresented.value ?? isActiveTab.value)
  const isAndroidPictureInPictureTarget = computed(() => isActiveTab.value || isCrossTabMiniPlayerPresented.value)
  const autoPictureInPictureTriggers = computed(() => store.getters.getAutoPictureInPictureTriggers)
  const mobileAutoPictureInPicture = computed(() => store.getters.getMobileAutoPictureInPicture)

  // The web app has no tabs of its own. Switching browser tabs hides the app, as minimizing does.
  const triggerOnTabChange = computed(() => process.env.IS_ELECTRON && !store.getters.getKeepPlayingOnNavigation && autoPictureInPictureTriggers.value.includes('tab'))
  const triggerOnMinimize = computed(() => autoPictureInPictureTriggers.value.includes('minimize'))
  const triggerOnBlur = computed(() => autoPictureInPictureTriggers.value.includes('blur'))
  const autoPipEnabled = computed(() => autoPictureInPictureTriggers.value.length > 0)

  // In Electron the minimized state is driven by native window events (see setup below),
  // because document visibility doesn't change on minimize on Wayland. Other
  // platforms use app visibility, which also covers browser-tab switches.
  const state = createAutoPictureInPictureState(initialState ?? {
    windowMinimized: !process.env.IS_ELECTRON && isAppHidden(),
    windowFocused: document.hasFocus()
  })
  let removeIosBackgroundListener = null
  let removeMinimizedListener = null
  let removeFocusedListener = null
  let blurTriggerRecheckTimeout = null
  let browserExitTimeout = null
  let browserBlurTimeout = null
  let stalePictureInPictureRecovery = null
  let autoPictureInPictureTornDown = false
  let lastPictureInPictureRequest = 0
  let wasAndroidPictureInPictureTarget = isAndroidPictureInPictureTarget.value

  function canAutoPipNow() {
    if (!autoPipEnabled.value || props.format === 'audio') return false

    const videoElement = video.value
    // An automatic PiP window stays open when its video pauses or ends, so the
    // next video of a playlist or the queue starts in it as well.
    return !!videoElement && (state.autoPipActive || (!videoElement.ended && !videoElement.paused))
  }

  function shouldAutoPipNow() {
    return shouldAutoPictureInPicture(state, {
      canAutoPip: canAutoPipNow(),
      isActiveTab: isPictureInPictureTabActive.value,
      triggerOnTabChange: triggerOnTabChange.value,
      triggerOnMinimize: triggerOnMinimize.value,
      triggerOnBlur: triggerOnBlur.value
    })
  }

  /**
   * @param {boolean} enabled
   */
  function requestPictureInPicture(enabled) {
    if (process.env.IS_ELECTRON) {
      window.ftElectron.requestPiP(tabId, enabled)
      return true
    }

    const ui = getUi()
    if (!ui) return false

    try {
      const controls = ui.getControls()
      if (controls.isPiPEnabled() !== enabled) {
        // Browsers refuse it some seconds after the last click. Shaka reports
        // that only through an event, so check what it did.
        const request = ++lastPictureInPictureRequest
        controls.togglePiP().then(() => {
          if (request === lastPictureInPictureRequest && state.pendingPipTarget === enabled && controls.isPiPEnabled() !== enabled) {
            markPictureInPictureRequestFailed(state)
          }
        })
      }
      return true
    } catch (error) {
      console.warn('Auto Picture-in-Picture: togglePiP failed', error)
      return false
    }
  }

  function updateAutoPip() {
    // UIKit initiates iOS PiP before WebKit's visibility events arrive.
    if (process.env.IS_IOS) return
    if (process.env.IS_ANDROID) {
      const videoElement = video.value
      const isPresented = isAndroidPictureInPictureTarget.value
      const enabled = resolveAndroidAutoPictureInPictureUpdate(
        isPresented,
        mobileAutoPictureInPicture.value,
        props.format,
        videoElement,
        { wasPresented: wasAndroidPictureInPictureTarget }
      )
      wasAndroidPictureInPictureTarget = isPresented
      if (enabled === null) return
      setAndroidAutoPictureInPicture(
        enabled,
        videoElement
      ).catch(error => console.warn('Failed to configure Android auto Picture-in-Picture:', error))
      return
    }

    if (recoverStalePictureInPicture()) return

    const ui = getUi()
    if (!ui) return

    const controls = ui.getControls?.()
    if (!controls) return

    const action = resolveAutoPictureInPictureAction(state, {
      wantPip: shouldAutoPipNow(),
      inPip: controls.isPiPEnabled()
    })

    if (action === 'enter') {
      if (!controls.isPiPAllowed()) return

      markPictureInPictureRequested(state, true)
      if (!requestPictureInPicture(true)) {
        markPictureInPictureRequestFailed(state)
      }
    } else if (action === 'exit') {
      if (process.env.IS_ELECTRON) {
        exitAutoPip()
      } else {
        clearTimeout(browserExitTimeout)
        browserExitTimeout = setTimeout(() => {
          const inPip = !!getUi()?.getControls()?.isPiPEnabled()
          if (resolveAutoPictureInPictureAction(state, { wantPip: shouldAutoPipNow(), inPip }) === 'exit') exitAutoPip()
        }, BROWSER_EXIT_DELAY_MS)
      }
    }
  }

  function exitAutoPip() {
    markPictureInPictureRequested(state, false)
    if (!requestPictureInPicture(false)) {
      markPictureInPictureRequestFailed(state)
    }
  }

  /**
   * Enters Picture-in-Picture when the browser offers it because the app got
   * hidden. Chromium allows it then without a recent click.
   */
  function handleContentOccluded() {
    // The events that report this may only follow
    state.windowMinimized = true
    applyFocusState(state, false)
    const controls = getUi()?.getControls()
    if (!shouldAutoPipNow() || !controls?.isPiPAllowed() || controls.isPiPEnabled()) return

    // Replaces a request from the same tab switch, which the browser refuses without a click
    markPictureInPictureRequested(state, true)
    if (!requestPictureInPicture(true)) markPictureInPictureRequestFailed(state)
  }

  function refreshFocusState() {
    clearTimeout(browserBlurTimeout)
    applyFocusState(state, document.hasFocus())
    updateAutoPip()
  }

  function handleBrowserBlur() {
    // Only opening has to wait. An open window must not close on an outdated focus.
    if (!isAndroidBrowser || state.autoPipActive) {
      refreshFocusState()
      return
    }
    clearTimeout(browserBlurTimeout)
    browserBlurTimeout = setTimeout(refreshFocusState, ANDROID_BROWSER_BLUR_DELAY_MS)
  }

  function handleMinimizedState(minimized) {
    applyMinimizedState(state, minimized)
    if (!minimized) {
      // The blur trigger stays disarmed until the document is focused again. Re-check
      // shortly after in case the restore doesn't emit a focus event at all.
      clearTimeout(blurTriggerRecheckTimeout)
      blurTriggerRecheckTimeout = setTimeout(refreshFocusState, BLUR_TRIGGER_RECHECK_DELAY_MS)
    }
    updateAutoPip()
  }

  function handleFocusedState(focused) {
    applyFocusState(state, focused)
    updateAutoPip()
  }

  function initializeActiveTab() {
    applyFocusState(state, document.hasFocus())
    if (!process.env.IS_ELECTRON) {
      state.windowMinimized = isAppHidden()
    }
    updateAutoPip()
  }

  function recoverStalePictureInPicture() {
    const pictureInPictureElement = document.pictureInPictureElement
    const ownerTabId = pictureInPictureElement
      ?.closest('.ftVideoPlayer')
      ?.getAttribute('data-tab-id')
    const ownerTabStillMounted = ownerTabId != null && [...document.querySelectorAll('.tabContent')]
      .some(tabContent => tabContent.getAttribute('data-tab-id') === ownerTabId)

    if (
      isPictureInPictureRestorePending() ||
      pictureInPictureElement?.isConnected !== false ||
      (ownerTabId !== tabId && ownerTabStillMounted)
    ) {
      return false
    }

    const videoElement = video.value
    if (
      stalePictureInPictureRecovery ||
      !videoElement ||
      videoElement.readyState < HTMLMediaElement.HAVE_METADATA
    ) {
      return true
    }

    const keepPictureInPicture = shouldAutoPipNow()
    let recoverySucceeded = false
    markPictureInPictureRequested(state, true, { automatic: keepPictureInPicture })
    stalePictureInPictureRecovery = (async () => {
      await videoElement.requestPictureInPicture()
      if (keepPictureInPicture && !autoPictureInPictureTornDown) return

      markPictureInPictureRequested(state, false)
      await document.exitPictureInPicture()
    })()
      .then(() => {
        recoverySucceeded = true
      })
      .catch(error => {
        markPictureInPictureRequestFailed(state)
        console.warn('Failed to recover stale Picture-in-Picture:', error)
      })
      .finally(() => {
        stalePictureInPictureRecovery = null
        if (recoverySucceeded && !autoPictureInPictureTornDown) updateAutoPip()
      })

    return true
  }

  function setupAutoPictureInPicture() {
    if (process.env.IS_IOS) {
      removeIosBackgroundListener = bindIosAutoPictureInPicture({
        getVideo: () => video.value,
        isEnabled: () => mobileAutoPictureInPicture.value &&
          isAndroidPictureInPictureTarget.value && props.format !== 'audio'
      })
    } else if (process.env.IS_CAPACITOR) {
      video.value?.addEventListener('play', updateAutoPip)
      video.value?.addEventListener('pause', updateAutoPip)
      video.value?.addEventListener('ended', updateAutoPip)
      updateAutoPip()
    } else if (process.env.IS_ELECTRON) {
      removeMinimizedListener = window.ftElectron.handleWindowMinimizedState(handleMinimizedState)
      removeFocusedListener = window.ftElectron.handleWindowFocusedState(handleFocusedState)
    } else {
      document.addEventListener('visibilitychange', initializeActiveTab)
      window.addEventListener('focus', refreshFocusState)
      window.addEventListener('blur', handleBrowserBlur)
    }
    recoverStalePictureInPicture()
  }

  /**
   * Reports an observed Picture-in-Picture transition of this player.
   *
   * @param {boolean} inPip
   */
  function notifyPictureInPictureState(inPip) {
    if (applyPictureInPictureState(state, inPip, { triggerActive: shouldAutoPipNow() })) {
      updateAutoPip()
    }
  }

  /**
   * Restores PiP without letting an active automatic trigger request a second
   * toggle before Chromium reports the first one.
   *
   * @param {boolean} automatic
   */
  function restorePictureInPicture(automatic) {
    markPictureInPictureRequested(state, true, { automatic })
    if (!requestPictureInPicture(true)) {
      markPictureInPictureRequestFailed(state)
    }
  }

  function teardownAutoPictureInPicture() {
    autoPictureInPictureTornDown = true
    if (process.env.IS_IOS) {
      removeIosBackgroundListener?.()
    } else if (process.env.IS_CAPACITOR) {
      video.value?.removeEventListener('play', updateAutoPip)
      video.value?.removeEventListener('pause', updateAutoPip)
      video.value?.removeEventListener('ended', updateAutoPip)
      if (isAndroidPictureInPictureTarget.value || wasAndroidPictureInPictureTarget) {
        setAndroidAutoPictureInPicture(false, video.value).catch(() => {})
      }
    } else if (process.env.IS_ELECTRON) {
      removeMinimizedListener?.()
      removeFocusedListener?.()
    } else {
      document.removeEventListener('visibilitychange', initializeActiveTab)
      window.removeEventListener('focus', refreshFocusState)
      window.removeEventListener('blur', handleBrowserBlur)
    }
    clearTimeout(blurTriggerRecheckTimeout)
    clearTimeout(browserExitTimeout)
    clearTimeout(browserBlurTimeout)
  }

  watch([
    autoPictureInPictureTriggers,
    triggerOnTabChange,
    mobileAutoPictureInPicture,
    isActiveTab,
    isPictureInPictureTabActive,
    isAndroidPictureInPictureTarget,
  ], updateAutoPip)

  return {
    getAutoPictureInPictureState: () => ({ ...state }),
    handleContentOccluded,
    initializeActiveTab,
    notifyPictureInPictureState,
    restorePictureInPicture,
    setupAutoPictureInPicture,
    teardownAutoPictureInPicture,
    updateAutoPip,
  }
}
