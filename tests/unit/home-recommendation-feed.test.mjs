import assert from 'node:assert/strict'
import test from 'node:test'
import { computed, effectScope, nextTick, reactive, ref } from 'vue'
import { getRecommendationLearningEntries, recommendationSubscriptionIds } from '../../src/renderer/helpers/recommendations.js'
import { runCooperatively } from '../../src/renderer/helpers/cooperativeTask.js'
import { mergeRecommendationCandidates } from '../../src/renderer/helpers/recommendationCandidates.js'
import { getUpcomingPremiereTimestamp } from '../../src/renderer/helpers/subscription-entries.js'
import { keepComputedLinked } from '../../src/renderer/helpers/keepComputedLinked.js'
import { isMusicVideo } from '../../src/renderer/helpers/player/musicMediaType.js'
import { findLiveMusic } from '../../src/renderer/helpers/liveMusic.js'
import { getSavedVideoIds } from '../../src/renderer/helpers/playlist-video-counts.js'
import { hasTooFewViews } from '../../src/renderer/helpers/minimum-views.js'
import { loadModule } from '../helpers/load-module.mjs'

const { isVideoHiddenByPreferences, getSubscribedChannelMatcher, isFromSubscribedChannel } = await loadModule('src/renderer/helpers/subscriptionFilters.js')

async function createFeed({ incognito = false, presented = ref(true), onRank = () => {}, records = [], candidates = [], failedSources = 0, playlists = [], settings = {}, categories = {}, buildProfile = async () => ({ channels: [], channelWeights: new Map(), evidence: new Map() }) } = {}) {
  const state = reactive({ recommendations: { recommendationRecords: Object.fromEntries(records.map(record => [record.videoId, record])) } })
  const getters = reactive({
    getEnableHomeRecommendations: true,
    getRememberHistory: true,
    getHistoryCacheSorted: [{ videoId: 'watched', title: 'Linux desktop', timeWatched: Date.now() }],
    getHistoryCacheById: {},
    getAllPlaylists: playlists,
    getPlaylist(id) { return this.getAllPlaylists.find(playlist => playlist._id === id) },
    getActiveProfile: { subscriptions: [] },
    get getActiveSubscribedChannelIdSet() { return new Set(this.getActiveProfile.subscriptions.map(channel => channel.id)) },
    getRecommendationEpoch: 'epoch',
    getRecommendationExploration: 0.2,
    getVideoCache: {},
    getMembersOnlyChannelIdSet: new Set(),
    ...settings,
    get getRecommendationRecords() { return Object.values(state.recommendations.recommendationRecords) },
  })
  const store = {
    state,
    getters,
    events: [],
    async dispatch(type, { video, type: event }) {
      assert.equal(type, 'recordRecommendationEvent')
      store.events.push(event)
      state.recommendations.recommendationRecords[video.videoId] = { ...video, impressions: [Date.now()] }
    },
  }
  const work = { profiles: 0, rankings: 0, requests: 0 }
  const categoryLookups = []
  // The channels each request fetches uploads from
  const requestedChannels = []
  const { useHomeRecommendations } = await loadModule('src/renderer/composables/useHomeRecommendations.js', {
    store,
    runCooperatively,
    useTabContext: () => ({ isTabPresented: presented }),
    useIncognitoTab: () => ({ value: incognito }),
    getRecommendationLearningEntries,
    recommendationSubscriptionIds,
    mergeRecommendationCandidates,
    getUpcomingPremiereTimestamp,
    isVideoHiddenByPreferences,
    getSubscribedChannelMatcher,
    isFromSubscribedChannel,
    hasTooFewViews,
    isMusicVideo,
    findLiveMusic,
    loadVideoCategory: async (videoId) => {
      categoryLookups.push(videoId)
      return categories[videoId] ?? 'Gaming'
    },
    getSavedVideoIds,
    buildRecommendationProfileAsync: async (...args) => { work.profiles++; return buildProfile(...args) },
    rankRecommendationCandidatesAsync: async (videos, profile, { limit, kept = [] }) => {
      work.rankings++
      onRank(work.rankings)
      const keptIds = new Set(kept.map(video => video.videoId))
      // Like the real ranking, allow at most three cards per channel, counting kept cards.
      const channels = new Map()
      const add = video => video.authorId == null || channels.set(video.authorId, (channels.get(video.authorId) ?? 0) + 1).get(video.authorId) <= 3
      kept.forEach(add)
      return videos.filter(video => !keptIds.has(video.videoId)).filter(add).slice(0, limit - kept.length).map(video => ({ video, reason: { type: 'topic', text: 'Linux' } }))
    },
    collectRecommendationCandidates: async profile => {
      work.requests++
      requestedChannels.push([...profile.channels])
      return { videos: candidates, failedSources }
    },
    requestAnimationFrame: callback => setTimeout(callback, 0),
    keepComputedLinked,
  }, { shallow: true })
  function mount() {
    const scope = effectScope()
    const feed = scope.run(() => useHomeRecommendations(computed(() => true)))
    return {
      feed,
      state,
      getters,
      store,
      work,
      requestedChannels,
      categoryLookups,
      mount,
      stop() { scope.stop() },
    }
  }
  return mount()
}

