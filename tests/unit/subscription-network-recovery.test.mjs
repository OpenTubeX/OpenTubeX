import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { shallowReactive } from 'vue'
import { createI18n } from 'vue-i18n'
import { load } from 'js-yaml'
import { YTNodes } from 'youtubei.js'
import { createLocalFeedParsers, isLocalPlaylistAlertError } from '../../src/renderer/helpers/api/local-feed-parsers.js'
import { parseInRequestLanguage } from '../../src/renderer/helpers/youtube-text.js'
import { parseSubscriptionRss, parseRssUpcomingInfo, isRssUpcomingPremiereCandidate } from '../../src/renderer/helpers/api/feed-rss.js'

import { createNetworkRecovery } from '../../src/renderer/helpers/networkRecovery.js'
import { createAbortError } from '../../src/renderer/helpers/api/requestErrors.js'
import { createSubscriptionNetworkRecovery, SubscriptionNetworkError } from '../../src/renderer/helpers/subscriptionNetworkRecovery.js'
import { fillYatteeShortDates } from '../../src/renderer/helpers/api/yattee.js'
import { SUBSCRIPTION_REFRESH_CHANNEL_EVENT } from '../../src/renderer/helpers/subscriptionRefreshEvents.js'
import { createSlots, mapConcurrently } from '../../src/renderer/helpers/concurrent-map.js'
import { waitForPlaybackStartup } from '../../src/renderer/helpers/playbackStartup.js'
import { waitUnlessAborted } from '../../src/renderer/helpers/abortable.js'
import { buildRequestDiagnostic, classifyRequestFailure, formatRequestDiagnostic } from '../../src/renderer/helpers/api/requestDiagnostics.js'
import { getSubscriptionsForFeed, listsSubscriptionChannelError } from '../../src/renderer/helpers/subscription-channels.js'
import { filterSubscriptionsForFeed } from '../../src/renderer/helpers/subscription-groups.js'
import { extractAssignedJsonObject } from '../../src/renderer/helpers/assigned-json.js'
import { getSubscriptionVideoSortTimestamp, mergeExactPublicationDates, updateUpcomingPremiereState, reconcileFetchedSubscriptionEntries } from '../../src/renderer/helpers/subscription-entries.js'
import { usesInvidiousApi } from '../../src/apiBackends.js'
import { canKeepSubscriptionFeedWithoutNewUploads, hasNoNewSubscriptionUploads, isSubscriptionFeedRecentlyFetched } from '../../src/renderer/helpers/subscriptionUploadCheck.js'
import { selectSubscriptionCollaborationChecks } from '../../src/renderer/helpers/subscriptionCollaborationChecks.js'

const { parseLocalChannelShorts, parseLocalPlaylistVideos } = createLocalFeedParsers(() => false)

const networkSource = (await readFile(new URL('../../src/renderer/helpers/networkRecovery.js', import.meta.url), 'utf8'))
  .replace(/^import .* from .*\n/gm, '').replace(/^export /gm, '')

const errorStoreSource = (await readFile(new URL('../../src/renderer/helpers/subscriptionRefreshErrors.js', import.meta.url), 'utf8'))
  .replace(/^import .* from .*\n/gm, '').replace(/^export /gm, '')

const filtersSource = (await readFile(new URL('../../src/renderer/helpers/subscriptionFilters.js', import.meta.url), 'utf8'))
  .replace(/^import[\s\S]*? from ['"][^'"]+['"]\n/gm, '').replace(/^export /gm, '')

// Loaded into each refresh's context, so a rate limit doesn't pause the next test's lookups
const shortPublicationSource = (await readFile(new URL('../../src/renderer/helpers/api/short-publication.js', import.meta.url), 'utf8'))
  .replace(/^import .* from .*\n/gm, '').replace(/^export /gm, '')

const source = (await readFile(new URL('../../src/renderer/helpers/subscriptions.js', import.meta.url), 'utf8'))
  .replace(/^import[\s\S]*? from ['"][^'"]+['"]\n/gm, '')
  .replace(/^export \{[\s\S]*?\}\n/gm, '')
  .replace(/^export /gm, '')

