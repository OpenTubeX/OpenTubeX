import { toRaw } from 'vue'

/**
 * The videos of the cached subscription feed whose history the first frame of
 * the Subscriptions page needs: candidate new videos and the newest cached
 * feed videos. Startup reads their history through the videoId index (<2ms),
 * so watched indicators and New-feed filtering are accurate before the full
 * history loads.
 * @param {import('vuex').Store} store
 * @returns {string[]}
 */
export function getStartupFeedHistoryVideoIds(store) {
  const seenVideos = store.getters.getSubscriptionSeenVideos?.byId
  const cache = toRaw(store.state.subscriptionCache.videoCache)
  const candidateIds = new Set()
  const recent = []
  for (const channel of Object.values(cache)) {
    const list = toRaw(channel?.videos)
    if (!Array.isArray(list)) continue
    for (let i = 0; i < list.length; i++) {
      const video = list[i]
      const id = video?.videoId
      if (!id) continue
      if (video.isNewInSubscriptionFeed === true && !seenVideos?.has(id)) {
        candidateIds.add(id)
      }
      if (i < 3 && typeof video.published === 'number') {
        recent.push([video.published, id])
      }
    }
  }
  if (recent.length > 0) {
    recent.sort((a, b) => b[0] - a[0])
    for (let i = 0; i < Math.min(40, recent.length); i++) candidateIds.add(recent[i][1])
  }
  return [...candidateIds]
}