/**
 * @param {() => boolean} condition
 * @param {() => string} [message]
 */
async function waitFor(condition, message) {
  for (let index = 0; index < 1000 && !condition(); index++) await new Promise(resolve => setTimeout(resolve, 1))
  assert.ok(condition(), message?.())
}

const waitForFeed = feed => waitFor(() => !feed.isLoading.value)

/** Waits until the feed requested candidates this many times. */
async function waitForRequests({ feed, work }, count) {
  await waitFor(() => work.requests >= count)
  await waitForFeed(feed)
  assert.equal(work.requests, count)
}

test('revisiting Home restores the completed feed immediately without fetching or ranking again', async () => {
  const first = await createFeed({ candidates: Array.from({ length: 60 }, (_, index) => ({ videoId: `candidate-${index}` })) })
  await waitForFeed(first.feed)
  await first.feed.loadMore()
  const original = first.feed.recommendations.value
  assert.equal(original.length, 48)
  const previousWork = { ...first.work }
  first.stop()

  const second = first.mount()
  try {
    assert.equal(second.feed.isLoading.value, false)
    assert.deepEqual(second.feed.recommendations.value, original)
    await waitForFeed(second.feed)
    assert.deepEqual(second.work, previousWork)
    await second.feed.refresh()
    assert.equal(second.work.requests, previousWork.requests + 1)
    assert.equal(second.feed.recommendations.value.length, 24)
  } finally {
    second.stop()
  }
})

for (const { result, candidates } of [
  { result: 'restores a feed that some sources failed to add to', candidates: [{ videoId: 'candidate-0' }] },
  { result: 'retries when the failed sources left no feed', candidates: [] },
]) {
  test(`revisiting Home ${result}`, async () => {
    const first = await createFeed({ candidates, failedSources: 1 })
    await waitForFeed(first.feed)
    const previousWork = { ...first.work }
    first.stop()

    const second = first.mount()
    try {
      await waitForFeed(second.feed)
      assert.deepEqual(second.work, candidates.length > 0
        ? previousWork
        : { profiles: previousWork.profiles + 1, rankings: previousWork.rankings + 1, requests: previousWork.requests + 1 })
      assert.deepEqual(second.feed.recommendations.value.map(video => video.videoId), candidates.map(video => video.videoId))
    } finally {
      second.stop()
    }
  })
}

test('loading more appends below the shown feed and fills slots of shown videos watched or hidden since', async () => {
  const { feed, getters, state, stop } = await createFeed({
    candidates: Array.from({ length: 60 }, (_, index) => ({ videoId: `candidate-${index}`, authorId: `channel-${index}` })),
  })
  try {
    await waitForFeed(feed)
    const shown = feed.recommendations.value
    getters.getHistoryCacheById = { [shown[0].videoId]: {}, [shown[5].videoId]: {} }
    state.recommendations.recommendationRecords[shown[1].videoId] = { ...shown[1], feedback: 'blockChannel' }
    await feed.loadMore()
    const loaded = feed.recommendations.value.map(video => video.videoId)
    assert.equal(loaded.length, 48)
    assert.deepEqual(loaded.slice(0, 21), shown.map(video => video.videoId).filter((id, index) => ![0, 1, 5].includes(index)))
  } finally {
    stop()
  }
})

