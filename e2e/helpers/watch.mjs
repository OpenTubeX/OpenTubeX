import { readdir } from 'node:fs/promises'
import path from 'node:path'

import { expect } from '@playwright/test'

import { abortUnmockedRequest, attachOnFailure, repoRoot, setWindowSize, waitForBottomSheet } from './app.mjs'
import { commentTranslationResponse, decodeCommentTranslationAction, fixtureKey, fulfillSharedResource, isSharedResource, readFixture } from './innertube.mjs'
import { DEMO_MEDIA_DURATION_SECONDS, demoPlayerResponse, routeDemoMedia, routeIframeApi, routeWatchPageHtml, stubPoToken } from './media.mjs'
import { openMockedVideo } from './player.mjs'

export const emptyCommentsResponse = JSON.stringify({
  onResponseReceivedEndpoints: [
    {
      reloadContinuationItemsCommand: {
        targetId: 'comments-section',
        continuationItems: [
          { commentsHeaderRenderer: { countText: { simpleText: '0 Comments' } } }
        ]
      }
    },
    { reloadContinuationItemsCommand: { targetId: 'comments-section', continuationItems: [] } }
  ]
})

const watchFixtures = path.join(repoRoot, 'e2e', 'fixtures', 'innertube', 'watch')

// Recordings are keyed per test title, so the responses one mocked watch page
// needs are spread over several directories: the page itself in one, the
// comment pages in the others. The keys are content hashes, so pooling them is
// safe - a key only ever matches the request it was recorded for.
const fixtureDirs = [
  path.join(watchFixtures, 'shows-video-metadata'),
  path.join(watchFixtures, 'comments-load-on-request'),
  path.join(watchFixtures, 'edited-comments-carry-the-edited-badge')
]

/** The history entry the fixtures below belong to. */
export const watchHistoryEntry = {
  _id: 'jNQXAC9IVRw',
  videoId: 'jNQXAC9IVRw',
  title: 'Player error test video',
  author: 'Test Channel',
  authorId: 'UC-test-channel-id',
  published: Date.now() - 86_400_000,
  description: '',
  viewCount: 1234,
  lengthSeconds: 600,
  watchProgress: 10,
  isWatched: false,
  timeWatched: Date.now(),
  isLive: false,
  type: 'video'
}

function mutateFirstObject(body, mutate, errorMessage) {
  const response = JSON.parse(body)
  const pending = [response]
  let nextIndex = 0

  while (nextIndex < pending.length) {
    const value = pending[nextIndex++]
    if (!value || typeof value !== 'object') continue

    if (mutate(value)) {
      return Buffer.from(JSON.stringify(response))
    }

    pending.push(...Object.values(value))
  }

  throw new Error(errorMessage)
}

function addOwnerReplyMarker(body) {
  return mutateFirstObject(body, value => {
    const replies = value.commentThreadRenderer?.replies?.commentRepliesRenderer
    if (!replies) return false

    replies.viewRepliesCreatorThumbnail = {
      thumbnails: [{ url: 'https://images.test/channel-owner.png' }]
    }
    return true
  }, 'Unable to add an owner-reply marker to the comment fixture')
}

function markFirstReplyAsCreator(body) {
  return mutateFirstObject(body, value => {
    const payload = value.commentEntityPayload
    if (payload?.properties?.replyLevel > 0 && payload.author) {
      payload.author.isCreator = true
      return true
    }

    return false
  }, 'Unable to mark a reply as the video creator in the comment fixture')
}

/**
 * Serves replies in YouTube's older flat layout: one list per thread, in which
 * replies to replies follow their parents without nesting under them.
 */
