import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import store from '../../../store/index'
import {
  DEFAULT_VIDEO_ZOOM,
  formatVideoZoom,
  getVideoFillZoom,
  getVideoFillZoomProximity,
  resolveVideoZoomPinch,
  sanitizeVideoZoom,
  stepVideoZoom,
  VIDEO_ZOOM_LEVELS,
} from '../../../helpers/player/videoZoom'
import { TWO_FINGER_TAP_SLOP } from '../../../helpers/player/twoFingerTap'
import { toVideoCoordinates } from '../../../helpers/player/videoRotation'

/**
 * Zooms into the video, from the zoom menu and shortcuts or with a pinch, and pans the
 * zoomed video with a shift-drag or with the pinch's fingers. The video's `transform`
 * also turns it by the selected rotation, so the zoom and its panning follow the screen.
 * @param {{
 *   container: import('vue').Ref<HTMLElement | null>,
 *   deferPinch?: () => boolean,
 *   isNativeFullscreenActive: () => boolean,
 *   mediaTabId: string,
 *   mirrored: import('vue').Ref<boolean>,
 *   onPinchStart: () => void,
 *   props: { format: string, shortsPlayer: boolean, videoId: string },
 *   rotation: import('vue').Ref<number>,
 *   rotationFit: import('vue').Ref<number>,
 *   showValueChange: (message: string, icons: string, options?: { revealControls?: boolean }) => void,
 *   useVrMode: import('vue').ComputedRef<boolean>,
 *   video: import('vue').Ref<HTMLVideoElement | null>,
 * }} options
 */