test('loading more keeps appending after the feed reaches 96 videos', async () => {
  const { feed, stop } = await createFeed({
    candidates: Array.from({ length: 200 }, (_, index) => ({ videoId: `candidate-${index}`, authorId: `channel-${index}` })),
  })
  try {
    await waitForFeed(feed)
    for (let index = 0; index < 5; index++) await feed.loadMore()
    assert.equal(feed.recommendations.value.length, 144)
  } finally {
    stop()
  }
})

test('hiding saved videos keeps them as learning inputs and out of the shown and loaded feed', async () => {
  const playlists = [
    { _id: 'favorites', videos: [{ videoId: 'candidate-0', title: 'Linux desktop' }] },
    { _id: 'watchLater', videos: [] },
    { _id: 'custom', videos: [{ videoId: 'candidate-1', title: 'Linux desktop' }] },
  ]
  const learned = []
  const { feed, getters, stop } = await createFeed({
    playlists,
    settings: {
      getHideSavedRecommendations: 'favoritesAndWatchLater',
      getPlaylistVideoCounts: new Map([['candidate-0', 1], ['candidate-1', 1]]),
    },
    candidates: Array.from({ length: 60 }, (_, index) => ({ videoId: `candidate-${index}`, authorId: `channel-${index}` })),
    buildProfile: async (history, { favorites, saved }) => {
      learned.push([...favorites, ...saved].map(video => video.videoId))
      return { channels: [], channelWeights: new Map(), evidence: new Map() }
    },
  })
  const shownIds = () => feed.recommendations.value.map(video => video.videoId)
  const waitForRanking = condition => waitFor(condition, () => shownIds().join())
  try {
    await waitForFeed(feed)
    assert.deepEqual(learned[0], ['candidate-0', 'candidate-1'])
    assert.equal(shownIds().length, 24)
    assert.ok(!shownIds().includes('candidate-0'))
    assert.ok(shownIds().includes('candidate-1'))

    const saved = shownIds()[2]
    getters.getAllPlaylists[1].videos.push({ videoId: saved })
    getters.getPlaylistVideoCounts.set(saved, 1)
    assert.ok(!shownIds().includes(saved))
    await waitForRanking(() => shownIds().length === 24)
    assert.ok(!shownIds().some(id => id === saved || id === 'candidate-0'))
    await feed.loadMore()
    assert.equal(shownIds().length, 48)
    assert.ok(!shownIds().some(id => id === saved || id === 'candidate-0'))
    // Unsaving the card restores it in place, even in a full feed.
    getters.getAllPlaylists[1].videos.pop()
    getters.getPlaylistVideoCounts.delete(saved)
    assert.equal(shownIds()[2], saved)
    await waitForRanking(() => shownIds().length === 49)

    getters.getHideSavedRecommendations = 'allPlaylists'
    await waitForRanking(() => !shownIds().includes('candidate-1'))
    assert.ok(!shownIds().includes('candidate-0'))
    getters.getHideSavedRecommendations = 'off'
    await waitForRanking(() => ['candidate-0', 'candidate-1', saved].every(id => shownIds().includes(id)))
    assert.ok(learned.every(ids => ids.includes('candidate-0') && ids.includes('candidate-1')))
  } finally {
    stop()
  }
})

