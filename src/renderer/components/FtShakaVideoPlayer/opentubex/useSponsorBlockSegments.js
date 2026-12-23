import { computed, inject, ref, shallowRef, watch } from 'vue'
import store from '../../../store/index'
import { getSponsorBlockSegments } from '../../../helpers/player/utils'
import {
  SPONSORBLOCK_CATEGORIES,
  SPONSORBLOCK_INFO_ACTION_TYPES,
  SPONSORBLOCK_INFO_CATEGORIES,
  SPONSORBLOCK_PLAYBACK_ACTION_TYPES,
  SPONSORBLOCK_SEGMENT_START_TOLERANCE_SECONDS,
  isBeforeSponsorBlockSegmentEnd,
  useSponsorBlockPlayback,
} from './useSponsorBlockPlayback'

/** @typedef {import('../../../helpers/sponsorblock').SponsorBlockCategory} SponsorBlockCategory */

/**
 * Loads the video's SponsorBlock segments and skips or mutes them during playback, together with their notices and the submission of new segments.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackState: import('./playbackState').PlaybackState,
 *   fullscreenPanels: import('./useFullscreenPanels').FullscreenPanels,
 *   seeking: import('./useSeeking').Seeking,
 *   shortsControls: import('./useShortsControls').ShortsControls,
 *   clearSponsorBlockMarkers: () => void,
 *   refreshSponsorBlockMarkers: () => void,
 *   showOverlayControls: () => void,
 * }} options
 */