function flattenReplies(body) {
  const json = JSON.parse(body)
  const flatten = items => items.flatMap(item => {
    const thread = item.commentThreadRenderer
    if (!thread) return [item]
    const replies = thread.replies?.commentRepliesRenderer?.subThreads ?? []
    // Replies to replies have no continuations of their own in this layout.
    return [thread.commentViewModel, ...flatten(replies.filter(reply => reply.commentThreadRenderer))]
  })
  for (const endpoint of json.onResponseReceivedEndpoints ?? []) {
    const action = endpoint.appendContinuationItemsAction
    if (action?.targetId?.startsWith('comment-replies-item-')) {
      action.continuationItems = flatten(action.continuationItems)
    }
  }
  return Buffer.from(JSON.stringify(json))
}

function addCommentTimestamp(body) {
  return mutateFirstObject(body, value => {
    const payload = value.commentEntityPayload
    if (payload?.properties?.replyLevel === 0 && payload.properties.content?.content) {
      payload.properties.content.content += ' Start at 0:05.'
      return true
    }

    return false
  }, 'Unable to add a timestamp to the comment fixture')
}

function blankCommentLikeCount(body) {
  return mutateFirstObject(body, value => {
    const payload = value.commentEntityPayload
    if (payload?.properties?.content?.content === "We're so honored that the first ever YouTube video was filmed here!") {
      payload.toolbar.likeCountNotliked = ' '
      payload.toolbar.likeCountA11y = '0 likes'
      return true
    }

    return false
  }, 'Unable to blank the comment like count in the fixture')
}

function markVerifiedOwner(body) {
  return mutateFirstObject(body, value => {
    if (!value.videoOwnerRenderer) return false

    value.videoOwnerRenderer.badges = [{
      metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED', icon: { iconType: 'CHECK_CIRCLE_THICK' }, tooltip: 'Verified' }
    }]
    return true
  }, 'Unable to verify the video owner in the watch fixture')
}

function markVerifiedCommentAuthors(body) {
  const response = JSON.parse(body)
  const authors = (response.frameworkUpdates?.entityBatchUpdate?.mutations ?? [])
    .map(mutation => mutation.payload?.commentEntityPayload)
    .filter(payload => payload?.properties?.replyLevel === 0 && payload.author)
    .map(payload => payload.author)
  if (authors[0]) authors[0].isVerified = true
  if (authors[1]) authors[1].isArtist = true
  return Buffer.from(JSON.stringify(response))
}

function addCommentImages(body, attachments) {
  const response = JSON.parse(body)
  const mutations = response.frameworkUpdates?.entityBatchUpdate?.mutations ?? []
  const surfaces = mutations.map(mutation => mutation.payload?.commentSurfaceEntityPayload).filter(Boolean)
  for (const [index, surface] of surfaces.slice(0, attachments.length).entries()) {
    surface.imageAttachmentViewModel = { commentImageAttachmentViewModel: attachments[index] }
  }
  const firstComment = mutations.find(mutation => mutation.payload?.commentEntityPayload)?.payload.commentEntityPayload
  if (surfaces.length && firstComment?.properties.replyLevel === 0) {
    firstComment.properties.content = { content: '' }
  }
  return Buffer.from(JSON.stringify(response))
}

/**
 * Serves mocked Innertube responses and, when the test fails, attaches what
 * each one sent next to what the page received. A `/player` response once
 * reached the app without its body although the mock had sent it, which only
 * the trace's network log showed.
 */
function recordServedInnertubeResponses() {
  const startedAt = Date.now()
  /** @type {{ atMs: number, endpoint: string, client?: string, status: number, sentBytes: number, request: import('@playwright/test').Request }[]} */
  const entries = []
  attachOnFailure(async testInfo => {
    const rows = await Promise.all(entries.map(async ({ request, ...entry }) => {
      const response = await request.response().catch(() => null)
      return {
        ...entry,
        contentLength: response?.headers()['content-length'],
        receivedBytes: await response?.body().then(body => body.length, error => error.message),
        failure: request.failure()?.errorText
      }
    }))
    await testInfo.attach('mocked innertube responses', { body: JSON.stringify(rows, null, 2), contentType: 'application/json' })
  })
  return {
    /**
     * @param {import('@playwright/test').Route} route
     * @param {number} status
     * @param {string | Buffer} body
     */
    fulfill(route, status, body) {
      const request = route.request()
      let client
      try {
        client = JSON.parse(request.postData() ?? '{}').context?.client?.clientName
      } catch {}
      entries.push({ atMs: Date.now() - startedAt, endpoint: new URL(request.url()).pathname, client, status, sentBytes: Buffer.byteLength(body), request })
      return route.fulfill({ status, contentType: 'application/json', body })
    }
  }
}

