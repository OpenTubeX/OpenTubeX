import assert from 'node:assert/strict'
import test from 'node:test'
import { Misc, YTNodes } from 'youtubei.js'

import { isOriginalLocalText } from '../../src/renderer/helpers/api/local-feed-parsers.js'
import { loadModule } from '../helpers/load-module.mjs'
import { loadLocalVideo, parseLocalTextRuns } from '../helpers/watch-local-load.mjs'
import { loadWatch } from '../helpers/watch.mjs'

const { methods: { getPaidContentMessage, getRegionRestrictedMessage, setNonRetryablePlaybackError } } = await loadWatch()

async function loadMetadata(info, avoidTranslation = 'disabled', options = {}) {
  info.streaming_data = { formats: [], adaptive_formats: [{ url: 'https://example.com/video' }], hls_manifest_url: 'manifest' }
  const { watch, errors } = await loadLocalVideo(info, { ...options, avoidTranslation })
  assert.deepEqual(errors, options.expectedErrors ?? [])
  assert.equal(watch.errorMessage, options.expectedErrorMessage)
  assert.equal(watch.isLoading, false)
  assert.equal(watch.manifestSrc, options.expectedErrorMessage ? undefined : 'manifest')
  return watch
}

for (const [windowWidth, boards] of [[1000, []], [375, [{ thumbnail_height: 180 }]]]) {
  test(`loads video streams when no usable storyboard remains at ${windowWidth}px`, async () => {
    const watch = await loadMetadata({
      playability_status: { status: 'OK' },
      basic_info: { title: 'Ready video', duration: 42 },
      page: [],
      storyboards: { type: 'PlayerStoryboardSpec', boards },
    }, 'disabled', { windowWidth })
    assert.equal(watch.videoTitle, 'Ready video')
    assert.equal(watch.manifestSrc, 'manifest')
    assert.equal(watch.videoStoryboardSrc, undefined)
  })
}

for (const [status, errorScreen] of [
  ['UNPLAYABLE', { subreason: null }],
  ['LOGIN_REQUIRED', { subreason: { text: 'More details' } }],
  // YouTube's current error screen has the details in its description
  ['UNPLAYABLE', { content: { title: { text: 'Video unavailable' }, description: { text: 'More details' } } }],
]) {
  const hasDetails = errorScreen.subreason?.text || errorScreen.content?.description?.text
  test(`formats ${status} errors with error screen ${JSON.stringify(errorScreen)}`, async () => {
    await loadMetadata({
      playability_status: { status, reason: 'Video unavailable', error_screen: errorScreen },
      basic_info: { title: 'Unavailable video', duration: 42 },
      page: [],
    }, 'disabled', {
      watch: { isYtDlpPlaybackRequested: () => false },
      expectedErrorMessage: `[${status}] Video unavailable${hasDetails ? ': More details' : ''}`,
    })
  })
}

for (const [availableCountries, expectedErrorMessage] of [
  [['FR', 'BE'], 'Video.RegionRestrictedAvailableIn:France and Belgium'],
  [[], 'Video.RegionRestricted'],
]) {
  test(`explains a region block with ${availableCountries.length} available countries`, async () => {
    await loadMetadata({
      playability_status: { status: 'UNPLAYABLE', reason: 'Video unavailable', error_screen: { content: { description: { text: 'Not available in your country' } } } },
      basic_info: { title: 'Blocked video', duration: 42 },
      page: [],
    }, 'disabled', {
      videoInfo: { isRegionRestricted: true, availableCountries },
      watch: {
        isYtDlpPlaybackRequested: () => false,
        currentLocale: 'en-US',
        getRegionRestrictedMessage,
      },
      t: (key, values) => values ? `${key}:${values.countries}` : key,
      expectedErrorMessage,
    })
  })
}

