// @ts-check
// SponsorBlock of an open Watch page: the segments that the native player
// skips and mutes, the info panel with its votes, and the drafts of new ones.
import { formatWholeMinutes } from '../../renderer/helpers/digitalWellbeing'
import { SPONSORBLOCK_SUBMISSION_CATEGORIES } from '../../renderer/helpers/player/sponsorBlockCategories'
import { isSponsorBlockFullVideoSegment } from '../../renderer/helpers/player/sponsorBlockFullVideo'
import { formatNumber, t } from '../format/text.js'
import { defineSlices } from '../slices.js'
import { findSession, getSession } from '../watch/sessions.js'
import { pageSlice, useWatch } from './watch.js'

/** @typedef {import('./watch.js').SessionInput} SessionInput */

/** @param {SessionInput} input */
function getPlayerPart(input) {
  const part = getSession(input).player.value?.sponsorBlock
  if (!part) throw new Error('No player is loaded')
  return part
}

/** @param {number} minutes */
function timeSaved(minutes) {
  const safe = Number.isFinite(minutes) ? Math.max(minutes, 0) : 0
  const whole = Math.round(safe)
  return safe > 0 && whole === 0 ? t('Stats.Less than a minute') : formatWholeMinutes(t, whole)
}

/** What the user has contributed, as labels and values. @param {any} stats */
const contributions = stats => stats && [
  { label: t('Video.Player.SponsorBlock.Submissions'), value: formatNumber(stats.segmentCount) },
  { label: t('Video.Player.SponsorBlock.Skips'), value: formatNumber(stats.viewCount) },
  { label: t('Video.Player.SponsorBlock.TimeSaved'), value: timeSaved(stats.minutesSaved) },
]

/** The page's info panel, which outlives the player of a stream. @param {any} vm */
const infoView = vm => ({
  open: vm.showSidebarSponsorBlock,
  loading: vm.sponsorBlockInfo.loading === true,
  pending: vm.sponsorBlockInfo.pendingUuid ?? null,
  canVote: vm.sponsorBlockInfo.submissionEnabled === true,
  segments: vm.sponsorBlockInfo.segments.map((/** @type {any} */ segment) => ({
    uuid: segment.uuid,
    category: segment.category,
    label: segment.translatedCategory,
    description: segment.description ?? '',
    actionType: segment.actionType,
    startTime: segment.startTime,
    endTime: segment.endTime,
    timeLabel: segment.timeLabel,
    color: segment.color,
    locked: Boolean(segment.locked),
    votes: segment.votes ?? 0,
    userVote: segment.userVote ?? null,
    isFullVideo: isSponsorBlockFullVideoSegment(segment),
    canEdit: SPONSORBLOCK_SUBMISSION_CATEGORIES.includes(segment.category),
  })),
  stats: {
    metrics: contributions(vm.sponsorBlockInfo.contributionStats),
    error: Boolean(vm.sponsorBlockInfo.contributionStatsError),
    loaded: vm.sponsorBlockInfo.contributionStatsLoaded === true,
    loading: vm.sponsorBlockInfo.contributionStatsLoading === true,
  },
  automatic: !vm.sponsorBlockAutoSkipTemporarilyDisabled,
  channelWhitelisted: vm.isSponsorBlockChannelWhitelisted,
  canWhitelistChannel: vm.channelId !== '',
})