/**
 * Serves the watch page for `jNQXAC9IVRw` from the committed Innertube
 * fixtures, without any network access.
 *
 * The recorded player responses are unusable (expired stream URLs, and CI
 * recordings are usually bot checks), so the player response is synthesized:
 * either playable — backed by the local demo video, see media.mjs — or
 * explicitly unplayable, which mounts the Watch view without a real player
 * emitting errors of its own.
 *
 * @param {import('./app.mjs').ElectronAppFixture} app
 * @param {import('@playwright/test').Page} page
 * @param {object} [options]
 * @param {boolean} [options.playable] serve the demo video instead of an error
 * @param {boolean} [options.captionTranslations] include a translatable caption and target languages
 * @param {string} [options.captionCueSettings] append WebVTT settings to the test caption cue
 * @param {string | ((language: string) => string)} [options.captionText] replace the WebVTT test caption cue payload, optionally per caption language
 * @param {string[]|null} [options.captionVideoIds] limit captions to these video IDs
 * @param {boolean} [options.ownerReply] mark the first reply thread as containing a video-owner reply
 * @param {boolean} [options.creatorReply] mark the first loaded reply as written by the video creator
 * @param {{languageCode: string, name: string, kind?: 'asr', isTranslatable?: boolean}[]} [options.extraCaptionTracks] add caption tracks after the English one
 * @param {boolean} [options.commentTimestamp] add a timestamp to one top-level comment
 * @param {boolean} [options.flatReplies] serve replies in YouTube's older flat layout
 * @param {boolean} [options.blankCommentLikes] replace one comment's zero-like count with YouTube's whitespace representation
 * @param {object[]} [options.commentImages] add image attachments to comments and replies
 * @param {boolean} [options.verifiedAuthors] verify the video owner and the first top-level comment author, and mark the second as an official artist
 * @param {number[]|null} [options.popularity] replace replay intensities, or remove popularity metadata
 * @param {{label: string, description: string, attribution: string}[]} [options.contentDisclosures] include structured content disclosures
 * @param {object[]} [options.infoPanels] raw info panel renderers to show below the video
 * @param {string} [options.mediaUrl] serve the demo video's progressive format from this URL
 * @param {Record<string, number>} [options.loudnessDb] YouTube's loudness above its playback target, by video ID
 * @param {Record<string, string>} [options.channelIds] replace the channel ID, by video ID
 * @param {string[]} [options.upcomingVideoIds] serve these videos as scheduled live streams without a trailer
 * @param {string[]} [options.paidTrailerVideoIds] serve these videos as paid ones that YouTube offers, with a playable trailer
 * @param {{ title?: string, description?: string }} [options.originalTexts] the creator's title and description in the player response,
 * which makes the recorded `/next` ones YouTube's translation of them
 * @param {(response: object) => void} [options.editComments] changes the recorded comments and replies
 */
