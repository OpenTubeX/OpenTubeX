// @ts-check
// SponsorBlock on the Watch page: the segments, the info panel with its votes,
// and the drafts of new segments, all from the WebView player's own code. That
// code also skips and mutes, which the native player does itself, because it
// knows the exact position. So it never may seek here, except where the user
// asked for it.
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSponsorBlockSegments } from '../../renderer/components/FtShakaVideoPlayer/opentubex/useSponsorBlockSegments'
import { getSponsorBlockCategoryVoteOptions } from '../../renderer/helpers/player/sponsorBlockCategories'
import { translateSponsorBlockCategory } from '../../renderer/helpers/player/utils'
import store from '../../renderer/store/index'

/**
 * @param {object} options
 * @param {Record<string, any>} options.props of the player
 * @param {(event: string, ...args: any[]) => void} options.emit
 * @param {import('./playerState.js').PlayerState} options.playerState
 * @param {(name: string, data?: Record<string, unknown>) => void} options.command
 */
export function useNativeSponsorBlock({ props, emit, playerState, command }) {
  const { t, locale } = useI18n()
  const { report, position } = playerState
  /** How many actions of the user may move playback right now, as they can overlap. */
  let seekPermits = 0
  /** The segments to play, replaced whenever the shared code would draw them again. */
  const playbackSegments = shallowRef(/** @type {any[]} */ ([]))

  /** @param {number} seconds */
  function seek(seconds) {
    if (seekPermits > 0) command('seek', { position: seconds })
  }

  // The parts of a media element that the shared code reads
  const video = shallowRef({
    get currentTime() { return position() },
    set currentTime(value) { seek(value) },
    get duration() { return report.duration ?? NaN },
    get paused() { return report.paused },
    get ended() { return report.ended },
    get playbackRate() { return report.rate },
    get muted() { return report.muted },
    set muted(_value) { /* The native player mutes. */ },
    play: async () => command('play'),
  })
  const seekRange = () => ({ start: report.seekStart, end: report.seekEnd ?? report.duration ?? Infinity })

  const shared = useSponsorBlockSegments(/** @type {any} */ ({
    props,
    emit,
    t,
    locale,
    container: ref(null),
    video,
    isLive: computed(() => props.isLive),
    playbackEnded: computed(() => report.ended),
    getPlayer: () => ({ seekRange }),
    getUi: () => ({ getControls: () => ({ hideSettingsMenus: () => {} }) }),
    playbackState: { accumulatedSeekSeconds: 0 },
    fullscreenPanels: { dockedPanelMemory: new Map(), dockedPanels: { sponsorBlock: {} }, setDockedPanel: () => {} },
    seeking: { canSeek: () => seekPermits > 0, setCurrentTime: seek },
    shortsControls: {},
    clearSponsorBlockMarkers: () => { playbackSegments.value = [] },
    refreshSponsorBlockMarkers: () => { playbackSegments.value = [...shared.getSponsorBlockSegments()] },
    showOverlayControls: () => {},
  }))

  /**
   * @template T
   * @param {() => T} action something the user started, which may move playback
   */
  function allowSeek(action) {
    seekPermits++
    try {
      return action()
    } finally {
      seekPermits--
    }
  }

  /**
   * Plays the video around a draft. The native player skips or mutes the draft
   * at its exact times.
   * @param {string} id
   * @param {'preview' | 'inspect' | 'end'} mode
   */
  async function preview(id, mode) {
    // Typed times that are wrong keep the draft as it was, which must not play instead
    if (!await shared.saveSponsorBlockDraft(id)) return
    seekPermits++
    try {
      await shared.previewSponsorBlockDraft(id, mode)
    } finally {
      seekPermits--
    }
    const draft = shared.sponsorBlockDraftSegments.value.find(segment => segment.id === id)
    if (mode === 'preview' && draft?.previewed && draft.endTime !== null && draft.actionType !== 'full') {
      command('previewSegment', { startTime: draft.startTime, endTime: draft.endTime, mute: draft.actionType === 'mute' })
    }
  }

  const categories = computed(() => Object.fromEntries(Object.entries(shared.sponsorSkips.value.categoryData)
    .map(([category, data]) => [category, /** @type {any} */ (data).skip])))

  shared.loadSponsorBlockDrafts()
  if (shared.useSponsorBlock.value) {
    shared.setupSponsorBlock()
    if (shared.sponsorBlockInfoOpen.value) shared.refreshSponsorBlockContributionStats()
  }
  watch(() => [props.videoId, props.published], ([id], [previousId]) => {
    if (id !== previousId) shared.loadSponsorBlockDrafts()
  })
  onScopeDispose(() => {
    shared.cancelSponsorBlockRequests()
    shared.cancelSponsorBlockSkipSchedule()
    shared.clearSponsorBlockNotFoundRefetchTimeout()
  })

  return {
    shared,
    preview,
    allowSeek,
    /** @param {number} seconds */
    handleTimeUpdate(seconds) {
      shared.sponsorBlockCurrentTime.value = seconds
      shared.emitTerminalSponsorBlockOutroStarted(seconds)
    },
    /** What the native player skips, mutes, offers and draws on the seek bar. */
    playback: computed(() => ({
      videoId: props.videoId,
      enabled: shared.useSponsorBlock.value,
      automatic: !props.sponsorBlockAutoSkipDisabled,
      prompts: !props.sponsorBlockChannelWhitelisted,
      notices: store.getters.getSponsorBlockShowSkippedToast,
      noticeSeconds: Math.max(2, Math.min(15, store.getters.getSponsorBlockSkippedToastDuration)),
      averageDuration: shared.getSponsorBlockAverageVideoDuration(),
      // The segments leave out what the viewer does not want to see.
      hasNonMusic: shared.hasSponsorBlockMusicOfftopicSegment.value,
      segments: playbackSegments.value.map(segment => ({
        uuid: segment.uuid,
        category: segment.category,
        label: translateSponsorBlockCategory(segment.category),
        color: shared.getSponsorBlockToastColors([segment])[0],
        actionType: segment.actionType,
        startTime: segment.startTime,
        endTime: segment.endTime,
        behavior: categories.value[segment.category] ?? 'showInSeekBar',
      })),
    })),
    /** Drafts of new segments and why they cannot be sent yet. */
    submission: computed(() => ({
      buttons: shared.sponsorBlockSubmissionVisibleButtons.value,
      menuOpen: shared.sponsorBlockSubmissionMenuOpen.value,
      pending: shared.sponsorBlockSubmissionPending.value,
      error: shared.sponsorBlockSubmissionError.value,
      categories: shared.sponsorBlockSubmissionCategories.map((category, index) => ({
        id: category,
        label: shared.sponsorBlockSubmissionCategoryNames.value[index],
      })),
      drafts: shared.sponsorBlockDraftSegments.value.map(draft => ({
        id: draft.id,
        startTime: draft.startTime,
        endTime: draft.endTime,
        category: draft.category,
        actionType: draft.actionType,
        previewed: draft.previewed,
        edit: { ...shared.sponsorBlockDraftEditValues[draft.id] },
        isPoint: shared.isSponsorBlockPointSegment(draft),
        isFullVideo: shared.isSponsorBlockFullVideoSegment(draft),
        actionTypes: shared.getSponsorBlockActionTypeSelectValues(draft.category).map((/** @type {string} */ type, /** @type {number} */ index) => ({
          id: type,
          label: shared.getSponsorBlockActionTypeSelectNames(draft.category)[index],
        })),
      })),
    })),
  }
}

/** @typedef {ReturnType<typeof useNativeSponsorBlock>} NativeSponsorBlock */

/**
 * The categories the user can vote a segment into.
 * @param {string} actionType
 */
export const categoryVoteOptions = actionType => getSponsorBlockCategoryVoteOptions(actionType).map(category => ({
  id: category,
  label: translateSponsorBlockCategory(/** @type {any} */ (category), { short: false }),
}))