export const sponsorBlockApi = {
  /** Asks for the segments again. @param {SessionInput} input */
  'sponsorblock.refresh': input => getPlayerPart(input).shared.refreshSponsorBlockInfo(),
  /** Asks for what the user has contributed. @param {SessionInput} input */
  'sponsorblock.loadStats': input => getPlayerPart(input).shared.refreshSponsorBlockContributionStats(),
  /** @param {SessionInput & { uuid: string, vote: 0 | 1 }} input 1 agrees; the same vote again takes it back */
  'sponsorblock.vote': input => getPlayerPart(input).shared.voteOnSponsorBlockInfoSegment(input.uuid, input.vote),
  /** @param {SessionInput & { uuid: string, category: string }} input */
  'sponsorblock.voteCategory': input => getPlayerPart(input).shared.changeSponsorBlockInfoSegmentCategory(input.uuid, input.category),
  /** @param {{ actionType: string }} input @returns {Promise<{ id: string, label: string }[]>} */
  'sponsorblock.categoryOptions': async input => (await useWatch()).categoryVoteOptions(input.actionType),
  /** Votes a segment down and copies it to a draft, to correct it. @param {SessionInput & { uuid: string }} input */
  'sponsorblock.copyAndDownvote': input => getPlayerPart(input).shared.copyAndDownvoteSponsorBlockInfoSegment(input.uuid),
  /** Skips or mutes a segment of the panel now. @param {SessionInput & { uuid: string }} input */
  'sponsorblock.skip': input => getSession(input).vm.value?.skipSponsorBlockInfoSegment(input.uuid),

  /** @param {SessionInput} input */
  'sponsorblock.startDraft': input => getPlayerPart(input).shared.startSponsorBlockDraft(),
  /** @param {SessionInput} input */
  'sponsorblock.endDraft': input => getPlayerPart(input).shared.endSponsorBlockDraft(),
  /** Drops the draft that has no end yet. @param {SessionInput} input */
  'sponsorblock.cancelDraft': input => getPlayerPart(input).shared.cancelCurrentSponsorBlockDraft(),
  /** Drops every draft, once the user confirmed it. @param {SessionInput} input */
  'sponsorblock.clearDrafts': async input => {
    const { shared } = getPlayerPart(input)
    for (const { id } of [...shared.sponsorBlockDraftSegments.value]) await shared.deleteSponsorBlockDraft(id)
  },
  /** @param {SessionInput & { id: string }} input */
  'sponsorblock.deleteDraft': input => getPlayerPart(input).shared.deleteSponsorBlockDraft(input.id),
  /**
   * Changes a draft. Times are numbers of seconds, or typed texts like `1:02.345`, which
   * count once the draft is saved, previewed or submitted.
   * @param {SessionInput & { id: string, startTime?: string | number, endTime?: string | number | null, category?: string, actionType?: string }} input
   */
  'sponsorblock.editDraft': async input => {
    const { shared } = getPlayerPart(input)
    for (const field of /** @type {const} */ (['startTime', 'endTime'])) {
      const value = input[field]
      if (typeof value === 'string') shared.updateSponsorBlockDraftEditField(input.id, field, value)
      else if (value !== undefined) await shared.setSponsorBlockDraftTime(input.id, field, value)
    }
    if (input.category !== undefined) await shared.updateSponsorBlockDraftCategory(input.id, input.category)
    if (input.actionType !== undefined) await shared.updateSponsorBlockDraftActionType(input.id, input.actionType)
  },
  /** @param {SessionInput & { id: string }} input */
  'sponsorblock.saveDraft': async input => { await getPlayerPart(input).shared.saveSponsorBlockDraft(input.id) },
  /** Plays a draft from shortly before it, or shows its start or end. @param {SessionInput & { id: string, mode?: 'preview' | 'inspect' | 'end' }} input */
  'sponsorblock.previewDraft': input => getPlayerPart(input).preview(input.id, input.mode ?? 'preview'),
  /** @param {SessionInput & { open: boolean }} input */
  'sponsorblock.setMenuOpen': input => {
    const { shared } = getPlayerPart(input)
    if (input.open) shared.openSponsorBlockSubmissionMenu()
    else shared.closeSponsorBlockSubmissionMenu()
  },
  /** @param {SessionInput} input */
  'sponsorblock.submit': input => getPlayerPart(input).shared.submitSponsorBlockDrafts(),
}

defineSlices({
  'sponsorblock.info': input => {
    const session = findSession(input)
    const vm = session?.vm.value
    // Only pages of YouTube videos have the panel.
    return vm && !session.views ? infoView(vm) : null
  },
  'sponsorblock.playback': pageSlice((_watch, session) => session.player.value?.sponsorBlock.playback.value ?? null),
  'sponsorblock.submission': pageSlice((_watch, session) => session.player.value?.sponsorBlock.submission.value ?? null),
})
