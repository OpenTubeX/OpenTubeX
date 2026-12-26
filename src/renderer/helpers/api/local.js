import { COMMENT_SORT_TIMED, COMMENT_SORT_TOP, FLAT_REPLY_RENDERING_PRIORITY, getCommentsContinuation, getTimedCommentPayloads, normalizeCommentFetchResponse, parseLocalCommentImageAttachment } from './local-comment-response'
import { createPostCommentsContinuation, createPostPageParams, getPostPageChannelId, parsePollResults } from './youtube-account-parsers.js'
import { createLocalFeedParsers, getAuthorVerification, getLocalMusicChartPlaylistId, isLocalPlaylistAlertError, parseLocalShowSeasons } from './local-feed-parsers'
import { createOriginalChannelNameResolver } from './original-channel-name'
import { fetchMissingVideoMetadata } from './missing-video-metadata.js'
import { runBackgroundJob } from '../background-jobs.js'
import { mightContainAutolink } from '../descriptionLinks.js'
import { ClientType, Constants, Innertube, Mixins, Parser, Platform, Session, UniversalCache, Utils, YT, YTNodes } from 'youtubei.js'
import Autolinker from 'autolinker'
import { parseLooseJSON } from 'bgutils-js/utils'

import { checkHistoryRepairResponse } from '../../../historyRepair'
import { getPlayabilityReasonText, isRegionRestrictedReason } from '../../../removedVideos'

import { SEARCH_CHAR_LIMIT } from '../../../constants'
import store from '../../store/index'
import i18n from '../../i18n/index'
import { resolveContentLanguage } from '../content-language.js'
import { parseInRequestLanguage, setRequestLanguage, setYouTubeTextLanguage } from '../youtube-text.js'
import { PlayerCache } from './PlayerCache'
import { createBackgroundPlayer } from './background-player.js'
import { loadSearchContinuation } from '../search-continuation'
import { disableSearchSpellCorrection, parseSearchCorrection } from '../search-correction'
import {
  getCommentTranslationSource,
  requestCommentTranslation,
  sanitizeCommentTranslationSource,
  translateTextKeepingLayout
} from '../comment-translations'
import { parseLocalShortLinkedVideo } from '../player/shorts'
import { getPaidPromotionDurationMs } from '../player/paidPromotion'
import { classifyMusicMediaType, MUSIC_MEDIA_TYPE } from '../player/musicMediaType'
import { isMusicCategory } from '../liveMusic.js'
import { getLocalPremiereState } from '../premiere'
import { getAndroidLiveDashManifestUrl, getAndroidLiveHlsManifestUrl, getLiveDvrEnabled } from '../player/liveManifest'
import { shouldHideMembersOnlyContent } from '../restricted-playback'
import { getThumbnailPreviewUrl } from '../thumbnailPreview'
import { normalizeVideoPopularityResponse } from '../player/videoPopularity'
import { parseLocalCollaboratorItems, parseLocalVideoChannels } from '../video-collaborators'
import { parseLocalVideoSummary } from '../video-summary'

import { evaluatePlayerScript, generateContentPoToken, mintContentPoTokenFromAttestation, prewarmPlayerScriptEvaluator } from './local-api-platform'
import { getDirectPlayerFallbackReason, isAgeRestrictedPlayability, isDirectPlayerEnabled, recordDirectPlayerRefusal } from './direct-player.js'
import { STREAMS_TOKEN_EXPERIMENT_REASON, getVisionOsStreamsFallbackReason, isVisionOsStreamsEnabled } from './visionos-streams.js'
import { encodeNestedProtoParams, encodeProtoParams } from './protobufParams.js'
import { withPlaybackMetadata } from './reload-player-metadata.js'
import { classifyRequestFailure } from './requestDiagnostics.js'
import { anyRequestSignal, isRecoverableNetworkError, withoutNetworkRecovery } from '../networkRecovery.js'
import { waitUnlessAborted } from '../abortable.js'
import { avoidUnreachableGoogleVideoHost } from '../player/googleVideoFallback.js'
import { clearMediaPrefixCache, prefetchVisionOsMedia, setMediaIntentVideo } from '../player/mediaPrefixCache.js'
import { arePreloadsPausedByNetwork, getNetworkQualityLimit, limitQuality } from '../player/networkQualityLimit.js'
import { videoOffScreen } from '../player/offScreenVideo.js'
import { supportsYtDlp } from '../ytDlpCapabilities.js'
import { getSavedChannelPreference } from '../channel-preferences.js'
import { isSignedInToYouTube } from '../youtube-account-state.js'
import { calculatePublishedDate, deepCopy, extractNumberFromString, getChannelPlaylistId, getRelativeTimeFromDate } from '../utils'
import { parseVideoClipsParams } from './shared'
import { withTimeoutFallback } from '../../../sharedUtils.js'

// Linking every comment of a page with a new instance rebuilds its matchers each time
const commentAutolinker = new Autolinker()

const preferOriginalChannelNames = () => store.getters.getAvoidTranslation === 'entire_app'

const {
  normalizeLocalSubscriptionFeed,
  parseLocalPlaylistVideos,
  parseLocalPlaylistVideo,
  parseLockupView,
  parseLocalSubscriberCount,
  parseLocalHashtagHeader,
  parseLocalChannelHeader,
  parseLocalChannelShorts,
  parseShort,
  parseLocalCommunityPosts,
  parseLocalCommunityPost,
  parseLocalTextRuns,
  parseLocalListVideo,
  parseLocalListPlaylist,
  parseLocalListPlaylists,
  parseLocalChannelVideos,
  parseLocalChannelCollaborations
} = createLocalFeedParsers(
  isMembersOnly => shouldHideMembersOnlyContent(isMembersOnly, store.getters),
  preferOriginalChannelNames
)
export { isLocalPlaylistAlertError, normalizeLocalSubscriptionFeed, parseLocalPlaylistVideos, parseLocalPlaylistVideo, parseLocalSubscriberCount, parseLocalHashtagHeader, parseLocalChannelHeader, parseLocalChannelShorts, parseShort, parseLocalCommunityPosts, parseLocalTextRuns, parseLocalListVideo, parseLocalListPlaylist, parseLocalListPlaylists, parseLocalChannelVideos, parseLockupView }

/**
 * Uses native HTTP on Android, where YouTube does not allow WebView CORS access.
 * @param {RequestInfo | URL} input
 * @param {RequestInit & { nativeTimeoutMs?: number, skipNetworkRecovery?: boolean }} [init]
 */
export async function localApiFetch(input, init) {
  let response
  if (process.env.IS_CAPACITOR) {
    const { capacitorHttpFetch } = await import('./capacitor-http')
    response = await capacitorHttpFetch(input, init)
  } else if (!process.env.IS_ELECTRON) {
    // Firefox sends a script's User-Agent header, which makes every request a
    // preflighted one, and YouTube rejects preflights outside its API.
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    headers.delete('user-agent')
    // The browser extension allows any origin to read YouTube's responses,
    // which browsers only accept for requests without credentials. It also
    // keeps the browser's YouTube cookies out of these requests.
    response = await fetch(input, { ...init, headers, credentials: 'omit' })
  } else {
    response = await fetch(input, init)
  }

  // After any real YouTube browse/search/channel API call succeeds, warm one
  // unlinkable visitorData so the very first video open (especially on mobile
  // where there is no hover) does not pay a serial /visitor_id round trip.
  if (response.ok) {
    const rawUrl = typeof input === 'string' ? input : (input?.href ?? input?.url)
    if (typeof rawUrl === 'string' && rawUrl.startsWith('https://www.youtube.com/youtubei/v1/') &&
      !rawUrl.includes('/visitor_id') && !rawUrl.includes('/player')) {
      warmLocalVisitorData()
    }
  }
  return response
}

export const getOriginalChannelName = createOriginalChannelNameResolver(localApiFetch)

if (process.env.SUPPORTS_LOCAL_API) {
  Platform.shim.eval = evaluatePlayerScript
}

/**
 * The language that YouTube translates titles, descriptions and its own text into.
 * Also makes the parsers expect relative dates and counts in it.
 * @returns {string} a YouTube `hl` code
 */
export function getLocalContentLanguage() {
  const language = resolveContentLanguage(store.getters.getContentLanguage, i18n.global.locale.value)
  setYouTubeTextLanguage(language)
  return language
}

// Parsers that aren't given their response's language use the current one
if (process.env.SUPPORTS_LOCAL_API) {
  let contentLanguage = getLocalContentLanguage()
  store.watch(() => [store.getters.getContentLanguage, i18n.global.locale.value], () => {
    const language = getLocalContentLanguage()
    // Cached searches are in the previous language
    if (language !== contentLanguage) store.dispatch('clearSessionSearchHistory')
    contentLanguage = language
  })
}

/**
 * Creates a lightweight Innertube instance, which is faster to create or
 * an instance that can decode the streaming URLs, which is slower to create
 * the lightweight one only needs a single web request to create the new session
 * the full one needs 3 (or 2 if the player is cached) web requests to create:
 * 1. the request for the session
 * 2. fetch a page that contains a link to the player
 * 3. if the player isn't cached, it is downloaded and transformed
 * @param {object} options
 * @param {boolean} options.withPlayer set to true to get an Innertube instance that can decode the streaming URLs
 * @param {string|undefined} options.location the geolocation to pass to YouTube get different content
 * @param {boolean} options.safetyMode whether to hide mature content
 * @param {import('youtubei.js').ClientType} options.clientType use an alterate client
 * @param {boolean} options.generateSessionLocally generate the session locally or let YouTube generate it (local is faster, remote is more accurate)
 * @param {?import('youtubei.js').FetchFunction} options.fetchFunc optional custom fetch function
 * @param {AbortSignal} [options.signal] cancels requests made by this instance
 * @param {string} [options.language] the YouTube `hl` code, instead of the content language
 * @returns the Innertube instance
 */
async function createInnertube({ withPlayer = false, location = undefined, safetyMode = false, clientType = undefined, generateSessionLocally = true, fetchFunc = null, signal, language = getLocalContentLanguage() } = {}) {
  let cache
  if (withPlayer) {
    if (process.env.IS_ELECTRON) {
      cache = new PlayerCache()
    } else {
      cache = new UniversalCache(false)
    }
  }

  const fetch = fetchFunc ?? localApiFetch
  let sessionFetch = fetch
  if (signal) {
    sessionFetch = (input, init) => {
      const requestSignal = init?.signal ?? input?.signal
      return fetch(input, {
        ...init,
        signal: requestSignal ? anyRequestSignal([signal, requestSignal]) : signal
      })
    }
  }

  return await Innertube.create({
    // This setting is enabled by default and results in YouTube.js reusing the same session across different Innertube instances.
    // That behavior is highly undesirable for OpenTubeX, as we want to create a new session every time to limit tracking.
    enable_session_cache: false,
    retrieve_innertube_config: !generateSessionLocally,
    user_agent: navigator.userAgent,

    retrieve_player: !!withPlayer,
    lang: language,
    location: location,
    enable_safety_mode: !!safetyMode,
    client_type: clientType,

    // Use native HTTP in Capacitor without patching global fetch.
    fetch: sessionFetch,
    cache,
    generate_session_locally: !!generateSessionLocally
  })
}

/**
 * The signature timestamp of YouTube's current player script, which the
 * signed-in TV player needs to answer.
 * @returns {Promise<number | undefined>}
 */
export async function getLocalSignatureTimestamp() {
  const innertube = await createInnertube({ withPlayer: true })
  return innertube.session.player?.signature_timestamp
}

/**
 * @param {string} query
 * @param {AbortSignal} [signal]
 */
export async function getLocalSearchSuggestions(query, signal) {
  // The suggestions endpoint rejects queries longer than SEARCH_CHAR_LIMIT.
  if (query.length > SEARCH_CHAR_LIMIT) return []

  // Sessions are generated locally. Bind each query's transport to its lifetime
  // so superseded requests can leave the network-recovery queue immediately.
  const innertube = await createInnertube({ signal })
  return await innertube.getSearchSuggestions(query)
}

/**
 * Translate comment text with YouTube's comment translation service.
 * @param {string} text
 * @param {string} targetLanguage
 * @returns {Promise<string>}
 */
export async function translateCommentText(text, targetLanguage) {
  return await requestCommentTranslation(text, targetLanguage, async (source, language) => {
    const innertube = await createInnertube()
    return await innertube.interact.translate(source, language)
  })
}

/**
 * Translates newline-separated lines with the comment translation service,
 * which, unlike YouTube's caption translations, needs no signed-in account.
 * @param {string} text newline-separated lines
 * @param {string} targetLanguage
 * @returns {Promise<string>} the translated lines
 */
export async function translateLines(text, targetLanguage) {
  const innertube = await createInnertube()
  let response
  try {
    response = await innertube.interact.translate(text, targetLanguage)
  } catch (error) {
    // The service can reject emoji and other symbols. Music notes translate
    // fine, so they are only dropped after a rejection.
    const sanitized = text.split('\n').map(sanitizeCommentTranslationSource).join('\n')
    if (sanitized === text) throw error
    response = await innertube.interact.translate(sanitized, targetLanguage)
  }
  const { translated_content: translatedContent } = response
  if (typeof translatedContent !== 'string') throw new Error('YouTube did not return a translation')
  return translatedContent
}

/**
 * Translates a description or post, keeping its blank lines and links.
 * @param {string} text
 * @param {string} targetLanguage
 * @returns {Promise<string>} plain text
 */
export async function translateDescriptionText(text, targetLanguage) {
  return await translateTextKeepingLayout(text, lines => translateLines(lines, targetLanguage))
}

export async function getLocalPlaylist(id, signal) {
  const innertube = await createInnertube({ signal })
  return await innertube.getPlaylist(id)
}

// The parameters of YouTube's /show/ links, which list a show playlist's seasons and show its first one
const SHOW_PAGE_PARAMS = 'kgYCQAE='

/**
 * A show's season, or the first one, with the show's seasons.
 * @param {string} playlistId
 * @param {string} [params] a season's browse parameters
 * @returns {Promise<{ playlist: import('youtubei.js').YT.Playlist, seasons: import('./local-feed-parsers').ShowSeason[] }>}
 */
export async function getLocalShowSeason(playlistId, params = SHOW_PAGE_PARAMS) {
  const innertube = await createInnertube()
  const response = await innertube.actions.execute('/browse', { browseId: `VL${playlistId}`, params })
  const playlist = new YT.Playlist(innertube.actions, response)
  return { playlist, seasons: parseLocalShowSeasons(playlist.memo) }
}

/**
 * Keeps each video's playlist position, which the entries the parser drops would otherwise shift.
 * @param {import('youtubei.js').YT.Playlist['items']} items
 * @param {number | null} offset the number of playlist entries before this page, or null for
 * pages of a show's season, whose episodes have no position in the playlist
 */
export function parseLocalPlaylistPage(items, offset) {
  return items.flatMap((item, index) => {
    const video = parseLocalPlaylistVideo(item)
    if (video == null) return []
    return offset == null ? [video] : [{ ...video, index: offset + index }]
  })
}

// Keeps members-only videos, which the channel index counts, see src/channelIndex.js
const { parseLocalPlaylistVideo: parseIndexedPlaylistVideo, parseLocalChannelVideos: parseIndexedChannelVideos } = createLocalFeedParsers(() => false, preferOriginalChannelNames)
export { parseIndexedChannelVideos }

/**
 * A playlist page's videos for the channel index, including members-only ones.
 * @param {import('youtubei.js').YT.Playlist['items']} items
 */
export function parseIndexedPlaylistPage(items) {
  return items.flatMap(item => parseIndexedPlaylistVideo(item) ?? [])
}

/**
 * Playlists without an author link name their channel in the subtitle.
 * @param {import('youtubei.js').YT.Playlist['info']} info
 */
export function getLocalPlaylistChannelName(info) {
  if (info.author) return info.author.name

  const subtitle = info.subtitle?.toString()
  if (!subtitle) return ''
  return subtitle.substring(0, subtitle.lastIndexOf('•')).trim()
}

/**
 * @typedef {object} SerializedContinuation
 * @property {import('youtubei.js').Context} context
 * @property {string} path
 * @property {any} payload
 */

/**
 * @param {import('youtubei.js').YTNodes.ContinuationItem | import('youtubei.js').YTNodes.ContinuationItemView} continuationItemOrView
 * @param {import('youtubei.js').Actions} actions
 */
function serializeContinuation(continuationItemOrView, actions) {
  let path, payload

  // Based on YouTube.js' NavigationEndpoint#call()
  if (continuationItemOrView.endpoint.command.is(YTNodes.CommandExecutorCommand)) {
    /** @type {import('youtubei.js').Helpers.YTNode & import('youtubei.js').APIResponseTypes.IEndpoint} */
    const command = continuationItemOrView.endpoint.command.commands.at(-1)

    path = command.getApiPath()
    payload = command.buildRequest()
  } else {
    path = continuationItemOrView.endpoint.metadata.api_url
    payload = continuationItemOrView.endpoint.payload
  }

  /** @type {SerializedContinuation} */
  const data = {
    path,
    payload: payload,
    context: actions.session.context
  }

  return JSON.stringify(data)
}

/**
 * @template {import('youtubei.js').YTNodes} N
 * @param {import('youtubei.js').Mixins.Feed} feed
 * @param {import('youtubei.js').YTNodeConstructor<N>[]} types
 * @return {N}
 */
function extractFeedContinuation(feed, types) {
  let continuationItem

  if (feed.page.header_memo) {
    const headerContinuations = feed.page.header_memo.getType(...types)
    continuationItem = feed.memo.getType(...types).find(
      (continuation) => !headerContinuations.includes(continuation)
    )
  } else {
    continuationItem = feed.memo.getType(types)[0]
  }

  if (!continuationItem) {
    throw new Utils.InnertubeError('There are no continuations.')
  }

  return continuationItem
}

/**
 * Based on YouTube.js' YT.Playlist.getContinuationData method
 * @param {import('youtubei.js').YT.Playlist} playlist
 */
export function extractLocalCacheablePlaylistContinuation(playlist) {
  const sectionList = playlist.memo.getType(YTNodes.SectionList)[0]

  let continuationItemOrView

  // No section list means there can't be additional continuation nodes here,
  // so no need to check.
  if (!sectionList) {
    continuationItemOrView = extractFeedContinuation(playlist, [YTNodes.ContinuationItem, YTNodes.ContinuationItemView])
  } else {
    continuationItemOrView = playlist.memo.getType(YTNodes.ContinuationItem, YTNodes.ContinuationItemView)
      .find((node) => !sectionList.contents.includes(node))
  }

  if (!continuationItemOrView) {
    throw new Utils.InnertubeError('There are no continuations.')
  }

  return serializeContinuation(continuationItemOrView, playlist.actions)
}

/**
 * Based on YouTube.js' YT.Search.getContinuationData method
 * @param {import('youtubei.js').YT.Search} search
 * @returns {SerializedContinuation}
 */
export function extractLocalCacheableSearchContinuation(search) {
  const continuationItem = extractFeedContinuation(search, [YTNodes.ContinuationItem])

  return serializeContinuation(continuationItem, search.actions)
}

/**
 * @overload
 * @param {'playlist'} type
 * @param {string} continuation
 * @returns {Promise<import('youtubei.js').YT.Playlist>}
 */

/**
 * @overload
 * @param {'search'} type
 * @param {string} continuation
 * @returns {Promise<import('youtubei.js').YT.Search>}
 */

/**
 * @param {'playlist' | 'search'} type
 * @param {string} continuation
 */
export async function getLocalCachedFeedContinuation(type, continuation) {
  /** @type {SerializedContinuation} */
  const data = JSON.parse(continuation)

  const innertube = await createInnertube()
  innertube.session.context = data.context

  const page = await innertube.actions.execute(data.path, { ...data.payload, parse: true })

  if (!page) {
    throw new Utils.InnertubeError('Could not get continuation data')
  }

  if (type === 'playlist') {
    return new YT.Playlist(innertube.actions, page, true)
  } else {
    return new YT.Search(innertube.actions, page, true)
  }
}

export async function getLocalPlaylistContinuation(playlist) {
  try {
    return await playlist.getContinuation()
  } catch (error) {
    const isExpectedContinuationError = error.message.includes('Got empty continuation response.') ||
      error.message.includes('There are no continuations.') ||
      error.message.includes('Continuation not found.')

    if (!isExpectedContinuationError) {
      throw error
    }

    return null
  }
}

/**
 * @param {string} location
 * @param {'gaming' | 'music' | 'sports' | 'podcasts'} tab
 */
export async function getLocalTrending(location, tab) {
  const innertube = await createInnertube({ location })

  let args

  switch (tab) {
    case 'music': {
      // https://music.youtube.com/charts
      // The charts ignore the session location and use the requester's IP unless a country is selected.
      // Unsupported countries return the global charts.
      const charts = await innertube.actions.execute('/browse', {
        browseId: 'FEmusic_charts',
        formData: { selectedValues: [location] },
        client: 'YTMUSIC',
        parse: true
      })
      const playlistId = getLocalMusicChartPlaylistId(charts)

      if (!playlistId) {
        throw new Error('No music chart found')
      }

      const playlist = await innertube.getPlaylist(playlistId)
      return parseInRequestLanguage(innertube, () => parseLocalPlaylistVideos(playlist.items))
    }
    case 'gaming':
      // https://www.youtube.com/gaming/trending
      args = {
        browseId: 'UCOpNcN46UbXVtpKMrmU4Abg',
        params: 'Egh0cmVuZGluZ7gBAJIDAPIGBAoCMgA'
      }
      break
    case 'sports':
      // https://www.youtube.com/channel/UCEgdi0XIXXZ-qJOFPf4JSKw/sportstab?ss=CMMG
      args = {
        browseId: 'UCEgdi0XIXXZ-qJOFPf4JSKw',
        params: 'EglzcG9ydHN0YWK4AQCSAwDyBgQKAjIA'
      }
      break
    case 'podcasts':
      // https://www.youtube.com/podcasts/popularepisodes
      args = {
        browseId: 'FEpodcasts_destination',
        params: 'qgcCCAM%3D'
      }
      break
    default:
      throw new Error('Unknown trending tab')
  }

  const response = await innertube.actions.execute('/browse', args)
  const feed = new Mixins.Feed(innertube.actions, response)

  return parseInRequestLanguage(innertube, () => feed.videos.map(video => parseLocalListVideo(video)).filter(_ => _))
}