test('hiding music keeps songs out of the feed and its learning, and reloads the feed', async () => {
  const learned = []
  const savedLearned = []
  const learnedRecords = []
  const song = { videoId: 'song', title: 'Song', isMusic: true, timeWatched: Date.now() - 1 }
  const { feed, getters, work, categoryLookups, stop } = await createFeed({
    // A blocked channel stays blocked while its music card is hidden
    records: [{ videoId: 'blocked-song', title: 'Song', authorId: 'channel-4', isMusic: true, feedback: 'blockChannel' }],
    // A saved copy lacks the music mark its history entry has
    playlists: [
      { _id: 'favorites', videos: [{ videoId: 'song', title: 'Song' }, { videoId: 'saved', title: 'Linux' }] },
      // An unmarked card of a video saved with the music mark
      { _id: 'watchLater', videos: [{ videoId: 'saved-song', title: 'Saved song', isMusic: true }] },
    ],
    settings: {
      getHistoryCacheById: { song },
      getHistoryCacheSorted: [
        { videoId: 'watched', title: 'Linux desktop', timeWatched: Date.now() },
        song,
        // Imported histories only know the artist channel of an audio track
        { videoId: 'track', title: 'Track', author: 'Artist - Topic', timeWatched: Date.now() - 2 },
      ],
    },
    candidates: [
      { videoId: 'video', authorId: 'channel-1' },
      { videoId: 'music-video', authorId: 'channel-2', isMusic: true },
      { videoId: 'audio-track', authorId: 'channel-3', author: 'Artist - Topic' },
      { videoId: 'blocked-channel-video', authorId: 'channel-4' },
      { videoId: 'saved-song', authorId: 'channel-5' },
      // Lists mark no live stream as music, so its category tells
      { videoId: 'live-music', authorId: 'channel-6', liveNow: true },
      { videoId: 'live-talk', authorId: 'channel-7', liveNow: true },
    ],
    categories: { 'live-music': 'Music', 'live-talk': 'News & Politics' },
    buildProfile: async (history, { favorites, records }) => {
      learned.push(history.map(video => video.videoId))
      savedLearned.push(favorites.map(video => video.videoId))
      learnedRecords.push(records.map(record => record.title))
      return { channels: [], channelWeights: new Map(), evidence: new Map() }
    },
  })
  const shownIds = () => feed.recommendations.value.map(video => video.videoId)
  try {
    await waitForFeed(feed)
    assert.deepEqual(learned.at(-1), ['watched', 'song', 'track'])
    assert.deepEqual(shownIds(), ['video', 'music-video', 'audio-track', 'saved-song', 'live-music', 'live-talk'])
    assert.deepEqual(categoryLookups, [])

    assert.deepEqual(savedLearned.at(-1), ['song', 'saved'])
    getters.getHideMusicInRecommendations = true
    await waitForRequests({ feed, work }, 2)
    assert.deepEqual(categoryLookups.toSorted(), ['live-music', 'live-talk'])
    assert.deepEqual(learned.at(-1), ['watched'])
    assert.deepEqual(savedLearned.at(-1), ['saved'])
    // Its block still applies, but its title no longer teaches the profile
    assert.deepEqual(learnedRecords.at(-1), [undefined])
    assert.deepEqual(shownIds(), ['video', 'live-talk'])

    getters.getHideMusicInRecommendations = false
    await waitForRequests({ feed, work }, 3)
    assert.deepEqual(learned.at(-1), ['watched', 'song', 'track'])
    assert.deepEqual(shownIds(), ['video', 'music-video', 'audio-track', 'saved-song', 'live-music', 'live-talk'])
  } finally {
    stop()
  }
})

test('hiding a shown video fills its slot below, and showing it again restores it in place', async () => {
  const { feed, getters, stop } = await createFeed({
    settings: { getActiveVideosHiddenIds: new Set() },
    candidates: Array.from({ length: 30 }, (_, index) => ({ videoId: `video-${index}`, authorId: `channel-${index}` })),
  })
  const shownIds = () => feed.recommendations.value.map(video => video.videoId)
  try {
    await waitForFeed(feed)
    const original = shownIds()
    assert.equal(original.length, 24)
    getters.getActiveVideosHiddenIds = new Set(['video-3'])
    await waitFor(() => shownIds().length === 24)
    assert.deepEqual(shownIds(), [...original.filter(id => id !== 'video-3'), 'video-24'])
    getters.getActiveVideosHiddenIds = new Set()
    await waitFor(() => shownIds().includes('video-3'))
    assert.deepEqual(shownIds().slice(0, 24), original)
  } finally {
    stop()
  }
})