export async function mockWatchPage(app, page, {
  playable = false,
  captionTranslations = false,
  captionCueSettings = '',
  captionText = 'Original caption',
  captionVideoIds = null,
  extraCaptionTracks = [],
  ownerReply = false,
  creatorReply = false,
  commentTimestamp = false,
  flatReplies = false,
  blankCommentLikes = false,
  commentImages = [],
  verifiedAuthors = false,
  popularity,
  contentDisclosures,
  infoPanels,
  mediaUrl,
  loudnessDb = {},
  channelIds = {},
  upcomingVideoIds = [],
  paidTrailerVideoIds = [],
  originalTexts,
  editNext,
  editComments
} = {}) {
  const counters = new Map()
  const served = recordServedInnertubeResponses()
  const includeCaptions = captionTranslations || captionCueSettings !== '' ||
    captionText !== 'Original caption' || captionVideoIds !== null || extraCaptionTracks.length > 0

  await stubPoToken(app.electronApp)

  await page.route(/^https?:\/\//, abortUnmockedRequest)
  // A missing optional label is an HTTP 404, not a lost connection. Aborting
  // it would leave other SponsorBlock requests waiting for network recovery.
  await page.route('**/api/videoLabels/**', route => route.fulfill({ status: 404, body: '' }))
  await routeIframeApi(page)
  await routeWatchPageHtml(page)

  if (playable) {
    await routeDemoMedia(page)
  }

  if (includeCaptions) {
    await page.route('https://www.youtube.com/api/timedtext**', (route) => {
      const searchParams = new URL(route.request().url()).searchParams
      const format = searchParams.get('fmt')
      const body = format === 'srt'
        ? '1\n00:00:00,000 --> 00:00:05,000\nTranslated caption\n'
        : `WEBVTT\n\n00:00:00.000 --> 00:01:00.000 ${captionCueSettings}\n${typeof captionText === 'function' ? captionText(searchParams.get('lang')) : captionText}\n`
      const fulfill = () => route.fulfill({
        status: 200,
        contentType: format === 'srt' ? 'application/x-subrip' : 'text/vtt',
        body
      })
      return fulfill()
    })
  }

  await page.route(/^https?:\/\//, async (route, request) => {
    const url = request.url()

    if (url.includes('/img/desktop/unavailable/')) {
      return route.fulfill({ status: 200, contentType: 'image/png', body: '' })
    }

    if (isSharedResource(url)) return fulfillSharedResource(route)

    if (url.includes('/youtubei/v1/player')) {
      const videoId = JSON.parse(request.postData() ?? '{}').videoId ?? 'jNQXAC9IVRw'
      const json = demoPlayerResponse(videoId)
      if (mediaUrl) json.streamingData.formats[0].url = mediaUrl
      json.playerConfig.audioConfig.loudnessDb = loudnessDb[videoId] ?? 0
      if (channelIds[videoId]) json.videoDetails.channelId = channelIds[videoId]
      if (originalTexts?.title !== undefined) json.videoDetails.title = originalTexts.title
      if (originalTexts?.description !== undefined) json.videoDetails.shortDescription = originalTexts.description

      if (includeCaptions && (captionVideoIds === null || captionVideoIds.includes(videoId))) {
        const displayNames = new Intl.DisplayNames(['en'], { type: 'language' })
        const languageCodes = [
          'af', 'sq', 'am', 'ar', 'hy', 'as', 'ay', 'az', 'eu', 'be',
          'bn', 'bs', 'bg', 'my', 'ca', 'ceb', 'zh', 'co', 'hr', 'cs',
          'da', 'nl', 'dz', 'en', 'eo', 'et', 'ee', 'fo', 'fj', 'fil',
          'fi', 'fr', 'de'
        ]
        json.captions = {
          playerCaptionsTracklistRenderer: {
            captionTracks: [{
              baseUrl: `https://www.youtube.com/api/timedtext?v=${videoId}&lang=en`,
              name: { simpleText: captionTranslations ? 'English (auto-generated)' : 'English' },
              vssId: captionTranslations ? 'a.en' : '.en',
              languageCode: 'en',
              ...(captionTranslations ? { kind: 'asr' } : {}),
              isTranslatable: true
            }, ...extraCaptionTracks.map(({ languageCode, name, kind, isTranslatable = true }) => ({
              baseUrl: `https://www.youtube.com/api/timedtext?v=${videoId}&lang=${languageCode}`,
              name: { simpleText: name },
              vssId: `${kind === 'asr' ? 'a' : ''}.${languageCode}`,
              languageCode,
              ...(kind ? { kind } : {}),
              isTranslatable
            }))],
            translationLanguages: captionTranslations
              ? languageCodes.map(languageCode => ({
                  languageCode,
                  languageName: { simpleText: displayNames.of(languageCode) ?? languageCode }
                }))
              : []
          }
        }
      }

      if (!playable) {
        json.playabilityStatus = { status: 'UNPLAYABLE', reason: 'Video unavailable' }
        delete json.streamingData
      } else if (upcomingVideoIds.includes(videoId)) {
        json.playabilityStatus = { status: 'LIVE_STREAM_OFFLINE', reason: 'This live event will begin in 1 day.' }
        delete json.streamingData
        Object.assign(json.videoDetails, { isUpcoming: true, isLiveContent: true, lengthSeconds: '0' })
        json.microformat.playerMicroformatRenderer.liveBroadcastDetails = {
          isLiveNow: false,
          startTimestamp: new Date(Date.now() + 86_400_000).toISOString()
        }
      }
      if (playable && paidTrailerVideoIds.includes(videoId)) {
        // Where YouTube offers a paid video, its refusal carries the trailer
        json.playabilityStatus = {
          status: 'UNPLAYABLE',
          reason: 'This video requires payment to watch',
          errorScreen: { ypcTrailerRenderer: { unserializedPlayerResponse: demoPlayerResponse('trailer0001') } }
        }
        delete json.streamingData
        json.microformat.playerMicroformatRenderer.hasYpcMetadata = true
      }

      return served.fulfill(route, 200, JSON.stringify(json))
    }

    if (url.includes('/youtubei/v1/')) {
      const key = fixtureKey(url, request.postData())
      // Repeated identical requests (comment continuations) are served in the
      // order they were recorded.
      const index = counters.get(key) ?? 0
      counters.set(key, index + 1)

      let body = null
      for (const dir of fixtureDirs) {
        body = await readFixture(dir, `${key}.${index}.json`) ?? await readFixture(dir, `${key}.0.json`)
        if (body) break
      }

      // Unrecorded videos have different comment tokens. Do not serve their
      // watch metadata as a comment page through the generic endpoint fallback.
      if (!body && url.includes('/next') && JSON.parse(request.postData() ?? '{}').continuation) {
        body = Buffer.from(emptyCommentsResponse)
      }

      if (!body) {
        const endpoint = key.replace(/-[0-9a-f]{12}$/, '')
        for (const dir of fixtureDirs) {
          const files = (await readdir(dir).catch(() => []))
            .filter((file) => file.startsWith(`${endpoint}-`))
          if (files.length > 0) {
            body = await readFixture(dir, files[0].replace(/\.gz$/, ''))
            if (body) break
          }
        }
      }

      if (body) {
        if (editNext && body.includes('twoColumnWatchNextResults')) {
          const json = JSON.parse(body)
          editNext(json)
          body = Buffer.from(JSON.stringify(json))
        }
        if (editComments && body.includes('commentEntityPayload')) {
          const json = JSON.parse(body)
          editComments(json)
          body = Buffer.from(JSON.stringify(json))
        }
        if (contentDisclosures && url.includes('/next')) {
          const json = JSON.parse(body)
          json.engagementPanels ??= []
          json.engagementPanels = json.engagementPanels.filter(panel =>
            panel.engagementPanelSectionListRenderer?.targetId !== 'engagement-panel-structured-description')
          json.engagementPanels.push({
            engagementPanelSectionListRenderer: {
              targetId: 'engagement-panel-structured-description',
              content: {
                structuredDescriptionContentRenderer: {
                  items: contentDisclosures.map(item => ({
                    howThisWasMadeSectionView: {
                      bodyHeader: { content: item.label },
                      bodyText: { content: item.description },
                      attributionText: { content: item.attribution }
                    }
                  }))
                }
              }
            }
          })
          body = Buffer.from(JSON.stringify(json))
        }
        if (infoPanels && url.includes('/next')) {
          const json = JSON.parse(body)
          const contents = json.contents?.twoColumnWatchNextResults?.results?.results?.contents
          if (contents) {
            contents.unshift({ itemSectionRenderer: { contents: infoPanels } })
            body = Buffer.from(JSON.stringify(json))
          }
        }
        if (ownerReply && body.includes('"replyLevel":0')) {
          body = addOwnerReplyMarker(body)
        }
        if (creatorReply && body.includes('"replyLevel":1')) {
          body = markFirstReplyAsCreator(body)
        }
        if (flatReplies && body.includes('comment-replies-item-')) {
          body = flattenReplies(body)
        }
        if (commentTimestamp && body.includes('commentEntityPayload')) {
          body = addCommentTimestamp(body)
        }
        if (blankCommentLikes && body.includes("We're so honored")) {
          body = blankCommentLikeCount(body)
        }
        if (commentImages.length && body.includes('commentSurfaceEntityPayload')) {
          body = addCommentImages(body, commentImages)
        }
        if (verifiedAuthors && url.includes('/next') && body.includes('videoOwnerRenderer')) {
          body = markVerifiedOwner(body)
        }
        if (verifiedAuthors && body.includes('"replyLevel":0')) {
          body = markVerifiedCommentAuthors(body)
        }
        if (popularity !== undefined && url.includes('/next')) {
          const json = JSON.parse(body)
          json.frameworkUpdates ??= {}
          json.frameworkUpdates.entityBatchUpdate ??= {}
          const mutations = json.frameworkUpdates.entityBatchUpdate.mutations ??= []
          let entity = mutations.find(mutation => mutation.payload?.macroMarkersListEntity?.markersList?.markerType === 'MARKER_TYPE_HEATMAP')
          if (!entity) {
            entity = {
              entityKey: 'test-heatmap',
              type: 'ENTITY_MUTATION_TYPE_REPLACE',
              payload: {
                macroMarkersListEntity: {
                  key: 'test-heatmap',
                  externalVideoId: 'jNQXAC9IVRw',
                  markersList: { markerType: 'MARKER_TYPE_HEATMAP' }
                }
              }
            }
            mutations.push(entity)
          }
          const duration = popularity?.length ? DEMO_MEDIA_DURATION_SECONDS * 1000 / popularity.length : 0
          entity.payload.macroMarkersListEntity.markersList.markers = (popularity ?? []).map((intensity, index) => ({
            startMillis: String(index * duration), durationMillis: String(duration), intensityScoreNormalized: intensity
          }))
          body = Buffer.from(JSON.stringify(json))
        }
        return served.fulfill(route, 200, body)
      }
      console.warn(`[e2e] Missing watch page fixture: ${key}`)
      return served.fulfill(route, 404, '{}')
    }

    return route.fallback()
  })

  if (captionTranslations) {
    // Signed out, the app translates the original captions with the comment translation service
    await page.route(/\/youtubei\/v1\/comment\/perform_comment_action/, (route, request) => {
      const translation = decodeCommentTranslationAction(request.postData())
      if (!translation) return route.fallback()
      const content = translation.text.split('\n').map(line => `[${translation.targetLanguage}] ${line}`).join('\n')
      return route.fulfill({ status: 200, contentType: 'application/json', body: commentTranslationResponse(content) })
    })
  }
}

