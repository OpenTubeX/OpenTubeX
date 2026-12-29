// @ts-check
// A YouTube channel with its tabs, which load as they are shown, its search,
// and the copy that the channel index keeps for when it cannot load.
import { computed, onScopeDispose, reactive, ref, shallowReactive, shallowRef, toRaw, watch } from 'vue'
import { YTNodes } from 'youtubei.js'
import store from '../../../renderer/store/index'
import { usesInvidiousApi } from '../../../apiBackends'
import { invidiousFallbackSignal, requestLocalWithFallback } from '../../../renderer/helpers/api/fallback'
import { invidiousGetChannelInfo, youtubeImageUrlToInvidious } from '../../../renderer/helpers/api/invidious'
import { getLocalChannel, parseChannelHomeTab, parseLocalChannelHeader, parseLocalSubscriberCount } from '../../../renderer/helpers/api/local'
import { getOriginalChannelProfile } from '../../../renderer/helpers/api/original-channel-name'
import { applyIndexedPlaylistCounts, filterByIndexSearch, loadIndexedChannel, loadIndexedPlaylistCounts, saveIndexedChannel } from '../../../renderer/helpers/channelIndex'
import { rememberChannelInfo } from '../../../renderer/helpers/channel-preferences'
import { resolveChannelId } from '../../../renderer/helpers/channels'
import { formatDate } from '../../../renderer/helpers/dateFormat'
import { extractNumberFromString } from '../../../renderer/helpers/feed-metadata.js'
import { isHistoryEntryWatched } from '../../../renderer/helpers/history'
import { reportLoadedPageTitle } from '../../../renderer/helpers/loadedPageTitles'
import { connectionEvents, getConnectionState, getWaitingOrigins, retryWaitingRequests } from '../../../renderer/helpers/networkRecovery'
import { showsOriginalText } from '../../../renderer/helpers/original-text'
import { setChannelShortsNavigationContext } from '../../../renderer/helpers/player/shorts'
import { canonicalChannelAvatarUrl } from '../../../renderer/helpers/playlist-bookmarks.js'
import { loadAccountPostRatings } from '../../../renderer/helpers/postInteractions'
import { shouldHideMembersOnlyContent } from '../../../renderer/helpers/restricted-playback'
import { isVideoHiddenByPreferences } from '../../../renderer/helpers/subscriptionFilters'
import { getChannelPlaylistId, getIconForSortPreference, getInvidiousApiErrorMessage, showApiErrorToast, showInvidiousFallbackToast } from '../../../renderer/helpers/utils'
import { getYouTubeSyncKey } from '../../../renderer/helpers/youtube-account-state'
import { parseInRequestLanguage, parseYouTubeDate } from '../../../renderer/helpers/youtube-text'
import { getChannelAboutLinks } from '../../../renderer/views/Channel/channel-about-links'
import { useChannelTabIndexing } from '../../../renderer/views/Channel/useChannelTabIndexing'
import { fitSearchSettings, getSearchRouteQuery, YOUTUBE } from '../../../searchSettings.js'
import { subscribeButton } from '../../actions/subscriptions.js'
import { showToast } from '../../actions/toasts.js'
import { imageUrl } from '../../format/details.js'
import { linkedText } from '../../format/richText.js'
import { routeText } from '../../format/routes.js'
import { dateTimeText, formatNumber, locale, subscribersText, t } from '../../format/text.js'
import { toggleTranslation, translationOf, wantTranslation } from '../../format/translations.js'
import { createList, listInfo } from '../../lists.js'
import { createChannelSearch } from './channelSearch.js'
import { CHANNEL_TABS, LIST_TABS, loadInvidiousTab, localTabs, withShortsSource } from './tabs.js'

/** @typedef {import('./tabs.js').ListTab} ListTab */
/** @typedef {typeof CHANNEL_TABS[number]} ChannelTab */

/** Names an address that leads to no channel. */
const MISSING_ID = '@@@'
/** The tabs whose failure on the local API loads the whole channel from an Invidious server. */
const MAIN_TABS = ['videos', 'shorts', 'live']
const LOCAL_PLAYLIST_SORTS = ['name_ascending', 'name_descending', 'most_videos', 'fewest_videos']

/** Shared by every channel page, so the switch stays as it is while browsing channels. */
const hideWatchedOverride = ref(/** @type {boolean | null} */ (null))
// Changing the setting makes it the default again.
store.watch(() => store.getters.getHideWatchedSubs, () => { hideWatchedOverride.value = null })

/** @param {ChannelTab} tab */
function tabDetails(tab) {
  switch (tab) {
    case 'home': return { label: t('Channel.Home.Home'), icon: 'house' }
    case 'videos': return { label: t('Channel.Videos.Videos'), icon: 'video' }
    case 'shorts': return { label: t('Global.Shorts'), icon: 'play' }
    case 'live': return { label: t('Channel.Live.Live'), icon: 'tower-broadcast' }
    case 'releases': return { label: t('Channel.Releases.Releases'), icon: 'headphones' }
    case 'shows': return { label: t('Channel.Shows.Shows'), icon: 'tv' }
    case 'podcasts': return { label: t('Channel.Podcasts.Podcasts'), icon: 'podcast' }
    case 'courses': return { label: t('Channel.Courses.Courses'), icon: 'book-open' }
    case 'playlists': return { label: t('Channel.Playlists.Playlists'), icon: 'list' }
    case 'community': return { label: t('Global.Posts'), icon: 'rss' }
    default: return { label: t('Channel.About.About'), icon: 'circle-info' }
  }
}