/**
 * @param {string} query
 * @param {object} filters
 * @param {boolean} safetyMode
 * @param {AbortSignal} [signal]
 * @param {boolean} [spellCorrection]
 */
export async function getLocalSearchResults(query, filters, safetyMode, signal, spellCorrection = true) {
  let searchParams = ''
  const innertube = await createInnertube({
    safetyMode,
    signal,
    fetchFunc: (input, init) => {
      if (new URL(input instanceof Request ? input.url : input).pathname === '/youtubei/v1/search') {
        const body = JSON.parse(init.body)
        // Continuation requests carry no params.
        if (!spellCorrection && body.params) {
          body.params = disableSearchSpellCorrection(body.params)
          init = { ...init, body: JSON.stringify(body) }
        }
        // Reuse YouTube.js' encoded filters for an explicit yt-dlp retry.
        searchParams = body.params ?? ''
      }
      return localApiFetch(input, init)
    },
  })
  const response = await innertube.search(query, convertSearchFilters(filters))

  return parseInRequestLanguage(innertube, () => ({
    ...handleSearchResponse(response),
    searchCorrection: parseSearchCorrection(response.results),
    searchParams
  }))
}

/**
 * @param {YT.Search | SerializedContinuation} continuationData
 */
export async function getLocalSearchContinuation(continuationData) {
  const response = await loadSearchContinuation(() => continuationData instanceof YT.Search
    ? continuationData.getContinuation()
    : getLocalCachedFeedContinuation('search', continuationData))

  if (response === null) {
    return {
      results: [],
      continuationData: null
    }
  }

  // Continues in the language of the first page, which a cached continuation keeps in its session
  return parseInRequestLanguage(response, () => handleSearchResponse(response))
}

// How long the home page replaces a watch page that YouTube redirected to its captcha.
// The home page lacks the watch page's /next response, which then takes a request
// that throttled IPs often have refused, so the watch page gets another try later,
// such as once Tor uses another exit.
const WATCH_PAGE_RETRY_DELAY_MS = 10 * 60_000

/**
 * @param {string} url
 * @param {string} kind
 * @param {(input, init) => Promise<Response>} fetchFunc
 * @param {string} language the YouTube `hl` code that the page's text and its session use
 */
async function getHTMLPage(url, kind, fetchFunc, language = 'en') {
  const timeZone = process.env.IS_ELECTRON ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined
  // This returns session/tracking cookies but they get removed in onHeadersReceived in the main process before they are saved by Electron
  const htmlResponse = await fetchFunc(url,
    {
      // These pages only redirect to YouTube's rate limit flow. Following it can
      // loop between the captcha and exemption pages, because these requests
      // do not keep cookies, and Electron retries the resulting fetch error as
      // a lost connection, which stalls every YouTube request for minutes.
      redirect: 'manual',
      headers: {
        'Accept-Language': language,
        ...(
          // The "Cookie" header is forbidden by the fetch spec, so we set it as X-Cookie here
          // and then convert it to the Cookie header in the main process
          timeZone
            ? {
                'X-Cookie': `PREF=tz=${timeZone.replace('/', '.')}`
              }
            : {}
        )
      }
    }
  )

  // Browsers hide manual redirects behind an opaque status 0 response.
  const redirected = htmlResponse.type === 'opaqueredirect' || (htmlResponse.status >= 300 && htmlResponse.status < 400)
  const isIpBlockResponse = redirected || htmlResponse.status === 429

  if (!htmlResponse.ok) {
    const error = new Error(redirected
      ? `YouTube redirected the ${kind} HTML page`
      : `YouTube returned HTTP ${htmlResponse.status} for the ${kind} HTML page`)
    error.isIpBlock = isIpBlockResponse
    error.isRedirect = redirected
    throw error
  }

  const htmlPage = await htmlResponse.text()

  const ytConfigStr = htmlPage.match(/ytcfg\.set\(({.+?})\);/s)?.[1]
  if (!ytConfigStr) {
    // required for botguard
    const error = new Error(`Could not find ytcfg in the ${kind} HTML page`)
    error.isIpBlock = isIpBlockResponse
    throw error
  }

  const ytConfig = JSON.parse(ytConfigStr)

  const initialAttestationDataMatch = htmlPage.match(/window\.ytAtN\(\s*({[\s\S]*?})\s*\)/)

  if (!initialAttestationDataMatch) {
    // required for botguard
    throw new Error(`Could not find challenge in the ${kind} HTML page`)
  }

  let initialAttestationData

  try {
    initialAttestationData = parseLooseJSON(initialAttestationDataMatch[1])
  } catch (e) {
    const error = new Error(`Failed to parse the ${kind} page initial attestation data`, { cause: e })
    console.error(error, initialAttestationDataMatch[1])
    throw error
  }

  let playerId = ytConfig.PLAYER_JS_URL?.match(/player\/([^/]+)\//)?.[1]

  playerId ??= htmlPage.match(/<script[^>]+src="[^">]+player\/([^/]+)\/[^"]+\/base.js"/)?.[1]

  return {
    htmlPage,
    ytConfig,
    initialAttestationData,
    playerId
  }
}

/**
 * @param {string} videoId
 * @param {(input, init) => Promise<Response>} fetchFunc
 */
async function getWatchHTMLWatchPage(videoId, fetchFunc) {
  let htmlPage, ytConfig, initialAttestationData

  let playerResponse, nextResponse
  /** @type {string | undefined} */
  let playerId
  const language = getLocalContentLanguage()

  if (Date.now() - Number(sessionStorage.getItem('playerHtmlHomepageFallback')) < WATCH_PAGE_RETRY_DELAY_MS) {
    ({ ytConfig, initialAttestationData, playerId } = await getHTMLPage(`https://www.youtube.com/?hl=${language}`, 'home', fetchFunc, language))
  } else {
    try {
      ({ htmlPage, ytConfig, initialAttestationData, playerId } = await getHTMLPage(`https://www.youtube.com/watch?v=${videoId}&bpctr=9999999999&has_verified=1&hl=${language}`, 'watch', fetchFunc, language))

      const playerResponseStr = htmlPage.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});/)?.[1]

      // not fatal if it is missing as we can retrieve it from Innertube ourselves
      if (playerResponseStr) {
        try {
          playerResponse = JSON.parse(playerResponseStr)
        } catch (e) {
          console.warn('/player response extracted from the HTML page is invalid JSON', e)
        }
      } else {
        console.warn('Could not find /player response in the HTML page')
      }

      const nextResponseStr = htmlPage.match(/(?:window\s*\[\s*["']ytInitialData["']\s*\]|ytInitialData)\s*=\s*(\{.+?\});/)?.[1]

      // not fatal if it is missing as we can retrieve it from Innertube ourselves
      if (nextResponseStr) {
        try {
          nextResponse = JSON.parse(nextResponseStr)
        } catch (e) {
          console.warn('/next response extracted from the HTML page is invalid JSON', e)
        }
      } else {
        console.warn('Could not find /next response in the HTML page')
      }
    } catch (watchError) {
      // The watch page of a post that YouTube shares as a video redirects to the
      // post, which only differs from a captcha redirect in its destination.
      const postId = watchError.isRedirect ? await getLocalPostIdOfVideoId(videoId) : null
      if (postId) throw createPostIdError(videoId, postId, watchError)

      console.warn('Falling back to the YT home page for a while because of:', watchError)

      // Assume that the captcha keeps coming for a while once the watch page got it
      sessionStorage.setItem('playerHtmlHomepageFallback', String(Date.now()))

      ;({ ytConfig, initialAttestationData, playerId } = await getHTMLPage(`https://www.youtube.com/?hl=${language}`, 'home', fetchFunc, language))
    }
  }

  const session = buildSessionFromYtConfig(ytConfig, fetchFunc)
  lastWatchPageClient = { client: ytConfig.INNERTUBE_CONTEXT?.client, playerId }

  return {
    ytConfig,
    initialAttestationData,
    session,
    playerId,
    playerResponse,
    nextResponse,
    fromWatchPage: htmlPage !== undefined
  }
}

/**
 * @param {object} ytConfig
 * @param {(input, init) => Promise<Response>} fetchFunc
 */
function buildSessionFromYtConfig(ytConfig, fetchFunc) {
  const context = deepCopy(ytConfig.INNERTUBE_CONTEXT)

  if (context.clickTracking) {
    delete context.clickTracking
  }

  context.client.timeZone ??= Intl.DateTimeFormat().resolvedOptions().timeZone
  context.client.screenDensityFloat ??= 1
  context.client.screenHeightPoints ??= 1440
  context.client.screenPixelDensity ??= 1
  context.client.screenWidthPoints ??= 2560
  context.client.utcOffsetMinutes ??= -Math.floor((new Date()).getTimezoneOffset())
  context.client.memoryTotalKbytes ??= '8000000'

  context.client.mainAppWebInfo ??= {
    graftUrl: Constants.URLS.YT_BASE,
    pwaInstallabilityStatus: 'PWA_INSTALLABILITY_STATUS_UNKNOWN',
    webDisplayMode: 'WEB_DISPLAY_MODE_BROWSER',
    isWebNativeShareAvailable: true
  }

  context.client.configInfo ??= {}
  context.client.configInfo.coldConfigData ??= ytConfig.RAW_COLD_CONFIG_GROUP?.configData
  context.client.configInfo.coldHashData ??= ytConfig.SERIALIZED_COLD_HASH_DATA
  context.client.configInfo.hotHashData ??= ytConfig.SERIALIZED_HOT_HASH_DATA

  context.user = {
    enableSafetyMode: false,
    lockedSafetyMode: false,
  }

  return new Session(
    context, ytConfig.INNERTUBE_API_KEY, ytConfig.INNERTUBE_API_VERSION,
    0, undefined, undefined, undefined, fetchFunc
  )
}

async function resolveMusicMediaType(playerResponse, actions, videoId) {
  const directType = classifyMusicMediaType(playerResponse.data?.videoDetails?.musicVideoType)
  const category = playerResponse.data?.microformat?.playerMicroformatRenderer?.category

  if (directType !== MUSIC_MEDIA_TYPE.UNKNOWN || category !== 'Music') {
    return directType
  }

  try {
    const musicPlayerResponse = await actions.execute('/player', {
      videoId,
      client: 'YTMUSIC',
      parse: false,
      racyCheckOk: true,
      contentCheckOk: true,
    })
    return classifyMusicMediaType(musicPlayerResponse.data?.videoDetails?.musicVideoType)
  } catch {
    return directType
  }
}

/**
 * Requests the panoramic HLS rendition without changing the metadata session.
 * @param {string} videoId
 * @param {import('youtubei.js').Session} session
 * @param {string | undefined} poToken
 */
async function getLocalVrHlsManifest(videoId, session, poToken) {
  const context = deepCopy(session.context)
  const vrSession = new Session(context, session.api_key, session.api_version,
    0, undefined, session.player, undefined, (input, init) => localApiFetch(input, {
      ...init, signal: AbortSignal.timeout(10000)
    }))
  try {
    const response = await vrSession.actions.execute('/player', {
      videoId,
      client: 'VISIONOS',
      racyCheckOk: true,
      contentCheckOk: true,
      playbackContext: { contentPlaybackContext: { signatureTimestamp: session.player.signature_timestamp } },
      serviceIntegrityDimensions: { poToken },
      parse: false,
    })
    const url = response.data.streamingData?.hlsManifestUrl
    return typeof url === 'string' ? await decipherManifestUrl(url, session.player, poToken, false) : null
  } catch (error) {
    console.warn('Built-in panoramic HLS extraction failed', error)
    return null
  }
}

/**
 * The client build and player of the last watch page. Sessions generated locally
 * copy the build, but not the identifiers that would link them to that session.
 * @type {{ client: any, playerId: string | undefined } | null}
 */
let lastWatchPageClient = null
// The session already requests the content language, which the watch page may predate
const DIRECT_PLAYER_CLIENT_FIELDS = ['gl', 'clientVersion', 'osName', 'osVersion', 'browserName', 'browserVersion', 'platform', 'clientFormFactor']

// visionOS usually answers within half a second. A slower answer delays the WEB streams' token.
const VISIONOS_STREAMS_TIMEOUT_MS = 5000
// How long a load waits for visionOS before it requests the WEB metadata anyway
const VISIONOS_STREAMS_HEAD_START_MS = 1500
// The longest a load that started from visionOS holds back its WEB metadata, like the playback start gate
const WATCH_PAGE_MAX_DEFER_MS = 2500

/** @type {Promise<string> | null} */
let spareVisitorData = null
let lastVisitorWarmFailureAt = 0
const VISITOR_WARM_RETRY_DELAY_MS = 15_000

/**
 * BotGuard's run for later direct /player requests. Minting from the
 * attestation would wait for it, so loads use the watch page meanwhile.
 * @type {Promise<unknown> | null}
 */
let backgroundAttestation = null

/**
 * @param {object} [options]
 * @param {boolean} [options.recover] whether a failure waits for network recovery,
 *   which an optional request must not hold up other requests with
 * @param {AbortSignal} [options.signal]
 */
async function fetchVisitorData({ recover = true, signal = AbortSignal.timeout(VISIONOS_STREAMS_TIMEOUT_MS) } = {}) {
  const response = await localApiFetch('https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false', {
    method: 'POST',
    ...(recover ? {} : { skipNetworkRecovery: true }),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: Constants.CLIENTS.WEB.VERSION } } }),
    signal
  })
  if (!response.ok) throw new Error(`visitor_id responded with HTTP ${response.status}`)
  const visitorData = (await response.json()).responseContext?.visitorData
  if (typeof visitorData !== 'string') throw new Error('visitor_id responded without visitor data')
  return visitorData
}

/**
 * The visionOS client refuses the visitor data of locally generated sessions,
 * so it uses one that YouTube issued. Each is only used for one video, which
 * keeps the requests of different videos unlinked. The next one is fetched
 * ahead, so only the first video waits for it.
 * @returns {Promise<string>}
 */
function takeVisitorData() {
  const visitorData = spareVisitorData ?? fetchVisitorData()
  spareVisitorData = null
  visitorData.then(() => {
    if (spareVisitorData) return
    const next = fetchVisitorData()
    spareVisitorData = next
    next.catch(() => {
      if (spareVisitorData === next) spareVisitorData = null
    })
  }, () => {})
  return visitorData
}

/**
 * Pre-fetches one YouTube-issued visitorData ahead of the first video open so
 * the very first visionOS `/player` call does not wait for a serial
 * `/visitor_id` round trip. Only sends a generic visitor-id request with no
 * video ID, and stays outside the network recovery queue so a failure never
 * blocks other requests.
 */
export function warmLocalVisitorData() {
  if (spareVisitorData || Date.now() - lastVisitorWarmFailureAt < VISITOR_WARM_RETRY_DELAY_MS ||
    !process.env.SUPPORTS_LOCAL_API || store.getters.getBackendPreference !== 'local' ||
    (supportsYtDlp && store.getters.getVideoPlaybackEngine === 'yt-dlp') || !wantsVisionOsStreams()) return
  const next = withoutNetworkRecovery(() => fetchVisitorData({ recover: false }))
  spareVisitorData = next
  next.catch(() => {
    lastVisitorWarmFailureAt = Date.now()
    if (spareVisitorData === next) spareVisitorData = null
  })
}

/**
 * @typedef {object} VisionOsStreams
 * @property {any} data the raw /player response
 * @property {import('youtubei.js').Session} session the session that requested it
 * @property {number} receivedAt when the response arrived
 * @property {import('youtubei.js').YT.VideoInfo | null} [parsedInfo] cached VideoInfo for instant reopens
 */

/** @type {Promise<import('youtubei.js').Session> | null} */
let sharedVisionOsActionsSession = null

/**
 * Lazily provides a stateless local Innertube session solely for `YT.VideoInfo`
 * construction (never writing visitorData onto it), avoiding per-video
 * `createInnertube()` setup latency before `POST /youtubei/v1/player` leaves.
 */
function getVisionOsActionsSession() {
  sharedVisionOsActionsSession ??= createInnertube({ generateSessionLocally: true })
    .then(innertube => innertube.session)
    .catch(error => {
      sharedVisionOsActionsSession = null
      throw error
    })
  return sharedVisionOsActionsSession
}

/**
 * Requests the visionOS client's /player response, whose direct streams need
 * neither a PO token nor the player script. Sends the POST directly via
 * `localApiFetch` instead of constructing a fresh Innertube instance per open.
 * @param {string} videoId
 * @param {(playerResponse: any, videoId: string) => string | null} [fallbackReason] why the response cannot be used, `null` when it can
 * @param {AbortSignal} [previewSignal] Optional hover requests must never delay browsing.
 * @returns {Promise<VisionOsStreams | null>} `null` when it cannot provide the streams
 */
async function requestVisionOsStreams(videoId, fallbackReason = getVisionOsStreamsFallbackReason, previewSignal) {
  try {
    const timeout = AbortSignal.timeout(VISIONOS_STREAMS_TIMEOUT_MS)
    const signal = previewSignal ? AbortSignal.any([previewSignal, timeout]) : timeout
    // Keep canceled previews out of the visitor pool and its speculative refill.
    const nextVisitor = () => previewSignal
      ? withoutNetworkRecovery(() => fetchVisitorData({ recover: false, signal }))
      : takeVisitorData()
    let response = await requestVisionOsPlayer(videoId, nextVisitor(), signal, previewSignal)
    let reason = fallbackReason(response.data, videoId)
    // YouTube assigns the experiment per visitor, so another one usually plays in full
    if (reason === STREAMS_TOKEN_EXPERIMENT_REASON) {
      response = await requestVisionOsPlayer(videoId, nextVisitor(), signal, previewSignal)
      reason = fallbackReason(response.data, videoId)
    }
    if (reason !== null) {
      console.warn(`Using the WEB streams for ${videoId}: ${reason}`)
      return null
    }
    return { data: response.data, session: response.session, receivedAt: Date.now(), parsedInfo: null }
  } catch (error) {
    if (previewSignal?.aborted) return null
    console.warn('Using the WEB streams for %s, as the visionOS request failed', videoId, error)
    return null
  }
}

/**
 * Sends one visionOS /player request with the given visitor data.
 * @param {string} videoId
 * @param {Promise<string>} visitor
 * @param {AbortSignal} signal
 * @param {AbortSignal} [previewSignal]
 * @returns {Promise<{ data: any, session: import('youtubei.js').Session }>}
 */
async function requestVisionOsPlayer(videoId, visitor, signal, previewSignal) {
  const [visitorData, session] = await Promise.all([waitUnlessAborted(visitor, signal), getVisionOsActionsSession()])
  // The pooled visitor request keeps running for the next video
  signal.throwIfAborted()
  // Build the request like youtubei.js does for `client: 'VISIONOS'`, but on a
  // copy, so the shared session never carries a video's visitor data.
  const visionOs = Constants.CLIENTS.VISIONOS
  const context = JSON.parse(JSON.stringify(session.context))
  Object.assign(context.client, {
    clientName: visionOs.NAME,
    clientVersion: visionOs.VERSION,
    deviceMake: visionOs.DEVICE_MAKE,
    deviceModel: visionOs.DEVICE_MODEL,
    platform: 'MOBILE',
    osName: visionOs.OS_NAME,
    osVersion: visionOs.OS_VERSION,
    userAgent: visionOs.USER_AGENT,
    // The shared session keeps the content language it was created with
    hl: getLocalContentLanguage(),
    visitorData,
  })
  delete context.client.browserName
  delete context.client.browserVersion
  // The session already requests the content language, which the watch page may predate
  if (lastWatchPageClient?.client?.gl !== undefined) context.client.gl = lastWatchPageClient.client.gl

  const fetchPlayer = () => localApiFetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false&alt=json', {
    method: 'POST',
    ...(previewSignal && { skipNetworkRecovery: true }),
    headers: {
      Accept: '*/*',
      'Accept-Language': '*',
      'Content-Type': 'application/json',
      'User-Agent': visionOs.USER_AGENT,
      'X-Goog-Visitor-Id': visitorData,
      'X-Youtube-Client-Name': Constants.CLIENT_NAME_IDS.VISIONOS,
      'X-Youtube-Client-Version': visionOs.VERSION,
    },
    body: JSON.stringify({ videoId, racyCheckOk: true, contentCheckOk: true, context }),
    signal,
  })
  const response = await (previewSignal ? withoutNetworkRecovery(fetchPlayer) : fetchPlayer())
  if (!response.ok) throw new Error(`visionOS /player responded with HTTP ${response.status}`)
  return { data: await response.json(), session }
}

