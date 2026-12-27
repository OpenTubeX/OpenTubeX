import { computed, watch } from 'vue'
import store from '../../../store/index'
import { useAmbientMode } from './useAmbientMode'
import { ambientBackdropDownloaded } from '../../../helpers/ambientBackdrop'
import { useMusicVisualizer } from './useMusicVisualizer'
import { useRootClass } from '../../../helpers/rootClasses'

/**
 * Shows the ambient mode around the video and the visualizer for music.
 * @param {import('./playerContext').PlayerContext & {
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   videoAnnotations: import('./useVideoAnnotations').VideoAnnotations,
 *   videoGeometry: import('./useVideoGeometry').VideoGeometry,
 *   mirrorVideo: import('vue').ComputedRef<any>,
 *   videoHidden: import('vue').ComputedRef<any>,
 *   videoRotation: import('vue').ComputedRef<any>,
 * }} options
 */
export function useAmbientBackdrop({
  props,
  video,
  isActiveTab,
  playerPaused,
  musicAudio,
  presentation,
  scrollMiniPlayer,
  videoAnnotations,
  videoGeometry,
  mirrorVideo,
  videoHidden,
  videoRotation,
}) {
  const ambientModeAvailable = computed(() => {
    return isActiveTab.value &&
      store.getters.getAmbientMode &&
      !musicAudio.audioOnlyMedia.value &&
      !videoHidden.value &&
      props.vrProjection !== 'EQUIRECTANGULAR' &&
      props.vrProjection !== 'VR180'
  })

  const ambientModeVisible = computed(() => {
    return ambientModeAvailable.value &&
      !scrollMiniPlayer.scrollMiniPlayerEngaged.value
  })

  const musicVisualizerActive = computed(() => {
    return musicAudio.musicVisualizerEnabled.value &&
      isActiveTab.value &&
      !videoHidden.value &&
      !scrollMiniPlayer.scrollMiniPlayerEngaged.value &&
      !playerPaused.value
  })

  const { musicVisualizerCanvas } = useMusicVisualizer({
    active: musicVisualizerActive,
    video,
    sourceKey: () => `${props.videoId}:${props.playbackSourceKey}`,
  })

  const fullscreenAmbientBarsVisible = computed(() => {
    const aspectRatio = videoAnnotations.annotationVideoAspectRatio.value
    // A quarter turn fits the turned frame into the element.
    const contentAspectRatio = aspectRatio !== null && videoRotation.value % 180 !== 0 ? 1 / aspectRatio : aspectRatio
    const elementWidth = videoGeometry.videoElementWidth.value
    const elementHeight = videoGeometry.videoElementHeight.value

    if (!presentation.isFullscreen.value || contentAspectRatio === null ||
      elementWidth === 0 || elementHeight === 0) {
      return false
    }

    const fittedWidth = Math.min(elementWidth, elementHeight * contentAspectRatio)
    const fittedHeight = Math.min(elementHeight, elementWidth / contentAspectRatio)
    const minimumBarSize = 1

    return elementWidth - fittedWidth > minimumBarSize ||
      elementHeight - fittedHeight > minimumBarSize
  })

  // The player covers the page then, whose blurred canvases would still be
  // composited behind it with every video frame.
  const ambientFullscreen = computed(() => presentation.isFullscreen.value || presentation.fullWindowLayout.value)

  // Expanded Ambient Mode's backdrop fills the window, so unlike the glow around
  // the player it stays while the player docks into the scroll mini player.
  const ambientBackdropShown = computed(() => ambientModeAvailable.value && store.getters.getExpandedAmbientMode)
  useRootClass('appExpandedAmbientMode', ambientBackdropShown)
  watch([ambientBackdropShown, () => props.downloaded], ([shown, downloaded]) => {
    if (shown) ambientBackdropDownloaded.value = downloaded
  }, { immediate: true })

  const { ambientCanvas, ambientFullscreenCanvas, ambientLayoutCanvas } = useAmbientMode({
    enabled: ambientModeVisible,
    // A fullscreen player covers the backdrop, and the mini player's transitions
    // keep canvas work out of their frames.
    backdropEnabled: computed(() => ambientBackdropShown.value &&
      !presentation.fullscreenOrFullWindow.value &&
      !scrollMiniPlayer.scrollMiniPlayerAnimating.value &&
      !scrollMiniPlayer.scrollMiniPlayerDragStyle.value),
    fullscreen: ambientFullscreen,
    mirrored: mirrorVideo,
    rotation: videoRotation,
    video,
  })

  return {
    ambientModeVisible,
    ambientFullscreen,
    musicVisualizerCanvas,
    fullscreenAmbientBarsVisible,
    ambientBackdropShown,
    ambientCanvas,
    ambientFullscreenCanvas,
    ambientLayoutCanvas,
  }
}

/** @typedef {ReturnType<typeof useAmbientBackdrop>} AmbientBackdrop */
