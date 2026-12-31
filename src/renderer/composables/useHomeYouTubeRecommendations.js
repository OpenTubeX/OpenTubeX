import { computed, ref, shallowRef, watch } from 'vue'

import store from '../store/index'
import { getYouTubeAccountRecommendations } from '../helpers/api/youtube-account'
import { getLocalVideoCategory } from '../helpers/api/local'
import { isVideoHiddenByPreferences, getSubscribedChannelMatcher, isFromSubscribedChannel } from '../helpers/subscriptionFilters'
import { hasTooFewViews } from '../helpers/minimum-views'
import { isBlurredByBlockLists } from '../helpers/blockedItems'
import { withoutWatchedDiscoveryVideos } from '../helpers/history'
import { getYouTubeChannelKey } from '../helpers/youtube-account-state'
import { findLiveMusic } from '../helpers/liveMusic'

// Pages that only add hidden videos load the next one, up to this many.
const MAX_HIDDEN_PAGES = 3

/**
 * The YouTube account's recommendations on Home. Its overview row and its tab
 * show the same pages, so switching between them loads nothing again.
 * @param {import('vue').ComputedRef<boolean>} active whether Home shows the feed
 */
export function useHomeYouTubeRecommendations(active) {
  /** @type {import('vue').ShallowRef<object[]>} */
  const allVideos = shallowRef([])
  /** @type {import('vue').Ref<string | null>} */
  const continuation = ref(null)
  const loading = ref(false)
  const failed = ref(false)
  let loaded = false

  // TV tiles name the channel but carry no channel ID, so blocked channels
  // also match by the name saved with them.
  const blockedChannelNames = computed(() => new Set(store.getters.getActiveChannelsHidden
    .map(channel => channel.preferredName)
    .filter(Boolean)))

  /** Live streams that are music, which their tiles do not mark. */
  const liveMusicIds = shallowRef(new Set())
  const hideMusic = computed(() => store.getters.getHideMusicInYouTubeRecommendations)

  /** @param {object[]} list */
  async function findHiddenLiveMusic(list) {
    // Asks YouTube, which recommended them, instead of sharing the account's recommendations with an Invidious instance.
    const found = await findLiveMusic(list.filter(video => !liveMusicIds.value.has(video.videoId)), getLocalVideoCategory)
    if (found.size > 0) liveMusicIds.value = new Set([...liveMusicIds.value, ...found])
  }

  const blurBlockedItems = computed(() => store.getters.getBlurBlockedItemsActive)

  /** Blocked items stay in the list, blurred, when that is turned on. */
  function isBlurred(video) {
    return blurBlockedItems.value && (blockedChannelNames.value.has(video.author) || isBlurredByBlockLists(video))
  }

  const subscribedChannels = computed(() => getSubscribedChannelMatcher(store.getters))

  /** @param {object} video */
  function isHiddenBySubscriptionOrViews(video) {
    return isFromSubscribedChannel(video, subscribedChannels.value)
      ? store.getters.getHideSubscribedInYouTubeRecommendations
      : hasTooFewViews(video, store.getters.getRecommendationMinimumViews)
  }

  /** The channels whose members-only videos are shown, matched by name too for the tiles without a channel ID. */
  const membersOnlyChannels = computed(() => {
    const ids = store.getters.getMembersOnlyChannelIdSet
    const channels = store.getters.getSubscribedChannelsById
    return { ids, names: new Set([...ids].map(id => channels.get(id)?.name).filter(Boolean)) }
  })

  // Shorts have their own feeds; this grid keeps to regular videos.
  const videos = computed(() => withoutWatchedDiscoveryVideos(allVideos.value, store.getters).filter(video => !video.isShort &&
    !(hideMusic.value && (video.isMusic || liveMusicIds.value.has(video.videoId))) &&
    !isHiddenBySubscriptionOrViews(video) &&
    !(video.isMembersOnly && !isFromSubscribedChannel(video, membersOnlyChannels.value)) &&
    (blurBlockedItems.value || !blockedChannelNames.value.has(video.author)) &&
    !isVideoHiddenByPreferences(video, {
      hideLiveStreams: store.getters.getHideLiveStreams,
      hideUpcomingPremieres: store.getters.getHideUpcomingPremieres,
      // Lists keep blocked items and blur them when that is turned on.
      hiddenChannelNames: store.getters.getChannelsHiddenNamesToRemove,
      hiddenVideoIds: store.getters.getVideosHiddenIdsToRemove,
      aiSlopChannels: store.getters.getAiSlopBlockedChannels,
      forbiddenTitles: store.getters.getForbiddenTitlesToRemove,
    })))

  let generation = 0

  /** @param {string | null} [token] the next page */
  async function load(token = null) {
    const current = ++generation
    loaded = true
    loading.value = true
    failed.value = false
    try {
      let nextToken = token
      for (let page = 0; page < MAX_HIDDEN_PAGES; page++) {
        const visibleBefore = nextToken ? videos.value.length : 0
        const result = await getYouTubeAccountRecommendations(nextToken)
        // A channel switch started a newer load.
        if (current !== generation) return
        // Found before the page is shown, so live music does not appear and then vanish.
        if (hideMusic.value) await findHiddenLiveMusic(result.videos)
        if (current !== generation) return
        const seen = new Set(nextToken ? allVideos.value.map(video => video.videoId) : [])
        const added = result.videos.filter(video => !seen.has(video.videoId) && seen.add(video.videoId))
        allVideos.value = nextToken ? [...allVideos.value, ...added] : added
        continuation.value = result.continuation
        if (videos.value.length > visibleBefore || !result.continuation) break
        nextToken = result.continuation
      }
    } catch (error) {
      if (current !== generation) return
      console.error(error)
      failed.value = true
    } finally {
      if (current === generation) loading.value = false
    }
  }

  // Load when Home first shows the feed, as the section did when it mounted.
  watch(active, value => {
    if (value && !loaded) load()
  }, { immediate: true })

  // Turning on Hide music also hides the live music already shown.
  watch(hideMusic, (hide) => {
    if (hide) findHiddenLiveMusic(allVideos.value)
  })

  // Another channel has its own recommendations.
  watch(() => getYouTubeChannelKey(store.getters.getYouTubeAccount), () => {
    generation++
    loading.value = false
    allVideos.value = []
    continuation.value = null
    loaded = false
    if (active.value) load()
  })

  return {
    videos,
    continuation,
    loading,
    failed,
    isBlurred,
    load: () => load(),
    loadMore: () => {
      if (continuation.value && !loading.value) load(continuation.value)
    },
  }
}
