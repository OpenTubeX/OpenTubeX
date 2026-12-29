// @ts-check
// The search field of the header: its suggestions, link previews, history and
// where a search leads. Follows src/renderer/components/TopNav/TopNav.vue.
import { getChannelHandleFromUrl } from '../../renderer/helpers/feed-metadata'
import { invidiousFallbackSignal } from '../../renderer/helpers/api/fallback'
import { youtubeImageUrlToInvidious } from '../../renderer/helpers/api/invidious-image-url'
import { shouldOpenExternalMediaUrl } from '../../renderer/helpers/externalMediaUrlChecks'
import { waitForLoadedPageTitle } from '../../renderer/helpers/loadedPageTitles'
import { getActiveSearchFilters, getSearchFilterLabels } from '../../renderer/helpers/searchFilterLabels'
import { getAvailableSearchSettings, getSearchPlatformName, getSearchPlatforms } from '../../renderer/helpers/searchPlatforms'
import { CHANNEL_HANDLE_REGEX, formatSubscriberCount, getMediumVideoThumbnailUrl, searchFiltersMatch, showInvidiousFallbackToast } from '../../renderer/helpers/utils'
import { decode } from '../../renderer/helpers/unloadedTabTitles'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { rememberOpenedTabAvatar } from '../../renderer/tabs/openedTabAvatars'
import { usesInvidiousApi } from '../../apiBackends'
import { getDataScope } from '../../datastores/handlers/index'
import { getSearchFilterTabId, getSearchHistoryEntryQuery } from '../../search-history'
import { ALL_PLATFORMS, defaultSearchSettings, getSearchRouteQuery, getSearchSettingsFromRouteQuery, hasSearchFilters, YOUTUBE } from '../../searchSettings.js'
import { parseAppUrl } from '../../tabRouteParts.js'
import { videoDuration } from '../format/duration.js'
import { openPage } from './app.js'
import { getYoutubePage } from './links.js'

/** @type {any} */
const t = i18n.global.t

const MAX_HISTORY_ROWS = 100
const LINK_ICONS = /** @type {Record<string, string>} */ ({ video: 'circle-play', channel: 'circle-user' })

/**
 * URLs need a scheme separator, and handles are the only scheme-less text
 * treated as one.
 * @param {string} text trimmed
 */
function isPlainText(text) {
  return !text.includes(':') && !CHANNEL_HANDLE_REGEX.test(text)
}

/** @param {string} text trimmed */
function mayContainLinkBatch(text) {
  return (text.match(/https?:\/\/\S/gi)?.length ?? 0) >= 2
}

/** @typedef {import('../../renderer/helpers/pastedLinks').PastedLink} PastedLink */
/** @typedef {'queue' | 'playlist' | 'subscribe' | 'save' | 'tabs'} LinkAction */
/** @type {typeof import('../../renderer/helpers/linkBatch') | null} */
let linkBatch = null

/** The headings and actions of several links, by their type. @param {PastedLink[]} links */
function linkBatchGroups(links) {
  /** @type {{ type: PastedLink['type'], label: (count: number) => string, actions: (count: number) => { id: LinkAction, label: string, icon: string }[] }[]} */
  const types = [
    {
      type: 'video',
      label: count => t('Global.Counts.Video Count', { count }, count),
      actions: () => [
        { id: 'queue', label: t('Video.Add to Queue'), icon: 'add-to-queue' },
        { id: 'playlist', label: t('User Playlists.Add to Playlist'), icon: 'playlist-add' },
      ],
    },
    { type: 'channel', label: count => t('Global.Counts.Channel Count', { count }, count), actions: () => [{ id: 'subscribe', label: t('Channel.Subscribe'), icon: 'user-plus' }] },
    {
      type: 'playlist',
      label: count => t('Global.Counts.Playlist Count', { count }, count),
      actions: count => [{ id: 'save', label: count === 1 ? t('User Playlists.Save Playlist') : t('Search Bar.Save Playlists'), icon: 'far:bookmark' }],
    },
    { type: 'hashtag', label: count => t('Global.Counts.Hashtag Count', { count }, count), actions: () => [] },
  ]
  const groups = types.map(({ type, label, actions }) => {
    const linksOfType = links.filter(link => link.type === type)
    const count = linksOfType.length
    const offered = actions(count)
    if (store.getters.getTabsEnabled) {
      offered.push({ id: 'tabs', label: count === 1 ? t('Context Menu.Open in a New Tab') : t('Search Bar.Open in New Tabs'), icon: 'arrow-up-right-from-square' })
    }
    return { type, links: linksOfType, label: label(count), thumbnails: /** @type {(string | null)[]} */ ([]), actions: offered }
  }).filter(group => group.links.length > 0 && group.actions.length > 0)
  // The thumbnails load from the video host, like the preview of one link, which only
  // shows with search suggestions. With other links, the rows need the space.
  if (groups.length === 1 && groups[0].type === 'video' && store.getters.getEnableSearchSuggestions) {
    groups[0].thumbnails = groups[0].links.slice(0, 3).map(link => thumbnail(link.id))
  }
  return groups
}