export function useSponsorBlockSegments({
  props,
  emit,
  t,
  locale,
  events,
  container,
  video,
  isLive,
  getPlayer,
  getUi,
  playbackState,
  fullscreenPanels,
  seeking,
  shortsControls,
  clearSponsorBlockMarkers,
  refreshSponsorBlockMarkers,
  showOverlayControls,
}) {
  const hardwareKeyboardAttached = inject('hardwareKeyboardAttached', ref(!process.env.IS_CAPACITOR))

  const sponsorBlockNoticesElement = shallowRef(null)
  const sponsorBlockNoticeSize = ref({ inline: 0, block: 0 })
  watch(sponsorBlockNoticesElement, (element, _previous, onCleanup) => {
    if (!element) {
      sponsorBlockNoticeSize.value = { inline: 0, block: 0 }
      return
    }
    const observer = new ResizeObserver(entries => {
      const size = entries[0].borderBoxSize[0]
      sponsorBlockNoticeSize.value = { inline: size.inlineSize, block: size.blockSize }
    })
    observer.observe(element)
    onCleanup(() => observer.disconnect())
  })

  /** @type {import('vue').ComputedRef<boolean>} */
  const useSponsorBlock = computed(() => {
    return (!props.offline || sponsorBlockInfoSegments.value.length > 0) && !props.externalUrl && store.getters.getUseSponsorBlock
  })

  /** @type {import('vue').ComputedRef<boolean>} */
  const sponsorBlockShowSkippedToast = computed(() => {
    return store.getters.getSponsorBlockShowSkippedToast
  })

  const sponsorSkips = computed(() => {
    // save some work when sponsorblock is disabled
    if (!useSponsorBlock.value) {
      return {
        autoSkip: new Set(),
        seekBar: [],
        promptSkip: new Set(),
        categoryData: {}
      }
    }

    /** @type {SponsorBlockCategory[]} */
    /** @type {Set<SponsorBlockCategory>} */
    const autoSkip = new Set()

    /** @type {SponsorBlockCategory[]} */
    const seekBar = []

    /** @type {Set<SponsorBlockCategory>} */
    const promptSkip = new Set()

    /**
     * @type {{
     *   [key in SponsorBlockCategory]: {
     *     color: string,
     *     skip: 'autoSkip' | 'promptToSkip' | 'showInSeekBar' | 'doNothing'
     *   }
      }} */
    const categoryData = {}

    SPONSORBLOCK_CATEGORIES.forEach(x => {
      let sponsorVal = {}
      switch (x) {
        case 'sponsor':
          sponsorVal = store.getters.getSponsorBlockSponsor
          break
        case 'selfpromo':
          sponsorVal = store.getters.getSponsorBlockSelfPromo
          break
        case 'interaction':
          sponsorVal = store.getters.getSponsorBlockInteraction
          break
        case 'intro':
          sponsorVal = store.getters.getSponsorBlockIntro
          break
        case 'outro':
          sponsorVal = store.getters.getSponsorBlockOutro
          break
        case 'preview':
          sponsorVal = store.getters.getSponsorBlockRecap
          break
        case 'hook':
          sponsorVal = store.getters.getSponsorBlockHook
          break
        case 'music_offtopic':
          sponsorVal = store.getters.getSponsorBlockMusicOffTopic
          break
        case 'filler':
          sponsorVal = store.getters.getSponsorBlockFiller
          break
        case 'poi_highlight':
          sponsorVal = store.getters.getSponsorBlockHighlight
          break
      }

      const skip = x === 'poi_highlight' && sponsorVal.skip === 'autoSkip'
        ? 'promptToSkip'
        : sponsorVal.skip

      if (skip !== 'doNothing') {
        seekBar.push(x)
      }

      if (skip === 'autoSkip') {
        autoSkip.add(x)
      }

      if (skip === 'promptToSkip') {
        promptSkip.add(x)
      }

      categoryData[x] = {
        ...sponsorVal,
        skip
      }
    })
    return { autoSkip, seekBar, promptSkip, categoryData }
  })

  /**
   * @type {{
   *   uuid: string
   *   category: SponsorBlockCategory
   *   actionType?: 'skip' | 'mute' | 'full' | 'poi'
   *   startTime: number,
   *   endTime: number
   * }[]}
   */
  let sponsorBlockSegments = []
  let sponsorBlockLoadedVideoId = null
  let sponsorBlockRequestGeneration = 0
  let sponsorBlockAverageVideoDuration = 0

  /**
   * Yes a map would be much more suitable for this (unlike objects they retain the order that items were inserted),
   * but Vue 2 doesn't support reactivity on Maps, so we have to use an array instead
   * @type {import('vue').Ref<{uuid: string, translatedCategory: string, colors: string[], timeoutId: ReturnType<typeof setTimeout>|0, hideAt: number|null, hideRemainingMs: number, unskipped: boolean, countdownPaused: boolean, isHighlight: boolean, isMute: boolean, unskipTime: number|null}[]>}
   */
  const skippedSponsorBlockSegments = ref([])
  const sponsorBlockPlayback = useSponsorBlockPlayback({
    canSeek: seeking.canSeek,
    cancelFullscreenSponsorBlockRestore: () => {
      fullscreenPanels.dockedPanelMemory.set('sponsorBlock', false)
    },
    container,
    emit,
    events,
    getPlayer: () => getPlayer(),
    getRequestGeneration: () => sponsorBlockRequestGeneration,
    getSegments: () => sponsorBlockSegments,
    getUi: () => getUi(),
    hardwareKeyboardAttached,
    isLive,
    locale,
    props,
    refreshSponsorBlockMarkers,
    resetAccumulatedSeek: () => {
      playbackState.accumulatedSeekSeconds = 0
    },
    setAverageVideoDuration: (duration) => {
      sponsorBlockAverageVideoDuration = duration
    },
    setCurrentTime: seeking.setCurrentTime,
    setSegments: (segments) => {
      sponsorBlockSegments = segments
    },
    setupSponsorBlock,
    showOverlayControls,
    skipSponsorBlockSegments,
    skippedSponsorBlockSegments,
    sponsorBlockShowSkippedToast,
    sponsorSkips,
    t,
    useSponsorBlock,
    video,
  })
  const {
    sponsorBlockSubmission,
    cancelSponsorBlockSkipSchedule,
    clearSponsorBlockMuteSegments,
    closeSponsorBlockInfo,
    emitSponsorBlockInfoState,
    formatSponsorBlockToastCategories,
    getSponsorBlockToastColors,
    hasSponsorBlockMusicOfftopicSegment,
    promptSponsorBlockSegments,
    refreshSponsorBlockContributionStats,
    removePromptSponsorBlockToast,
    removeSponsorBlockToast,
    resetSponsorBlockPlaybackState,
    scheduleSponsorBlockNotFoundRefetch,
    scheduleSponsorBlockSkip,
    sponsorBlockContributionStatsLoaded,
    sponsorBlockContributionStatsLoading,
    sponsorBlockCurrentTime,
    sponsorBlockDismissedPromptSegments,
    sponsorBlockDoNotSkipSegments,
    sponsorBlockEnableSubmission,
    sponsorBlockInfoLoading,
    sponsorBlockInfoOpen,
    sponsorBlockInfoSegments,
    sponsorBlockMuteController,
    sponsorBlockToastEditingUuid,
    syncPromptSponsorBlockSegments,
    syncSponsorBlockMuteSegments,
    syncSponsorBlockPlaybackState,
    toggleSponsorBlockInfo,
    upsertSkippedSponsorBlockToast,
  } = sponsorBlockPlayback
  const {
    isSponsorBlockPointSegment,
    loadSponsorBlockDrafts,
    sponsorBlockCompleteDraftSegments,
    sponsorBlockDraftSegmentsByVideoId,
    sponsorBlockSubmissionVisibleButtons,
    updateSponsorBlockSubmissionState,
  } = sponsorBlockSubmission

  async function setupSponsorBlock() {
    const videoId = props.videoId
    const generation = ++sponsorBlockRequestGeneration
    const isCurrentRequest = () => generation === sponsorBlockRequestGeneration && videoId === props.videoId
    sponsorBlockLoadedVideoId = null
    let segments
    let averageDuration = 0
    let refetchWhenNotFound = false

    sponsorBlockSegments = []
    sponsorBlockAverageVideoDuration = 0
    resetSponsorBlockPlaybackState()

    sponsorBlockInfoLoading.value = true
    emitSponsorBlockInfoState()
    try {
      ({ segments, averageDuration } = await getSponsorBlockSegments(
        videoId,
        SPONSORBLOCK_INFO_CATEGORIES,
        SPONSORBLOCK_INFO_ACTION_TYPES
      ))
      if (!isCurrentRequest()) return
      sponsorBlockLoadedVideoId = videoId
      refetchWhenNotFound = segments.length === 0
    } catch (e) {
      if (!isCurrentRequest()) return
      console.error(e)
      segments = []
    } finally {
      if (isCurrentRequest()) {
        sponsorBlockInfoLoading.value = false
        emitSponsorBlockInfoState()
      }
    }

    // check if the component is already getting destroyed
    // which is possible because this function runs asynchronously
    if (!getUi() || !getPlayer()) {
      return
    }

    clearSponsorBlockMarkers()

    if (segments.length > 0) {
      sponsorBlockInfoSegments.value = segments
      sponsorBlockSegments = segments.filter(segment => {
        return SPONSORBLOCK_PLAYBACK_ACTION_TYPES.includes(segment.actionType) && sponsorSkips.value.seekBar.includes(segment.category)
      })
      sponsorBlockAverageVideoDuration = averageDuration
      hasSponsorBlockMusicOfftopicSegment.value = segments.some(segment => segment.category === 'music_offtopic')
    } else if (refetchWhenNotFound) {
      scheduleSponsorBlockNotFoundRefetch()
    }

    emitSponsorBlockInfoState()

    refreshSponsorBlockMarkers()
    syncSponsorBlockPlaybackState()
  }

  /**
   * @param {number} currentTime
   */
  function releaseLeftUnskippedSponsorBlockSegments(currentTime) {
    // Re-enable auto-skip for unskipped segments that playback has left and drop their toast.
    // This runs while auto-skip is off too, as the toast would otherwise stay at 0s.
    for (const [uuid, range] of sponsorBlockDoNotSkipSegments) {
      const segment = sponsorBlockSegments.find(seg => seg.uuid === uuid)
      if (segment && !isSponsorBlockPointSegment(segment) &&
        (currentTime < range.startTime - SPONSORBLOCK_SEGMENT_START_TOLERANCE_SECONDS || !isBeforeSponsorBlockSegmentEnd(currentTime, range.endTime))) {
        sponsorBlockDoNotSkipSegments.delete(uuid)
        removeSponsorBlockToast(uuid)
      }
    }
  }

  /**
   * @param {number} currentTime
   */
  function skipSponsorBlockSegments(currentTime) {
    releaseLeftUnskippedSponsorBlockSegments(currentTime)

    const { autoSkip } = sponsorSkips.value

    if (autoSkip.size === 0) {
      return
    }

    const video_ = video.value

    let newTime = 0
    const skippedSegments = []

    const autoSkipSegments = sponsorBlockSegments.filter(segment =>
      segment.actionType === 'skip' &&
      !isSponsorBlockPointSegment(segment) &&
      !sponsorBlockDoNotSkipSegments.has(segment.uuid) &&
      autoSkip.has(segment.category)
    )

    autoSkipSegments.forEach(segment => {
      if (isBeforeSponsorBlockSegmentEnd(currentTime, segment.endTime) &&
        (segment.startTime <= currentTime ||
          // if we already have a segment to skip, check if there are any that are less than 150ms later,
          // so that we can skip them all in one go (especially useful on slow connections)
          (newTime > 0 && (segment.startTime < newTime || segment.startTime - newTime <= 0.150) && segment.endTime > newTime))) {
        newTime = segment.endTime
        skippedSegments.push(segment)
      }
    })

    if (newTime === 0 || video_.ended) {
      return
    }

    // segments contained in the skipped range are jumped over too, so they belong to the same toast
    autoSkipSegments.forEach(segment => {
      if (!skippedSegments.includes(segment) && segment.startTime < newTime && isBeforeSponsorBlockSegmentEnd(currentTime, segment.endTime)) {
        skippedSegments.push(segment)
      }
    })

    const videoEnd = getPlayer().seekRange().end

    if (Math.abs(videoEnd - currentTime) < 1 || video_.ended) {
      return
    }

    if (newTime > videoEnd || Math.abs(videoEnd - newTime) < 1) {
      newTime = videoEnd
    }

    playbackState.accumulatedSeekSeconds = 0
    video_.currentTime = newTime
    sponsorBlockCurrentTime.value = newTime

    if (sponsorBlockShowSkippedToast.value) {
      skippedSegments.forEach(({ uuid }) => {
        removePromptSponsorBlockToast(uuid)
        sponsorBlockDismissedPromptSegments.add(uuid)
      })

      // overlapping or adjacent segments are skipped in one jump, so show a single toast for all of them
      upsertSkippedSponsorBlockToast({
        uuid: skippedSegments[0].uuid,
        groupUuids: skippedSegments.map(({ uuid }) => uuid),
        translatedCategory: formatSponsorBlockToastCategories(skippedSegments),
        colors: getSponsorBlockToastColors(skippedSegments)
      })
    }
  }

  /**
   * Stops a rewind at the end of the last auto-skipped segment that playback already passed,
   * so resuming shortly after a skip doesn't play into the segment and skip it again.
   * @param {number} targetTime
   * @param {number} currentTime
   */
  function clampRewindToSponsorBlockSkips(targetTime, currentTime) {
    if (!useSponsorBlock.value || props.sponsorBlockAutoSkipDisabled) return targetTime

    const { autoSkip } = sponsorSkips.value
    let clampedTime = targetTime
    for (const segment of sponsorBlockSegments) {
      if (segment.actionType === 'skip' &&
        !isSponsorBlockPointSegment(segment) &&
        !sponsorBlockDoNotSkipSegments.has(segment.uuid) &&
        autoSkip.has(segment.category) &&
        segment.endTime > clampedTime &&
        !isBeforeSponsorBlockSegmentEnd(currentTime, segment.endTime)) {
        clampedTime = segment.endTime
      }
    }
    // A live window that moved past the paused position puts the target ahead, which stays.
    return Math.max(targetTime, Math.min(clampedTime, currentTime))
  }

  watch(sponsorBlockSubmissionVisibleButtons, () => {
    updateSponsorBlockSubmissionState()
  }, { immediate: true })

  watch(useSponsorBlock, enabled => {
    if (!enabled) {
      closeSponsorBlockInfo()
      sponsorBlockMuteController.reset()
      clearSponsorBlockMuteSegments(props.offline)
      cancelSponsorBlockSkipSchedule()
      // without SponsorBlock nothing ends these toasts, so they would stay forever,
      // and re-enabling it starts over instead of keeping unskips without a toast to reskip them
      sponsorBlockDoNotSkipSegments.clear()
      sponsorBlockDismissedPromptSegments.clear()
      skippedSponsorBlockSegments.value
        .map(({ uuid }) => uuid)
        .forEach(removeSponsorBlockToast)
      promptSponsorBlockSegments.value = []
    } else if (sponsorBlockLoadedVideoId === props.videoId) {
      syncSponsorBlockPlaybackState()
    } else if (!sponsorBlockInfoLoading.value) {
      setupSponsorBlock()
    }
  })

  watch(() => props.sponsorBlockAutoSkipDisabled, disabled => {
    syncSponsorBlockMuteSegments(video.value?.currentTime ?? 0, !disabled)
    scheduleSponsorBlockSkip()
  })

  watch(() => props.sponsorBlockChannelWhitelisted, whitelisted => {
    // Clear even while the player reloads, when it can't seek
    if (whitelisted) {
      promptSponsorBlockSegments.value = []
    } else if (useSponsorBlock.value && seeking.canSeek()) {
      syncPromptSponsorBlockSegments(video.value?.currentTime ?? 0)
    }
  })

  watch(sponsorSkips, scheduleSponsorBlockSkip)

  watch(sponsorBlockEnableSubmission, (enabled) => {
    if (!enabled) sponsorBlockToastEditingUuid.value = null
    if (
      enabled &&
      sponsorBlockInfoOpen.value &&
      !sponsorBlockContributionStatsLoaded.value &&
      !sponsorBlockContributionStatsLoading.value
    ) {
      refreshSponsorBlockContributionStats()
    }
    emitSponsorBlockInfoState()
  })

  watch(sponsorBlockDraftSegmentsByVideoId, () => {
    loadSponsorBlockDrafts()
  }, { deep: true })

  watch(sponsorBlockCompleteDraftSegments, () => {
    if (useSponsorBlock.value && getUi()) {
      refreshSponsorBlockMarkers()
    }
  }, { deep: true })

  function toggleFullscreenSponsorBlock() {
    if (props.shortsPhonePanels) {
      shortsControls.requestShortsPhonePanel('sponsorBlock')
      return
    }
    const shouldOpen = !fullscreenPanels.dockedPanels.sponsorBlock.shown

    if (shouldOpen !== sponsorBlockInfoOpen.value) {
      toggleSponsorBlockInfo()
    }
    fullscreenPanels.setDockedPanel('sponsorBlock', shouldOpen)
  }

  function cancelSponsorBlockRequests() {
    sponsorBlockRequestGeneration++
  }

  return {
    ...sponsorBlockPlayback,
    ...sponsorBlockSubmission,
    sponsorBlockNoticesElement,
    sponsorBlockNoticeSize,
    useSponsorBlock,
    sponsorBlockShowSkippedToast,
    sponsorSkips,
    getSponsorBlockSegments: () => sponsorBlockSegments,
    setSponsorBlockLoadedVideoId: value => { sponsorBlockLoadedVideoId = value },
    getSponsorBlockRequestGeneration: () => sponsorBlockRequestGeneration,
    setSponsorBlockRequestGeneration: value => { sponsorBlockRequestGeneration = value },
    getSponsorBlockAverageVideoDuration: () => sponsorBlockAverageVideoDuration,
    skippedSponsorBlockSegments,
    setupSponsorBlock,
    releaseLeftUnskippedSponsorBlockSegments,
    skipSponsorBlockSegments,
    clampRewindToSponsorBlockSkips,
    toggleFullscreenSponsorBlock,
    cancelSponsorBlockRequests,
  }
}

/** @typedef {ReturnType<typeof useSponsorBlockSegments>} SponsorBlockSegments */