/** @param {string} tab @param {boolean} hasMore */
function emptyTabText(tab, hasMore) {
  switch (tab) {
    case 'videos':
      return hasMore
        ? t('Channel.Videos["This channel has videos but none could be displayed, try fetching more"]')
        : t('Channel.Videos.This channel does not currently have any videos')
    case 'shorts': return t('Channel.Shorts.This channel does not currently have any shorts')
    case 'live': return t('Channel.Live.This channel does not currently have any live streams')
    case 'releases': return t('Channel.Releases.This channel does not currently have any releases')
    case 'shows': return t('Channel.Shows.This channel does not currently have any shows')
    case 'podcasts': return t('Channel.Podcasts.This channel does not currently have any podcasts')
    case 'courses': return t('Channel.Courses.This channel does not currently have any courses')
    case 'playlists': return t('Channel.Playlists.This channel does not currently have any playlists')
    default: return t('Channel.Posts.This channel currently does not have any posts')
  }
}

/** @param {string} value */
const sortIcon = value => getIconForSortPreference(value)[1]

/** @param {string} value */
function sortLabel(value) {
  switch (value) {
    case 'popular': return t('Channel.Videos.Sort Types.Most Popular')
    case 'oldest': return t('Channel.Videos.Sort Types.Oldest')
    case 'relevance': return t('Search Filters.Prioritize.Most Relevant')
    case 'last': return t('Channel.Playlists.Sort Types.Last Video Added')
    case 'name_ascending': return t('User Playlists.Sort By.NameAscending')
    case 'name_descending': return t('User Playlists.Sort By.NameDescending')
    case 'most_videos': return t('Channel.Playlists.Sort Types.Most Videos')
    case 'fewest_videos': return t('Channel.Playlists.Sort Types.Fewest Videos')
    default: return t('Channel.Videos.Sort Types.Newest')
  }
}

/**
 * @param {{ id?: string, url?: string, tab?: string, query?: string, incognito?: boolean, appTab?: string }} input
 * @param {{ id: string }} page
 */