/** @param {string | null | undefined} tabId the presented tab without one */
const filterTabId = tabId => getSearchFilterTabId(tabId ?? store.getters.getPresentedTabId)

/** @param {string | null | undefined} tabId */
function tabSearchSettings(tabId) {
  return store.getters.getSearchSettings(filterTabId(tabId))
}

/** @param {any} settings */
function availableSettings(settings) {
  return getAvailableSearchSettings(settings, store.getters.getDisabledPlatforms)
}

/**
 * Searches of platforms that the user turned off, or that this build doesn't
 * search, can come from sync. They would open on YouTube, so they aren't listed.
 * @param {any} entry
 */
function isOnAvailablePlatform({ searchSettings: { platform } }) {
  return platform === undefined || getSearchPlatforms(store.getters.getDisabledPlatforms).includes(platform)
}

/** @param {any} entry */
function entryText(entry) {
  if (entry.linkType != null) return entry.title ?? entry.query
  const settings = entry.searchSettings
  const platform = settings.platform ?? YOUTUBE
  const filters = getActiveSearchFilters({ ...settings, platform }, getSearchFilterLabels(t), t, i18n.global.locale.value).map(({ label }) => label)
  if (platform !== YOUTUBE) filters.unshift(getSearchPlatformName(platform, t))
  return filters.length === 0 ? entry.query : `${entry.query} (${filters.join(', ')})`
}

/** @param {any} entry */
function toRow(entry) {
  const text = entryText(entry)
  return {
    id: entry._id,
    query: getSearchHistoryEntryQuery(entry),
    text,
    icon: LINK_ICONS[entry.linkType] ?? 'clock-rotate-left',
    label: entry.linkType === 'video'
      ? t('Search Bar.Video Link', { title: text })
      : entry.linkType === 'channel' ? t('Search Bar.Channel Link', { title: text }) : text,
  }
}

export const searchSlices = {
  /** @param {{ query?: string }} input the latest searches, or those that match the text */
  'shell.searchHistory': ({ query = '' }) => {
    const entries = query === ''
      ? store.getters.getSearchHistoryEntries.filter(isOnAvailablePlatform)
      : store.getters.getLatestMatchingSearchHistoryEntries(query, isOnAvailablePlatform)
    return entries.slice(0, MAX_HISTORY_ROWS).map(toRow)
  },
  /** @param {{ tabId?: string }} input */
  'shell.searchField': ({ tabId }) => {
    const settings = tabSearchSettings(tabId)
    const { platform } = settings
    return {
      hasFilters: hasSearchFilters(settings),
      placeholder: platform === YOUTUBE
        ? t('Search / Go to URL')
        : platform === ALL_PLATFORMS
          ? t('Search Bar.Search All Platforms')
          : t('Search Bar.Search Platform', { platform: getSearchPlatformName(platform, t) }),
    }
  },
}

/**
 * @param {string} text trimmed
 * @param {any} settings
 */
function textDestination(text, settings) {
  return { path: `/search/${encodeURIComponent(text)}`, query: getSearchRouteQuery(settings) }
}

/**
 * @param {string} text trimmed
 * @param {any} settings the filters a text search uses
 * @param {string} sourceTabId
 * @returns {Promise<{ path: string, query?: any, link?: { linkType: 'video' | 'channel', videoId?: string, channelId?: string, url?: string } } | null>}
 *   null for a link whose tab showed another page before it was resolved
 */