for (const [paidContent, availableCountries, expectedErrorMessage] of [
  ['offered', ['DE'], 'Video.PaidContent'],
  ['not-offered', ['FR'], 'Video.PaidContentAvailableIn:France'],
  ['not-offered', [], 'Video.PaidContentRegionRestricted'],
  // Without YouTube's English reason, only the countries are known
  ['unknown', ['FR'], 'Video.PaidContentAvailableIn:France'],
  ['unknown', [], 'Video.PaidContent'],
]) {
  test(`explains a paid video that is ${paidContent} with ${availableCountries.length} available countries`, async () => {
    const watch = await loadMetadata({
      playability_status: { status: 'UNPLAYABLE', reason: 'Video unavailable', error_screen: { content: { description: { text: 'This video is not available' } } } },
      basic_info: { title: 'Paid video', duration: 42 },
      page: [],
      // A paid video's trailer can be age-restricted, which isn't why the video can't play
      has_trailer: true,
      getTrailerInfo: () => null,
    }, 'disabled', {
      videoInfo: { paidContent, availableCountries, isAgeRestricted: true },
      watch: {
        isYtDlpPlaybackRequested: () => false,
        currentLocale: 'en-US',
        getRegionRestrictedMessage,
        getPaidContentMessage,
        setNonRetryablePlaybackError,
      },
      // Other backends can't play it either, and would replace the explanation with their own error
      backendFallback: true,
      getVideoInformationInvidious: () => assert.fail('Paid videos must not fall back to Invidious'),
      t: (key, values) => values ? `${key}:${values.countries}` : key,
      expectedErrorMessage,
    })
    // yt-dlp can't play it either, and playlists move on as from a private video
    assert.equal(watch.nonRetryablePlaybackError, 'paid')
    assert.equal(watch.skipUnavailablePlaylistVideo, true)
  })
}

test('says that only the trailer of a paid video plays, and leaves it to the built-in player', async () => {
  let ytDlpRequested = false
  const watch = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Paid video', duration: 90 },
    page: [],
  }, 'disabled', {
    videoInfo: { paidTrailer: 'not-offered', availableCountries: ['FR'] },
    watch: {
      isYtDlpPlaybackRequested: () => true,
      currentLocale: 'en-US',
      getRegionRestrictedMessage,
      getPaidContentMessage,
      // The computed property
      get isPaidTrailer() { return this.paidTrailerMessage !== null },
    },
    applyYtDlpPlaybackSource: () => { ytDlpRequested = true },
    t: (key, values) => values ? `${key}:${values.countries}` : key,
  })
  assert.equal(watch.paidTrailerMessage, 'Video.PaidContentAvailableIn:France')
  // yt-dlp would request the paid video, which it can't play either
  assert.equal(ytDlpRequested, false)
  assert.equal(watch.manifestSrc, 'manifest')
})

for (const [name, videoInfo] of [['a paid video', { paidContent: 'offered', availableCountries: [] }], ['an unplayable video', {}]]) {
  test(`plays the download of ${name} instead of showing YouTube's refusal`, async () => {
    await loadMetadata({
      playability_status: { status: 'UNPLAYABLE', reason: 'Video unavailable' },
      basic_info: { title: 'Downloaded video', duration: 42 },
      page: [],
    }, 'disabled', {
      videoInfo,
      watch: { isYtDlpPlaybackRequested: () => false, setNonRetryablePlaybackError },
      finishDownloadedPlaybackWithoutMetadata () {
        Object.assign(this, { errorMessage: null, manifestSrc: 'manifest', isLoading: false })
        this.updateTitle()
        return true
      },
      expectedErrorMessage: null,
    })
  })
}

test('removes the skeleton before community chapters finish loading', async () => {
  const watch = {}
  const { promise: chapters, resolve: finishChapters } = Promise.withResolvers()
  const loading = loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Ready video', duration: 42 },
    page: [],
  }, 'disabled', { watch, getSponsorBlockCommunityChapters: () => chapters })
  await new Promise(resolve => setImmediate(resolve))
  try {
    assert.equal(watch.isLoading, false, 'Optional chapters must not keep the video skeleton visible')
    assert.equal(watch.manifestSrc, 'manifest')
  } finally {
    finishChapters([])
    await loading
  }
})

test('loads popularity independently of hidden chapters', async () => {
  const heatmap = new YTNodes.MacroMarkersListEntity({
    markersList: {
      markerType: 'MARKER_TYPE_HEATMAP',
      markers: [{
        startMillis: '1000', durationMillis: '1000', intensityScoreNormalized: 1
      }]
    }
  }).toHeatmap()
  const watch = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Ready video', duration: 42, is_live: false, is_live_content: false },
    page: [],
    heat_map: heatmap
  }, 'disabled', { watch: { hideChapters: true } })
  assert.deepEqual(watch.videoPopularity, [{ startSeconds: 1, endSeconds: 2, intensity: 1 }])
})

