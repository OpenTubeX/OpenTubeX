import { computed, ref, shallowRef, watch } from 'vue'

// Only the active annotations reach the template, so timeupdate re-renders the
// player only when an annotation appears or disappears.
const NO_ANNOTATIONS = Object.freeze([])

/**
 * The annotations of old videos that are visible at the current time, and how the video's picture lies inside the player.
 * @param {import('./playerContext').PlayerContext & {
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   showEndedScreen: import('vue').ComputedRef<false>,
 * }} options
 */
export function useVideoAnnotations({ props, video, musicAudio, presentation, showEndedScreen }) {
  let annotationCurrentTime = 0
  const activeAnnotations = shallowRef(NO_ANNOTATIONS)
  const annotationsHidden = ref(false)

  function updateActiveAnnotations() {
    const time = annotationCurrentTime
    const next = props.annotations.filter(annotation => time >= annotation.startTime && time <= annotation.endTime)
    const current = activeAnnotations.value
    if (next.length === current.length && next.every((annotation, index) => annotation === current[index])) return
    activeAnnotations.value = next.length === 0 ? NO_ANNOTATIONS : next
  }

  watch(() => props.annotations, updateActiveAnnotations, { immediate: true })
  // End cards are placed on the video picture, which the end screen and
  // audio-only playback cover. The overlay stays mounted to keep the viewer's
  // Hide choice.
  const shownAnnotations = computed(() =>
    showEndedScreen.value || musicAudio.audioPlayerMode.value ? NO_ANNOTATIONS : activeAnnotations.value)
  const annotationVideoAspectRatio = ref(null)

  const annotationVideoFit = computed(() => {
    return props.shortsPlayer && !presentation.fullscreenOrFullWindow.value
      ? 'cover'
      : 'contain'
  })

  function updateAnnotationVideoAspectRatio() {
    const video_ = video.value

    annotationVideoAspectRatio.value = video_?.videoWidth > 0 && video_.videoHeight > 0
      ? video_.videoWidth / video_.videoHeight
      : null
  }

  return {
    setAnnotationCurrentTime: value => { annotationCurrentTime = value },
    annotationsHidden,
    updateActiveAnnotations,
    shownAnnotations,
    annotationVideoAspectRatio,
    annotationVideoFit,
    updateAnnotationVideoAspectRatio,
  }
}

/** @typedef {ReturnType<typeof useVideoAnnotations>} VideoAnnotations */