// Exercise the real refresh, fallback, cache, and notification paths with fake
// platform APIs. Bundler-only imports are supplied in the isolated context.
function createRefresh({ online = true, feed = 'Shorts', error = new TypeError('Failed to fetch'), webCors = false, backend = 'local', fallbackWorks = false, rssStatus = 200, channelInfo = { has_shorts: true, getShorts: async () => ({ videos: [] }) }, playlistError = null, playlistItems = [], stallChannelProbe = false, channelStatus = rssStatus, scraperError = null, shortPublishDate = '2026-09-06T12:00:00Z', watchPageStatus = 200, beforeShortMetadata = async () => {}, beforeWrite = async () => {}, finishNative = async () => {}, useRssFeeds = true, channelFeeds = {}, beforeCollaborations = async () => {}, beforeAutomaticDownloads = async () => {}, desktop = false, beforeRequest = async () => {}, startTimer = setTimeout } = {}) {
  const window = new EventTarget()
  if (desktop) {
    window.ftElectron = {
      waitForIpBlockRecoveryScript: async () => {},
      subscriptionAutoRefresh: {
        acquire: async () => true,
        release: async () => {},
        processFeed: async ({ text, channelId }) => parseSubscriptionRss(text, channelId)
      }
    }
  }
  const navigator = { onLine: online }
  const toasts = []
  const warnings = []
  const copied = []
  const navigations = []
  const requests = []
  const fallbackRequests = []
  const writes = []
  const events = []
  const reports = []
  let fail = !webCors
  const getters = {
    getActiveProfile: { _id: 'all', subscriptions: Array.from({ length: 20 }, (_, i) => ({ id: `UC${i}` })) },
    get getActiveFeedSubscriptions() { return this.getActiveProfile.subscriptions },
    profileById(id) { return id === this.getActiveProfile._id ? this.getActiveProfile : undefined },
    getBackendPreference: backend,
    getBackendFallback: true,
    getUseRssFeeds: useRssFeeds,
    getCurrentInvidiousInstanceUrl: 'https://invidious.example',
    getVideoCache: {},
    getShortsCache: {},
    getLiveCache: {},
    getPostsCache: {},
  }
  const updatedFeeds = []
  window.addEventListener(SUBSCRIPTION_REFRESH_CHANNEL_EVENT, ({ detail }) => updatedFeeds.push(detail.tab))
  for (const event of ['completed', 'finished']) {
    window.addEventListener(`opentubex-subscription-refresh-${event}`, () => events.push(event))
  }
  const fetchChannel = async url => {
    requests.push(url)
    await beforeRequest(url)
    if (fail) throw typeof error === 'function' ? error(url) : error
    const channelFeed = channelFeeds[new URL(url, 'https://www.youtube.com/').searchParams.get('channel_id')]
    if (channelFeed) return { ok: true, status: 200, text: async () => channelFeed }
    if (url.includes('/watch?v=')) {
      await beforeShortMetadata()
      if (watchPageStatus !== 200) return { ok: false, status: watchPageStatus, text: async () => '' }
      const videoId = new URL(url).searchParams.get('v')
      return {
        ok: true,
        status: 200,
        text: async () => `var ytInitialPlayerResponse = ${JSON.stringify({
        videoDetails: { videoId },
        microformat: { playerMicroformatRenderer: { publishDate: shortPublishDate } }
      })};`
      }
    }
    const status = url.includes('/feed/channel/') ? channelStatus : rssStatus
    return { videos: [], posts: [], ok: status >= 200 && status < 300, status, text: async () => '<feed><author><name>Channel</name></author></feed>' }
  }
  const fetchFallback = async url => {
    fallbackRequests.push(url)
    await beforeRequest(url)
    return { videos: [], posts: [], ok: true, status: 200, text: async () => '<feed><author><name>Channel</name></author></feed>' }
  }
  const fetchLocal = fallbackWorks && backend === 'invidious' ? fetchFallback : fetchChannel
  const fetchInvidious = fallbackWorks && backend === 'local' ? fetchFallback : fetchChannel
  const context = vm.createContext({
    shallowReactive,
    syncYouTubeSubscriptionsBeforeRefresh: () => null,
    SUBSCRIPTION_REFRESH_CHANNEL_EVENT,
    isMissingChannelError: err => err?.message === 'This channel does not exist.',
    openInternalPath: location => navigations.push(location),
    window,
    navigator,
    CustomEvent,
    AbortController,
    AbortSignal,
    Request,
    Response,
    URL,
    EventTarget,
    createAbortError,
    location: { href: 'https://localhost/', origin: 'https://localhost' },
    setTimeout: startTimer,
    clearTimeout,
    console: { error() {}, warn() {} },
    process: { env: { IS_ELECTRON: desktop, IS_CAPACITOR: !desktop, SUPPORTS_LOCAL_API: true } },
    store: {
      getters,
      commit(key, value) { if (key === 'setSubscriptionFeedRefreshInProgress') getters.getSubscriptionFeedRefreshInProgress = value },
      async dispatch(key, value) {
        // Loads of the library parts that startup deferred
        if (key === 'ensureFullSubscriptionCacheLoaded' || key === 'ensureHistoryLoaded' || key === 'ensureSubscriptionSeenMarksLoaded') return
        const result = await beforeWrite(key, value)
        writes.push({ key, value })
        return result
      },
    },
    createSubscriptionNetworkRecovery,
    SubscriptionNetworkError,
    createSlots,
    mapConcurrently,
    waitForPlaybackStartup,
    waitForPageGestures: async () => {},
    runBackgroundJob: async () => { throw new Error('worker unavailable in test') },
    waitUnlessAborted,
    buildRequestDiagnostic,
    classifyRequestFailure,
    formatRequestDiagnostic,
    getSubscriptionsForFeed,
    listsSubscriptionChannelError,
    filterSubscriptionsForFeed,
    mergeExactPublicationDates,
    reconcileFetchedSubscriptionEntries,
    canKeepSubscriptionFeedWithoutNewUploads,
    hasNoNewSubscriptionUploads,
    isSubscriptionFeedRecentlyFetched,
    selectSubscriptionCollaborationChecks,
    extractAssignedJsonObject,
    getSubscriptionVideoSortTimestamp,
    updateUpcomingPremiereState,
    isAndroidSubscriptionRefreshActive: async () => false,
    finishAndroidSubscriptionRefresh: finishNative,
    includeAutomaticDownloadChannels: channels => channels,
    includeNotificationChannels: channels => channels,
    startAutomaticDownloadsForChannel: async () => beforeAutomaticDownloads(),
    reportSubscriptionUploads: (channelId, feedType) => reports.push(`${channelId}:${feedType}`),
    getChannelPlaylistId: id => id,
    showApiErrorToast: (...args) => toasts.push(args),
    showInvidiousFallbackToast: () => warnings.push('direct fallback warning'),
    usesInvidiousApi,
    getInvidiousApiErrorMessage: () => 'Invidious API Error (Click to copy)',
    copyToClipboard: text => copied.push(text),
    showToast: (...args) => toasts.push(args),
    localApiFetch: fetchLocal,
    fetch: webCors ? async () => { throw new TypeError('Failed to fetch') } : fetchChannel,
    invidiousFetch: fetchInvidious,
    getLocalChannelVideos: async url => { if (scraperError) throw scraperError; return fetchLocal(url) },
    getLocalChannelCollaborations: async id => {
      requests.push(`collaborations:${id}`)
      await beforeCollaborations(id)
      return [
        { videoId: `collaboration-${id}`, authorId: 'UC-uploader', isCollaboration: true, published: Date.now() - 60_000 },
        { videoId: 'old-collaboration', authorId: 'UC-uploader', isCollaboration: true, published: Date.now() - 86_400_000 }
      ]
    },
    getLocalChannelLiveStreams: async url => { if (scraperError) throw scraperError; return fetchLocal(url) },
    getInvidiousChannelVideos: async url => { if (scraperError) throw scraperError; return fetchInvidious(url) },
    getInvidiousChannelLive: async url => { if (scraperError) throw scraperError; return fetchInvidious(url) },
    getInvidiousChannelShorts: async url => { if (scraperError) throw scraperError; return fetchInvidious(url) },
    getLocalChannelCommunity: async id => (await fetchLocal(id)).posts,
    invidiousGetCommunityPosts: fetchInvidious,
    getLocalChannel: async () => channelInfo,
    getLocalPlaylist: async () => { if (playlistError) throw playlistError; return { items: playlistItems } },
    getLocalSubscriptionPlaylistVideos: async (_id, channelId) => {
      if (playlistError) throw playlistError
      return parseLocalPlaylistVideos(playlistItems, channelId)
    },
    parseLocalPlaylistVideos,
    isLocalChannelRemovedError: () => false,
    isLocalPlaylistAlertError,
    parseLocalChannelShorts,
    parseInRequestLanguage,
    parseSubscriptionRss,
    parseRssUpcomingInfo,
    isRssUpcomingPremiereCandidate,
    mergeSubscriptionShortThumbnails: videos => videos,
    DOMParser: class {
      parseFromString() {
        return { querySelector: () => ({ textContent: 'Channel' }), querySelectorAll: () => [] }
      }
    },
  })

  vm.runInContext(networkSource, context)
  const sharedRecovery = vm.runInContext('initializeNetworkRecovery()', context)
  context.createSubscriptionNetworkRecovery = options => createSubscriptionNetworkRecovery({ ...options, recovery: sharedRecovery })
  const wrap = (url, init, task) => vm.runInContext('withNetworkRecovery', context)(url, init, task)
  context.localApiFetch = (url, init) => wrap(url, init, () => fetchLocal(url))
  context.invidiousFetch = (url, signal) => wrap(url, { signal }, () => fetchInvidious(url))
  if (stallChannelProbe) {
    context.fetch = (url, init) => new Promise((resolve, reject) => {
      requests.push(url)
      init?.signal?.addEventListener('abort', () => reject(createAbortError()), { once: true })
    })
  }
  vm.runInContext(`${errorStoreSource}\n${filtersSource}\n${shortPublicationSource}\n${source}\nglobalThis.api = { refreshSubscriptionVideosFromRemote, refreshSubscriptionShortsFromRemote, refreshSubscriptionLiveFromRemote, refreshSubscriptionPostsFromRemote, retrySubscriptionChannels, cancelSubscriptionRefresh, updateVideoListAfterProcessing, subscriptionChannelErrors, setSubscriptionChannelError, clearSubscriptionChannelErrors, registerShownSubscriptionErrorBox, notifyNewSubscriptionChannelErrors }`, context)
  return {
    get details() {
      return [...context.api.subscriptionChannelErrors.values()].flatMap(errors => Object.values(errors).map(error => error.trace)).join('\n')
    },
    errors: context.api.subscriptionChannelErrors,
    context,
    navigations,
    ...context.api,
    refresh: context.api[`refreshSubscription${feed}FromRemote`],
    navigator,
    requests,
    fallbackRequests,
    toasts,
    warnings,
    copied,
    writes,
    events,
    updatedFeeds,
    reports,
    getters,
    recovery: sharedRecovery,
    reconnect() {
      fail = false
      navigator.onLine = true
      window.dispatchEvent(new Event('online'))
    },
  }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 30))

test('a mobile feed does not release its refresh promise until native finishing completes', async () => {
  const finishing = Promise.withResolvers()
  const release = Promise.withResolvers()
  const app = createRefresh({ finishNative: async () => { finishing.resolve(); await release.promise } })
  app.reconnect()
  let completed = false
  const refresh = app.refresh({ t: key => key }).then(() => { completed = true })
  try {
    await finishing.promise
    await settle()
    assert.equal(completed, false)
    release.resolve()
    await refresh
    assert.equal(completed, true)
  } finally {
    release.resolve()
    app.cancelSubscriptionRefresh()
    await refresh
  }
})

test('a feed refresh starts despite a late shared progress update of the previous feed', async () => {
  const app = createRefresh({ feed: 'Live' })
  app.navigator.locks = { request: async (_name, _options, callback) => callback({}) }
  app.reconnect()
  // Refresh all starts the next feed while the main process still reports the
  // previous one, which finished in this renderer moments ago
  app.getters.getSubscriptionFeedRefreshInProgress = true

  assert.notEqual(await app.refresh({ t: key => key }), null)
  assert.deepEqual(app.events, ['completed', 'finished'])
})

test('with Faster Subscription Refresh, a scraper refresh keeps cached feeds whose channel upload feed lists nothing new', async () => {
  const now = Date.now()
  const channelFeed = videoIds => `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015"><author><name>Channel</name></author>${videoIds.map(videoId =>
    `<entry><yt:videoId>${videoId}</yt:videoId><title>Upload</title><link rel="alternate" href="https://www.youtube.com/watch?v=${videoId}"/><published>${new Date(now - 3_600_000).toISOString()}</published></entry>`
  ).join('')}</feed>`
  const app = createRefresh({
    feed: 'Videos',
    useRssFeeds: false,
    channelFeeds: { UC0: channelFeed(['known0']), UC1: channelFeed(['new1', 'known1']), UC2: channelFeed(['known2']) }
  })
  const timestamp = new Date(now - 1_800_000)
  app.getters.getVideoCache = {
    UC0: { timestamp, videos: [{ videoId: 'known0' }] },
    UC1: { timestamp, videos: [{ videoId: 'known1' }] },
    // Scheduled entries change state without a new upload
    UC2: { timestamp, videos: [{ videoId: 'known2', isUpcoming: true }] }
  }
  app.getters.getFastSubscriptionRefresh = true
  app.reconnect()

  await app.refresh({ t: key => key })

  const scraped = app.requests.filter(url => !url.includes('/feeds/'))
  assert.equal(scraped.includes('UC0'), false)
  assert.equal(scraped.includes('UC1'), true, 'a new upload loads the channel')
  assert.equal(scraped.includes('UC2'), true, 'cached scheduled entries load the channel')
  assert.equal(scraped.length, 19)
  assert.equal(app.requests.some(url => url.includes('channel_id=UC2')), false, 'the upload feed is only loaded when the cache could be kept')
  assert.equal(app.writes.some(write => write.value?.channelId === 'UC0'), false)
  assert.ok(app.reports.includes('UC0:videos'), 'kept feeds still give upload notifications their baseline')
  assert.deepEqual(app.events, ['completed', 'finished'])
})

