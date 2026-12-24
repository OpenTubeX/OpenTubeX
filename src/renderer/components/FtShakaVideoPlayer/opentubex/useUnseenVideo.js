import { computed, ref, watch } from 'vue'
import { videoOffScreen } from '../../../helpers/player/offScreenVideo'

/**
 * Whether the video plays without anyone seeing it: with the app off screen,
 * behind the artwork of a music track, or hidden by the viewer.
 * @param {import('./playerContext').PlayerContext & {
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   pictureInPictureActive: import('vue').Ref<boolean>,
 *   videoHidden: import('vue').ComputedRef<boolean>,
 * }} options
 */
export function useUnseenVideo({ mediaKey, musicAudio, pictureInPictureActive, videoHidden }) {
  /** Whether the viewer picked a quality for this video while the page hid it, which then stays */
  const qualityPicked = ref(false)
  watch(mediaKey, () => { qualityPicked.value = false })

  const hiddenOnPage = computed(() => (musicAudio.musicAudioTrack.value || videoHidden.value) &&
    !pictureInPictureActive.value)

  const videoUnseen = computed(() => videoOffScreen.value || (hiddenOnPage.value && !qualityPicked.value))

  function keepPickedQuality() {
    qualityPicked.value = hiddenOnPage.value
  }

  return { videoUnseen, keepPickedQuality }
}

/** @typedef {ReturnType<typeof useUnseenVideo>} UnseenVideo */