test('hiding subscribed channels leaves out their videos, uploads, and channel requests', async () => {
  const { feed, getters, work, requestedChannels, stop } = await createFeed({
    settings: {
      getActiveProfile: { subscriptions: [{ id: 'subscribed' }] },
      getVideoCache: { subscribed: { videos: [{ videoId: 'upload', authorId: 'subscribed' }] } },
    },
    buildProfile: async () => ({ channels: ['subscribed', 'learned'], channelWeights: new Map(), evidence: new Map() }),
    candidates: [
      { videoId: 'subscribed-video', authorId: 'subscribed' },
      { videoId: 'collaboration', authorId: 'new', collaborators: [{ id: 'new' }, { id: 'subscribed' }] },
      { videoId: 'new-video', authorId: 'new' },
      { videoId: 'other-video', authorId: 'other' },
    ],
  })
  const shownIds = () => feed.recommendations.value.map(video => video.videoId).toSorted()
  try {
    await waitForFeed(feed)
    assert.deepEqual(requestedChannels.at(-1), ['subscribed', 'learned'])
    assert.deepEqual(shownIds(), ['collaboration', 'new-video', 'other-video', 'subscribed-video', 'upload'])

    getters.getHideSubscribedInRecommendations = true
    assert.deepEqual(shownIds(), ['new-video', 'other-video'])
    await waitForRequests({ feed, work }, 2)
    assert.deepEqual(requestedChannels.at(-1), ['learned'])
    assert.deepEqual(shownIds(), ['new-video', 'other-video'])

    // Subscribing to a shown channel removes its cards right away
    getters.getActiveProfile = { subscriptions: [{ id: 'subscribed' }, { id: 'new' }] }
    assert.deepEqual(shownIds(), ['other-video'])

    getters.getHideSubscribedInRecommendations = false
    await waitForRequests({ feed, work }, 3)
    assert.deepEqual(requestedChannels.at(-1), ['subscribed', 'learned'])
    assert.deepEqual(shownIds(), ['collaboration', 'new-video', 'other-video', 'subscribed-video', 'upload'])
  } finally {
    stop()
  }
})

test('the minimum views leave out low-view videos of channels without a subscription, without new requests', async () => {
  const presented = ref(true)
  const { feed, getters, work, stop } = await createFeed({
    presented,
    settings: { getActiveProfile: { subscriptions: [{ id: 'subscribed', name: 'Subscribed' }] } },
    candidates: [
      { videoId: 'low', authorId: 'new', viewCount: 200 },
      { videoId: 'popular', authorId: 'new', viewCount: 20_000 },
      { videoId: 'unknown', authorId: 'other', viewCount: null },
      { videoId: 'subscribed-upload', authorId: 'subscribed', viewCount: 3 },
      // Yattee servers leave out the channel IDs of related videos
      { videoId: 'subscribed-without-id', authorId: null, author: 'Subscribed', viewCount: 3 },
      { videoId: 'collaboration', authorId: 'other', collaborators: [{ id: 'other' }, { id: 'subscribed' }], viewCount: 3 },
    ],
  })
  const shownIds = () => feed.recommendations.value.map(video => video.videoId).toSorted()
  try {
    await waitForFeed(feed)
    assert.equal(shownIds().length, 6)
    getters.getRecommendationMinimumViews = 10_000
    assert.deepEqual(shownIds(), ['collaboration', 'popular', 'subscribed-upload', 'subscribed-without-id', 'unknown'])
    await waitFor(() => work.rankings === 2)

    // Unsubscribing ends the exception right away
    getters.getActiveProfile = { subscriptions: [] }
    assert.deepEqual(shownIds(), ['popular', 'unknown'])

    // A tab in the background ranks once it is shown again
    await waitFor(() => work.rankings === 3)
    presented.value = false
    getters.getRecommendationMinimumViews = 100
    await nextTick()
    getters.getRecommendationMinimumViews = 0
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(work.rankings, 3)
    // Hiding the tab again before the ranking is done keeps it due
    presented.value = true
    await nextTick()
    presented.value = false
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(shownIds().length, 2)
    presented.value = true
    await waitFor(() => shownIds().length === 6)
    assert.equal(work.requests, 1)
  } finally {
    stop()
  }
})

