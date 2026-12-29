import { mapConcurrently } from '../concurrent-map.js'
import { getYouTubeTextLanguage, normalizeYouTubeText, parseYouTubeDate, withYouTubeTextLanguage } from '../youtube-text.js'

const CHANNEL_ID_REGEX = /^UC[\w-]{22}$/

/**
 * Lists the metadata a video result lacks. YouTube omits publication dates from some
 * search results, such as auto-generated Topic videos, and yt-dlp's cookie search drops
 * views and channels from result layouts it can't parse.
 * @param {any} entry
 * @returns {('published' | 'viewCount' | 'author')[]}
 */
function getMissingFields(entry) {
  if (entry.type !== 'video' || entry.isStation) return []
  const missing = []
  if (!Number.isFinite(entry.published) && !entry.liveNow && !entry.isUpcoming && !entry.isShort) {
    missing.push('published')
  }
  if (entry.viewCount == null && entry.viewCountText == null && !entry.liveNow && !entry.isUpcoming) {
    missing.push('viewCount')
  }
  // Collaborations have no single author ID; the cards resolve their channels separately.
  if (!entry.authorId && !entry.hasCollaborators && !(entry.collaborators?.length > 0)) {
    missing.push('author')
  }
  return missing
}

/**
 * @param {string | undefined} text e.g. "2,139,102 views", "١٬٢٣٤ مشاهدة", or "No views"
 */
function parseViewCountText(text) {
  if (typeof text !== 'string') return NaN
  if (/^no views?$/i.test(text.trim())) return 0
  // Watch pages in the content language can use native digits, such as Arabic ones.
  const digits = normalizeYouTubeText(text).replaceAll(/\D/g, '')
  return digits === '' ? NaN : Number(digits)
}

function parsePlayerMetadata(player, videoId) {
  const details = player?.videoDetails
  if (details?.videoId !== videoId) return {}
  return {
    published: Date.parse(player.microformat?.playerMicroformatRenderer?.publishDate),
    viewCount: parseViewCountText(details.viewCount),
    author: details.author,
    authorId: details.channelId
  }
}

function parseWatchNextMetadata(next, videoId) {
  if (next?.currentVideoEndpoint?.watchEndpoint?.videoId !== videoId) return {}
  const contents = next.contents?.twoColumnWatchNextResults?.results?.results?.contents
  const primaryInfo = contents?.find(content => content.videoPrimaryInfoRenderer)?.videoPrimaryInfoRenderer
  const owner = contents?.find(content => content.videoSecondaryInfoRenderer)
    ?.videoSecondaryInfoRenderer.owner?.videoOwnerRenderer
  const viewCount = primaryInfo?.viewCount?.videoViewCountRenderer?.viewCount
  // Text date such as "Sep 23, 2019" or "23.09.2019", less accurate than the player's timestamp.
  const dateText = primaryInfo?.dateText?.simpleText
  return {
    published: parseYouTubeDate(dateText) ?? (getYouTubeTextLanguage() === 'en' ? Date.parse(dateText) : NaN),
    viewCount: parseViewCountText(viewCount?.simpleText ?? viewCount?.runs?.map(run => run.text).join('')),
    author: owner?.title?.runs?.[0]?.text,
    authorId: owner?.navigationEndpoint?.browseEndpoint?.browseId
  }
}

/**
 * Keeps the valid values of the missing fields.
 * @param {object} metadata
 * @param {string[]} missing
 */
function pickMissing(metadata, missing) {
  const picked = {}
  if (missing.includes('published') && Number.isFinite(metadata.published)) {
    picked.published = metadata.published
  }
  if (missing.includes('viewCount') && Number.isFinite(metadata.viewCount)) {
    picked.viewCount = metadata.viewCount
  }
  if (missing.includes('author') && typeof metadata.authorId === 'string' && CHANNEL_ID_REGEX.test(metadata.authorId)) {
    picked.authorId = metadata.authorId
    if (typeof metadata.author === 'string' && metadata.author !== '') picked.author = metadata.author
  }
  return picked
}

async function tryParse(videoId, fetchResponse, parse) {
  try {
    return parse(await fetchResponse(videoId), videoId)
  } catch (error) {
    console.warn(`Could not load the metadata for ${videoId}`, error)
    return {}
  }
}

/**
 * @param {any[]} entries
 * @param {(videoId: string) => Promise<any>} fetchPlayer
 * @param {(videoId: string) => Promise<any>} fetchWatchNext
 * @param {string} [language] the `hl` code of the watch-next responses, if the setting can change while they load
 * @returns {Promise<Map<string, object>>} the found values of the missing fields by video ID
 */
export async function fetchMissingVideoMetadata(entries, fetchPlayer, fetchWatchNext, language = getYouTubeTextLanguage()) {
  const metadataByVideo = new Map()
  const incomplete = entries.map(entry => ({ entry, missing: getMissingFields(entry) }))
    .filter(({ missing }) => missing.length > 0)
  await mapConcurrently(incomplete, 3, async ({ entry: { videoId }, missing }) => {
    let metadata = pickMissing(await tryParse(videoId, fetchPlayer, parsePlayerMetadata), missing)
    const stillMissing = missing.filter(field => !((field === 'author' ? 'authorId' : field) in metadata))
    if (stillMissing.length > 0) {
      // Bot checks, e.g. on VPNs, strip the player metadata but still serve the watch page.
      const next = await tryParse(videoId, fetchWatchNext, (response, id) =>
        withYouTubeTextLanguage(language, () => parseWatchNextMetadata(response, id)))
      metadata = { ...pickMissing(next, stillMissing), ...metadata }
    }
    if (Object.keys(metadata).length > 0) {
      metadataByVideo.set(videoId, metadata)
    }
  })
  return metadataByVideo
}

/**
 * @param {any[]} entries
 * @param {Map<string, object>} metadataByVideo
 */
export function applyVideoMetadata(entries, metadataByVideo) {
  return entries.map(entry => {
    const metadata = metadataByVideo.get(entry.videoId)
    if (entry.type !== 'video' || !metadata) return entry
    const missing = getMissingFields(entry)
    const applied = pickMissing(metadata, missing)
    // From the video's own page, unlike the relative texts of the results
    if (applied.published !== undefined) applied.isPublishedExact = true
    // Keep the name the result already shows.
    if (entry.author) delete applied.author
    return Object.keys(applied).length > 0 ? { ...entry, ...applied } : entry
  })
}
