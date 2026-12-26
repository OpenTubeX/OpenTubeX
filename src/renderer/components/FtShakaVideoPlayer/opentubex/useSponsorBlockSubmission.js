import { computed, reactive, ref } from 'vue'

import store from '../../../store/index'
import { submitSponsorBlockSegments } from '../../../helpers/sponsorblock'
import { SPONSORBLOCK_SUBMISSION_CATEGORIES } from '../../../helpers/player/sponsorBlockCategories'
import {
  getSponsorBlockSubmissionSegmentTimes,
  isSponsorBlockFullVideoCategory,
  isSponsorBlockFullVideoSegment,
  resolveSponsorBlockActionType,
} from '../../../helpers/player/sponsorBlockFullVideo'
import { translateSponsorBlockCategory } from '../../../helpers/player/utils'
import { parseNormalPlayTime } from '../../../helpers/podcasts'
import { openExternalLink, showToast } from '../../../helpers/utils'

const SPONSORBLOCK_PREVIEW_SECONDS = 2
const SPONSORBLOCK_PREVIEW_END_EPSILON_SECONDS = 0.01

function createSponsorBlockDraftId() {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }

  return `sb-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/** @param {number} seconds */
export function formatSponsorBlockTimestamp(seconds) {
  const milliseconds = Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000))
  const hours = Math.floor(milliseconds / 3_600_000)
  const minutes = String(Math.floor(milliseconds / 60_000) % 60)
  const secondsPart = (milliseconds % 60_000 / 1000).toFixed(3).padStart(6, '0')
  return hours > 0 ? `${hours}:${minutes.padStart(2, '0')}:${secondsPart}` : `${minutes}:${secondsPart}`
}

function normalizeSponsorBlockDraftTime(seconds) {
  if (!Number.isFinite(seconds)) {
    return null
  }

  return Math.max(0, Math.round(seconds * 1000) / 1000)
}

/**
 * OpenTubeX's SponsorBlock draft and submission workflow.
 *
 * @param {{
 *   canSeek: () => boolean,
 *   setCurrentTime: (time: number, recordSeekHistory?: boolean) => void,
 *   getPlayer: () => import('shaka-player').Player | null,
 *   isLive: import('vue').Ref<boolean>,
 *   onSubmittedSegments: (segments: Array<object>) => void,
 *   props: { videoId: string },
 *   showOverlayControls: () => void,
 *   sponsorBlockCurrentTime: import('vue').Ref<number>,
 *   setSponsorBlockPreviewMuted: (muted: boolean) => void,
 *   t: (key: string) => string,
 *   useSponsorBlock: import('vue').ComputedRef<boolean>,
 *   video: import('vue').Ref<HTMLVideoElement | null>
 * }} options
 */
export function useSponsorBlockSubmission({
  canSeek,
  setCurrentTime,
  getPlayer,
  isLive,
  onSubmittedSegments,
  props,
  showOverlayControls,
  sponsorBlockCurrentTime,
  setSponsorBlockPreviewMuted,
  t,
  useSponsorBlock,
  video,
}) {
  const sponsorBlockEnableSubmission = computed(() => !props.offline && store.getters.getSponsorBlockEnableSubmission)
  const sponsorBlockDraftSegmentsByVideoId = computed(() => store.getters.getSponsorBlockDraftSegmentsByVideoId)

  /** @type {import('vue').Ref<{id: string, startTime: number, endTime: number | null, category: import('../../../helpers/sponsorblock').SponsorBlockCategory, actionType: 'skip' | 'mute' | 'full' | 'poi', previewed: boolean}[]>} */
  const sponsorBlockDraftSegments = ref([])
  const sponsorBlockDraftEditValues = reactive({})
  const sponsorBlockDraftEditingStates = reactive({})
  const sponsorBlockSubmissionMenuOpen = ref(false)
  const sponsorBlockSubmissionError = ref('')
  const sponsorBlockSubmissionPending = ref(false)
  const sponsorBlockPreviewSkipSegment = ref(null)
  let sponsorBlockPreviewSkipAnimationFrame = null

  const sponsorBlockSubmissionAvailable = computed(() => {
    return useSponsorBlock.value &&
      sponsorBlockEnableSubmission.value &&
      props.videoId !== '' &&
      !isLive.value
  })

  const sponsorBlockCompleteDraftSegments = computed(() => {
    return sponsorBlockDraftSegments.value.filter(isSponsorBlockDraftComplete)
  })

  const sponsorBlockHasIncompleteDraft = computed(() => {
    return sponsorBlockDraftSegments.value.some(segment => !isSponsorBlockDraftComplete(segment))
  })

  const sponsorBlockSubmissionVisibleButtons = computed(() => {
    if (!sponsorBlockSubmissionAvailable.value) {
      return []
    }

    const visibleButtons = []

    if (sponsorBlockDraftSegments.value.length === 0) {
      visibleButtons.push('start')
      return visibleButtons
    }

    visibleButtons.push('menu')

    if (sponsorBlockHasIncompleteDraft.value) {
      visibleButtons.push('cancel', 'end')
    } else {
      visibleButtons.push('start')
    }

    if (sponsorBlockCompleteDraftSegments.value.length > 0) {
      visibleButtons.push('clear')
    }

    return visibleButtons
  })

  /** What the submission buttons and their keyboard shortcuts do. */
  const sponsorBlockSubmissionActions = {
    start: startSponsorBlockDraft,
    end: endSponsorBlockDraft,
    menu: () => {
      if (sponsorBlockSubmissionMenuOpen.value) closeSponsorBlockSubmissionMenu()
      else openSponsorBlockSubmissionMenu()
    },
    cancel: cancelCurrentSponsorBlockDraft,
    clear: clearSponsorBlockDrafts,
  }

  function isSponsorBlockDraftEditing(segmentId) {
    return sponsorBlockDraftEditingStates[segmentId] !== false
  }

  function showSponsorBlockSubmissionError(message) {
    sponsorBlockSubmissionError.value = message
    showToast({ message, icon: ['fas', 'circle-exclamation'] })
  }

  function setSponsorBlockDraftEditValue(segment) {
    sponsorBlockDraftEditValues[segment.id] = {
      startTime: formatSponsorBlockTimestamp(segment.startTime),
      endTime: segment.endTime == null ? '' : formatSponsorBlockTimestamp(segment.endTime),
      category: segment.category,
      actionType: segment.actionType
    }
  }

  function pruneSponsorBlockDraftEditValues() {
    const validIds = new Set(sponsorBlockDraftSegments.value.map(segment => segment.id))

    for (const state of [sponsorBlockDraftEditValues, sponsorBlockDraftEditingStates]) {
      for (const id of Object.keys(state)) {
        if (!validIds.has(id)) delete state[id]
      }
    }
  }

  function findSponsorBlockDraft(segmentId) {
    return sponsorBlockDraftSegments.value.find(segment => segment.id === segmentId)
  }

  function normalizeSponsorBlockDraftSegment(segment) {
    const category = SPONSORBLOCK_SUBMISSION_CATEGORIES.includes(segment?.category)
      ? segment.category
      : 'sponsor'
    const actionType = resolveSponsorBlockActionType(category, segment?.actionType)

    const startTime = actionType === 'full'
      ? 0
      : normalizeSponsorBlockDraftTime(segment?.startTime) ?? 0
    const endTime = actionType === 'full'
      ? 0
      : normalizeSponsorBlockDraftTime(segment?.endTime)

    return {
      id: typeof segment?.id === 'string' && segment.id !== '' ? segment.id : createSponsorBlockDraftId(),
      startTime,
      endTime,
      category,
      actionType,
      previewed: actionType === 'full' || Boolean(segment?.previewed && (endTime != null || isSponsorBlockPointCategory(category)))
    }
  }

  function loadSponsorBlockDrafts() {
    const persistedDrafts = sponsorBlockDraftSegmentsByVideoId.value[props.videoId] ?? []
    const previousDrafts = new Map(sponsorBlockDraftSegments.value.map(segment => [segment.id, segment]))
    sponsorBlockDraftSegments.value = persistedDrafts.map(normalizeSponsorBlockDraftSegment)
    sponsorBlockDraftSegments.value.forEach((segment) => {
      // Saving one draft reloads them all, so keep times typed into the others
      const previous = previousDrafts.get(segment.id)
      if (['startTime', 'endTime', 'category', 'actionType'].some(key => segment[key] !== previous?.[key])) {
        setSponsorBlockDraftEditValue(segment)
      }
    })
    pruneSponsorBlockDraftEditValues()

    if (sponsorBlockDraftSegments.value.length === 0) {
      sponsorBlockSubmissionMenuOpen.value = false
      stopSponsorBlockPreviewSkip()
    }
  }

  function stopSponsorBlockPreviewSkip() {
    setSponsorBlockPreviewMuted(false)
    sponsorBlockPreviewSkipSegment.value = null

    cancelAnimationFrame(sponsorBlockPreviewSkipAnimationFrame)
  }

  function startSponsorBlockPreviewSkipMonitor() {
    cancelAnimationFrame(sponsorBlockPreviewSkipAnimationFrame)

    const step = () => {
      if (!sponsorBlockPreviewSkipSegment.value || !video.value || !getPlayer() || !canSeek()) {
        return
      }

      handleSponsorBlockPreviewSkip(video.value.currentTime)

      if (sponsorBlockPreviewSkipSegment.value) {
        sponsorBlockPreviewSkipAnimationFrame = requestAnimationFrame(step)
      }
    }

    sponsorBlockPreviewSkipAnimationFrame = requestAnimationFrame(step)
  }

  async function persistSponsorBlockDrafts() {
    const persistedDrafts = { ...sponsorBlockDraftSegmentsByVideoId.value }

    if (sponsorBlockDraftSegments.value.length === 0) {
      delete persistedDrafts[props.videoId]
    } else {
      persistedDrafts[props.videoId] = sponsorBlockDraftSegments.value.map(normalizeSponsorBlockDraftSegment)
    }

    await store.dispatch('updateSponsorBlockDraftSegmentsByVideoId', persistedDrafts)
  }

  function getCurrentSponsorBlockDraft() {
    return sponsorBlockDraftSegments.value.findLast(segment => segment.endTime == null) ?? null
  }

  function getSponsorBlockSubmissionVideoDuration() {
    const player = getPlayer()
    const seekRangeEnd = player?.seekRange()?.end
    const mediaDuration = video.value?.duration
    const durations = [seekRangeEnd, mediaDuration].filter(Number.isFinite)

    return durations.length > 0 ? Math.max(...durations) : null
  }

  // Round down so the millisecond timestamp stays within the duration
  function clampSponsorBlockDraftTime(seconds) {
    const duration = getSponsorBlockSubmissionVideoDuration()
    return duration == null ? seconds : Math.min(seconds, Math.floor(duration * 1000) / 1000)
  }

  function openSponsorBlockSubmissionMenu() {
    if (!sponsorBlockSubmissionAvailable.value || sponsorBlockDraftSegments.value.length === 0) {
      return
    }

    sponsorBlockSubmissionMenuOpen.value = true
    sponsorBlockSubmissionError.value = ''
    showOverlayControls()
  }

  function closeSponsorBlockSubmissionMenu() {
    sponsorBlockSubmissionMenuOpen.value = false
    sponsorBlockSubmissionError.value = ''
  }

  async function copySponsorBlockSegmentToDraft(segment) {
    if (!sponsorBlockSubmissionAvailable.value || sponsorBlockSubmissionPending.value ||
      !SPONSORBLOCK_SUBMISSION_CATEGORIES.includes(segment.category)) {
      return false
    }

    const videoId = props.videoId
    const draft = normalizeSponsorBlockDraftSegment({ ...segment, id: createSponsorBlockDraftId(), previewed: false })
    sponsorBlockDraftSegments.value.push(draft)
    setSponsorBlockDraftEditValue(draft)
    await persistSponsorBlockDrafts()
    if (props.videoId !== videoId) return false
    openSponsorBlockSubmissionMenu()
    return true
  }

  async function startSponsorBlockDraft() {
    if (!sponsorBlockSubmissionAvailable.value || getCurrentSponsorBlockDraft() !== null) {
      return
    }

    const draft = {
      id: createSponsorBlockDraftId(),
      startTime: Math.max(video.value?.currentTime ?? 0, 0),
      endTime: null,
      category: 'sponsor',
      actionType: 'skip',
      previewed: false
    }
    sponsorBlockDraftSegments.value.push(draft)
    setSponsorBlockDraftEditValue(draft)
    sponsorBlockSubmissionError.value = ''
    await persistSponsorBlockDrafts()
  }

  async function endSponsorBlockDraft() {
    const draft = getCurrentSponsorBlockDraft()
    if (!draft) {
      return
    }

    const clampedEndTime = clampSponsorBlockDraftTime(normalizeSponsorBlockDraftTime(Math.max(video.value?.currentTime ?? 0, 0)) ?? 0)
    if (clampedEndTime <= draft.startTime) {
      showSponsorBlockSubmissionError(t('Video.Player.SponsorBlock.EndTimeAfterStart'))
      return
    }

    Object.assign(draft, { endTime: clampedEndTime, previewed: false })
    setSponsorBlockDraftEditValue(draft)
    sponsorBlockDraftEditingStates[draft.id] = true
    sponsorBlockSubmissionError.value = ''
    await persistSponsorBlockDrafts()
    openSponsorBlockSubmissionMenu()
  }

  async function cancelCurrentSponsorBlockDraft() {
    const currentDraft = getCurrentSponsorBlockDraft()
    if (currentDraft) await deleteSponsorBlockDraft(currentDraft.id)
  }

  async function clearSponsorBlockDrafts() {
    if (sponsorBlockCompleteDraftSegments.value.length === 0) {
      return
    }

    if (!confirm(t('Video.Player.SponsorBlock.ClearSegmentsPrompt'))) {
      return
    }

    sponsorBlockDraftSegments.value = []
    pruneSponsorBlockDraftEditValues()
    closeSponsorBlockSubmissionMenu()
    await persistSponsorBlockDrafts()
  }

  function updateSponsorBlockDraftEditField(segmentId, field, value) {
    sponsorBlockDraftEditValues[segmentId][field] = value
  }

  async function updateSponsorBlockDraftCategory(segmentId, value) {
    const editValue = sponsorBlockDraftEditValues[segmentId]
    editValue.category = value

    if (value === 'exclusive_access') {
      editValue.actionType = 'full'
    } else if (editValue.actionType === 'full' && !isSponsorBlockFullVideoCategory(value)) {
      editValue.actionType = 'skip'
      editValue.endTime = ''
    }

    await saveSponsorBlockDraft(segmentId)
  }

  async function updateSponsorBlockDraftActionType(segmentId, value) {
    const editValue = sponsorBlockDraftEditValues[segmentId]
    editValue.actionType = value
    if (findSponsorBlockDraft(segmentId)?.actionType === 'full' && value !== 'full') {
      editValue.endTime = ''
    }
    await saveSponsorBlockDraft(segmentId)
  }

  async function saveSponsorBlockDraft(segmentId) {
    const segment = findSponsorBlockDraft(segmentId)
    if (!segment) {
      return false
    }

    const editValue = sponsorBlockDraftEditValues[segmentId]
    const category = SPONSORBLOCK_SUBMISSION_CATEGORIES.includes(editValue.category) ? editValue.category : 'sponsor'
    const actionType = resolveSponsorBlockActionType(category, editValue.actionType)
    const isPointCategory = actionType === 'poi'
    const isFullVideo = actionType === 'full'
    const startTime = isFullVideo ? 0 : normalizeSponsorBlockDraftTime(parseNormalPlayTime(editValue.startTime))
    const endTime = isFullVideo
      ? 0
      : isPointCategory ? null : normalizeSponsorBlockDraftTime(parseNormalPlayTime(editValue.endTime))

    if (startTime == null) {
      showSponsorBlockSubmissionError(t('Video.Player.SponsorBlock.InvalidStartTime'))
      return false
    }

    if (!isPointCategory && !isFullVideo && endTime != null && endTime <= startTime) {
      showSponsorBlockSubmissionError(t('Video.Player.SponsorBlock.EndTimeAfterStart'))
      return false
    }

    const currentDuration = getSponsorBlockSubmissionVideoDuration()
    if (!isFullVideo && currentDuration != null && (isPointCategory ? startTime : endTime) > currentDuration) {
      showSponsorBlockSubmissionError(t('Video.Player.SponsorBlock.EndTimeBeforeVideoEnd'))
      return false
    }

    const hasChanged = segment.startTime !== startTime ||
      segment.endTime !== endTime ||
      segment.category !== category ||
      segment.actionType !== actionType

    Object.assign(segment, {
      startTime,
      endTime,
      category,
      actionType,
      previewed: isFullVideo || (!hasChanged && segment.previewed)
    })
    setSponsorBlockDraftEditValue(segment)
    sponsorBlockSubmissionError.value = ''
    await persistSponsorBlockDrafts()
    return true
  }

  async function toggleSponsorBlockDraftEditing(segmentId) {
    if (isSponsorBlockDraftEditing(segmentId)) {
      if (await saveSponsorBlockDraft(segmentId)) {
        sponsorBlockDraftEditingStates[segmentId] = false
      }
    } else {
      const segment = findSponsorBlockDraft(segmentId)
      if (!segment) {
        return
      }

      setSponsorBlockDraftEditValue(segment)
      sponsorBlockDraftEditingStates[segmentId] = true
    }
  }

  async function setSponsorBlockDraftTime(segmentId, field, value) {
    const editValue = sponsorBlockDraftEditValues[segmentId]
    editValue[field] = value == null ? '' : formatSponsorBlockTimestamp(clampSponsorBlockDraftTime(value))
    await saveSponsorBlockDraft(segmentId)
  }

  async function previewSponsorBlockDraft(segmentId, mode = 'preview') {
    if (!canSeek()) {
      return
    }

    if (!await saveSponsorBlockDraft(segmentId)) {
      return
    }

    const draft = findSponsorBlockDraft(segmentId)
    if (!draft) {
      return
    }

    if (draft.endTime == null && !isSponsorBlockPointSegment(draft)) {
      return
    }

    stopSponsorBlockPreviewSkip()

    if (mode === 'inspect') {
      setCurrentTime(draft.startTime, true)
      sponsorBlockCurrentTime.value = draft.startTime
      showOverlayControls()
      return
    }

    if (mode === 'end') {
      if (draft.endTime == null) {
        return
      }

      setCurrentTime(draft.endTime, true)
      sponsorBlockCurrentTime.value = draft.endTime
      showOverlayControls()
      return
    }

    if (isSponsorBlockPointSegment(draft)) {
      setCurrentTime(draft.startTime, true)
      sponsorBlockCurrentTime.value = draft.startTime
      draft.previewed = true
      sponsorBlockSubmissionError.value = ''
      await persistSponsorBlockDrafts()
      showOverlayControls()
      return
    }

    const previewStartTime = Math.max(draft.startTime - (SPONSORBLOCK_PREVIEW_SECONDS * video.value.playbackRate), 0)

    setCurrentTime(previewStartTime, true)
    sponsorBlockCurrentTime.value = previewStartTime
    sponsorBlockPreviewSkipSegment.value = {
      id: draft.id,
      actionType: draft.actionType,
      startTime: draft.startTime,
      endTime: draft.endTime
    }
    startSponsorBlockPreviewSkipMonitor()
    draft.previewed = true
    sponsorBlockSubmissionError.value = ''
    await persistSponsorBlockDrafts()

    try {
      await video.value.play()
    } catch (error) {
      console.error('failed to play SponsorBlock preview', error)
    }

    showOverlayControls()
  }

  async function deleteSponsorBlockDraft(segmentId) {
    sponsorBlockDraftSegments.value = sponsorBlockDraftSegments.value.filter(segment => segment.id !== segmentId)
    pruneSponsorBlockDraftEditValues()
    if (sponsorBlockDraftSegments.value.length === 0) {
      closeSponsorBlockSubmissionMenu()
    }

    if (sponsorBlockPreviewSkipSegment.value?.id === segmentId) {
      stopSponsorBlockPreviewSkip()
    }

    sponsorBlockSubmissionError.value = ''
    await persistSponsorBlockDrafts()
  }

  function getSponsorBlockSubmitErrorMessage(error) {
    const status = Number.parseInt(error?.name?.split(':')[1] ?? '', 10)

    switch (status) {
      case 400:
        return t('Video.Player.SponsorBlock.SubmissionBadRequest')
      case 403:
        return error.message || t('Video.Player.SponsorBlock.SubmissionForbidden')
      case 409:
        return t('Video.Player.SponsorBlock.SubmissionDuplicate')
      case 429:
        return t('Video.Player.SponsorBlock.SubmissionRateLimited')
      default:
        return error?.message || t('Video.Player.SponsorBlock.SubmissionFailed')
    }
  }

  function isSponsorBlockPointCategory(category) {
    return category === 'poi_highlight'
  }

  function isSponsorBlockPointSegment(segment) {
    return segment.actionType === 'poi' || isSponsorBlockPointCategory(segment.category)
  }

  const sponsorBlockSubmissionCategoryNames = computed(() => {
    return SPONSORBLOCK_SUBMISSION_CATEGORIES.map(category => {
      return translateSponsorBlockCategory(category, { short: false })
    })
  })

  /**
   * @param {string} category
   * @returns {Array<'skip' | 'mute' | 'full'>}
   */
  function getSponsorBlockActionTypeSelectValues(category) {
    if (category === 'exclusive_access') {
      return ['full']
    }

    if (isSponsorBlockFullVideoCategory(category)) {
      return ['skip', 'mute', 'full']
    }

    return ['skip', 'mute']
  }

  /**
   * @param {string} category
   * @returns {string[]}
   */
  function getSponsorBlockActionTypeSelectNames(category) {
    const labels = {
      skip: t('Video.Player.SponsorBlock.SkipActionType'),
      mute: t('Video.Player.SponsorBlock.MuteActionType'),
      full: t('Video.Player.SponsorBlock.FullVideo'),
    }

    return getSponsorBlockActionTypeSelectValues(category).map(value => labels[value])
  }

  function isSponsorBlockDraftComplete(segment) {
    return isSponsorBlockPointSegment(segment) ||
      isSponsorBlockFullVideoSegment(segment) ||
      typeof segment.endTime === 'number'
  }

  function sponsorBlockDraftRequiresPreview(segment) {
    return !isSponsorBlockPointSegment(segment) && !isSponsorBlockFullVideoSegment(segment)
  }

  async function submitSponsorBlockDrafts() {
    if (!sponsorBlockSubmissionAvailable.value || sponsorBlockSubmissionPending.value) {
      return
    }

    if (sponsorBlockDraftSegments.value.length === 0) {
      sponsorBlockSubmissionError.value = t('Video.Player.SponsorBlock.NoSegmentsToSubmit')
      return
    }

    if (sponsorBlockHasIncompleteDraft.value) {
      showSponsorBlockSubmissionError(t('Video.Player.SponsorBlock.CompleteSegmentsBeforeSubmitting'))
      return
    }

    for (const segment of sponsorBlockDraftSegments.value) {
      if (!await saveSponsorBlockDraft(segment.id)) {
        return
      }
    }

    if (sponsorBlockDraftSegments.value.some(segment => sponsorBlockDraftRequiresPreview(segment) && !segment.previewed)) {
      showSponsorBlockSubmissionError(t('Video.Player.SponsorBlock.PreviewRequired'))
      return
    }

    const duplicateKeySet = new Set()
    for (const segment of sponsorBlockDraftSegments.value) {
      const duplicateKey = `${segment.startTime}-${segment.endTime}-${segment.category}`
      if (duplicateKeySet.has(duplicateKey)) {
        showSponsorBlockSubmissionError(t('Video.Player.SponsorBlock.DuplicateSegments'))
        return
      }

      duplicateKeySet.add(duplicateKey)
    }

    sponsorBlockSubmissionPending.value = true
    sponsorBlockSubmissionError.value = ''

    try {
      const videoDuration = getSponsorBlockSubmissionVideoDuration()
      const submissionSegments = sponsorBlockDraftSegments.value.map(segment => ({
        segment: getSponsorBlockSubmissionSegmentTimes(segment),
        category: segment.category,
        actionType: segment.actionType,
        description: ''
      }))
      const response = await submitSponsorBlockSegments(
        props.videoId,
        videoDuration,
        submissionSegments
      )

      onSubmittedSegments(response.map((segment, index) => ({
        uuid: segment.UUID,
        category: segment.category,
        actionType: segment.actionType ?? submissionSegments[index]?.actionType,
        startTime: segment.segment[0],
        endTime: segment.segment[1]
      })))

      sponsorBlockDraftSegments.value = []
      pruneSponsorBlockDraftEditValues()
      closeSponsorBlockSubmissionMenu()
      await persistSponsorBlockDrafts()
      showToast({ message: t('Video.Player.SponsorBlock.SubmissionSuccess'), icon: ['fas', 'check'] })
    } catch (error) {
      sponsorBlockSubmissionError.value = getSponsorBlockSubmitErrorMessage(error)
      showToast({ message: sponsorBlockSubmissionError.value, time: 5000, icon: ['fas', 'circle-exclamation'] })
    } finally {
      sponsorBlockSubmissionPending.value = false
    }
  }

  function openSponsorBlockGuidelines() {
    openExternalLink('https://wiki.sponsor.ajay.app/w/Guidelines')
  }

  function handleSponsorBlockPreviewSkip(currentTime) {
    const previewSegment = sponsorBlockPreviewSkipSegment.value
    if (!previewSegment || !canSeek()) {
      return
    }

    if (currentTime >= previewSegment.endTime || currentTime < previewSegment.startTime - 5) {
      stopSponsorBlockPreviewSkip()
      return
    }

    if (previewSegment.actionType === 'mute') {
      setSponsorBlockPreviewMuted(currentTime >= previewSegment.startTime)
      return
    }

    if (currentTime >= previewSegment.startTime && currentTime <= previewSegment.endTime) {
      const player = getPlayer()
      const seekRange = player.seekRange()
      const targetTime = Math.min(previewSegment.endTime + SPONSORBLOCK_PREVIEW_END_EPSILON_SECONDS, seekRange.end)
      setCurrentTime(targetTime)
      sponsorBlockCurrentTime.value = targetTime
      stopSponsorBlockPreviewSkip()
    }
  }

  return {
    cancelCurrentSponsorBlockDraft,
    clearSponsorBlockDrafts,
    closeSponsorBlockSubmissionMenu,
    copySponsorBlockSegmentToDraft,
    deleteSponsorBlockDraft,
    endSponsorBlockDraft,
    getSponsorBlockSubmissionVideoDuration,
    handleSponsorBlockPreviewSkip,
    isSponsorBlockDraftEditing,
    isSponsorBlockFullVideoSegment,
    isSponsorBlockPointSegment,
    loadSponsorBlockDrafts,
    openSponsorBlockGuidelines,
    openSponsorBlockSubmissionMenu,
    previewSponsorBlockDraft,
    setSponsorBlockDraftTime,
    sponsorBlockCompleteDraftSegments,
    sponsorBlockDraftEditValues,
    sponsorBlockDraftSegments,
    sponsorBlockDraftSegmentsByVideoId,
    sponsorBlockEnableSubmission,
    sponsorBlockSubmissionCategories: SPONSORBLOCK_SUBMISSION_CATEGORIES,
    sponsorBlockSubmissionCategoryNames,
    getSponsorBlockActionTypeSelectNames,
    getSponsorBlockActionTypeSelectValues,
    sponsorBlockSubmissionError,
    sponsorBlockSubmissionMenuOpen,
    sponsorBlockSubmissionPending,
    sponsorBlockSubmissionActions,
    sponsorBlockSubmissionVisibleButtons,
    startSponsorBlockDraft,
    submitSponsorBlockDrafts,
    toggleSponsorBlockDraftEditing,
    updateSponsorBlockDraftCategory,
    updateSponsorBlockDraftActionType,
    updateSponsorBlockDraftEditField,
  }
}