export function createChannelPage(input, page) {
  const { incognito = false, url } = input
  const { getters } = store
  const details = shallowReactive({
    id: input.id ?? '',
    name: '',
    verified: false,
    artist: false,
    banner: /** @type {string | null} */ (null),
    thumbnail: /** @type {string | null} */ (null),
    handle: /** @type {string | null} */ (null),
    subscribers: /** @type {number | null} */ (null),
    isTopic: false,
    familyFriendly: true,
    loaded: false,
  })
  const about = shallowReactive({
    description: '',
    joined: 0,
    views: /** @type {number | null} */ (null),
    videos: /** @type {number | null} */ (null),
    location: /** @type {string | null} */ (null),
    links: /** @type {{ title: string, url: string, iconUrl: string | null }[]} */ ([]),
    tags: /** @type {string[]} */ ([]),
    related: /** @type {{ id: string, name: string, thumbnailUrl: string }[]} */ ([]),
  })
  const status = shallowReactive({
    loading: true,
    error: /** @type {{ message: string, retryable: boolean, missing: boolean } | null} */ (null),
    source: /** @type {'local' | 'invidious' | 'saved' | ''} */ (''),
    canSearch: true,
    /** The saved copy shows while a load waits for the connection to return. */
    waiting: false,
  })
  const tabs = shallowRef(/** @type {ChannelTab[]} */ ([]))
  const requestedTab = ref(input.tab ?? '')
  const current = ref(/** @type {ChannelTab | 'search'} */ ('videos'))
  const home = shallowRef(/** @type {any[]} */ ([]))
  const index = shallowRef(/** @type {any} */ (null))
  const playlistCounts = shallowRef(new Map())
  const filters = reactive({ playlists: '', community: '', playlistSort: /** @type {string | null} */ (null) })
  /** @type {any} */
  let instance = null
  /** @type {AbortController | null} */
  let controller = null
  let mixed = false
  let generation = 0

  /** @type {Record<ListTab, any>} */
  const lists = /** @type {any} */ (Object.fromEntries(LIST_TABS.map(tab => [tab, {
    items: shallowRef([]),
    continuation: shallowRef(null),
    state: shallowReactive({ loaded: false, loading: false, failed: false, sort: 'newest', sortable: true, source: 'local' }),
    request: 0,
  }])))
  const aboutState = shallowReactive({ loaded: false, loading: false, failed: false })

  const backend = () => ({ backend: getters.getBackendPreference, fallback: getters.getBackendFallback })
  const subscription = () => getters.getSubscribedChannelsById.get(details.id) ?? null
  const isSubscribedAnywhere = () => getters.getSubscribedChannelIdSet.has(details.id)
  const hidesMembersOnly = () => shouldHideMembersOnlyContent(true, getters)
  const channel = {
    get id() { return details.id },
    get name() { return details.name },
    get isTopic() { return details.isTopic },
    get mixed() { return mixed },
    instance: loadInstance,
  }

  async function loadInstance() {
    if (instance) return instance
    const current = generation
    controller ??= new AbortController()
    const loaded = await getLocalChannel(details.id, controller.signal)
    if (current === generation) instance = loaded
    return loaded
  }

  function dropInstance() {
    controller?.abort()
    controller = null
    instance = null
  }

  async function readIndex() {
    const { id } = details
    const loaded = await loadIndexedChannel(id)
    if (id === details.id) index.value = loaded
    return loaded
  }

  const search = createChannelSearch({ channel, source: () => status.source || 'local', readIndex, hidesMembersOnly })

  // #region loading the channel
  function start() {
    const run = ++generation
    dropInstance()
    Object.assign(status, { loading: true, error: null, source: '', canSearch: true, waiting: false })
    details.loaded = false
    index.value = null
    if (url && !details.id) return resolveUrl(url, run)
    if (details.id === MISSING_ID) {
      fail(t('Channel.This channel does not exist'), { missing: true })
      return Promise.resolve()
    }
    return process.env.SUPPORTS_LOCAL_API && !usesInvidiousApi(getters.getBackendPreference) ? loadLocal() : loadInvidious()
  }

  /** @param {string} address @param {number} run */
  async function resolveUrl(address, run) {
    const id = await resolveChannelId(address, { preference: getters.getBackendPreference, fallback: getters.getBackendFallback })
    if (run !== generation) return
    details.id = id ?? MISSING_ID
    await start()
  }

  function resetTabs() {
    for (const list of Object.values(shownLists)) list.restart()
    for (const list of Object.values(lists)) {
      list.request++
      list.items.value = []
      list.continuation.value = null
      // Yattee servers ignore the sort order of channel tabs.
      Object.assign(list.state, { loaded: false, loading: false, failed: false, sortable: getters.getBackendPreference !== 'yattee' })
    }
    Object.assign(aboutState, { loaded: false, loading: false, failed: false })
    home.value = []
  }

  /** Replaces the saved copy, whose tabs load again, once a load that waited goes on. @param {'local' | 'invidious'} source */
  function leaveSaved(source) {
    if (status.source !== 'saved') return
    status.source = source
    resetTabs()
  }

  /** @param {string} message @param {{ missing?: boolean, retryable?: boolean }} [options] */
  function fail(message, { missing = false, retryable = false } = {}) {
    Object.assign(status, { loading: false, error: { message, retryable, missing }, waiting: false })
    details.name ||= subscription()?.name ?? ''
    details.thumbnail ??= subscription()?.thumbnail ?? null
    details.handle ??= subscription()?.handle ?? null
  }

  /** Saves what the channel's page told about it. @param {{ name: string, thumbnail: string | null | undefined, handle?: string | null }} loaded */
  function keepDetails({ name, thumbnail, handle }) {
    details.loaded = true
    const { id } = details
    rememberChannelInfo(id, { name, thumbnail: thumbnail ?? '' })
    if (thumbnail) store.commit('setChannelThumbnail', { channelId: id, thumbnail })
    store.dispatch('updateSubscriptionDetails', { channelId: id, channelName: name, channelThumbnailUrl: thumbnail, channelHandle: handle })
    store.dispatch('refreshPinnedChannelMetadata', { id, name, thumbnail: canonicalChannelAvatarUrl(thumbnail) })
    if (url) reportLoadedPageTitle(`channel:${url}`, name)
  }

  const originalText = () => getters.getAvoidTranslation === 'entire_app' ? getOriginalChannelProfile(instance.page.microformat) : /** @type {{ name?: string, description?: string }} */ ({})

  async function loadLocal(isFallback = false) {
    const run = ++generation
    status.source = 'local'
    status.loading = true
    resetTabs()
    // Requests to a site that is already unreachable wait without an event.
    setTimeout(showSavedWhileWaiting)
    try {
      controller ??= new AbortController()
      const loaded = /** @type {any} */ (instance ?? await requestLocalWithFallback(backend(), controller.signal, (/** @type {any} */ signal) => getLocalChannel(details.id, signal)))
      if (run !== generation) return
      leaveSaved('local')
      instance = loaded
      if (loaded.alert) {
        fail(loaded.alert, { missing: true })
        return
      }
      if (loaded.memo.has('ChannelAgeGate')) {
        const [gate] = loaded.memo.get('ChannelAgeGate')
        details.name = originalText().name ?? gate.channel_title
        details.thumbnail = gate.avatar[0].url
        keepDetails({ name: details.name, thumbnail: details.thumbnail })
        fail(t('Channel["This channel is age-restricted and currently cannot be viewed in OpenTubeX."]'))
        return
      }
      const header = /** @type {any} */ (parseLocalChannelHeader(loaded))
      const saved = subscription()
      const thumbnail = header.thumbnailUrl ?? saved?.thumbnail ?? null
      const subscribers = header.subscriberText ? parseInRequestLanguage(loaded, () => parseLocalSubscriberCount(header.subscriberText)) : Number.NaN
      Object.assign(details, {
        id: header.id ?? details.id,
        name: originalText().name ?? header.name ?? saved?.name ?? '',
        verified: header.authorVerified === true,
        artist: header.authorVerifiedArtist === true,
        thumbnail: thumbnail?.startsWith('//') ? `https:${thumbnail}` : thumbnail,
        handle: header.handle ?? saved?.handle ?? null,
        banner: header.bannerUrl ?? null,
        subscribers: Number.isNaN(subscribers) ? null : subscribers,
        familyFriendly: Boolean(loaded.metadata.is_family_safe),
        // Only the channels that YouTube generates for artists name their artist.
        isTopic: Boolean(loaded.metadata.music_artist_name),
      })
      mixed = details.isTopic || Boolean(loaded.header?.is(YTNodes.CarouselHeader, YTNodes.InteractiveTabbedHeader)) ||
        Boolean(loaded.header?.is(YTNodes.PageHeader) && loaded.header.content?.animated_image)
      about.tags = [...new Set([...header.tags, ...loaded.metadata.tags ?? []])]
      keepDetails({ name: details.name, thumbnail: details.thumbnail, handle: header.handle })
      if (!loaded.has_about) {
        aboutState.loaded = true
        Object.assign(about, { description: '', views: null, videos: null, joined: 0, location: null, links: [] })
      }
      // Some special channels start with a page of their own instead of Home.
      const firstTab = loaded.page.contents_memo?.getType(YTNodes.Tab)?.[0]?.endpoint?.metadata?.url
      const hasHome = loaded.has_home || !firstTab?.endsWith('/videos')
      if (hasHome) readHome()
      const available = new Set([
        'about',
        hasHome && 'home',
        (loaded.has_videos || details.isTopic) && 'videos',
        loaded.has_shorts && 'shorts',
        loaded.has_live_streams && 'live',
        loaded.has_podcasts && 'podcasts',
        (loaded.has_releases || details.isTopic) && 'releases',
        loaded.has_shows && 'shows',
        loaded.has_courses && 'courses',
        loaded.has_playlists && 'playlists',
        loaded.has_community && 'community',
      ])
      finishLoad(CHANNEL_TABS.filter(tab => available.has(tab)), loaded.has_search)
    } catch (error) {
      // A failure of a load that another one replaced must not start its fallback.
      if (run !== generation) return
      console.error(error)
      showApiErrorToast(t('Local API Error (Click to copy)'), error)
      if (!isFallback && getters.getBackendPreference === 'local' && getters.getBackendFallback) {
        showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
        return await loadInvidious(true)
      }
      return await showSaved(t('Subscriptions.Platforms.Channel Could Not Be Loaded'))
    }
  }

  async function loadInvidious(isFallback = false) {
    const run = ++generation
    status.source = 'invidious'
    status.loading = true
    dropInstance()
    resetTabs()
    setTimeout(showSavedWhileWaiting)
    try {
      const response = /** @type {any} */ (await invidiousGetChannelInfo(details.id, invidiousFallbackSignal(backend())))
      if (run !== generation) return
      leaveSaved('invidious')
      const thumbnail = response.authorThumbnails.at(-1)?.url ?? null
      Object.assign(details, {
        id: response.authorId,
        name: response.author,
        verified: response.authorVerified === true,
        artist: false,
        familyFriendly: response.isFamilyFriendly,
        subscribers: response.subCount ?? null,
        thumbnail: youtubeImageUrlToInvidious(thumbnail),
        // Invidious tells no handles.
        handle: subscription()?.handle ?? null,
        banner: response.authorBanners?.length > 0 ? youtubeImageUrlToInvidious(response.authorBanners[0].url) : null,
        isTopic: false,
      })
      keepDetails({ name: response.author, thumbnail })
      aboutState.loaded = true
      Object.assign(about, {
        description: response.description ?? '',
        links: [],
        tags: [],
        location: null,
        views: response.totalViews ?? null,
        videos: null,
        joined: response.joined * 1000,
        related: response.relatedChannels.map((/** @type {any} */ related) => ({
          id: related.authorId, name: related.author, thumbnailUrl: youtubeImageUrlToInvidious(related.authorThumbnails.at(-1)?.url ?? null)
        })),
      })
      finishLoad(CHANNEL_TABS.filter(tab => tab === 'about' || (tab !== 'home' && response.tabs.includes(tab))), true)
    } catch (error) {
      if (run !== generation) return
      console.error(error)
      showApiErrorToast(getInvidiousApiErrorMessage(getters.getBackendPreference), error)
      if (!isFallback && process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(getters.getBackendPreference) && getters.getBackendFallback) {
        showInvidiousFallbackToast(getters.getBackendPreference)
        return await loadLocal(true)
      }
      return await showSaved(error instanceof Error ? error.message : String(error))
    }
  }

  /** @param {ChannelTab[]} available @param {boolean} canSearch */
  function finishLoad(available, canSearch) {
    const showedSaved = status.waiting
    tabs.value = available
    Object.assign(status, { loading: false, error: null, canSearch, waiting: false })
    const text = search.query.value || input.query || ''
    if (text !== '' && (showedSaved || search.query.value !== text)) {
      searchFor(text)
    } else if (current.value !== 'search') {
      showTab(requestedTab.value)
    }
  }

  function readHome() {
    try {
      const parsed = parseInRequestLanguage(instance, () => mixed ? parseChannelHomeTab(instance) : parseChannelHomeTab(instance, details.id, details.name))
      /** @type {any[]} */
      const shorts = []
      home.value = parsed.map((/** @type {any} */ shelf) => ({
        ...shelf,
        content: shelf.content.map((/** @type {any} */ item) => {
          if (!item.isShort) return item
          const short = { ...item, shortSource: 'channel', shortChannelId: details.id }
          shorts.push(short)
          return short
        }),
      }))
      if (shorts.length > 0 && lists.shorts.items.value.length === 0) setChannelShortsNavigationContext(details.id, shorts)
      const related = new Map(home.value.flatMap(shelf => shelf.content).filter(item => item.type === 'channel').map(item => [item.id, { id: item.id, name: item.name, thumbnailUrl: item.thumbnail }]))
      about.related = [...related.values()]
    } catch (error) {
      console.error(error)
      showApiErrorToast(t('Local API Error (Click to copy)'), /** @type {any} */ (error))
    }
  }

  async function loadAbout() {
    const run = generation
    Object.assign(aboutState, { loaded: true, loading: true, failed: false })
    try {
      const page = await (await loadInstance()).getAbout()
      if (run !== generation) return
      about.links = getChannelAboutLinks(page)
      const full = page.is(YTNodes.ChannelAboutFullMetadata)
      const metadata = full ? page : page.metadata
      const number = (/** @type {any} */ text) => {
        const count = extractNumberFromString(text)
        return Number.isNaN(count) ? null : count
      }
      const joined = full ? page.joined_date : metadata.joined_date
      let description = full ? (page.description.isEmpty() ? '' : page.description.text) : metadata.description
      Object.assign(about, {
        views: number(full ? page.view_count.text : metadata.view_count),
        videos: full ? null : number(metadata.video_count),
        joined: joined && !joined.isEmpty() ? parseInRequestLanguage(instance, () => parseYouTubeDate(joined.text)) ?? 0 : 0,
        location: full ? (page.country.isEmpty() ? null : page.country.text) : metadata.country ?? null,
      })
      const original = originalText().description
      if (original && await showsOriginalText(original, description)) description = original
      if (run !== generation) return
      about.description = description ?? ''
    } catch (error) {
      if (run !== generation) return
      console.error(error)
      showApiErrorToast(t('Local API Error (Click to copy)'), /** @type {any} */ (error))
      if (fallsBackWhole()) return
      aboutState.failed = true
    } finally {
      if (run === generation) aboutState.loading = false
    }
  }

  /** Loads the whole channel from an Invidious server after a main tab failed. */
  function fallsBackWhole() {
    if (getters.getBackendPreference !== 'local' || !getters.getBackendFallback) return false
    showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
    loadInvidious(true)
    return true
  }
  // #endregion

  // #region tabs
  /** @param {ChannelTab} tab */
  function isHidden(tab) {
    switch (tab) {
      case 'home': return getters.getHideChannelHome || home.value.length === 0
      case 'shorts': return getters.getHideChannelShorts
      case 'playlists': return getters.getHideChannelPlaylists
      case 'community': return getters.getHideChannelCommunity
      case 'podcasts': return getters.getHideChannelPodcasts
      case 'releases': return getters.getHideChannelReleases
      case 'courses': return getters.getHideChannelCourses
      case 'shows': return getters.getHideChannelShows
      default: return false
    }
  }
  const shownTabs = computed(() => tabs.value.filter(tab => !isHidden(tab)))

  /** @param {string} tab */
  function showTab(tab) {
    const shown = /** @type {ChannelTab} */ (shownTabs.value.includes(/** @type {any} */ (tab)) ? tab : shownTabs.value[0] ?? 'videos')
    current.value = shown
    fetchTab(shown)
  }

  /** @param {ChannelTab} tab */
  function fetchTab(tab) {
    if (status.loading) return
    if (tab === 'about') {
      if (!aboutState.loaded && status.source === 'local') loadAbout()
      return
    }
    if (tab === 'home') return
    const list = lists[tab]
    if (list.state.loaded) return
    list.state.loaded = true
    if (status.source === 'saved') {
      const items = (index.value?.tabs[tab] ?? []).map((/** @type {any} */ doc) => doc.item).filter((/** @type {any} */ item) => !(hidesMembersOnly() && item.isMembersOnly))
      list.items.value = tab === 'shorts' ? withShortsSource(items.map((/** @type {any} */ item) => ({ ...item })), details.id) : items
      list.state.sortable = false
    } else {
      loadTab(tab, /** @type {'local' | 'invidious'} */ (status.source))
    }
  }

  /** Loads the first page of a tab. @param {ListTab} tab @param {'local' | 'invidious'} from @param {boolean} [isFallback] */
  async function loadTab(tab, from, isFallback = false) {
    const list = lists[tab]
    const request = ++list.request
    const run = generation
    const isCurrent = () => request === list.request && run === generation
    Object.assign(list.state, { loading: true, failed: false })
    list.items.value = []
    list.continuation.value = null
    shownLists[tab].restart()
    try {
      const { sort } = list.state
      const page = from === 'local' ? await localTabs[tab].first(channel, sort) : await loadInvidiousTab(tab, channel, sort, null)
      if (!isCurrent()) return
      list.items.value = page.items
      list.continuation.value = page.continuation
      Object.assign(list.state, { loading: false, source: from, ...(page.sortable === undefined ? {} : { sortable: page.sortable }) })
      if (sort === 'newest') cacheForFeeds(tab)
    } catch (error) {
      if (!isCurrent()) return
      console.error(error)
      showApiErrorToast(from === 'local' ? t('Local API Error (Click to copy)') : getInvidiousApiErrorMessage(getters.getBackendPreference), /** @type {any} */ (error))
      if (from === 'local' && MAIN_TABS.includes(tab)) {
        if (fallsBackWhole()) return
      } else if (!isFallback && getters.getBackendFallback) {
        if (from === 'local' && getters.getBackendPreference === 'local') {
          showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
          return await loadTab(tab, 'invidious', true)
        }
        if (from === 'invidious' && process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(getters.getBackendPreference)) {
          showInvidiousFallbackToast(getters.getBackendPreference)
          return await loadTab(tab, 'local', true)
        }
      }
      Object.assign(list.state, { loading: false, failed: true })
    }
  }

  /** @param {ListTab} tab */
  async function loadMore(tab) {
    const list = lists[tab]
    const { request } = list
    const run = generation
    const continuation = list.continuation.value
    if (continuation === null) return
    try {
      const page = list.state.source === 'local' ? await localTabs[tab].more(channel, continuation) : await loadInvidiousTab(tab, channel, list.state.sort, continuation)
      if (request !== list.request || run !== generation) return
      list.items.value = list.items.value.concat(page.items)
      list.continuation.value = page.continuation
    } catch (error) {
      if (request !== list.request || run !== generation) return
      showApiErrorToast(list.state.source === 'local' ? t('Local API Error (Click to copy)') : getInvidiousApiErrorMessage(getters.getBackendPreference), /** @type {any} */ (error))
      throw error
    }
  }

  /** Gives the feeds the newest entries that the page loaded, for subscribed channels. @param {ListTab} tab */
  function cacheForFeeds(tab) {
    const items = lists[tab].items.value
    if (!isSubscribedAnywhere() || items.length === 0) return
    const channelId = details.id
    // Indexing already saves the lists that this page loads.
    if (tab === 'videos') store.dispatch('updateSubscriptionVideosCacheByChannel', { channelId, videos: items, indexed: false })
    else if (tab === 'live') store.dispatch('updateSubscriptionLiveCacheByChannel', { channelId, videos: items, indexed: false })
    else if (tab === 'community') store.dispatch('updateSubscriptionPostsCacheByChannel', { channelId, posts: items, indexed: false })
    // The tab has no dates to sort Shorts by, but newer titles and view counts.
    else if (tab === 'shorts') store.dispatch('updateSubscriptionShortsCacheWithChannelPageShorts', { channelId, videos: items })
  }

  // A channel that the user subscribes to on its page shows in the feeds with what the page loaded.
  watch(isSubscribedAnywhere, subscribed => {
    if (!subscribed) return
    for (const tab of /** @type {const} */ (['videos', 'live', 'community'])) {
      if (lists[tab].state.loaded && !lists[tab].state.loading && lists[tab].state.sort === 'newest') cacheForFeeds(tab)
    }
  })
  // #endregion

  // #region the saved copy
  /**
   * Shows the saved copy, or the error without one.
   * @param {string | null} message null while the load waits for the connection
   */
  async function showSaved(message) {
    const run = generation
    const indexed = await readIndex()
    if (run !== generation || (message === null && !status.loading)) return
    const saved = indexed?.channel
    if (!saved?.name) {
      if (message !== null) fail(message, { retryable: true })
      return
    }
    status.source = 'saved'
    Object.assign(details, {
      name: saved.name,
      thumbnail: saved.thumbnailUrl ?? subscription()?.thumbnail ?? null,
      banner: saved.bannerUrl ?? null,
      handle: saved.handle ?? subscription()?.handle ?? null,
      subscribers: saved.subCount ?? null,
      verified: saved.verified === true,
      artist: saved.verifiedArtist === true,
      familyFriendly: saved.isFamilyFriendly !== false,
      isTopic: saved.isArtistTopicChannel === true,
    })
    const text = saved.about ?? {}
    Object.assign(about, {
      description: text.description ?? '',
      joined: text.joined ?? 0,
      views: text.viewCount ?? null,
      videos: text.videoCount ?? null,
      location: text.location ?? null,
      links: text.links ?? [],
      tags: text.tags ?? [],
      related: text.relatedChannels ?? [],
    })
    resetTabs()
    const savedTabs = Array.isArray(saved.tabs) ? saved.tabs : []
    finishLoad(CHANNEL_TABS.filter(tab => savedTabs.includes(tab) && (tab === 'about' ? saved.about !== undefined : (indexed?.tabs[tab]?.length ?? 0) > 0)), true)
    status.waiting = message === null
  }

  function showSavedWhileWaiting() {
    if (!status.loading || status.error || !details.id || status.source === 'saved') return
    let origin = 'https://www.youtube.com'
    try {
      if (status.source === 'invidious') origin = new URL(getters.getApiServerUrl).origin
    } catch {
      return
    }
    if (getConnectionState() === 'offline' || getWaitingOrigins().some(waiting => waiting === origin)) showSaved(null)
  }
  connectionEvents.addEventListener('change', showSavedWhileWaiting)
  connectionEvents.addEventListener('waiting', showSavedWhileWaiting)

  if (!incognito) {
    /** @param {ListTab} tab @returns {() => 'newest' | 'oldest' | 'other'} */
    const order = tab => () => ['newest', 'oldest'].includes(lists[tab].state.sort) ? lists[tab].state.sort : 'other'
    useChannelTabIndexing({
      channelId: () => details.id,
      enabled: () => status.source !== 'saved' && getters.getSaveChannelData,
      tabs: LIST_TABS.map(tab => ({ tab, list: lists[tab].items, continuation: lists[tab].continuation, order: order(tab) })),
    })
    watch(() => [status.loading, tabs.value, { ...details }, { ...about }, { ...aboutState }, getters.getSaveChannelData], () => {
      if (status.loading || status.error || !['local', 'invidious'].includes(status.source) || !details.loaded || !getters.getSaveChannelData) return
      saveIndexedChannel({
        channelId: details.id,
        name: details.name,
        thumbnailUrl: details.thumbnail,
        bannerUrl: details.banner,
        handle: details.handle,
        subCount: details.subscribers,
        verified: details.verified,
        verifiedArtist: details.artist,
        isFamilyFriendly: details.familyFriendly,
        isArtistTopicChannel: details.isTopic,
        tabs: tabs.value,
        ...(aboutState.loaded && !aboutState.loading && !aboutState.failed
          ? {
              about: {
                description: about.description,
                joined: about.joined,
                viewCount: about.views,
                videoCount: about.videos,
                location: about.location,
                links: toRaw(about.links),
                tags: toRaw(about.tags),
                relatedChannels: toRaw(about.related),
              },
            }
          : {}),
      })
    })
  }
  // #endregion

  // #region what the tabs show
  const hidesWatched = () => hideWatchedOverride.value ?? getters.getHideWatchedSubs
  /** @param {ListTab} tab */
  function shownItems(tab) {
    let items = /** @type {any[]} */ (lists[tab].items.value)
    if (tab === 'playlists') return shownPlaylists(items)
    if (tab === 'community') return filters.community.trim() === '' ? items : filterByIndexSearch(withSaved(items, 'community', 'postId'), filters.community, locale())
    if (!MAIN_TABS.includes(tab)) return items
    if (hidesWatched()) {
      getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
      const history = toRaw(getters.getHistoryCacheById)
      items = items.filter(video => !isHistoryEntryWatched(history[video.videoId]))
    }
    return tab === 'live' && getters.getHideLiveStreams ? items.filter(video => !video.liveNow && !video.isUpcoming) : items
  }

  /** The loaded items, then the saved ones they lack. @param {any[]} loaded @param {string} tab @param {string} key */
  function withSaved(loaded, tab, key) {
    const saved = index.value?.tabs[tab]
    if (!saved?.length) return loaded
    const ids = new Set(loaded.map(item => item[key]))
    return loaded.concat(saved.map((/** @type {any} */ doc) => doc.item).filter((/** @type {any} */ item) => !ids.has(item[key]) && !(hidesMembersOnly() && item.isMembersOnly)))
  }

  /** @param {any[]} loaded */
  function shownPlaylists(loaded) {
    const { playlistSort, playlists: text } = filters
    const items = applyIndexedPlaylistCounts(
      filterByIndexSearch(playlistSort !== null || text.trim() !== '' ? withSaved(loaded, 'playlists', 'playlistId') : loaded, text, locale()),
      playlistCounts.value,
      hidesMembersOnly()
    )
    const collator = new Intl.Collator(locale(), { sensitivity: 'base', numeric: true })
    const count = (/** @type {any} */ playlist) => Number.isFinite(playlist.videoCount) ? playlist.videoCount : -1
    switch (playlistSort) {
      case 'name_ascending': return items.toSorted((/** @type {any} */ a, /** @type {any} */ b) => collator.compare(a.title, b.title))
      case 'name_descending': return items.toSorted((/** @type {any} */ a, /** @type {any} */ b) => collator.compare(b.title, a.title))
      case 'most_videos': return items.toSorted((/** @type {any} */ a, /** @type {any} */ b) => count(b) - count(a))
      case 'fewest_videos': return items.toSorted((/** @type {any} */ a, /** @type {any} */ b) => count(a) - count(b))
      default: return items
    }
  }
  watch([lists.playlists.items, index], async ([loaded, indexed]) => {
    const ids = [...loaded, ...(indexed?.tabs.playlists ?? []).map((/** @type {any} */ doc) => doc.item)].map(playlist => playlist.playlistId)
    if (ids.length === 0) return
    const { id } = details
    const counts = await loadIndexedPlaylistCounts([...new Set(ids)])
    if (id === details.id) playlistCounts.value = counts
  })
  // The filters look through the saved items as well.
  watch(() => filters.playlistSort !== null || filters.playlists !== '' || filters.community !== '', filtering => {
    if (filtering && index.value === null) readIndex()
  })
  // The Shorts player goes on with the list as it shows.
  watch(() => shownItems('shorts'), shorts => {
    if (shorts.length > 0) setChannelShortsNavigationContext(details.id, shorts)
  })
  // YouTube tells the account's ratings only for a channel's newest posts.
  watch(() => [
    current.value === 'community' && !getters.getHideChannelCommunity && !incognito ? details.id : '',
    getters.getYouTubeAccountLoadRatings,
    getYouTubeSyncKey(getters.getYouTubeAccount),
  ], ([id]) => { if (id) loadAccountPostRatings(String(id)) }, { immediate: true })

  /** A channel's own page lists what the channel filter hides elsewhere. @type {import('../../format/context.js').ItemContext} */
  const context = { page: 'channel', incognito, channelsHidden: false }
  const shownLists = Object.fromEntries(LIST_TABS.map(tab => [tab, createList(`${page.id}/${tab}`, {
    items: () => shownItems(tab),
    context: { ...context, shorts: tab === 'shorts', dataType: tab === 'community' ? 'community' : undefined },
    hasMore: () => lists[tab].continuation.value !== null && !lists[tab].state.loading,
    more: () => loadMore(tab),
  })]))
  const searchList = createList(`${page.id}/search`, {
    items: () => search.shown.value,
    context,
    hasMore: () => search.continuation.value !== null && !search.status.loading,
    more: search.more,
  })
  const MAX_SHELVES = 40
  /** Each shelf of the Home tab is a list of its own. */
  const shelves = computed(() => {
    const membersOnlyChannelIds = getters.getMembersOnlyChannelIdSet
    return home.value.slice(0, MAX_SHELVES).map((shelf, place) => ({ shelf, place })).filter(({ shelf }) =>
      !(getters.getHideFeaturedChannels && shelf.content[0]?.type === 'channel') &&
      // Members-only shelves disappear when none of their videos show.
      shelf.content.some((/** @type {any} */ item) => !isVideoHiddenByPreferences(item, { membersOnlyChannelIds })))
  })
  const shelfLists = Array.from({ length: MAX_SHELVES }, (_, place) => createList(`${page.id}/home/${place}`, {
    items: () => home.value[place]?.content ?? [],
    context: () => ({ ...context, shorts: home.value[place]?.isShorts === true, dataType: home.value[place]?.isCommunity ? 'community' : undefined }),
  }))
  // #endregion

  /** @param {string} text */
  function searchFor(text) {
    if (text === '') {
      search.start('')
      showTab('')
      return
    }
    current.value = 'search'
    searchList.restart()
    search.start(text)
  }

  // The name, its saved copy and the loaded items all follow the preference for original texts.
  watch(() => getters.getAvoidTranslation === 'entire_app' &&
    (getters.getAvoidTranslationLanguages === 'readable' ? `readable\n${getters.getCommentTranslationIgnoredLanguages}` : 'all'), () => {
    if (status.source === 'local') start()
  })

  watch([
    () => current.value === 'about' ? about.description : '',
    locale,
    () => getters.getEnableDescriptionTranslations,
    () => getters.getAutoTranslateDescriptions,
    () => getters.getCommentTranslationIgnoredLanguages,
  ], ([description]) => { wantTranslation('description', description) }, { immediate: true })

  onScopeDispose(() => {
    generation++
    dropInstance()
    connectionEvents.removeEventListener('change', showSavedWhileWaiting)
    connectionEvents.removeEventListener('waiting', showSavedWhileWaiting)
  })
  start()

  function shownTab() {
    const tab = current.value
    if (tab === 'about') {
      const { joined, views, videos, location, links, tags, related } = about
      const translation = translationOf('description', about.description)
      const settings = fitSearchSettings(getters.getSearchSettings(input.appTab ?? 'web'), YOUTUBE)
      return {
        loading: aboutState.loading,
        failed: aboutState.failed,
        about: {
          description: linkedText(translation?.text ?? about.description),
          translation: translation && { label: translation.label, loading: translation.loading },
          plainDescription: about.description,
          links: links.map(link => ({ title: link.title, url: link.url, icon: link.iconUrl ?? undefined })),
          details: [
            ...(location ? [{ label: t('Channel.About.Location'), value: location }] : []),
            ...(joined > 0 ? [{ label: t('Channel.About.Joined'), value: formatDate(joined, locale(), getters.getDateFormat, { dateStyle: 'long' }) }] : []),
            ...(videos !== null ? [{ label: t('Global.Videos'), value: formatNumber(videos) }] : []),
            ...(views !== null && !getters.getHideVideoViews ? [{ label: t('Video.Views'), value: formatNumber(views) }] : []),
          ],
          channels: getters.getHideFeaturedChannels ? [] : related.map(entry => ({ id: entry.id, name: entry.name, avatar: imageUrl(entry.thumbnailUrl), route: `/channel/${entry.id}` })),
          tags: tags.map(tag => ({ label: tag, route: getters.getHideSearchBar ? undefined : routeText({ path: `/search/${encodeURIComponent(tag)}`, query: getSearchRouteQuery(settings) }) })),
        },
      }
    }
    if (tab === 'home') {
      return {
        loading: false,
        failed: false,
        shelves: shelves.value.map(({ shelf, place }) => ({
          title: shelf.title ?? '',
          subtitle: shelf.subtitle || undefined,
          route: shelf.playlistId ? `/playlist/${shelf.playlistId}` : undefined,
          isPosts: shelf.isCommunity === true,
          isShorts: shelf.isShorts === true,
          list: listInfo(shelfLists[place]),
        })),
      }
    }
    if (tab === 'search') {
      const { loading, failed, unavailable } = search.status
      return {
        loading,
        failed,
        query: search.query.value,
        sort: { value: search.sort.value, icon: sortIcon(search.sort.value), options: ['relevance', 'newest', 'oldest'].map(value => ({ value, label: sortLabel(value) })) },
        types: { value: search.filter.value, options: search.filters(tabs.value) },
        empty: unavailable ? t('Channel.This channel does not allow searching') : t('Channel.Your search results have returned 0 results'),
        list: listInfo(searchList),
      }
    }
    const { state, items, continuation } = lists[tab]
    const list = shownLists[tab]
    const isVideos = MAIN_TABS.includes(tab)
    const hasMore = continuation.value !== null
    const allWatched = isVideos && hidesWatched() && list.entries.value.length === 0 && items.value.length > 0
    const sorts = tab === 'playlists'
      ? [...(state.sortable && status.source !== 'saved' ? ['newest', 'last'] : ['newest']), ...LOCAL_PLAYLIST_SORTS]
      : isVideos && state.sortable && status.source !== 'saved' ? (details.isTopic ? ['newest', 'popular'] : ['newest', 'popular', 'oldest']) : []
    const sort = tab === 'playlists' ? filters.playlistSort ?? state.sort : state.sort
    const showsAll = isVideos && status.source !== 'saved' && ['newest', 'popular'].includes(state.sort) && (hasMore || list.entries.value.length > 1)
    return {
      loading: state.loading,
      failed: state.failed,
      sort: sorts.length > 1
        ? { value: sort, icon: sortIcon(sort), options: sorts.map(value => ({ value, label: tab === 'playlists' && value === 'newest' ? t('Channel.Playlists.Sort Types.Newest') : sortLabel(value) })) }
        : null,
      hideWatched: isVideos && (hasMore || items.value.length > 0) ? hidesWatched() : undefined,
      viewAllRoute: showsAll ? `/playlist/${getChannelPlaylistId(details.id, /** @type {any} */ (tab), state.sort)}` : undefined,
      filter: tab === 'playlists' ? filters.playlists : tab === 'community' ? filters.community : undefined,
      empty: allWatched ? t('Channel.All Videos Watched') : emptyTabText(tab, hasMore),
      list: listInfo(list),
    }
  }

  return {
    state() {
      const savedAt = index.value?.channel?.savedAt
      const { id, name } = details
      const restricted = !status.loading && !status.error && !details.familyFriendly && getters.getShowFamilyFriendlyOnly
      const inSearch = current.value === 'search'
      return {
        id,
        loading: status.loading,
        error: status.error,
        restricted: restricted ? t('Age Restricted.This channel is age restricted') : null,
        name: name || (status.loading ? '' : t('Channel.Channel Name Unavailable')),
        handle: details.handle,
        subscribers: details.subscribers !== null && !getters.getHideChannelSubscriptions ? subscribersText(details.subscribers) : null,
        verified: details.verified,
        artist: details.artist,
        avatar: imageUrl(details.thumbnail),
        banner: imageUrl(details.banner),
        savedCopy: status.source === 'saved' ? t('Channel.Saved Copy', { date: savedAt ? dateTimeText(savedAt) : '' }) : null,
        canSearch: status.canSearch,
        canShare: id !== '' && id !== MISSING_ID && !getters.getHideSharingActions,
        // With the page, so that the button is there as soon as the name.
        subscribeButton: id !== '' && id !== MISSING_ID && !getters.getHideUnsubscribeButton ? subscribeButton({ id }) : null,
        pinned: getters.getPinnedChannels.some((/** @type {{ id: string }} */ pinned) => pinned.id === id),
        tabs: shownTabs.value.map(tab => ({ id: tab, ...tabDetails(tab) })),
        tab: current.value,
        // The address to keep for the page, so that going back finds the tab or search.
        route: id === '' || id === MISSING_ID
          ? undefined
          : inSearch ? routeText({ path: `/channel/${id}/search`, query: { searchQueryText: search.query.value } }) : `/channel/${id}${requestedTab.value ? `/${requestedTab.value}` : ''}`,
        content: status.loading || status.error ? null : shownTab(),
      }
    },
    /** @param {any} next */
    shows: next => next.id === details.id && !next.url,
    /** @param {any} next */
    update(next) {
      if (next.query && next.query !== search.query.value) searchFor(next.query)
      else if (next.tab && next.tab !== 'search' && next.tab !== current.value) selectTab(next.tab)
    },
    selectTab,
    /** @param {string} value */
    sortBy(value) {
      const tab = current.value
      if (tab === 'search') {
        search.sort.value = /** @type {any} */ (value)
      } else if (tab === 'playlists' && LOCAL_PLAYLIST_SORTS.includes(value)) {
        filters.playlistSort = value
      } else if (tab !== 'home' && tab !== 'about') {
        if (tab === 'playlists') filters.playlistSort = null
        if (lists[tab].state.sort === value) return
        lists[tab].state.sort = value
        if (status.source !== 'saved') loadTab(tab, lists[tab].state.source)
      }
    },
    /** @param {string} text */
    filterTab(text) {
      if (current.value === 'playlists') filters.playlists = text
      else if (current.value === 'community') filters.community = text
    },
    /** @param {string} type */
    filterSearch(type) { search.filter.value = type },
    search: searchFor,
    /** @param {boolean} hide */
    setHideWatched(hide) { hideWatchedOverride.value = hide },
    /** Loads what failed again: the channel, or the shown tab. */
    async retry() {
      if (status.waiting) return await retryWaitingRequests()
      if (status.error || status.source === 'saved') return await start()
      const tab = current.value
      if (tab === 'search') return await search.start(search.query.value)
      if (tab === 'about') return await loadAbout()
      if (tab !== 'home') return await loadTab(tab, status.source === 'invidious' ? 'invidious' : 'local')
    },
    /** Shows the translation of the description, or its original again. */
    translate: () => toggleTranslation('description', about.description),
    details: () => ({ id: details.id, name: details.name, thumbnail: details.thumbnail, handle: details.handle }),
  }

  /** @param {string} tab */
  function selectTab(tab) {
    requestedTab.value = tab
    search.start('')
    showTab(tab)
  }
}
