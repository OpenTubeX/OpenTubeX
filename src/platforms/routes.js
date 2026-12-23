// @ts-check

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
    feedClips: true,
    domains: ['twitch.tv']
  },
  { id: 'soundcloud', name: 'SoundCloud', liveStreams: false, channelTabs: ['tracks', 'playlists'], domains: ['soundcloud.com'] },
  { id: 'odysee', name: 'Odysee', liveStreams: false, channelTabs: ['videos', 'playlists'], domains: ['odysee.com'] },
  {
    id: 'rumble',
    name: 'Rumble',
    liveStreams: true,
    channelTabs: ['videos'],
    domains: ['rumble.com'],
    heavyChannels: true,
    sessionFetch: true,
    browserCheck: true,
    ytDlpImpersonate: 'chrome'
  },
  { id: 'dailymotion', name: 'Dailymotion', liveStreams: true, channelTabs: ['videos', 'playlists'], domains: ['dailymotion.com'] },
  { id: 'bilibili', name: 'Bilibili', liveStreams: true, channelTabs: ['videos', 'playlists'], domains: ['bilibili.com', 'b23.tv'] },
  { id: 'kick', name: 'Kick', liveStreams: true, liveNotifications: true, channelTabs: ['videos', 'clips'], domains: ['kick.com'] },
  { id: 'mediaccc', name: 'media.ccc.de', liveStreams: false, channelTabs: ['videos'], domains: ['media.ccc.de'] },
  { id: 'peertube', name: 'PeerTube', liveStreams: true, channelTabs: ['videos', 'playlists'], caseInsensitiveIds: true },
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
