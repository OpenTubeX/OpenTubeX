import { computed, ref } from 'vue'
import { isRendered as isElementRendered } from '../../../helpers/rendered'

/**
 * Tracks the size of the video element, of the video's own picture and of the Picture-in-Picture window.
 * @param {import('./playerContext').PlayerContext & {
 *   updateAnnotationVideoAspectRatio: () => void,
 *   updateScrollMiniVideoAspectRatio: () => void,
 * }} options
 */
export function useVideoGeometry({
  video,
  updateAnnotationVideoAspectRatio,
  updateScrollMiniVideoAspectRatio,
}) {
  const videoElementWidth = ref(0)
  const videoElementHeight = ref(0)
  /** Height of the video element in CSS pixels, used to scale the captions with the player. */
  const videoElementLayoutHeight = ref(0)
  const videoElementLayoutWidth = ref(0)
  const videoIntrinsicSize = ref({ width: 0, height: 0 })

  function updateVideoIntrinsicSize() {
    const width = video.value?.videoWidth ?? 0
    const height = video.value?.videoHeight ?? 0
    if (width !== videoIntrinsicSize.value.width || height !== videoIntrinsicSize.value.height) {
      videoIntrinsicSize.value = { width, height }
    }
  }

  function updateVideoElementGeometry() {
    if (video.value) {
      const video_ = video.value
      if (!isElementRendered(video_) || video_.clientWidth === 0 || video_.clientHeight === 0) return
      const devicePixelRatio = window.devicePixelRatio > 1 ? window.devicePixelRatio : 1

      videoElementWidth.value = video_.clientWidth * devicePixelRatio
      videoElementHeight.value = video_.clientHeight * devicePixelRatio
      videoElementLayoutHeight.value = video_.clientHeight
      videoElementLayoutWidth.value = video_.clientWidth
      updateVideoIntrinsicSize()
      updateAnnotationVideoAspectRatio()
      updateScrollMiniVideoAspectRatio()
    }
  }

  /** @type {ResizeObserver} */
  const videoResizeObserver = new ResizeObserver(updateVideoElementGeometry)

  /** @type {PictureInPictureWindow | null} */
  let pipWindow = null
  const pipWindowWidth = ref(null)
  const pipWindowHeight = ref(null)

  function handlePictureInPictureResize() {
    const devicePixelRatio = window.devicePixelRatio > 1 ? window.devicePixelRatio : 1

    pipWindowWidth.value = pipWindow.width * devicePixelRatio
    pipWindowHeight.value = pipWindow.height * devicePixelRatio
  }

  const playerWidth = computed(() => Math.round(pipWindowWidth.value ?? videoElementWidth.value))
  const playerHeight = computed(() => Math.round(pipWindowHeight.value ?? videoElementHeight.value))
  const compactAutoplayLayout = computed(() => playerHeight.value > 0 && playerHeight.value <= 440)
  const tinyAutoplayLayout = computed(() => playerWidth.value > 0 && playerWidth.value <= 360)

  return {
    videoElementWidth,
    videoElementHeight,
    videoElementLayoutHeight,
    videoElementLayoutWidth,
    videoIntrinsicSize,
    updateVideoIntrinsicSize,
    updateVideoElementGeometry,
    videoResizeObserver,
    getPipWindow: () => pipWindow,
    setPipWindow: value => { pipWindow = value },
    pipWindowWidth,
    pipWindowHeight,
    handlePictureInPictureResize,
    playerWidth,
    playerHeight,
    compactAutoplayLayout,
    tinyAutoplayLayout,
  }
}

/** @typedef {ReturnType<typeof useVideoGeometry>} VideoGeometry */