for (const change of ['none', 'navigation', 'reload', 'hide chapters']) {
  test(`handles late community chapters after ${change}`, async () => {
    const { promise: chapters, resolve: finishChapters } = Promise.withResolvers()
    const watch = await loadMetadata({
      playability_status: { status: 'OK' },
      basic_info: { title: 'Ready video', duration: 42 },
      page: [],
    }, 'disabled', { getSponsorBlockCommunityChapters: () => chapters })
    const generation = watch.videoLoadGeneration
    watch.isCurrentVideoLoad = candidate => candidate === watch.videoLoadGeneration
    if (change === 'navigation') watch.isCurrentVideoLoad = () => false
    if (change === 'reload') watch.videoLoadGeneration++
    if (change === 'hide chapters') watch.hideChapters = true
    const result = [{ title: 'Community chapter', startSeconds: 0, endSeconds: 42 }]
    finishChapters(result)
    // The request waits for playback to start, which these loads report at once
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(watch.videoChapters, change === 'none' ? result : [])
    assert.equal(watch.isLoading, false)
    assert.equal(watch.videoLoadGeneration, generation + (change === 'reload' ? 1 : 0))
  })
}

for (const change of ['none', 'navigation', 'reload']) {
  test(`handles late promotion details after ${change}`, async () => {
    const { promise: paidPromotionPromise, resolve: finishPromotion } = Promise.withResolvers()
    const watch = await loadMetadata({
      playability_status: { status: 'OK' },
      basic_info: { title: 'Ready video', duration: 42 },
      page: [],
    }, 'disabled', { paidPromotionPromise })
    assert.equal(watch.hasPaidPromotion, false)
    const generation = watch.videoLoadGeneration
    watch.isCurrentVideoLoad = candidate => candidate === generation && watch.videoLoadGeneration === generation
    if (change === 'navigation') watch.isCurrentVideoLoad = () => false
    if (change === 'reload') watch.videoLoadGeneration++
    finishPromotion(60000)
    await paidPromotionPromise
    assert.equal(watch.hasPaidPromotion, change === 'none')
    assert.equal(watch.paidPromotionDurationMs, change === 'none' ? 60000 : 10000)
  })
}

for (const response of [[], [{ title: 'Stale community chapter', startSeconds: 0, endSeconds: 42 }]]) {
  test(`preserves fallback chapters after a failed local manifest and ${response.length ? 'nonempty' : 'empty'} late community response`, async () => {
    const { promise: chapters, resolve: finishChapters } = Promise.withResolvers()
    const fallbackChapters = [{ title: 'Fallback chapter', startSeconds: 0, endSeconds: 42 }]
    const watch = await loadMetadata({
      playability_status: { status: 'OK' }, basic_info: { title: 'Ready video', duration: 42 }, page: [],
    }, 'disabled', {
      backendFallback: true,
      expectedErrors: ['Error: Manifest failed'],
      getSponsorBlockCommunityChapters: () => chapters,
      createLocalDashManifest: async () => { throw new Error('Manifest failed') },
      getVideoInformationInvidious(generation) {
        assert.equal(generation, this.videoLoadGeneration, 'Backend fallback shares the video generation')
        this.videoChapters = fallbackChapters
        this.manifestSrc = 'manifest'
        this.isLoading = false
        this.updateTitle()
      },
    })
    finishChapters(response)
    await chapters
    assert.deepEqual(watch.videoChapters, fallbackChapters)
  })
}

test('loads player metadata without watch-page panels', async () => {
  const watch = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: ' Video title ', channel_id: 'channel', author: 'Author', duration: 42 },
    page: [],
  })
  assert.equal(watch.videoTitle, 'Video title')
  assert.equal(watch.hasResolvedVideoTitle, true)
  assert.equal(watch.videoViewCount, null)
  assert.equal(watch.channelId, 'channel')
  assert.equal(watch.channelName, 'Author')
  assert.equal(watch.channelThumbnail, '')
  assert.equal(watch.channelSubscriptionCountText, '')
  assert.equal(watch.license, undefined)
  assert.equal(watch.videoLengthSeconds, 42)
})

for (const secondary of [{}, { owner: {} }, { owner: { author: {} } }]) {
  test(`loads partial watch-page panels ${JSON.stringify(secondary)}`, async () => {
    const watch = await loadMetadata({
      playability_status: { status: 'OK' },
      basic_info: {},
      page: [],
      primary_info: { title: { text: 'Localized title' }, view_count: { text: '1,234 views' } },
      secondary_info: secondary,
    })
    assert.equal(watch.videoTitle, 'Localized title')
    assert.equal(watch.videoViewCount, 1234)
    assert.equal(watch.channelId, '')
    assert.equal(watch.channelName, '')
    assert.equal(watch.channelSubscriptionCountText, '')
  })
}