async function getDestination(text, settings, sourceTabId) {
  if (isPlainText(text)) return textDestination(text, settings)
  const isExternalMedia = () => supportsYtDlp && shouldOpenExternalMediaUrl(text, store.getters.getCurrentInvidiousInstanceUrl)
  if (isExternalMedia()) {
    const { getExternalUrlRoute } = await import('../../renderer/helpers/externalMediaUrl')
    return getExternalUrlRoute(text, store.getters.getDisabledPlatforms)
  }
  const page = await getYoutubePage(text, { tabId: sourceTabId, sourceTabId })
  if (page?.isOutdated) return null
  if (!page || page.isUnknown) return textDestination(text, settings)
  const query = /** @type {any} */ (page.query)
  const videoId = /^\/watch\/(.+)$/.exec(page.path)?.[1]
  const channelId = /^\/channel\/([^/]+)/.exec(page.path)?.[1]
  return {
    path: page.path,
    query,
    link: videoId
      ? { linkType: 'video', videoId }
      : channelId ? { linkType: 'channel', channelId, url: query?.url } : undefined,
  }
}

/** @param {string | null | undefined} id */
function findHistoryEntry(id) {
  return id ? store.getters.getSearchHistoryEntries.find((/** @type {any} */ candidate) => candidate._id === id) : null
}

/** The page that a row below the search field leads to. @param {{ query: string, entryId?: string | null, tabId?: string | null }} input */
export function searchPage({ query, entryId, tabId }) {
  const entry = findHistoryEntry(entryId)
  const settings = entry && entry.linkType == null ? availableSettings(entry.searchSettings) : tabSearchSettings(tabId)
  return getDestination(query.trim(), settings, tabId ?? store.getters.getPresentedTabId)
}

/** @param {unknown} title blank ones, which imported watch history can contain, count as none */
function nonBlank(title) {
  return typeof title === 'string' && title.trim() !== '' ? title : undefined
}

/**
 * @param {string} channelId
 * @param {string} url
 */
function findSubscribedChannel(channelId, url) {
  const handle = getChannelHandleFromUrl(url)?.toLowerCase()
  const subscriptions = store.getters.getSubscribedChannelsById
  const channel = subscriptions.get(channelId) ??
    (handle ? [...subscriptions.values()].find(candidate => candidate.handle?.toLowerCase() === handle) : undefined)
  return nonBlank(channel?.name) ? channel : undefined
}

/**
 * Saves a pasted video or channel link with the title of what it links to, so
 * the entry can be found again by that title.
 * @param {string} query
 * @param {any} link
 * @param {string | undefined} previewTitle
 * @param {number} lastUpdatedAt when the link was entered
 */
async function saveLink(query, link, previewTitle, lastUpdatedAt) {
  const dataScope = getDataScope()
  const saved = store.getters.getSearchHistoryEntries
    .find((/** @type {any} */ entry) => entry.linkType === link.linkType && entry.query === query && entry.title)?.title
  let title = nonBlank(previewTitle) ?? saved ?? (link.linkType === 'video'
    ? nonBlank(store.getters.getHistoryCacheById[link.videoId]?.title)
    : nonBlank(findSubscribedChannel(link.channelId, link.url)?.name))
  if (title === undefined) {
    // The opened page loads the video or channel anyway.
    title = await waitForLoadedPageTitle(link.linkType === 'video' ? `video:${link.videoId}` : `channel:${link.url}`, AbortSignal.timeout(30_000))
    // Turning off the history or switching to a profile with separate data
    // meanwhile drops this save.
    if (!store.getters.getRememberSearchHistory || getDataScope() !== dataScope) return
  }
  await store.dispatch('updateSearchHistoryEntry', { query, lastUpdatedAt, linkType: link.linkType, title })
}

/** @param {AbortSignal} signal */
function backendSignal(signal) {
  return /** @type {any} */ (invidiousFallbackSignal)({
    backend: store.getters.getBackendPreference, fallback: store.getters.getBackendFallback,
  }, signal)
}

/** @param {string} videoId */
function thumbnail(videoId) {
  return store.getters.getThumbnailPreference === 'hidden' ? null : getMediumVideoThumbnailUrl(videoId, store.getters)
}

/** What the preview of a video names besides its title. @param {any} video */
function videoDetails(video) {
  const { text, regular } = !video.isLive && video.lengthSeconds > 0 ? videoDuration(video) : { text: undefined, regular: undefined }
  const line = (/** @type {string | undefined} */ duration) => [video.author, duration].filter(Boolean).join(' • ')
  return { details: line(text), ...(regular ? { regularDetails: line(regular) } : {}) }
}

