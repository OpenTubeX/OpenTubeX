import { computed, onActivated, watch } from 'vue'
import store from '../../../store/index'
import { audioOutputDevice, refreshAudioOutputDevice } from '../../../helpers/player/audioOutputDevice'
import { getRememberedPlayerVolume, setRememberedPlayerVolume } from '../../../helpers/player/volume-storage'
import { getSavedChannelPreference } from '../../../helpers/channel-preferences'
import { isMobilePlayer } from './useMobileFullscreenGestures'

/**
 * The volume and mute state: the initial volume from the settings or the channel, the viewer's changes, and the volume steps.
 * @param {import('./playerContext').PlayerContext & {
 *   controlIcons: import('./useControlStateIcons').ControlStateIcons,
 *   playerStats: import('./usePlayerStats').PlayerStats,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   shortsControls: import('./useShortsControls').ShortsControls,
 *   sponsorBlock: import('./useSponsorBlockSegments').SponsorBlockSegments,
 *   valueChangePopup: import('./useValueChangePopup').ValueChangePopup,
 *   pauseWhenMuted: ReturnType<typeof import('../../../helpers/player/pauseWhenMuted').createPauseWhenMutedController>,
 * }} options
 */
export function usePlayerVolume({
  props,
  emit,
  video,
  hasLoaded,
  shortsNavigationSuspended,
  controlIcons,
  playerStats,
  scrollMiniPlayer,
  shortsControls,
  sponsorBlock,
  valueChangePopup,
  pauseWhenMuted,
}) {
  /**
   * The volume that was saved for this video's channel, if there is one.
   * @type {import('vue').ComputedRef<number | null>}
   */
  const savedChannelVolume = computed(() => {
    const value = getSavedChannelPreference(store, props.channelId, 'volume')
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : null
  })

  /**
   * The volume last set for a new video or output device. Browsers fire
   * volumechange asynchronously, so its events arrive later and must not be
   * saved as the user's choice, which would replace the remembered volume
   * with the channel volume. `null` once the user changed it.
   * @type {{ volume: number, muted: boolean } | null}
   */
  let initialVolumeState = null
  let initialVolumeApplied = false

  /** The last volume above 0 that the viewer settled on, which unmuting at volume 0 restores. */
  let audibleVolume = 1

  /**
   * The volume and mute that updateVolume last handled or that were set for a new video or output device.
   * The video differs from it while the volumechange of another change is still to come.
   */
  let handledState = { volume: 1, muted: false }

  /** @param {HTMLVideoElement} video_ */
  const hasNewState = video_ => video_.volume !== handledState.volume || video_.muted !== handledState.muted

  /**
   * Reports the current state right away. The events that the browser fires later arrive only
   * if the state changed again by then, so the viewer undoing this change isn't missed.
   * @param {HTMLVideoElement} video_
   */
  const reportVolumeChange = video_ => video_.dispatchEvent(new Event('volumechange'))

  /**
   * The output device that the volume belongs to.
   * @type {string | null}
   */
  let volumeDevice = null

  /** Whether the viewer chose the volume of this video, instead of only muting or unmuting it. */
  let volumeChosen = false

  /**
   * Imported or synced settings aren't range-checked, so keep the step within the slider's range.
   * @type {import('vue').ComputedRef<number>}
   */
  const videoVolumeInterval = computed(() => {
    const interval = store.getters.getVideoVolumeInterval
    return Number.isFinite(interval) ? Math.min(25, Math.max(1, interval)) : 5
  })

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let volumeUserSetTimer
  /** @type {(() => void) | null} */
  let emitPendingVolumeUserSet = null

  // Dragging the volume slider fires a continuous stream of events,
  // so wait for the user to settle on a volume before persisting it
  function emitVolumeUserSet(volume) {
    clearTimeout(volumeUserSetTimer)
    emitPendingVolumeUserSet = () => {
      cancelPendingVolumeUserSet()
      const video_ = video.value
      if (video_ && !video_.muted && video_.volume > 0) audibleVolume = video_.volume
      // The page would save it for the channel of the Short that it shows by now
      if (!shortsNavigationSuspended.value) emit('volume-user-set', volume)
    }
    volumeUserSetTimer = setTimeout(emitPendingVolumeUserSet, 500)
  }

  function cancelPendingVolumeUserSet() {
    clearTimeout(volumeUserSetTimer)
    emitPendingVolumeUserSet = null
  }

  function toggleMuted() {
    const video_ = video.value
    video_.muted = !video_.muted && video_.volume > 0
    if (!video_.muted && video_.volume === 0) {
      const wasChosen = volumeChosen
      video_.volume = audibleVolume
      reportVolumeChange(video_)
      volumeChosen = wasChosen
    }
  }

  function updateVolume() {
    const video_ = video.value
    const muted = video_.muted || video_.volume === 0
    const unmuted = handledState.muted && !video_.muted
    const isNewState = hasNewState(video_)
    const previousVolume = handledState.volume
    handledState = { volume: video_.volume, muted: video_.muted }
    shortsControls.shortsMuted.value = muted
    scrollMiniPlayer.scrollMiniVolume.value = muted ? 0 : video_.volume

    controlIcons.syncMuteControlIcons(muted)

    if (playerStats.showStats.value) {
      playerStats.stats.volume = (video_.volume * 100).toFixed(1)
    }

    // SponsorBlock must not take a device's volume for the viewer overriding its mute
    const sponsorBlockVolumeChange = isNewState && sponsorBlock.sponsorBlockMuteController.handleVolumeChange()
    if (isNewState) {
      sponsorBlock.skippedSponsorBlockSegments.value
        .filter(segment => segment.isMute)
        .forEach(segment => {
          segment.unskipped = !video_.muted
        })
    }
    // SponsorBlock mutes only a segment, so its mute must not pause the video,
    // even when the viewer changes the volume during the segment.
    pauseWhenMuted.setPlayerMuted(video_.volume === 0 || (video_.muted && !sponsorBlock.sponsorBlockMuteController.isMutedBySponsorBlock()))
    if (!isNewState || sponsorBlockVolumeChange) {
      return
    }
    if (initialVolumeState !== null) {
      if (video_.volume === initialVolumeState.volume && video_.muted === initialVolumeState.muted) {
        return
      }
      initialVolumeState = null
    }

    if (isMobilePlayer()) return

    if (video_.volume !== previousVolume) {
      // After a drag to 0, Shaka's volume bar mutes and restores the volume from before
      const isRestored = previousVolume === 0 && video_.muted
      volumeChosen = video_.volume > 0 && !isRestored
    }

    // At volume 0, Shaka's mute button only unmutes, or jumps to full volume if its volume bar didn't mute
    if (video_.volume === 0 && !video_.muted) {
      if (unmuted) {
        video_.volume = audibleVolume
      } else {
        video_.muted = true
      }
      handledState = { volume: video_.volume, muted: video_.muted }
      reportVolumeChange(video_)
    }

    const volume = video_.muted ? 0 : video_.volume
    emit('volume-updated', volume)
    emitVolumeUserSet(volume)

    if (!store.getters.getRememberVolume) {
      return
    }

    // Turning the volume down to 0 mutes, so remember the volume that unmuting restores
    setRememberedPlayerVolume(video_.volume || audibleVolume, video_.muted, volumeDevice)
  }

  /**
   * @param {HTMLVideoElement} videoElement
   */
  function applyInitialVolume(videoElement) {
    if (isMobilePlayer()) {
      videoElement.volume = 1
      videoElement.muted = false
      emit('volume-updated', 1)
      return
    }

    volumeDevice = audioOutputDevice.value
    let volume = store.getters.getDefaultVolume
    let muted = volume === 0
    if (store.getters.getRememberVolume) {
      const remembered = getRememberedPlayerVolume(volumeDevice)
      if (remembered !== null) ({ volume, muted } = remembered)
      // Also remember a device's first volume, so that changing another device's doesn't affect it
      setRememberedPlayerVolume(volume, muted, volumeDevice)
      // Inlined, the listeners it adds would keep the first player from being collected
      /** @__NOINLINE__ */ refreshAudioOutputDevice()
    }
    if (volume > 0) audibleVolume = volume

    // The channel's volume is more specific than the globally remembered one, so it wins
    if (savedChannelVolume.value !== null) {
      volume = savedChannelVolume.value
      muted = volume === 0
      if (volume > 0) audibleVolume = volume
    }

    videoElement.volume = volume
    videoElement.muted = muted
    handledState = { volume: videoElement.volume, muted: videoElement.muted }
    initialVolumeState = handledState
    volumeChosen = false
    initialVolumeApplied = true
    emit('volume-updated', videoElement.muted ? 0 : videoElement.volume)
  }

  function applyDeviceVolume() {
    const video_ = video.value
    if (!initialVolumeApplied || !video_ || isMobilePlayer()) return

    // The viewer's last change still belongs to the previous device, so it must be saved before the switch
    if (hasNewState(video_)) {
      updateVolume()
      reportVolumeChange(video_)
    }
    emitPendingVolumeUserSet?.()

    const wasUnknown = volumeDevice === null
    volumeDevice = audioOutputDevice.value
    if (!store.getters.getRememberVolume) return

    const remembered = getRememberedPlayerVolume(volumeDevice)
    if (remembered === null || remembered.volume === 0) return

    // The viewer already chose a volume on this device before its name was known
    if (wasUnknown && volumeChosen) {
      setRememberedPlayerVolume(video_.volume, remembered.muted, volumeDevice)
      return
    }
    setRememberedPlayerVolume(remembered.volume, remembered.muted, volumeDevice)

    // Only the volume follows the device. A muted video stays muted, and one that the viewer unmuted
    // stays audible, even if the channel's volume is 0, which only mutes new videos.
    const volume = savedChannelVolume.value || remembered.volume
    audibleVolume = volume
    if (video_.volume === volume) return
    const isMutedBySponsorBlock = video_.muted && sponsorBlock.sponsorBlockMuteController.isMutedBySponsorBlock()
    if (video_.volume === 0) {
      // While SponsorBlock mutes, only the volume of 0 shows that the viewer muted as well
      if (isMutedBySponsorBlock) return
      // Otherwise, Shaka's volume bar would restore the previous device's volume
      video_.muted = true
    }
    const muted = video_.muted && !isMutedBySponsorBlock
    initialVolumeState = { volume, muted }
    handledState = { volume, muted: video_.muted }
    video_.volume = volume
    reportVolumeChange(video_)
    emit('volume-updated', muted ? 0 : volume)
  }

  // Also runs shortly after the first video of a session opens, once the device is known. A Short that was
  // swiped away waits until the viewer returns, as the page would take its volume for the shown Short's.
  // The device or its volume can have changed by then. On the same device, a channel's volume only applies
  // to new videos, so that the viewer's changes stay.
  watch([audioOutputDevice, shortsNavigationSuspended], () => {
    if (shortsNavigationSuspended.value) {
      volumeChosen = false
    } else if (audioOutputDevice.value !== volumeDevice || savedChannelVolume.value === null) {
      applyDeviceVolume()
    }
  })

  // Retained Shorts players share the page's value with the other players
  onActivated(() => {
    if (hasLoaded.value) emit('volume-updated', video.value.muted ? 0 : video.value.volume)
  })

  /**
   * Changes the volume by the Volume Steps setting.
   * @param {1 | -1} direction
   */
  function changeVolume(direction) {
    const video_ = video.value

    const oldValue = video_.muted ? 0 : video_.volume * 100
    const newValue = oldValue + (direction * videoVolumeInterval.value)

    // Like dragging shaka-player's volume bar. The phone layout has no volume bar.
    video_.volume = Math.min(100, Math.max(0, newValue)) / 100
    video_.muted = video_.volume === 0

    let messageIcon
    if (newValue <= 0) {
      messageIcon = 'volume-xmark'
    } else if (newValue > 0 && newValue < oldValue) {
      messageIcon = 'volume-low'
    } else if (newValue > 0 && newValue > oldValue) {
      messageIcon = 'volume-high'
    }
    valueChangePopup.showValueChange(`${Math.round(video.value.volume * 100)}%`, messageIcon, { level: video.value.volume })
  }

  return { cancelPendingVolumeUserSet, updateVolume, applyInitialVolume, changeVolume, toggleMuted }
}

/** @typedef {ReturnType<typeof usePlayerVolume>} PlayerVolume */