test('preserves complete watch-page metadata and a zero player view count', async () => {
  const watch = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Original', view_count: 0 },
    page: [],
    primary_info: { title: { text: 'Localized' }, view_count: { text: '123 views' }, badges: [{ label: 'AI' }] },
    secondary_info: {
      metadata: { rows: [{ title: { text: 'License' }, contents: [{ text: 'Creative Commons' }] }] },
      description: { text: 'Description' },
      owner: {
        author: { id: 'channel', name: 'Author', best_thumbnail: { url: 'avatar' } },
        subscriber_count: { isEmpty: () => false, text: '42' },
      },
    },
  })
  assert.equal(watch.videoTitle, 'Localized')
  assert.equal(watch.videoViewCount, 0)
  assert.equal(watch.license, 'Creative Commons')
  assert.equal(watch.channelId, 'channel')
  assert.equal(watch.channelName, 'Author')
  assert.equal(watch.channelThumbnail, 'avatar')
  assert.equal(watch.channelSubscriptionCountText, '42')
  assert.equal(watch.hasAiGeneratedContent, true)
})

// Synthetic metadata for a response with a description panel but no main watch panels.
function descriptionPanel() {
  return new YTNodes.StructuredDescriptionContent({
    items: [
      {
        videoDescriptionHeaderRenderer: {
          title: { simpleText: 'Description-panel title' },
          channel: { simpleText: 'Example Channel' },
          views: { simpleText: '42 views' },
          publishDate: { simpleText: 'Jan 2, 2025' },
          channelNavigationEndpoint: { browseEndpoint: { browseId: 'UC_TEST_CHANNEL' } },
          channelThumbnail: { thumbnails: [{ url: 'avatar', width: 88, height: 88 }] },
        }
      },
      {
        videoDescriptionInfocardsSectionRenderer: {
          sectionTitle: { simpleText: 'Example Channel' },
          sectionSubtitle: { simpleText: '123 subscribers' },
        }
      },
      {
        expandableVideoDescriptionBodyRenderer: {
          attributedDescriptionBodyText: { content: 'Localized description' },
        }
      },
    ]
  })
}

test('recovers metadata from the structured description when watch panels are absent', async () => {
  const content = descriptionPanel()
  const watch = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: {},
    page: [{}, { engagement_panels: [{ panel_identifier: 'engagement-panel-structured-description', content }] }],
  })
  assert.equal(watch.videoTitle, 'Description-panel title')
  assert.equal(watch.videoViewCount, 42)
  assert.equal(watch.channelName, 'Example Channel')
  assert.equal(watch.channelId, 'UC_TEST_CHANNEL')
  assert.equal(watch.channelThumbnail, 'avatar')
  assert.equal(watch.channelSubscriptionCountText, '123')
  assert.equal(watch.videoDescription, 'Localized description')
  assert.equal(watch.videoPublished, Date.parse('Jan 2, 2025'))
})

test('keeps player metadata when the description panel has no title or description', async () => {
  const content = descriptionPanel()
  content.items[0].title = { text: undefined }
  content.items[2].attributed_description_body_text = undefined
  const watch = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Player title', short_description: '', view_count: 42 },
    page: [{}, { engagement_panels: [{ panel_identifier: 'engagement-panel-structured-description', content }] }],
  })
  assert.equal(watch.videoTitle, 'Player title')
  assert.equal(watch.videoDescription, '')
  assert.equal(watch.channelThumbnail, 'avatar')
  assert.equal(watch.channelSubscriptionCountText, '123')
})

test('honors the original-language preference with description-panel metadata', async () => {
  const content = descriptionPanel()
  const watch = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Original title', short_description: 'Original description', view_count: 0 },
    page: [{}, { engagement_panels: [{ panel_identifier: 'engagement-panel-structured-description', content }] }],
  }, 'enabled')
  assert.equal(watch.videoTitle, 'Original title')
  assert.equal(watch.videoDescription, 'Original description')
  assert.equal(watch.videoViewCount, 0)
  assert.equal(watch.channelSubscriptionCountText, '123')

  // Original text in a language the user doesn't read keeps YouTube's translation
  const translated = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Original title', short_description: 'Original description', view_count: 0 },
    page: [{}, { engagement_panels: [{ panel_identifier: 'engagement-panel-structured-description', content: descriptionPanel() }] }],
  }, 'enabled', { showsOriginalText: async () => false })
  assert.equal(translated.videoTitle, 'Description-panel title')
  assert.equal(translated.videoDescription, 'Localized description')
})