test('with Faster Subscription Refresh, a kept feed gets the exact dates that its upload feed lists', async () => {
  const now = Date.now()
  const exact = Math.floor(now / 1000) * 1000 - 5_400_000
  const app = createRefresh({
    feed: 'Videos',
    useRssFeeds: false,
    channelFeeds: { UC0: `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015"><author><name>Channel</name></author><entry><yt:videoId>known0</yt:videoId><title>Upload</title><link rel="alternate" href="https://www.youtube.com/watch?v=known0"/><published>${new Date(exact).toISOString()}</published></entry></feed>` }
  })
  const timestamp = new Date(now - 1_800_000)
  app.getters.getActiveProfile.subscriptions = [{ id: 'UC0' }]
  app.getters.getVideoCache = { UC0: { timestamp, videos: [{ videoId: 'known0', published: now - 3_600_000 }] } }
  app.getters.getFastSubscriptionRefresh = true
  app.getters.getShowExactPublishDates = true
  app.reconnect()
  await app.refresh({ t: key => key })

  // Still counts as fetched when it was, so the next full fetch isn't delayed
  const writes = app.writes.filter(write => write.key === 'updateSubscriptionVideosCacheByChannel')
  assert.deepEqual(JSON.parse(JSON.stringify(writes.map(write => write.value))), [
    { channelId: 'UC0', videos: [{ videoId: 'known0', published: exact, isPublishedExact: true }], timestamp: timestamp.toISOString() }
  ])
  assert.equal(app.requests.includes('UC0'), false, 'the Videos tab is not loaded')
  assert.deepEqual(app.updatedFeeds, ['videos'], 'open lists show the dates')

  app.getters.getVideoCache = { UC0: { timestamp, videos: writes[0].value.videos } }
  await app.refresh({ t: key => key })
  assert.equal(app.writes.filter(write => write.key === 'updateSubscriptionVideosCacheByChannel').length, 1, 'dated feeds are not written again')
})

test('with collaborations included, the refresh keeps unchanged feeds and checks due Home tabs after it finished', async () => {
  const now = Date.now()
  const hour = 3_600_000
  const homeTabs = Promise.withResolvers()
  const app = createRefresh({
    feed: 'Videos',
    useRssFeeds: false,
    beforeCollaborations: () => homeTabs.promise,
    beforeWrite: async key => key === 'updateSubscriptionCollaborationsByChannel' ? [{ videoId: 'stored' }] : undefined,
    channelFeeds: { UC0: `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015"><author><name>Channel</name></author><entry><yt:videoId>known0</yt:videoId><title>Upload</title><link rel="alternate" href="https://www.youtube.com/watch?v=known0"/><published>${new Date(now - hour).toISOString()}</published></entry></feed>` }
  })
  const timestamp = new Date(now - 1_800_000)
  const collaboration = { videoId: 'collaboration', isCollaboration: true }
  app.getters.getVideoCache = {
    UC0: { timestamp, videos: [{ videoId: 'known0' }, collaboration] },
    UC1: { timestamp, videos: [collaboration], collaborationsCheckedAt: now - 23 * hour },
    UC2: { timestamp, videos: [], collaborationsCheckedAt: now - 6 * 24 * hour },
    UC3: { timestamp, videos: [collaboration], collaborationsCheckedAt: now - 25 * hour },
    UC4: { timestamp, videos: [], collaborationsCheckedAt: now - 8 * 24 * hour },
  }
  app.getters.getFastSubscriptionRefresh = true
  app.getters.getIncludeSubscriptionCollaborations = true
  app.reconnect()

  // Resolves while the Home tabs are still loading
  await app.refresh({ t: key => key })

  assert.deepEqual(app.events, ['completed', 'finished'])
  assert.equal(app.requests.includes('UC0'), false, 'the Videos tab of an unchanged feed is not loaded')
  assert.equal(app.writes.some(write => write.value?.channelId === 'UC0'), false)
  assert.deepEqual(app.requests.filter(request => request.startsWith('collaborations:')), ['collaborations:UC0', 'collaborations:UC4'],
    'never checked channels go first, then the most overdue, with low concurrency')
  homeTabs.resolve()
  await settle()

  const checks = app.writes.filter(write => write.key === 'updateSubscriptionCollaborationsByChannel')
  assert.deepEqual(checks.map(write => write.value.channelId), ['UC0', 'UC4', 'UC3'],
    'channels without cached uploads, checked today, or found without collaborations this week are not due')
  assert.equal(checks[0].value.collaborations[0].videoId, 'collaboration-UC0')
  assert.ok(app.reports.filter(report => report === 'UC0:videos').length >= 2, 'stored collaborations are reported for notifications')
})

test('failed and cancelled collaboration checks store nothing', async () => {
  const homeTabs = Promise.withResolvers()
  const app = createRefresh({
    feed: 'Videos',
    useRssFeeds: false,
    beforeCollaborations: async id => {
      await homeTabs.promise
      if (id === 'UC0') throw new Error('Home tab failed')
    },
  })
  app.getters.getVideoCache = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`UC${i}`, { timestamp: new Date(), videos: [] }]))
  app.getters.getIncludeSubscriptionCollaborations = true
  app.reconnect()

  await app.refresh({ t: key => key })
  assert.deepEqual(app.requests.filter(request => request.startsWith('collaborations:')), ['collaborations:UC0', 'collaborations:UC1'])
  homeTabs.resolve()
  await settle()
  assert.deepEqual(app.writes.filter(write => write.key === 'updateSubscriptionCollaborationsByChannel').map(write => write.value.channelId),
    ['UC1', 'UC2', 'UC3', 'UC4', 'UC5'], 'a failed check is not stored, so the channel stays due')

  const cancelled = createRefresh({ feed: 'Videos', useRssFeeds: false, beforeCollaborations: () => settle() })
  cancelled.getters.getVideoCache = app.getters.getVideoCache
  cancelled.getters.getIncludeSubscriptionCollaborations = true
  cancelled.reconnect()
  await cancelled.refresh({ t: key => key })
  cancelled.cancelSubscriptionRefresh()
  await settle()
  await settle()
  assert.deepEqual(cancelled.requests.filter(request => request.startsWith('collaborations:')), ['collaborations:UC0', 'collaborations:UC1'])
  assert.equal(cancelled.writes.some(write => write.key === 'updateSubscriptionCollaborationsByChannel'), false)

  // Every channel was fetched moments ago, and the refresh is cancelled while
  // their cached feeds are handed on
  const omitted = createRefresh({ feed: 'Videos', beforeAutomaticDownloads: async () => omitted.cancelSubscriptionRefresh() })
  omitted.getters.getVideoCache = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`UC${i}`, { timestamp: new Date(), videos: [] }]))
  omitted.getters.getFastSubscriptionRefresh = true
  omitted.getters.getIncludeSubscriptionCollaborations = true
  omitted.reconnect()
  assert.equal(await omitted.refresh({ t: key => key, automatic: true }), null)
  await settle()
  assert.equal(omitted.events.includes('completed'), false)
  assert.equal(omitted.requests.some(request => request.startsWith('collaborations:')), false)
})

test('with Faster Subscription Refresh, automatic refreshes leave out channels fetched moments ago, manual ones load them', async () => {
  const app = createRefresh({ feed: 'Posts' })
  app.getters.getPostsCache = { UC0: { timestamp: new Date(Date.now() - 60_000), posts: [] } }
  app.reconnect()

  await app.refresh({ t: key => key, automatic: true })
  assert.equal(app.requests.includes('UC0'), true, 'Faster Subscription Refresh is off')

  app.getters.getFastSubscriptionRefresh = true
  app.requests.length = 0
  await app.refresh({ t: key => key, automatic: true })
  assert.equal(app.requests.includes('UC0'), false)
  assert.equal(app.requests.length, 19)

  app.requests.length = 0
  await app.refresh({ t: key => key })
  assert.equal(app.requests.includes('UC0'), true)
})

test('mobile Shorts refresh waits offline without requests or error toasts, then resumes', async () => {
  const app = createRefresh({ online: false })
  const refresh = app.refresh({ t: key => key })
  try {
    await settle()
    assert.equal(app.requests.length, 0)
    assert.equal(app.toasts.length, 0)
    assert.deepEqual(app.events, [])
    app.reconnect()
    await refresh
    assert.equal(app.requests.length, 20)
    assert.deepEqual(app.events, ['completed', 'finished'])
    assert.equal(app.writes.filter(write => write.key.endsWith('CacheByChannel')).length, 20)
  } finally {
    app.cancelSubscriptionRefresh()
    await refresh
  }
})