test('subscribing while a loading feed is being ranked shows the videos that the minimum views had left out', async () => {
  const { feed, getters, work, stop } = await createFeed({
    settings: { getRecommendationMinimumViews: 1000 },
    candidates: [
      { videoId: 'popular', authorId: 'other', viewCount: 20_000 },
      { videoId: 'low', authorId: 'new', viewCount: 200 },
    ],
    // The first ranking has already left out the channel's video
    onRank: ranking => { if (ranking === 1) getters.getActiveProfile = { subscriptions: [{ id: 'new', name: 'New' }] } },
  })
  try {
    await waitFor(() => feed.recommendations.value.length === 2)
    assert.equal(work.rankings, 2)
  } finally {
    stop()
  }
})

test('saved cards kept in place take no channel share from their replacements', async () => {
  const { feed, getters, stop } = await createFeed({
    playlists: [{ _id: 'favorites', videos: [] }, { _id: 'watchLater', videos: [] }],
    settings: { getHideSavedRecommendations: 'favoritesAndWatchLater' },
    candidates: [
      ...Array.from({ length: 4 }, (_, index) => ({ videoId: `same-${index}`, authorId: 'same' })),
      ...Array.from({ length: 30 }, (_, index) => ({ videoId: `other-${index}`, authorId: `other-${index}` })),
    ],
  })
  try {
    await waitForFeed(feed)
    const shownIds = () => feed.recommendations.value.map(video => video.videoId)
    assert.ok(!shownIds().includes('same-3'))
    getters.getAllPlaylists[1].videos.push({ videoId: 'same-0' })
    await waitFor(() => shownIds().includes('same-3'))
    assert.deepEqual(shownIds().filter(id => id.startsWith('same-')), ['same-1', 'same-2', 'same-3'])
  } finally {
    stop()
  }
})

test('revisiting Home refreshes instead of restoring an obsolete feed after getRecommendationEpoch changes', async () => {
  const first = await createFeed({ candidates: [{ videoId: 'candidate' }] })
  await waitForFeed(first.feed)
  first.stop()
  first.getters.getRecommendationEpoch = 'changed'
  const second = first.mount()
  try {
    assert.equal(second.feed.isLoading.value, true)
    await waitForFeed(second.feed)
    assert.equal(second.work.requests, 2)
  } finally {
    second.stop()
  }
})

test('revisiting Home reranks cached candidates after changing hidden channels and videos', async () => {
  const first = await createFeed({
    settings: { getActiveChannelsHiddenNames: new Set(['hidden']), getActiveVideosHiddenIds: new Set(['hidden-video']) },
    candidates: [{ videoId: 'normal' }, { videoId: 'filtered', authorId: 'hidden' }, { videoId: 'hidden-video' }],
  })
  await waitForFeed(first.feed)
  assert.deepEqual(first.feed.recommendations.value.map(video => video.videoId), ['normal'])
  first.stop()
  first.getters.getActiveChannelsHiddenNames = new Set()
  first.getters.getActiveVideosHiddenIds = new Set()
  const second = first.mount()
  try {
    await waitForFeed(second.feed)
    assert.deepEqual(second.feed.recommendations.value.map(video => video.videoId), ['normal', 'filtered', 'hidden-video'])
    assert.equal(second.work.requests, 1)
    assert.equal(second.work.rankings, 2)
  } finally {
    second.stop()
  }
})