test('keeps link titles and icons of an untranslated description with the original-language preference', async () => {
  const content = descriptionPanel()
  const link = '   • Linked video  '
  content.items[2].attributed_description_body_text = Misc.Text.fromAttributed({
    content: `Watch ${link} next`,
    commandRuns: [{
      startIndex: 6,
      length: link.length,
      onTap: { innertubeCommand: { commandMetadata: { webCommandMetadata: { url: '/watch?v=AAAAAAAAAAA', webPageType: 'WEB_PAGE_TYPE_WATCH' } }, watchEndpoint: { videoId: 'AAAAAAAAAAA' } } }
    }],
    attachmentRuns: [{
      startIndex: 9,
      length: 0,
      element: { type: { imageType: { image: { sources: [{ url: 'https://www.gstatic.com/youtube/img/watch/yt_favicon_ringo2.png' }] } } } }
    }]
  })
  const watch = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Original title', short_description: 'Watch https://youtu.be/AAAAAAAAAAA next', view_count: 0 },
    page: [{}, { engagement_panels: [{ panel_identifier: 'engagement-panel-structured-description', content }] }],
  }, 'entire_app')
  assert.equal(watch.videoDescription, 'Watch <a href="https://www.youtube.com/watch?v=AAAAAAAAAAA" data-link-icon="youtube">Linked video</a> next')

  // A translated description can drop links, so the original runs come from a request in the video's language
  const translatedContent = descriptionPanel()
  translatedContent.items[2].attributed_description_body_text = Misc.Text.fromAttributed({ content: 'Schau  weiter' })
  const { promise: originalRequest, resolve: resolveOriginal } = Promise.withResolvers()
  const translated = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Original title', short_description: 'Watch https://youtu.be/AAAAAAAAAAA next', view_count: 0 },
    page: [{}, { engagement_panels: [{ panel_identifier: 'engagement-panel-structured-description', content: translatedContent }] }],
  }, 'entire_app', {
    getOriginalVideoLanguage: () => 'de',
    getLocalVideoDescription: (id, language) => {
      assert.deepEqual([id, language], ['testVideo01', 'de'])
      return originalRequest
    }
  })
  assert.equal(translated.videoDescription, 'Watch https://youtu.be/AAAAAAAAAAA next')
  resolveOriginal(content.items[2].attributed_description_body_text)
  await originalRequest
  await new Promise(setImmediate)
  assert.equal(translated.videoDescription, watch.videoDescription)
  assert.equal(translated.videoMetadataTexts.descriptionHtml, watch.videoDescription)
})

test('retrieves a missing title from oEmbed', async () => {
  let calls = 0
  const watch = await loadMetadata({ playability_status: { status: 'OK' }, basic_info: {}, page: [] }, 'disabled', {
    getOembedTitle: async id => { assert.equal(id, 'testVideo01'); calls++; return 'Recovered title' },
  })
  assert.equal(calls, 1)
  assert.equal(watch.videoTitle, 'Recovered title')
  assert.equal(watch.hasResolvedVideoTitle, true)
})

for (const state of ['cached', 'in flight']) {
  test(`reuses the ${state} original-language title request`, async () => {
    let requests = 0
    const { promise: response, resolve: respond } = Promise.withResolvers()
    const { getOembedTitle } = await loadModule('src/renderer/helpers/utils.js', {
      fetch() {
        requests++
        return response
      },
    }, { shallow: true, modules: { './api/sharedRequest': await loadModule('src/renderer/helpers/api/sharedRequest.js') } })
    // The video list starts this lookup for the original-language preference.
    const listTitle = getOembedTitle('testVideo01')
    const finish = () => respond({ ok: true, status: 200, json: async () => ({ title: 'Original title' }) })
    if (state === 'cached') { finish(); await listTitle }
    const watch = await loadMetadata({ playability_status: { status: 'OK' }, basic_info: {}, page: [] }, 'entire_app', { getOembedTitle })
    assert.equal(watch.isLoading, false)
    if (state === 'in flight') finish()
    await listTitle
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(requests, 1)
    assert.equal(watch.videoTitle, 'Original title')
  })
}

