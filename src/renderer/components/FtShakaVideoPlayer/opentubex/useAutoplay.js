import { computed, ref, watch } from 'vue'
import store from '../../../store/index'

/**
 * Whether the video starts by itself.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackState: import('./playbackState').PlaybackState,
 *   playbackIntent: import('./usePlaybackIntent').PlaybackIntent,
 *   presentedOutsideTab: import('vue').ComputedRef<boolean>,
 * }} options
 */
export function useAutoplay({
  props,
  video,
  isActiveTab,
  hasLoaded,
  playbackState,
  playbackIntent,
  presentedOutsideTab,
}) {
  // Capture the replacement player's initial state. The parent clears its
  // pending SABR state after this player loads, but that must not add autoplay
  // to the same media element afterward.
  // A replacement player created by stream-failure recovery waits paused
  // until the user has read the recovery notice.
  const suppressInitialAutoplay = props.suppressAutoplayAfterSabrReload || props.pauseForStreamRecovery
  // Queue requests can arrive for a replacement player or an in-place source
  // switch. Keep autoplay armed until playback starts, even if Watch has
  // already consumed the loaded request.
  const autoplayRequested = ref(props.autoplayRequested)
  watch(() => props.autoplayRequested, requested => {
    if (requested) autoplayRequested.value = true
  })

  // Whether a video that started loading in a background tab may start once the
  // user opens the tab. Queue requests and autoplay advances start either way.
  const autoplayInOpenedTab = computed(() => !props.openedInBackground || autoplayRequested.value ||
    store.getters.getAutoplayVideosOpenedInBackground)

  /** @type {import('vue').ComputedRef<boolean>} */
  const autoplayVideos = computed(() => {
    return (autoplayRequested.value || (!suppressInitialAutoplay && store.getters.getAutoplayVideos)) &&
      ((isActiveTab.value && autoplayInOpenedTab.value) || presentedOutsideTab.value || props.playsSilentlyInBackground)
  })

  /** Shorts autoplay even when videos don't. */
  const autoplayMedia = computed(() => autoplayVideos.value ||
    (!suppressInitialAutoplay && props.shortsPlayer && isActiveTab.value && autoplayInOpenedTab.value))

  // The media element reads its autoplay attribute only until it has enough
  // data, so a video that loaded in a background tab starts here, the first time
  // the user opens the tab, unless something already played or paused it. One
  // that is still loading starts through the attribute.
  let startWhenTabOpens = !isActiveTab.value
  watch(isActiveTab, active => {
    if (!active || !startWhenTabOpens) return
    startWhenTabOpens = false
    const mediaElement = video.value
    if (!props.openedInBackground || !autoplayMedia.value || !mediaElement?.paused || mediaElement.ended ||
      mediaElement.played.length > 0 || playbackState.initialAutoplayCanceled ||
      (!hasLoaded.value && mediaElement.readyState < HTMLMediaElement.HAVE_ENOUGH_DATA)) return
    playbackIntent.play().catch(error => {
      if (error?.name !== 'AbortError') console.warn('Could not play the video', error)
    })
  })

  return { suppressInitialAutoplay, autoplayRequested, autoplayMedia }
}

/** @typedef {ReturnType<typeof useAutoplay>} Autoplay */
