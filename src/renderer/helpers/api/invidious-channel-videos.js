import { createSlots } from '../concurrent-map.js'

const FALLBACK_PUBLICATION_DATE_MAX_AGE_MS = 5 * 60 * 1000
const publicationDateEnrichmentSlots = createSlots(3)

/**
 * YouTube sometimes omits publication and view metadata from channel cards.
 * Invidious represents those missing values as the current time and zero views.
 * @param {object} video
 * @param {number} fetchedAt
 */
export function usesFallbackInvidiousPublicationDate(video, fetchedAt) {
  return video.liveNow !== true &&
    video.isUpcoming !== true &&
    video.viewCount === 0 &&
    Number.isFinite(video.published) &&
    Math.abs(fetchedAt - video.published) <= FALLBACK_PUBLICATION_DATE_MAX_AGE_MS
}

/**
 * Fetches exact video metadata only for channel entries using Invidious' fallback.
 * @param {object[]} videos
 * @param {(videoId: string) => Promise<object>} fetchVideoDetails
 * @param {number} [fetchedAt]
 */
export async function enrichFallbackInvidiousPublicationDates(
  videos,
  fetchVideoDetails,
  fetchedAt = Date.now()
) {
  return await Promise.all(videos.map(async video => {
    if (!usesFallbackInvidiousPublicationDate(video, fetchedAt)) return video

    const fallbackVideo = {
      ...video,
      isInvidiousPublicationDateFallback: true
    }

    try {
      const details = await publicationDateEnrichmentSlots.run(
        async () => await fetchVideoDetails(video.videoId)
      )

      if (typeof details.published !== 'number') return fallbackVideo

      return {
        ...video,
        published: details.published * 1000,
        publishedText: details.publishedText,
        viewCount: details.viewCount,
        viewCountText: details.viewCountText,
        isInvidiousPublicationDateEnriched: true
      }
    } catch {
      return fallbackVideo
    }
  }))
}