/**
 * Whether to request the video as the signed-in YouTube account, because YouTube
 * asks signed-out viewers to sign in, as for a bot check, an IP block, or an age restriction.
 * @param {any} webPlayerData the signed-out /player response
 * @param {boolean} requested whether the user asked to play this video with the account,
 *   which otherwise only happens with the setting that does it for every such video
 */
function shouldRequestAccountPlayer(webPlayerData, requested) {
  if (!(requested || store.getters.getYouTubeAccountPlayback) || !isSignedInToYouTube(store.getters)) return false
  const playability = webPlayerData?.playabilityStatus
  if (playability?.status === 'LOGIN_REQUIRED') return true
  if (playability?.status !== 'UNPLAYABLE') return false
  // The user asked after the error, which judged the reason in English. Its
  // language here is the content language's, like an unplayable "Please sign in".
  return requested || playability.reason === 'Please sign in' ||
    playability.reason === 'Sign in to confirm your age' || isAgeRestrictedPlayability(playability)
}

/**
 * Requests the video as the signed-in YouTube account, see `shouldRequestAccountPlayer`.
 * @param {string} videoId
 * @param {any} webPlayerData the signed-out /player response
 * @param {number | undefined} signatureTimestamp
 * @returns {Promise<{ data: any, client: { clientName: string, clientVersion: string, osName: string, osVersion: string } } | null>}
 *   `null` unless the account can play the video
 */
async function requestAccountPlayerResponse(videoId, webPlayerData, signatureTimestamp) {
  const playability = webPlayerData?.playabilityStatus
  try {
    // Imported when needed, as the account's module imports this one
    const { getYouTubeAccountPlayerResponse } = await import('./youtube-account')
    const response = await getYouTubeAccountPlayerResponse(videoId, signatureTimestamp)
    const { playabilityStatus, streamingData, videoDetails } = response.data
    const hasManifest = !!(streamingData?.hlsManifestUrl || streamingData?.dashManifestUrl)
    // Ongoing streams play only from a manifest
    const hasStreams = videoDetails?.isLive
      ? hasManifest
      : hasManifest || streamingData?.adaptiveFormats?.length > 0 || streamingData?.formats?.length > 0
    if (playabilityStatus?.status !== 'OK' || videoDetails?.videoId !== videoId || !hasStreams) {
      console.warn(`The YouTube account cannot play ${videoId} either: ${playabilityStatus?.status}: ${playabilityStatus?.reason}`)
      return null
    }
    console.warn(`Playing ${videoId} with the YouTube account, as YouTube asked to sign in: ${playability.reason}`)
    return response
  } catch (error) {
    console.warn(`Could not request ${videoId} with the YouTube account`, error)
    return null
  }
}

// A prefetched or played visionOS response can start the same video again for
// this long. Its streams stay valid for hours, and it keeps the visitor data of
// that video, so reusing it links no other video to it.
const VISIONOS_STREAMS_REUSE_MS = 10 * 60 * 1000
const VISIONOS_STREAMS_CACHE_SIZE = 8

/** @type {Map<string, { request: Promise<VisionOsStreams | null>, startedAt: number }>} */
let visionOsStreamsCache = new Map()

/**
 * @param {string} videoId
 * @param {Promise<VisionOsStreams | null>} request
 */
function rememberVisionOsStreams(videoId, request) {
  const entry = { request, startedAt: Date.now() }
  visionOsStreamsCache.delete(videoId)
  visionOsStreamsCache.set(videoId, entry)
  while (visionOsStreamsCache.size > VISIONOS_STREAMS_CACHE_SIZE) {
    visionOsStreamsCache.delete(visionOsStreamsCache.keys().next().value)
  }
  // Without streams, the next load of the video asks again
  request.then(streams => {
    if (streams === null && visionOsStreamsCache.get(videoId) === entry) visionOsStreamsCache.delete(videoId)
  })
}

/**
 * The visionOS streams of a video, reusing a recent prefetched or played response.
 * @param {string} videoId
 * @param {AbortSignal} [previewSignal]
 * @returns {Promise<VisionOsStreams | null>}
 */
function getVisionOsStreams(videoId, previewSignal) {
  // The response lacks the category, which tells whether the default speed applies
  if (!previewSignal && Number(store.getters.getDefaultPlayback) !== 1) isMusicCategory(videoId, getLocalVideoCategory)
  const cache = visionOsStreamsCache
  const cached = cache.get(videoId)
  if (cached && Date.now() - cached.startedAt < VISIONOS_STREAMS_REUSE_MS && isVisionOsStreamsEnabled(videoId)) {
    return cached.request
  }
  if (previewSignal) {
    // A click can cancel the hover. Share only completed previews with Watch.
    const preview = requestVisionOsStreams(videoId, undefined, previewSignal)
    preview.then(streams => {
      if (streams && !previewSignal.aborted && cache === visionOsStreamsCache && cache.get(videoId) === cached) {
        rememberVisionOsStreams(videoId, preview)
      }
    })
    return preview
  }
  const request = requestVisionOsStreams(videoId)
  rememberVisionOsStreams(videoId, request)
  return request
}

/**
 * Reuse the same /player request on a subsequent click. Hovering needs
 * neither watch metadata nor the audio and high-quality media prefetch.
 * @param {string} videoId
 * @param {AbortSignal} signal
 */
export async function getLocalPreviewFormats(videoId, signal) {
  if (!process.env.SUPPORTS_LOCAL_API || !isVisionOsStreamsEnabled(videoId)) return []
  const streams = await getVisionOsStreams(videoId, signal)
  return streams?.data.streamingData.adaptiveFormats ?? []
}

/**
 * The response with the validity its streams have left, as youtubei.js counts
 * their expiry from when it parses the response.
 * @param {VisionOsStreams} streams
 */
function getVisionOsStreamsData({ data, receivedAt }) {
  const expiresInSeconds = Number(data.streamingData?.expiresInSeconds)
  const ageSeconds = Math.floor((Date.now() - receivedAt) / 1000)
  if (!Number.isFinite(expiresInSeconds) || ageSeconds <= 0) return data
  return {
    ...data,
    streamingData: { ...data.streamingData, expiresInSeconds: String(Math.max(expiresInSeconds - ageSeconds, 0)) }
  }
}

/**
 * Whether playback loads of the built-in engine try the visionOS streams. They
 * lack the SABR and legacy formats that the user may have chosen instead.
 * @param {string} [videoId] also checks whether googlevideo refused this video's streams
 */
function wantsVisionOsStreams(videoId) {
  return store.getters.getBuiltInStreams !== 'sabr' && store.getters.getDefaultVideoFormat !== 'legacy' &&
    isVisionOsStreamsEnabled(videoId)
}

/**
 * Whether a visionOS response can start playback before the WEB metadata
 * arrives. Panoramic videos need the WEB session for their HLS rendition.
 * @param {any} data
 */
function canStartFromVisionOsStreams(data) {
  return data.playerConfig?.vrConfig?.partialSpherical !== true &&
    data.streamingData.adaptiveFormats.every(format => !format.projectionType || format.projectionType === 'RECTANGULAR')
}

/**
 * The video the viewer most recently pressed or opened, whose media the
 * prefix cache fetches ahead.
 * @type {string | null}
 */
let mediaIntentVideoId = null

/**
 * The video expected to play next, such as the next Short, whose media the
 * prefix cache fetches ahead.
 * @type {string | null}
 */
let mediaUpcomingVideoId = null

/**
 * Records the video the viewer opens, which also stops prefetching the one they left.
 * @param {string} videoId
 */
function setMediaIntent(videoId) {
  mediaIntentVideoId = videoId
  setMediaIntentVideo(videoId)
}

/** @type {Map<string, number>} */
const warmedGoogleVideoHosts = new Map()
// Browsers close a connection that nothing used after about ten seconds
const GOOGLE_VIDEO_WARM_INTERVAL_MS = 5000

/**
 * Starts streaming the initial bytes (`init` + `index` + Segment 0, or `init` +
 * `index` + resumed segment) of a visionOS response's predicted starting video
 * and audio tracks, and pre-warms MediaCapabilities for all of its tracks so
 * Shaka mounts and starts decoding in a single round trip. Falls back to a
 * one-byte connection warm when a response lacks byte ranges.
 * @param {any} data
 * @param {string} [videoId]
 * @param {{ kind?: 'intent' | 'upcoming', indexOnly?: boolean, startTime?: number, connectionOnly?: boolean }} [options]
 *   `connectionOnly` only opens the connection, for loads that won't play right away
 */
function warmGoogleVideoConnection(data, videoId = data?.videoDetails?.videoId ?? '', options = {}) {
  const formats = data?.streamingData?.adaptiveFormats ?? []
  const kind = options.kind ?? 'intent'
  // A late response for a video the viewer has since left must not replace the current one's prefetch
  if (kind === 'intent' && options.connectionOnly !== true && videoId !== mediaIntentVideoId) return
  // Nor may one for a video that is no longer next replace the newer upcoming prefetch, or
  // one that arrives once the network became metered load the upcoming video meanwhile
  if (kind === 'upcoming' && (videoId !== mediaUpcomingVideoId || arePreloadsPausedByNetwork(store.getters))) return
  const hasByteRanges = formats.some(format => typeof format?.url === 'string' && Number(format?.indexRange?.end) > 0)
  if (hasByteRanges && options.connectionOnly !== true) {
    const historyEntry = videoId && store.getters.getRememberHistory && options.startTime === undefined
      ? store.getters.getHistoryCacheById?.[videoId]
      : null
    const historyStartTime = historyEntry && !historyEntry.isWatched && Number(historyEntry.watchProgress) > 2
      ? Number(historyEntry.watchProgress)
      : 0
    // Shorts start where the viewer left them in the feed, not at their history position
    const startTime = options.startTime === undefined ? historyStartTime : Number(options.startTime)
    const saveData = store.getters.getBufferAhead <= 15 || Boolean(globalThis.navigator?.connection?.saveData)
    // Start with the quality the player will, as in the watch view's initializeVideoQuality
    const quality = String(getSavedChannelPreference(store, data?.videoDetails?.channelId, 'videoQuality') ?? store.getters.getDefaultQuality)
    const audioLanguage = getSavedChannelPreference(store, data?.videoDetails?.channelId, 'audioTrack')
    const networkQualityLimit = getNetworkQualityLimit(store.getters.getMeteredNetworkQualityLimit, store.getters.getRoamingQualityLimit)
    prefetchVisionOsMedia(videoId, data, {
      kind,
      startTime,
      exactStart: options.startTime !== undefined,
      indexOnly: options.indexOnly ?? (kind === 'upcoming' && saveData),
      // Below every quality while nobody sees the video, which picks the lowest one
      defaultQuality: videoOffScreen.value ? '1' : limitQuality(quality, networkQualityLimit),
      defaultVideoFormat: store.getters.getDefaultVideoFormat,
      preferredVideoCodec: store.getters.getPreferredVideoCodec,
      fallbackVideoCodec: store.getters.getFallbackVideoCodec,
      networkQualityLimit,
      audioLanguage: typeof audioLanguage === 'string' ? audioLanguage : null,
    }).catch(() => {})
    return
  }

  if (!process.env.IS_ELECTRON && !process.env.IS_ANDROID) return
  const url = (formats.find(format => format.mimeType?.startsWith('audio/')) ?? formats[0])?.url
  if (typeof url !== 'string') return
  // The player will request the backup server instead when the user always wants it
  // or the assigned node did not respond, so warm the connection to that one
  const warmUrl = new URL(avoidUnreachableGoogleVideoHost(url))
  const lastWarmed = warmedGoogleVideoHosts.get(warmUrl.hostname)
  if (lastWarmed !== undefined && Date.now() - lastWarmed < GOOGLE_VIDEO_WARM_INTERVAL_MS) return
  warmedGoogleVideoHosts.set(warmUrl.hostname, Date.now())
  warmUrl.searchParams.set('range', '0-0')
  // Like the player's requests, this one has its own deadline instead of the recovery queue
  withoutNetworkRecovery(() => window.fetch(warmUrl, {
    mode: 'no-cors',
    cache: 'no-store',
    signal: AbortSignal.timeout(VISIONOS_STREAMS_TIMEOUT_MS),
  })).catch(() => {})
}

/**
 * Starts loading the streams of a video the viewer is about to watch, such as
 * one they are pressing or the next one to autoplay, so its Watch page finds
 * them ready.
 * @param {string} videoId
 * @param {{ warmConnection?: boolean, startTime?: number }} [options] whether playback follows
 *   right away, so the connection to the streams' server should be opened too, and where
 *   playback starts, which defaults to the video's history position
 */
export function prefetchLocalVideoStreams(videoId, { warmConnection = true, startTime } = {}) {
  // Also when another backend loads the video, so the prefetch of the one left stops
  if (warmConnection) setMediaIntent(videoId)
  else mediaUpcomingVideoId = videoId
  if (!process.env.SUPPORTS_LOCAL_API || store.getters.getBackendPreference !== 'local' ||
    (supportsYtDlp && store.getters.getVideoPlaybackEngine === 'yt-dlp') || !wantsVisionOsStreams(videoId)) return
  const request = getVisionOsStreams(videoId)
  request.then(streams => {
    if (!streams) return
    warmGoogleVideoConnection(streams.data, videoId, { kind: warmConnection ? 'intent' : 'upcoming', startTime })
  })
}

/**
 * Forgets what YouTube answered the previous IP address, after the IP block
 * recovery script may have replaced it: the captcha and /next refusals, the
 * visionOS streams and visitor data issued to it, and the watch page's client,
 * whose country follows the address.
 */
export function forgetLocalApiIpAddressState() {
  sessionStorage.removeItem('playerHtmlHomepageFallback')
  sessionStorage.removeItem(WATCH_NEXT_REFUSED_KEY)
  // Pending previews and refreshes must not refill the cache for the new IP.
  visionOsStreamsCache = new Map()
  clearMediaPrefixCache()
  spareVisitorData = null
  lastWatchPageClient = null
}

/**
 * YouTube refuses many /next requests from IPs it throttles, such as Tor exits,
 * while /player still answers, but often answers a later attempt.
 * @template T
 * @param {() => Promise<T>} request
 * @param {number} [retries]
 * @returns {Promise<T>}
 */
function retryRefusedWatchNext(request, retries = 1) {
  return request().catch(error => {
    if (retries === 0 || classifyRequestFailure(error) !== 'http') throw error
    return retryRefusedWatchNext(request, retries - 1)
  })
}

// When YouTube refused /next, later videos read its data from the watch page for
// this long instead of waiting for another refusal, which takes it several seconds
const WATCH_NEXT_REFUSAL_MEMORY_MS = 10 * 60_000
const WATCH_NEXT_REFUSED_KEY = 'watchNextRefused'

/**
 * The /next data that the watch page embeds. On throttled connections, such as
 * Tor, the watch page arrives far more often than /next does, and sooner than
 * YouTube refuses a /next request.
 * @param {string} videoId
 * @param {(input, init) => Promise<Response>} fetchFunc
 * @param {string} language the YouTube `hl` code of the session that parses it
 * @returns {Promise<any>} `null` when the page is unavailable or lacks the video's metadata
 */
