import { markRaw, toRaw } from 'vue'

import i18n from '../../i18n/index'

import { commitCustomThemesEdit } from '../../helpers/customThemeSync.js'
import { CUSTOM_THEMES_SYNC_KEY } from '../../../customTheme.js'
import { trackSettingWrite } from './settings'
import {
  CHANNEL_HANDLE_REGEX,
  createStaticDataURL,
  getVideoParamsFromUrl,
  replaceFilenameForbiddenChars,
  searchFiltersMatch,
} from '../../helpers/utils'
import {
  loadLegacyChannelThumbnailCache,
  loadLegacyVideoAvatarCache,
} from '../../helpers/channelThumbnailStorage'
import { getSettingsWindowIconButton, morphUtilityWindow } from '../../helpers/utilityWindowMorph'
import { startsOnTelevision } from '../../helpers/television'
import { getAvailableSearchSettings, loadLastSearchPlatform, saveLastSearchPlatform } from '../../helpers/searchPlatforms'
import { getSearchFilterTabId } from '../../../search-history'
import { fitSearchSettings, getSearchRouteQuery, YOUTUBE } from '../../../searchSettings.js'
import { getLinkedCommentQuery } from '../../../sharedUtils.js'
import { getExternalMediaFileNameId, isExternalMediaHistoryId } from '../../helpers/externalMediaHistory.js'
import { isYouTubeHostname } from '../../../youTubeHostname.js'
import {
  mergeYouTubeCaptionLanguageCodes,
  YOUTUBE_CAPTION_LANGUAGE_CODES,
} from '../../helpers/player/youtubeCaptionLanguages'

const checkYoutubeChannelId = id => /^UC[\w-]{22}$/.test(id)
const CHANNEL_THUMBNAIL_CACHE_LIMIT = 200
const VIDEO_AVATAR_CACHE_LIMIT = 200
// Every rendered video card adds an entry. Far more than the cards any feed or
// list keeps mounted, so evicting the oldest never blanks a visible card.
const DE_ARROW_CACHE_LIMIT = 5000

let settingsWindowMorph = Promise.resolve()

/**
 * Throws if the videos lack the details the add to playlist prompt needs.
 * @param {unknown} videos
 */
function assertValidPlaylistPromptVideos(videos) {
  const requiredVideoKeys = [
    'videoId',
    'title',
    'lengthSeconds',

    // These two properties will be missing for shorts added to a playlist from anywhere but the watch page
    // 'author',
    // 'authorId',

    // `timeAdded` should be generated when videos are added
    // Not when a prompt is displayed
    // 'timeAdded',

    // `playlistItemId` should be generated anyway
    // 'playlistItemId',

    // `type` should be added in action anyway
    // 'type',
  ]
  let missingKeys = []
  const valid = Array.isArray(videos) && videos.every((video) => {
    missingKeys = requiredVideoKeys.filter(key => !Object.hasOwn(video, key))
    return missingKeys.length === 0
  })

  if (!valid) {
    const errorMsgText = 'Incorrect videos data passed when opening playlist prompt'
    console.error(errorMsgText)
    console.error({ videoObjectArray: videos, missingKeys })
    throw new Error(errorMsgText)
  }
}

function morphSettingsWindow(commit, update, getButton) {
  settingsWindowMorph = morphUtilityWindow(update, getButton, morphing => {
    commit('setSettingsWindowMorphing', morphing)
  })
  return settingsWindowMorph
}

// The page stays interactive during a morph, so retry requests made meanwhile
// once it finishes instead of dropping them.
async function afterSettingsWindowMorph(state, retry) {
  while (state.settingsWindowMorphing) await settingsWindowMorph.catch(() => {})
  return retry()
}

function getMinimizedSettingsWindowButton() {
  return document.querySelector('.minimizedUtilityButton')
}

// Each search keeps every loaded page of results, so a session only keeps the
// most recently loaded ones to return to.
const MAX_SESSION_SEARCHES = 30
const EMPTY_TRENDING_CACHE = Object.freeze({ gaming: null, music: null, sports: null, podcasts: null })