test('revisiting Home reranks cached candidates after getRecommendationExploration changes', async () => {
  const first = await createFeed({ candidates: [{ videoId: 'candidate' }] })
  await waitForFeed(first.feed)
  first.stop()
  first.getters.getRecommendationExploration = 0.5
  const second = first.mount()
  try {
    await waitForFeed(second.feed)
    assert.equal(second.work.requests, 1)
    assert.equal(second.work.rankings, 2)
  } finally {
    second.stop()
  }
})

for (const refreshOtherHome of [false, true]) {
  test(`a preference change during a cached rerank waits for its replacement (other Home refresh: ${refreshOtherHome})`, async () => {
    const profile = { channels: [], channelWeights: new Map(), evidence: new Map() }
    const releases = new Map()
    let profileCalls = 0
    const first = await createFeed({
      candidates: [{ videoId: 'candidate' }],
      buildProfile: async () => {
        const call = ++profileCalls
        if (call >= 2) await new Promise(resolve => releases.set(call, resolve))
        return profile
      },
    })
    const waitForProfile = call => waitFor(() => releases.has(call), () => `profile ${call} did not start`)
    await waitForFeed(first.feed)
    first.stop()
    first.getters.getRecommendationExploration = 0.3
    const second = first.mount()
    let other = null
    try {
      await waitForProfile(2)
      if (refreshOtherHome) {
        other = first.mount()
        await waitForProfile(3)
        const refreshed = other.feed.refresh()
        await waitForProfile(4)
        releases.get(4)()
        await refreshed
      }
      second.getters.getRecommendationExploration = 0.4
      await waitForProfile(refreshOtherHome ? 6 : 3)
      releases.get(2)()
      await new Promise(resolve => setTimeout(resolve, 0))
      assert.equal(second.feed.isLoading.value, true)
      if (refreshOtherHome) { releases.get(5)(); releases.get(6)() } else releases.get(3)()
      await waitForFeed(second.feed)
      assert.equal(second.feed.recommendations.value.length, 1)
      assert.equal(second.work.requests, refreshOtherHome ? 2 : 1)
    } finally {
      for (const release of releases.values()) release()
      second.stop()
      other?.stop()
    }
    const third = first.mount()
    try {
      assert.equal(third.feed.isLoading.value, false)
      assert.equal(third.feed.recommendations.value.length, 1)
    } finally {
      third.stop()
    }
  })
}

test('changing exploration during Load more preserves the appended feed', async () => {
  const { feed, getters, work, stop } = await createFeed({
    candidates: Array.from({ length: 60 }, (_, index) => ({ videoId: `candidate-${index}` })),
  })
  try {
    await waitForFeed(feed)
    const appended = feed.loadMore()
    getters.getRecommendationExploration = 0.4
    await appended
    assert.equal(feed.recommendations.value.length, 48)
    assert.equal(work.requests, 2)
  } finally {
    stop()
  }
})

test('revisiting Home reranks at the scheduled premiere time from premiereTimestamp', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const startsAt = now + 60000
  const first = await createFeed({
    settings: { getHideUpcomingPremieres: true },
    candidates: [{ videoId: 'normal' }, {
      videoId: 'premiere',
      premiereTimestamp: startsAt / 1000,
    }],
  })
  await waitForFeed(first.feed)
  assert.equal(first.feed.recommendations.value.length, 1)
  first.stop()
  now += 30000
  const beforeStart = first.mount()
  assert.equal(beforeStart.feed.isLoading.value, false)
  assert.equal(beforeStart.work.rankings, 1)
  beforeStart.stop()

  now = startsAt
  const afterStart = first.mount()
  try {
    await waitForFeed(afterStart.feed)
    assert.deepEqual(afterStart.feed.recommendations.value.map(video => video.videoId), ['normal', 'premiere'])
    assert.equal(afterStart.work.requests, 1)
    assert.equal(afterStart.work.rankings, 2)
  } finally {
    afterStart.stop()
  }
  const reopened = first.mount()
  try {
    assert.equal(reopened.feed.isLoading.value, false)
    assert.equal(reopened.feed.recommendations.value.length, 2)
    assert.equal(reopened.work.rankings, 2)
  } finally {
    reopened.stop()
  }
})

