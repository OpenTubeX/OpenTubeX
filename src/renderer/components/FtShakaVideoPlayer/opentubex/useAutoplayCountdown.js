import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { getDeArrowTitle } from '../../../helpers/sponsorblock'
import { getRecommendationThumbnail } from './useEndedScreen'

/**
 * The countdown before the next video starts, with its thumbnail, and the choices to cancel it, stop autoplay or play right away.
 * @param {import('./playerContext').PlayerContext & {
 *   autoplayCanceled: import('vue').Ref<boolean>,
 * }} options
 */
export function useAutoplayCountdown({ props, emit, autoplayCanceled }) {
  const autoplayNextVideo = computed(() => {
    const video = props.autoplayCountdown?.video
    return video ? { ...video, title: getDeArrowTitle(video.videoId) ?? video.title, lengthSeconds: Number(video.lengthSeconds) } : null
  })

  // The whole seconds until the countdown's video plays. Only the countdown's
  // heading reads it, which renders on its own (LiveText).
  const autoplayCountdownSeconds = ref(0)
  /** @type {number | null} */
  let autoplayCountdownTimer = null
  watch(() => props.autoplayCountdown?.endsAt, (endsAt) => {
    clearInterval(autoplayCountdownTimer)
    autoplayCountdownTimer = null
    if (endsAt == null) return
    const tick = () => {
      autoplayCountdownSeconds.value = Math.max(1, Math.ceil((endsAt - Date.now()) / 1000))
    }
    tick()
    autoplayCountdownTimer = setInterval(tick, 250)
  }, { immediate: true })
  onBeforeUnmount(() => clearInterval(autoplayCountdownTimer))
  const autoplayThumbnail = computed(() => getRecommendationThumbnail(autoplayNextVideo.value?.videoId, autoplayNextVideo.value))

  function cancelAutoplayCountdown() {
    autoplayCanceled.value = true
    emit('autoplay-cancel')
  }

  // Watch reports when autoplay has nothing to start, for example offline.
  function stopAutoplay() {
    autoplayCanceled.value = true
  }

  function playAutoplayVideoNow() {
    emit('autoplay-play-now')
  }

  return {
    autoplayNextVideo,
    autoplayCountdownSeconds,
    autoplayThumbnail,
    cancelAutoplayCountdown,
    stopAutoplay,
    playAutoplayVideoNow,
  }
}

/** @typedef {ReturnType<typeof useAutoplayCountdown>} AutoplayCountdown */