/**
 * @param {unknown} url
 * @param {boolean} fromYoutube whether Invidious users get it proxied
 */
function previewAvatar(url, fromYoutube) {
  if (typeof url !== 'string' || url === '') return null
  // Twice the displayed size, instead of the 176px default.
  const sized = url.replace(/=s\d+/, '=s108')
  return fromYoutube && store.getters.getBackendPreference === 'invidious' ? youtubeImageUrlToInvidious(sized) : sized
}

/**
 * @param {string | null | undefined} handle
 * @param {number | null} [subscribers]
 */
function channelDetails(handle, subscribers) {
  return [
    handle,
    subscribers == null ? null : t('Global.Counts.Subscriber Count', { count: formatSubscriberCount(subscribers) }, subscribers),
  ].filter(Boolean).join(' • ')
}

export const searchApi = {
  /** @param {{ query: string }} input */
  'shell.searchSuggestions': async ({ query }, /** @type {{ signal: AbortSignal }} */ { signal }) => {
    const text = query.trim()
    const preference = store.getters.getBackendPreference
    if (process.env.SUPPORTS_LOCAL_API && preference === 'local' && text !== '') {
      // The search that follows needs it.
      import('../../renderer/helpers/api/local').then(({ warmLocalVisitorData }) => warmLocalVisitorData()).catch(() => {})
    }
    // Suggestions for links are never useful, and would send them to the suggestion service.
    if (!store.getters.getEnableSearchSuggestions || text === '' || /https?:\/\/\S/i.test(text)) return []
    const { getLocalSearchSuggestions } = await import('../../renderer/helpers/api/local')
    if (process.env.SUPPORTS_LOCAL_API && !usesInvidiousApi(preference)) return getLocalSearchSuggestions(text, signal)
    try {
      const { getInvidiousSearchSuggestions } = await import('../../renderer/helpers/api/invidious')
      return (await getInvidiousSearchSuggestions(text, backendSignal(signal))).suggestions ?? []
    } catch (error) {
      if (signal.aborted || !process.env.SUPPORTS_LOCAL_API || !store.getters.getBackendFallback) throw error
      showInvidiousFallbackToast(preference)
      return getLocalSearchSuggestions(text, signal)
    }
  },

  /**
   * What the text links to: one video or channel, or several links by type with
   * what can be done with all of them.
   * @param {{ query: string }} input
   */
  'shell.searchPreview': async ({ query }, /** @type {{ signal: AbortSignal }} */ { signal }) => {
    const text = query.trim()
    const suggests = store.getters.getEnableSearchSuggestions
    // Unlike the preview of one link, the actions for several make no requests until chosen.
    if (isPlainText(text) || (!suggests && !mayContainLinkBatch(text))) return null
    if (mayContainLinkBatch(text)) {
      const { extractPastedLinks } = await import('../../renderer/helpers/pastedLinks')
      const links = await extractPastedLinks(
        text, (/** @type {string} */ url) => store.dispatch('getYoutubeUrlInfo', url), store.getters.getCurrentInvidiousInstanceUrl)
      if (signal.aborted) return null
      if (links.length >= 2) {
        // Loaded before the actions show, so that they start with the profile, account and tab in use at the tap.
        linkBatch = await import('../../renderer/helpers/linkBatch')
        const groups = linkBatchGroups(links)
        return groups.length > 0 ? { groups, openAll: groups.length > 1 && store.getters.getTabsEnabled } : null
      }
      if (!suggests) return null
    }
    let info
    try {
      info = await store.dispatch('getYoutubeUrlInfo', text)
    } catch {
      return null
    }
    if (signal.aborted) return null
    if (info.urlType === 'video') {
      const { videoId } = info
      const watched = store.getters.getHistoryCacheById[videoId]
      if (watched) return { videoId, thumbnail: thumbnail(videoId), title: watched.title, ...videoDetails(watched) }
      const { loadVideoMetadata } = await import('../../renderer/helpers/videoMetadata')
      const video = /** @type {any} */ (await loadVideoMetadata(videoId, signal))
      return { videoId, thumbnail: thumbnail(videoId), title: video.title, ...videoDetails(video) }
    }
    if (info.urlType !== 'channel') return null
    const subscribed = findSubscribedChannel(info.channelId, info.url)
    if (subscribed) {
      return { avatar: previewAvatar(subscribed.thumbnail, true), title: subscribed.name, details: channelDetails(subscribed.handle) }
    }
    const { loadChannelSummary } = await import('../../renderer/helpers/channels')
    const channel = /** @type {any} */ (await loadChannelSummary(info.channelId, info.url, {
      preference: store.getters.getBackendPreference, fallback: store.getters.getBackendFallback,
    }, signal))
    return channel && {
      avatar: previewAvatar(channel.thumbnail, false),
      title: channel.name,
      details: channelDetails(channel.handle ?? getChannelHandleFromUrl(info.url), channel.subscriberCount),
    }
  },

  /**
   * Opens what the search field holds, or an entry of the search history.
   * @param {{ query: string, entryId?: string | null, tabId?: string | null, previewTitle?: string | null, previewAvatar?: string | null }} input
   */
  'shell.search': async ({ query, entryId, tabId, previewTitle, previewAvatar }) => {
    const text = query.trim()
    if (text === '') return
    const entry = findHistoryEntry(entryId)
    const isTextEntry = entry != null && entry.linkType == null
    // The user can switch tabs or profiles before the link is resolved, so its page stays with the tab it was entered in, and its
    // entry with the time and profile.
    const sourceTabId = tabId ?? store.getters.getPresentedTabId
    // Incognito tabs keep links to themselves, like searches.
    const savesLink = store.getters.getTabById(sourceTabId)?.isIncognito === false
    const enteredAt = Date.now()
    const dataScope = getDataScope()
    // A link opens the same page with any filters, so it keeps the current ones.
    if (isTextEntry) {
      store.commit('setSearchSettings', { tabId: filterTabId(sourceTabId), value: availableSettings(entry.searchSettings) })
    }
    const destination = await searchPage({ query, entryId, tabId: sourceTabId })
    if (destination === null) return
    const { path, query: routeQuery, link } = destination
    if (link && savesLink && store.getters.getRememberSearchHistory && getDataScope() === dataScope) {
      saveLink(text, link, previewTitle ?? undefined, enteredAt).catch(error => console.error('Unable to save the link to the search history', error))
    }
    if (previewAvatar) rememberOpenedTabAvatar(path, routeQuery, previewAvatar)
    await openPage({ path, query: routeQuery, tabId: sourceTabId, title: nonBlank(entry?.linkType != null ? entry.title : previewTitle) })
  },

  /** @param {{ id: string }} input */
  'shell.removeSearch': async ({ id }) => {
    const entry = findHistoryEntry(id)
    if (!entry) return
    await store.dispatch('removeSearchHistoryEntry', id)
    store.commit('removeFromSessionSearchHistory', { query: getSearchHistoryEntryQuery(entry), searchSettings: entry.searchSettings })
  },

  /** What a preview of several links offers for some of them. @param {{ links: PastedLink[], action: LinkAction }} input */
  'shell.useLinks': async ({ links, action }) => {
    if (!linkBatch) return
    await {
      queue: linkBatch.addLinkedVideosToQueue,
      playlist: linkBatch.addLinkedVideosToPlaylist,
      subscribe: linkBatch.subscribeToLinkedChannels,
      save: linkBatch.saveLinkedPlaylists,
      tabs: linkBatch.openLinksInTabs,
    }[action](links)
  },

  /** @param {{ tabId?: string }} input */
  'shell.clearSearchFilters': ({ tabId }) => {
    const id = filterTabId(tabId)
    store.commit('setSearchSettings', { tabId: id, value: defaultSearchSettings(store.getters.getSearchSettings(id).platform) })
  },

  /**
   * Runs the search a tab shows again after its filters changed.
   * @param {{ tabId: string, route: string }} input the page the tab shows
   */
  'shell.rerunSearch': async ({ tabId, route }) => {
    const { path, query } = parseAppUrl(`https://opentubex.invalid/#${route}`)
    const encoded = /^\/search\/(.+)$/.exec(path)?.[1]
    if (encoded === undefined) return
    const settings = tabSearchSettings(tabId)
    if (searchFiltersMatch(getSearchSettingsFromRouteQuery(query, store.getters.getLastSearchPlatform), settings)) return
    const destination = textDestination(decode(encoded), settings)
    await openPage({
      ...destination,
      tabId,
      query: query.spellCorrection == null ? destination.query : { ...destination.query, spellCorrection: query.spellCorrection },
    })
  },
}
