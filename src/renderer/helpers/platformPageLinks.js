import { reactive } from 'vue'

import store from '../store/index'
import { findFollowedChannel } from './platformFeed'
import { getTabShareLink } from './share'
import { getPlatform } from '../../platforms/index'
import { isYtDlpMediaUrl } from '../../ytDlpArguments.js'

const PLATFORM_PAGE_PATHS = ['/external-channel', '/external-playlist', '/external-category']

/**
 * The web addresses of the channels, playlists and categories of other
 * platforms that pages loaded, by their route. Their IDs, like Twitch's
 * numeric ones, don't always tell the address.
 * @type {Map<string, string>}
 */
const loadedLinks = reactive(new Map())

/**
 * @param {string | null | undefined} route
 * @returns {{ key: string, path: string, platform: string, id: string } | null}
 */
function parsePlatformPageRoute(route) {
  const [path, query = ''] = route?.split('#')[0].split('?') ?? []
  if (!PLATFORM_PAGE_PATHS.includes(path)) return null
  const params = new URLSearchParams(query)
  const platform = params.get('platform')
  const id = params.get('id')
  return platform && id ? { key: `${path}\n${platform}\n${id}`, path, platform, id } : null
}

/**
 * Records the web address of the page a route of another platform shows.
 * @param {string} route
 * @param {unknown} url
 */
export function rememberPlatformPageLink(route, url) {
  const page = parsePlatformPageRoute(route)
  if (page && isYtDlpMediaUrl(url)) loadedLinks.set(page.key, /** @type {string} */ (url))
}

/**
 * The web address of the channel, playlist or category of another platform
 * that a route shows, where its page loaded or the channel is followed or pinned.
 * @param {string | null | undefined} route
 * @returns {string | null}
 */
export function getPlatformPageLink(route) {
  const page = parsePlatformPageRoute(route)
  if (!page) return null
  const loaded = loadedLinks.get(page.key)
  if (loaded || page.path !== '/external-channel') return loaded ?? null

  // Tabs restored without loading their page yet
  const followedUrl = findFollowedChannel(page.platform, page.id)?.url
  if (isYtDlpMediaUrl(followedUrl)) return followedUrl
  const platform = getPlatform(page.platform)
  const pinnedUrl = store.getters.getPinnedChannels.find(channel => channel.platform === page.platform &&
    (channel.channelId === page.id || (channel.url && platform?.parseChannelUrl(channel.url) === page.id)))?.url
  return isYtDlpMediaUrl(pinnedUrl) ? pinnedUrl : null
}

/**
 * The link to copy for a tab's route: its YouTube address, or the address of
 * the media, channel, playlist or category of another site.
 * @param {string | null | undefined} route
 * @returns {{ url: string, isYouTube: boolean } | null}
 */
export function getTabLink(route) {
  const link = getTabShareLink(route)
  if (link) return link
  const url = getPlatformPageLink(route)
  return url ? { url, isYouTube: false } : null
}