/** @see mockWatchPage */
export function mockUnplayableWatchPage(app, page) {
  return mockWatchPage(app, page, { playable: false })
}

/** @see mockWatchPage */
export function mockPlayableWatchPage(app, page, options = {}) {
  return mockWatchPage(app, page, { ...options, playable: true })
}

/**
 * Opens the playable watch page, then resizes the window, which changes a wide
 * layout to the one for that size.
 * @param {{ electronApp: import('@playwright/test').ElectronApplication }} app
 * @param {import('@playwright/test').Page} page
 * @param {{ width: number, height: number }} size
 * @param {object} [options] for `mockPlayableWatchPage`
 * @returns {Promise<import('@playwright/test').Locator>} the playing video
 */
export async function openVideoAtSize(app, page, size, options) {
  await mockPlayableWatchPage(app, page, options)
  const video = await openMockedVideo(page)
  await setWindowSize(app, page, size)
  return video
}

/**
 * Gives the mocked video SponsorBlock segments, which are skipped unless their
 * `actionType` says otherwise.
 * @param {import('@playwright/test').Page} page
 * @param {{ UUID: string, category: string, segment: [number, number], videoDuration: number }[]} segments
 */
export async function mockSponsorSegments(page, segments) {
  await page.route('**/api/skipSegments/**', route => route.fulfill({
    json: [{
      videoID: 'jNQXAC9IVRw',
      segments: segments.map(segment => ({ actionType: 'skip', description: '', locked: 0, votes: 1, ...segment }))
    }]
  }))
}