for (const change of ['none', 'navigation']) {
  test(`handles a music lookup that ends after the video started after ${change}`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const lookup = Promise.withResolvers()
    const watch = await loadMetadata({
      playability_status: { status: 'OK' },
      basic_info: { title: 'Ready video', duration: 42 },
      page: [],
    }, 'disabled', {
      loadIsMusicGenre: () => {
        setImmediate(() => t.mock.timers.tick(1000))
        return lookup.promise
      },
    })
    assert.equal(watch.videoGenreIsMusic, false)
    if (change === 'navigation') watch.isCurrentVideoLoad = () => false
    lookup.resolve(true)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(watch.videoGenreIsMusic, change === 'none')
  })
}

for (const change of ['navigation', 'another title source']) {
  test(`ignores a late oEmbed title after ${change}`, async () => {
    const { promise: title, resolve: respond } = Promise.withResolvers()
    const watch = await loadMetadata({ playability_status: { status: 'OK' }, basic_info: {}, page: [] }, 'disabled', {
      getOembedTitle: () => title,
    })
    if (change === 'navigation') watch.isCurrentVideoLoad = () => false
    else { watch.videoTitle = 'Other title'; watch.hasResolvedVideoTitle = true }
    respond('Late title')
    await title
    assert.equal(watch.videoTitle, change === 'navigation' ? '' : 'Other title')
  })
}

test('uses description-panel text when parsed main-panel text is empty', async () => {
  const content = descriptionPanel()
  const watch = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: {},
    secondary_info: new YTNodes.VideoSecondaryInfo({ owner: { videoOwnerRenderer: {} } }),
    primary_info: new YTNodes.VideoPrimaryInfo({}),
    page: [{}, { engagement_panels: [{ panel_identifier: 'engagement-panel-structured-description', content }] }],
  })
  assert.equal(watch.videoDescription, 'Localized description')
  assert.equal(watch.channelName, 'Example Channel')
  assert.equal(watch.channelId, 'UC_TEST_CHANNEL')
  assert.equal(watch.channelSubscriptionCountText, '123')
  assert.equal(watch.videoPublished, Date.parse('Jan 2, 2025'))
})

for (const [text, expected] of [['No views', 0], ['1.2K views', 1200], ['Views unavailable', null]]) {
  test(`parses description-panel view count ${text}`, async () => {
    const content = descriptionPanel()
    content.items[0].views.text = text
    const watch = await loadMetadata({
      playability_status: { status: 'OK' },
      basic_info: {},
      page: [{}, { engagement_panels: [{ panel_identifier: 'engagement-panel-structured-description', content }] }],
    })
    assert.equal(watch.videoViewCount, expected)
  })
}

test('uses a parsed title header before requesting oEmbed', async () => {
  const content = descriptionPanel()
  content.items[0].title = { text: undefined }
  // The parser-panel fix retains this existing node class in structured descriptions.
  content.items.unshift(new YTNodes.VideoTitleHeaderView({ videoTitle: { content: 'Header title' } }))
  const watch = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: {},
    page: [{}, { engagement_panels: [{ panel_identifier: 'engagement-panel-structured-description', content }] }],
  }, 'disabled', { getOembedTitle: () => assert.fail('Title already available') })
  assert.equal(watch.videoTitle, 'Header title')
})

test('tolerates a loading placeholder in the description panel', async () => {
  const watch = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Player title' },
    page: [{}, { engagement_panels: [{ panel_identifier: 'engagement-panel-structured-description', content: { type: 'ContentLoading', use_spinner: true } }] }],
  })
  assert.equal(watch.videoTitle, 'Player title')
})

test('tolerates omitted raw description-header fields after parsing', async () => {
  const content = new YTNodes.StructuredDescriptionContent({ items: [{ videoDescriptionHeaderRenderer: {} }] })
  const watch = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Player title' },
    page: [{}, { engagement_panels: [{ panel_identifier: 'engagement-panel-structured-description', content }] }],
  }, 'disabled', { hideVideoLikesAndDislikes: false })
  assert.equal(watch.videoTitle, 'Player title')
  assert.equal(watch.videoViewCount, null)
  assert.equal(watch.channelThumbnail, '')
  assert.equal(watch.videoPublished, 0)
})

