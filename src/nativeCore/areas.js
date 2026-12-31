// @ts-check
// Parts of the core that only a few screens need. Each loads with the first
// call of one of its methods or slices, so that the app starts without them.
import { defineSlices } from './slices.js'

/** @typedef {{ api: Record<string, (input: any, context: any) => unknown>, slices: Parameters<typeof defineSlices>[0] }} Area */

/** Its modules define their slices themselves. @returns {Promise<Area>} */
async function watchPage() {
  const { watchPageApi } = await import('./api/watchPage.js')
  return { api: watchPageApi, slices: {} }
}

/** The page for media of other sites, with its Twitch chat. @returns {Promise<Area>} */
async function mediaPage() {
  const { mediaApi, mediaSlices } = await import('./api/media.js')
  return { api: mediaApi, slices: mediaSlices }
}

/** @returns {Promise<Area>} */
async function browsePages() {
  const { browseApi, browseSlices } = await import('./api/browse.js')
  return { api: browseApi, slices: browseSlices }
}

/** @returns {Promise<Area>} */
async function platformPages() {
  const { platformsApi, platformSlices } = await import('./api/platforms.js')
  return { api: platformsApi, slices: platformSlices }
}

/** The buttons that follow channels, which any list of channels shows. @returns {Promise<Area>} */
async function subscriptions() {
  const { subscriptionApi, subscriptionSlices } = await import('./actions/subscriptions.js')
  return { api: subscriptionApi, slices: subscriptionSlices }
}

/** By what comes before the first dot of their names. @type {Record<string, () => Promise<Area>>} */
const AREAS = {
  accounts: async () => {
    const { accountsApi, accountSlices } = await import('./api/accounts.js')
    return { api: accountsApi, slices: accountSlices }
  },
  channel: async () => {
    const { channelApi, channelSlices } = await import('./api/channel.js')
    return { api: channelApi, slices: channelSlices }
  },
  captions: watchPage,
  cast: async () => {
    const { castApi } = await import('./api/cast.js')
    return { api: castApi, slices: {} }
  },
  chat: watchPage,
  comments: watchPage,
  downloads: async () => {
    const { downloadsApi, downloadSlices } = await import('./api/downloads.js')
    return { api: downloadsApi, slices: downloadSlices }
  },
  feeds: async () => {
    const { feedsApi, feedSlices } = await import('./api/feeds.js')
    return { api: feedsApi, slices: feedSlices }
  },
  follow: subscriptions,
  hashtag: browsePages,
  home: browsePages,
  localFiles: async () => {
    const { localFilesApi, localFileSlices } = await import('./api/localFiles.js')
    return { api: localFilesApi, slices: localFileSlices }
  },
  media: mediaPage,
  notes: async () => {
    const { notesApi, notesSlices } = await import('./api/notes.js')
    return { api: notesApi, slices: notesSlices }
  },
  platform: platformPages,
  platforms: platformPages,
  player: async () => {
    const { playerApi, playerSlices } = await import('./api/player.js')
    return { api: playerApi, slices: playerSlices }
  },
  popular: browsePages,
  post: browsePages,
  rss: async () => {
    const { rssApi } = await import('./api/rss.js')
    return { api: rssApi, slices: {} }
  },
  search: async () => {
    const { searchApi, searchSlices } = await import('./api/search.js')
    return { api: searchApi, slices: searchSlices }
  },
  sponsorblock: watchPage,
  stats: async () => {
    const { statsApi, statsSlices } = await import('./api/stats.js')
    return { api: statsApi, slices: statsSlices }
  },
  subscription: subscriptions,
  transcript: watchPage,
  trending: browsePages,
  twitch: platformPages,
  twitchChat: mediaPage,
  watch: watchPage,
  watchPlaylist: watchPage,
}

/** @type {Map<string, Promise<void>>} */
const loading = new Map()

/**
 * Adds the area of a method or slice to the core, if it has one that is not loaded yet.
 * @param {string} name
 * @param {Record<string, (input: any, context: any) => unknown>} api gets the area's methods
 */
export async function loadArea(name, api) {
  const area = name.split('.', 1)[0]
  if (!Object.hasOwn(AREAS, area)) return
  let load = loading.get(area)
  if (!load) {
    load = AREAS[area]().then(({ api: methods, slices }) => {
      Object.assign(api, methods)
      defineSlices(slices)
    })
    loading.set(area, load)
    // Tried again with the next call.
    load.catch(() => loading.delete(area))
  }
  await load
}