export function useVideoZoom({
  container,
  // Whether a pinch that starts now waits for its fingers to move before it
  // zooms, so that a two-finger tap leaves the zoom alone.
  deferPinch = () => false,
  isNativeFullscreenActive,
  mediaTabId,
  mirrored,
  onPinchStart,
  props,
  rotation,
  rotationFit,
  showValueChange,
  useVrMode,
  video,
}) {
  const enableVideoZoom = computed(() => store.getters.getEnableVideoZoom)
  const selectedVideoZoom = computed(() => {
    return sanitizeVideoZoom(store.getters.getTabVideoZoom(mediaTabId))
  })
  // The zoom a pinch started at, until it ends. The pinch's own moves update
  // only videoZoomPinchText, and write the video's transform and the fill
  // edges directly (writeVideoZoomGestureFrame), so that they don't render the
  // player's template again on every pointer move.
  const videoZoomGestureZoom = ref(null)
  /** The zoom level that the OSD shows during a pinch. */
  const videoZoomPinchText = ref('')
  /** @type {{ zoom: number, offset: { x: number, y: number }, fillProximity: number, fillSnapReady: boolean } | null} */
  let videoZoomGestureFrame = null
  /** @type {number | null} */
  let videoZoomGestureFrameRequest = null

  const videoZoomPossible = computed(() => {
    // Audio only playback has no video surface to crop and the shorts player
    // deliberately lets its content overflow the container, which is what
    // keeps a scaled video from spilling over the page for the other layouts.
    return enableVideoZoom.value && props.format !== 'audio' && !props.shortsPlayer && !useVrMode.value
  })

  /** @type {import('vue').ComputedRef<number>} */
  const videoZoom = computed(() => {
    if (!videoZoomPossible.value) {
      return DEFAULT_VIDEO_ZOOM
    }

    return videoZoomGestureZoom.value ?? selectedVideoZoom.value
  })

  /**
   * Which part of the zoomed video is visible, as a fraction of the hidden
   * overflow on each axis (-1 to 1). Kept relative so it survives zoom
   * changes, and per player because the framing only matters for the video
   * that is currently on screen.
   */
  const videoZoomOffset = reactive({ x: 0, y: 0 })

  /** Whether a shift-drag is currently moving the zoomed video. */
  const videoZoomPanning = ref(false)
  const videoZoomPinching = ref(false)

  /** Whether releasing the pointer would start a pan, which the cursor shows. */
  const videoZoomPanReady = ref(false)

  const videoZoomPannable = computed(() => videoZoom.value !== DEFAULT_VIDEO_ZOOM)

  const quarterTurned = computed(() => rotation.value % 180 !== 0)

  /**
   * The angle the transform turns the video by. It follows the selected rotation the shortest
   * way around, so a turn can end outside 0 to 270 degrees, and it returns there once the turn
   * has finished animating (settleVideoRotation).
   */
  const renderedRotation = ref(rotation.value)
  /** Whether a turn may still be animating */
  let videoRotationTurning = false

  /**
   * @param {number} angle in degrees
   * @returns {number} the same turn between -180 (exclusive) and 180 degrees, so half turns go clockwise
   */
  function shortestTurn(angle) {
    const clockwise = ((angle % 360) + 360) % 360
    return clockwise > 180 ? clockwise - 360 : clockwise
  }

  watch(rotation, (value) => {
    let from = renderedRotation.value
    // A selection during a turn continues from the angle on screen, which lies within half a
    // turn of where that turn is heading.
    const transform = videoRotationTurning && video.value ? getComputedStyle(video.value).transform : 'none'
    if (transform !== 'none') {
      const matrix = new DOMMatrix(transform)
      from -= shortestTurn(from - Math.atan2(matrix.b, matrix.a) * 180 / Math.PI)
    }
    renderedRotation.value = Math.round(from + shortestTurn(value - from))
    videoRotationTurning = true
  })

  /** Whether the next transform applies without animating */
  const videoTransformJumping = ref(false)

  /**
   * @param {number} zoom
   * @param {{ x: number, y: number }} zoomOffset
   * @returns {string | null} the video's transform, or null when it has none
   */
  function getVideoTransform(zoom, zoomOffset) {
    const pannable = zoom !== DEFAULT_VIDEO_ZOOM
    if (renderedRotation.value === 0 && rotationFit.value === 1 && !pannable) return null

    // Every transform starts with the same functions, so that a turn interpolates its angle
    // instead of the matrix, whose interpolation picks its own direction.
    const transforms = [`rotate(${renderedRotation.value}deg)`, `scale(${rotationFit.value})`]

    if (pannable) {
      // The translation is applied in the video's own coordinate system, which
      // the scale then magnifies, so the offset that reaches the edge of the
      // crop shrinks as the zoom grows.
      const limit = 50 * (zoom - 1) / zoom
      // The offset is in screen space, but the rotation turns the video's own
      // axes, and a mirrored video applies its `rotate` around the y axis
      // after this transform, which flips x.
      const offset = toVideoCoordinates(zoomOffset, rotation.value, mirrored.value)
      transforms.push(`scale(${zoom}) translate(${offset.x * limit}%, ${offset.y * limit}%)`)
    }

    return transforms.join(' ')
  }

  const videoZoomStyle = computed(() => {
    // Part of the binding, which Vue drops as a whole once it is empty.
    const transition = videoTransformJumping.value ? { transition: 'none' } : undefined

    const transform = getVideoTransform(videoZoom.value, videoZoomOffset)
    // An empty object instead of none keeps Vue from removing the whole style
    // attribute, which holds properties that are set directly as well.
    if (transform === null) return transition ?? {}

    // For the layouts that replace this transform but keep the rotation.
    return { ...transition, transform, '--video-rotation': `${rotation.value}deg` }
  })

  /**
   * Shows a pinch's or pan's current zoom and framing on the next frame,
   * without changing the reactive state that the template reads.
   * @param {{ zoom: number, offset: { x: number, y: number }, fillProximity?: number, fillSnapReady?: boolean }} frame
   */
  function scheduleVideoZoomGestureFrame({ zoom, offset, fillProximity = 0, fillSnapReady = false }) {
    videoZoomGestureFrame = { zoom, offset: { ...offset }, fillProximity, fillSnapReady }
    videoZoomGestureFrameRequest ??= requestAnimationFrame(writeVideoZoomGestureFrame)
  }

  function writeVideoZoomGestureFrame() {
    videoZoomGestureFrameRequest = null
    const frame = videoZoomGestureFrame
    if (!frame) return
    if (video.value) video.value.style.transform = getVideoTransform(frame.zoom, frame.offset) ?? ''
    const edges = container.value?.querySelector(':scope > .videoFillZoomEdges')
    if (edges instanceof HTMLElement) {
      edges.style.opacity = String(frame.fillProximity)
      edges.classList.toggle('videoFillZoomSnapReady', frame.fillSnapReady)
    }
  }

  /**
   * Ends the direct writes of a pinch or pan, once its result is in the
   * reactive state, and shows that state's transform.
   */
  function finishVideoZoomGestureFrames() {
    if (videoZoomGestureFrameRequest !== null) cancelAnimationFrame(videoZoomGestureFrameRequest)
    videoZoomGestureFrameRequest = null
    if (!videoZoomGestureFrame) return
    videoZoomGestureFrame = null
    // Vue only sets the transform again if the binding changed.
    if (video.value) video.value.style.transform = videoZoomStyle.value.transform ?? ''
  }

  // Turning the video animates. A resize that changes how a turned video fits jumps
  // instead, because the animation would lag behind the resize.
  watch([rotation, rotationFit], ([newRotation], [oldRotation]) => {
    if (newRotation === oldRotation) videoTransformJumping.value = true
  })
  watch(videoTransformJumping, (jumping) => {
    if (!jumping) return
    // Applies the new transform before the transition comes back.
    video.value?.getBoundingClientRect()
    videoTransformJumping.value = false
  }, { flush: 'post' })

  /**
   * Brings the angle back to the selected rotation once a turn has finished, which looks
   * the same but keeps later turns short and drops the transform when the video is upright.
   * @param {TransitionEvent} event
   */
  function settleVideoRotation(event) {
    if (event.target !== video.value || event.propertyName !== 'transform') return
    videoRotationTurning = false
    if (renderedRotation.value === rotation.value) return
    videoTransformJumping.value = true
    renderedRotation.value = rotation.value
  }

  watch(videoZoomPannable, (pannable) => {
    if (!pannable) {
      recenterVideoZoom()
      videoZoomPanReady.value = false
    }
  })

  // The zoom level belongs to this player (and therefore this tab), while the
  // framing belongs to one specific video. A player reused for the next video
  // keeps its zoom level but starts centered again.
  watch(() => props.videoId, () => {
    invalidateVideoZoomPinch()
    recenterVideoZoom()
    if (selectedVideoZoom.value > VIDEO_ZOOM_LEVELS.at(-1)) updateVideoZoom(VIDEO_ZOOM_LEVELS.at(-1))
  })

  function recenterVideoZoom() {
    videoZoomOffset.x = 0
    videoZoomOffset.y = 0
  }

  /** @param {number} value */
  function updateVideoZoom(value) {
    store.commit('setTabVideoZoom', {
      tabId: mediaTabId,
      value: sanitizeVideoZoom(value)
    })
  }

  /**
   * Frames the video so that the content under the point stays there at the
   * new zoom, as far as the crop allows.
   * @param {number} zoom
   * @param {{ x: number, y: number }} point in client coordinates
   */
  function frameVideoZoomAt(zoom, point) {
    const geometry = getVideoZoomGestureGeometry()
    if (!geometry) return
    const focal = { x: point.x - geometry.center.x, y: point.y - geometry.center.y }
    // Starts from the framing the player has set, which an earlier step's
    // transition or a pan's next frame may not show yet.
    const { offset } = resolveVideoZoomPinch({
      startZoom: videoZoom.value,
      startOffset: { x: videoZoomOffset.x, y: videoZoomOffset.y },
      startFocal: focal,
      focal,
      scale: zoom / geometry.zoom,
      size: geometry.size,
      maximumZoom: zoom,
    })
    videoZoomOffset.x = offset.x
    videoZoomOffset.y = offset.y
  }

  /**
   * Continues a running pan from the new zoom's framing, so that it doesn't
   * put back the framing it had before.
   * @param {number} zoom
   */
  function restartVideoZoomPan(zoom) {
    const pan = videoZoomPanStart
    finishVideoZoomGestureFrames()
    Object.assign(pan, {
      x: pan.lastX,
      y: pan.lastY,
      offsetX: videoZoomOffset.x,
      offsetY: videoZoomOffset.y,
      ...getVideoZoomPanLimits(zoom),
      offset: { x: videoZoomOffset.x, y: videoZoomOffset.y },
    })
  }

  /** @param {number} direction `1` to zoom in, `-1` to zoom out */
  function changeVideoZoom(direction) {
    const newZoom = stepVideoZoom(videoZoom.value, direction)

    if (newZoom !== videoZoom.value) {
      // A running pan's framing is on screen, but not yet in the offset.
      if (videoZoomPanStart) {
        videoZoomOffset.x = videoZoomPanStart.offset.x
        videoZoomOffset.y = videoZoomPanStart.offset.y
      }
      // The shortcuts zoom into the mouse when it is over the player. A pan
      // keeps reporting the mouse after it leaves the player.
      const bounds = videoZoomHoverPoint && container.value?.getBoundingClientRect()
      if (
        bounds &&
        videoZoomHoverPoint.x >= bounds.left && videoZoomHoverPoint.x <= bounds.right &&
        videoZoomHoverPoint.y >= bounds.top && videoZoomHoverPoint.y <= bounds.bottom
      ) {
        frameVideoZoomAt(newZoom, videoZoomHoverPoint)
      }
      updateVideoZoom(newZoom)
      if (videoZoomPanStart) restartVideoZoomPan(newZoom)
    }

    showValueChange(formatVideoZoom(newZoom), 'magnifying-glass')
  }

  /**
   * A pinch can't carry over into or out of fullscreen, and only fullscreen
   * pinches can zoom past the largest level to fill the screen.
   * @param {boolean} fullscreen
   */
  function handleVideoZoomFullscreenChange(fullscreen) {
    const pinch = videoZoomPinchStart ?? videoZoomPendingPinch
    if (pinch && pinch.fullscreen !== fullscreen) invalidateVideoZoomPinch()
    if (!fullscreen && selectedVideoZoom.value > VIDEO_ZOOM_LEVELS.at(-1)) {
      updateVideoZoom(VIDEO_ZOOM_LEVELS.at(-1))
    }
  }

  // #region video zoom panning

  /** @type {{ pointerId: number, x: number, y: number, lastX: number, lastY: number, offsetX: number, offsetY: number, maxX: number, maxY: number, offset: { x: number, y: number } } | null} */
  let videoZoomPanStart = null
  let videoZoomPointerInside = false
  /** @type {{ x: number, y: number } | null} where the mouse hovers over the player */
  let videoZoomHoverPoint = null
  let videoZoomSuppressClick = false
  let videoZoomSuppressClickTimer = null
  /** @type {Map<number, { x: number, y: number, startX: number, startY: number }>} */
  const videoZoomTouchPointers = new Map()
  let videoZoomPinchStart = null
  /** @type {{ points: { x: number, y: number }[], fullscreen: boolean, invalidated: boolean } | null} a pinch deferred while its fingers may still tap */
  let videoZoomPendingPinch = null

  function handleVideoZoomPointerEnter(event) {
    videoZoomPointerInside = true
    videoZoomPanReady.value = videoZoomPannable.value && event.shiftKey
    trackVideoZoomHover(event)
  }

  /** @param {PointerEvent} event */
  function trackVideoZoomHover(event) {
    if (event.pointerType === 'touch') {
      videoZoomHoverPoint = null
    } else if (videoZoomHoverPoint) {
      videoZoomHoverPoint.x = event.clientX
      videoZoomHoverPoint.y = event.clientY
    } else {
      videoZoomHoverPoint = { x: event.clientX, y: event.clientY }
    }
  }

  function handleVideoZoomPointerLeave() {
    videoZoomPointerInside = false
    videoZoomHoverPoint = null

    if (!videoZoomPanStart) {
      videoZoomPanReady.value = false
    }
  }

  function getVideoZoomGestureGeometry() {
    const videoElement = video.value
    if (!videoElement) return null

    // A pinch divides the fit of the new rotation out of the rendered scale, so a turn that
    // is still animating finishes first.
    if (videoRotationTurning) {
      for (const animation of videoElement.getAnimations()) {
        if (animation instanceof CSSTransition && animation.transitionProperty === 'transform') animation.finish()
      }
    }

    const bounds = videoElement.getBoundingClientRect()
    const transform = getComputedStyle(videoElement).transform
    const matrix = transform === 'none' ? new DOMMatrix() : new DOMMatrix(transform)
    const scale = Math.hypot(matrix.a, matrix.b) / rotationFit.value
    // Like videoZoomStyle, in screen space. The rotation is part of the
    // transform, so only the mirroring is left to undo.
    const translationX = mirrored.value ? -matrix.e : matrix.e
    if (bounds.width <= 0 || bounds.height <= 0 || scale <= 0) return null
    const size = {
      width: bounds.width / scale,
      height: bounds.height / scale,
    }
    const maximumTranslation = {
      x: size.width * (scale - 1) / 2,
      y: size.height * (scale - 1) / 2,
    }

    return {
      zoom: scale,
      center: {
        x: bounds.left + bounds.width / 2 - translationX,
        y: bounds.top + bounds.height / 2 - matrix.f,
      },
      offset: {
        x: maximumTranslation.x > 0
          ? clampVideoZoomOffset(translationX / maximumTranslation.x)
          : 0,
        y: maximumTranslation.y > 0
          ? clampVideoZoomOffset(matrix.f / maximumTranslation.y)
          : 0,
      },
      size,
    }
  }

  /** @param {KeyboardEvent} event */
  function handleVideoZoomModifierKey(event) {
    videoZoomPanReady.value = videoZoomPointerInside && videoZoomPannable.value && event.shiftKey
  }

  /**
   * Pinch gestures may begin on non-interactive descendants of Shaka's
   * surface, including the SVG inside its central play button. Menus and the
   * bottom control panel retain their own two-finger interactions.
   * @param {EventTarget | null} target
   * @returns {boolean}
   */
  function isVideoZoomGestureTarget(target) {
    if (target === video.value) return true
    if (!(target instanceof Element)) return false

    return target.closest('.shaka-controls-container') !== null &&
      target.closest([
        '.shaka-controls-button-panel',
        '.shaka-seek-bar-container',
        '.shaka-settings-menu',
        '.shaka-context-menu',
      ].join(',')) === null
  }

  /**
   * @param {{ x: number, y: number }[]} points where the pinch's fingers started
   * @returns {boolean} whether the pinch started
   */
  function beginVideoZoomPinch(points) {
    const geometry = getVideoZoomGestureGeometry()
    if (!geometry) return false
    onPinchStart()
    const fullscreen = isNativeFullscreenActive()
    videoZoomGestureZoom.value = geometry.zoom
    videoZoomOffset.x = geometry.offset.x
    videoZoomOffset.y = geometry.offset.y
    const focal = {
      x: (points[0].x + points[1].x) / 2 - geometry.center.x,
      y: (points[0].y + points[1].y) / 2 - geometry.center.y,
    }
    videoZoomPinchStart = {
      distance: Math.max(1, Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y)),
      zoom: geometry.zoom,
      offset: geometry.offset,
      focal,
      currentFocal: focal,
      center: geometry.center,
      size: geometry.size,
      videoId: props.videoId,
      fullscreen,
      fillZoom: fullscreen
        ? getVideoFillZoom(
            { width: container.value.clientWidth, height: container.value.clientHeight },
            geometry.size,
            quarterTurned.value
              ? { width: video.value.videoHeight, height: video.value.videoWidth }
              : { width: video.value.videoWidth, height: video.value.videoHeight },
          )
        : null,
    }
    videoZoomPinchText.value = formatVideoZoom(geometry.zoom)
    videoZoomPinching.value = true
    return true
  }

  // Zooms from where the fingers were once both were down, so the movement
  // that ruled out a tap counts towards the pinch.
  function beginPendingVideoZoomPinch() {
    if (beginVideoZoomPinch(videoZoomPendingPinch.points)) videoZoomPendingPinch = null
  }

  /**
   * How far a pan can move the video at the zoom, in pixels from the center.
   * @param {number} zoom
   */
  function getVideoZoomPanLimits(zoom) {
    const videoElement = video.value
    if (!videoElement) return null
    // `offsetWidth`/`offsetHeight` are the layout size, which the zoom
    // transform does not change, so this is the overflow the crop hides. A
    // quarter turn swaps the sides of the layout box on screen.
    const width = (quarterTurned.value ? videoElement.offsetHeight : videoElement.offsetWidth) * rotationFit.value
    const height = (quarterTurned.value ? videoElement.offsetWidth : videoElement.offsetHeight) * rotationFit.value
    return { maxX: width * (zoom - 1) / 2, maxY: height * (zoom - 1) / 2 }
  }

  /**
   * Starts a pinch once a second finger touches the video, or a pan for a shift-drag.
   * @param {PointerEvent} event
   */
  function startVideoZoomGesture(event) {
    if (
      event.pointerType === 'touch' &&
      videoZoomPossible.value &&
      isVideoZoomGestureTarget(event.target)
    ) {
      videoZoomTouchPointers.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY })
      // A third finger rules out a two-finger tap.
      if (videoZoomPendingPinch && !videoZoomPendingPinch.invalidated) beginPendingVideoZoomPinch()
      if (videoZoomTouchPointers.size === 2 && getVideoZoomGestureGeometry()) {
        if (deferPinch()) {
          videoZoomPendingPinch = {
            points: [...videoZoomTouchPointers.values()].map(({ x, y }) => ({ x, y })),
            fullscreen: isNativeFullscreenActive(),
            invalidated: false,
          }
        } else {
          beginVideoZoomPinch([...videoZoomTouchPointers.values()])
        }
        videoZoomSuppressClick = true
        for (const pointerId of videoZoomTouchPointers.keys()) {
          container.value?.setPointerCapture(pointerId)
        }
        event.preventDefault()
        event.stopPropagation()
        return
      }
    }

    if (!videoZoomPannable.value || !event.shiftKey || event.button !== 0) {
      return
    }

    // shaka-player's controls cover the video, so the drag is claimed in the
    // capture phase before they can turn it into a play/pause click.
    event.preventDefault()
    event.stopPropagation()

    const limits = getVideoZoomPanLimits(videoZoom.value)
    if (!limits) return
    videoZoomPanStart = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      offsetX: videoZoomOffset.x,
      offsetY: videoZoomOffset.y,
      ...limits,
      offset: { x: videoZoomOffset.x, y: videoZoomOffset.y },
    }
    videoZoomPanning.value = true
    // Chromium still fires the click that follows a prevented pointerdown.
    videoZoomSuppressClick = true
    container.value?.setPointerCapture(event.pointerId)
  }

  /**
   * @param {PointerEvent} event
   * @returns {boolean} whether the event belongs to a pinch
   */
  function moveVideoZoomPinch(event) {
    const pointer = videoZoomTouchPointers.get(event.pointerId)
    if (pointer) {
      pointer.x = event.clientX
      pointer.y = event.clientY
    }

    if (videoZoomPendingPinch) {
      // Zoom once a finger moves past the tap slop from where it landed, like
      // the tap tracker measures it, or the fingers can no longer form a tap.
      if (
        pointer &&
        !videoZoomPendingPinch.invalidated &&
        (!deferPinch() || Math.hypot(pointer.x - pointer.startX, pointer.y - pointer.startY) > TWO_FINGER_TAP_SLOP)
      ) {
        beginPendingVideoZoomPinch()
      }
      if (!videoZoomPinchStart) {
        event.preventDefault()
        event.stopPropagation()
        return true
      }
    }

    if (videoZoomPinchStart?.invalidated) {
      event.preventDefault()
      event.stopPropagation()
      return true
    }

    if (videoZoomPinchStart && videoZoomTouchPointers.size >= 2) {
      const points = [...videoZoomTouchPointers.values()]
      const focal = {
        x: (points[0].x + points[1].x) / 2 - videoZoomPinchStart.center.x,
        y: (points[0].y + points[1].y) / 2 - videoZoomPinchStart.center.y,
      }
      const distance = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y)
      const resolved = resolveVideoZoomPinch({
        startZoom: videoZoomPinchStart.zoom,
        startOffset: videoZoomPinchStart.offset,
        startFocal: videoZoomPinchStart.focal,
        focal,
        scale: distance / videoZoomPinchStart.distance,
        size: videoZoomPinchStart.size,
        maximumZoom: Math.max(VIDEO_ZOOM_LEVELS.at(-1), videoZoomPinchStart.fillZoom ?? 0),
      })
      videoZoomPinchStart.currentFocal = focal
      const movingTowardFill = videoZoomPinchStart.fillZoom !== null &&
        Math.abs(resolved.zoom - videoZoomPinchStart.zoom) >= 0.01 &&
        Math.abs(resolved.zoom - videoZoomPinchStart.fillZoom) <
          Math.abs(videoZoomPinchStart.zoom - videoZoomPinchStart.fillZoom)
      const fill = getVideoFillZoomProximity(resolved.zoom, videoZoomPinchStart.fillZoom)
      scheduleVideoZoomGestureFrame({
        zoom: resolved.zoom,
        offset: resolved.offset,
        fillProximity: movingTowardFill ? fill.proximity : 0,
        fillSnapReady: movingTowardFill && fill.snap,
      })
      videoZoomPinchText.value = formatVideoZoom(resolved.zoom)
      event.preventDefault()
      event.stopPropagation()
      return true
    }

    return false
  }

  /** @param {PointerEvent} event */
  function moveVideoZoomPan(event) {
    if (!videoZoomPanStart) {
      videoZoomPanReady.value = videoZoomPointerInside && videoZoomPannable.value && event.shiftKey
      return
    }

    if (event.pointerId !== videoZoomPanStart.pointerId) {
      return
    }

    videoZoomPanStart.lastX = event.clientX
    videoZoomPanStart.lastY = event.clientY
    // The player's own hover tracking doesn't see the moves this stops.
    trackVideoZoomHover(event)
    event.preventDefault()
    event.stopPropagation()

    const { maxX, maxY, offset } = videoZoomPanStart
    if (maxX > 0) {
      offset.x = clampVideoZoomOffset(
        videoZoomPanStart.offsetX + (event.clientX - videoZoomPanStart.x) / maxX
      )
    }

    if (maxY > 0) {
      offset.y = clampVideoZoomOffset(
        videoZoomPanStart.offsetY + (event.clientY - videoZoomPanStart.y) / maxY
      )
    }
    scheduleVideoZoomGestureFrame({ zoom: videoZoom.value, offset })
  }

  /** @param {PointerEvent} event */
  function cancelVideoZoomPan(event) {
    if (!endVideoZoomPan(event)) {
      return
    }

    // A cancelled gesture never produces the click that clears this itself,
    // so it would otherwise swallow the next unrelated click on the player.
    videoZoomSuppressClick = false
  }

  function invalidateVideoZoomPinch() {
    // A deferred pinch keeps its fingers but never starts zooming.
    if (videoZoomPendingPinch) videoZoomPendingPinch.invalidated = true
    if (!videoZoomPinchStart || videoZoomPinchStart.invalidated) return
    videoZoomPinchStart.invalidated = true
    videoZoomOffset.x = videoZoomPinchStart.offset.x
    videoZoomOffset.y = videoZoomPinchStart.offset.y
    videoZoomGestureZoom.value = null
    videoZoomPinching.value = false
    finishVideoZoomGestureFrames()
  }

  function endVideoZoomPinchPointer(event, cancelled = false) {
    if (!videoZoomTouchPointers.has(event.pointerId)) return false

    videoZoomTouchPointers.delete(event.pointerId)
    if (videoZoomPendingPinch) {
      // The fingers never moved enough to zoom.
      videoZoomPendingPinch = null
      for (const pointerId of [event.pointerId, ...videoZoomTouchPointers.keys()]) {
        if (container.value?.hasPointerCapture(pointerId)) container.value.releasePointerCapture(pointerId)
      }
      videoZoomTouchPointers.clear()
      event.preventDefault()
      event.stopPropagation()
      releaseVideoZoomClickSuppression()
      return true
    }
    if (!videoZoomPinchStart) return false

    event.preventDefault()
    event.stopPropagation()
    if (container.value?.hasPointerCapture(event.pointerId)) {
      container.value.releasePointerCapture(event.pointerId)
    }

    const stale = videoZoomPinchStart.invalidated ||
      videoZoomPinchStart.videoId !== props.videoId ||
      videoZoomPinchStart.fullscreen !== isNativeFullscreenActive()
    if (stale) invalidateVideoZoomPinch()
    const frame = videoZoomGestureFrame
    const gestureZoom = frame?.zoom ?? videoZoomGestureZoom.value ?? videoZoomPinchStart.zoom
    const fillZoom = videoZoomPinchStart.fillZoom
    const finalZoom = !cancelled && frame?.fillSnapReady && fillZoom !== null
      ? fillZoom
      : gestureZoom
    if (!stale) {
      if (frame) {
        videoZoomOffset.x = frame.offset.x
        videoZoomOffset.y = frame.offset.y
      }
      if (finalZoom === fillZoom && !cancelled) recenterVideoZoom()
      updateVideoZoom(finalZoom)
      if (!cancelled) showValueChange(formatVideoZoom(finalZoom), 'magnifying-glass', { revealControls: false })
    }
    videoZoomGestureZoom.value = null
    videoZoomPinchStart = null
    videoZoomPinching.value = false
    finishVideoZoomGestureFrames()
    videoZoomTouchPointers.clear()
    releaseVideoZoomClickSuppression()
    return true
  }

  function releaseVideoZoomClickSuppression() {
    clearTimeout(videoZoomSuppressClickTimer)
    videoZoomSuppressClickTimer = setTimeout(() => {
      videoZoomSuppressClick = false
      videoZoomSuppressClickTimer = null
    }, 0)
  }

  /**
   * @param {PointerEvent} event
   * @returns {boolean} whether the event ended this player's pan
   */
  function endVideoZoomPan(event) {
    if (!videoZoomPanStart || event.pointerId !== videoZoomPanStart.pointerId) {
      return false
    }

    // A cancelled pointer has already lost the capture.
    if (container.value?.hasPointerCapture(event.pointerId)) {
      container.value.releasePointerCapture(event.pointerId)
    }

    videoZoomOffset.x = videoZoomPanStart.offset.x
    videoZoomOffset.y = videoZoomPanStart.offset.y
    videoZoomPanStart = null
    videoZoomPanning.value = false
    finishVideoZoomGestureFrames()
    videoZoomPanReady.value = videoZoomPointerInside && videoZoomPannable.value && event.shiftKey

    return true
  }

  /**
   * Swallows the click that a finished pan would otherwise leave behind.
   * @param {MouseEvent} event
   */
  function suppressVideoZoomClick(event) {
    if (!videoZoomSuppressClick) {
      return
    }

    videoZoomSuppressClick = false
    clearTimeout(videoZoomSuppressClickTimer)
    videoZoomSuppressClickTimer = null
    event.preventDefault()
    event.stopPropagation()
  }

  /**
   * @param {number} value
   * @returns {number}
   */
  function clampVideoZoomOffset(value) {
    return Math.min(Math.max(value, -1), 1)
  }

  // #endregion video zoom panning

  onBeforeUnmount(() => {
    videoZoomTouchPointers.clear()
    videoZoomPinchStart = null
    videoZoomPendingPinch = null
    videoZoomGestureZoom.value = null
    if (videoZoomGestureFrameRequest !== null) cancelAnimationFrame(videoZoomGestureFrameRequest)
    videoZoomGestureFrameRequest = null
    videoZoomGestureFrame = null
    clearTimeout(videoZoomSuppressClickTimer)
  })

  return {
    cancelVideoZoomPan,
    changeVideoZoom,
    endVideoZoomPan,
    endVideoZoomPinchPointer,
    handleVideoZoomFullscreenChange,
    handleVideoZoomModifierKey,
    handleVideoZoomPointerEnter,
    handleVideoZoomPointerLeave,
    moveVideoZoomPan,
    moveVideoZoomPinch,
    settleVideoRotation,
    startVideoZoomGesture,
    suppressVideoZoomClick,
    trackVideoZoomHover,
    updateVideoZoom,
    videoZoom,
    videoZoomPanReady,
    videoZoomPanning,
    videoZoomPinchText,
    videoZoomPinching,
    videoZoomPossible,
    videoZoomStyle,
  }
}