test('extracts plain-text chapters', async () => {
  const content = descriptionPanel()
  content.items[2] = new YTNodes.ExpandableVideoDescriptionBody({
    attributedDescriptionBodyText: { content: '0:00 Intro & setup\n0:10 Main topic' },
  })
  const watch = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { short_description: '' },
    page: [{}, { engagement_panels: [{ panel_identifier: 'engagement-panel-structured-description', content }] }],
  }, 'disabled')
  assert.deepEqual(watch.videoChapters.map(chapter => chapter.title), ['Intro & setup', 'Main topic'])

  // Avoiding translations reads the original description, which keeps the formatting markers
  const formatted = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { short_description: '**0:00** Intro\n*0:10:* 2 * 3 * 4\n__0:20__ - **Bold title**\n_0:30 snake_case and *stars*_\n0:40 Plain *\n**_0:50_** https://example.com/_user_/video\n**1:00**-**1:10** - Range\n1:10:__Title__' },
    page: [{}],
  }, 'watch_only')
  assert.deepEqual(formatted.videoChapters.map(({ startSeconds, title }) => [startSeconds, title]), [
    [0, 'Intro'], [10, '2 * 3 * 4'], [20, 'Bold title'], [30, 'snake_case and *stars*'], [40, 'Plain *'],
    [50, 'https://example.com/_user_/video'], [60, 'Range'], [70, 'Title']
  ])
})

test('keeps chapters without an original in the description when avoiding translations', async () => {
  const load = (markerKey, description) => {
    const value = { chapters: [{ title: { text: 'From YouTube' }, time_range_start_millis: 0, thumbnail: [] }] }
    const playerBar = { markers_map: [{ marker_key: markerKey, value }] }
    return loadMetadata({
      playability_status: { status: 'OK' },
      basic_info: { short_description: description },
      page: [{}],
      player_overlays: { decorated_player_bar: { player_bar: playerBar } },
    }, 'watch_only')
  }

  const automatic = await load('AUTO_CHAPTERS', 'No timestamps')
  assert.deepEqual(automatic.videoChapters.map(chapter => chapter.title), ['From YouTube'])
  assert.equal(automatic.videoChaptersKind, 'autoChapters')

  const translated = await load('DESCRIPTION_CHAPTERS', '0:00 Original')
  assert.deepEqual(translated.videoChapters.map(chapter => chapter.title), ['Original'])

  // YouTube can send a loading placeholder instead of the panel's list
  const loadingPanel = {
    panel_identifier: 'engagement-panel-macro-markers-auto-chapters',
    content: new YTNodes.ContentLoading({}),
  }
  const loading = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { short_description: '0:00 Original' },
    page: [{}, { engagement_panels: [loadingPanel] }],
  }, 'watch_only')
  assert.deepEqual(loading.videoChapters.map(chapter => chapter.title), ['Original'])
})