async function getWatchPageNextResponse(videoId, fetchFunc, language) {
  // It only redirects to the captcha for a while once it did
  if (Date.now() - Number(sessionStorage.getItem('playerHtmlHomepageFallback')) < WATCH_PAGE_RETRY_DELAY_MS) return null
  try {
    const { htmlPage } = await getHTMLPage(`https://www.youtube.com/watch?v=${videoId}&bpctr=9999999999&has_verified=1&hl=${language}`, 'watch', fetchFunc, language)
    const nextResponse = htmlPage.match(/(?:window\s*\[\s*["']ytInitialData["']\s*\]|ytInitialData)\s*=\s*(\{.+?\});/)?.[1]
    const data = nextResponse ? JSON.parse(nextResponse) : null
    const contents = data?.contents?.twoColumnWatchNextResults?.results?.results?.contents
    return Array.isArray(contents) && contents.length > 0 ? data : null
  } catch (error) {
    // A post's watch page redirects to the post, which is not a captcha
    if (error.isIpBlock && !(error.isRedirect && await getLocalPostIdOfVideoId(videoId))) {
      sessionStorage.setItem('playerHtmlHomepageFallback', String(Date.now()))
    }
    console.warn(`Could not read the /next data of ${videoId} from the watch page`, error)
    return null
  }
}

/**
 * Requests /next, or reads its data from the watch page once YouTube refused it.
 * @param {string} videoId
 * @param {() => Promise<{ data: any }>} requestNext
 * @param {(input, init) => Promise<Response>} fetchFunc
 * @param {string} language the YouTube `hl` code of the session
 * @returns {Promise<{ data: any }>}
 */
async function loadWatchNext(videoId, requestNext, fetchFunc, language) {
  // Every refusal restarts the time that later videos skip /next for
  const request = () => requestNext().catch(error => {
    if (classifyRequestFailure(error) === 'http') sessionStorage.setItem(WATCH_NEXT_REFUSED_KEY, String(Date.now()))
    throw error
  })
  const requestedFirst = Date.now() - Number(sessionStorage.getItem(WATCH_NEXT_REFUSED_KEY)) >= WATCH_NEXT_REFUSAL_MEMORY_MS
  if (requestedFirst) {
    try {
      return await request()
    } catch (error) {
      if (classifyRequestFailure(error) !== 'http') throw error
    }
  }
  const data = await getWatchPageNextResponse(videoId, fetchFunc, language)
  // Without the watch page, /next gets three attempts in all
  return data ? { data } : await retryRefusedWatchNext(request, requestedFirst ? 1 : 2)
}

/**
 * Requests /player and /next directly with a locally generated session. The
 * watch page takes about a second longer, as YouTube only sends its end, with
 * the embedded responses, once /next is ready. Only BotGuard needs the page's
 * challenge, so this works once an attestation exists.
 * @param {string} videoId
 * @param {(input, init) => Promise<Response>} fetchFunc
 * @param {import('googlevideo/protos').ReloadPlaybackContext | undefined} reloadPlaybackContext
 * @returns {Promise<{ session: import('youtubei.js').Session, player: import('youtubei.js').Player, playerResponse: any, poToken: string, nextRequest: Promise<any> } | { fallbackReason: string, refused: boolean } | null>}
 *   `null` without an attestation. A `refused` fallback is YouTube's answer, not a lost connection.
 */
async function requestDirectPlayer(videoId, fetchFunc, reloadPlaybackContext) {
  if (backgroundAttestation) return null
  const poToken = await mintContentPoTokenFromAttestation(videoId).catch(() => null)
  if (!poToken) return null

  // Cancels /next when the watch page has to be loaded instead
  const abortController = new AbortController()
  try {
    const { session } = await createInnertube({ generateSessionLocally: true, fetchFunc, signal: abortController.signal })
    const client = lastWatchPageClient?.client
    for (const field of DIRECT_PLAYER_CLIENT_FIELDS) {
      if (client?.[field] !== undefined) session.context.client[field] = client[field]
    }

    const nextRequest = loadWatchNext(
      videoId,
      () => session.actions.execute('/next', { videoId, racyCheckOk: true, contentCheckOk: true }),
      (input, init) => fetchFunc(input, { ...init, signal: abortController.signal }),
      session.context.client.hl
    )
    // A late failure is handled by the watch view, and a fallback discards it
    nextRequest.catch(() => {})

    const player = await loadPlayerScript(lastWatchPageClient?.playerId)
    session.player = player

    const { data: playerResponse } = await session.actions.execute('/player', {
      videoId,
      racyCheckOk: true,
      contentCheckOk: true,
      playbackContext: {
        contentPlaybackContext: {
          vis: 0,
          splay: false,
          lactMilliseconds: '-1',
          signatureTimestamp: player.signature_timestamp
        },
        ...(reloadPlaybackContext && { reloadPlaybackContext })
      },
      serviceIntegrityDimensions: { poToken }
    })

    const fallbackReason = getDirectPlayerFallbackReason(playerResponse)
    if (fallbackReason !== null) {
      abortController.abort()
      return { fallbackReason, refused: true }
    }
    return { session, player, playerResponse, poToken, nextRequest }
  } catch (error) {
    abortController.abort()
    return { fallbackReason: String(error?.message ?? error), refused: classifyRequestFailure(error) === 'http' }
  }
}

/**
 * Adds the late /next response to a video info that was built without it.
 * @param {import('youtubei.js').YT.VideoInfo} info the processed video info
 * @param {{ data: any }} playerResponse the /player response it was built from
 * @param {{ data: any }} nextResponse
 * @param {import('youtubei.js').Actions} actions
 */
export function mergeLateWatchNext(info, playerResponse, nextResponse, actions) {
  normalizeVideoPopularityResponse(nextResponse.data)
  const merged = new YT.VideoInfo([playerResponse, nextResponse], actions, info.cpn)
  // The playback data was deciphered and adjusted after the player response arrived
  adoptPlaybackData(merged, info)
  return {
    info: merged,
    contentDisclosures: extractLocalContentDisclosures(merged),
    infoPanels: extractLocalInfoPanels(merged),
  }
}

/**
 * The explanation below the reason why YouTube can't play a video, such as which
 * restriction applies, from either kind of error screen.
 * @param {any} playabilityStatus the playability status of a youtubei.js `VideoInfo`
 * @returns {string | undefined}
 */
export function getPlayabilitySubreason(playabilityStatus) {
  const screen = playabilityStatus?.error_screen
  return screen?.subreason?.text || screen?.content?.description?.text || undefined
}

/**
 * Whether the uploader or a rights holder blocked the video in the viewer's country.
 * @param {any} playability the raw `playabilityStatus` of an English /player response
 * @returns {boolean}
 */
export function isRegionRestrictedPlayability(playability) {
  return playability?.status === 'UNPLAYABLE' && isRegionRestrictedReason(getPlayabilityReasonText(playability))
}

/**
 * Whether an unplayable video is one that YouTube sells or rents, such as a movie.
 * YouTube only offers each listing in some countries, and elsewhere just calls it
 * unavailable, without the "requires payment" reason it gives where it is offered.
 * @param {any} playerResponse the raw /player response
 * @param {any} englishPlayability the raw English playability status, or `null` when it is unknown
 * @returns {'offered' | 'not-offered' | 'unknown' | null} `not-offered` when YouTube doesn't offer it in the viewer's
 *   country, `unknown` without the English reason that tells
 */
export function getPaidContentAvailability(playerResponse, englishPlayability) {
  if (playerResponse?.playabilityStatus?.status !== 'UNPLAYABLE' ||
    playerResponse.microformat?.playerMicroformatRenderer?.hasYpcMetadata !== true) {
    return null
  }
  if (!englishPlayability) return 'unknown'
  return /\brequires payment\b/i.test(getPlayabilityReasonText(englishPlayability)) ? 'offered' : 'not-offered'
}

/**
 * Replaces the reason why a video can't play with YouTube's English one, as only English
 * reasons such as "Private video" or "Sign in to confirm your age" are recognized.
 * Keeps the reason in the content language when the English request fails or disagrees.
 * @param {YT.VideoInfo} info
 * @param {string} videoId
 * @returns {Promise<any>} the raw English playability status, or `null` when it is unknown
 */
async function useEnglishPlayabilityReason(info, videoId) {
  try {
    // Optional, so a stalled request mustn't hold up the embedded player fallback
    const innertube = await createInnertube({ language: 'en', signal: AbortSignal.timeout(10000) })
    const { data } = await innertube.actions.execute('/player', {
      videoId,
      racyCheckOk: true,
      contentCheckOk: true,
      parse: false
    })
    const playability = data?.playabilityStatus
    if (playability?.status !== info.playability_status.status) return null

    // Only the reason, as the English screen can lack the original's trailer or offer
    const errorReason = playability.errorScreen?.playerErrorMessageRenderer?.reason
    const reason = playability.reason || errorReason?.simpleText || errorReason?.runs?.map(run => run.text).join('')
    if (reason) info.playability_status.reason = reason
    return playability
  } catch (error) {
    console.warn(`Could not get the English reason why ${videoId} can't play`, error)
    return null
  }
}

/**
 * Keeps the playback data of the video info that playback started with.
 * @param {import('youtubei.js').YT.VideoInfo} target the later video info
 * @param {import('youtubei.js').YT.VideoInfo} source the one playback uses
 */
function adoptPlaybackData(target, source) {
  target.playability_status = source.playability_status
  target.streaming_data = source.streaming_data
  target.captions = source.captions
  target.storyboards = source.storyboards
  target.basic_info.start_timestamp = source.basic_info.start_timestamp
  target.basic_info.duration = source.basic_info.duration
}

/**
 * @param {import('youtubei.js').YTNodes.PlayerCaptionsTracklist | undefined} captions
 * @param {string | undefined} poToken
 * @param {string} captionClientName
 */
function prepareCaptionUrls(captions, poToken, captionClientName) {
  for (const captionTrack of captions?.caption_tracks ?? []) {
    const url = new URL(captionTrack.base_url)

    if (poToken) {
      url.searchParams.set('potc', '1')
      url.searchParams.set('pot', poToken)
    }
    url.searchParams.set('c', captionClientName)

    // Remove &xosf=1 as it adds `position:63% line:0%` to the subtitle lines
    // placing them in the top right corner
    url.searchParams.delete('xosf')

    captionTrack.base_url = url.toString()
  }
}

// How long a video that visionOS refuses waits for the WEB client to tell whether it is paid
const APPLE_TV_PAID_CHECK_MS = 2000

/**
 * Loads a video for the Apple TV app, which plays YouTube's HLS manifests:
 * the visionOS client's streams and the metadata of /next. Without the watch
 * page, the player script and a PO token, it needs neither BotGuard, which
 * tvOS cannot attest, nor much script parsing, which is slow there without a JIT.
 * @param {string} id
 * @returns {Promise<import('youtubei.js').YT.VideoInfo | null>} `null` when the request failed. A video
 *   visionOS cannot play has its playability status and reason.
 */
export async function getLocalAppleTvVideoInfo(id) {
  const nextRequest = createInnertube({ generateSessionLocally: true }).then(async ({ session }) => ({
    session,
    nextResponse: await session.actions.execute('/next', { videoId: id, racyCheckOk: true, contentCheckOk: true }),
  }))
  // A refused video comes back without its metadata from here.
  nextRequest.catch(() => {})
  // Unlike the other apps, which use the direct streams, this needs only the
  // manifest, which live streams have too.
  // A refusal, such as for videos made for kids, comes back with its reason.
  const visionOsStreams = await requestVisionOsStreams(id, (playerResponse, videoId) => {
    const playability = playerResponse?.playabilityStatus
    if (playability?.status === 'OK' && typeof playerResponse.streamingData?.hlsManifestUrl !== 'string') return 'no HLS manifest'
    return playability?.status && (playerResponse.videoDetails?.videoId ?? videoId) === videoId ? null : 'response for another video'
  })
  if (!visionOsStreams) return null
  const playability = visionOsStreams.data.playabilityStatus
  const status = playability.status
  // VideoInfo rejects this status without its reason.
  if (status === 'ERROR') {
    const reason = typeof playability.reason === 'string' && playability.reason ? playability.reason : 'This video is unavailable'
    const description = playability.errorScreen?.playerInterstitialRenderer?.content?.interstitialViewModel?.description?.content
    throw new Error(description && description !== reason ? `${reason}: ${description}` : reason)
  }
  if (status !== 'OK' && status !== 'LIVE_STREAM_OFFLINE') {
    const info = new YT.VideoInfo([{ data: visionOsStreams.data }], visionOsStreams.session.actions, Utils.generateRandomString(16))
    // visionOS calls paid videos, such as movies, unavailable or blocked in the viewer's country.
    // Only the WEB client tells, which mustn't hold up the error for long.
    const webPlayer = status === 'UNPLAYABLE'
      ? await withTimeoutFallback(
          visionOsStreams.session.actions.execute('/player', { videoId: id, racyCheckOk: true, contentCheckOk: true, parse: false }).catch(() => null),
          APPLE_TV_PAID_CHECK_MS,
          null
        )
      : null
    if (getPaidContentAvailability(webPlayer?.data, null) !== null) {
      info.playability_status.reason = 'This video requires payment to watch'
      info.playability_status.error_screen = undefined
    }
    return info
  }
  const { session, nextResponse } = await nextRequest
  normalizeVideoPopularityResponse(nextResponse.data)
  const info = new YT.VideoInfo([{ data: visionOsStreams.data }, nextResponse], session.actions, Utils.generateRandomString(16))
  prepareCaptionUrls(info.captions, undefined, 'VISIONOS')
  return info
}

// Set once a video loaded YouTube's player script, which the idle refresh then keeps current
const PLAYER_SCRIPT_LOADED_KEY = 'playerScriptLoaded'

/**
 * Loads YouTube's player script, parsing an uncached one in a worker.
 * @param {string | undefined} playerId
 * @returns {Promise<import('youtubei.js').Player>}
 */
function loadPlayerScript(playerId, fetch = localApiFetch) {
  const player = createBackgroundPlayer(
    process.env.IS_ELECTRON ? new PlayerCache() : new UniversalCache(false),
    fetch,
    playerId,
    runBackgroundJob
  )
  player.then(() => {
    try {
      globalThis.localStorage?.setItem(PLAYER_SCRIPT_LOADED_KEY, '1')
    } catch {}
  }, () => {})
  return player
}

/**
 * Loads and caches YouTube's current player script while the app is idle, so
 * the first video after YouTube updates it does not wait for it. A fresh
 * install loads its first script with its first video instead. The refresh is
 * optional, so its requests stay out of the recovery queue that other YouTube
 * requests would wait in after a failure.
 */
export async function prepareLocalPlayerScript() {
  if (globalThis.localStorage?.getItem(PLAYER_SCRIPT_LOADED_KEY) !== '1') return
  await loadPlayerScript(undefined, (input, init) => withoutNetworkRecovery(() => localApiFetch(input, { ...init, skipNetworkRecovery: true })))
}

/**
 * Requests fresh visionOS streams for a video whose streams expired.
 * @param {string} id
 * @param {string} cpn
 * @returns {Promise<import('youtubei.js').YT.VideoInfo | null>}
 */
async function refreshVisionOsVideoInfo(id, cpn) {
  clearMediaPrefixCache()
  // Before the request, so a video opened meanwhile takes the intent over
  setMediaIntent(id)
  const cache = visionOsStreamsCache
  const streams = isVisionOsStreamsEnabled(id) ? await requestVisionOsStreams(id) : null
  if (cache !== visionOsStreamsCache) return null
  const refreshed = streams && new YT.VideoInfo([{ data: streams.data }], streams.session.actions, cpn)
  if (!refreshed || !(refreshed.streaming_data?.expires > new Date())) {
    // The page reload that follows must not start again with the failed or expired streams
    visionOsStreamsCache.delete(id)
    return refreshed
  }
  rememberVisionOsStreams(id, Promise.resolve(streams))
  warmGoogleVideoConnection(streams.data, id, { kind: 'intent' })
  prepareCaptionUrls(refreshed.captions, undefined, 'VISIONOS')
  return refreshed
}

/**
 * Plays a video from its visionOS response alone, before the WEB metadata
 * arrives. That metadata, and the /next data, come with `watchNextPromise`.
 * @param {string} id
 * @param {VisionOsStreams} streams
 * @param {ReturnType<typeof loadLocalVideoInfo>} fullInfo the regular load, which keeps going
 */
function createVisionOsVideoInfo(id, streams, fullInfo) {
  const data = getVisionOsStreamsData(streams)
  const cpn = Utils.generateRandomString(16)
  const info = streams.parsedInfo ?? (() => {
    const parsed = new YT.VideoInfo([{ data }], streams.session.actions, cpn)
    prepareCaptionUrls(parsed.captions, undefined, 'VISIONOS')
    streams.parsedInfo = parsed
    return parsed
  })()
  const { clientName, clientVersion, osName, osVersion } = streams.session.context.client

  const watchNextPromise = fullInfo.then(async full => {
    let watchNextFailed = false
    const late = full.watchNextPromise
      ? await full.watchNextPromise.catch(() => { watchNextFailed = true; return null })
      : null
    const lateInfo = late?.info ?? full.info
    adoptPlaybackData(lateInfo, info)
    return {
      ...full,
      ...late,
      // The WEB metadata arrived, but not the /next data
      watchNextFailed,
      info: lateInfo,
      // Playback already uses these streams. It does not depend on the watch page.
      watchPageIpBlocked: false,
      contentDisclosures: extractLocalContentDisclosures(lateInfo),
      infoPanels: extractLocalInfoPanels(lateInfo),
      watchNextPromise: undefined,
    }
  })
  // A late failure is handled by the watch view
  watchNextPromise.catch(() => {})

  return {
    info,
    poToken: undefined,
    clientInfo: { clientName: Constants.CLIENT_NAME_IDS[clientName], clientVersion, osName, osVersion },
    adEndTimeUnixMs: streams.receivedAt + extractTotalAdTimeMilliseconds(data),
    paidPromotionDurationMs: getPaidPromotionDurationMs(data),
    paidPromotionPromise: fullInfo.then(full => full.paidPromotionPromise, () => null),
    isPremiere: getLocalPremiereState(data.videoDetails),
    isLiveDvrEnabled: getLiveDvrEnabled(data.videoDetails),
    watchPageIpBlocked: false,
    androidLiveHlsManifestUrl: null,
    androidLiveDashManifestUrl: null,
    musicMediaType: classifyMusicMediaType(data.videoDetails?.musicVideoType),
    contentDisclosures: null,
    infoPanels: null,
    getVrHlsManifest: async () => null,
    isVr180: false,
    refreshVisionOsStreams: () => refreshVisionOsVideoInfo(id, cpn),
    loadLegacyFormats: null,
    watchNextPromise,
  }
}

/**
 * @typedef {object} LocalVideoInfoOptions
 * @property {() => boolean} [shouldGeneratePoToken]
 * @property {import('googlevideo/protos').ReloadPlaybackContext} [reloadPlaybackContext]
 * @property {boolean} [lateWatchNext] whether the load may return before its metadata, see `getLocalVideoInfo`
 * @property {() => Promise<void>} [afterPlaybackStarts] resolves once optional requests can no
 *   longer slow down the start of playback
 * @property {boolean} [useYouTubeAccount] plays the video with the YouTube account if YouTube
 *   asks to sign in, even when the setting that does so for every video is off
 * @property {number} [startTime] where playback starts, for prefetching its media, when it
 *   doesn't start at the video's history position
 * @property {AbortSignal} [signal] the signal of the watch page, player and `/next` requests,
 *   such as one that fails them over to the other API (see `createFailOverSignal`)
 * @property {import('./reload-player-metadata.js').PlaybackMetadata} [playbackMetadata] the
 *   caller's record of its playbacks' metadata, which fills in what a reload's response lacks
 */

/**
 * @param {string} id
 * @param {LocalVideoInfoOptions} [options]
 *   With `lateWatchNext`, the load returns as soon as visionOS provides the streams,
 *   and a load that already has an attestation can skip the watch page. Its result
 *   then lacks the WEB metadata or the /next data, which `watchNextPromise` resolves to.
 * @returns {Promise<{
 *   info: import('youtubei.js').YT.VideoInfo,
 *   poToken: string | undefined,
 *   mintPoToken?: (() => Promise<string | undefined>) | null,
 *   clientInfo: {
 *     clientName: number,
 *     clientVersion: string,
 *     osName: string,
 *     osVersion: string
 *   },
 *   adEndTimeUnixMs: number,
 *   paidPromotionDurationMs: number | null,
 *   paidPromotionPromise: Promise<number | null>,
 *   isPremiere: boolean | undefined,
 *   isLiveDvrEnabled: boolean | undefined,
 *   watchPageIpBlocked: boolean,
 *   triedYouTubeAccount?: boolean,
 *   isAgeRestricted?: boolean,
 *   isRegionRestricted?: boolean,
 *   paidContent?: 'offered' | 'not-offered' | 'unknown' | null,
 *   paidTrailer?: 'offered' | 'not-offered' | 'unknown' | null,
 *   availableCountries?: string[],
 *   androidLiveHlsManifestUrl: string | null,
 *   androidLiveDashManifestUrl: string | null,
 *   getVrHlsManifest: () => Promise<string | null>,
 *   isVr180?: boolean,
 *   refreshVisionOsStreams?: (() => Promise<import('youtubei.js').YT.VideoInfo | null>) | null,
 *   loadLegacyFormats?: (() => Promise<import('youtubei.js').Misc.Format[]>) | null,
 *   contentDisclosures: { label: string, description: string, attribution: string }[] | null,
 *   infoPanels: LocalInfoPanel[] | null,
 *   musicMediaType: import('../player/musicMediaType').MusicMediaType,
 *   musicMediaTypePromise?: Promise<import('../player/musicMediaType').MusicMediaType>,
 *   watchNextPromise?: Promise<{ info: import('youtubei.js').YT.VideoInfo, contentDisclosures: { label: string, description: string, attribution: string }[] | null, infoPanels: LocalInfoPanel[] | null }>,
 *   metadataFromPlayback?: boolean
 * }>}
 *   `metadataFromPlayback` means that the reload's response lacked metadata that the
 *   response of the playback it reloads filled in, so YouTube did not just confirm it.
 */
export async function getLocalVideoInfo(id, options = {}) {
  const { shouldGeneratePoToken = () => true, reloadPlaybackContext, lateWatchNext = false, afterPlaybackStarts = async () => {} } = options
  // Playback loads take their streams from visionOS while the metadata loads,
  // unless the user chose SABR or the legacy formats, which visionOS lacks.
  // SABR reloads stay with the WEB streams that requested them.
  const canTryVisionOs = lateWatchNext && !reloadPlaybackContext && wantsVisionOsStreams(id) && shouldGeneratePoToken()
  const visionOsStreamsRequest = canTryVisionOs
    ? getVisionOsStreams(id)
    : Promise.resolve(null)
  // Preloads, such as the Shorts around the current one, pass no playback start
  const playsNow = options.afterPlaybackStarts !== undefined
  if (playsNow) setMediaIntent(id)
  visionOsStreamsRequest.then(streams => streams && warmGoogleVideoConnection(streams.data, id, { kind: 'intent', connectionOnly: !playsNow, startTime: options.startTime }))
  // Hiding videos that aren't family friendly needs the WEB metadata first
  if (!lateWatchNext || store.getters.getShowFamilyFriendlyOnly) {
    return await loadLocalVideoInfo(id, options, visionOsStreamsRequest)
  }

  if (canTryVisionOs) {
    // visionOS usually answers long before the watch page would. Hold the WEB
    // requests back until playback starts so they don't compete with the first
    // segments, but don't let a slow visionOS answer hold up the WEB fallback.
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let headStartTimer
    const early = await Promise.race([
      visionOsStreamsRequest.then(streams => ({ streams })),
      new Promise(resolve => { headStartTimer = setTimeout(resolve, VISIONOS_STREAMS_HEAD_START_MS, null) }),
    ])
    clearTimeout(headStartTimer)
    if (early) {
      const { streams } = early
      if (!streams || !canStartFromVisionOsStreams(streams.data)) {
        return await loadLocalVideoInfo(id, options, Promise.resolve(streams))
      }
      // A cached Short left before it played keeps this result, while its
      // playback start never comes, so its metadata only waits so long
      /** @type {Promise<void>} */
      const playbackStartedOrLate = new Promise(resolve => {
        const timer = setTimeout(resolve, WATCH_PAGE_MAX_DEFER_MS)
        afterPlaybackStarts().catch(() => {}).then(() => {
          clearTimeout(timer)
          resolve()
        })
      })
      const deferredFullInfo = playbackStartedOrLate.then(() => loadLocalVideoInfo(
        id,
        { ...options, afterPlaybackStarts: () => playbackStartedOrLate },
        Promise.resolve(streams)
      ))
      deferredFullInfo.catch(() => {})
      return createVisionOsVideoInfo(id, streams, deferredFullInfo)
    }
  }

  const fullInfo = loadLocalVideoInfo(id, options, visionOsStreamsRequest)
  // The streams usually arrive before the metadata, which then follows
  const first = await Promise.race([
    visionOsStreamsRequest.then(streams => ({ streams })),
    fullInfo.then(() => null, () => null),
  ])
  if (!first?.streams || !canStartFromVisionOsStreams(first.streams.data)) return await fullInfo
  return createVisionOsVideoInfo(id, first.streams, fullInfo)
}

/**
 * Loads a video's metadata and streams from the WEB client, using the visionOS streams when they arrive.
 * @param {string} id
 * @param {LocalVideoInfoOptions} options
 * @param {Promise<VisionOsStreams | null>} visionOsStreamsRequest
 */
async function loadLocalVideoInfo(id, { shouldGeneratePoToken = () => true, reloadPlaybackContext, lateWatchNext = false, afterPlaybackStarts = async () => {}, useYouTubeAccount = false, playbackMetadata, signal }, visionOsStreamsRequest) {
  let responseTime
  let paidPromotionDurationMs = null
  let isPremiere
  let watchPageIpBlocked = false

  const fetchFunc = async (input, init) => {
    if (signal) {
      const requestSignal = init?.signal ?? input?.signal
      init = { ...init, signal: requestSignal ? anyRequestSignal([signal, requestSignal]) : signal }
    }
    if (!(input.url?.startsWith('https://www.youtube.com/youtubei/v1/player'))) {
      return localApiFetch(input, init)
    }

    const response = await localApiFetch(input, init)
    // youtubei.js reports a refusal with its HTTP status. An HTML error page
    // would only fail to parse here.
    if (!response.ok) return response
    const responseText = await response.text()

    responseTime = Date.now()

    const json = JSON.parse(responseText)

    paidPromotionDurationMs ??= getPaidPromotionDurationMs(json)
    isPremiere ??= getLocalPremiereState(json.videoDetails)

    // Need to return a new response object, as you can only read the response body once.
    return new Response(responseText, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers
    })
  }

  let htmlExtracts
  let player

  // Deciphering the streams needs the interpreter right after the watch page loads
  prewarmPlayerScriptEvaluator()

  let direct = null
  let directFallback = null
  if (lateWatchNext && isDirectPlayerEnabled(id) && shouldGeneratePoToken()) {
    direct = await requestDirectPlayer(id, fetchFunc, reloadPlaybackContext)
    if (direct && 'fallbackReason' in direct) {
      directFallback = direct
      console.warn(`Loading ${id} through the watch page instead of /player: ${directFallback.fallbackReason}`)
      direct = null
    }
  }

  try {
    if (direct) {
      htmlExtracts = { session: direct.session, playerResponse: direct.playerResponse }
      player = direct.player
      paidPromotionDurationMs ??= getPaidPromotionDurationMs(direct.playerResponse)
      isPremiere ??= getLocalPremiereState(direct.playerResponse.videoDetails)
    } else {
      htmlExtracts = await getWatchHTMLWatchPage(id, fetchFunc)
    }
    responseTime = Date.now()
  } catch (error) {
    if (!error.isIpBlock) {
      throw error
    }

    watchPageIpBlocked = true

    try {
      const innertube = await createInnertube({
        withPlayer: true,
        generateSessionLocally: false,
        fetchFunc,
      })

      htmlExtracts = { session: innertube.session }
      player = innertube.session.player
    } catch (fallbackError) {
      fallbackError.isIpBlock = true
      throw fallbackError
    }
  }

  if (htmlExtracts.playerResponse) {
    paidPromotionDurationMs ??= getPaidPromotionDurationMs(htmlExtracts.playerResponse)
    isPremiere ??= getLocalPremiereState(htmlExtracts.playerResponse.videoDetails)
  }

  // Script setup and /next only depend on the HTML session. Start them together,
  // including when the player script is not cached yet. Retry if a background
  // attempt fails before a caller actually needs the script.
  /** @type {Promise<void> | null} */
  let playerReady = null
  const ensurePlayerReady = () => {
    if (!playerReady) {
      playerReady = (async () => {
        player ??= await loadPlayerScript(htmlExtracts.playerId)
        htmlExtracts.session.player = player
      })()
      playerReady.catch(() => { playerReady = null })
    }
    return playerReady
  }
  ensurePlayerReady()

  // The current WEB player response does not include the paid-promotion
  // disclosure. ANDROID exposes it as a lightweight player overlay. Request it
  // once the script signature timestamp is ready, without waiting for the token.
  // A failure must not fail the load.
  /** @type {Promise<{ data: any } | null> | null} */
  let paidPromotionRequest = null
  const requestPaidPromotion = () => {
    paidPromotionRequest ??= ensurePlayerReady().then(() => htmlExtracts.session.actions.execute('/player', {
      videoId: id,
      client: 'ANDROID',
      racyCheckOk: true,
      contentCheckOk: true,
      playbackContext: {
        contentPlaybackContext: {
          signatureTimestamp: player.signature_timestamp
        }
      },
      parse: false,
    })).catch(() => null)
    return paidPromotionRequest
  }
  // Live streams can need its manifest before they play. Other videos only need
  // its disclosure, so it waits until it can't slow down the start of playback.
  const knownDetails = htmlExtracts.playerResponse?.videoDetails
  if (knownDetails?.isLive || knownDetails?.isPostLiveDvr) requestPaidPromotion()
  const paidPromotionPromise = afterPlaybackStarts().catch(() => {}).then(requestPaidPromotion).then(response => {
    if (response?.data) paidPromotionDurationMs ??= getPaidPromotionDurationMs(response.data)
    return paidPromotionDurationMs
  })

  async function loadPlayerResponse() {
    const visionOsResult = await visionOsStreamsRequest
    const visionOsStreams = visionOsResult && getVisionOsStreamsData(visionOsResult)
    // The direct request already sent the reload context
    const pagePlayerResponse = htmlExtracts.playerResponse && (!reloadPlaybackContext || direct) ? htmlExtracts.playerResponse : null
    // The watch page already tells whether YouTube asks to sign in, and the
    // account's streams need no token
    const pageTriesAccount = !!pagePlayerResponse && !direct && shouldRequestAccountPlayer(pagePlayerResponse, useYouTubeAccount)
    // Watch-page metadata with visionOS streams does not need the player script
    // unless the user later switches to the WEB legacy formats.
    if (!pagePlayerResponse || pageTriesAccount || (!visionOsStreams && !direct)) {
      // Recheck load validity after script setup before occupying the token queue.
      await ensurePlayerReady()
    }
    // A page made for another variant of the player script still says whether
    // YouTube asks to sign in, but its streams are requested for this script.
    const pageStreams = !!pagePlayerResponse && (!!visionOsStreams || !!direct || pageStreamsFitPlayer(htmlExtracts.ytConfig, player))
    const pageAccount = pageTriesAccount
      ? await requestAccountPlayerResponse(id, pagePlayerResponse, player.signature_timestamp)
      : null
    let contentPoToken = direct?.poToken
    /** @type {(() => Promise<string>) | null} */
    let requestWebStreamsToken = null
    /** @type {(() => Promise<string | undefined>) | null} */
    let mintPoToken = null
    if (direct) {
      player.po_token = contentPoToken
    } else if (!pageAccount && process.env.IS_NATIVE &&
        !watchPageIpBlocked && shouldGeneratePoToken()) {
      const requestToken = () => generateContentPoToken(
        id,
        htmlExtracts.session.context,
        htmlExtracts.initialAttestationData,
        htmlExtracts.ytConfig,
        shouldGeneratePoToken
      )
      // Unlike the load, a SABR session outlives later loads in the same tab
      mintPoToken = () => generateContentPoToken(
        id,
        htmlExtracts.session.context,
        htmlExtracts.initialAttestationData,
        htmlExtracts.ytConfig
      )
      if (visionOsStreams && htmlExtracts.playerResponse) {
        // The watch page's metadata and visionOS's streams need no token. Attest
        // anyway, without waiting, so later videos can skip the watch page.
        // The WEB legacy formats mint theirs only when they are played.
        requestWebStreamsToken = requestToken
        backgroundAttestation ??= requestToken()
          .catch(error => console.warn('Local API, background attestation failed', error))
          .finally(() => { backgroundAttestation = null })
      } else {
        try {
          contentPoToken = await requestToken()
          player.po_token = contentPoToken
        } catch (error) {
          console.error('Local API, poToken generation failed', error)
          throw error
        }
      }
    }
    // The account's streams replace the page's
    const playerResponse = pageStreams || pageAccount
      ? { data: pagePlayerResponse }
      : await htmlExtracts.session.actions.execute('/player', {
          videoId: id,
          racyCheckOk: true,
          contentCheckOk: true,
          playbackContext: {
            contentPlaybackContext: {
              vis: 0,
              splay: false,
              lactMilliseconds: '-1',
              signatureTimestamp: player.signature_timestamp
            },
            ...(reloadPlaybackContext && { reloadPlaybackContext })
          },
          serviceIntegrityDimensions: {
            poToken: contentPoToken
          }
        })
    const triedYouTubeAccount = pagePlayerResponse && !direct
      ? pageTriesAccount
      : shouldRequestAccountPlayer(playerResponse.data, useYouTubeAccount)
    const account = pagePlayerResponse && !direct
      ? pageAccount
      : triedYouTubeAccount ? await requestAccountPlayerResponse(id, playerResponse.data, player.signature_timestamp) : null
    if (account) {
      // Its preroll holds its streams back from now on
      responseTime = Date.now()
      paidPromotionDurationMs ??= getPaidPromotionDurationMs(account.data)
      return {
        // The WEB response can still have the details the account's lacks
        playerResponse: { data: { ...account.data, microformat: account.data.microformat ?? playerResponse.data.microformat } },
        contentPoToken,
        requestWebStreamsToken,
        mintPoToken,
        visionOsResult,
        visionOsStreams,
        accountClient: account.client,
        triedYouTubeAccount
      }
    }
    return { playerResponse, contentPoToken, requestWebStreamsToken, mintPoToken, visionOsResult, visionOsStreams, accountClient: null, triedYouTubeAccount }
  }

  const requestNext = () => htmlExtracts.session.actions.execute('/next', {
    videoId: id,
    racyCheckOk: true,
    contentCheckOk: true
  })
  /** @type {Promise<{ data: any }> | null} */
  let lateNextRequest = null

  // Only the watch page redirects posts, so without it a post's ID passes for
  // a video's until /player refuses it, such as while the home page stands in.
  /** @param {unknown} [cause] the refusal, which stays the error for anything but a post */
  const rejectPostId = async (cause) => {
    if (htmlExtracts.fromWatchPage) return
    const postId = await getLocalPostIdOfVideoId(id)
    if (postId) throw createPostIdError(id, postId, cause)
  }

  // /next needs neither the playback token nor the player script.
  // Without the watch page, playback starts before /next arrives.
  const [{ playerResponse, contentPoToken, requestWebStreamsToken, mintPoToken, visionOsResult, visionOsStreams, accountClient, triedYouTubeAccount }, nextResponse] = await Promise.all([
    loadPlayerResponse(),
    direct
      ? null
      : htmlExtracts.nextResponse
        ? Promise.resolve({ data: htmlExtracts.nextResponse })
        : requestNext().catch(error => {
            if (!lateWatchNext) throw error
            // Play the video, and add the /next data if YouTube answers it later
            console.warn(`Could not load the /next data of ${id}, retrying once playback starts`, error)
            lateNextRequest = afterPlaybackStarts().catch(() => {})
              .then(() => retryRefusedWatchNext(requestNext))
            lateNextRequest.catch(() => {})
            return null
          })
  ]).catch(async error => {
    await rejectPostId(error)
    throw error
  })
  if (playerResponse.data?.playabilityStatus?.status !== 'OK') await rejectPostId()
  const { response: completedPlayerResponse, filledIn: metadataFromPlayback } =
    withPlaybackMetadata(id, playerResponse.data, !!reloadPlaybackContext, playbackMetadata)
  playerResponse.data = completedPlayerResponse

  const context = htmlExtracts.session.context

  const cpn = Utils.generateRandomString(16)
  // The YouTube Music lookup can take another request, which playback must not wait for
  const musicMediaType = classifyMusicMediaType(playerResponse.data?.videoDetails?.musicVideoType)
  const musicMediaTypePromise = resolveMusicMediaType(playerResponse, htmlExtracts.session.actions, id)

  if (nextResponse) normalizeVideoPopularityResponse(nextResponse.data)
  const isLiveDvrEnabled = getLiveDvrEnabled(playerResponse.data.videoDetails)
  const info = new YT.VideoInfo([playerResponse, nextResponse], htmlExtracts.session.actions, cpn)
  let englishPlayability = playerResponse.data.playabilityStatus
  if ((info.playability_status.status === 'LOGIN_REQUIRED' || info.playability_status.status === 'UNPLAYABLE') &&
    (context.client.hl ?? 'en') !== 'en') {
    englishPlayability = await useEnglishPlayabilityReason(info, id)
  }
  // A video that is unavailable either way says nothing about the direct requests
  if (directFallback?.refused && info.playability_status.status === 'OK') {
    recordDirectPlayerRefusal(id, directFallback.fallbackReason)
  }
  // Call it once the playback data below is final, as the merge keeps it
  const getWatchNextPromise = () => {
    const lateNext = direct?.nextRequest ?? lateNextRequest
    if (!lateNext) return undefined
    const promise = lateNext.then(next => mergeLateWatchNext(info, playerResponse, next, htmlExtracts.session.actions))
    promise.catch(() => {})
    return promise
  }
  // Live streams can need the Android manifest fallback. Regular videos only
  // need its disclosure metadata, which can arrive after playback has started.
  const androidPlayerResponse = info.basic_info.is_live || info.basic_info.is_post_live_dvr
    ? await requestPaidPromotion()
    : null
  /**
   * @param {string | null} manifestUrl
   * @param {boolean} isDash
   * @returns {Promise<string | null>}
   */
  const decipherAndroidManifest = async (manifestUrl, isDash) => {
    if (manifestUrl === null) return null
    try {
      await ensurePlayerReady()
      return await decipherManifestUrl(manifestUrl, player, contentPoToken, isDash)
    } catch (error) {
      console.warn(`Failed to decipher the Android live ${isDash ? 'DASH' : 'HLS'} fallback`, error)
      return null
    }
  }
  const [androidLiveHlsManifestUrl, androidLiveDashManifestUrl] = await Promise.all([
    decipherAndroidManifest(getAndroidLiveHlsManifestUrl(androidPlayerResponse), false),
    info.basic_info.is_post_live_dvr
      ? decipherAndroidManifest(getAndroidLiveDashManifestUrl(androidPlayerResponse), true)
      : Promise.resolve(null)
  ])
  const totalAdTimeMilliseconds = extractTotalAdTimeMilliseconds(playerResponse.data)

  // Some time would be used for parsing and maybe additional requests so end time should be calculated sooner to reduce actual waiting time
  // Legacy format requires this
  let adEndTimeUnixMs = responseTime + totalAdTimeMilliseconds

  let { clientName, clientVersion, osName, osVersion } = accountClient ?? context.client

  let hasTrailer = info.has_trailer
  let trailerIsAgeRestricted = info.getTrailerInfo() === null
  // Null for the trailer of an upcoming video, which the Watch page explains with its start time.
  // Classified before the embedded player can replace an age-restricted trailer's status.
  /** @type {'offered' | 'not-offered' | 'unknown' | null} */
  const paidTrailer = hasTrailer ? getPaidContentAvailability(playerResponse.data, englishPlayability) : null

  if (
    ((info.playability_status.status === 'UNPLAYABLE' || info.playability_status.status === 'LOGIN_REQUIRED') &&
      (info.playability_status.reason === 'Sign in to confirm your age' || isAgeRestrictedPlayability(playerResponse.data.playabilityStatus))) ||
    (hasTrailer && trailerIsAgeRestricted)
  ) {
    try {
      const webEmbeddedInnertube = await createInnertube({ clientType: ClientType.WEB_EMBEDDED })
      webEmbeddedInnertube.session.context.client.visitorData = context.client.visitorData

      const videoId = hasTrailer && trailerIsAgeRestricted ? info.playability_status.error_screen.video_id : id

      // getBasicInfo needs the signature timestamp (sts) from inside the player
      await ensurePlayerReady()
      webEmbeddedInnertube.session.player = player

      const bypassedInfo = await webEmbeddedInnertube.getBasicInfo(videoId, { client: 'WEB_EMBEDDED', po_token: contentPoToken })

      if (bypassedInfo.playability_status.status === 'OK' && bypassedInfo.streaming_data) {
        info.playability_status = bypassedInfo.playability_status
        info.streaming_data = bypassedInfo.streaming_data
        info.basic_info.start_timestamp = bypassedInfo.basic_info.start_timestamp
        info.basic_info.duration = bypassedInfo.basic_info.duration
        info.captions = bypassedInfo.captions
        info.storyboards = bypassedInfo.storyboards

        hasTrailer = false
        trailerIsAgeRestricted = false;

        ({ clientName, clientVersion, osName, osVersion } = webEmbeddedInnertube.session.context.client)
      }
    } catch (error) {
      console.warn('WEB_EMBEDDED fallback errored, using the original response instead', error)
    }
  }

  const clientInfo = {
    clientName: Constants.CLIENT_NAME_IDS[clientName],
    clientVersion,
    osName,
    osVersion
  }

  if ((info.playability_status.status === 'UNPLAYABLE' && (!hasTrailer || trailerIsAgeRestricted)) ||
    info.playability_status.status === 'LOGIN_REQUIRED') {
    return {
      info,
      poToken: undefined,
      clientInfo,
      paidPromotionDurationMs,
      paidPromotionPromise,
      isPremiere,
      isLiveDvrEnabled,
      androidLiveHlsManifestUrl,
      androidLiveDashManifestUrl,
      watchPageIpBlocked,
      triedYouTubeAccount,
      // The reason is localized when the English request failed
      isAgeRestricted: isAgeRestrictedPlayability(playerResponse.data.playabilityStatus),
      isRegionRestricted: isRegionRestrictedPlayability(englishPlayability),
      paidContent: getPaidContentAvailability(playerResponse.data, englishPlayability),
      availableCountries: playerResponse.data.microformat?.playerMicroformatRenderer?.availableCountries ?? [],
      musicMediaType,
      musicMediaTypePromise,
      contentDisclosures: extractLocalContentDisclosures(info),
      infoPanels: extractLocalInfoPanels(info),
      watchNextPromise: getWatchNextPromise(),
    }
  }

  const usesVisionOsStreams = visionOsStreams !== null && info.playability_status.status === 'OK'
  // visionOS has no muxed formats, so the legacy formats stay the WEB ones
  const webLegacyFormats = usesVisionOsStreams ? info.streaming_data?.formats ?? [] : []
  // They are held back by the WEB streams' preroll
  const webAdEndTimeUnixMs = adEndTimeUnixMs
  /** @type {Promise<import('youtubei.js').Misc.Format[]> | null} */
  let legacyFormatsRequest = null
  /**
   * Requests the WEB legacy formats for the player script loaded here. The
   * response's own preroll holds them back from when it arrives.
   * @param {string | undefined} poToken
   */
  const requestWebLegacyFormats = async (poToken) => {
    const response = await htmlExtracts.session.actions.execute('/player', {
      videoId: id,
      racyCheckOk: true,
      contentCheckOk: true,
      playbackContext: {
        contentPlaybackContext: {
          vis: 0,
          splay: false,
          lactMilliseconds: '-1',
          signatureTimestamp: player.signature_timestamp
        }
      },
      serviceIntegrityDimensions: { poToken }
    })
    return {
      formats: new YT.VideoInfo([response], htmlExtracts.session.actions, cpn).streaming_data?.formats ?? [],
      adEndTimeUnixMs: Date.now() + extractTotalAdTimeMilliseconds(response.data),
    }
  }
  if (usesVisionOsStreams) {
    const visionOsInfo = new YT.VideoInfo([{ data: visionOsStreams }], htmlExtracts.session.actions, cpn)
    info.streaming_data = visionOsInfo.streaming_data
    // A SABR stream would need the WEB client's token
    info.streaming_data.server_abr_streaming_url = undefined
    // Unlike the WEB captions, these need no token either
    info.captions = visionOsInfo.captions
    // A WEB token would be added to the stream URLs
    if (player) player.po_token = undefined
    // The WEB streams' preroll doesn't hold these back
    adEndTimeUnixMs = visionOsResult.receivedAt + extractTotalAdTimeMilliseconds(visionOsStreams)
  }
  const usesAccountStreams = accountClient !== null && !usesVisionOsStreams
  if (usesAccountStreams) {
    // SABR would need the WEB token, which these streams cannot use
    info.streaming_data.server_abr_streaming_url = undefined
    // A WEB token would be added to the stream URLs
    if (player) player.po_token = undefined
  }
  let streamPoToken = usesVisionOsStreams || usesAccountStreams ? undefined : contentPoToken
  let mintStreamPoToken = mintPoToken

  // VR180 videos' mesh streams hold a half sphere, for one eye or both eyes side by side
  let isVr180 = playerResponse.data.playerConfig?.vrConfig?.partialSpherical === true

  if (hasTrailer && info.playability_status.status !== 'OK') {
    isVr180 = false
    const trailerInfo = info.getTrailerInfo()

    // The token is bound to the video ID, so the trailer's streams need their own
    if (streamPoToken) {
      const trailerId = trailerInfo.basic_info.id
      try {
        if (mintPoToken) {
          mintStreamPoToken = () => generateContentPoToken(
            trailerId,
            htmlExtracts.session.context,
            htmlExtracts.initialAttestationData,
            htmlExtracts.ytConfig
          )
          streamPoToken = await mintStreamPoToken()
        } else {
          // The direct /player request minted its token from the last attestation
          streamPoToken = await mintContentPoTokenFromAttestation(trailerId) ?? undefined
        }
        player.po_token = streamPoToken
      } catch (error) {
        console.error('Local API, poToken generation for the trailer failed', error)
        throw error
      }
    }

    // don't override the timestamp of when the video will premiere for upcoming videos
    if (info.playability_status.status !== 'LIVE_STREAM_OFFLINE') {
      info.basic_info.start_timestamp = trailerInfo.basic_info.start_timestamp
    }

    info.playability_status = trailerInfo.playability_status
    info.streaming_data = trailerInfo.streaming_data
    info.basic_info.duration = trailerInfo.basic_info.duration
    info.captions = trailerInfo.captions
    info.storyboards = trailerInfo.storyboards
    info.player_config = trailerInfo.player_config
  }

  // VisionOS streams are already direct URLs and need no deciphering.
  if (info.streaming_data && !usesVisionOsStreams) {
    await ensurePlayerReady()
    await decipherFormats(info.streaming_data.formats, player)

    if (info.streaming_data.server_abr_streaming_url) {
      info.streaming_data.server_abr_streaming_url = await player.decipher(info.streaming_data.server_abr_streaming_url)
    }

    if (info.streaming_data.dash_manifest_url) {
      info.streaming_data.dash_manifest_url = await decipherManifestUrl(
        info.streaming_data.dash_manifest_url,
        player,
        streamPoToken,
        true
      )
    }

    if (info.streaming_data.hls_manifest_url) {
      info.streaming_data.hls_manifest_url = await decipherManifestUrl(
        info.streaming_data.hls_manifest_url,
        player,
        streamPoToken,
        false
      )
    }
  }

  prepareCaptionUrls(info.captions, streamPoToken, usesVisionOsStreams ? 'VISIONOS' : clientName)

  return {
    info,
    poToken: streamPoToken,
    // SABR asks for a new token while YouTube has not attested the session yet
    mintPoToken: streamPoToken ? mintStreamPoToken : null,
    clientInfo,
    adEndTimeUnixMs,
    paidPromotionDurationMs,
    paidPromotionPromise,
    isPremiere,
    isLiveDvrEnabled,
    androidLiveHlsManifestUrl,
    androidLiveDashManifestUrl,
    // The account's streams play despite the blocked watch page
    watchPageIpBlocked: watchPageIpBlocked && accountClient === null,
    triedYouTubeAccount,
    metadataFromPlayback,
    paidTrailer,
    availableCountries: paidTrailer ? playerResponse.data.microformat?.playerMicroformatRenderer?.availableCountries ?? [] : [],
    musicMediaType,
    musicMediaTypePromise,
    contentDisclosures: extractLocalContentDisclosures(info),
    infoPanels: extractLocalInfoPanels(info),
    getVrHlsManifest: async () => {
      try {
        await ensurePlayerReady()
      } catch (error) {
        // Fall back to the regular manifests instead of failing the load
        console.warn('Failed to load the player script for the panoramic HLS manifest', error)
        return null
      }
      return getLocalVrHlsManifest(id, htmlExtracts.session, contentPoToken)
    },
    isVr180,
    // Expired visionOS streams only need a new /player response, not the watch page
    refreshVisionOsStreams: usesVisionOsStreams ? () => refreshVisionOsVideoInfo(id, cpn) : null,
    // The WEB legacy formats need the token and deciphering that visionOS's streams skip
    loadLegacyFormats: webLegacyFormats.length > 0
      ? () => {
          if (legacyFormatsRequest) return legacyFormatsRequest
          legacyFormatsRequest = (async () => {
            const poToken = contentPoToken ?? await requestWebStreamsToken?.()
            await ensurePlayerReady()
            // The page's own formats need its variant of the player script
            const { formats, adEndTimeUnixMs: formatsAdEndTimeUnixMs } =
              playerResponse.data !== htmlExtracts.playerResponse || pageStreamsFitPlayer(htmlExtracts.ytConfig, player)
                ? { formats: webLegacyFormats, adEndTimeUnixMs: webAdEndTimeUnixMs }
                : await requestWebLegacyFormats(poToken)
            const prerollEnd = new Promise(resolve => setTimeout(resolve, formatsAdEndTimeUnixMs - Date.now()))
            await decipherFormats(formats, player)
            await prerollEnd
            if (poToken) {
              for (const format of formats) {
                const url = new URL(format.freeTubeUrl)
                url.searchParams.set('pot', poToken)
                format.freeTubeUrl = url.toString()
              }
            }
            return formats
          })()
          // A failed token or decipher can be retried
          legacyFormatsRequest.catch(() => { legacyFormatsRequest = null })
          return legacyFormatsRequest
        }
      : null,
    watchNextPromise: getWatchNextPromise(),
  }
}

/**
 * Extracts content disclosures ('How this was made') from YouTube VideoInfo response
 * @param {import('youtubei.js').YT.VideoInfo} info
 * @returns {{ label: string, description: string, attribution: string }[] | null}
 */
export function extractLocalContentDisclosures(info) {
  if (info?.page?.[1]?.engagement_panels) {
    const structuredDescPanel = info.page[1].engagement_panels.find(
      panel => panel.target_id === 'engagement-panel-structured-description'
    )

    if (structuredDescPanel?.content?.is(YTNodes.StructuredDescriptionContent)) {
      const LEARN_MORE_REGEX = /\s*Learn more\.?$/i
      // The "Made with AI" and "Altered or synthetic content" disclosures
      const AI_CONTENT_HELP_REGEX = /support\.google\.com\/youtube\/answer\/(?:15447836|14328491)\b/
      // Drops the trailing "Learn more" link in any language
      const getLinkFreeEnd = (runs = []) => runs.length > 1 && runs.at(-1).endpoint
        ? runs.slice(0, -1).map(run => run.text).join('')
        : undefined

      const items = structuredDescPanel.content.items
        .filterType(YTNodes.HowThisWasMadeSectionView)
        .map(item => ({
          label: item.body_header?.text ?? '',
          description: (getLinkFreeEnd(item.body_text?.runs) ?? item.body_text?.text)?.replace(LEARN_MORE_REGEX, '').trim() ?? '',
          attribution: item.attribution_text?.text ?? '',
          // The label is translated, but its "Learn more" link leads to the help article about AI content
          isAiGenerated: item.body_text?.runs?.some(run => AI_CONTENT_HELP_REGEX.test(run.endpoint?.metadata?.url ?? '')) ?? false,
        }))

      return items.length > 0 ? items : null
    }
  }

  return null
}

/**
 * @typedef {object} LocalInfoPanel
 * @property {string} title
 * @property {string[]} paragraphs
 * @property {string} source
 * @property {string} disclaimer
 * @property {string} url
 */

// Topic panels start their first paragraph with the source name, e.g. "Wikipedia • The Holocaust was..."
const INFO_PANEL_SOURCE_PREFIX_REGEX = /^([^•]{1,80}?) • /

/**
 * Extracts information panels (publicly funded broadcaster notices, topic context, health sources) from YouTube VideoInfo response
 * @param {import('youtubei.js').YT.VideoInfo} info
 * @returns {LocalInfoPanel[] | null}
 */
export function extractLocalInfoPanels(info) {
  const memo = info?.page?.[1]?.contents_memo
  if (!memo) {
    return null
  }

  const containers = memo.getType(YTNodes.InfoPanelContainer).filter(container => container.content)
  const nestedContents = new Set(containers.map(container => container.content))

  const panels = [
    ...containers.map(container => ({ title: container.title.text, content: container.content })),
    ...memo.getType(YTNodes.InfoPanelContent)
      .filter(content => !nestedContents.has(content))
      .map(content => ({ title: content.title.text, content })),
  ].map(({ title, content }) => {
    const paragraphs = (content.paragraphs ?? content.attributed_paragraphs ?? [])
      .map(paragraph => paragraph.text?.trim())
      .filter(Boolean)
    let source = content.inline_source?.text || content.source.text || ''
    const disclaimer = content.disclaimer?.text ?? ''

    const sourcePrefix = !source && paragraphs.length > 0 ? INFO_PANEL_SOURCE_PREFIX_REGEX.exec(paragraphs[0]) : null
    if (sourcePrefix) {
      source = sourcePrefix[1]
      paragraphs[0] = paragraphs[0].slice(sourcePrefix[0].length)
    }

    let url = content.source_endpoint?.payload?.url ?? content.source_endpoint?.metadata?.url ?? ''
    if (url.startsWith('//')) {
      url = `https:${url}`
    }
    if (!/^https?:\/\//.test(url) || !URL.canParse(url)) {
      url = ''
    } else if (!source && !disclaimer) {
      source = new URL(url).hostname
    }

    return { title: title ?? '', paragraphs, source, disclaimer, url }
  }).filter(panel => panel.title || panel.paragraphs.length > 0)

  return panels.length > 0 ? panels : null
}

/**
 * @type {object}
 */
function extractTotalAdTimeMilliseconds(json) {
  // The WEB client lists its prerolls as ad slots, the TV client as ad placements
  const prerolls = [
    ...(Array.isArray(json.adSlots) ? json.adSlots : [])
      .filter(adSlot => adSlot.adSlotRenderer?.adSlotMetadata?.triggerEvent === 'SLOT_TRIGGER_EVENT_BEFORE_CONTENT')
      .map(adSlot => adSlot.adSlotRenderer.fulfillmentContent?.fulfilledLayout?.playerBytesAdLayoutRenderer
        ?.renderingContent?.instreamVideoAdRenderer),
    ...(Array.isArray(json.adPlacements) ? json.adPlacements : [])
      .filter(adPlacement => adPlacement.adPlacementRenderer?.config?.adPlacementConfig?.kind === 'AD_PLACEMENT_KIND_START')
      .map(adPlacement => adPlacement.adPlacementRenderer.renderer?.instreamVideoAdRenderer)
  ]

  let totalAdTimeMilliseconds = 0

  for (const instreamVideoAdRenderer of prerolls) {
    if (typeof instreamVideoAdRenderer?.skipOffsetMilliseconds === 'number') {
      totalAdTimeMilliseconds += instreamVideoAdRenderer.skipOffsetMilliseconds
    } else if (instreamVideoAdRenderer?.playerVars) {
      const match = instreamVideoAdRenderer.playerVars.match(/length_seconds=([\d.]+)/)

      if (match) {
        totalAdTimeMilliseconds += parseFloat(match[1]) * 1000
      }
    }
  }

  return totalAdTimeMilliseconds
}

/**
 * @param {string} id
 * @returns {Promise<{videoId: string, title: string} | null>}
 */
export async function getLocalShortLinkedVideo(id) {
  const innertube = await createInnertube()
  const response = await innertube.actions.execute('/reel/reel_item_watch', {
    playerRequest: { videoId: id },
    disablePlayerResponse: true,
    parse: false,
  })

  return parseLocalShortLinkedVideo(response)
}

/** Fetch related metadata without player or stream setup. */
export async function getLocalRelatedVideos(id, safetyMode = false, signal) {
  const innertube = await createInnertube({
    safetyMode,
    signal,
  })
  const response = await innertube.actions.execute('/next', { videoId: id, parse: true })
  return parseInRequestLanguage(innertube, () => response.contents_memo?.getType(YTNodes.CompactVideo, YTNodes.CompactMovie, YTNodes.LockupView)
    .filter(video => video.type !== 'LockupView' || ['VIDEO', 'STATION', 'MOVIE'].includes(video.content_type))
    .map(parseLocalWatchNextVideo).filter(Boolean) ?? [])
}

const WATCH_NEXT_LOOKUP_CACHE_SIZE = 100
// Leaves time for a refused /next, which YouTube takes up to 10 s to refuse,
// and the watch page that replaces it
const WATCH_NEXT_LOOKUP_TIMEOUT_MS = 25_000

/**
 * Creates a cached lookup that loads only a video's watch-next metadata.
 * Unlike getLocalVideoInfo, this avoids player setup, proof-token generation,
 * playback requests, and paid-promotion metadata.
 * @template T
 * @param {(response: any) => T} parse
 * @returns {(id: string, language?: string, signal?: AbortSignal) => Promise<T>} takes the YouTube `hl` code to
 *   request, instead of the content language, and a signal for a lookup that isn't cached yet
 */
function createWatchNextLookup(parse) {
  const cache = new Map()

  return (id, language = undefined, callerSignal = undefined) => {
    // A signal can end a lookup that callers without one would still wait for
    const key = [id, language, callerSignal ? 'signal' : ''].join('\n')
    const cachedRequest = cache.get(key)
    if (cachedRequest) {
      return cachedRequest
    }

    const request = (async () => {
      // A deadline for the whole lookup, as result lists share a small request queue
      const deadline = AbortSignal.timeout(WATCH_NEXT_LOOKUP_TIMEOUT_MS)
      const signal = callerSignal ? anyRequestSignal([callerSignal, deadline]) : deadline
      const fetchFunc = (input, init) => localApiFetch(input, { ...init, signal })
      const innertube = await createInnertube({ fetchFunc, language })
      const { data } = await loadWatchNext(
        id,
        () => innertube.actions.execute('/next', { videoId: id, racyCheckOk: true, contentCheckOk: true }),
        fetchFunc,
        innertube.session.context.client.hl
      )
      return parseInRequestLanguage(innertube, () => parse(Parser.parseResponse(data)))
    })().catch((error) => {
      if (cache.get(key) === request) {
        cache.delete(key)
      }
      throw error
    })

    cache.set(key, request)
    if (cache.size > WATCH_NEXT_LOOKUP_CACHE_SIZE) {
      cache.delete(cache.keys().next().value)
    }
    return request
  }
}

/**
 * Resolves the channels of a video, including all collaborators.
 * @type {(id: string, language?: string, signal?: AbortSignal) => Promise<ReturnType<typeof parseLocalVideoChannels>>}
 */
export const getLocalVideoChannels = createWatchNextLookup(response => parseLocalVideoChannels({
  secondary_info: response.contents_memo?.getType(YTNodes.VideoSecondaryInfo)[0]
}))

/**
 * Loads a video's description as text runs. Pass the video's own language to get the original
 * runs with their link titles and icons: YouTube machine-translates descriptions for requests
 * in other languages, currently only English ones, and these translations can drop links.
 * @type {(id: string, language?: string) => Promise<import('youtubei.js').Misc.Text | undefined>}
 */
export const getLocalVideoDescription = createWatchNextLookup((response) => {
  const description = response.contents_memo?.getType(YTNodes.VideoSecondaryInfo)[0]?.description
  if (description?.text?.trim()) return description

  // YouTube can omit the main watch panels while retaining the description in the description panel
  /** @type {YTNodes.StructuredDescriptionContent | undefined} */
  const structuredDescription = response.engagement_panels
    ?.find(panel => panel.panel_identifier === 'engagement-panel-structured-description')?.content
  return structuredDescription?.items?.find(item => item.is(YTNodes.ExpandableVideoDescriptionBody))?.attributed_description_body_text
})

/**
 * Loads YouTube's AI summary of a video, or an empty list if it has none.
 * @type {(id: string) => Promise<string[]>}
 */
export const getLocalVideoSummary = createWatchNextLookup(parseLocalVideoSummary)

export { parseLocalVideoCollaborators } from '../video-collaborators'

/**
 * @param {string} id
 * @param {'TOP_COMMENTS' | 'NEWEST_FIRST' | undefined} sortBy undefined for the order the video's channel chose
 * @param {string | undefined} commentId
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function getLocalComments(id, sortBy = undefined, commentId = undefined, { signal } = {}) {
  let response
  const innertube = await createLocalCommentsClient(data => { response = data }, { signal })
  // Only the comments page counts, not the session's responses
  response = undefined
  try {
    let comments
    if (sortBy === 'TOP_COMMENTS') {
      const { data } = await innertube.actions.execute('/next', { continuation: getCommentsContinuation(id, COMMENT_SORT_TOP, commentId) })
      comments = new YT.Comments(innertube.actions, data)
    } else {
      comments = await innertube.getComments(id, sortBy, commentId)
    }
    return setRequestLanguage(comments, innertube.session.lang)
  } catch (error) {
    // youtubei.js can't parse a page without any sections
    if (isEmptyCommentsPage(response)) throw new EmptyCommentsPageError()
    throw error
  }
}

/**
 * YouTube answers a comments request with an empty page where it shows no
 * comments, as for videos it treats as private for signed-out viewers.
 */
export class EmptyCommentsPageError extends Error {
  constructor() {
    super('YouTube returned an empty comments page')
    this.name = 'EmptyCommentsPageError'
  }
}

/**
 * Whether a raw comments response is a page without any sections, unlike an error response.
 * @param {any} data
 */
function isEmptyCommentsPage(data) {
  return !!data?.responseContext && !data.error && !data.onResponseReceivedEndpoints
}

/**
 * @typedef {LocalComment & { timedSeconds: number }} LocalTimedComment
 */

/**
 * The comments YouTube's Timed sort shows at moments of the video, in video
 * order. They come on one page, without reply tokens.
 * @param {string} videoId
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<LocalTimedComment[]>}
 */
export async function getLocalTimedComments(videoId, { signal } = {}) {
  const innertube = await createInnertube({ generateSessionLocally: false, fetchFunc: fetchRetryingRefusedComments, signal })
  const { data } = await innertube.actions.execute('/next', {
    continuation: getCommentsContinuation(videoId, COMMENT_SORT_TIMED),
    client: 'ANDROID',
    parse: false
  })

  return parseInRequestLanguage(innertube, () => getTimedCommentPayloads(data).map(({ seconds, comment, toolbarState }) => {
    const view = new YTNodes.CommentView({ commentId: comment.properties.commentId })
    view.applyMutations(comment, toolbarState)
    const numReplies = parseLocalSubscriberCount(String(view.reply_count ?? '0'))
    return { ...parseLocalComment(view), numReplies, timedSeconds: seconds }
  }))
}

// YouTube refuses many comment requests from IPs it throttles, such as Tor
// exits, with HTTP 403, but often answers one of the next few attempts.
const REFUSED_COMMENT_REQUEST_RETRIES = 4

/**
 * YouTube kept refusing the comment requests from this IP address with its
 * "unusual traffic" page, as it does for many VPN, proxy, and Tor addresses.
 */
export class CommentsRefusedError extends Error {
  constructor() {
    super('YouTube refused to load the comments from this IP address (HTTP 403)')
    this.name = 'CommentsRefusedError'
  }
}

/**
 * Fetches comments, retrying the requests that YouTube refused.
 * @param {RequestInfo | URL} input
 * @param {RequestInit} [init]
 * @returns {Promise<Response>}
 */
async function fetchRetryingRefusedComments(input, init) {
  const url = input instanceof Request ? input.url : String(input)
  for (let retry = 0; ; retry++) {
    const response = await localApiFetch(input, init)
    if (response.status !== 403 || !url.startsWith('https://www.youtube.com/youtubei/v1/next')) return response
    // Innertube errors are JSON, but this refusal is Google's HTML "Sorry" page
    const refusedIpAddress = response.headers.get('content-type')?.startsWith('text/html')
    if (retry === REFUSED_COMMENT_REQUEST_RETRIES && !refusedIpAddress) return response
    await response.body?.cancel()
    if (retry === REFUSED_COMMENT_REQUEST_RETRIES) throw new CommentsRefusedError()
  }
}

/**
 * A session for loading comments, which several requests can share.
 * @param {(data: object) => void} [onResponse] receives each JSON response, for what youtubei.js leaves out
 * @param {{ signal?: AbortSignal }} [options]
 */
export function createLocalCommentsClient(onResponse = undefined, { signal } = {}) {
  return createInnertube({
    generateSessionLocally: false,
    signal,
    fetchFunc: async (input, init) => normalizeCommentFetchResponse(await fetchRetryingRefusedComments(input, init), onResponse)
  })
}

/**
 * When the uploader turns comments off, YouTube replaces the comment section's
 * continuation with a message ("Comments are turned off."), so requesting the
 * comments would only ever return an empty page.
 *
 * @param {import('youtubei.js').YT.VideoInfo} videoInfo
 */
export function areLocalCommentsDisabled(videoInfo) {
  const itemSections = videoInfo.page[1]?.contents_memo?.get('ItemSection') ?? []

  const commentSection = itemSections.find(itemSection => {
    return itemSection.target_id === 'comments-section' || itemSection.target_id === 'comment-item-section'
  })

  if (!commentSection) {
    return false
  }

  return !commentSection.contents.some(node => node.type === 'ContinuationItem')
}

// I know `type & type` is typescript syntax and not valid jsdoc but I couldn't get @extends or @augments to work

/**
 * @typedef {object} _LocalFormat
 * @property {string} freeTubeUrl deciphered streaming URL, stored in a custom property so the DASH manifest generation doesn't break
 *
 * @typedef {Misc.Format & _LocalFormat} LocalFormat
 */

/**
 * @param {Misc.Format[]} formats
 * @param {import('youtubei.js').Player} player
 */
async function decipherFormats(formats, player) {
  for (const format of formats) {
    // toDash deciphers the format again, so if we overwrite the original URL,
    // it breaks because the n param would get deciphered twice and then be incorrect
    format.freeTubeUrl = await format.decipher(player)
  }
}

/**
 * Whether a watch page's stream URLs fit the player script loaded for it. Some
 * sessions get a variant of the script, such as `player_es6_tcl`, with its own
 * signature timestamp and URL transforms. youtubei.js only reads the default
 * script, and googlevideo refuses the page's streams deciphered with that one.
 * @param {object | undefined} ytConfig the page's config, which has its script's timestamp
 * @param {import('youtubei.js').Player} player
 */
function pageStreamsFitPlayer(ytConfig, player) {
  const pageTimestamp = Number(ytConfig?.STS)
  return !(pageTimestamp > 0) || pageTimestamp === player.signature_timestamp
}

/**
 * @param {string} url
 * @param {import('youtubei.js').Player} player
 * @param {string | undefined} poToken
 * @param {boolean} isDash
 */
async function decipherManifestUrl(url, player, poToken, isDash) {
  const urlObject = new URL(url)

  if (urlObject.searchParams.size > 0) {
    if (poToken) urlObject.searchParams.set('pot', poToken)

    if (isDash) {
      urlObject.searchParams.set('mpd_version', '7')
    }

    return await player.decipher(urlObject.toString())
  }

  const pathPrefix = isDash ? '/api/manifest/dash' : '/api/manifest/hls_variant'

  // Convert path params to query params
  const pathParts = urlObject.pathname
    .replace(pathPrefix, '')
    .split('/')
    .filter(part => part.length > 0)

  urlObject.pathname = pathPrefix

  for (let i = 0; i + 1 < pathParts.length; i += 2) {
    urlObject.searchParams.set(pathParts[i], decodeURIComponent(pathParts[i + 1]))
  }

  // decipher
  const deciphered = await player.decipher(urlObject.toString())

  // convert query parameters back to path parameters
  const decipheredUrlObject = new URL(deciphered)

  for (const [key, value] of decipheredUrlObject.searchParams) {
    decipheredUrlObject.pathname += `/${key}/${encodeURIComponent(value)}`
  }

  decipheredUrlObject.search = ''
  if (poToken) decipheredUrlObject.pathname += `/pot/${encodeURIComponent(poToken)}`

  if (isDash) {
    decipheredUrlObject.pathname += '/mpd_version/7'
  }

  return decipheredUrlObject.toString()
}

/** How long a load waits for YouTube to tell whether a refused video ID belongs to a post */
const POST_LOOKUP_TIMEOUT_MS = 5000

/**
 * The error for a video ID that YouTube resolves to a post, which the watch page opens instead
 * @param {string} videoId
 * @param {string} postId
 * @param {unknown} [cause]
 */
function createPostIdError(videoId, postId, cause) {
  const error = new Error(`${videoId} is the ID of post ${postId}`, { cause })
  error.postId = postId
  return error
}

/**
 * YouTube shares posts as youtu.be links, and lists some in trending, with IDs
 * that look like a video's. Their watch page redirects to the post.
 * @param {string} videoId
 * @returns {Promise<string | null>} the post's ID, or `null` for anything else
 */
async function getLocalPostIdOfVideoId(videoId) {
  try {
    // The load waits for this lookup, so a stalled answer must not hold it up
    const innertube = await createInnertube({ signal: AbortSignal.timeout(POST_LOOKUP_TIMEOUT_MS) })
    const endpoint = await innertube.resolveURL(`https://www.youtube.com/watch?v=${videoId}`)
    const url = endpoint.payload?.url ?? endpoint.metadata?.url
    return url ? new URL(url, 'https://www.youtube.com').pathname.match(/^\/post\/([\w-]+)\/?$/)?.[1] ?? null : null
  } catch (error) {
    console.warn(`Could not check whether ${videoId} is a post`, error)
    return null
  }
}

/**
 * @param {string} url
 * @param {object} [options]
 * @param {boolean} [options.throwOnRequestFailure] whether a failed connection throws
 *   instead of reading as an address without a channel. YouTube answers
 *   addresses without channels with HTTP errors, so those don't throw.
 * @param {AbortSignal} [options.signal]
 */
export async function getLocalChannelId(url, { throwOnRequestFailure = false, signal } = {}) {
  try {
    const innertube = await createInnertube({ signal })

    // Resolve URL and allow 1 redirect, as YouTube should just do 1
    // We want to avoid an endless loop
    for (let i = 0; i < 2; i++) {
      // resolveURL throws an error if the URL doesn't exist
      const navigationEndpoint = await innertube.resolveURL(url)

      if (navigationEndpoint.metadata.page_type === 'WEB_PAGE_TYPE_CHANNEL') {
        return navigationEndpoint.payload.browseId
      } else if (navigationEndpoint.metadata.page_type === 'WEB_PAGE_TYPE_UNKNOWN' && navigationEndpoint.payload.url?.startsWith('https://www.youtube.com/')) {
        // handle redirects like https://www.youtube.com/@wanderbots, which resolves to https://www.youtube.com/Wanderbots, which we need to resolve again
        url = navigationEndpoint.payload.url
      } else if (navigationEndpoint.payload.browseId === 'FEpost_detail') {
        return getPostPageChannelId(navigationEndpoint.payload.params)
      }
    }
  } catch (e) {
    if (signal?.aborted || (throwOnRequestFailure && isRecoverableNetworkError(e))) throw e
  }

  return null
}

/**
 * Returns the channel or the channel termination reason
 * @param {string} id
 * @param {AbortSignal} [signal]
 */
export async function getLocalChannel(id, signal) {
  const innertube = await createInnertube({ signal })
  let result
  try {
    result = await innertube.getChannel(id)
  } catch (error) {
    if (error instanceof Utils.ChannelError) {
      result = {
        alert: error.message
      }
    } else {
      throw error
    }
  }
  return result
}

/**
 * Whether YouTube reports the channel as deleted or terminated. Channel
 * requests throw this error with YouTube's reason as the message.
 * @param {unknown} error
 */
export function isLocalChannelRemovedError(error) {
  return error instanceof Utils.ChannelError
}

/**
 * @param {object} input
 * @param {string} input.language the YouTube `hl` code of the request
 */
async function processForegroundSubscriptionResponse(input) {
  try {
    const options = {
      ...input,
      hideMembersOnly: shouldHideMembersOnlyContent(true, store.getters),
      preferOriginalChannelNames: preferOriginalChannelNames(),
    }
    if (process.env.IS_ELECTRON) {
      // Passing a parsed graph through Electron's context bridge copies it on
      // the renderer thread. Raw JSON strings bypass both parse and stringify.
      const data = typeof input.data === 'string'
        ? input.data
        : await runBackgroundJob('stringify', { value: input.data })
      return await window.ftElectron.subscriptionAutoRefresh.processFeed({ ...options, data })
    }
    if (process.env.IS_CAPACITOR) {
      return await runBackgroundJob('processSubscriptionFeed', options)
    }
    return undefined
  } catch (error) {
    console.warn('Background feed processing failed; parsing in the renderer:', error)
    return undefined
  }
}

const offloadsSubscriptionFeedParsing = !!process.env.IS_NATIVE

/**
 * Fetches an Innertube `/browse` payload as raw JSON text so off-thread feed
 * parsers can skip main-thread `Response` body encoding and `JSON.parse`.
 * @param {import('youtubei.js').Innertube} innertube
 * @param {Record<string, unknown>} payload
 */
async function executeLocalBrowseRaw(innertube, payload) {
  if (typeof innertube.session?.http?.fetch !== 'function') {
    const response = await innertube.actions.execute('/browse', payload)
    return {
      success: response.success,
      status_code: response.status_code,
      rawText: null,
      data: response.data
    }
  }
  const response = await innertube.session.http.fetch('/browse', {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: { 'Content-Type': 'application/json' }
  })
  return {
    success: response.ok,
    status_code: response.status,
    rawText: await response.text(),
    data: null
  }
}

/**
 * Creates an Innertube instance for subscription feed refreshes, skipping
 * `Response` UTF-8 encoding on Capacitor when the caller only needs raw text.
 * @param {{ safetyMode?: boolean, signal?: AbortSignal }} [options]
 */
function createSubscriptionInnertube({ safetyMode = false, signal } = {}) {
  return createInnertube({
    safetyMode,
    signal,
    fetchFunc: process.env.IS_CAPACITOR
      ? (input, init) => localApiFetch(input, { ...init, rawText: true })
      : null
  })
}

/**
 * Loads and parses a YouTube playlist for subscription refreshes off the UI thread.
 * @param {string} id
 * @param {string} [channelId]
 * @param {AbortSignal} [signal]
 */
export async function getLocalSubscriptionPlaylistVideos(id, channelId, signal) {
  const innertube = await createSubscriptionInnertube({ signal })
  const browseId = id.startsWith('VL') ? id : `VL${id}`
  if (offloadsSubscriptionFeedParsing) {
    const raw = await executeLocalBrowseRaw(innertube, { browseId })
    const result = await processForegroundSubscriptionResponse({
      format: 'localPlaylist',
      data: raw.rawText ?? raw.data,
      channelId,
      language: innertube.session.lang,
    })
    if (result?.alert) {
      throw new Utils.InnertubeError(result.alert.message, {
        type: result.alert.type,
        alert_type: result.alert.alert_type,
      })
    }
    if (result) return result.videos
    const fallbackResponse = { success: raw.success, status_code: raw.status_code, data: raw.data ?? JSON.parse(raw.rawText) }
    const playlist = new YT.Playlist(null, fallbackResponse)
    return parseInRequestLanguage(innertube, () => parseLocalPlaylistVideos(playlist.items, channelId))
  }
  const playlist = await innertube.getPlaylist(id)
  return parseInRequestLanguage(playlist, () => parseLocalPlaylistVideos(playlist.items, channelId))
}

/**
 * Loads the channel's Home tab for collaborations other channels uploaded.
 * @param {string} id
 * @param {AbortSignal} [signal]
 */
export async function getLocalChannelCollaborations(id, signal) {
  const innertube = await createSubscriptionInnertube({ signal })

  if (offloadsSubscriptionFeedParsing) {
    const raw = await executeLocalBrowseRaw(innertube, { browseId: id })
    const result = await processForegroundSubscriptionResponse({ format: 'local', data: raw.rawText ?? raw.data, feedType: 'collaborations', channelId: id, language: innertube.session.lang })
    if (result?.alert) throw new Utils.ChannelError(result.alert)
    if (result) return result.videos
    const fallbackResponse = { success: raw.success, status_code: raw.status_code, data: raw.data ?? JSON.parse(raw.rawText) }
    return parseInRequestLanguage(innertube, () => parseLocalChannelCollaborations(new YT.Channel(null, fallbackResponse).videos, id))
  }

  const response = await innertube.actions.execute('/browse', { browseId: id })
  return parseInRequestLanguage(innertube, () => parseLocalChannelCollaborations(new YT.Channel(null, response).videos, id))
}

/**
 * @param {string} id
 * @param {boolean} [safetyMode]
 * @param {AbortSignal} [signal]
 */
export async function getLocalChannelVideos(id, safetyMode = false, signal) {
  const innertube = await createSubscriptionInnertube({
    safetyMode,
    signal,
  })

  try {
    let response
    if (offloadsSubscriptionFeedParsing) {
      const raw = await executeLocalBrowseRaw(innertube, {
        browseId: id,
        params: 'EgZ2aWRlb3PyBgQKAjoA'
      })
      const result = await processForegroundSubscriptionResponse({ format: 'local', data: raw.rawText ?? raw.data, feedType: 'videos', channelId: id, language: innertube.session.lang })
      if (result?.alert) throw new Utils.ChannelError(result.alert)
      if (result?.needsUploadsPlaylist) {
        try {
          result.videos = await getLocalSubscriptionPlaylistVideos(
            getChannelPlaylistId(result.channelId, 'videos', 'newest'),
            result.channelId,
            signal
          )
        } catch (error) {
          if (!isLocalPlaylistAlertError(error)) throw error
        }
      }
      if (result) return { name: result.name, thumbnailUrl: result.thumbnailUrl, handle: result.handle, videos: result.videos }
      response = { success: raw.success, status_code: raw.status_code, data: raw.data ?? JSON.parse(raw.rawText) }
    } else {
      response = await innertube.actions.execute('/browse', {
        browseId: id,
        params: 'EgZ2aWRlb3PyBgQKAjoA'
        // protobuf for the videos tab (this is the one that YouTube uses,
        // it has some empty fields in the protobuf but it doesn't work if you remove them)
      })
    }

    const videosTab = new YT.Channel(null, response)
    const { id: channelId = id, name, thumbnailUrl, handle } = parseLocalChannelHeader(videosTab, true)

    let videos

    // if the channel doesn't have a videos tab, YouTube returns the home tab instead
    // so we need to check that we got the right tab
    if (videosTab.current_tab?.endpoint.metadata.url?.endsWith('/videos')) {
      videos = parseInRequestLanguage(innertube, () => parseLocalChannelVideos(videosTab.videos, channelId, name))
    } else if (videosTab.metadata.music_artist_name) {
      try {
        const playlist = await innertube.getPlaylist(getChannelPlaylistId(channelId, 'videos', 'newest'))

        videos = parseInRequestLanguage(innertube, () => parseLocalPlaylistVideos(playlist.items, channelId))
      } catch (error) {
        // If the channel doesn't exist, the API call to channel page above would have already failed,
        // so if we get an error that the playlist doesn't exist here, it just means that this artist topic channel
        // doesn't have any videos.
        if (isLocalPlaylistAlertError(error)) {
          videos = []
        } else {
          throw error
        }
      }
    } else {
      videos = []
    }

    return {
      name,
      thumbnailUrl,
      handle,
      videos
    }
  } catch (error) {
    // Callers report removed channels with YouTube's reason
    if (!signal?.aborted && !(error instanceof Utils.ChannelError)) console.error(error)
    throw error
  }
}

/**
 * @param {string} id
 * @param {AbortSignal} [signal]
 */
export async function getLocalChannelLiveStreams(id, signal) {
  const innertube = await createSubscriptionInnertube({ signal })

  try {
    let response
    if (offloadsSubscriptionFeedParsing) {
      const raw = await executeLocalBrowseRaw(innertube, {
        browseId: id,
        params: 'EgdzdHJlYW1z8gYECgJ6AA%3D%3D'
      })
      let result = await processForegroundSubscriptionResponse({ format: 'local', data: raw.rawText ?? raw.data, feedType: 'live', channelId: id, language: innertube.session.lang })
      if (result?.alert) throw new Utils.ChannelError(result.alert)
      while (result && result.videos.length === 0 && result.continuation) {
        const page = await executeLocalBrowseRaw(innertube, { continuation: result.continuation })
        const next = await processForegroundSubscriptionResponse({
          format: 'localContinuation',
          data: page.rawText ?? page.data,
          feedType: 'live',
          channelId: result.channelId,
          channelName: result.name,
          language: innertube.session.lang,
        })
        if (!next) {
          result = undefined
          break
        }
        result.videos = next.videos
        result.continuation = next.continuation
      }
      if (result) return { name: result.name, thumbnailUrl: result.thumbnailUrl, handle: result.handle, videos: result.videos }
      response = { success: raw.success, status_code: raw.status_code, data: raw.data ?? JSON.parse(raw.rawText) }
    } else {
      response = await innertube.actions.execute('/browse', {
        browseId: id,
        params: 'EgdzdHJlYW1z8gYECgJ6AA%3D%3D'
        // protobuf for the live tab (this is the one that YouTube uses,
        // it has some empty fields in the protobuf but it doesn't work if you remove them)
      })
    }

    let liveStreamsTab = new YT.Channel(innertube.actions, response)
    const { id: channelId = id, name, thumbnailUrl, handle } = parseLocalChannelHeader(liveStreamsTab, true)

    let videos

    // if the channel doesn't have a live tab, YouTube returns the home tab instead
    // so we need to check that we got the right tab
    if (liveStreamsTab.current_tab?.endpoint.metadata.url?.endsWith('/streams')) {
      // work around YouTube bug where it will return a bunch of responses with only continuations in them
      // e.g. https://www.youtube.com/@TWLIVES/streams

      let tempVideos = liveStreamsTab.videos
      while (tempVideos.length === 0 && liveStreamsTab.has_continuation) {
        liveStreamsTab = await liveStreamsTab.getContinuation()
        tempVideos = liveStreamsTab.videos
      }

      videos = parseInRequestLanguage(innertube, () => parseLocalChannelVideos(tempVideos, channelId, name))
    } else {
      videos = []
    }

    return {
      name,
      thumbnailUrl,
      handle,
      videos
    }
  } catch (error) {
    // Callers report removed channels with YouTube's reason
    if (!signal?.aborted && !(error instanceof Utils.ChannelError)) console.error(error)
    throw error
  }
}

export async function getLocalChannelCommunity(id, signal) {
  const innertube = await createSubscriptionInnertube({ signal })

  try {
    let response
    if (offloadsSubscriptionFeedParsing) {
      const raw = await executeLocalBrowseRaw(innertube, {
        browseId: id,
        params: 'EgVwb3N0c_IGBAoCSgA%3D'
      })
      const result = await processForegroundSubscriptionResponse({ format: 'local', data: raw.rawText ?? raw.data, feedType: 'posts', channelId: id, language: innertube.session.lang })
      if (result?.alert) throw new Utils.ChannelError(result.alert)
      if (result !== undefined) return result.posts
      response = { success: raw.success, status_code: raw.status_code, data: raw.data ?? JSON.parse(raw.rawText) }
    } else {
      response = await innertube.actions.execute('/browse', {
        browseId: id,
        params: 'EgVwb3N0c_IGBAoCSgA%3D'
        // protobuf for the community tab (this is the one that YouTube uses,
        // it has some empty fields in the protobuf but it doesn't work if you remove them)
      })
    }

    const communityTab = new YT.Channel(null, response)

    // if the channel doesn't have a community tab, YouTube returns the home tab instead
    // so we need to check that we got the right tab
    if (communityTab.current_tab?.endpoint.metadata.url?.endsWith('/posts')) {
      return parseInRequestLanguage(innertube, () => parseLocalCommunityPosts(communityTab))
    } else {
      return []
    }
  } catch (error) {
    // Callers report removed channels with YouTube's reason
    if (!signal?.aborted && !(error instanceof Utils.ChannelError)) console.error(error)
    throw error
  }
}

/**
 * @param {YT.Channel} channel
 */
export async function getLocalArtistTopicChannelReleases(channel) {
  const rawEngagementPanel = channel.shelves[0]?.menu?.top_level_buttons?.[0]?.endpoint.payload?.engagementPanel

  if (!rawEngagementPanel) {
    return {
      releases: parseInRequestLanguage(channel, () => parseLocalListPlaylists(channel.playlists)),
      continuationData: null
    }
  }

  /** @type {import('youtubei.js').YTNodes.EngagementPanelSectionList} */
  const engagementPanelSectionList = Parser.parseItem(rawEngagementPanel)

  /** @type {import('youtubei.js').YTNodes.ContinuationItem|undefined} */
  const continuationItem = engagementPanelSectionList?.content?.contents?.[0]?.contents?.[0]

  if (!continuationItem) {
    return {
      releases: parseInRequestLanguage(channel, () => parseLocalListPlaylists(channel.playlists)),
      continuationData: null
    }
  }

  return await getLocalArtistTopicChannelReleasesContinuation(channel, continuationItem)
}

/**
 * @param {YT.Channel} channel
 * @param {import('youtubei.js').YTNodes.ContinuationItem} continuationData
 */
export async function getLocalArtistTopicChannelReleasesContinuation(channel, continuationData) {
  const response = await continuationData.endpoint.call(channel.actions, { parse: true })

  const memo = response.on_response_received_endpoints_memo

  const playlists = memo.get('GridPlaylist') ?? memo.get('LockupView') ?? memo.get('Playlist')

  /** @type {import('youtubei.js').YTNodes.ContinuationItem | null} */
  const continuationItem = memo.get('ContinuationItem')?.[0] ?? null

  return {
    releases: playlists ? parseInRequestLanguage(channel, () => parseLocalListPlaylists(playlists)) : [],
    continuationData: continuationItem
  }
}

/**
 * @param {YT.Search} response
 */
function handleSearchResponse(response) {
  const notice = response.results?.find(item => item.type === 'BackgroundPromo')
  const searchNotice = notice
    ? {
        title: notice.title.toString(),
        body: notice.body_text.toString(),
        requiresAuthentication: notice.cta_button?.endpoint?.name === 'signInEndpoint'
      }
    : null
  if (!response.results) {
    return {
      results: [],
      continuationData: null,
      searchNotice
    }
  }

  const results = response.results
    .filter((item) => {
      return item.type === 'Video' || item.type === 'Channel' || item.type === 'Playlist' || item.type === 'HashtagTile' || item.type === 'Movie' || item.type === 'LockupView'
    })
    .map((item) => {
      const parsedItem = parseListItem(item)

      return parsedItem?.type === 'video' && typeof parsedItem.isShort !== 'boolean'
        ? { ...parsedItem, isShort: false }
        : parsedItem
    })
    .filter((item) => item)

  return {
    results,
    searchNotice,
    // check the length of the results, as there can be continuations for things that we've filtered out, which we don't want
    continuationData: response.has_continuation && results.length > 0 ? response : null
  }
}

/**
 * @param {import('youtubei.js').YT.Channel} homeTab
 * @param {string} [channelId]
 * @param {string} [channelName]
 */
export function parseChannelHomeTab(homeTab, channelId, channelName) {
  /**
   * @type {import('youtubei.js').YTNodes.ItemSection | import('youtubei.js').YTNodes.RichSection}
   */
  let section
  const shelves = []
  for (section of homeTab.current_tab.content.contents) {
    if (section.type === 'ItemSection') {
      /**
       * @type {import('youtubei.js').YTNodes.ItemSection}
       */
      const itemSection = section
      if (itemSection.contents.at(0).type === 'Shelf') {
        /** @type {import('youtubei.js').YTNodes.Shelf} */
        const shelf = itemSection.contents.at(0)

        const playlistId = shelf.play_all_button?.endpoint.payload.playlistId

        const isMembersOnly = playlistId?.startsWith('UUMO') ?? false
        if (!shouldHideMembersOnlyContent(isMembersOnly, store.getters)) {
          shelves.push({
            title: shelf.title.text,
            content: shelf.content.items
              .map((item) => parseListItem(item, channelId, channelName))
              .filter(_ => _)
              .map(item => isMembersOnly && item.type === 'video'
                ? { ...item, isMembersOnly: true }
                : item),
            playlistId,
            subtitle: shelf.subtitle?.text
          })
        }
      } else if (itemSection.contents.at(0).type === 'ReelShelf') {
        /** @type {import('youtubei.js').YTNodes.ReelShelf} */
        const shelf = itemSection.contents.at(0)
        shelves.push({
          title: shelf.title.text,
          content: shelf.items.map((item) => parseListItem(item, channelId, channelName)).filter(_ => _)
        })
      } else if (itemSection.contents.at(0).type === 'HorizontalCardList') {
        /** @type {import('youtubei.js').YTNodes.HorizontalCardList} */
        const shelf = itemSection.contents.at(0)
        shelves.push({
          title: shelf.header.title.text,
          content: shelf.cards.map((item) => parseListItem(item, channelId, channelName)).filter(_ => _),
          subtitle: shelf.header.subtitle.text
        })
      }
    } else if (section.type === 'RichSection') {
      if (section.content.type === 'RichShelf') {
        /** @type {import('youtubei.js').YTNodes.RichShelf} */
        const shelf = section.content
        shelves.push({
          title: shelf.title?.text,
          content: shelf.contents.map(e => parseListItem(e.content, channelId, channelName)).filter(_ => _),
          subtitle: shelf.subtitle?.text,
          playlistId: shelf.endpoint?.metadata.url.includes('/playlist') ? shelf.endpoint?.metadata.url.replace('/playlist?list=', '') : null
        })
      }
    }
  }

  shelves.forEach(e => {
    e['isCommunity'] = e.content.at(0)?.type === 'community'
    e['isShorts'] = e.content.length > 0 && e.content.every(item => item.isShort)
  })
  return shelves
}

// Sometimes got `Streamed N (unit) ago`

/**
 * @param {import('youtubei.js').Helpers.YTNode} item
 * @param {string} [channelId]
 * @param {string} [channelName]
 */
function parseListItem(item, channelId, channelName) {
  switch (item.type) {
    case 'Movie':
    case 'Video':
    case 'GridVideo':
    case 'GridMovie':
    case 'VideoCard':
      return parseLocalListVideo(item, channelId, channelName)
    case 'GameCard': {
      /** @type {import('youtubei.js').YTNodes.GameCard} */
      const channel = item
      /** @type {import('youtubei.js').YTNodes.GameDetails} */
      const game = channel.game
      return {
        type: 'channel',
        dataSource: 'local',
        thumbnail: game.box_art.at(0).url.replace(/^\/\//, 'https://'),
        name: game.title.text,
        id: game.endpoint.payload.browseId,
        isGame: true
      }
    }
    case 'GridChannel': {
      /** @type {import('youtubei.js').YTNodes.GridChannel} */
      const channel = item
      let subscribers = null

      if (channel.subscribers?.text) {
        subscribers = parseLocalSubscriberCount(channel.subscribers.text)
      }

      const videos = extractNumberFromString(channel.video_count.text)

      return {
        type: 'channel',
        dataSource: 'local',
        thumbnail: channel.author.best_thumbnail?.url.replace(/^\/\//, 'https://'),
        name: channel.author.name,
        id: channel.author.id,
        ...getAuthorVerification(channel.author),
        subscribers,
        videos,
        handle: null,
        descriptionShort: channel.description_snippet?.text
      }
    }
    case 'Channel': {
      /** @type {import('youtubei.js').YTNodes.Channel} */
      const channel = item

      // see upstream TODO: https://github.com/LuanRT/YouTube.js/blob/main/src/parser/classes/Channel.ts#L33

      // according to https://github.com/iv-org/invidious/issues/3514#issuecomment-1368080392
      // the response can be the new or old one, so we currently need to handle both here
      let subscribers = null
      let videos = null
      let handle = null
      if (channel.subscriber_count.text?.startsWith('@')) {
        handle = channel.subscriber_count.text

        if (!channel.video_count.isEmpty()) {
          subscribers = parseLocalSubscriberCount(channel.video_count.text)
        }
      } else {
        videos = extractNumberFromString(channel.video_count.text)

        if (!channel.subscriber_count.isEmpty()) {
          subscribers = parseLocalSubscriberCount(channel.subscriber_count.text)
        }
      }

      return {
        type: 'channel',
        dataSource: 'local',
        thumbnail: channel.author.best_thumbnail?.url.replace(/^\/\//, 'https://'),
        name: channel.author.name,
        id: channel.author.id,
        ...getAuthorVerification(channel.author),
        subscribers,
        videos,
        handle,
        descriptionShort: channel.description_snippet.text
      }
    }
    case 'HashtagTile': {
      /** @type {import('youtubei.js').YTNodes.HashtagTile} */
      const hashtag = item

      return {
        type: 'hashtag',
        title: hashtag.hashtag.text,
        videoCount: hashtag.hashtag_video_count.isEmpty() ? null : parseLocalSubscriberCount(hashtag.hashtag_video_count.text),
        channelCount: hashtag.hashtag_channel_count.isEmpty() ? null : parseLocalSubscriberCount(hashtag.hashtag_channel_count.text)
      }
    }
    case 'ReelItem':
    case 'ShortsLockupView': {
      return parseShort(item, channelId, channelName)
    }
    case 'CompactStation':
    case 'GridPlaylist':
    case 'Playlist': {
      return parseLocalListPlaylist(item, channelId, channelName)
    }
    case 'Post': {
      return parseLocalCommunityPost(item)
    }
    case 'LockupView':
      return parseLockupView(item, channelId, channelName)
  }
}

/**
 * @param {YTNodes.CompactVideo | YTNodes.CompactMovie | YTNodes.LockupView} video
 */
export function parseLocalWatchNextVideo(video) {
  if (video.is(YTNodes.CompactMovie)) {
    return {
      type: 'video',
      videoId: video.id,
      thumbnailPreviewUrl: getThumbnailPreviewUrl(video),
      title: video.title.text?.trim(),
      author: video.author.name,
      authorId: video.author.id,
      ...getAuthorVerification(video.author),
      collaborators: parseLocalCollaboratorItems(video.author.collaborators),
      lengthSeconds: video.duration.seconds
    }
  } else if (video.is(YTNodes.LockupView)) {
    return parseLockupView(video)
  } else {
    let publishedText

    if (video.published != null && !video.published.isEmpty()) {
      publishedText = video.published.text
    }

    const published = calculatePublishedDate(publishedText, video.is_live, video.is_premiere)

    return {
      type: 'video',
      videoId: video.video_id,
      thumbnailPreviewUrl: getThumbnailPreviewUrl(video),
      title: video.title.text?.trim(),
      author: video.author.name,
      authorId: video.author.id,
      ...getAuthorVerification(video.author),
      collaborators: parseLocalCollaboratorItems(video.author.collaborators),
      viewCount: video.view_count == null ? null : extractNumberFromString(video.view_count.text),
      published,
      lengthSeconds: isNaN(video.duration.seconds) ? '' : video.duration.seconds,
      liveNow: video.is_live,
      isPremiere: video.is_premiere,
      isUpcoming: video.is_premiere,
      isMembersOnly: video.badges?.some(badge => badge.style === 'BADGE_STYLE_TYPE_MEMBERS_ONLY') ?? false
    }
  }
}

/**
 * @param {YTNodes.Endscreen | undefined} endscreen
 */
export function parseLocalEndscreen(endscreen) {
  if (!endscreen) {
    return []
  }

  return endscreen.elements.map((element) => {
    const payload = element.endpoint.payload
    let route

    if (element.style === 'PLAYLIST' && payload.playlistId) {
      route = `/playlist/${payload.playlistId}`
    } else if (element.endpoint.name === 'watchEndpoint' && payload.videoId) {
      route = {
        path: `/watch/${payload.videoId}`,
        query: payload.playlistId ? { playlistId: payload.playlistId } : undefined
      }
    } else if (element.endpoint.name === 'watchEndpoint' && payload.playlistId) {
      route = `/playlist/${payload.playlistId}`
    } else if (element.endpoint.name === 'watchPlaylistEndpoint' && payload.playlistId) {
      route = `/playlist/${payload.playlistId}`
    } else if (element.endpoint.name === 'browseEndpoint' && payload.browseId) {
      route = element.style === 'CHANNEL'
        ? `/channel/${payload.browseId}`
        : `/playlist/${payload.browseId}`
    }

    const startTime = element.start_ms / 1000
    const endTime = element.end_ms / 1000
    const thumbnail = element.image?.find((image) => image.width <= 480)?.url ?? element.image?.at(-1)?.url
    const hasValidGeometry = [element.left, element.top, element.width, element.aspect_ratio]
      .every((value) => Number.isFinite(value))

    if (!route || !thumbnail || !hasValidGeometry || element.width <= 0 || element.aspect_ratio <= 0 ||
        !Number.isFinite(startTime) || !Number.isFinite(endTime) || startTime > endTime) {
      return null
    }

    const durationOverlay = element.thumbnail_overlays
      ?.find((overlay) => overlay.is(YTNodes.ThumbnailOverlayTimeStatus))

    return {
      id: element.id,
      type: element.style,
      title: element.title.text,
      videoId: element.style === 'VIDEO' ? payload.videoId : undefined,
      thumbnail,
      channelId: element.style === 'CHANNEL' ? payload.browseId : undefined,
      description: element.style === 'CHANNEL' ? element.metadata?.text ?? '' : '',
      badge: durationOverlay?.text ?? element.playlist_length?.text ?? '',
      route,
      left: element.left,
      top: element.top,
      width: element.width,
      aspectRatio: element.aspect_ratio,
      startTime,
      endTime
    }
  }).filter((annotation) => annotation !== null)
}

function convertSearchFilters(filters) {
  const convertedFilters = {}

  // some of the fields have different names and
  // others have empty strings that we don't want to pass to youtubei.js

  if (filters) {
    if (filters.prioritize) {
      convertedFilters.prioritize = filters.prioritize
    }

    if (filters.time) {
      convertedFilters.upload_date = filters.time
    }

    if (filters.type) {
      convertedFilters.type = filters.type
    }

    if (filters.duration) {
      convertedFilters.duration = filters.duration
    }

    if (filters.features) {
      convertedFilters.features = filters.features
    }
  }

  return convertedFilters
}

/**
 * Recreates the audio track information that YouTube's local API returns for videos
 * with multiple audio tracks, for backends that don't provide it themselves.
 * @param {import('youtubei.js').Misc.Format} format
 * @param {Intl.DisplayNames} languageNames
 */
export function generateAudioTrackField(format, languageNames) {
  // `Intl.DisplayNames` throws for anything that isn't a valid language tag.
  // YouTube leaves the track information off the audio streams it can't label
  // either, which players treat as the track to ignore.
  if (!format.language) {
    return
  }

  let type

  // use the same id numbers as YouTube (except -1, when we aren't sure what it is)
  let idNumber

  if (format.is_descriptive) {
    type = ' descriptive'
    idNumber = 2
  } else if (format.is_dubbed) {
    type = ''
    idNumber = 3
  } else if (format.is_original) {
    type = ' original'
    idNumber = 4
  } else if (format.is_secondary) {
    type = ' secondary'
    idNumber = 6
  } else if (format.is_auto_dubbed) {
    type = ''
    idNumber = 10
  } else {
    type = ' alternative'
    idNumber = -1
  }

  const languageName = languageNames.of(format.language)

  format.audio_track = {
    audio_is_default: !!format.is_original,
    id: `${format.language}.${idNumber}`,
    display_name: `${languageName}${type}`
  }
}

/**
 * @param {LocalFormat} format
 */
export function mapLocalLegacyFormat(format) {
  return {
    itag: format.itag,
    qualityLabel: format.quality_label,
    fps: format.fps,
    bitrate: format.bitrate,
    mimeType: format.mime_type,
    height: format.height,
    width: format.width,
    url: format.freeTubeUrl
  }
}

/**
 * The complete Triforce, or one or more components of the Triforce.
 * @typedef {object} LocalComment
 * @property {string} id
 * @property {string} dataType
 * @property {string} authorLink
 * @property {string} author
 * @property {string} authorId
 * @property {string} authorThumb
 * @property {boolean} authorVerified
 * @property {boolean} authorVerifiedArtist
 * @property {boolean} isPinned
 * @property {boolean} isOwner
 * @property {boolean} isMember
 * @property {string} text
 * @property {string} translationText
 * @property {object} [imageAttachment]
 * @property {boolean} isHearted
 * @property {string} creatorThumbnail avatar of the channel that hearted the comment
 * @property {boolean} hasOwnerReplied
 * @property {boolean} hasReplyToken
 * @property {CommentThread} replyToken
 * @property {boolean} showReplies
 * @property {LocalComment[]} replies
 * @property {boolean} isFlatReply a reply YouTube served without its parent, which its leading mention names
 * @property {string} memberIconUrl
 * @property {string} time
 * @property {number} published
 * @property {boolean} isEdited
 * @property {number} likes
 * @property {number} numReplies
 */
/**
 * @param {import('youtubei.js').YTNodes.CommentView} comment
 * @param {import('youtubei.js').YTNodes.CommentThread} commentThread
 * @return LocalComment
 */
export function parseLocalComment(comment, commentThread = undefined) {
  let hasOwnerReplied = false
  let replyToken = null
  let hasReplyToken = false

  if (commentThread?.has_replies) {
    hasOwnerReplied = !!commentThread.comment_replies_data?.has_channel_owner_replied
    replyToken = commentThread
    hasReplyToken = true
  }

  const commentTextRuns = comment.voice_reply_container?.transcript_text?.runs ?? comment.content?.runs ?? []
  // Edited comments end with a translated "(edited)", which can use full-width parentheses
  const publishedTime = (comment.published_time ?? '').normalize('NFKC')
  const editedMatch = publishedTime.match(/\s*\([^()]*\)\s*$/)
  const published = calculatePublishedDate(editedMatch ? publishedTime.slice(0, editedMatch.index) : publishedTime)
  const authorId = comment.author?.id ?? ''

  return {
    id: comment.comment_id,
    dataType: 'local',
    authorLink: authorId,
    author: comment.author?.name ?? '',
    authorId,
    ...getAuthorVerification(comment.author),
    authorThumb: comment.author?.best_thumbnail?.url ?? '',
    isPinned: comment.is_pinned,
    isOwner: !!comment.author_is_channel_owner,
    isMember: !!comment.is_member,
    // Timed comments can start with the space around a timestamp.
    // Skip Autolinker on plain comments without URL/email/phone markers.
    text: (() => {
      const parsed = parseLocalTextRuns(commentTextRuns, 16, { looseChannelNameDetection: true }).trim()
      return mightContainAutolink(parsed) ? commentAutolinker.link(parsed) : parsed
    })(),
    translationText: getCommentTranslationSource(commentTextRuns),
    imageAttachment: parseLocalCommentImageAttachment(comment.image_attachment),
    isHearted: !!comment.is_hearted,
    creatorThumbnail: comment.creator_thumbnail_url ?? '',
    hasOwnerReplied,
    hasReplyToken,
    replyToken,
    showReplies: false,
    replies: [],
    isFlatReply: commentThread?.rendering_priority === FLAT_REPLY_RENDERING_PRIORITY,
    memberIconUrl: comment.member_badge?.url ?? '',
    time: getRelativeTimeFromDate(published, false),
    published,
    isEdited: editedMatch !== null,
    likes: parseLocalSubscriberCount(String(comment.like_count ?? '0').trim() || '0'),
    numReplies: hasReplyToken
      ? parseLocalSubscriberCount(String(comment.reply_count_a11y ?? comment.reply_count ?? '0'))
      : 0
  }
}

/**
 * @param {string} hashtag
 * @param {AbortSignal} [signal] also used by the hashtag's continuations
 */
export async function getHashtagLocal(hashtag, signal = undefined) {
  // YouTube returns empty pages when continuing the Shorts tab with a locally generated session.
  const innertube = await createInnertube({ generateSessionLocally: false, signal })
  return await innertube.getHashtag(hashtag)
}

/**
 * Matched by URL because the tab titles are localized.
 * @param {YT.HashtagFeed} hashtagFeed
 */
export function hasHashtagShortsTab(hashtagFeed) {
  return getHashtagShortsTab(hashtagFeed) !== undefined
}

/**
 * @param {YT.HashtagFeed} hashtagFeed
 */
function getHashtagShortsTab(hashtagFeed) {
  return hashtagFeed.page.contents_memo?.getType(YTNodes.Tab)
    .find(tab => tab.endpoint.metadata.url?.endsWith('/shorts'))
}

/** How far apart YouTube's hashtag pages are. Positions also count the Shorts it leaves out of the videos. */
export const HASHTAG_PAGE_SIZE = 36

/** Pages between others can lack videos, so only this many in a row end the list. */
const MAX_EMPTY_HASHTAG_PAGES = 3

/**
 * Loads the next videos of a hashtag's main tab. YouTube often leaves out the
 * tab's continuation although there are more videos, so this requests them by
 * their position instead.
 * @param {YT.HashtagFeed} hashtagFeed
 * @param {string} hashtag
 * @param {number} position
 * @param {Set<string>} shownVideoIds pages can repeat videos of earlier ones
 * @returns the new videos and the position after them, which is `null` at the end of the list
 */
export async function getHashtagVideosLocal(hashtagFeed, hashtag, position, shownVideoIds) {
  const { actions } = hashtagFeed
  for (let page = 1; page <= MAX_EMPTY_HASHTAG_PAGES; page++) {
    const params = encodeNestedProtoParams([
      [1, HASHTAG_PAGE_SIZE],
      [15, encodeNestedProtoParams([[1, position], [2, 0]])],
      [93, [[1, hashtag], [2, 0], [3, 1]]]
    ])
    const continuation = encodeProtoParams([[80226972, [[2, 'FEhashtag'], [3, params], [35, 'browse-feedFEhashtag']]]])
    const feed = new Mixins.Feed(actions, await actions.execute('/browse', { continuation }))
    const videos = parseInRequestLanguage(hashtagFeed, () => feed.videos.map(video => parseLocalListVideo(video)))
      .filter(video => video && !shownVideoIds.has(video.videoId))
    position += HASHTAG_PAGE_SIZE
    if (videos.length > 0) return { videos, nextPosition: position }
  }
  return { videos: [], nextPosition: null }
}

/**
 * @param {YT.HashtagFeed} hashtagFeed
 */
export async function getHashtagShortsLocal(hashtagFeed) {
  const response = await getHashtagShortsTab(hashtagFeed).endpoint.call(hashtagFeed.actions)
  return new Mixins.Feed(hashtagFeed.actions, response)
}

/**
 * @param {string} postId
 * @param {string} [channelId] resolved from the post when missing
 * @returns the post, or `null` when it was deleted or never existed
 */
/**
 * @param {string} postId
 * @param {string} [channelId] resolved from the post when missing
 * @param {AbortSignal} [signal]
 */
export async function getLocalCommunityPost(postId, channelId, signal = undefined) {
  const innertube = await createInnertube({ signal })
  if (!channelId) {
    let postEndpoint
    try {
      postEndpoint = await innertube.resolveURL('https://www.youtube.com/post/' + postId)
    } catch (error) {
      // YouTube cannot resolve the links of deleted and nonexistent posts
      if (error instanceof Utils.InnertubeError && error.message.endsWith('status code 404')) return null
      throw error
    }
    channelId = getPostPageChannelId(postEndpoint.payload.params)
  }

  const postPage = await innertube.getPost(postId, channelId)
  // Pages of deleted posts have no post
  return parseInRequestLanguage(innertube, () => parseLocalCommunityPosts(postPage)[0] ?? null)
}

/**
 * Loads a post's comments like youtubei.js does, but can put a linked comment's thread first.
 * @param {string} postId
 * @param {string} channelId
 * @param {'TOP_COMMENTS' | 'NEWEST_FIRST'} [sortBy]
 * @param {string} [commentId] its thread comes first, and a linked reply after it
 * @param {Innertube} [innertube] a session from `createLocalCommentsClient`
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function getLocalCommunityPostComments(postId, channelId, sortBy, commentId = undefined, innertube = undefined, { signal } = {}) {
  innertube ??= await createLocalCommentsClient(undefined, { signal })
  const continuation = createPostCommentsContinuation(postId, channelId, sortBy === 'NEWEST_FIRST', commentId)
  const response = await innertube.actions.execute('/browse', { continuation })
  if (isEmptyCommentsPage(response.data)) throw new EmptyCommentsPageError()
  return setRequestLanguage(new YT.Comments(innertube.actions, response.data), innertube.session.lang)
}

/**
 * The share of the votes of each choice of a post's poll, which YouTube's
 * website only shows to viewers who voted. The Android client shows them to
 * everyone, but sends its layout templates with them.
 * @param {string} postId
 * @param {string} channelId
 */
export async function getLocalPollResults(postId, channelId) {
  const innertube = await createInnertube()
  const response = await innertube.actions.execute('/browse', {
    browseId: 'FEpost_detail',
    params: createPostPageParams(postId, channelId),
    client: 'ANDROID'
  })
  return parsePollResults(response.data)
}

/** Fetch public history metadata without player setup or stream extraction. */
export async function getLocalHistoryMetadata(videoId, signal) {
  const innertube = await createInnertube({
    signal,
    fetchFunc: async (input, init) => checkHistoryRepairResponse(await localApiFetch(input, init)),
  })
  return fetchPublicPlayerMetadata(innertube, videoId, signal)
}

/**
 * The category of a video, such as "Music", in English in every language,
 * without player setup or stream extraction.
 * @param {string} videoId
 * @param {AbortSignal} [signal]
 */
export async function getLocalVideoCategory(videoId, signal) {
  const player = await fetchPublicPlayerMetadata(await createInnertube({ signal }), videoId, signal)
  const category = player?.videoDetails?.videoId === videoId ? player.microformat?.playerMicroformatRenderer?.category : undefined
  if (typeof category !== 'string') throw new Error('Video category unavailable')
  return category
}

/** Reuse one lightweight session while checking a playlist's video availability. */
export async function createLocalPlaylistAvailabilityChecker(signal) {
  const innertube = await createInnertube({
    signal,
    // isUnavailablePlayerResponse recognizes YouTube's English reasons
    language: 'en',
    fetchFunc: async (input, init) => checkHistoryRepairResponse(await localApiFetch(input, init)),
  })
  return (videoId, requestSignal) => fetchPublicPlayerMetadata(innertube, videoId, requestSignal)
}

/**
 * Fetch the publication dates, views, and channels missing from search results,
 * such as the dates of auto-generated Topic videos.
 * @param {any[]} entries
 */
export function getLocalMissingVideoMetadata(entries) {
  const language = getLocalContentLanguage()
  let innertube
  const getInnertube = () => (innertube ??= createInnertube({ language }))
  return fetchMissingVideoMetadata(
    entries,
    async videoId => fetchPublicPlayerMetadata(await getInnertube(), videoId),
    async videoId => (await (await getInnertube()).actions.execute('/next', { videoId, parse: false })).data,
    language
  )
}

async function fetchPublicPlayerMetadata(innertube, videoId, signal) {
  // Actions.execute does not pass a request signal through to HTTPClient.fetch.
  const response = await innertube.session.http.fetch('/player', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ videoId, contentCheckOk: true, racyCheckOk: true }),
    signal,
  })
  return response.json()
}

/**
 * @param {string} clipId
 * @param {AbortSignal} [signal]
 */
export async function getLocalClip(clipId, signal) {
  const innertube = await createInnertube({ signal })

  const clipResponse = await innertube.resolveURL('https://www.youtube.com/clip/' + clipId)

  const videoId = clipResponse?.payload?.videoId

  return parseVideoClipsParams(videoId, clipResponse.payload.params)
}
