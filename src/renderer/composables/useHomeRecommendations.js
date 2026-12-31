import { computed, onScopeDispose, ref, shallowRef, toRaw, watch } from 'vue'
import store from '../store/index'
import { buildRecommendationProfileAsync, rankRecommendationCandidatesAsync, recommendationSubscriptionIds, getRecommendationLearningEntries } from '../helpers/recommendations'
import { runCooperatively } from '../helpers/cooperativeTask'
import { collectRecommendationCandidates, mergeRecommendationCandidates, requireRecommendationResponse } from '../helpers/recommendationCandidates'
import { requestWithFallback } from '../helpers/api/fallback'
import { getLocalChannelVideos, getLocalSearchResults, getLocalRelatedVideos } from '../helpers/api/local'
import { getInvidiousChannelVideos, getInvidiousSearchResults, getInvidiousRelatedVideos } from '../helpers/api/invidious'
import { isVideoHiddenByPreferences, getSubscribedChannelMatcher, isFromSubscribedChannel } from '../helpers/subscriptionFilters'
import { hasTooFewViews } from '../helpers/minimum-views'
import { getUpcomingPremiereTimestamp } from '../helpers/subscription-entries'
import { isMusicVideo } from '../helpers/player/musicMediaType'
import { findLiveMusic } from '../helpers/liveMusic'
import { loadVideoCategory } from '../helpers/videoCategory'
import { keepComputedLinked } from '../helpers/keepComputedLinked'
import { getSavedVideoIds } from '../helpers/playlist-video-counts'
import { useIncognitoTab, useTabContext } from '../tabs/TabContext'

let cachedCandidates = null
const CACHE_LIFETIME = 15 * 60 * 1000

function recommendationExploration() {
  return Math.max(0, Math.min(0.5, Number(store.getters.getRecommendationExploration) || 0))
}

// Saved copies and cards can lack the music mark that the history entry,
// learning record, or another saved copy of the same video keeps.
const savedMusicIds = computed(() => {
  // Metadata repairs edit the saved videos in place
  store.getters.getPlaylistMetadataVersion // eslint-disable-line no-unused-expressions
  return new Set(store.getters.getAllPlaylists
    .flatMap(playlist => toRaw(playlist.videos).filter(isMusicVideo).map(video => video.videoId)))
})
// Live streams that are music, which lists do not mark.
const liveMusicIds = shallowRef(new Set())
function isHiddenMusic(video) {
  return store.getters.getHideMusicInRecommendations && (isMusicVideo(video) || liveMusicIds.value.has(video.videoId) ||
    isMusicVideo(store.getters.getHistoryCacheById[video.videoId]) ||
    isMusicVideo(store.state.recommendations.recommendationRecords[video.videoId]) ||
    savedMusicIds.value.has(video.videoId))
}

// Hidden videos neither appear nor teach the profile, so hiding music also
// keeps the songs in the history from seeding more music.
function isVisible(video) {
  return isVisibleUnlessHidden(video) && !isHiddenVideo(video)
}
function isVisibleUnlessHidden(video) {
  return video != null && typeof video === 'object' && !isHiddenMusic(video) &&
    !isVideoHiddenByPreferences(video, {
      hideLiveStreams: store.getters.getHideLiveStreams,
      hideUpcomingPremieres: store.getters.getHideUpcomingPremieres,
      hiddenChannelNames: store.getters.getActiveChannelsHiddenNames,
      aiSlopChannels: store.getters.getAiSlopBlockedChannels,
      forbiddenTitles: store.getters.getActiveForbiddenTitles,
      membersOnlyChannelIds: store.getters.getMembersOnlyChannelIdSet,
    })
}
// Videos hidden from their menu, which a shown card keeps its place for, so showing it again restores it.
function isHiddenVideo(video) {
  return store.getters.getActiveVideosHiddenIds?.has(video.videoId) === true
}

