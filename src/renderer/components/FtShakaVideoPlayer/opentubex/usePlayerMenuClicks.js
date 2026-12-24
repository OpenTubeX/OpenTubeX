import { NORMAL_PLAYBACK_RATE, normalizePlaybackRate } from './usePlaybackRate'

/**
 * Handles choices in Shaka's playback rate and quality menus that Shaka can't apply by itself.
 * @param {import('./playerContext').PlayerContext & {
 *   controlIcons: import('./useControlStateIcons').ControlStateIcons,
 *   networkQuality: import('./useNetworkQualityLimit').NetworkQualityLimit,
 *   playbackSpeed: import('./usePlayerPlaybackRate').PlayerPlaybackRate,
 *   qualitySelection: import('./useQualitySelection').QualitySelection,
 *   unseenVideo: import('./useUnseenVideo').UnseenVideo,
 *   videoPlaybackRateInterval: import('vue').ComputedRef<number>,
 * }} options
 */
export function usePlayerMenuClicks({
  emit,
  container,
  isActiveTab,
  hasLoaded,
  getPlayer,
  getUi,
  controlIcons,
  networkQuality,
  playbackSpeed,
  qualitySelection,
  unseenVideo,
  videoPlaybackRateInterval,
}) {
  /**
   * Keep Shaka's menu selection in sync while its playback controller is unavailable.
   */
  function updatePendingPlaybackRateMenu() {
    if (hasLoaded.value || !container.value) return
    const rate = playbackSpeed.getCurrentPlaybackRate()
    for (const menu of container.value.querySelectorAll('.shaka-playback-rates')) {
      for (const button of menu.querySelectorAll('.shaka-playback-rate-preset-btn')) {
        const selected = Math.abs(Number.parseFloat(button.dataset.rate) - rate) < 0.01
        button.ariaChecked = String(selected)
        button.classList.toggle('shaka-chosen-item', selected)
      }
      const slider = menu.querySelector('.shaka-playback-rate-slider')
      if (slider) slider.value = String(rate)
      const value = menu.querySelector('.shaka-playback-rate-value')
      if (value) value.textContent = `${rate.toFixed(2)}x`
    }
    for (const button of container.value.querySelectorAll('.shaka-playbackrate-button')) {
      button.setAttribute('shaka-status', `${rate}x`)
      for (const label of button.querySelectorAll('.shaka-current-selection-span, .shaka-overflow-playback-rate-mark')) {
        label.textContent = `${rate}x`
      }
    }
    controlIcons.syncPlaybackRateToggleState()
  }

  /**
   * @param {EventTarget | null} target
   * @returns {boolean}
   */
  function isPlayerMenuTarget(target) {
    return isActiveTab.value && target instanceof Element && !!container.value?.contains(target)
  }

  /**
   * @param {MouseEvent} event
   */
  function handlePlaybackRateMenuClick(event) {
    const target = event.target
    if (!isPlayerMenuTarget(target)) {
      return
    }

    const button = target.closest('.shaka-playback-rates :is(.shaka-playback-rate-preset-btn, .shaka-playback-rate-step-btn)')
    if (!button) {
      return
    }

    const isPreset = button.classList.contains('shaka-playback-rate-preset-btn')
    // Shaka's - and + buttons move by the slider's step, which is finer than the
    // interval they use here, like the keyboard shortcuts.
    if (isPreset && !playbackSpeed.isPlaybackRateRestoreQueued()) {
      playbackSpeed.handlePlayerMenuPlaybackRateSelected()
      return
    }

    event.preventDefault()
    event.stopPropagation()

    if (isPreset) {
      const rate = normalizePlaybackRate(Number.parseFloat(button.dataset.rate))
      if (rate !== null) {
        playbackSpeed.setPlaybackRate(rate)
        getUi().getControls().hideSettingsMenus()
      }
    } else if (!button.disabled) {
      const interval = videoPlaybackRateInterval.value
      const delta = button === button.parentElement.querySelector('.shaka-playback-rate-step-btn') ? -interval : interval
      playbackSpeed.setPlaybackRate(playbackSpeed.getSteppedPlaybackRate(playbackSpeed.getCurrentPlaybackRate() ?? NORMAL_PLAYBACK_RATE, delta))
    }
  }

  /**
   * @param {Event} event
   */
  function handlePlaybackRateSliderInput(event) {
    const target = event.target
    if (!isPlayerMenuTarget(target) || !target.matches('.shaka-playback-rates .shaka-playback-rate-slider')) {
      return
    }

    if (!playbackSpeed.isPlaybackRateRestoreQueued()) {
      if (event.type === 'change') {
        playbackSpeed.handlePlayerMenuPlaybackRateSelected()
      }
      return
    }

    // Shaka's rate controller may not exist yet, so handle the value ourselves.
    event.stopPropagation()
    const rate = normalizePlaybackRate(Number.parseFloat(target.value))
    if (rate !== null) {
      playbackSpeed.setPlaybackRate(rate)
    }
  }
  /**
   * @param {MouseEvent} event
   */
  function handleQualityMenuClick(event) {
    const target = event.target
    if (!isActiveTab.value || !(target instanceof Element) || !container.value?.contains(target)) {
      return
    }
    // The codec switcher only changes which resolutions are listed
    if (target.closest('.shaka-resolutions :is(.explicit-resolution, .shaka-enable-abr-button)')) {
      setTimeout(() => {
        if (!getPlayer()) {
          return
        }

        unseenVideo.keepPickedQuality()

        // Variant changes don't report auto, so report it here
        if (getPlayer().getConfiguration().abr.enabled) {
          emit('video-quality-updated', 'auto')
          emit('video-quality-user-set', 'auto')
          return
        }

        const quality = qualitySelection.getActiveVariantQuality()

        if (quality !== null) {
          networkQuality.networkQualityLimitOverridden.value = true
          // The variant change skips qualities within the network quality limit and of videos nobody sees
          emit('video-quality-updated', quality)
          emit('video-quality-user-set', quality)
        }
      }, 50)
    }
  }

  return {
    updatePendingPlaybackRateMenu,
    handlePlaybackRateMenuClick,
    handlePlaybackRateSliderInput,
    handleQualityMenuClick,
  }
}

/** @typedef {ReturnType<typeof usePlayerMenuClicks>} PlayerMenuClicks */
