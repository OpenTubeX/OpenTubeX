// @ts-check
import { SEARCH_DURATIONS, SEARCH_SORTS } from './searchFilters.js'

/** @type {Record<string, string[]>} */
export const PLATFORM_ICONS = Object.freeze({
  twitch: ['fab', 'twitch'],
  soundcloud: ['fab', 'soundcloud'],
  odysee: ['fab', 'odysee'],
  rumble: ['fab', 'rumble'],
  dailymotion: ['fab', 'dailymotion'],
  bilibili: ['fab', 'bilibili'],
  kick: ['fab', 'kick'],
  mediaccc: ['fab', 'ccc'],
  peertube: ['fab', 'peertube']
})

/** For platforms that sort their videos and filter them by any length */
const VIDEO_SEARCH_FILTERS = Object.freeze({ videos: { sorts: SEARCH_SORTS, times: /** @type {const} */ (true), durations: SEARCH_DURATIONS } })

/**
 * What the app knows about each platform without loading its scraper module,
 * in the usual order. Each platform module spreads its entry.
 * @type {readonly import('./types.js').PlatformMetadata[]}
 */
export const PLATFORM_METADATA = Object.freeze(/** @type {import('./types.js').PlatformMetadata[]} */ ([
  {
    id: 'twitch',
    name: 'Twitch',
    liveStreams: true,
    liveNotifications: true,
    channelTabs: ['videos', 'clips'],
    searchTypes: ['videos', 'channels', 'categories'],
    feedClips: true,
    domains: ['twitch.tv']
  },
  {
    id: 'soundcloud',
    name: 'SoundCloud',
    liveStreams: false,
    channelTabs: ['tracks', 'playlists'],
    searchTypes: ['tracks', 'channels', 'playlists'],
    searchFilters: { tracks: { times: true, durations: ['-2', '2-10', '10-30', '30-'] } },
    domains: ['soundcloud.com']
  },
  {
    id: 'odysee',
    name: 'Odysee',
    liveStreams: false,
    channelTabs: ['videos', 'playlists'],
    searchTypes: ['videos', 'channels'],
    searchFilters: VIDEO_SEARCH_FILTERS,
    domains: ['odysee.com']
  },
  {
    id: 'rumble',
    name: 'Rumble',
    liveStreams: true,
    channelTabs: ['videos'],
    searchTypes: ['videos', 'channels'],
    searchFilters: { videos: { sorts: SEARCH_SORTS, times: true, durations: ['-4', '20-'] } },
    domains: ['rumble.com'],
    heavyChannels: true,
    sessionFetch: true,
    browserCheck: true,
    ytDlpImpersonate: 'chrome'
  },
  {
    id: 'dailymotion',
    name: 'Dailymotion',
    liveStreams: true,
    channelTabs: ['videos', 'playlists'],
    searchTypes: ['videos', 'channels'],
    searchFilters: VIDEO_SEARCH_FILTERS,
    domains: ['dailymotion.com']
  },
  {
    id: 'bilibili',
    name: 'Bilibili',
    liveStreams: true,
    channelTabs: ['videos', 'playlists'],
    searchTypes: ['videos', 'channels'],
    searchFilters: { videos: { sorts: SEARCH_SORTS, times: true, durations: ['-10', '10-30', '30-60', '60-'] } },
    domains: ['bilibili.com', 'b23.tv']
  },
  // Kick has no search for videos
  { id: 'kick', name: 'Kick', liveStreams: true, liveNotifications: true, channelTabs: ['videos', 'clips'], searchTypes: ['channels'], domains: ['kick.com'] },
  { id: 'mediaccc', name: 'media.ccc.de', liveStreams: false, channelTabs: ['videos'], searchTypes: ['videos', 'channels'], domains: ['media.ccc.de'] },
  {
    id: 'peertube',
    name: 'PeerTube',
    liveStreams: true,
    channelTabs: ['videos', 'playlists'],
    searchTypes: ['videos', 'channels', 'playlists'],
    searchFilters: VIDEO_SEARCH_FILTERS,
    caseInsensitiveIds: true
  },
]).map(platform => Object.freeze(platform)))

/**
 * @param {string} id the ID of a platform in PLATFORM_METADATA
 * @returns {import('./types.js').PlatformMetadata}
 */
export function getPlatformMetadata(id) {
  const metadata = PLATFORM_METADATA.find(platform => platform.id === id)
  if (!metadata) throw new Error(`Unknown platform ${id}`)
  return metadata
}

/**
 * @param {unknown} id
 * @returns {import('./types.js').PlatformMetadata | null}
 */
export function findPlatformMetadata(id) {
  return PLATFORM_METADATA.find(platform => platform.id === id) ?? null
}

/**
 * The platform whose domains a host belongs to, such as `www.twitch.tv`.
 * @param {string} hostname in lowercase
 * @returns {import('./types.js').PlatformMetadata | null}
 */
export function findPlatformByHost(hostname) {
  return PLATFORM_METADATA.find(platform =>
    platform.domains?.some(domain => hostname === domain || hostname.endsWith(`.${domain}`))) ?? null
}

/** @type {((id: unknown) => import('./types.js').Platform | null) | null} */
let loadedPlatformLookup = null

/**
 * Registers the full platform registry lookup once `src/platforms/index.js` loads.
 * @param {(id: unknown) => import('./types.js').Platform | null} lookup
 */
export function setLoadedPlatformLookup(lookup) {
  loadedPlatformLookup = lookup
}

/**
 * Returns the full platform module if already loaded, without pulling the
 * platform scrapers into the initial bundle.
 * @param {unknown} id
 * @returns {import('./types.js').Platform | null}
 */
export function getLoadedPlatform(id) {
  return loadedPlatformLookup ? loadedPlatformLookup(id) : null
}

/**
 * @param {unknown} id
 * @returns {boolean}
 */
export function isKnownPlatform(id) {
  return findPlatformMetadata(id) !== null
}

/**
 * @param {unknown} id
 * @returns {string | undefined}
 */
export function getPlatformName(id) {
  return findPlatformMetadata(id)?.name
}

/**
 * The in-app page of a channel.
 * @param {string} platform
 * @param {string} id
 */
export function getPlatformChannelRoute(platform, id) {
  return { path: '/external-channel', query: { platform, id } }
}

/**
 * @param {string} platform
 * @param {string} id
 */
export function getPlatformPlaylistRoute(platform, id) {
  return { path: '/external-playlist', query: { platform, id } }
}

/**
 * @param {string} platform
 * @param {string} id
 */
export function getPlatformCategoryRoute(platform, id) {
  return { path: '/external-category', query: { platform, id } }
}

/**
 * Identifies a followed channel across platforms.
 * @param {{ platform: string, id: string }} channel
 */
export function getPlatformChannelKey({ platform, id }) {
  return `${platform}:${id}`
}

/**
 * The channel of a key by `getPlatformChannelKey`. YouTube channel IDs never
 * contain a colon, so only platform keys split.
 * @param {unknown} key
 * @returns {{ platform: string, id: string } | null}
 */
export function parsePlatformChannelKey(key) {
  if (typeof key !== 'string') return null
  const separator = key.indexOf(':')
  const platform = key.slice(0, separator)
  const id = key.slice(separator + 1)
  return separator > 0 && id && isKnownPlatform(platform) ? { platform, id } : null
}

/**
 * Identifies an item for its seen mark, which syncs with those of RSS feed items.
 * @param {{ platform: string, channelId: string, id: string }} item
 */
export function getPlatformItemKey(item) {
  return `${item.platform}:${item.channelId}\n${item.id}`
}
