import { watch } from 'vue'
import store from '../../../store/index'
import {
  setAndroidNavigationBarVisible,
  setAndroidStatusBarVisible,
  setAndroidTransientSystemBars,
  setVideoBehindStatusBar,
  shouldShowAndroidStatusBar,
} from '../../../helpers/androidUi'
import { isMobilePlayer } from '../../../helpers/mobilePlayer'

/**
 * Shows and hides Android's status and navigation bars together with the full screen controls.
 * @param {import('./playerContext').PlayerContext & {
 *   playerInterface: import('./usePlayerInterface').PlayerInterface,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   touchControlsLock: ReturnType<typeof import('./useTouchControlsLock').useTouchControlsLock>,
 *   getAndroidRotationFullscreen: () => boolean,
 * }} options
 */
export function useAndroidSystemBars({
  video,
  isActiveTab,
  getUi,
  playerInterface,
  presentation,
  touchControlsLock,
  getAndroidRotationFullscreen,
}) {
  /** @type {MutationObserver|null} */
  let fullscreenControlsVisibilityObserver = null
  let androidStatusBarVisible = true
  let androidTransientSystemBars = false
  let androidNavigationBarHiddenForFullscreen = false
  let videoBehindStatusBar = false

  function handleSubMenuOpen() {
    playerInterface.isSubMenuOpened.value = true
  }

  function handleSubMenuClose() {
    playerInterface.isSubMenuOpened.value = false
  }

  function syncAndroidStatusBarVisibility() {
    const controlsContainer = getUi()?.getControls().getControlsContainer()
    if (
      isMobilePlayer() &&
      video.value?.ended &&
      controlsContainer?.hasAttribute('shown') === false
    ) {
      controlsContainer.setAttribute('shown', 'true')
    }
    playerInterface.shakaControlsShown.value = controlsContainer?.hasAttribute('shown') === true
    syncAndroidNavigationBarVisibility()
    const active = isActiveTab.value
    const fullscreen = presentation.isNativeFullscreenActive() || getAndroidRotationFullscreen()
    const keepHidden = !process.env.IS_IOS && store.getters.getKeepStatusBarHiddenInFullscreen
    syncAndroidTransientSystemBars(active && fullscreen && keepHidden)
    // Android's fullscreen stays on screen after it ended, until the display has turned back.
    syncVideoBehindStatusBar(active && (fullscreen || presentation.androidFullscreenHostActive.value))
    const visible = shouldShowAndroidStatusBar({
      active,
      fullscreen,
      controlsShown: !process.env.IS_IOS && !touchControlsLock.touchControlsLocked.value && controlsContainer?.hasAttribute('shown') === true,
      keepHidden,
    })
    if (visible === androidStatusBarVisible) return

    androidStatusBarVisible = visible
    // An edge swipe reveals both system bars. Hide them again with the controls.
    if (!visible && !process.env.IS_IOS) setAndroidNavigationBarVisible(false).catch(() => {})
    setAndroidStatusBarVisible(visible).catch(error => {
      androidStatusBarVisible = !visible
      console.error('Failed to update Android status bar visibility:', error)
    })
  }

  function syncVideoBehindStatusBar(isBehind) {
    if (isBehind === videoBehindStatusBar) return
    videoBehindStatusBar = isBehind
    setVideoBehindStatusBar(isBehind).catch(error => console.error('Failed to update the status bar icons:', error))
  }

  // The bar behavior belongs to the window, so only the fullscreen player sets it.
  function syncAndroidTransientSystemBars(enabled) {
    if (enabled === androidTransientSystemBars) return
    androidTransientSystemBars = enabled
    setAndroidTransientSystemBars(enabled).catch(error => {
      androidTransientSystemBars = !enabled
      console.error('Failed to update Android system bar behavior:', error)
    })
  }

  watch([
    () => store.getters.getKeepStatusBarHiddenInFullscreen,
    presentation.androidFullscreenHostActive
  ], () => syncAndroidStatusBarVisibility())

  // Native fullscreen covers the WebView only, so hide the navigation bar
  // like rotation fullscreen does.
  function syncAndroidNavigationBarVisibility() {
    if (process.env.IS_IOS) return
    const hidden = isActiveTab.value && presentation.isNativeFullscreenActive()
    if (hidden === androidNavigationBarHiddenForFullscreen) return
    androidNavigationBarHiddenForFullscreen = hidden
    // Rotation fullscreen restores the bar itself when it ends.
    if (!hidden && getAndroidRotationFullscreen()) return
    setAndroidNavigationBarVisible(!hidden).catch(() => {})
  }

  function restoreAndroidStatusBarVisibility() {
    if (!isActiveTab.value || !getUi()) return
    // Android can reveal the bar while the notification shade owns focus.
    // Reapply the current preference even when the controls never changed.
    androidStatusBarVisible = null
    syncAndroidStatusBarVisibility()
  }

  function observeFullscreenControlsVisibility(controlsContainer) {
    fullscreenControlsVisibilityObserver?.disconnect()
    fullscreenControlsVisibilityObserver = new MutationObserver(syncAndroidStatusBarVisibility)
    fullscreenControlsVisibilityObserver.observe(controlsContainer, {
      attributeFilter: ['shown'],
      attributes: true,
    })
    syncAndroidStatusBarVisibility()
  }

  function releaseAndroidSystemBars() {
    fullscreenControlsVisibilityObserver?.disconnect()
    syncVideoBehindStatusBar(false)
    if (!androidStatusBarVisible) {
      androidStatusBarVisible = true
      setAndroidStatusBarVisible(true).catch(() => {})
    }
    if (androidTransientSystemBars) {
      androidTransientSystemBars = false
      setAndroidTransientSystemBars(false).catch(() => {})
    }
    if (androidNavigationBarHiddenForFullscreen) {
      androidNavigationBarHiddenForFullscreen = false
      setAndroidNavigationBarVisible(true).catch(() => {})
    }
  }

  return {
    handleSubMenuOpen,
    handleSubMenuClose,
    syncAndroidStatusBarVisibility,
    syncAndroidNavigationBarVisibility,
    restoreAndroidStatusBarVisibility,
    observeFullscreenControlsVisibility,
    releaseAndroidSystemBars,
  }
}

/** @typedef {ReturnType<typeof useAndroidSystemBars>} AndroidSystemBars */