const MOBILE_CONCURRENCY = 8

for (const feed of ['Videos', 'Shorts', 'Live', 'Posts']) {
  test(`mobile ${feed} connection failure pauses the channel queue and fallbacks without toast spam`, async () => {
    const app = createRefresh({ feed })
    const refresh = app.refresh({ t: key => key })
    try {
      await settle()
      assert.equal(app.requests.length, MOBILE_CONCURRENCY, 'only already-running channel requests may fail')
      assert.equal(app.recovery.state, 'online', 'a failed refresh is not a device-wide outage')
      assert.equal(app.toasts.length, 0)
      assert.equal(app.writes.length, 0)
      assert.deepEqual(app.events, [])
      assert.equal(app.getters.getSubscriptionFeedRefreshInProgress, true)
      assert.equal(await app.refresh({ t: key => key }), null, 'another refresh cannot restart the paused queue')
      assert.equal(app.requests.length, MOBILE_CONCURRENCY)
      app.reconnect()
      await refresh
      assert.equal(app.requests.length, 20 + MOBILE_CONCURRENCY, 'failed channels must be retried after reconnection')
      assert.deepEqual(app.events, ['completed', 'finished'])
      assert.equal(app.writes.filter(write => write.key.endsWith('CacheByChannel')).length, 20)
    } finally {
      app.cancelSubscriptionRefresh()
      await refresh
    }
  })
}

for (const online of [false, true]) {
  test(`cancelling a refresh waiting ${online ? 'to retry' : 'offline'} releases ownership without marking it complete`, async () => {
    const app = createRefresh({ online })
    const refresh = app.refresh({ t: key => key })
    await settle()
    app.cancelSubscriptionRefresh()
    assert.equal(await refresh, null)
    assert.equal(app.getters.getSubscriptionFeedRefreshInProgress, false)
    assert.deepEqual(app.events, ['finished'])
    assert.equal(app.toasts.length, 0)
    assert.equal(app.writes.filter(write => write.key.endsWith('CacheByChannel')).length, 0)

    app.reconnect()
    await app.refresh({ t: key => key })
    assert.deepEqual(app.events, ['finished', 'completed', 'finished'])
    assert.equal(app.requests.length, online ? 20 + MOBILE_CONCURRENCY : 20)
  })
}

test('cancelling a Shorts refresh from a Yattee server aborts its requests and keeps the cached Shorts', async () => {
  const app = createRefresh({ backend: 'yattee' })
  app.getters.getShortsCache = Object.fromEntries(app.getters.getActiveProfile.subscriptions
    .map(({ id }) => [id, { videos: [{ videoId: 'known', published: 1 }] }]))
  const signals = []
  const lookups = []
  app.context.getInvidiousChannelShorts = async (_id, _sort, _continuation, signal) => {
    signals.push(signal)
    return { videos: [{ videoId: 'known' }, { videoId: 'new' }] }
  }
  app.context.fillYatteeShortDates = fillYatteeShortDates
  app.context.invidiousGetVideoInformation = (_id, signal) => new Promise((resolve, reject) => {
    signals.push(signal)
    signal?.addEventListener('abort', () => reject(createAbortError()), { once: true })
    lookups.push(resolve)
  })
  const refresh = app.refresh({ t: key => key })
  await settle()
  app.cancelSubscriptionRefresh()
  lookups.forEach(resolve => resolve({ published: 2 }))
  assert.equal(await refresh, null)
  assert.ok(signals.length > 0 && signals.every(signal => signal?.aborted))
  assert.equal(app.writes.filter(write => write.key.endsWith('CacheByChannel')).length, 0)
  assert.equal(app.toasts.length, 0)
})

for (const error of [404, 500, 503].map(status => Object.assign(new Error(`HTTP ${status}`), { status })).concat(new SyntaxError('Invalid JSON'))) {
  test(`${error.message} keeps the existing error and fallback behavior`, async () => {
    const app = createRefresh({ error })
    await app.refresh({ t: key => key })
    // Each of the 20 channels tries RSS and the API, and once more after the others
    assert.equal(app.requests.length, 80)
    assert.equal(app.toasts.length, 1)
    assert.equal(app.recovery.state, 'online')
    assert.deepEqual(app.events, ['completed', 'finished'])
  })
}

async function flushPromises() {
  for (let i = 0; i < 60; i++) await Promise.resolve()
}

for (const allowFallback of [false, true]) {
  test(`an unreported outage probes one channel with capped backoff with fallback ${allowFallback ? 'enabled' : 'disabled'}`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const eventTarget = new EventTarget()
    const recovery = createSubscriptionNetworkRecovery({ recovery: createNetworkRecovery({ eventTarget, isOnline: () => true }), allowFallback })
    let failed = true
    const attempts = []
    const run = id => recovery.run(async () => {
      attempts.push(id)
      if (failed) throw new SubscriptionNetworkError(new TypeError('Failed to fetch'))
    })
    const tasks = [run(1), run(2), run(3)]
    try {
      await flushPromises()
      assert.deepEqual(attempts, [1, 2, 3])
      for (const delay of [5000, 10000, 20000, 40000, 60000, 60000]) {
        const count = attempts.length
        t.mock.timers.tick(delay - 1)
        await flushPromises()
        assert.equal(attempts.length, count)
        t.mock.timers.tick(1)
        await flushPromises()
        assert.equal(attempts.length, count + (allowFallback ? 2 : 1), 'one channel probes the enabled backends for the entire queue')
        assert.equal(attempts.at(-1), 1)
      }
      failed = false
      t.mock.timers.tick(60000)
      await Promise.all(tasks)
      assert.deepEqual(attempts.slice(-3), [1, 2, 3])
    } finally {
      recovery.cancel()
      await Promise.all(tasks)
    }
  })
}

test('going offline during backoff stops probes until an online event', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const eventTarget = new EventTarget()
  let online = true
  let attempts = 0
  const recovery = createSubscriptionNetworkRecovery({ recovery: createNetworkRecovery({ eventTarget, isOnline: () => online }) })
  const task = recovery.run(async () => {
    attempts++
    if (attempts === 1) throw new SubscriptionNetworkError(new TypeError('Failed to fetch'))
  })
  try {
    await flushPromises()
    online = false
    eventTarget.dispatchEvent(new Event('offline'))
    t.mock.timers.tick(120000)
    await flushPromises()
    assert.equal(attempts, 1)
    online = true
    eventTarget.dispatchEvent(new Event('online'))
    await task
    assert.equal(attempts, 2)
  } finally {
    recovery.cancel()
    await task
  }
})

for (const feed of ['Videos', 'Shorts', 'Live']) {
  test(`mobile ${feed} RSS refresh uses native HTTP when WebView CORS blocks YouTube`, { timeout: 5000 }, async () => {
    const app = createRefresh({ feed, webCors: true })
    const refresh = app.refresh({ t: key => key })
    try {
      await refresh
      assert.equal(app.writes.filter(write => write.key.endsWith('CacheByChannel')).length, 20)
      assert.equal(app.toasts.length, 0)
      assert.deepEqual(app.events, ['completed', 'finished'])
    } finally {
      app.cancelSubscriptionRefresh()
      await refresh
    }
  })
}

for (const feed of ['Videos', 'Shorts', 'Live', 'Posts']) {
  for (const backend of ['local', 'invidious']) {
    test(`mobile ${feed} recovers through the alternate backend when ${backend} is unreachable`, async t => {
      t.mock.timers.enable({ apis: ['setTimeout'] })
      const app = createRefresh({ feed, backend, fallbackWorks: true })
      const refresh = app.refresh({ t: key => key })
      try {
        await flushPromises()
        assert.equal(app.requests.length, MOBILE_CONCURRENCY)
        assert.equal(app.fallbackRequests.length, 0, 'no fallback burst before backoff')
        t.mock.timers.tick(5000)
        await flushPromises()
        assert.ok(app.fallbackRequests.length > 0, 'recovery must try the reachable fallback')
        assert.equal(app.warnings.length, backend === 'invidious' ? app.fallbackRequests.length : 0,
          'each direct fallback must warn even during bulk network recovery')
        for (let i = 0; i < 30; i++) {
          t.mock.timers.tick(1000)
          await flushPromises()
        }
        assert.equal(app.writes.filter(write => write.key.endsWith('CacheByChannel')).length, 20)
        assert.equal(app.requests.length, MOBILE_CONCURRENCY + 1, 'reuse the working backend for the rest of this refresh')
        assert.equal(app.warnings.length, backend === 'invidious' ? app.fallbackRequests.length : 0)
        assert.equal(app.toasts.length, 0)
        assert.deepEqual(app.events, ['completed', 'finished'])
      } finally {
        app.cancelSubscriptionRefresh()
        for (let i = 0; i < 30; i++) {
          t.mock.timers.runAll()
          await flushPromises()
        }
        await refresh
      }
    })
  }
}