/** Loads the comments of the open video, which wait for a click until then. */
export async function loadComments(page) {
  const loadButton = page.locator('.getCommentsTitle')
  await loadButton.scrollIntoViewIfNeeded()
  await loadButton.click()
  await expect(page.locator('.commentsTitle')).toBeVisible({ timeout: 30_000 })
}

/**
 * Reloads a Watch view and waits for the reload to settle.
 *
 * @param {import('@playwright/test').JSHandle} watchView from {@link watchViewHandle}
 */
export async function reloadWatchView(watchView) {
  await watchView.evaluate(view => view.reloadView())
}

/**
 * Returns a handle to a mounted Watch view, so tests can drive its methods
 * directly instead of going through a real player. A tab ID selects the Watch
 * view when multiple logical tabs are mounted.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string|null} [tabId]
 */
export function watchViewHandle(page, tabId = null) {
  return page.evaluateHandle((targetTabId) => {
    const app = document.querySelector('#app')?.__vue_app__
    const find = (vnode) => {
      if (
        vnode?.component?.type?.name === 'Watch' &&
        (targetTabId === null || vnode.component.proxy?.tabId === targetTabId)
      ) {
        return vnode.component.proxy
      }
      if (vnode?.component?.subTree) {
        const match = find(vnode.component.subTree)
        if (match) return match
      }
      if (Array.isArray(vnode?.children)) {
        for (const child of vnode.children) {
          const match = find(child)
          if (match) return match
        }
      }
      return null
    }

    const watchView = find(app?._container?._vnode)
    if (!watchView) {
      throw new Error('Unable to access the watch view')
    }
    return watchView
  }, tabId)
}

