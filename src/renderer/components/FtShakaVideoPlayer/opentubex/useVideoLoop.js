import { createRepeatStatsTracker } from '../../../helpers/player/repeatStats'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import store from '../../../store/index'
import { formatDurationAsTimestamp } from '../../../helpers/utils'
import { formatAbRepeatTimestamp } from '../../../helpers/player/abRepeat'

/**
 * Looping the whole video or its A-B repeat range, and the statistics about how often it repeated.
 * @param {import('./playerContext').PlayerContext & {
 *   abRepeat: ReturnType<typeof import('./useAbRepeat').useAbRepeat>,
 * }} options
 */
export function useVideoLoop({ props, video, isLive, abRepeat }) {
  const repeatStats = reactive({ active: false, repeats: 0, seconds: 0 })
  const hideRepeatStats = computed(() => store.getters.getHideRepeatStats)
  // Renders the time on its own, so its once-per-second update does not re-render the player.
  const RepeatStatsTime = { render: () => formatDurationAsTimestamp(repeatStats.seconds) }
  const repeatStatsRange = computed(() => abRepeat.abRepeatEnabled.value
    ? `${formatAbRepeatTimestamp(abRepeat.abRepeatStart.value)} – ${formatAbRepeatTimestamp(abRepeat.abRepeatEnd.value)}`
    : '')
  let repeatStatsTracker = null
  let repeatStatsLoopObserver = null
  // HTMLMediaElement.loop reflects the attribute, which the observer below watches.
  const videoLoops = ref(false)
  /** Whether the loop button shows as on, by looping or A-B repeat. */
  const loopActive = computed(() => videoLoops.value || abRepeat.abRepeatEnabled.value)

  function toggleLoop() {
    // Turning off ends both, since Loop Shorts can loop the video while an A-B range exists.
    if (loopActive.value) {
      if (abRepeat.abRepeatEnabled.value) abRepeat.toggleAbRepeat()
      if (video.value) video.value.loop = false
    } else if (abRepeat.abRepeatAvailable.value && !store.getters.getDisableAbRepeat) {
      abRepeat.toggleAbRepeat()
    } else if (video.value) {
      video.value.loop = true
    }
  }

  function syncRepeatStatsMode() {
    const mode = isLive.value
      ? null
      : abRepeat.abRepeatEnabled.value && abRepeat.abRepeatAvailable.value
        ? `ab:${abRepeat.abRepeatStart.value}:${abRepeat.abRepeatEnd.value}`
        : video.value?.loop ? 'video' : null
    repeatStatsTracker?.setMode(mode)
  }

  watch([abRepeat.abRepeatStart, abRepeat.abRepeatEnd, abRepeat.abRepeatEnabled, isLive], syncRepeatStatsMode)
  onMounted(() => {
    if (typeof props.playerHandoffState?.loopEnabled === 'boolean') {
      video.value.loop = props.playerHandoffState.loopEnabled
    }
    const restoredAbRepeat = props.playerHandoffState?.abRepeat
    abRepeat.abRepeatStart.value = Number.isFinite(restoredAbRepeat?.start) ? restoredAbRepeat.start : null
    abRepeat.abRepeatEnd.value = Number.isFinite(restoredAbRepeat?.end) ? restoredAbRepeat.end : null
    // A-B repeat may have been turned off while the player reloaded.
    abRepeat.abRepeatEnabled.value = restoredAbRepeat?.enabled === true && !store.getters.getDisableAbRepeat
    repeatStatsTracker = createRepeatStatsTracker(video.value, stats => Object.assign(repeatStats, stats))
    repeatStatsTracker.restore(props.playerHandoffState?.repeatStats)
    repeatStatsLoopObserver = new MutationObserver(() => {
      videoLoops.value = video.value?.loop === true
      syncRepeatStatsMode()
    })
    repeatStatsLoopObserver.observe(video.value, { attributes: true, attributeFilter: ['loop'] })
    videoLoops.value = video.value.loop
    syncRepeatStatsMode()
  })
  onBeforeUnmount(() => {
    repeatStatsTracker?.destroy()
    repeatStatsLoopObserver?.disconnect()
  })

  return {
    repeatStats,
    hideRepeatStats,
    RepeatStatsTime,
    repeatStatsRange,
    getRepeatStatsTracker: () => repeatStatsTracker,
    getRepeatStatsLoopObserver: () => repeatStatsLoopObserver,
    loopActive,
    toggleLoop,
    syncRepeatStatsMode,
  }
}

/** @typedef {ReturnType<typeof useVideoLoop>} VideoLoop */
