// @ts-check
import bilibili from './bilibili.js'
import dailymotion from './dailymotion.js'
import kick from './kick.js'
import mediaccc from './mediaccc.js'
import odysee from './odysee.js'
import peertube from './peertube.js'
import rumble from './rumble.js'
import soundcloud from './soundcloud.js'
import twitch from './twitch.js'

import {
  getPlatformCategoryRoute,
  getPlatformChannelKey,
  getPlatformChannelRoute,
  getPlatformItemKey,
  getPlatformPlaylistRoute,
  PLATFORM_ICONS,
  setLoadedPlatformLookup,
} from './routes.js'

/**
 * @typedef {import('./types.js').Platform} Platform
 * @typedef {import('./types.js').PlatformChannel} PlatformChannel
 * @typedef {import('./types.js').PlatformItem} PlatformItem
 */

/**
 * PeerTube comes last, as it recognizes channel paths on any host.
 * @type {Platform[]}
 */
export const PLATFORMS = [twitch, soundcloud, odysee, rumble, dailymotion, bilibili, kick, mediaccc, peertube]

/**
 * @param {unknown} id
 * @returns {Platform | null}
 */
export function getPlatform(id) {
  return PLATFORMS.find(platform => platform.id === id) ?? null
}

setLoadedPlatformLookup(getPlatform)

/**
 * The platform and ID of the channel a web page belongs to.
 * @param {unknown} url
 * @param {{ anyHost?: boolean }} [options] `anyHost: false` skips PeerTube,
 * whose channel paths also appear on other sites, such as Lemmy communities
 * @returns {{ platform: string, id: string } | null}
 */
export function findPlatformChannel(url, { anyHost = true } = {}) {
  if (typeof url !== 'string') return null
  for (const platform of PLATFORMS) {
    if (!anyHost && platform === peertube) continue
    const id = platform.parseChannelUrl(url)
    if (id) return { platform: platform.id, id }
  }
  return null
}

export {
  getPlatformCategoryRoute,
  getPlatformChannelKey,
  getPlatformChannelRoute,
  getPlatformItemKey,
  getPlatformPlaylistRoute,
  PLATFORM_ICONS,
}
