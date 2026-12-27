import { UNFINISHED_DOWNLOAD_STATUSES } from './downloadStatuses.js'
import { isExternalMediaHistoryId } from './externalMediaHistory.js'

const HOME_SECTION_IDS = Object.freeze([
  'continueWatching',
  'recommendations',
  'youtubeRecommendations',
  'newSinceLastVisit',
  'watchQueue',
  'playlists',
  'recentDownloads',
  'reminders',
  'watchStats',
])

export const DEFAULT_HOME_SECTION_LAYOUT = Object.freeze(
  HOME_SECTION_IDS.map(id => Object.freeze({ id, visible: true }))
)

/** Feeds that have a tab of their own, unless shown in full on the overview. */
export const HOME_FEED_SECTION_IDS = Object.freeze(['recommendations', 'youtubeRecommendations'])

/**
 * Preserves existing Home customization and appends newly available sections.
 * Sections this version doesn't know, which a newer one can sync, and
 * duplicates are left out.
 * `full` marks a feed shown in full on the overview instead of in its own tab.
 *
 * @param {unknown} layout
 * @returns {{ id: string, visible: boolean, full?: true }[]}
 */
export function normalizeHomeSectionLayout(layout) {
  if (!Array.isArray(layout)) {
    return DEFAULT_HOME_SECTION_LAYOUT.map(section => ({ ...section }))
  }

  /** @type {Map<string, { id: string, visible: boolean, full?: true }>} */
  const sections = new Map()
  for (const entry of layout) {
    if (!HOME_SECTION_IDS.includes(entry?.id) || sections.has(entry.id)) continue
    sections.set(entry.id, {
      id: entry.id,
      visible: entry.visible !== false,
      ...(entry.full === true && HOME_FEED_SECTION_IDS.includes(entry.id) ? { full: true } : {}),
    })
  }

  return [
    ...sections.values(),
    ...DEFAULT_HOME_SECTION_LAYOUT.filter(section => !sections.has(section.id))
      .map(section => ({ ...section })),
  ]
}

/**
 * @param {object[] | Record<string, object>} downloads
 * @returns {object[]}
 */
export function getRecentDownloads(downloads) {
  const entries = Array.isArray(downloads) ? downloads : Object.values(downloads)
  return entries
    .filter(download => download.status === 'completed' || UNFINISHED_DOWNLOAD_STATUSES.has(download.status))
    .toSorted((a, b) => b.id - a.id)
}

/**
 * The entries that were started and not finished. The history store keeps the result.
 * @param {object[]} history
 * @returns {object[]}
 */
export function getContinueWatchingCandidates(history) {
  return history.filter(entry => {
    const progress = Number(entry.watchProgress)
    if (!Number.isFinite(progress) || progress <= 0 || entry.isWatched === true) return false
    // Live streams on other sites open at their live edge, so they can't continue
    if (entry.isLive === true && isExternalMediaHistoryId(entry.videoId)) return false
    const duration = Number(entry.lengthSeconds)

    return !Number.isFinite(duration) || duration <= 0 || progress < duration
  })
}