const state = {
  isSideNavOpen: false,
  outlinesHidden: true,
  // TVs and TV boxes, whose remotes move focus with the arrow keys.
  television: startsOnTelevision,
  sessionSearchHistory: [],
  popularCache: null,
  trendingCache: {
    gaming: null,
    music: null,
    sports: null,
    podcasts: null
  },
  trendingCacheRegion: null,
  cachedPlaylists: {},
  /**
   * How each tab plays the playlist it plays, which the watch page and the
   * media page share as entries of a user playlist play on either of them.
   * @type {Record<string, { key: string, shuffle: boolean, shuffleFromDefault: boolean, loop: boolean, order: string[] | null }>}
   */
  playlistSessionsByTabId: {},
  /**
   * Where each tab continues the playlist that the watch queue interrupted,
   * once the queue has played. `autoplay` is whether the return autoplays, as the
   * Autoplay toggle showed it, which queued videos from other playlists leave alone,
   * and `autoplayChosen` whether the viewer chose it with the toggle, which the
   * playlist then keeps after the return, see `playlistAutoplayByTabId`.
   * @type {Record<string, { route: object, queuedPath: string, video: object | null, autoplay?: boolean, autoplayChosen?: boolean }>}
   */
  playlistAfterQueueByTabId: {},
  /**
   * The watch page's Autoplay toggle choice for continuing the playlist each tab
   * plays, by its session key, which the media page follows too. Kept apart from
   * the playlist session, which a page that plays another playlist replaces.
   * @type {Record<string, { key: string, autoplay: boolean }>}
   */
  playlistAutoplayByTabId: {},
  deArrowCache: {},
  // Seed the in-memory fallback once so upgraded sessions can migrate unloaded
  // tabs to image files without opening every tab first.
  channelThumbnailCache: loadLegacyChannelThumbnailCache(),
  videoAvatarCache: loadLegacyVideoAvatarCache(),
  /** @type {{ id: number, icon: string[], message: string, percentage: number }[]} */
  progressOperations: [],
  showAddToPlaylistPrompt: false,
  showCreatePlaylistPrompt: false,
  isKeyboardShortcutPromptShown: false,
  settingsWindowOpen: false,
  settingsWindowMinimized: false,
  /** Step the tutorial overlay opened at, or null while it is closed */
  tutorialStep: null,
  settingsWindowMorphing: false,
  settingsWindowReturnView: null,
  settingsWindowView: null,
  settingsWindowSection: null,
  settingsWindowSectionRequest: null,
  customThemeEditorOpen: false,
  customThemes: [],
  showSearchFilters: false,
  toBeAddedToPlaylistVideoList: [],
  /** Videos the add to playlist prompt is waiting for, see `showAddToPlaylistPromptForManyVideos` */
  toBeAddedToPlaylistPendingVideos: null,
  newPlaylistDefaultProperties: {},
  newPlaylistVideoObject: [],
  regionNames: [],
  regionValues: [],
  youtubeCaptionLanguageCodes: [...YOUTUBE_CAPTION_LANGUAGE_CODES],
  searchSettingsByTabId: {},
  /** The platform the user last chose, which the searches of new tabs start with */
  lastSearchPlatform: loadLastSearchPlatform(),
  /** Search bar text by tab, since one search bar is shared by every tab. */
  searchTextByTabId: {},
  externalPlayerNames: [],
  externalPlayerValues: [],
  externalPlayerCmdArguments: {},
  lastPopularRefreshTimestamp: '',
  lastTrendingRefreshTimestamp: {
    gaming: '',
    music: '',
    sports: '',
    podcasts: ''
  },
  subscriptionFirstAutoFetchRunData: {
    videos: false,
    liveStreams: false,
    shorts: false,
    posts: false,
  },
  appTitle: '',
  openPrompts: new Set()
}

const getters = {
  getIsSideNavOpen(state) {
    return state.isSideNavOpen
  },

  getOutlinesHidden(state) {
    return state.outlinesHidden
  },

  /** A TV's remote also comes with the TV layout on other devices. */
  getTelevision(state, getters) {
    return state.television || getters.getTvLayout
  },

  getSessionSearchHistory(state) {
    return state.sessionSearchHistory
  },

  getDeArrowCache: (state) => {
    return state.deArrowCache
  },

  getChannelThumbnail: (state) => (channelId) => {
    return state.channelThumbnailCache[channelId] ?? null
  },

  getVideoAvatar: (state) => (videoId) => {
    return state.videoAvatarCache[videoId] ?? null
  },

  getPopularCache(state) {
    return state.popularCache
  },

  getTrendingCacheForRegion: (state) => (region) => {
    return state.trendingCacheRegion === region ? state.trendingCache : EMPTY_TRENDING_CACHE
  },

  getCachedPlaylist: (state) => (tabId = 'web') => {
    return state.cachedPlaylists[tabId] ?? null
  },

  getPlaylistSession: (state) => (tabId = 'web') => state.playlistSessionsByTabId[tabId] ?? null,

  getPlaylistAfterQueue: (state) => (tabId = 'web') => state.playlistAfterQueueByTabId[tabId] ?? null,

  /** @returns {(tabId: string | undefined, key: string | null) => boolean | undefined} */
  getPlaylistAutoplay: (state) => (tabId = 'web', key) => {
    const choice = state.playlistAutoplayByTabId[tabId]
    return key !== null && choice?.key === key ? choice.autoplay : undefined
  },

  getLastSearchPlatform(state) {
    return state.lastSearchPlatform
  },

  /** @returns {(tabId?: string) => import('../../../searchSettings.js').SearchSettings} */
  getSearchSettings: (state, _getters, _rootState, rootGetters) => (tabId = 'web') => {
    return getAvailableSearchSettings(
      state.searchSettingsByTabId[tabId] ?? { platform: state.lastSearchPlatform },
      rootGetters.getDisabledPlatforms
    )
  },

  /** @returns {string | undefined} `undefined` until the tab's text is first set */
  getSearchText: (state) => (tabId = 'web') => {
    return state.searchTextByTabId[tabId]
  },

  getIsKeyboardShortcutPromptShown(state) {
    return state.isKeyboardShortcutPromptShown
  },

  getSettingsWindowOpen(state) {
    return state.settingsWindowOpen
  },

  getTutorialStep(state) {
    return state.tutorialStep
  },

  getSettingsWindowMinimized(state) {
    return state.settingsWindowMinimized
  },

  getSettingsWindowMorphing(state) {
    return state.settingsWindowMorphing
  },

  getSettingsWindowReturnView(state) {
    return state.settingsWindowReturnView
  },

  getSettingsWindowView(state) {
    return state.settingsWindowView
  },

  getSettingsWindowSection(state) {
    return state.settingsWindowSection
  },
  getSettingsWindowSectionRequest(state) {
    return state.settingsWindowSectionRequest
  },

  getCustomThemeEditorOpen(state) {
    return state.customThemeEditorOpen
  },

  getCustomThemes(state) {
    return state.customThemes
  },

  getShowAddToPlaylistPrompt(state) {
    return state.showAddToPlaylistPrompt
  },

  getShowCreatePlaylistPrompt(state) {
    return state.showCreatePlaylistPrompt
  },

  getShowSearchFilters(state) {
    return state.showSearchFilters
  },

  getToBeAddedToPlaylistVideoList(state) {
    return state.toBeAddedToPlaylistVideoList
  },

  getToBeAddedToPlaylistPendingVideos(state) {
    return state.toBeAddedToPlaylistPendingVideos
  },

  getNewPlaylistDefaultProperties(state) {
    return state.newPlaylistDefaultProperties
  },

  getNewPlaylistVideoObject(state) {
    return state.newPlaylistVideoObject
  },

  getProgressOperations(state) {
    return state.progressOperations
  },

  getRegionNames(state) {
    return state.regionNames
  },

  getRegionValues(state) {
    return state.regionValues
  },

  getYouTubeCaptionLanguageCodes(state) {
    return state.youtubeCaptionLanguageCodes
  },

  getExternalPlayerNames(state) {
    return state.externalPlayerNames
  },

  getExternalPlayerValues(state) {
    return state.externalPlayerValues
  },

  getExternalPlayerCmdArguments (state) {
    return state.externalPlayerCmdArguments
  },

  getLastTrendingRefreshTimestamp(state) {
    return state.lastTrendingRefreshTimestamp
  },

  getLastPopularRefreshTimestamp(state) {
    return state.lastPopularRefreshTimestamp
  },

  getSubscriptionForVideosFirstAutoFetchRun(state) {
    return state.subscriptionFirstAutoFetchRunData.videos === true
  },
  getSubscriptionForLiveStreamsFirstAutoFetchRun (state) {
    return state.subscriptionFirstAutoFetchRunData.liveStreams === true
  },
  getSubscriptionForShortsFirstAutoFetchRun (state) {
    return state.subscriptionFirstAutoFetchRunData.shorts === true
  },
  getSubscriptionForPostsFirstAutoFetchRun (state) {
    return state.subscriptionFirstAutoFetchRunData.posts === true
  },
  getAppTitle (state) {
    return state.appTitle
  },
  isAnyPromptOpen(state) {
    return state.openPrompts.size > 0
  }
}

