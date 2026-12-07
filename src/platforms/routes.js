// @ts-check

/** @type {Record<string, string[]>} */
export const PLATFORM_ICONS = Object.freeze({
  twitch: ['fab', 'twitch'],
  soundcloud: ['fab', 'soundcloud'],
  odysee: ['fab', 'odysee'],
  rumble: ['fab', 'rumble'],
  dailymotion: ['fab', 'dailymotion'],
  mediaccc: ['fab', 'ccc'],
  peertube: ['fab', 'peertube']
})

/**
 * Lightweight metadata for each platform in the usual order, used by startup
 * UI and feed tabs without loading the full platform scraper modules.
 * @type {readonly { id: string, name: string, liveStreams: boolean, channelTabs: readonly string[] }[]}
 */
export const PLATFORM_METADATA = Object.freeze([
  { id: 'twitch', name: 'Twitch', liveStreams: true, channelTabs: ['videos', 'clips'] },
  { id: 'soundcloud', name: 'SoundCloud', liveStreams: false, channelTabs: ['tracks', 'playlists'] },
  { id: 'odysee', name: 'Odysee', liveStreams: false, channelTabs: ['videos', 'playlists'] },
  { id: 'rumble', name: 'Rumble', liveStreams: true, channelTabs: ['videos'] },
  { id: 'dailymotion', name: 'Dailymotion', liveStreams: true, channelTabs: ['videos', 'playlists'] },
  { id: 'mediaccc', name: 'media.ccc.de', liveStreams: false, channelTabs: ['videos'] },
  { id: 'peertube', name: 'PeerTube', liveStreams: true, channelTabs: ['videos', 'playlists'] },
])

/** @type {Record<string, string>} */
export const PLATFORM_NAMES = Object.freeze(
  Object.fromEntries(PLATFORM_METADATA.map(platform => [platform.id, platform.name]))
)

/** @type {ReadonlySet<string>} */
export const PLATFORM_IDS = new Set(Object.keys(PLATFORM_NAMES))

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
  return typeof id === 'string' && PLATFORM_IDS.has(id)
}

/**
 * @param {unknown} id
 * @returns {string | undefined}
 */
export function getPlatformName(id) {
  return typeof id === 'string' && Object.hasOwn(PLATFORM_NAMES, id) ? PLATFORM_NAMES[id] : undefined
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
 * Identifies an item for its seen mark, which syncs with those of RSS feed items.
 * @param {{ platform: string, channelId: string, id: string }} item
 */
export function getPlatformItemKey(item) {
  return `${item.platform}:${item.channelId}\n${item.id}`
}