// The learning inputs and the contexts that identify a cached feed depend only
// on the store. They outlive Home, so returning to it reuses them instead of
// scanning and serializing the library again on every visit.
const history = computed(() => store.getters.getHistoryCacheSorted)
const eligibleHistory = computed(() => getRecommendationLearningEntries(history.value, isVisible))
const favorites = computed(() => getRecommendationLearningEntries(store.getters.getPlaylist('favorites')?.videos ?? [], isVisible, 500))
const saved = computed(() => getRecommendationLearningEntries(savedPlaylistVideos(), isVisible, 500))
function * savedPlaylistVideos() {
  for (const playlist of store.getters.getAllPlaylists) {
    if (playlist._id !== 'favorites') yield * playlist.videos
  }
}
// Saved videos stay learning inputs; this only keeps their cards off Home.
const quickSavedIds = computed(() => getSavedVideoIds(store.getters, 'favoritesAndWatchLater'))
function isSavedHidden(videoId) {
  switch (store.getters.getHideSavedRecommendations) {
    case 'favoritesAndWatchLater': return quickSavedIds.value.has(videoId)
    case 'allPlaylists': return store.getters.getPlaylistVideoCounts.has(videoId)
    default: return false
  }
}
const subscriptions = computed(() => recommendationSubscriptionIds(store.getters.getActiveProfile?.subscriptions))
// Keeps its identity while the IDs are unchanged, so profile edits don't refill the feed.
const subscriptionIdSet = computed(previous => {
  const ids = new Set(subscriptions.value)
  return previous?.size === ids.size && [...ids].every(id => previous.has(id)) ? previous : ids
})
const subscribedChannels = computed(() => getSubscribedChannelMatcher(store.getters))
// Subscribed channels stay learning inputs; this only keeps cards off Home. The
// minimum views spare them, since their new uploads have few views at first.
function isHiddenBySubscriptionOrViews(video) {
  return isFromSubscribedChannel(video, subscribedChannels.value)
    ? store.getters.getHideSubscribedInRecommendations
    : hasTooFewViews(video, store.getters.getRecommendationMinimumViews)
}
// Dismissals and channel blocks keep applying while their video is hidden.
// Hidden music keeps only what suppression needs, so its text teaches nothing.
const records = computed(() => store.getters.getRecommendationRecords.flatMap(record => {
  if (isVisible(record)) return [record]
  if (!['dismiss', 'blockChannel'].includes(record?.feedback)) return []
  if (!isHiddenMusic(record)) return [record]
  const { videoId, authorId, feedback, feedbackAt } = record
  return [{ videoId, authorId, feedback, feedbackAt }]
}))
const sourceIdentity = videos => videos.map(video => [video.videoId, video.timeWatched, video.title])
// This identifies reusable candidates when opening Home, not a reason to
// replace a feed that is already on screen. Home only reads it while the
// section is visible and enabled.
const context = computed(() => JSON.stringify({
  rememberHistory: store.getters.getRememberHistory,
  history: sourceIdentity(eligibleHistory.value),
  favorites: sourceIdentity(favorites.value),
  saved: sourceIdentity(saved.value),
  subscriptions: subscriptions.value,
  feedback: records.value.filter(record => record.feedback).map(record => [record.videoId, record.feedback, record.feedbackAt]),
  epoch: store.getters.getRecommendationEpoch,
  backend: store.getters.getBackendPreference,
  fallback: store.getters.getBackendFallback,
  instance: store.getters.getApiServerUrl,
  authorization: store.getters.getApiServerAuthorization,
  familyFriendly: store.getters.getShowFamilyFriendlyOnly,
  hideMusic: store.getters.getHideMusicInRecommendations,
  hideSubscribed: store.getters.getHideSubscribedInRecommendations,
}))
const rankingContext = computed(() => JSON.stringify({
  exploration: recommendationExploration(),
  hideSaved: store.getters.getHideSavedRecommendations,
  minimumViews: store.getters.getRecommendationMinimumViews,
  blockLists: store.getters.getBlockListsActive,
  hideLiveStreams: store.getters.getHideLiveStreams,
  hideUpcomingPremieres: store.getters.getHideUpcomingPremieres,
  hiddenChannels: [...(store.getters.getActiveChannelsHiddenNames ?? [])],
  hiddenVideos: [...(store.getters.getActiveVideosHiddenIds ?? [])],
  // The update time stands in for the list contents, which are too large to serialize
  aiSlopList: [store.getters.getUseAiSlopList, store.getters.getLabelAiSlopInsteadOfHiding, store.getters.getAiSlopListFetchedAt],
  forbiddenTitles: store.getters.getActiveForbiddenTitles,
  membersOnlyChannels: [...store.getters.getMembersOnlyChannelIdSet],
}))

/** @param {import('vue').ComputedRef<string>} source */
function readLinked(source) {
  keepComputedLinked(source)
  return source.value
}