test('parses links that YouTube shows as an icon and a label', () => {
  const video = '   • Example video, part <1> & more...  '
  // YouTube cuts long titles off and separates their words with non-breaking spaces
  const truncatedVideo = '\u00A0\u00A0\u00A0•\u00A0Example\u00A0video\u00A0<2>\u00A0&\u00A0a\u00A0...\u00A0\u00A0'
  // The visible start also occurs in the accessibility label's description
  const describedVideo = '   • YouTube ...  '
  const mention = '   / @ExampleChannel  '
  const social = '  / example.profile  '
  const content = `Part 1: ${video}\nPart 2: ${truncatedVideo}\nPart 3: ${describedVideo}\nPlain: https://youtu.be/BBBBBBBBBBB\nBy ${mention}\nFollow ${social}`
  const command = (url, webPageType, endpoint) => ({
    innertubeCommand: { commandMetadata: { webCommandMetadata: { url, webPageType } }, ...endpoint }
  })
  const run = (text, onTap, length = text.length, accessibilityLabel) => ({
    startIndex: content.indexOf(text),
    length,
    onTap,
    ...(accessibilityLabel && { onTapOptions: { accessibilityInfo: { accessibilityLabel } } })
  })
  const icon = (text, url) => ({
    startIndex: content.indexOf(text) + 3,
    length: 0,
    element: { type: { imageType: { image: { sources: [{ url }] } } } }
  })
  const redirect = `https://www.youtube.com/redirect?event=video_description&q=${encodeURIComponent('https://www.instagram.com/example.profile?utm_source=example')}`
  const description = Misc.Text.fromAttributed({
    content,
    commandRuns: [
      run(video, command('/watch?v=AAAAAAAAAAA&t=5s', 'WEB_PAGE_TYPE_WATCH', { watchEndpoint: { videoId: 'AAAAAAAAAAA' } })),
      run(truncatedVideo, command('/watch?v=CCCCCCCCCCC', 'WEB_PAGE_TYPE_WATCH', { watchEndpoint: { videoId: 'CCCCCCCCCCC' } }),
        truncatedVideo.length, 'YouTube Channel Link: Example video <2> & a longer title | Part 2'),
      run(describedVideo, command('/watch?v=DDDDDDDDDDD', 'WEB_PAGE_TYPE_WATCH', { watchEndpoint: { videoId: 'DDDDDDDDDDD' } }),
        describedVideo.length, 'YouTube Channel Link: YouTube news and updates'),
      run('https', command('/watch?v=BBBBBBBBBBB', 'WEB_PAGE_TYPE_WATCH', { watchEndpoint: { videoId: 'BBBBBBBBBBB' } }), 28),
      run(mention, command('/@ExampleChannel', 'WEB_PAGE_TYPE_CHANNEL', { browseEndpoint: { browseId: 'UC_TEST_CHANNEL' } })),
      run(social, command(redirect, 'WEB_PAGE_TYPE_UNKNOWN', { urlEndpoint: { url: redirect } }))
    ],
    attachmentRuns: [
      icon(video, 'https://www.gstatic.com/youtube/img/watch/yt_favicon_ringo2.png'),
      icon(truncatedVideo, 'https://www.gstatic.com/youtube/img/watch/yt_favicon_ringo2.png'),
      icon(describedVideo, 'https://www.gstatic.com/youtube/img/watch/yt_favicon_ringo2.png'),
      icon(mention, 'https://www.gstatic.com/youtube/img/watch/yt_favicon.png'),
      icon(social, 'https://www.gstatic.com/youtube/img/watch/social_media/instagram_1x.png')
    ]
  })

  assert.equal(parseLocalTextRuns(description.runs), [
    'Part 1: <a href="https://www.youtube.com/watch?v=AAAAAAAAAAA&amp;t=5s" data-link-icon="youtube">Example video, part &lt;1&gt; &amp; more...</a>',
    'Part 2: <a href="https://www.youtube.com/watch?v=CCCCCCCCCCC" data-link-icon="youtube">Example video &lt;2&gt; &amp; a longer title | Part 2</a>',
    'Part 3: <a href="https://www.youtube.com/watch?v=DDDDDDDDDDD" data-link-icon="youtube">YouTube news and updates</a>',
    'Plain: https://www.youtube.com/watch?v=BBBBBBBBBBB',
    'By <a href="https://www.youtube.com/channel/UC_TEST_CHANNEL" data-link-icon="youtube">@ExampleChannel</a>',
    'Follow <a href="https://www.instagram.com/example.profile" data-link-icon="instagram">example.profile</a>'
  ].join('\n'))
})

test('recognizes original description text whose links show a label', () => {
  const text = value => ({ text: value })
  const link = { text: '   / example  ', endpoint: {} }
  assert.equal(isOriginalLocalText([text('See '), link, text('.')], 'See https://example.com.'), true)
  assert.equal(isOriginalLocalText([link], 'https://example.com'), true)
  assert.equal(isOriginalLocalText([link], 'Read the notes. https://example.com'), false)
  assert.equal(isOriginalLocalText([text('Siehe '), link], 'See https://example.com'), false)
  assert.equal(isOriginalLocalText([text('By '), text('Example'), text(':\nGet '), link], 'By *Example*:\n- Get https://example.com'), true)
  assert.equal(isOriginalLocalText([link, text(' | '), link, text("'s podcast")], "#first | #second's podcast"), true)
  assert.equal(isOriginalLocalText([link, text('\nExample: '), link], 'https://example.com/@ExampleClips\nExample: https://example.com/@Example'), true)
  const links = Array.from({ length: 30 }, () => [link, text(',')]).flat()
  assert.equal(isOriginalLocalText([...links, text('Übersetzt')], `${'https://example.com,'.repeat(30)}Original`), false)
})

test('preserves commentsDisabled until /next arrives', async () => {
  const withoutNext = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Video title' },
    page: [{}],
  }, 'disabled', {
    areLocalCommentsDisabled: () => false,
    watch: { commentsDisabled: true },
  })
  assert.equal(withoutNext.commentsDisabled, true)

  const withNext = await loadMetadata({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Video title' },
    page: [{}, {}],
  }, 'disabled', {
    areLocalCommentsDisabled: () => true,
    watch: { commentsDisabled: false },
  })
  assert.equal(withNext.commentsDisabled, true)
})
