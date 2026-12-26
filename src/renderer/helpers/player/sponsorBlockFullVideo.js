// The label of a video with several of them names the first
const SPONSORBLOCK_FULL_VIDEO_CATEGORIES = ['sponsor', 'exclusive_access', 'selfpromo']

export function isSponsorBlockFullVideoCategory(category) {
  return SPONSORBLOCK_FULL_VIDEO_CATEGORIES.includes(category)
}

export function isSponsorBlockFullVideoSegment(segment) {
  return isSponsorBlockFullVideoCategory(segment.category) &&
    (segment.actionType == null || segment.actionType === 'full')
}

export function resolveSponsorBlockActionType(category, actionType) {
  if (category === 'poi_highlight') {
    return 'poi'
  }

  if (category === 'exclusive_access' || (actionType === 'full' && isSponsorBlockFullVideoCategory(category))) {
    return 'full'
  }

  if (actionType === 'mute') {
    return 'mute'
  }

  return 'skip'
}

export function getSponsorBlockSubmissionSegmentTimes(segment) {
  if (segment.actionType === 'full') {
    return [0, 0]
  }

  return segment.actionType === 'poi'
    ? [segment.startTime, segment.startTime]
    : [segment.startTime, segment.endTime]
}

export function selectSponsorBlockFullVideoLabel(segments) {
  for (const category of SPONSORBLOCK_FULL_VIDEO_CATEGORIES) {
    const segment = segments.find(candidate => {
      return candidate.category === category &&
        isSponsorBlockFullVideoSegment(candidate)
    })

    if (segment) {
      return segment
    }
  }

  return null
}