/** @param {import('vue').ComputedRef<boolean>} visible */
export function useHomeRecommendations(visible) {
  let candidates = []
  let generation = 0
  let rankingGeneration = 0
  let requestController = null
  let initialized = false
  let restoringCachedFeed = false
  // The update a change asked for, as `{ run }`, due until a ranking that includes
  // it is published. Tabs in the background put it off, and hiding a tab cancels a
  // running one. Each request is a new object, so a ranking knows which it includes.
  let pendingRanking = null
  // Seeds each feed's sample; a random start keeps app launches from repeating one feed.
  let round = Math.floor(Math.random() * 2 ** 32)
  let limit = 24
  let feedId = crypto.randomUUID()
  const ranked = shallowRef([])
  const isLoading = ref(false)
  const feedVersion = ref(0)
  const hasError = ref(false)
  const { isTabPresented } = useTabContext()
  const isIncognitoTab = useIncognitoTab()
  const presented = computed(() => isTabPresented?.value ?? true)
  const enabled = computed(() => store.getters.getEnableHomeRecommendations)
  const exploration = computed(recommendationExploration)
  const hasSeeds = computed(() => store.getters.getRememberHistory && (
    history.value.some(isVisible) || favorites.value.length > 0 || saved.value.length > 0 ||
    records.value.some(record => record.feedback === 'positive') || subscriptions.value.length > 0
  ))
  // Dismissals affect the next ranking; channel blocks still hide cards immediately.
  const blockedChannelIds = computed(() => new Set(records.value
    .filter(record => record.feedback === 'blockChannel').map(record => record.authorId)))
  const visibleRanked = computed(previous => {
    const videos = ranked.value.filter(isShown)
    // Impression updates replace feedback records without changing the feed.
    // Retain its identity so they cannot rerender every card and shelf.
    return previous && videos.length === previous.length && videos.every((video, index) => video === previous[index])
      ? previous
      : videos
  })
  // Keep an existing feed usable when feedback removes its last positive seed.
  const hasHistory = computed(() => store.getters.getRememberHistory &&
    (hasSeeds.value || visibleRanked.value.length > 0))
  const recommendations = computed(() => enabled.value && hasHistory.value ? visibleRanked.value : [])

  function isShown(video) {
    return isShownUnlessSaved(video) && !isSavedHidden(video.videoId) && !isHiddenVideo(video)
  }
  function isShownUnlessSaved(video) {
    const record = store.state.recommendations.recommendationRecords[video.videoId]
    return isVisibleUnlessHidden(video) && record?.feedback !== 'blockChannel' && !blockedChannelIds.value.has(video.authorId) &&
      !isHiddenBySubscriptionOrViews(video)
  }
  async function makeProfile(isCancelled) {
    // Snapshot only the bounded learning inputs. Do not track every field of
    // every history record while Home mounts or serialize the entire library.
    const inputGroups = { history: eligibleHistory.value, records: records.value, favorites: favorites.value, saved: saved.value }
    function * snapshotInputs() {
      const inputs = {}
      for (const [name, videos] of Object.entries(inputGroups)) {
        inputs[name] = []
        for (const video of videos) {
          inputs[name].push({ ...toRaw(video) })
          yield
        }
      }
      return inputs
    }
    const snapshots = await runCooperatively(snapshotInputs(), isCancelled)
    if (!snapshots) return null
    return buildRecommendationProfileAsync(snapshots.history, {
      records: snapshots.records, favorites: snapshots.favorites, saved: snapshots.saved, subscriptions: subscriptions.value, round,
    }, isCancelled)
  }
  async function rerank(profile = null, kept = []) {
    if (!visible.value || !enabled.value) return
    const currentRanking = ++rankingGeneration
    const isCancelled = () => currentRanking !== rankingGeneration
    profile ??= await makeProfile(isCancelled)
    if (!profile || isCancelled()) return
    // An impression must affect the next feed, not remove a card under the pointer.
    const learned = {
      ...profile,
      evidence: new Map([...profile.evidence].map(([id, record]) => [id, record.lastFeedId === feedId
        ? { ...record, impressions: record.impressions?.slice(0, -1) }
        : record]))
    }
    // Hidden or watched cards would otherwise take slots and diversity from the new ones.
    // Saved cards and videos hidden from their menu stay in place without a
    // slot or diversity share, so unsaving or showing them again restores them.
    kept = kept.filter(video => isShownUnlessSaved(video) && !store.getters.getHistoryCacheById[video.videoId])
    let result
    let includedRanking
    // Only the cards a ranking would show have their live streams looked up,
    // instead of every candidate. Ranking again fills the slots of live music.
    for (let pass = 0; ; pass++) {
      includedRanking = pendingRanking
      result = await rankRecommendationCandidatesAsync(candidates.filter(video => isShown(video) &&
        !store.getters.getHistoryCacheById[video.videoId]), learned, { limit, exploration: exploration.value, kept: kept.filter(isShown) }, isCancelled)
      if (!result || isCancelled()) return
      if (!store.getters.getHideMusicInRecommendations) break
      const found = await findLiveMusic(result.map(item => item.video), loadVideoCategory)
      if (isCancelled()) return
      if (found.size === 0) break
      liveMusicIds.value = new Set([...liveMusicIds.value, ...found])
      // The last pass leaves the slots of its live music empty instead of ranking unchecked cards.
      if (pass === 2) {
        result = result.filter(item => !found.has(item.video.videoId))
        break
      }
    }
    // History can change while ranking yields to the event loop.
    ranked.value = [...kept, ...result.map(item => ({ ...item.video, recommendationReason: item.reason }))]
      .filter(video => !store.getters.getHistoryCacheById[video.videoId])
    if (pendingRanking === includedRanking) pendingRanking = null
    return true
  }
  function nextVisibilityChange() {
    if (!store.getters.getHideUpcomingPremieres) return Infinity
    const now = Date.now()
    let next = Infinity
    for (const video of candidates) {
      const timestamp = getUpcomingPremiereTimestamp(video)
      if (timestamp != null && timestamp > now) next = Math.min(next, timestamp)
    }
    return next
  }

  /** @returns {Promise<true | undefined>} true once new candidates were requested and their ranking published, not after a cancellation */
  async function refresh(useCache = false, append = false) {
    cancelRequest()
    const requestGeneration = generation
    hasError.value = false
    if (!visible.value || !enabled.value || !store.getters.getRememberHistory) {
      clearFeed()
      return
    }
    if (!presented.value) return
    if (!append) initialized = false
    if (!store.getters.getRecommendationEpoch) {
      try { await store.dispatch('loadRecommendations') } catch (error) { handleStoreError(error) }
      if (requestGeneration !== generation || !store.getters.getRecommendationEpoch) return
    }
    if (!hasSeeds.value) {
      if (!append) clearFeed()
      return
    }
    // Restore the completed feed before showing a loader. Reopening Home must
    // not rebuild the learning profile or rank the same candidates again.
    const cache = useCache && !append && cachedCandidates && Date.now() - cachedCandidates.at < CACHE_LIFETIME &&
      cachedCandidates.context === readLinked(context)
      ? cachedCandidates
      : null
    if (cache) {
      candidates = cache.videos; feedId = cache.feedId; round = cache.round; limit = cache.limit
      if (cache.rankingContext === readLinked(rankingContext) && Date.now() < cache.nextVisibilityChange) {
        ranked.value = cache.ranked
        initialized = true
        return
      }
    }
    restoringCachedFeed = Boolean(cache)
    isLoading.value = true
    // Vue's nextTick alone only flushes the DOM; let Chromium paint it before
    // preparing the learning inputs and starting the cooperative batches.
    await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)))
    if (requestGeneration !== generation) return
    const requestContext = readLinked(context)
    const requestRankingContext = readLinked(rankingContext)
    if (cache) {
      // Candidate-only preference changes need a new ranking, not new requests.
      const visibilityChange = nextVisibilityChange()
      await rerank()
      if (requestGeneration !== generation) return
      cachedCandidates = { ...cache, ranked: ranked.value, rankingContext: requestRankingContext, nextVisibilityChange: visibilityChange }
      restoringCachedFeed = false
      isLoading.value = false
      initialized = true
      pendingRanking?.run()
      return
    }
    if (!append) {
      limit = 24
      candidates = []; ranked.value = []; feedId = crypto.randomUUID(); feedVersion.value++
    } else limit += 24
    if (!useCache) round++
    cachedCandidates = null
    const learned = await makeProfile(() => generation !== requestGeneration)
    if (!learned || generation !== requestGeneration) return
    // Without subscribed channels, their uploads would only take requests and slots.
    const hideSubscribed = store.getters.getHideSubscribedInRecommendations
    const subscriptionIds = subscriptionIdSet.value
    if (hideSubscribed) learned.channels = learned.channels.filter(id => !subscriptionIds.has(id))
    else if (!learned.channels.length) learned.channels = subscriptions.value.slice(0, 3)
    candidates = mergeRecommendationCandidates([...candidates, ...Object.entries(hideSubscribed ? {} : store.getters.getVideoCache)
      .filter(([id]) => subscriptionIds.has(id))
      .toSorted(([a], [b]) => (learned.channelWeights.get(b) ?? 0) - (learned.channelWeights.get(a) ?? 0))
      .slice(0, 12)
      .flatMap(([id, entry]) => (entry?.videos ?? []).slice(0, 30).map(video => ({
        ...video,
        recommendationSources: [{ type: 'subscription', id }],
      })))])
    requestController = new AbortController()
    const signal = requestController.signal
    const backend = store.getters.getBackendPreference
    const fallback = store.getters.getBackendFallback
    const familyFriendly = store.getters.getShowFamilyFriendlyOnly
    const searchSettings = { type: 'video', time: '', duration: '', features: [], prioritize: 'relevance' }
    const result = await collectRecommendationCandidates(learned, {
      // Each request uses the signal of the API's attempt, see requestWithFallback
      fetchRelated: (id, signal) => withFallback(
        attempt => getLocalRelatedVideos(id, familyFriendly, attempt),
        attempt => getInvidiousRelatedVideos(id, attempt), signal
      ),
      fetchChannel: async (id, signal) => (await withFallback(
        attempt => getLocalChannelVideos(id, familyFriendly, attempt),
        attempt => getInvidiousChannelVideos(id, 'newest', undefined, { signal: attempt, enrichPublicationDates: false }), signal
      ))?.videos ?? [],
      search: (query, signal) => withFallback(
        async attempt => (await getLocalSearchResults(query, searchSettings, familyFriendly, attempt)).results,
        async attempt => (await getInvidiousSearchResults(query, 1, searchSettings, attempt)).results, signal
      ),
      isCancelled: () => generation !== requestGeneration,
      signal,
    })
    if (generation !== requestGeneration) return
    // Publish one completed ranking so each source response cannot reshuffle
    // cards while the user is choosing a video.
    candidates = mergeRecommendationCandidates([...candidates, ...result.videos]).slice(0, 1600)
    const visibilityChange = nextVisibilityChange()
    // Loading more appends below the shown cards instead of reshuffling them.
    // A newer ranking, such as after changing Discovery, replaces this one.
    const published = await rerank(learned, append ? ranked.value : [])
    if (generation !== requestGeneration) return
    initialized = true
    hasError.value = result.failedSources > 0
    isLoading.value = false
    // Keep a feed that some sources failed to add to. Otherwise each return to
    // Home requests and ranks every source again and replaces the cards; Refresh
    // retries the failed sources. Without results, the next visit retries.
    if (!hasError.value || ranked.value.length > 0) {
      cachedCandidates = {
        context: requestContext,
        rankingContext: requestRankingContext,
        videos: candidates,
        ranked: ranked.value,
        feedId,
        round,
        limit,
        at: Date.now(),
        nextVisibilityChange: visibilityChange,
      }
    }
    pendingRanking?.run()
    return published
    async function withFallback(local, invidious, signal) {
      signal.throwIfAborted()
      const { result } = await requestWithFallback({
        local: requireRecommendationResponse(local),
        invidious: requireRecommendationResponse(invidious),
      }, { backend, fallback, signal })
      return result
    }
  }
  function handleStoreError(error) {
    console.error('Failed to load or save the recommendation data', error)
    hasError.value = true
  }
  async function feedback(video, type) {
    // Clicks are recorded automatically, unlike the feedback a viewer chooses
    if (type === 'click' && isIncognitoTab.value) return true
    try {
      await store.dispatch('recordRecommendationEvent', { video, type })
      return true
    } catch (error) {
      handleStoreError(error)
      return false
    }
  }
  function recordImpression(video, visible, entry) {
    if (!visible || !presented.value || !enabled.value || isIncognitoTab.value || entry?.target.closest('[aria-hidden="true"]')) return
    store.dispatch('recordRecommendationEvent', { type: 'impression', video, feedId }).catch(handleStoreError)
  }
  function cancelRequest() {
    generation++
    rankingGeneration++
    requestController?.abort()
    requestController = null
    restoringCachedFeed = false
    isLoading.value = false
  }
  function clearFeed() {
    initialized = false
    candidates = []; ranked.value = []; cachedCandidates = null; pendingRanking = null
  }
  // Load persisted feedback before deciding whether there are any seeds.
  const available = computed(() => visible.value && enabled.value && store.getters.getRememberHistory &&
    (hasHistory.value || !store.getters.getRecommendationEpoch))
  watch([available, presented], () => {
    if (!available.value) {
      cancelRequest()
      clearFeed()
    } else if (!presented.value) {
      cancelRequest()
    } else if (!initialized) {
      refresh(true)
    } else {
      pendingRanking?.run()
    }
  }, { immediate: true })
  // Revoking learning or changing the backend cancels obsolete requests.
  // A completed feed stays put; the next explicit refresh uses the new context.
  watch([
    () => store.getters.getRecommendationEpoch,
    () => store.getters.getBackendPreference,
    () => store.getters.getBackendFallback,
    () => store.getters.getApiServerUrl,
    () => store.getters.getApiServerAuthorization,
    () => store.getters.getShowFamilyFriendlyOnly,
  ], () => {
    cachedCandidates = null
    if (isLoading.value) {
      cancelRequest()
      if (!initialized) refresh(true)
    }
  })
  watch([() => history.value.length === 0, () => store.getters.getRecommendationEpoch],
    ([empty, epoch], [wasEmpty, previousEpoch]) => {
      if (!empty || (wasEmpty && (!previousEpoch || epoch === previousEpoch))) return
      // Clearing history also discards its visible suggestions when favorites
      // or subscriptions still supply seeds. Only Refresh should replace them.
      cancelRequest()
      clearFeed()
      initialized = available.value
    })
  function updateRanking() {
    pendingRanking = { run: updateRanking }
    if (!presented.value) return
    // Supersede the entire cached restore so a cancelled ranking cannot publish
    // an empty feed while the replacement ranking is still running.
    if (restoringCachedFeed) refresh(true)
    else rerank()
  }
  watch(exploration, updateRanking)
  // Hiding music changes the seeds, and hiding subscribed channels the
  // sources, so the cards come from new requests.
  // A tab in the background reloads once it is shown again.
  watch([() => store.getters.getHideMusicInRecommendations, () => store.getters.getHideSubscribedInRecommendations], () => {
    initialized = false
    refresh()
  })
  // Saving or hiding a shown video frees its slot, and unsaving or showing it
  // again restores it in place. Subscribing to a shown channel while its videos are hidden frees its slots too.
  // Fill freed slots below the shown cards instead of reshuffling the feed the
  // viewer is choosing from.
  async function backfill() {
    pendingRanking = { run: pendingRanking?.run ?? backfill }
    if (!presented.value || !initialized || isLoading.value) return
    await rerank(null, ranked.value)
    if (cachedCandidates?.feedId === feedId) cachedCandidates = { ...cachedCandidates, ranked: ranked.value }
  }
  watch(() => {
    const scope = store.getters.getHideSavedRecommendations
    if (scope === 'favoritesAndWatchLater') return [scope, quickSavedIds.value]
    if (scope !== 'allPlaylists') return [scope, null]
    return [scope, store.getters.getPlaylistMembershipVersion]
  }, ([scope], [previousScope]) => scope === previousScope ? backfill() : updateRanking())
  watch(() => store.getters.getActiveVideosHiddenIds, backfill)
  watch(subscriptionIdSet, () => {
    if (store.getters.getHideSubscribedInRecommendations || store.getters.getRecommendationMinimumViews > 0) backfill()
  })
  watch(() => store.getters.getBlockListsActive, updateRanking)
  watch(() => store.getters.getRecommendationMinimumViews, updateRanking)
  watch([
    () => store.getters.getUseAiSlopList,
    () => store.getters.getLabelAiSlopInsteadOfHiding,
    () => store.getters.getAiSlopListFetchedAt,
  ], updateRanking)
  onScopeDispose(cancelRequest)
  return {
    enabled,
    hasHistory,
    hasSeeds,
    isLoading,
    hasError,
    recommendations,
    feedVersion,
    refresh: () => refresh(),
    loadMore: () => refresh(false, true),
    feedback,
    recordImpression,
    reset: async () => { await store.dispatch('resetRecommendations'); await refresh() },
    setEnabled: value => store.dispatch('updateEnableHomeRecommendations', value),
  }
}
