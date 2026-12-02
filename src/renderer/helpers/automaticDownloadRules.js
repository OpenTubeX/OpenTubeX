// A rule with this template downloads no media, for example to only save thumbnails.
export const NO_MEDIA_TEMPLATE = 'none'

export const DEFAULT_AUTOMATIC_DOWNLOAD_RULE = Object.freeze({
  template: 'video:best',
  saveThumbnail: false,
  // When saving thumbnails was turned on, which can be after the rule was enabled
  saveThumbnailEnabledAt: null,
  enabledAt: null,
  includeVideos: true,
  includeShorts: false,
  includeLivestreams: false,
  minDurationSeconds: null,
  maxDurationSeconds: null,
  minFileSizeMb: null,
  maxFileSizeMb: null,
  maxAgeDays: null,
  titleIncludes: '',
  titleExcludes: ''
})

/**
 * @param {string} value
 * @returns {Record<string, object>}
 */
export function parseAutomaticDownloadRules(value) {
  try {
    const parsed = JSON.parse(value || '{}')
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch (error) {
    console.error('Failed to parse automatic download rules:', error)
    return {}
  }
}

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function optionalPositiveNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

/**
 * @param {object} rule
 */
export function normalizeAutomaticDownloadRule(rule = {}) {
  return {
    ...DEFAULT_AUTOMATIC_DOWNLOAD_RULE,
    ...rule,
    template: typeof rule.template === 'string' && rule.template !== ''
      ? rule.template
      : DEFAULT_AUTOMATIC_DOWNLOAD_RULE.template,
    saveThumbnail: rule.saveThumbnail === true,
    saveThumbnailEnabledAt: optionalPositiveNumber(rule.saveThumbnailEnabledAt),
    enabledAt: optionalPositiveNumber(rule.enabledAt),
    includeVideos: rule.includeVideos !== false,
    includeShorts: rule.includeShorts === true,
    includeLivestreams: rule.includeLivestreams === true,
    minDurationSeconds: optionalPositiveNumber(rule.minDurationSeconds),
    maxDurationSeconds: optionalPositiveNumber(rule.maxDurationSeconds),
    minFileSizeMb: optionalPositiveNumber(rule.minFileSizeMb),
    maxFileSizeMb: optionalPositiveNumber(rule.maxFileSizeMb),
    maxAgeDays: optionalPositiveNumber(rule.maxAgeDays),
    titleIncludes: typeof rule.titleIncludes === 'string' ? rule.titleIncludes : '',
    titleExcludes: typeof rule.titleExcludes === 'string' ? rule.titleExcludes : ''
  }
}

function getDurationSeconds(video) {
  if (Number.isFinite(Number(video.lengthSeconds)) && Number(video.lengthSeconds) > 0) {
    return Number(video.lengthSeconds)
  }

  if (typeof video.lengthSeconds === 'string' && /^\d+(?::[0-5]?\d){1,2}$/.test(video.lengthSeconds)) {
    const seconds = video.lengthSeconds.split(':').reduce((total, part) => total * 60 + Number(part), 0)
    return seconds > 0 ? seconds : null
  }

  return null
}

function getTerms(value) {
  return value.split(',').map(term => term.trim().toLocaleLowerCase()).filter(Boolean)
}

/**
 * @param {object} video
 * @param {'videos' | 'shorts' | 'live'} source
 * @param {object} rawRule
 * @param {number} [now]
 * @param {{ includeUpcoming?: boolean, requireKnownDuration?: boolean }} [options] Thumbnails match upcoming
 *   streams, which have one but no media yet. They need a known duration for duration filters, which only
 *   yt-dlp checks again for media.
 */
export function matchesAutomaticDownloadRule(video, source, rawRule, now = Date.now(), { includeUpcoming = false, requireKnownDuration = false } = {}) {
  if (video?.isNewInSubscriptionFeed !== true || typeof video.videoId !== 'string') {
    return false
  }

  const rule = normalizeAutomaticDownloadRule(rawRule)
  const isLivestream = source === 'live' || video.liveNow === true || video.isUpcoming === true || video.premiere === true

  // An upcoming stream has no complete file yet. It can be picked up by a
  // later live-feed refresh after it starts.
  if (!includeUpcoming && (video.isUpcoming === true || video.premiere === true)) {
    return false
  }
  if (source === 'shorts' ? !rule.includeShorts : isLivestream ? !rule.includeLivestreams : !rule.includeVideos) {
    return false
  }

  const duration = getDurationSeconds(video)
  if (duration === null && requireKnownDuration &&
    (rule.minDurationSeconds !== null || rule.maxDurationSeconds !== null)) {
    return false
  }
  // RSS feeds do not provide a usable duration. Keep the candidate so yt-dlp
  // can apply the same min/max constraints after it extracts real metadata.
  if (duration !== null && (
    (rule.minDurationSeconds !== null && duration < rule.minDurationSeconds) ||
    (rule.maxDurationSeconds !== null && duration > rule.maxDurationSeconds)
  )) {
    return false
  }

  const published = Number(video.subscriptionFeedPublished ?? video.published)
  if (rule.enabledAt !== null && (!Number.isFinite(published) ||
    Math.floor(published / 1000) < Math.floor(rule.enabledAt / 1000))) {
    return false
  }
  if (rule.maxAgeDays !== null && Number.isFinite(published) &&
    published < now - rule.maxAgeDays * 24 * 60 * 60 * 1000) {
    return false
  }

  const title = String(video.title ?? '').toLocaleLowerCase()
  const includedTerms = getTerms(rule.titleIncludes)
  const excludedTerms = getTerms(rule.titleExcludes)

  return (includedTerms.length === 0 || includedTerms.some(term => title.includes(term))) &&
    !excludedTerms.some(term => title.includes(term))
}

/**
 * The rule for a channel's thumbnails, which only match uploads published
 * since saving them was turned on.
 * @param {object} rawRule
 */
export function getAutomaticThumbnailRule(rawRule) {
  const rule = normalizeAutomaticDownloadRule(rawRule)
  return {
    ...rule,
    enabledAt: rule.saveThumbnailEnabledAt !== null && rule.saveThumbnailEnabledAt > (rule.enabledAt ?? 0)
      ? rule.saveThumbnailEnabledAt
      : rule.enabledAt
  }
}

/**
 * Whether an upload matches a channel's thumbnail rule, with the options the
 * thumbnails need: upcoming streams have one, and only known durations can pass
 * duration filters.
 * @param {object} video
 * @param {'videos' | 'shorts' | 'live'} source
 * @param {object} thumbnailRule from `getAutomaticThumbnailRule`
 * @param {number} [now]
 */
export function matchesAutomaticThumbnailRule(video, source, thumbnailRule, now = Date.now()) {
  return matchesAutomaticDownloadRule(video, source, thumbnailRule, now, { includeUpcoming: true, requireKnownDuration: true })
}

/**
 * Whether a refresh that runs while the app is closed saves an upload's
 * thumbnail. It cannot tell which uploads are new in the feed, so it takes
 * those published since thumbnail saving was turned on; the saved record skips
 * the ones saved before. The Android worker mirrors this in
 * AutomaticThumbnails.java.
 * @param {object} video
 * @param {'videos' | 'shorts' | 'live'} source
 * @param {object} thumbnailRule from `getAutomaticThumbnailRule`
 * @param {number} [now]
 */
export function matchesClosedAppThumbnailRule(video, source, thumbnailRule, now = Date.now()) {
  // An upcoming stream without a parsed date is newer than any rule, even after the clock moved back.
  const enabledAt = Number(thumbnailRule?.enabledAt)
  const published = Number(video.subscriptionFeedPublished ?? video.published)
  const undated = (video.isUpcoming === true || video.premiere === true) && !(published > 0)
  return enabledAt > 0 &&
    matchesAutomaticThumbnailRule({
      ...video,
      isNewInSubscriptionFeed: true,
      ...(undated && { subscriptionFeedPublished: Math.max(now, enabledAt) })
    }, source, thumbnailRule, now)
}
