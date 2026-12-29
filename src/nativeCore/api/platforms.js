// @ts-check
// The pages of the channels, playlists and categories of other sites.
import { getPlatformFetch } from '../../renderer/helpers/platformFetch'
import { getPlatform } from '../../platforms/index'
import { createPlatformCategory, createPlatformChannel, createPlatformPlaylist } from '../pages/platformPages.js'
import { definePage } from '../pages/registry.js'
import { createTwitchPage } from '../pages/twitchPage.js'

const identity = (/** @type {any} */ { platform, id, incognito }) => [platform, id, incognito === true]
const channel = definePage({ name: 'platformChannel', identity, create: createPlatformChannel })
const playlist = definePage({ name: 'platformPlaylist', identity, create: createPlatformPlaylist })
const category = definePage({ name: 'platformCategory', identity, create: createPlatformCategory })
const twitch = definePage({ name: 'twitch', identity: input => input.incognito === true, create: createTwitchPage })

/** @typedef {{ page: string }} PageInput */
/** @typedef {{ filters: import('../pages/platformPages.js').ChosenFilters }} FiltersInput */

export const platformSlices = {
  /** Input: `{ page, platform, id, tab?, incognito? }` */
  'platform.channel': channel.slice,
  /** Input: `{ page, platform, id, incognito? }` */
  'platform.playlist': playlist.slice,
  /** Input: `{ page, platform, id, tab?, filters?, incognito? }` */
  'platform.category': category.slice,
  /** Input: `{ page, tab?, query?, filters?, incognito? }` */
  'twitch.page': twitch.slice,
}

export const platformsApi = {
  /** Suggests tags of live streams, for the filter. @param {{ platform: string, query: string }} input @param {{ signal?: AbortSignal }} [options] */
  'platforms.searchTags': async ({ platform, query }, options) => {
    const { searchStreamTags } = /** @type {any} */ (getPlatform(platform)) ?? {}
    return searchStreamTags && query.trim() ? await searchStreamTags(getPlatformFetch(platform), query, options?.signal) : []
  },

  /** @param {PageInput & { tab: string }} input */
  'platform.channel.selectTab': input => channel.get(input).selectTab(input.tab),
  /** @param {PageInput} input */
  'platform.channel.retry': input => channel.get(input).retry(),
  /** @param {PageInput} input */
  'platform.playlist.retry': input => playlist.get(input).retry(),
  /** @param {PageInput & { tab: string }} input */
  'platform.category.selectTab': input => category.get(input).selectTab(input.tab),
  /** @param {PageInput & FiltersInput} input */
  'platform.category.setFilters': input => category.get(input).setFilters(input.filters),
  /** @param {PageInput} input */
  'platform.category.retry': input => category.get(input).retry(),

  /** @param {PageInput & { tab: string }} input */
  'twitch.selectTab': input => twitch.get(input).selectTab(input.tab),
  /** @param {PageInput & { query: string }} input */
  'twitch.search': input => twitch.get(input).search(input.query),
  /** @param {PageInput & FiltersInput} input */
  'twitch.setFilters': input => twitch.get(input).setFilters(input.filters),
  /** @param {PageInput} input */
  'twitch.retry': input => twitch.get(input).retry(),
}
