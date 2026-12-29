import { toRaw, watch } from 'vue'
import store from '../store/index'
import { usesInvidiousApi } from '../../apiBackends'
import { getPlatformName } from '../../platforms/routes'
import { getPostTabTitle } from './tabTitles'

const ROUTE_PATTERN = /^\/(watch|playlist|channel|post)\/([^/]+)/

/** Tabs whose title is being looked up since they opened, which also asks the backend. */
const pendingTabIds = new Set()

/**
 * Decodes a part of a URL, or returns it as is when it's malformed.
 * @param {string} value
 */
export function decode(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Reads the saved feeds and playlists once for all videos.
 * @param {string[]} videoIds
 * @returns {Map<string, string>} titles by video ID
 */
function findSavedVideoTitles(videoIds) {
  const titles = new Map()
  const missing = new Set(videoIds)
  /** @param {string} videoId @param {string | undefined} title */
  const addTitle = (videoId, title) => {
    if (title && missing.delete(videoId)) titles.set(videoId, title)
  }
  for (const videoId of videoIds) addTitle(videoId, store.getters.getHistoryCacheById[videoId]?.title)
  if (missing.size === 0) return titles

  // Feeds and playlists replace their video lists, so this follows the lists
  // without tracking the thousands of videos in them.
  const { videoCache, shortsCache, liveCache } = store.state.subscriptionCache
  for (const cache of [videoCache, shortsCache, liveCache]) {
    for (const entry of Object.values(cache)) {
      for (const video of toRaw(entry?.videos) ?? []) {
        addTitle(video.videoId, video.title)
        if (missing.size === 0) return titles
      }
    }
  }

  // Metadata repairs edit saved videos in place
  store.getters.getPlaylistMetadataVersion // eslint-disable-line no-unused-expressions
  for (const playlist of store.getters.getAllPlaylists) {
    for (const video of toRaw(playlist.videos) ?? []) {
      addTitle(video.videoId, video.title)
      if (missing.size === 0) return titles
    }
  }
  return titles
}

/**
 * @param {string | undefined} channelId
 * @returns {string | undefined}
 */
function findSavedChannelName(channelId) {
  if (!channelId) return
  const subscribedName = store.getters.getSubscribedChannelsById.get(channelId)?.name
  if (subscribedName) return subscribedName
  // Links to handles keep them in the route until the channel page resolves them.
  if (channelId.startsWith('@')) return channelId
  // History saves bump the revision, so the scan doesn't track every entry.
  store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  return toRaw(store.getters.getHistoryCacheSorted).find(entry => entry.authorId === channelId && entry.author)?.author
}

/**
 * @param {string} channelId
 * @param {boolean} usesInvidious
 * @param {AbortSignal} [signal]
 * @returns {Promise<string | undefined>}
 */
async function fetchChannelName(channelId, usesInvidious, signal) {
  // Other IDs, such as custom URL names, only resolve through the channel page.
  if (!/^UC[\w-]{22}$/.test(channelId)) return
  if (usesInvidious) {
    return (await (await import('./api/invidious')).invidiousGetChannelInfo(channelId, signal)).author
  }
  const { getLocalChannel, parseLocalChannelHeader } = await import('./api/local')
  const channel = await getLocalChannel(channelId, signal)
  return channel.alert ? undefined : parseLocalChannelHeader(channel).name
}

/**
 * Finds the title the route's page would show in saved data, without
 * contacting a backend.
 * @param {string} path
 * @param {Record<string, unknown>} query
 * @param {Map<string, string>} [videoTitles] the saved titles of videos, if already looked up
 * @returns {string | undefined}
 */
export function findSavedTitle(path, query, videoTitles = undefined) {
  if (path === '/external-media') {
    // Like the page before its media loads
    return URL.parse(String(query.url ?? ''))?.hostname || undefined
  }
  if (/^\/external-(?:channel|playlist|category)$/.test(path)) {
    return getPlatformName(query.platform)
  }

  const [, type, encodedId] = ROUTE_PATTERN.exec(path) ?? []
  const id = encodedId && decode(encodedId)
  switch (type) {
    case 'watch':
      return (videoTitles ?? findSavedVideoTitles([id])).get(id)
    case 'playlist':
      return query.playlistType === 'user' ? store.getters.getPlaylist(id)?.playlistName : undefined
    case 'channel':
      return findSavedChannelName(id)
    case 'post': {
      const author = findSavedChannelName(typeof query.authorId === 'string' ? query.authorId : undefined)
      return author ? getPostTabTitle(author) : undefined
    }
  }
}

/**
 * Looks up the title the route's page would show. Prefers saved data and only
 * then asks the selected backend.
 * @param {string} path
 * @param {Record<string, unknown>} query
 * @param {AbortSignal} [signal]
 * @returns {Promise<string | undefined>}
 */
export async function lookUpTitle(path, query, signal) {
  const savedTitle = findSavedTitle(path, query)
  if (savedTitle) return savedTitle

  const [, type, encodedId] = ROUTE_PATTERN.exec(path) ?? []
  const id = encodedId && decode(encodedId)
  const usesInvidious = !process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(store.getters.getBackendPreference)

  switch (type) {
    case 'watch': {
      const { fetchRepairMetadata } = await import('./historyRepair')
      return (await fetchRepairMetadata(id, signal ?? new AbortController().signal, false)).title
    }
    case 'playlist': {
      if (query.playlistType === 'user') return
      // Matches the playlist page's title.
      const [title, channelName] = usesInvidious
        ? await (await import('./api/invidious')).invidiousGetPlaylistInfo(id, undefined, signal).then(playlist => [playlist.title, playlist.author])
        : await import('./api/local').then(({ getLocalPlaylist, getLocalPlaylistChannelName }) =>
            getLocalPlaylist(id, signal).then(({ info }) => [info.title, getLocalPlaylistChannelName(info)])
          )
      return [title, channelName].filter(Boolean).join(' | ')
    }
    case 'channel':
      return await fetchChannelName(id, usesInvidious, signal)
    case 'post': {
      // Without an author, the caller checks saved data again and then uses the fallback.
      const author = typeof query.authorId === 'string'
        ? await fetchChannelName(query.authorId, usesInvidious, signal)
        : undefined
      return author ? getPostTabTitle(author) : undefined
    }
  }
}

/**
 * The title of a page that the route alone gives, short of the one it shows
 * once loaded
 * @param {string} path
 */
function getFallbackTitle(path) {
  // Without its author, like the post page
  return path.startsWith('/post/') ? getPostTabTitle() : undefined
}

/**
 * Whether an unloaded tab shows its route or the fallback title, which a
 * lookup can still replace.
 * @param {{ isUnloaded?: boolean, title?: string, route?: { path: string, fullPath: string } } | null} tab
 */
function showsPlaceholder(tab) {
  return tab?.isUnloaded === true &&
    (tab.title === tab.route.fullPath || tab.title === getFallbackTitle(tab.route.path))
}

/**
 * The title that the page of an unloaded tab would show, or what comes closest.
 * @param {string} path
 * @param {Record<string, unknown>} [query]
 * @returns {Promise<string | undefined>}
 */
export async function lookUpUnloadedTabTitle(path, query = {}) {
  let title
  try {
    title = await lookUpTitle(path, query)
  } catch (error) {
    console.warn('Failed to look up the title of an unloaded tab', error)
  }
  // Saved data can have loaded while the backend failed to answer.
  return title || (findSavedTitle(path, query) ?? getFallbackTitle(path))
}

/**
 * Gives a tab that was opened unloaded without a title the title its page
 * would show, instead of leaving its route as the title until it loads.
 * @param {string} tabId
 * @param {string} path
 * @param {Record<string, unknown>} [query]
 */
export async function resolveUnloadedTabTitle(tabId, path, query = {}) {
  pendingTabIds.add(tabId)
  // A tab that already shows the fallback would not change, so the watcher
  // would not run for it again.
  const title = await lookUpUnloadedTabTitle(path, query).finally(() => pendingTabIds.delete(tabId))
  if (!title) return

  // Leave tabs alone that have loaded and set their own title in the meantime.
  // A tab that the store does not list yet has not loaded either. Saved data
  // can have given it a fallback before this lookup started.
  const tab = store.getters.getTabById(tabId)
  if (tab && !showsPlaceholder(tab)) return
  window.ftElectron.tabs.updateTitle(title, tabId)
}

/**
 * Titles unloaded tabs that still show their route or fallback title, such as
 * restored tabs whose title lookup failed or that came from another device,
 * from saved data as it loads. Never contacts a backend, so restoring many tabs
 * sends no requests.
 * @returns {() => void} stops watching
 */
export function titleUnloadedTabsFromSavedData() {
  return watch(
    // Looks up the titles here so that the watcher follows the saved data they
    // come from, such as feed caches that a refresh fills in later. Covers tabs
    // whose lookup is pending too, so that data loading after that lookup
    // failed still titles them.
    () => {
      const tabs = store.getters.getTabs.filter(showsPlaceholder)
      const videoTitles = findSavedVideoTitles(tabs.flatMap(({ route }) => {
        const [, type, id] = ROUTE_PATTERN.exec(route.path) ?? []
        return type === 'watch' ? [decode(id)] : []
      }))
      return tabs.map(tab => {
        const { path, query } = tab.route
        return [tab.id, findSavedTitle(path, query ?? {}, videoTitles) ?? getFallbackTitle(path)]
      })
    },
    (titles) => {
      for (const [tabId, title] of titles) {
        const tab = store.getters.getTabById(tabId)
        if (!title || title === tab?.title || pendingTabIds.has(tabId) || !showsPlaceholder(tab)) continue
        window.ftElectron.tabs.updateTitle(title, tabId)
      }
    },
    { immediate: true }
  )
}
