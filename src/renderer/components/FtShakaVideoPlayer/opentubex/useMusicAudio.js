import { computed } from 'vue'
import store from '../../../store/index'
import { MUSIC_MEDIA_TYPE } from '../../../helpers/player/musicMediaType'
import { useSilenceSkipping } from './useSilenceSkipping'

export function hideBrokenMusicImage(event) {
  if (event.currentTarget instanceof HTMLImageElement) {
    event.currentTarget.hidden = true
  }
}

export function showMusicImage(event) {
  if (event.currentTarget instanceof HTMLImageElement) {
    event.currentTarget.hidden = false
  }
}

/**
 * Audio-only playback and music: the artwork that replaces the video, and skipping silence.
 * @param {import('./playerContext').PlayerContext & {
 *   setCurrentTime: (time: number, recordSeekHistory?: boolean) => void,
 * }} options
 */
export function useMusicAudio({ props, mediaTabId, video, isLive, setCurrentTime }) {
  const musicAudioTrack = computed(() => {
    return props.musicMediaType === MUSIC_MEDIA_TYPE.AUDIO_TRACK
  })

  /** Audio manifests and legacy formats without video have no picture to show, capture or pop out */
  const audioOnlyMedia = computed(() => props.format === 'audio' || (props.format === 'legacy' && props.audioOnly))

  const audioPlayerMode = computed(() => {
    return audioOnlyMedia.value || musicAudioTrack.value
  })

  const musicVisualizer = computed(() => {
    return store.getters.getMusicVisualizer
  })

  const musicVisualizerEnabled = computed(() => {
    return audioPlayerMode.value && musicVisualizer.value
  })

  const skipSilence = computed(() => {
    // WebKit media-source audio produces zero analysis samples on iOS.
    return !process.env.IS_IOS && store.getters.getTabSkipSilence(mediaTabId)
  })

  const silenceSkipping = useSilenceSkipping({
    setCurrentTime,
    enabled: skipSilence,
    isLive,
    video,
  })

  /** @param {boolean} value */
  function updateSkipSilence(value) {
    return store.dispatch('updateTabSkipSilence', {
      tabId: mediaTabId,
      value
    })
  }

  return {
    musicAudioTrack,
    audioOnlyMedia,
    audioPlayerMode,
    musicVisualizer,
    musicVisualizerEnabled,
    skipSilence,
    silenceSkipping,
    updateSkipSilence,
  }
}

/** @typedef {ReturnType<typeof useMusicAudio>} MusicAudio */