let regionDataRequest = 0

const actions = {
  // Takes a function that saves the themes and resolves to the saved list.
  updateCustomThemes: (context, save) => trackSettingWrite(CUSTOM_THEMES_SYNC_KEY, () => commitCustomThemesEdit(context, save)),

  showOutlines({ commit }) {
    commit('setOutlinesHidden', false)
  },

  hideOutlines({ commit }) {
    commit('setOutlinesHidden', true)
  },

  parseScreenshotCustomFileName: function({ rootState }, payload) {
    const { pattern = rootState.settings.screenshotFilenamePattern, date, playerTime, videoId } = payload
    // Splitting whole milliseconds keeps %s and %t consistent and avoids the
    // float noise of `playerTime % 1`.
    const playerTimeMs = Math.round(playerTime * 1000)
    const keywords = [
      ['%Y', date.getFullYear()], // year 4 digits
      ['%M', (date.getMonth() + 1).toString().padStart(2, '0')], // month 2 digits
      ['%D', date.getDate().toString().padStart(2, '0')], // day 2 digits
      ['%H', date.getHours().toString().padStart(2, '0')], // hour 2 digits
      ['%N', date.getMinutes().toString().padStart(2, '0')], // minute 2 digits
      ['%S', date.getSeconds().toString().padStart(2, '0')], // second 2 digits
      ['%T', date.getMilliseconds().toString().padStart(3, '0')], // millisecond 3 digits
      ['%s', Math.floor(playerTimeMs / 1000)], // video position second n digits
      ['%t', (playerTimeMs % 1000).toString().padStart(3, '0')], // video position millisecond 3 digits
      ['%i', isExternalMediaHistoryId(videoId) ? getExternalMediaFileNameId(videoId) : videoId] // video id
    ]

    let parsedString = pattern
    for (const [key, value] of keywords) {
      parsedString = parsedString.replaceAll(key, value)
    }

    if (parsedString !== replaceFilenameForbiddenChars(parsedString)) {
      throw new Error(i18n.global.t('Settings.Player Settings.Screenshot.Error.Forbidden Characters'))
    }

    if (!parsedString) {
      throw new Error(i18n.global.t('Settings.Player Settings.Screenshot.Error.Empty File Name'))
    }

    return parsedString
  },

  // Opens the prompt for adding videos to playlists. Pass `pendingVideos`
  // ({ promise, cancel, videoCount, previewVideos }) instead of `videos` to open
  // it while the videos are still loading: the prompt shows the expected count
  // and preview until they arrive, and closing it cancels the loading.
  showAddToPlaylistPromptForManyVideos ({ commit, dispatch, state }, { videos, pendingVideos, newPlaylistDefaultProperties }) {
    if (pendingVideos == null) {
      assertValidPlaylistPromptVideos(videos)
    }

    state.toBeAddedToPlaylistPendingVideos?.cancel()
    commit('setToBeAddedToPlaylistPendingVideos', pendingVideos == null ? null : markRaw(pendingVideos))
    commit('setShowAddToPlaylistPrompt', true)
    commit('setToBeAddedToPlaylistVideoList', pendingVideos == null ? videos : [])
    if (newPlaylistDefaultProperties != null) {
      commit('setNewPlaylistDefaultProperties', newPlaylistDefaultProperties)
    }

    pendingVideos?.promise.then((loadedVideos) => {
      // The prompt was closed or already handed the videos over to a save
      if (state.toBeAddedToPlaylistPendingVideos !== pendingVideos) return

      commit('setToBeAddedToPlaylistPendingVideos', null)
      try {
        // Loading failures have already been reported
        if (loadedVideos == null) throw new Error('Could not load the videos')
        assertValidPlaylistPromptVideos(loadedVideos)
        commit('setToBeAddedToPlaylistVideoList', loadedVideos)
      } catch {
        dispatch('hideAddToPlaylistPrompt')
      }
    })
  },

  hideAddToPlaylistPrompt ({ commit, state }) {
    state.toBeAddedToPlaylistPendingVideos?.cancel()
    commit('setToBeAddedToPlaylistPendingVideos', null)
    commit('setShowAddToPlaylistPrompt', false)
    // The default value properties are only valid until prompt is closed
    commit('resetNewPlaylistDefaultProperties')
  },

  showCreatePlaylistPrompt ({ commit }, data) {
    commit('setShowCreatePlaylistPrompt', true)
    commit('setNewPlaylistVideoObject', data)
  },

  showKeyboardShortcutPrompt ({ commit }) {
    commit('setSettingsWindowReturnView', null)
    commit('setSettingsWindowView', null)
    commit('setIsKeyboardShortcutPromptShown', true)
    commit('setSettingsWindowMinimized', false)
    commit('setSettingsWindowOpen', true)
  },

  hideKeyboardShortcutPrompt ({ commit }) {
    commit('setIsKeyboardShortcutPromptShown', false)
  },

  showSettingsWindow ({ commit }, view = null) {
    commit('setIsKeyboardShortcutPromptShown', false)
    commit('setSettingsWindowReturnView', null)
    commit('setSettingsWindowView', view)
    commit('setSettingsWindowMinimized', false)
    commit('setSettingsWindowOpen', true)
  },

  // Back returns to the settings section that opened the view
  showSettingsViewFromSettings ({ commit }, view) {
    commit('setIsKeyboardShortcutPromptShown', false)
    commit('setSettingsWindowReturnView', 'settings')
    commit('setSettingsWindowView', view)
    commit('setSettingsWindowMinimized', false)
    commit('setSettingsWindowOpen', true)
  },

  toggleSettingsWindow ({ state, commit }) {
    const open = state.settingsWindowMinimized || !state.settingsWindowOpen ||
      state.settingsWindowView !== null ||
      state.isKeyboardShortcutPromptShown
    commit('setIsKeyboardShortcutPromptShown', false)
    commit('setSettingsWindowReturnView', null)
    commit('setSettingsWindowView', null)
    commit('setSettingsWindowMinimized', false)
    commit('setSettingsWindowOpen', open)
  },

  hideSettingsWindow ({ commit }) {
    commit('setSettingsWindowReturnView', null)
    commit('setSettingsWindowMinimized', false)
    commit('setSettingsWindowOpen', false)
  },

  // Morphs out of the app header button for the view when the window is closed
  openSettingsWindowFromIcon ({ state, commit, dispatch }, view = null) {
    if (state.settingsWindowMorphing) {
      return afterSettingsWindowMorph(state, () => dispatch('openSettingsWindowFromIcon', view))
    }
    if (state.settingsWindowOpen || state.settingsWindowMinimized) {
      return dispatch('showSettingsWindow', view)
    }
    return morphSettingsWindow(commit, async () => {
      commit('setIsKeyboardShortcutPromptShown', false)
      commit('setSettingsWindowReturnView', null)
      commit('setSettingsWindowView', view)
      commit('setSettingsWindowMinimized', false)
      commit('setSettingsWindowOpen', true)
    }, () => getSettingsWindowIconButton(view))
  },

  // Morphs back into the app header button for the current view if it is shown
  closeSettingsWindowToIcon ({ state, commit, dispatch }) {
    if (state.settingsWindowMorphing) {
      return afterSettingsWindowMorph(state, () => dispatch('closeSettingsWindowToIcon'))
    }
    const view = state.settingsWindowView
    if (!state.settingsWindowOpen || !getSettingsWindowIconButton(view)?.getClientRects().length) {
      return dispatch('hideSettingsWindow')
    }
    return morphSettingsWindow(commit, () => {
      commit('setSettingsWindowReturnView', null)
      commit('setSettingsWindowMinimized', false)
      commit('setSettingsWindowOpen', false)
    }, () => getSettingsWindowIconButton(view))
  },

  minimizeSettingsWindow ({ state, commit, dispatch }) {
    if (state.settingsWindowMorphing) {
      return afterSettingsWindowMorph(state, () => dispatch('minimizeSettingsWindow'))
    }
    if (!state.settingsWindowOpen) return
    return morphSettingsWindow(commit, () => {
      commit('setSettingsWindowOpen', false)
      commit('setSettingsWindowMinimized', true)
    }, getMinimizedSettingsWindowButton)
  },

  restoreSettingsWindow ({ state, commit, dispatch }) {
    if (state.settingsWindowMorphing) {
      return afterSettingsWindowMorph(state, () => dispatch('restoreSettingsWindow'))
    }
    if (!state.settingsWindowMinimized) return
    return morphSettingsWindow(commit, () => {
      commit('setSettingsWindowMinimized', false)
      commit('setSettingsWindowOpen', true)
    }, getMinimizedSettingsWindowButton)
  },

  showSettingsWindowRoot ({ commit }) {
    commit('setIsKeyboardShortcutPromptShown', false)
    commit('setSettingsWindowReturnView', null)
    commit('setSettingsWindowView', null)
  },

  showSearchFilters ({ commit }) {
    commit('setShowSearchFilters', true)
  },

  hideSearchFilters ({ commit }) {
    commit('setShowSearchFilters', false)
  },

  async getRegionData ({ commit }, locale) {
    const request = ++regionDataRequest
    const localePathExists = process.env.GEOLOCATION_NAMES.includes(locale)

    const url = createStaticDataURL(`/static/geolocations/${localePathExists ? locale : 'en-US'}.json`)

    const countries = await (await fetch(url)).json()

    // A later locale change requested other names meanwhile
    if (request !== regionDataRequest) return
    commit('setRegionNames', countries.names)
    commit('setRegionValues', countries.codes)
  },

  /**
   * @param {string | { url: string, tabId?: string }} payload the URL, optionally
   * with the tab it opens in, whose search filters apply instead of the presented tab's
   */
  async getYoutubeUrlInfo({ rootState, getters, rootGetters }, payload) {
    let { url: urlStr, tabId = rootGetters.getPresentedTabId } = typeof payload === 'string' ? { url: payload } : payload
    // Returns
    // - urlType [String] `video`, `playlist`
    //
    // If `urlType` is "video"
    // - videoId [String]
    // - timestamp [String]
    //
    // If `urlType` is "playlist"
    // - playlistId [String]
    // - query [Object]
    //
    // If `urlType` is "search"
    // - searchQuery [String]
    // - query [Object]
    //
    // If `urlType` is "hashtag"
    // Nothing else
    //
    // If `urlType` is "channel"
    // - channelId [String]
    //
    // If `urlType` is "clip"
    // - clipId
    //
    // If `urlType` is "unknown"
    // Nothing else
    //
    // If `urlType` is "invalid_url"
    // Nothing else

    if (CHANNEL_HANDLE_REGEX.test(urlStr)) {
      urlStr = `https://www.youtube.com/${urlStr}`
    }

    // The first of several pasted links opens. Together they would parse as one URL,
    // also when a single-line field removed the line breaks between them.
    const [firstLink, ...rest] = urlStr.trim().split(/\s+|(?<=[^\s/=?&+])(?=https?:\/\/)/i)
    if (/^https?:\/\//i.test(firstLink) && rest.some(part => /^https?:\/\//i.test(part))) urlStr = firstLink

    const { videoId, timestamp, playlistId, commentId, isShort } = getVideoParamsFromUrl(urlStr)
    if (videoId) {
      return {
        urlType: 'video',
        videoId,
        playlistId,
        timestamp,
        commentId,
        isShort
      }
    }

    let url
    try {
      url = new URL(urlStr)
    } catch {
      return {
        urlType: 'invalid_url'
      }
    }
    let urlType = 'unknown'

    const channelPattern =
      /^\/(?:(?<prefix>channel|user|c)\/)?(?<channelId>[^/]+)(?:\/(?<tab>join|featured|videos|shorts|live|streams|podcasts|releases|courses|shows|playlists|about|community|channels))?\/?$/

    const hashtagPattern = /^\/hashtag\/(?<tag>[^#&/?]+)\/?$/
    const clipPattern = /^\/clip\/(?<clipId>.+)/
    const postPattern = /^\/post\/(?<postId>.+)/
    const showPattern = /^\/show\/VL(?<playlistId>.+)/
    const feedPattern = /^\/feed\/(?<type>trending|subscriptions|history|playlists|you|library)/
    const typePatterns = new Map([
      // /watch reaches here only without a video ID
      ['playlist', /^(\/playlist\/?|\/watch|\/embed(\/?videoseries)?)$/],
      ['show', showPattern],
      ['search', /^\/(?:results|search)\/?$/],
      ['hashtag', hashtagPattern],
      ['post', postPattern],
      ['feed', feedPattern],
      ['channel', channelPattern],
      ['clip', clipPattern]
    ])

    for (const [type, pattern] of typePatterns) {
      const matchFound = pattern.test(url.pathname)
      if (matchFound) {
        urlType = type
        break
      }
    }

    switch (urlType) {
      case 'playlist': {
        if (!url.searchParams.has('list')) {
          return { urlType: 'unknown' }
        }

        const playlistId = url.searchParams.get('list')
        url.searchParams.delete('list')

        const query = {}
        for (const [param, value] of url.searchParams) {
          query[param] = value
        }

        return {
          urlType: 'playlist',
          playlistId,
          query
        }
      }

      case 'show': {
        const match = url.pathname.match(showPattern)
        // The playlist page lists a show's seasons, and opens the season a link names
        const query = { show: '1' }
        const season = url.searchParams.get('season')
        if (season) query.season = season
        return {
          urlType: 'playlist',
          playlistId: match.groups.playlistId,
          query
        }
      }

      case 'search': {
        let searchQuery = null
        if (url.searchParams.has('search_query')) {
          // https://www.youtube.com/results?search_query={QUERY}
          searchQuery = url.searchParams.get('search_query')
          url.searchParams.delete('search_query')
        }
        if (url.searchParams.has('q')) {
          // https://redirect.invidious.io/search?q={QUERY}
          searchQuery = url.searchParams.get('q')
          url.searchParams.delete('q')
        }
        if (searchQuery == null) {
          return { urlType: 'unknown' }
        }

        const query = getSearchRouteQuery(fitSearchSettings(getters.getSearchSettings(getSearchFilterTabId(tabId)), YOUTUBE))

        for (const [param, value] of url.searchParams) {
          query[param] = value
        }
        // They search YouTube, whichever platform the tab searches
        query.platform = YOUTUBE

        return {
          urlType: 'search',
          searchQuery,
          query
        }
      }

      case 'hashtag': {
        const match = url.pathname.match(hashtagPattern)
        const hashtag = match.groups.tag

        return {
          urlType: 'hashtag',
          hashtag
        }
      }

      case 'clip': {
        // Resolving a clip sends its ID to YouTube, which no other site's address may reach
        if (!isYouTubeHostname(url.hostname)) return { urlType: 'unknown' }
        const match = url.pathname.match(clipPattern)
        const clipId = match.groups.clipId

        return { urlType: 'clip', clipId }
      }

      case 'post': {
        const match = url.pathname.match(postPattern)
        const postId = match.groups.postId
        const authorId = url.searchParams.get('ucid')
        const query = { ...(authorId ? { authorId } : {}), ...getLinkedCommentQuery(url) }
        return {
          urlType: 'post',
          postId,
          query
        }
      }
      /*
      Using RegExp named capture groups from ES2018
      To avoid access to specific captured value broken

      Channel URL (ID-based)
      https://www.youtube.com/channel/UCfMJ2MchTSW2kWaT0kK94Yw
      https://www.youtube.com/channel/UCfMJ2MchTSW2kWaT0kK94Yw/about
      https://www.youtube.com/channel/UCfMJ2MchTSW2kWaT0kK94Yw/channels
      https://www.youtube.com/channel/UCfMJ2MchTSW2kWaT0kK94Yw/community
      https://www.youtube.com/channel/UCfMJ2MchTSW2kWaT0kK94Yw/featured
      https://www.youtube.com/channel/UCfMJ2MchTSW2kWaT0kK94Yw/join
      https://www.youtube.com/channel/UCfMJ2MchTSW2kWaT0kK94Yw/playlists
      https://www.youtube.com/channel/UCfMJ2MchTSW2kWaT0kK94Yw/videos

      Custom URL

      https://www.youtube.com/c/YouTubeCreators
      https://www.youtube.com/c/YouTubeCreators/about
      etc.

      Legacy Username URL

      https://www.youtube.com/user/ufoludek
      https://www.youtube.com/user/ufoludek/about
      etc.

      */
      case 'channel': {
        const match = url.pathname.match(channelPattern)
        const rawChannelId = match.groups.channelId
        // Only YouTube has channel links without a prefix, like youtube.com/name.
        // On other sites, such as Invidious instances, that path is something else.
        if (match.groups.prefix == null && !rawChannelId.startsWith('@') && !isYouTubeHostname(url.hostname)) {
          return { urlType: 'unknown' }
        }
        let channelId = rawChannelId
        if (rawChannelId.startsWith('@') && checkYoutubeChannelId(rawChannelId.slice(1))) {
          channelId = rawChannelId.slice(1)
        }
        if (!channelId) {
          return { urlType: 'unknown' }
        }

        let channelUrlPath = url.pathname
        if (channelId !== rawChannelId) {
          channelUrlPath = `/channel/${channelId}${match.groups.tab ? `/${match.groups.tab}` : ''}`
        }

        let subPath
        switch (match.groups.tab) {
          case 'shorts':
            subPath = 'shorts'
            break
          case 'live':
          case 'streams':
            subPath = 'live'
            break
          case 'playlists':
            subPath = 'playlists'
            break
          case 'podcasts':
            subPath = 'podcasts'
            break
          case 'courses':
            subPath = 'courses'
            break
          case 'shows':
            subPath = 'shows'
            break
          case 'releases':
            subPath = 'releases'
            break
          case 'channels':
          case 'about':
            subPath = 'about'
            break
          case 'community':
            if (url.searchParams.has('lb')) {
              // if it has the lb search parameter then it is linking a specific community post
              const postId = url.searchParams.get('lb')
              const query = { authorId: channelId, ...getLinkedCommentQuery(url) }
              return {
                urlType: 'post',
                postId,
                query
              }
            }
            subPath = 'community'
            break
          case 'videos':
            subPath = 'videos'
            break
          default:
            subPath = rootGetters.getBackendPreference === 'local' && !rootState.settings.hideChannelHome ? 'home' : 'videos'
            break
        }
        return {
          urlType: 'channel',
          channelId,
          subPath,
          // The original URL could be from Invidious.
          // We need to make sure it starts with youtube.com, so that YouTube's resolve endpoint can recognise it
          url: `https://www.youtube.com${channelUrlPath}`
        }
      }
      case 'feed': {
        /** @type {'trending' | 'subscriptions' | 'history' | 'playlists' | 'you' | 'library'} */
        const feedType = url.pathname.match(feedPattern).groups.type

        if (feedType === 'playlists' || feedType === 'you' || feedType === 'library') {
          return { urlType: 'userplaylists' }
        } else if (process.env.SUPPORTS_LOCAL_API || feedType !== 'trending') {
          return { urlType: feedType }
        }
        // Can fall through if a trending URL is detected in a build without the local API
      }

      default: {
        // Unknown URL type
        return {
          urlType: 'unknown'
        }
      }
    }
  },

  clearSessionSearchHistory ({ commit }) {
    commit('setSessionSearchHistory', [])
  },

  async getExternalPlayerCmdArgumentsData ({ commit }) {
    const url = createStaticDataURL('/static/external-player-map.json')
    const externalPlayerMap = await (await fetch(url)).json()
    // Sort external players alphabetically & case-insensitive, keep default entry at the top
    const playerNone = externalPlayerMap.shift()
    externalPlayerMap.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    externalPlayerMap.unshift(playerNone)

    const externalPlayerNames = externalPlayerMap.map((entry) => { return entry.name })
    const externalPlayerValues = externalPlayerMap.map((entry) => { return entry.value })
    const externalPlayerCmdArguments = externalPlayerMap.reduce((result, item) => {
      result[item.value] = item.cmdArguments
      return result
    }, {})

    commit('setExternalPlayerNames', externalPlayerNames)
    commit('setExternalPlayerValues', externalPlayerValues)
    commit('setExternalPlayerCmdArguments', externalPlayerCmdArguments)
  },
}

/** @type {WeakMap<object, number>} */
const deArrowCacheSizes = new WeakMap()

/**
 * Adds a new entry, evicting the oldest one at the limit. Object keys keep
 * insertion order, so the first key is the oldest.
 * @param {Record<string, object>} cache
 * @param {{ videoId: string }} entry
 */
function addDeArrowCacheEntry(cache, entry) {
  const raw = toRaw(cache)
  const isNew = !Object.hasOwn(raw, entry.videoId)
  let size = deArrowCacheSizes.get(raw)
  if (size === undefined) size = Object.keys(raw).length
  if (isNew) {
    let excess = size - DE_ARROW_CACHE_LIMIT + 1
    if (excess > 0) {
      for (const key in raw) {
        delete cache[key]
        size--
        if (--excess === 0) break
      }
    }
    size++
  }
  cache[entry.videoId] = entry
  deArrowCacheSizes.set(raw, size)
}

const mutations = {
  toggleSideNav (state) {
    state.isSideNavOpen = !state.isSideNavOpen
  },

  setOutlinesHidden(state, value) {
    state.outlinesHidden = value
  },

  setTelevision(state, value) {
    state.television = value
  },

  addProgressOperation (state, operation) {
    state.progressOperations.push(operation)
  },

  updateProgressOperation (state, { id, ...progress }) {
    const operation = state.progressOperations.find(operation => operation.id === id)
    if (operation) {
      Object.assign(operation, progress)
    }
  },

  removeProgressOperation (state, id) {
    state.progressOperations = state.progressOperations.filter(operation => operation.id !== id)
  },

  setSessionSearchHistory (state, history) {
    state.sessionSearchHistory = history
  },

  addVideoToDeArrowCache (state, payload) {
    if (!(payload.videoId in state.deArrowCache)) {
      addDeArrowCacheEntry(state.deArrowCache, payload)
    }
  },

  addThumbnailToDeArrowCache (state, payload) {
    if (payload.videoId in state.deArrowCache) {
      state.deArrowCache[payload.videoId] = payload
    } else {
      addDeArrowCacheEntry(state.deArrowCache, payload)
    }
  },

  setChannelThumbnail (state, { channelId, thumbnail }) {
    if (!channelId || !thumbnail) {
      return
    }

    const cache = state.channelThumbnailCache
    if (cache[channelId] === thumbnail) {
      return
    }

    const keys = Object.keys(cache)
    if (!(channelId in cache) && keys.length >= CHANNEL_THUMBNAIL_CACHE_LIMIT) {
      delete cache[keys[0]]
    }

    cache[channelId] = thumbnail
  },

  setVideoAvatar (state, { videoId, avatar }) {
    if (!videoId || !avatar) return

    const cache = state.videoAvatarCache
    if (cache[videoId] === avatar) return

    const keys = Object.keys(cache)
    if (!(videoId in cache) && keys.length >= VIDEO_AVATAR_CACHE_LIMIT) {
      delete cache[keys[0]]
    }

    cache[videoId] = avatar
  },

  removeFromSessionSearchHistory (state, { query, searchSettings }) {
    state.sessionSearchHistory = state.sessionSearchHistory.filter((search) => {
      return search.query !== query || !searchFiltersMatch(search.searchSettings, searchSettings)
    })
  },

  addToSessionSearchHistory (state, payload) {
    const sameSearch = state.sessionSearchHistory.findIndex((search) => {
      return search.query === payload.query && searchFiltersMatch(payload.searchSettings, search.searchSettings) &&
        (search.spellCorrection ?? true) === (payload.spellCorrection ?? true)
    })

    const rawData = Array.isArray(payload.data) ? markRaw(payload.data) : payload.data
    if (sameSearch !== -1) {
      state.sessionSearchHistory[sameSearch].data = rawData
      state.sessionSearchHistory[sameSearch].apiUsed = payload.apiUsed
      if (Object.hasOwn(payload, 'nextPageRef')) {
        state.sessionSearchHistory[sameSearch].nextPageRef = payload.nextPageRef
      }
      if (Object.hasOwn(payload, 'searchPage')) {
        state.sessionSearchHistory[sameSearch].searchPage = payload.searchPage
      }
      if (Object.hasOwn(payload, 'hasMoreResults')) {
        state.sessionSearchHistory[sameSearch].hasMoreResults = payload.hasMoreResults
      }
      if (Object.hasOwn(payload, 'searchNotice')) {
        state.sessionSearchHistory[sameSearch].searchNotice = payload.searchNotice
        state.sessionSearchHistory[sameSearch].searchCorrection = payload.searchCorrection
        state.sessionSearchHistory[sameSearch].searchParams = payload.searchParams
      }
      state.sessionSearchHistory.push(...state.sessionSearchHistory.splice(sameSearch, 1))
    } else {
      state.sessionSearchHistory.push({ ...payload, data: rawData })
      if (state.sessionSearchHistory.length > MAX_SESSION_SEARCHES) {
        state.sessionSearchHistory.splice(0, state.sessionSearchHistory.length - MAX_SESSION_SEARCHES)
      }
    }
  },

  setShowAddToPlaylistPrompt (state, payload) {
    state.showAddToPlaylistPrompt = payload
  },

  setShowCreatePlaylistPrompt (state, payload) {
    state.showCreatePlaylistPrompt = payload
  },

  setIsKeyboardShortcutPromptShown (state, payload) {
    state.isKeyboardShortcutPromptShown = payload
  },

  setSettingsWindowOpen (state, payload) {
    state.settingsWindowOpen = payload
  },

  setTutorialStep (state, payload) {
    state.tutorialStep = payload
  },

  setSettingsWindowMinimized (state, payload) {
    state.settingsWindowMinimized = payload
  },

  setSettingsWindowMorphing (state, payload) {
    state.settingsWindowMorphing = payload
  },

  setSettingsWindowReturnView (state, payload) {
    state.settingsWindowReturnView = payload
  },

  setSettingsWindowView (state, payload) {
    state.settingsWindowView = payload
  },

  /**
   * @param {object} state
   * @param {string | { section: string, tab?: string, subpage?: string } | null} payload the section,
   * optionally with the tab to show instead of the section's own, and the
   * `data-settings-subpage` button to open after showing it
   */
  setSettingsWindowSection (state, payload) {
    state.settingsWindowSectionRequest = payload === null
      ? null
      : typeof payload === 'string' ? { section: payload } : payload
  },
  rememberSettingsWindowSection (state, payload) {
    state.settingsWindowSection = payload
  },

  setCustomThemeEditorOpen (state, payload) {
    state.customThemeEditorOpen = payload
  },

  setCustomThemes (state, payload) {
    state.customThemes = payload
  },

  setShowSearchFilters (state, payload) {
    state.showSearchFilters = payload
  },

  setToBeAddedToPlaylistVideoList (state, payload) {
    state.toBeAddedToPlaylistVideoList = payload
  },

  setToBeAddedToPlaylistPendingVideos (state, payload) {
    state.toBeAddedToPlaylistPendingVideos = payload
  },

  setNewPlaylistDefaultProperties (state, payload) {
    state.newPlaylistDefaultProperties = payload
  },
  resetNewPlaylistDefaultProperties (state) {
    state.newPlaylistDefaultProperties = {}
  },

  setNewPlaylistVideoObject (state, payload) {
    state.newPlaylistVideoObject = payload
  },

  setPopularCache (state, value) {
    state.popularCache = value
  },

  setTrendingCache (state, { value, page, region }) {
    if (state.trendingCacheRegion !== region) {
      state.trendingCache = { ...EMPTY_TRENDING_CACHE }
      state.trendingCacheRegion = region
    }
    state.trendingCache[page] = value
  },

  /**
   * @param {typeof state} state
   * @param {{page: 'gaming' | 'music' | 'sports' | 'podcasts', timestamp: Date}} param1
   */
  setLastTrendingRefreshTimestamp (state, { page, timestamp }) {
    state.lastTrendingRefreshTimestamp[page] = timestamp
  },

  setLastPopularRefreshTimestamp (state, timestamp) {
    state.lastPopularRefreshTimestamp = timestamp
  },

  /**
   * @param {typeof state} state
   * @param {'gaming' | 'music' | 'sports' | 'podcasts'} page
   */
  clearTrendingCache(state, page) {
    state.trendingCache[page] = null
  },

  // Drops the caches of tabs that no longer exist.
  pruneTabCaches(state, tabIds) {
    for (const cache of [state.cachedPlaylists, state.playlistSessionsByTabId, state.playlistAfterQueueByTabId, state.playlistAutoplayByTabId, state.searchSettingsByTabId, state.searchTextByTabId]) {
      for (const tabId of Object.keys(cache)) {
        if (tabId !== 'web' && !tabIds.has(tabId)) {
          delete cache[tabId]
        }
      }
    }
  },

  setCachedPlaylist(state, { tabId = 'web', value }) {
    if (value == null) {
      delete state.cachedPlaylists[tabId]
    } else {
      state.cachedPlaylists[tabId] = value
    }
  },

  setPlaylistSession(state, { tabId = 'web', value }) {
    if (value == null) {
      delete state.playlistSessionsByTabId[tabId]
    } else {
      state.playlistSessionsByTabId[tabId] = value
    }
  },

  /**
   * @param {object} state
   * @param {{ tabId?: string, key: string | null, autoplay: boolean | undefined }} payload
   */
  setPlaylistAutoplay(state, { tabId = 'web', key, autoplay }) {
    if (key === null || autoplay === undefined) return
    state.playlistAutoplayByTabId[tabId] = { key, autoplay }
  },

  clearPlaylistAutoplayState(state) {
    state.playlistAutoplayByTabId = {}
    state.playlistAfterQueueByTabId = {}
  },

  setPlaylistAfterQueue(state, { tabId = 'web', value }) {
    if (value == null) {
      delete state.playlistAfterQueueByTabId[tabId]
    } else {
      state.playlistAfterQueueByTabId[tabId] = value
    }
  },

  setSearchText (state, { tabId = 'web', value }) {
    state.searchTextByTabId[tabId] = value
  },

  setSearchSettings (state, { tabId = 'web', value }) {
    state.searchSettingsByTabId[tabId] = value
  },

  setLastSearchPlatform (state, platform) {
    state.lastSearchPlatform = platform
    saveLastSearchPlatform(platform)
  },

  setRegionNames (state, value) {
    state.regionNames = value
  },

  setRegionValues (state, value) {
    state.regionValues = value
  },

  setYouTubeCaptionLanguageCodes(state, languages) {
    state.youtubeCaptionLanguageCodes = mergeYouTubeCaptionLanguageCodes([
      ...state.youtubeCaptionLanguageCodes,
      ...languages,
    ])
  },

  setExternalPlayerNames (state, value) {
    state.externalPlayerNames = value
  },

  setExternalPlayerValues (state, value) {
    state.externalPlayerValues = value
  },

  setExternalPlayerCmdArguments (state, value) {
    state.externalPlayerCmdArguments = value
  },

  // Use this to set the app title / document.title
  setAppTitle (state, value) {
    state.appTitle = value
  },

  addOpenPrompt(state, id) {
    state.openPrompts.add(id)
  },

  removeOpenPrompt(state, id) {
    state.openPrompts.delete(id)
  },

  setSubscriptionForVideosFirstAutoFetchRun (state) {
    state.subscriptionFirstAutoFetchRunData.videos = true
  },
  setSubscriptionForLiveStreamsFirstAutoFetchRun (state) {
    state.subscriptionFirstAutoFetchRunData.liveStreams = true
  },
  setSubscriptionForShortsFirstAutoFetchRun (state) {
    state.subscriptionFirstAutoFetchRunData.shorts = true
  },
  setSubscriptionForPostsFirstAutoFetchRun (state) {
    state.subscriptionFirstAutoFetchRunData.posts = true
  }
}

export default {
  state,
  getters,
  actions,
  mutations
}
