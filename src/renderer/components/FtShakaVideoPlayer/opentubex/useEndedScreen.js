import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useThumbnailPlayback } from '../../../composables/useThumbnailPlayback'
import store from '../../../store/index'
import { createImagePreloader } from '../../../helpers/videoThumbnail.js'
import { formatDurationAsTimestamp, getSavedVideoThumbnailUrl } from '../../../helpers/utils'
import { getCachedPreferredVideoTitle, getPreferredVideoTitle } from '../../../helpers/original-text'
import { isMobilePlayer } from '../../../helpers/mobilePlayer'
import thumbnailPlaceholder from '../../../assets/img/thumbnail_placeholder.svg'
import { playMedia } from './playMedia'

/**
 * @param {string | undefined} videoId
 * @param {{ thumbnail?: string } | null} [video] a playlist entry of media from another site keeps its thumbnail
 */
export function getRecommendationThumbnail(videoId, video = null) {
  if (!videoId) {
    return thumbnailPlaceholder
  }

  return getSavedVideoThumbnailUrl(
    { videoId, thumbnail: video?.thumbnail },
    store.getters.getBackendPreference,
    store.getters.getCurrentInvidiousInstanceUrl,
    store.getters.getThumbnailPreference
  ) ?? thumbnailPlaceholder
}

export function formatRecommendationDuration(value) {
  const lengthSeconds = Number(value)
  return Number.isFinite(lengthSeconds) && lengthSeconds > 0
    ? formatDurationAsTimestamp(lengthSeconds)
    : ''
}

// End cards and the ended screen mount their images when they appear, so load
// them shortly before instead of showing placeholders first.
const END_SCREEN_PRELOAD_SECONDS = 15

/**
 * The recommendations shown once playback ended: their titles and thumbnails, which load shortly before the end, and the space that the controls leave them.
 * @param {import('./playerContext').PlayerContext & {
 *   fullscreenPanels: import('./useFullscreenPanels').FullscreenPanels,
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   videoAnnotations: import('./useVideoAnnotations').VideoAnnotations,
 *   showEndedScreen: import('vue').ComputedRef<false>,
 * }} options
 */
export function useEndedScreen({
  props,
  container,
  video,
  playbackEnded,
  fullscreenPanels,
  musicAudio,
  videoAnnotations,
  showEndedScreen,
}) {
  const blurThumbnails = computed(() => store.getters.getBlurThumbnails)
  const originalEndedTitles = ref({})
  const preferOriginalRecommendationTitles = computed(() => store.getters.getAvoidTranslation === 'entire_app')
  watch(
    [showEndedScreen, () => props.endScreenRecommendations, preferOriginalRecommendationTitles],
    ([visible, recommendations, preferOriginal], _previous, onCleanup) => {
      originalEndedTitles.value = {}
      if (!visible || !preferOriginal) return

      let active = true
      onCleanup(() => { active = false })
      for (const { videoId, title: translatedTitle } of recommendations) {
        const cachedTitle = getCachedPreferredVideoTitle(videoId, translatedTitle)
        if (cachedTitle !== null) {
          originalEndedTitles.value[videoId] = cachedTitle
        } else {
          getPreferredVideoTitle(videoId, translatedTitle).then(title => {
            if (active && title) originalEndedTitles.value[videoId] = title
          })
        }
      }
    }
  )
  const hoverPlayback = useThumbnailPlayback()
  const endedRecommendations = computed(() => props.endScreenRecommendations.map(video => ({
    ...video,
    title: preferOriginalRecommendationTitles.value
      ? originalEndedTitles.value[video.videoId] ?? video.title
      : video.title,
    thumbnail: getRecommendationThumbnail(video.videoId),
    duration: formatRecommendationDuration(video.lengthSeconds)
  })))
  const endedScreenVisible = computed(() => showEndedScreen.value && endedRecommendations.value.length > 0)

  function replayEndedVideo() {
    playMedia(video.value)
  }

  const endedScreenElement = shallowRef(null)
  /** @type {import('vue').Ref<{ top: number, bottom: number } | null>} */
  const endedScreenInsets = ref(null)
  // Shaka recreates the controls on every configure, including fullscreen changes.
  const controlsRebuilds = ref(0)
  // Phone controls are large and sit over the end screen, so keep the cards
  // between the fullscreen title and the bottom controls and action dock.
  watch([endedScreenElement, fullscreenPanels.fullscreenActionsElement, controlsRebuilds], ([element, actions], _previous, onCleanup) => {
    endedScreenInsets.value = null
    const controls = container.value?.querySelector('.shaka-controls-container')
    if (!element || !controls || !isMobilePlayer()) return

    const title = controls.querySelector(':scope > .playerFullscreenTitleOverlay')
    const bottomControls = controls.querySelector(':scope > .shaka-bottom-controls')
    const isRendered = target => target?.getClientRects().length > 0
    // Offsets ignore the transforms of fullscreen and mini player transitions.
    // The controls container and the action dock share the end screen's box.
    const observer = new ResizeObserver(() => {
      const height = element.clientHeight
      const bottomEdges = [bottomControls, actions].filter(isRendered).map(obstacle => obstacle.offsetTop)
      endedScreenInsets.value = {
        top: isRendered(title) ? title.offsetTop + title.offsetHeight : 0,
        bottom: height - Math.min(height, ...bottomEdges)
      }
    })
    for (const target of [element, title, bottomControls, actions]) {
      if (target) observer.observe(target)
    }
    onCleanup(() => observer.disconnect())
  }, { flush: 'post' })

  const endScreenImages = createImagePreloader(() => store.getters.getUseDataSaverThumbnails)
  watch([() => props.videoId, () => props.externalUrl], endScreenImages.clear)
  onBeforeUnmount(endScreenImages.clear)

  /** @param {number} time */
  function preloadEndScreenImages(time) {
    if (musicAudio.audioPlayerMode.value) return
    if (!props.hideAnnotations && !videoAnnotations.annotationsHidden.value) {
      for (const annotation of props.annotations) {
        if (time >= annotation.startTime - END_SCREEN_PRELOAD_SECONDS && time <= annotation.endTime) {
          endScreenImages.preload(annotation.thumbnail)
        }
      }
    }
    // With autoplay, the ended screen only shows after canceling the countdown,
    // so its images load when the countdown starts.
    const duration = video.value?.duration
    if (!props.autoplayEnabled && Number.isFinite(duration) && time >= duration - END_SCREEN_PRELOAD_SECONDS) {
      preloadEndedRecommendations()
    }
  }

  function preloadEndedRecommendations() {
    if (props.shortsPlayer || musicAudio.audioPlayerMode.value) return
    for (const recommendation of endedRecommendations.value) endScreenImages.preload(recommendation.thumbnail)
  }
  watch(playbackEnded, ended => { if (ended) preloadEndedRecommendations() })

  return {
    blurThumbnails,
    hoverPlayback,
    endedRecommendations,
    endedScreenVisible,
    replayEndedVideo,
    endedScreenElement,
    endedScreenInsets,
    controlsRebuilds,
    preloadEndScreenImages,
  }
}

/** @typedef {ReturnType<typeof useEndedScreen>} EndedScreen */