test('revisiting Home refreshes expired feeds', async t => {
  const first = await createFeed({ candidates: [{ videoId: 'candidate' }] })
  await waitForFeed(first.feed)
  first.stop()
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 16 * 60 * 1000)
  const second = first.mount()
  try {
    assert.equal(second.feed.isLoading.value, true)
    await waitForFeed(second.feed)
    assert.equal(second.work.requests, 2)
  } finally {
    second.stop()
  }
})

// Exercise the composable's real computed feed and impression path. Candidate
// fetching/ranking is fixed so this isolates feedback lookup work, not timings.
test('impressions preserve the feed and check channel feedback once per record rather than once per card', async () => {
  let feedbackReads = 0
  const candidates = Array.from({ length: 24 }, (_, index) => ({ videoId: `candidate-${index}`, authorId: `channel-${index}` }))
  const records = Array.from({ length: 850 }, (_, index) => ({
    videoId: `feedback-${index}`,
    authorId: `old-channel-${index}`,
    get feedback() { feedbackReads++; return undefined },
  }))
  const { feed, state, stop } = await createFeed({ records, candidates })
  try {
    await waitForFeed(feed)
    assert.equal(feed.recommendations.value.length, 24)
    const before = feed.recommendations.value
    feedbackReads = 0
    feed.recordImpression(before[0], true, { target: { closest: () => null } })
    const after = feed.recommendations.value
    assert.ok(feedbackReads <= 850, `expected one feedback pass, got ${feedbackReads} reads`)
    assert.equal(after, before)
    state.recommendations.recommendationRecords.blocked = {
      videoId: 'blocked', authorId: candidates[0].authorId, feedback: 'blockChannel',
    }
    assert.equal(feed.recommendations.value.length, 23)
    assert.ok(!feed.recommendations.value.some(video => video.authorId === candidates[0].authorId))
  } finally {
    stop()
  }
})

test('incognito tabs record only the feedback a viewer chooses', async () => {
  const candidates = [{ videoId: 'candidate', authorId: 'channel' }]
  const { feed, store, stop } = await createFeed({ incognito: true, candidates })
  try {
    await waitForFeed(feed)
    const [video] = feed.recommendations.value
    feed.recordImpression(video, true, { target: { closest: () => null } })
    assert.equal(await feed.feedback(video, 'click'), true)
    assert.equal(await feed.feedback(video, 'positive'), true)
    assert.deepEqual(store.events, ['positive'])
  } finally {
    stop()
  }
})

test('Home selects and snapshots only the existing saved and favorite learning budgets', async () => {
  const reads = { favorites: 0, saved: 0 }
  const videos = type => Array.from({ length: 45000 }, (_, index) => ({
    videoId: `${type}-${index}`,
    title: 'Linux desktop',
    get description() { reads[type]++; return 'KDE Plasma' },
  }))
  const playlists = [{ _id: 'favorites', videos: videos('favorites') }, { _id: 'saved', videos: videos('saved') }]
  let built = false
  const { feed, stop, mount, work } = await createFeed({
    playlists,
    buildProfile: async (history, { favorites, saved }) => {
      built = true
      assert.equal(favorites.length, 500)
      assert.equal(saved.length, 500)
      assert.equal(favorites[499].videoId, 'favorites-499')
      assert.equal(saved[499].videoId, 'saved-499')
      return { channels: [], channelWeights: new Map(), evidence: new Map() }
    },
  })
  try {
    await waitForFeed(feed)
    assert.equal(built, true)
    assert.deepEqual(reads, { favorites: 500, saved: 500 })
  } finally {
    stop()
  }
  const previousWork = { ...work }
  const reopened = mount()
  try {
    assert.equal(reopened.feed.isLoading.value, false)
    assert.deepEqual(reopened.work, previousWork)
    assert.deepEqual(reads, { favorites: 500, saved: 500 })
  } finally {
    reopened.stop()
  }
})