/**
 * The menu of the video toolbar's More button, a bottom sheet on phones.
 * @param {import('@playwright/test').Page} page
 */
function videoActionsMenu(page) {
  return page.locator('.contextMenu, .mobileLinkActions')
}

/**
 * Finds a video action, which narrow toolbars move to their More menu, and
 * opens the menu if the action is there.
 * @param {import('@playwright/test').Page} page
 * @param {string | RegExp} name
 * @returns {Promise<import('@playwright/test').Locator>} the action's button
 */
async function revealVideoAction(page, name) {
  const toolbar = page.locator('.watchVideoInfo .videoOptions')
  const button = toolbar.getByRole('button', { name })
  const more = toolbar.getByRole('button', { name: 'More options', exact: true })
  const menu = videoActionsMenu(page)
  const item = menu.getByRole('menuitem', { name }).or(menu.getByRole('menuitemcheckbox', { name }))
  await expect(button.or(more).first()).toBeVisible()
  // The menu always has an action, so it can open before the video has the requested one.
  await expect.poll(async () => {
    if (await button.count() > 0) return true
    if (await menu.count() === 0) await more.click()
    return await item.count() > 0
  }).toBe(true)
  if (await item.count() === 0) {
    if (await menu.count() > 0) {
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
    }
    return button
  }
  // Phones open a bottom sheet, whose actions move while it slides in
  if (await page.locator('[data-bottom-sheet]').count() > 0) await waitForBottomSheet(page)
  return item
}