test('missing Android Shorts feeds do not flood the screen with per-channel API errors', async () => {
  const app = createRefresh({ error: Object.assign(new Error('https://www.youtube.com/feeds/videos.xml'), { code: 'FileNotFoundException' }) })
  await app.refresh({ t: key => key })
  assert.ok(app.toasts.length <= 1, `expected at most one error notification, received ${app.toasts.length}`)
})

for (const feed of ['Videos', 'Shorts', 'Live']) {
  test(`${feed} RSS 404 falls back to the API without marking existing channels unavailable`, async () => {
    const app = createRefresh({ feed, rssStatus: 404 })
    app.reconnect()
    await app.refresh({ t: key => key })
    assert.equal(app.errors.size, 0)
    assert.equal(app.toasts.length, 0)
    assert.equal(app.writes.filter(write => write.key.endsWith('CacheByChannel')).length, 20)
  })
}

test('Shorts refresh loads the channel tab when its automatic playlist does not exist', async () => {
  const channelId = 'UCvNL_YC5NbOcoqSjjJSTzSA'
  let tabRequests = 0
  const app = createRefresh({
    rssStatus: 404,
    playlistError: new Error('The playlist does not exist.'),
    channelInfo: {
      has_shorts: true,
      async getShorts() {
        tabRequests++
        return {
          videos: [new YTNodes.ReelItem({
            videoId: 'C9wafAQcub0',
            headline: { simpleText: 'CAIVA Short' },
            thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/C9wafAQcub0/hqdefault.jpg' }] },
          }), new YTNodes.ReelItem({ videoId: 'cached-short', headline: { simpleText: 'Older Short' }, thumbnail: { thumbnails: [] } })]
        }
      }
    }
  })
  app.getters.getActiveProfile.subscriptions = [{ id: channelId, name: 'CAIVA' }]
  app.getters.getBackendFallback = false
  const cachedPublished = Date.parse('2026-09-01T12:00:00Z')
  app.getters.getShortsCache[channelId] = {
    timestamp: new Date('2026-09-05T12:00:00Z'),
    videos: [{ videoId: 'cached-short', published: cachedPublished }]
  }
  app.reconnect()
  await app.refresh({ t: key => key })
  assert.equal(app.toasts.length, 0)
  assert.equal(app.errors.size, 0)
  assert.equal(tabRequests, 1)
  const update = app.writes.find(write => write.key === 'updateSubscriptionShortsCacheByChannel')
  assert.equal(update?.value.channelId, channelId)
  assert.equal(update.value.videos.length, 2)
  assert.equal(update.value.videos[0].videoId, 'C9wafAQcub0')
  assert.equal(update.value.videos[0].authorId, channelId)
  assert.equal(update.value.videos[0].author, 'CAIVA')
  assert.equal(update.value.videos[0].isShort, true)
  assert.equal(update.value.videos[0].published, Date.parse('2026-09-06T12:00:00Z'))
  assert.equal(update.value.videos[0].isNewInSubscriptionFeed, true)
  assert.equal(update.value.videos[1].published, cachedPublished)
  assert.equal(app.requests.filter(url => url.includes('/watch?v=')).length, 1)
  const sorted = app.updateVideoListAfterProcessing([
    { videoId: 'middle', published: Date.parse('2026-09-03T12:00:00Z') },
    ...update.value.videos
  ])
  assert.equal(sorted.map(video => video.videoId).join(','), 'C9wafAQcub0,middle,cached-short')
})

test('Shorts refresh skips the missing feed of a channel without Shorts and still finds its first Short', async () => {
  const app = createRefresh({
    playlistError: new Error('The playlist does not exist.'),
    channelInfo: {
      has_shorts: true,
      getShorts: async () => ({
        videos: [new YTNodes.ReelItem({ videoId: 'first-short', headline: { simpleText: 'First Short' }, thumbnail: { thumbnails: [] } })]
      })
    }
  })
  app.getters.getActiveProfile.subscriptions = [{ id: 'UC-test', name: 'Channel' }]
  app.getters.getBackendFallback = false
  app.getters.getShortsCache['UC-test'] = { timestamp: new Date('2026-09-05T12:00:00Z'), videos: [] }
  app.reconnect()
  await app.refresh({ t: key => key })
  assert.equal(app.requests.filter(url => url.includes('/feeds/')).length, 0)
  assert.equal(app.errors.size, 0)
  const update = app.writes.find(write => write.key === 'updateSubscriptionShortsCacheByChannel')
  assert.deepEqual(update?.value.videos.map(video => video.videoId), ['first-short'])
})

test('Shorts refresh of a channel without Shorts falls back to its feed when the channel page fails', async () => {
  const app = createRefresh({ channelInfo: { get alert() { throw new Error('Channel page failed') } } })
  app.getters.getActiveProfile.subscriptions = [{ id: 'UC-test', name: 'Channel' }]
  app.getters.getBackendFallback = false
  app.getters.getShortsCache['UC-test'] = { timestamp: new Date('2026-09-05T12:00:00Z'), videos: [] }
  app.reconnect()
  await app.refresh({ t: key => key })
  assert.equal(app.requests.filter(url => url.includes('/feeds/')).length, 1)
  assert.equal(app.errors.size, 0)
  assert.ok(app.writes.some(write => write.key === 'updateSubscriptionShortsCacheByChannel'))
})

test('Shorts fallback overlaps date requests with bounded concurrency and preserves tab order', async () => {
  let active = 0
  let peak = 0
  const videoIds = Array.from({ length: 7 }, (_, i) => `short-${i}`)
  const app = createRefresh({
    rssStatus: 404,
    playlistError: new Error('The playlist does not exist.'),
    channelInfo: {
      has_shorts: true,
      getShorts: async () => ({
        videos: videoIds.map(videoId => new YTNodes.ReelItem({
          videoId, headline: { simpleText: videoId }, thumbnail: { thumbnails: [] }
        }))
      })
    },
    async beforeShortMetadata() {
      active++
      peak = Math.max(peak, active)
      await new Promise(resolve => setImmediate(resolve))
      active--
    }
  })
  app.getters.getActiveProfile.subscriptions = [{ id: 'UC-test' }]
  app.getters.getBackendFallback = false
  app.reconnect()
  await app.refresh({ t: key => key })
  assert.ok(peak > 1, 'date requests should overlap')
  assert.ok(peak <= 3, 'date requests must respect the enrichment concurrency limit')
  assert.equal(active, 0)
  assert.equal(app.toasts.length, 0)
  const update = app.writes.find(write => write.key === 'updateSubscriptionShortsCacheByChannel')
  assert.equal(update.value.videos.map(video => video.videoId).join(','), videoIds.join(','))
  assert.ok(update.value.videos.every(video => Number.isFinite(video.published)))
})

for (const failure of ['playlist request', 'Shorts tab request', 'publication date']) {
  test(`Shorts refresh preserves errors from a failed ${failure}`, async () => {
    let tabRequests = 0
    const app = createRefresh({
      rssStatus: 404,
      shortPublishDate: null,
      playlistError: new Error(failure === 'playlist request' ? 'Request rejected' : 'The playlist does not exist.'),
      channelInfo: {
        has_shorts: true,
        async getShorts() {
          tabRequests++
          if (failure !== 'publication date') throw new Error('Request rejected')
          return {
            videos: [new YTNodes.ReelItem({
              videoId: 'short-without-date', headline: { simpleText: 'Short' }, thumbnail: { thumbnails: [] }
            })]
          }
        }
      }
    })
    app.getters.getActiveProfile.subscriptions = [{ id: 'UC-test' }]
    app.getters.getBackendFallback = false
    app.reconnect()
    await app.refresh({ t: key => key })
    // Once more after the other channels
    assert.equal(tabRequests, failure === 'playlist request' ? 0 : 2)
    assert.equal(app.toasts.length, 1)
    assert.match(app.details, failure === 'publication date' ? /Could not load the publication date/ : /Request rejected/)
    assert.equal(app.writes.filter(write => write.key.endsWith('CacheByChannel')).length, 0)
  })
}

test('a channel without Shorts is empty without an API error or an unavailable-channel warning', async () => {
  const app = createRefresh({ rssStatus: 404, channelInfo: { has_shorts: false }, playlistError: new Error('This playlist does not exist.') })
  app.reconnect()
  await app.refresh({ t: key => key })
  assert.equal(app.toasts.length, 0)
  assert.equal(app.errors.size, 0)
  assert.equal(app.writes.filter(write => write.key.endsWith('CacheByChannel')).length, 20)
})

for (const feed of ['Videos', 'Shorts', 'Live']) {
  test(`cancelling ${feed} releases a stalled secondary Invidious channel probe`, { timeout: 10_000 }, async () => {
    const app = createRefresh({ feed, backend: 'invidious', rssStatus: 404, stallChannelProbe: true })
    app.reconnect()
    const pending = app.refresh({ t: key => key })
    await flushPromises()
    assert.ok(app.requests.some(url => url.includes('/feed/channel/')))
    app.cancelSubscriptionRefresh()
    // The test timeout detects a stuck cancellation without requiring queued
    // event-loop yields to complete inside 100 ms on a loaded test runner.
    assert.equal(await pending, null)
    assert.equal(app.getters.getSubscriptionFeedRefreshInProgress, false)
    assert.deepEqual(app.events, ['finished'])
  })
}

