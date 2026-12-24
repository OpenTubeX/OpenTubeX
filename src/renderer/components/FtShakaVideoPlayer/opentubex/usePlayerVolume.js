import { computed, onActivated } from 'vue'
import store from '../../../store/index'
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
   * The volume applyInitialVolume set. Browsers fire volumechange
   * asynchronously, so its events arrive after it returns and must not be
   * saved as the user's choice, which would replace the remembered volume
   * with the channel volume.
   * @type {{ volume: number, muted: boolean } | null}
   */
  let initialVolumeState = null

  /**
   * Imported or synced settings aren't range-checked, so keep the step within the slider's range.
   * @type {import('vue').ComputedRef<number>}
   */
  const videoVolumeInterval = computed(() => {
    const interval = store.getters.getVideoVolumeInterval
    return Number.isFinite(interval) ? Math.min(25, Math.max(1, interval)) : 5
  })

  let volumeUserSetTimer = null

  // Dragging the volume slider fires a continuous stream of events,
  // so wait for the user to settle on a volume before persisting it
  function emitVolumeUserSet(volume) {
    clearTimeout(volumeUserSetTimer)
    volumeUserSetTimer = setTimeout(() => {
      volumeUserSetTimer = null
      emit('volume-user-set', volume)
    }, 500)
  }

  function cancelPendingVolumeUserSet() {
    clearTimeout(volumeUserSetTimer)
    volumeUserSetTimer = null
  }

  function updateVolume() {
    const video_ = video.value
    const muted = video_.muted || video_.volume === 0
    shortsControls.shortsMuted.value = muted
    scrollMiniPlayer.scrollMiniVolume.value = muted ? 0 : video_.volume

    controlIcons.syncMuteControlIcons(muted)

    if (playerStats.showStats.value) {
      playerStats.stats.volume = (video_.volume * 100).toFixed(1)
    }

    const sponsorBlockVolumeChange = sponsorBlock.sponsorBlockMuteController.handleVolumeChange()
    sponsorBlock.skippedSponsorBlockSegments.value
      .filter(segment => segment.isMute)
      .forEach(segment => {
        segment.unskipped = !video_.muted
      })
    // SponsorBlock mutes only a segment, so its mute must not pause the video,
    // even when the viewer changes the volume during the segment.
    pauseWhenMuted.setPlayerMuted(video_.volume === 0 || (video_.muted && !sponsorBlock.sponsorBlockMuteController.isMutedBySponsorBlock()))
    if (sponsorBlockVolumeChange) {
      return
    }
    if (initialVolumeState !== null) {
      if (video_.volume === initialVolumeState.volume && video_.muted === initialVolumeState.muted) {
        return
      }
      initialVolumeState = null
    }

    if (isMobilePlayer()) return

    const volume = video_.muted ? 0 : video_.volume
    emit('volume-updated', volume)
    emitVolumeUserSet(volume)

    if (!store.getters.getRememberVolume) {
      return
    }

    const remembered = getRememberedPlayerVolume()

    // https://docs.videojs.com/html5#volume
    if (remembered !== null && !remembered.muted && video_.volume === 0) {
      // If video is muted by dragging volume slider, it doesn't change 'muted' to true
      // hence compare it with the last remembered unmuted state and restore default volume.
      setRememberedPlayerVolume(store.getters.getDefaultVolume, true)
    } else {
      setRememberedPlayerVolume(video_.volume, video_.muted)
    }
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

    // The channel's volume is more specific than the globally remembered one, so it wins
    if (savedChannelVolume.value !== null) {
      videoElement.volume = savedChannelVolume.value
      videoElement.muted = savedChannelVolume.value === 0
    } else if (store.getters.getRememberVolume) {
      const remembered = getRememberedPlayerVolume()

      if (remembered !== null) {
        videoElement.volume = remembered.volume
        videoElement.muted = remembered.muted
      } else {
        videoElement.volume = store.getters.getDefaultVolume
        videoElement.muted = store.getters.getDefaultVolume === 0
      }
    } else {
      videoElement.volume = store.getters.getDefaultVolume
      videoElement.muted = store.getters.getDefaultVolume === 0
    }

    initialVolumeState = { volume: videoElement.volume, muted: videoElement.muted }
    emit('volume-updated', videoElement.muted ? 0 : videoElement.volume)
  }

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
    if (video_.volume > 0) {
      video_.muted = false
    }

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

  return { cancelPendingVolumeUserSet, updateVolume, applyInitialVolume, changeVolume }
}

/** @typedef {ReturnType<typeof usePlayerVolume>} PlayerVolume */
