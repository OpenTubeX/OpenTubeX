import { computed, ref, watch } from 'vue'

import store from '../../../store/index'
import { createCleanupSignal } from '../../../helpers/abortable'
import { getCachedPreferredVideoTitle, getPreferredVideoTitle } from '../../../helpers/original-text'
import { getDeArrowTitle } from '../../../helpers/sponsorblock'
import { SPONSORBLOCK_TERMINAL_OUTRO_TOLERANCE_SECONDS } from './useSponsorBlockPlayback'

// Videos without an end screen or an outro segment offer the next video this long before they end.
const UP_NEXT_PROMPT_FALLBACK_SECONDS = 10

/**
 * Where the video's own content ends: at its end screen, or at an outro segment that runs to the end.
 * @param {number | null} duration
 * @param {Array<{ startTime: number }>} annotations end screen elements
 * @param {Array<{ category: string, startTime: number, endTime: number }>} segments SponsorBlock segments
 * @returns {number | null}
 */
function getUpNextPromptStartTime(duration, annotations, segments) {
  if (!Number.isFinite(duration) || duration <= 0) return null

  let startTime = Infinity
  for (const annotation of annotations) {
    startTime = Math.min(startTime, annotation.startTime)
  }
  for (const segment of segments) {
    if (segment.category === 'outro' && Math.abs(segment.endTime - duration) <= SPONSORBLOCK_TERMINAL_OUTRO_TOLERANCE_SECONDS) {
      startTime = Math.min(startTime, segment.startTime)
    }
  }
  if (startTime === Infinity) startTime = duration - UP_NEXT_PROMPT_FALLBACK_SECONDS

  return startTime > 0 && startTime < duration ? startTime : null
}

/**
 * Offers the next video of the playlist or queue while the end screen or the outro plays.
 * @param {{
 *   currentTime: import('vue').Ref<number>,
 *   getDuration: () => number | null,
 *   getSegments: () => Array<{ category: string, startTime: number, endTime: number }>,
 *   hidden: import('vue').ComputedRef<boolean>,
 *   props: { videoId: string, annotations: Array<{ startTime: number }>, upNextVideo: { videoId: string, title?: string, route?: object, queueItemId?: string, playlistItemId?: string } | null },
 * }} options
 */
export function useUpNextPrompt({ currentTime, getDuration, getSegments, hidden, props }) {
  const enabled = computed(() => store.getters.getShowUpNextPrompt)
  // The current video and the offered entry, as another entry of the same video can follow
  const promptKey = computed(() => {
    const nextVideo = props.upNextVideo
    return `${props.videoId}\n${nextVideo?.queueItemId ?? nextVideo?.playlistItemId ?? nextVideo?.videoId}`
  })
  const dismissedKey = ref(null)

  const upNextPromptVisible = computed(() => {
    if (!enabled.value || hidden.value || !props.upNextVideo?.videoId || dismissedKey.value === promptKey.value) return false

    const startTime = getUpNextPromptStartTime(getDuration(), props.annotations, getSegments())
    return startTime !== null && currentTime.value >= startTime
  })

  const preferredTitle = ref(null)
  watch(
    [upNextPromptVisible, () => props.upNextVideo, () => store.getters.getAvoidTranslation],
    ([visible, video, avoidTranslation], _previous, onCleanup) => {
      preferredTitle.value = null
      // Queued external media and downloads open their own route, and their IDs are not YouTube's.
      if (!visible || avoidTranslation !== 'entire_app' || video.route) return

      const cachedTitle = getCachedPreferredVideoTitle(video.videoId, video.title)
      if (cachedTitle !== null) {
        preferredTitle.value = cachedTitle
        return
      }
      const signal = createCleanupSignal(onCleanup)
      getPreferredVideoTitle(video.videoId, video.title, signal).then((title) => {
        if (!signal.aborted && title) preferredTitle.value = title
      })
    }
  )

  const upNextPromptTitle = computed(() => getDeArrowTitle(props.upNextVideo?.videoId) ?? preferredTitle.value ?? props.upNextVideo?.title ?? '')

  function dismissUpNextPrompt() {
    dismissedKey.value = promptKey.value
  }

  return {
    dismissUpNextPrompt,
    upNextPromptTitle,
    upNextPromptVisible,
  }
}