for (const feed of ['Videos', 'Shorts', 'Live']) {
  // Local Shorts load through the API instead, see the next test
  for (const backend of feed === 'Shorts' ? ['invidious'] : ['local', 'invidious']) {
    const status = 500
    test(`${backend} ${feed} RSS HTTP ${status} produces one error toast without a connection banner`, async () => {
      const app = createRefresh({ feed, backend, rssStatus: status, scraperError: Object.assign(new Error(`HTTP ${status}`), { status }) })
      if (feed === 'Shorts') app.getters.getBackendFallback = false
      app.reconnect()
      await app.refresh({ t: key => key })
      assert.equal(app.toasts.length, 1)
      assert.match(app.details, new RegExp(`HTTP ${status}`))
      assert.equal(app.recovery.state, 'online')
      assert.deepEqual(app.events, ['completed', 'finished'])
    })
  }
}

for (const status of [429, 500]) {
  test(`Shorts load through the API when YouTube's feeds return HTTP ${status}, and later channels skip the feeds`, async () => {
    const short = { type: 'ShortsLockupView', on_tap_endpoint: { payload: { videoId: 'api-short' } }, overlay_metadata: { primary_text: { text: 'API Short' } }, thumbnail: [] }
    const app = createRefresh({ rssStatus: status, playlistItems: [short] })
    app.getters.getBackendFallback = false
    app.reconnect()
    await app.refresh({ t: key => key })
    assert.equal(app.toasts.length, 0)
    assert.equal(app.errors.size, 0)
    const writes = app.writes.filter(write => write.key === 'updateSubscriptionShortsCacheByChannel')
    assert.equal(writes.length, 20)
    // Nothing is cached, so the Shorts are dated for sorting
    assert.ok(writes.every(write => write.value.videos.some(video => video.videoId === 'api-short' && Number.isFinite(video.published))))
    // Only the channels already in flight when the feeds failed request them
    assert.ok(app.requests.filter(url => url.includes('/feeds/videos.xml')).length <= 8)
  })
}

for (const feed of ['Videos', 'Shorts', 'Live']) {
  for (const status of [404, 500]) {
    test(`${feed} failed Invidious channel verification HTTP ${status} reports one toast`, async () => {
      const app = createRefresh({ feed, backend: 'invidious', rssStatus: 404, channelStatus: status, scraperError: Object.assign(new Error(`HTTP ${status}`), { status }) })
      app.getters.getBackendFallback = false
      app.reconnect()
      await app.refresh({ t: key => key })
      assert.equal(app.toasts.length, 1)
      assert.match(app.details, new RegExp(`HTTP ${status}`))
      assert.equal(app.recovery.state, 'online')
      const unavailable = [...app.errors.values()].filter(errors => errors[feed.toLowerCase()].unavailable)
      assert.equal(unavailable.length, status === 404 ? 20 : 0)
    })
  }
}

test('Videos keep the Invidious fallback while YouTube\'s feeds are paused', async () => {
  const app = createRefresh({ feed: 'Videos', rssStatus: 429, fallbackWorks: true, scraperError: new Error('Could not parse the videos tab') })
  app.reconnect()
  await app.refresh({ t: key => key })
  assert.ok(app.requests.filter(url => url.includes('/feeds/videos.xml')).length <= 8)
  assert.equal(app.writes.filter(write => write.key === 'updateSubscriptionVideosCacheByChannel').length, 20)
})

const translateSummary = createI18n({
  legacy: false,
  locale: 'en-US',
  messages: { 'en-US': load(await readFile(new URL('../../static/locales/en-US.yaml', import.meta.url), 'utf8')) }
}).global.t

for (const feed of ['Videos', 'Shorts', 'Live', 'Posts']) {
  test(`${feed} HTTP failures recovered by fallback do not appear in the summary`, async () => {
    const app = createRefresh({ feed, error: Object.assign(new Error('HTTP 500'), { status: 500 }), fallbackWorks: true })
    await app.refresh({ t: translateSummary })
    assert.equal(app.toasts.length, 0)
    assert.equal(app.writes.filter(write => write.key.endsWith('CacheByChannel')).length, 20)
  })
}

for (const feed of ['Videos', 'Shorts', 'Live', 'Posts']) {
  test(`${feed} unrecovered failures preserve cached entries and report all channels`, async () => {
    const app = createRefresh({ feed, error: Object.assign(new Error('HTTP 500'), { status: 500 }) })
    await app.refresh({ t: translateSummary })
    assert.equal(app.writes.filter(write => write.key.endsWith('CacheByChannel')).length, 0)
    assert.equal(app.errors.size, 20)
    assert.equal(app.toasts.length, 1)
    app.toasts[0][0].action()
    await settle()
    assert.deepEqual(JSON.parse(JSON.stringify(app.navigations)), [{ path: '/subscriptions', query: { tab: feed === 'Posts' ? 'community' : feed.toLowerCase() } }])
    assert.equal(app.writes.some(write => write.key === 'selectSubscriptionGroup'), false, 'the selected group lists every failed channel')
  })
}

for (const outcome of ['reconnects', 'is cancelled']) {
  test(`an HTTP failure waits for its retry while another channel recovers, and ${outcome === 'reconnects' ? 'is not listed when the retry loads' : 'keeps its error when the refresh is cancelled'}`, async () => {
    const app = createRefresh({
      error: url => url.includes('UC0')
        ? Object.assign(new Error('HTTP 500'), { status: 500 })
        : new TypeError('Failed to fetch')
    })
    app.getters.getActiveProfile.subscriptions = [{ id: 'UC0' }, { id: 'UC1' }]
    const refresh = app.refresh({ t: translateSummary })
    try {
      await settle()
      assert.deepEqual(app.events, [])
      assert.equal(app.errors.size, 0, 'the failed channel is retried after the others before it is listed')
      if (outcome === 'reconnects') {
        app.reconnect()
      } else {
        app.cancelSubscriptionRefresh()
      }
      await refresh
      if (outcome === 'reconnects') {
        assert.equal(app.errors.size, 0)
      } else {
        assert.deepEqual([...app.errors.keys()], ['UC0'])
        assert.match(app.details, /UC0:.*HTTP 500/)
      }
      assert.equal(app.toasts.length, 0, 'a cancelled refresh does not point to its errors')
    } finally {
      app.cancelSubscriptionRefresh()
      await refresh
    }
  })
}

test('cancelling while a retry waits for the network keeps the first HTTP failure', async () => {
  let requests = 0
  const retryStarted = Promise.withResolvers()
  const app = createRefresh({
    // The first attempt gets HTTP 500 from RSS and the API, the retry loses the connection
    error: () => {
      if (++requests <= 2) return Object.assign(new Error('HTTP 500'), { status: 500 })
      retryStarted.resolve()
      return new TypeError('Failed to fetch')
    }
  })
  app.getters.getActiveProfile.subscriptions = [{ id: 'UC0' }]
  const refresh = app.refresh({ t: translateSummary })
  try {
    await retryStarted.promise
    await settle()
    assert.equal(app.errors.size, 0)
    app.cancelSubscriptionRefresh()
    await refresh
    assert.deepEqual([...app.errors.keys()], ['UC0'])
    assert.match(app.details, /UC0:.*HTTP 500/)
  } finally {
    app.cancelSubscriptionRefresh()
    await refresh
  }
})

test('a channel failing in several feeds is listed once and clears each feed once it loads', async () => {
  const app = createRefresh({ error: Object.assign(new Error('HTTP 500'), { status: 500 }) })
  app.getters.getActiveProfile.subscriptions = [{ id: 'UC0' }, { id: 'UC1' }]
  await app.refreshSubscriptionVideosFromRemote({ t: key => key })
  await app.refreshSubscriptionShortsFromRemote({ t: key => key })
  assert.deepEqual([...app.errors.keys()], ['UC0', 'UC1'])
  assert.deepEqual(Object.keys(app.errors.get('UC0')), ['videos', 'shorts'])
  assert.equal(app.toasts.length, 1, 'channels that already failed are not reported again')

  app.reconnect()
  await app.refreshSubscriptionVideosFromRemote({ t: key => key })
  assert.deepEqual(Object.keys(app.errors.get('UC0')), ['shorts'])
  await app.refreshSubscriptionShortsFromRemote({ t: key => key })
  assert.equal(app.errors.size, 0)
  // A background import can load a channel after it reported its failure
  app.notifyNewSubscriptionChannelErrors([{ feed: 'videos', channelId: 'UC0' }], key => key)
  assert.equal(app.toasts.length, 1, 'a channel that loaded again is not reported')
})