/**
 * Clicks a video action in the toolbar or its More menu.
 * @param {import('@playwright/test').Page} page
 * @param {string | RegExp} name
 */
export async function clickVideoAction(page, name) {
  await (await revealVideoAction(page, name)).click()
}

/**
 * Expects a video action in the toolbar or its More menu, and leaves the menu closed.
 * @param {import('@playwright/test').Page} page
 * @param {string | RegExp} name
 */
export async function expectVideoAction(page, name) {
  await expect(await revealVideoAction(page, name)).toBeVisible()
  const menu = videoActionsMenu(page)
  if (await menu.count() === 0) return
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
}

/**
 * Gives the open video a live chat with the interface of YouTube.js' LiveChat.
 * In the page, `liveChat.start(messages)` delivers first messages later than
 * the chat, `liveChat.update(messages)` sends new ones, and `emit` any event.
 *
 * @typedef {{ id: string, text: string, author?: string, amount?: string, offset?: number, avatar?: string, memberBadge?: { url: string }[] }} FakeChatMessage
 *   `amount` makes it a Super Chat, and `offset` in milliseconds places it in a replay
 * @param {import('@playwright/test').JSHandle} watchView from {@link watchViewHandle}
 * @param {{ replay?: boolean, messages?: FakeChatMessage[] }} [options] Without `messages`, the chat keeps loading
 */
export async function startFakeLiveChat(watchView, { replay = false, messages } = {}) {
  await watchView.evaluate(async (view, { replay, messages }) => {
    const is = name => type => type.type === name
    const toAction = ({ id, text, author = 'Chat author', amount, offset, avatar, memberBadge }) => {
      const action = {
        is: is('AddChatItemAction'),
        item: {
          is: is(amount ? 'LiveChatPaidMessage' : 'LiveChatTextMessage'),
          id,
          timestamp: Date.now(),
          message: amount ? { text } : { runs: [{ text }] },
          purchase_amount: amount,
          author: {
            id: `${id}-author`,
            name: author,
            badges: memberBadge ? [{ is: () => true, custom_thumbnail: memberBadge, tooltip: 'Member' }] : [],
            thumbnails: [{ url: avatar ?? 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' }],
            is_moderator: false
          }
        }
      }
      return offset === undefined
        ? action
        : { is: is('ReplayChatItemAction'), video_offset_time_msec: String(offset), actions: [action] }
    }

    const listeners = new Map()
    const chat = Object.assign(new EventTarget(), {
      is_replay: replay,
      seeks: [],
      stopped: false,
      on(event, listener) {
        listeners.set(listener, event)
        chat.addEventListener(event, listener)
      },
      once: (event, listener) => chat.on(event, listener),
      off(event, listener) {
        listeners.delete(listener)
        chat.removeEventListener(event, listener)
      },
      emit(event, value) {
        for (const [listener, listenerEvent] of listeners) {
          if (listenerEvent === event) listener(value)
        }
      },
      start(first = messages) {
        if (!first) return
        const actions = first.map(toAction)
        chat.emit('start', { actions })
        // Like youtubei.js, replays also emit each message of the first batch
        if (replay) actions.forEach(action => chat.emit('chat-update', action))
      },
      update: added => added.forEach(message => chat.emit('chat-update', toAction(message))),
      stop() { chat.stopped = true },
      seekTo: position => chat.seeks.push(position),
      async pollNext() {}
    })
    view.$store.commit(replay ? 'setHideLiveChatReplay' : 'setHideLiveChat', false)
    if (replay) view.currentTime = 0
    view.liveChat = chat
    view.liveChatIsReplay = replay
    view.liveChatOpen = true
    view.isLive = !replay
    view.isUpcoming = false
    await view.$nextTick()
  }, { replay, messages })
}