for (const shownChannels of ['all', 'all but one']) {
  test(`failures ${shownChannels === 'all' ? 'shown' : 'not all shown'} in an error box ${shownChannels === 'all' ? 'need no' : 'get a'} notification`, async () => {
    const app = createRefresh({ error: Object.assign(new Error('HTTP 500'), { status: 500 }) })
    // A box for a subscription group only lists the group's channels
    const unregister = app.registerShownSubscriptionErrorBox((feed, channelId) => (
      feed === 'shorts' && (shownChannels === 'all' || channelId !== 'UC5')
    ))
    await app.refresh({ t: key => key })
    unregister()
    assert.equal(app.errors.size, 20)
    assert.equal(app.toasts.length, shownChannels === 'all' ? 0 : 1)
    if (shownChannels !== 'all') {
      // The notification shows all channels when the selected group hides one
      Object.defineProperty(app.getters, 'getActiveFeedSubscriptions', { value: app.getters.getActiveProfile.subscriptions.filter(({ id }) => id !== 'UC5') })
      app.toasts[0][0].action()
      await settle()
      assert.deepEqual(app.writes.filter(write => write.key === 'selectSubscriptionGroup').map(write => write.value), [null])
      assert.equal(app.navigations.length, 1)
    }
  })
}

test('error notification switches to a hidden group when only that group shows the failed channel', async () => {
  const app = createRefresh({ error: Object.assign(new Error('HTTP 500'), { status: 500 }) })
  app.getters.getActiveProfile = { _id: 'all', subscriptions: [{ id: 'UC5' }] }
  app.getters.getSubscriptionGroupList = [{ id: 'hidden-group', name: 'Hidden', channelIds: ['UC5'], showInAll: false }]
  Object.defineProperty(app.getters, 'getActiveFeedSubscriptions', { value: [] })
  await app.refresh({ t: key => key })
  assert.equal(app.toasts.length, 1)
  app.toasts[0][0].action()
  await settle()
  assert.deepEqual(app.writes.filter(write => write.key === 'selectSubscriptionGroup').map(write => write.value), ['hidden-group'])
})

test('error notification ignores errors outside the active profile after a profile switch', async () => {
  const app = createRefresh({ error: Object.assign(new Error('HTTP 500'), { status: 500 }) })
  app.getters.getActiveProfile = { _id: 'all', subscriptions: [{ id: 'UC5' }, { id: 'UC6' }] }
  app.getters.getSubscriptionGroupList = [
    { id: 'hidden-a', name: 'Hidden A', channelIds: ['UC5'], showInAll: false },
    { id: 'hidden-b', name: 'Hidden B', channelIds: ['UC6'], showInAll: false }
  ]
  Object.defineProperty(app.getters, 'getActiveFeedSubscriptions', { value: [], configurable: true })
  await app.refresh({ t: key => key })
  assert.equal(app.toasts.length, 1)

  // Switching to a profile containing only UC6 selects UC6's group, not UC5's
  app.getters.getActiveProfile = { _id: 'other', subscriptions: [{ id: 'UC6' }] }
  app.toasts[0][0].action()
  await settle()
  assert.deepEqual(app.writes.filter(write => write.key === 'selectSubscriptionGroup').map(write => write.value), ['hidden-b'])

  // Switching to a profile containing neither channel leaves the group unchanged
  app.writes.length = 0
  app.getters.getActiveProfile = { _id: 'empty', subscriptions: [] }
  app.toasts[0][0].action()
  await settle()
  assert.deepEqual(app.writes.filter(write => write.key === 'selectSubscriptionGroup'), [])
})

test('failures of channels outside the active profile need no notification', async () => {
  const app = createRefresh({ error: Object.assign(new Error('HTTP 500'), { status: 500 }) })
  const profiles = [app.getters.getActiveProfile, { _id: 'other', subscriptions: [] }]
  app.getters.profileById = id => profiles.find(profile => profile._id === id)
  const refreshing = app.refresh({ t: key => key })
  // The user switches to a profile without these channels while the refresh runs
  app.getters.getActiveProfile = profiles[1]
  await refreshing
  assert.equal(app.errors.size, 20)
  assert.equal(app.toasts.length, 0)
})

test('retrying channels fetches only those channels in one refresh without counting as a feed refresh', async () => {
  const app = createRefresh({ error: Object.assign(new Error('HTTP 500'), { status: 500 }) })
  app.getters.getActiveProfile.subscriptions = [{ id: 'UC0' }, { id: 'UC1' }, { id: 'UC2' }]
  await app.refresh({ t: key => key })
  assert.equal(app.errors.size, 3)
  app.events.length = 0
  app.requests.length = 0
  app.reconnect()
  await app.retrySubscriptionChannels([{ id: 'UC1', feeds: ['shorts'] }, { id: 'UC2', feeds: ['shorts'] }], key => key)
  assert.ok(app.requests.some(url => url.includes('UC1')))
  assert.ok(app.requests.some(url => url.includes('UC2')))
  assert.ok(app.requests.every(url => !url.includes('UC0')), 'other channels are not fetched again')
  assert.deepEqual([...app.errors.keys()], ['UC0'])
  assert.deepEqual(app.events, ['finished'], 'a retry does not mark the feed as refreshed')
})

test('a channel retry cancelled between two feeds does not fetch the next one', async () => {
  // On Android, the cancellation can arrive while the first feed hands back the native refresh
  const app = createRefresh({ error: Object.assign(new Error('HTTP 500'), { status: 500 }), finishNative: async () => app.cancelSubscriptionRefresh() })
  app.getters.getActiveProfile.subscriptions = [{ id: 'UC0' }]
  await app.retrySubscriptionChannels([{ id: 'UC0', feeds: ['videos', 'shorts'] }], key => key)
  assert.deepEqual(app.events, ['finished'])
})

test('a background result fetched before a failure does not replace it', () => {
  const app = createRefresh()
  const error = reason => ({ reasons: [reason], trace: reason, unavailable: false })
  app.setSubscriptionChannelError('UC0', 'videos', error('HTTP 500'), 300)
  // Background results are imported later than they were fetched
  app.clearSubscriptionChannelErrors('UC0', ['videos'], 200)
  app.setSubscriptionChannelError('UC0', 'videos', error('HTTP 404'), 200)
  assert.deepEqual(app.errors.get('UC0').videos.reasons, ['HTTP 500'])
  app.clearSubscriptionChannelErrors('UC0', ['videos'], 300)
  assert.equal(app.errors.has('UC0'), false)
})

test('a failed channel ends the refresh only after the channels in flight finish', async () => {
  const slowWrite = Promise.withResolvers()
  const app = createRefresh({
    beforeWrite: async (key, value) => {
      if (value?.channelId === 'UC0') throw new Error('write failed')
      if (value?.channelId === 'UC1') await slowWrite.promise
    }
  })
  app.getters.getActiveProfile.subscriptions = [{ id: 'UC0' }, { id: 'UC1' }]
  app.reconnect()
  let settled = false
  const refresh = app.refresh({ t: key => key })
  refresh.catch(() => {}).finally(() => { settled = true })
  try {
    await settle()
    assert.equal(settled, false, 'a later refresh could otherwise receive this channel')
    assert.deepEqual(app.events, [])
    slowWrite.resolve()
    await assert.rejects(refresh, /write failed/)
    assert.equal(app.writes.at(-1).value.channelId, 'UC1')
    assert.deepEqual(app.events, ['finished'])
  } finally {
    slowWrite.resolve()
  }
})

test('a refresh that fails stops waiting for an IP block recovery without cancelling it', async () => {
  const recovery = Promise.withResolvers()
  const controller = new AbortController()
  let recovered = false
  recovery.promise.then(() => { recovered = true })
  const wait = waitUnlessAborted(recovery.promise, controller.signal)
  controller.abort()
  assert.equal(await wait, undefined)
  assert.equal(recovered, false)
  recovery.resolve('done')
  assert.equal(await waitUnlessAborted(recovery.promise, new AbortController().signal), 'done')
})

for (const type of ['ReelItem', 'ShortsLockupView']) {
  test(`Shorts playlist refresh preserves the channel byline for ${type}`, async () => {
    const channelId = 'UCshorts-channel'
    const common = { type }
    const short = type === 'ReelItem'
      ? { ...common, id: 'short-video', title: { text: 'A Short' }, views: { text: '123' }, thumbnails: [] }
      : { ...common, on_tap_endpoint: { payload: { videoId: 'short-video' } }, overlay_metadata: { primary_text: { text: 'A Short' } }, accessibility_text: 'A Short 123 views', thumbnail: [] }
    const app = createRefresh({ rssStatus: 404, playlistItems: [short] })
    app.getters.getActiveProfile.subscriptions = [{ id: channelId, name: 'Shorts channel' }]
    app.getters.getBackendFallback = false
    app.reconnect()
    await app.refresh({ t: key => key })
    assert.equal(app.errors.size, 0)
    const update = app.writes.find(write => write.key === 'updateSubscriptionShortsCacheByChannel')
    assert.equal(update.value.videos[0].videoId, 'short-video')
    assert.equal(update.value.videos[0].author, 'Shorts channel')
    assert.equal(update.value.videos[0].authorId, channelId)
    assert.equal(update.value.videos[0].isShort, true)
  })
}

test('Shorts playlist fallback dates new Shorts so they can be marked as new', async () => {
  const channelId = 'UCshorts-channel'
  const lockup = videoId => ({ type: 'ShortsLockupView', on_tap_endpoint: { payload: { videoId } }, overlay_metadata: { primary_text: { text: videoId } }, thumbnail: [] })
  const app = createRefresh({ rssStatus: 404, playlistItems: ['new-short', 'old-short', 'older-short'].map(lockup) })
  app.getters.getActiveProfile.subscriptions = [{ id: channelId, name: 'Shorts channel' }]
  app.getters.getShortsCache = {
    [channelId]: {
      timestamp: new Date('2026-09-06T00:00:00Z'),
      videos: [{ videoId: 'old-short', published: Date.parse('2026-09-01T00:00:00Z'), isNewInSubscriptionFeed: false }]
    }
  }
  app.getters.getBackendFallback = false
  app.reconnect()
  await app.refresh({ t: key => key })
  const { videos } = app.writes.find(write => write.key === 'updateSubscriptionShortsCacheByChannel').value
  assert.deepEqual(videos.map(video => [video.videoId, video.published, video.isNewInSubscriptionFeed]), [
    ['new-short', Date.parse('2026-09-06T12:00:00Z'), true],
    ['old-short', Date.parse('2026-09-01T00:00:00Z'), false]
  ])
  // Entries after the first cached one cannot be new, so they need no watch
  // page, and are dropped like the RSS feed omits them instead of saved undated.
  assert.deepEqual(app.requests.filter(url => url.includes('/watch?v=')), ['https://www.youtube.com/watch?v=new-short'])
})

test('a watch page rate limit stops Shorts date lookups for the rest of the refresh and its retry', async () => {
  const lockup = videoId => ({ type: 'ShortsLockupView', on_tap_endpoint: { payload: { videoId } }, overlay_metadata: { primary_text: { text: videoId } }, thumbnail: [] })
  const app = createRefresh({ rssStatus: 404, watchPageStatus: 429, playlistItems: [lockup('new-short')] })
  const channels = app.getters.getActiveProfile.subscriptions.length
  app.getters.getBackendFallback = false
  app.reconnect()
  await app.refresh({ t: key => key })
  // Only channels that started before the first answer asked, and none again
  const watchPages = app.requests.filter(url => url.includes('/watch?v=')).length
  assert.ok(watchPages > 0 && watchPages < channels, `${watchPages} watch pages for ${channels} channels`)
  assert.match(app.details, /Watch page returned HTTP 429/)
  assert.equal(app.writes.filter(write => write.key === 'updateSubscriptionShortsCacheByChannel').length, 0)
})

test('a failed Shorts date lookup keeps cached Shorts when the Invidious fallback has no playlist', async () => {
  const lockup = videoId => ({ type: 'ShortsLockupView', on_tap_endpoint: { payload: { videoId } }, overlay_metadata: { primary_text: { text: videoId } }, thumbnail: [] })
  const app = createRefresh({ rssStatus: 404, channelStatus: 200, shortPublishDate: null, playlistItems: ['new-short', 'old-short'].map(lockup) })
  app.getters.getActiveProfile.subscriptions = [{ id: 'UC-test' }]
  app.getters.getShortsCache = { 'UC-test': { timestamp: new Date(), videos: [{ videoId: 'old-short', published: Date.now() }] } }
  app.reconnect()
  await app.refresh({ t: key => key })
  assert.ok(app.requests.some(url => url.startsWith('https://invidious.example/feed/playlist/')))
  assert.equal(app.writes.filter(write => write.key === 'updateSubscriptionShortsCacheByChannel').length, 0)
})

for (const hasByline of [false, true]) {
  test(`Shorts playlist refresh handles PlaylistVideo with byline=${hasByline}`, async () => {
    const channelId = 'UCshorts-channel'
    const short = new YTNodes.PlaylistVideo({
      videoId: 'short-video',
      title: { simpleText: 'A Short', accessibility: { accessibilityData: { label: 'A Short' } } },
      thumbnail: { thumbnails: [] },
      lengthSeconds: '30',
      ...(hasByline
        ? {
            shortBylineText: {
              runs: [{
                text: 'Provided channel',
                navigationEndpoint: { browseEndpoint: { browseId: 'UCprovided-channel' } }
              }]
            }
          }
        : {})
    })
    const app = createRefresh({ rssStatus: 404, playlistItems: [short] })
    app.getters.getActiveProfile.subscriptions = [{ id: channelId, name: 'Shorts channel' }]
    app.getters.getBackendFallback = false
    app.reconnect()
    await app.refresh({ t: key => key })
    assert.equal(app.errors.size, 0)
    const update = app.writes.find(write => write.key === 'updateSubscriptionShortsCacheByChannel')
    assert.equal(update.value.videos[0].author, hasByline ? 'Provided channel' : 'Shorts channel')
    assert.equal(update.value.videos[0].authorId, hasByline ? 'UCprovided-channel' : channelId)
    assert.equal(update.value.videos[0].isShort, true)
  })
}

test('a desktop refresh whose channel pages fail requests at most eight feeds at once', async () => {
  let running = 0
  let peak = 0
  const app = createRefresh({
    desktop: true,
    feed: 'Videos',
    useRssFeeds: false,
    scraperError: new Error('Request failed with status code 403'),
    beforeRequest: async () => {
      peak = Math.max(peak, ++running)
      await new Promise(resolve => setTimeout(resolve, 5))
      running--
    }
  })
  app.getters.getShowScheduledLiveStreamsFirst = true
  app.getters.getActiveProfile.subscriptions = Array.from({ length: 60 }, (_, index) => ({ id: `UC${index}` }))
  app.reconnect()
  await app.refresh({ t: key => key })
  // YouTube answers larger bursts of feed requests with HTTP 429
  assert.equal(peak, 8)
  assert.equal(app.requests.length, 60)
  assert.equal(app.errors.size, 0)
})

test('a desktop refresh loads the whole batch after its channel pages lost the connection', async () => {
  // The whole batch waits for its pages before the first one fails
  const app = createRefresh({ desktop: true, feed: 'Videos', useRssFeeds: false, beforeRequest: settle })
  app.getters.getBackendFallback = false
  app.getters.getActiveProfile.subscriptions = Array.from({ length: 60 }, (_, index) => ({ id: `UC${index}` }))
  const refresh = app.refresh({ t: key => key })
  try {
    await settle()
    await settle()
    assert.equal(new Set(app.requests).size, 60)
    app.reconnect()
    await refresh
    assert.equal(app.writes.filter(({ key }) => key === 'updateSubscriptionVideosCacheByChannel').length, 60)
    assert.equal(app.errors.size, 0)
  } finally {
    app.cancelSubscriptionRefresh()
  }
})

test('a desktop refresh stops contacting Invidious once the user switches to the local API', async () => {
  const servers = { Invidious: 0, YouTube: 0 }
  const app = createRefresh({ desktop: true, feed: 'Videos', backend: 'invidious', useRssFeeds: false, fallbackWorks: true, beforeRequest: settle })
  app.getters.getBackendFallback = false
  app.getters.getActiveProfile.subscriptions = Array.from({ length: 40 }, (_, index) => ({ id: `UC${index}` }))
  app.reconnect()
  const refresh = app.refresh({ t: key => key })
  await new Promise(resolve => setTimeout(resolve, 10))
  servers.Invidious = app.requests.length
  app.getters.getBackendPreference = 'local'
  await refresh
  servers.YouTube = app.fallbackRequests.length
  assert.equal(app.requests.length, servers.Invidious, 'no channel starts on Invidious after the switch')
  assert.deepEqual(servers, { Invidious: 8, YouTube: 32 })
})

test('a refresh pauses between batches only for requests that YouTube limits, and before it retries failed channels', async () => {
  const refreshInBatches = async options => {
    const pauses = []
    const app = createRefresh({
      feed: 'Videos',
      startTimer: (callback, ms) => {
        // The pause of a batch grows with its channels, up to 2 seconds for 80
        const isPause = ms >= 1000 && ms <= 2000
        if (isPause) pauses.push(ms)
        return setTimeout(callback, isPause ? 0 : ms)
      },
      ...options
    })
    app.getters.getShowScheduledLiveStreamsFirst = true
    app.getters.getActiveProfile.subscriptions = Array.from({ length: 200 }, (_, index) => ({ id: `UC${index}` }))
    app.reconnect()
    await app.refresh({ t: key => key })
    return pauses
  }
  assert.deepEqual(await refreshInBatches({ useRssFeeds: false }), [])
  assert.deepEqual(await refreshInBatches({ useRssFeeds: true }), [2000, 2000])
  // The channel pages load after the RSS feeds failed
  assert.deepEqual(await refreshInBatches({ useRssFeeds: true, rssStatus: 404 }), [2000, 2000])
  // Every source fails, so the last 40 channels count too
  assert.deepEqual(await refreshInBatches({ useRssFeeds: false, scraperError: new Error('Request failed with status code 500'), rssStatus: 500 }), [2000, 2000, 1000, 2000, 2000])
})
