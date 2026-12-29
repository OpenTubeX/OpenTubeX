// @ts-check
// YouTube channels.
import store from '../../renderer/store/index'
import { showError } from '../actions/toasts.js'
import { t } from '../format/text.js'
import { createChannelPage } from '../pages/channel/channelPage.js'
import { definePage } from '../pages/registry.js'

const channel = definePage({
  name: 'channel',
  identity: input => [input.id ?? null, input.id ? null : input.url, input.incognito === true],
  create: createChannelPage,
})

/** @typedef {{ page: string }} PageInput */

export const channelSlices = {
  /** Input: `{ page, id? | url?, tab?, query?, incognito?, appTab? }` */
  'channel.page': channel.slice,
}

export const channelApi = {
  /** @param {PageInput & { tab: string }} input */
  'channel.selectTab': input => channel.get(input).selectTab(input.tab),
  /** Sorts the shown tab, or the results of the search. @param {PageInput & { value: string }} input */
  'channel.sort': input => channel.get(input).sortBy(input.value),
  /** Filters the loaded playlists or posts. @param {PageInput & { text: string }} input */
  'channel.filter': input => channel.get(input).filterTab(input.text),
  /** Searches the channel, and an empty text returns to its tabs. @param {PageInput & { query: string }} input */
  'channel.search': input => channel.get(input).search(input.query),
  /** @param {PageInput & { type: string }} input */
  'channel.filterSearch': input => channel.get(input).filterSearch(input.type),
  /** @param {PageInput & { hide: boolean }} input */
  'channel.setHideWatched': input => channel.get(input).setHideWatched(input.hide),
  /** @param {PageInput} input */
  'channel.retry': input => { channel.get(input).retry() },
  /** @param {PageInput} input */
  'channel.translate': input => channel.get(input).translate(),
  /** Pins the channel to the navigation, or removes it from there. @param {{ id: string, name: string, thumbnail?: string | null }} input */
  'channel.togglePin': async ({ id, name, thumbnail }) => {
    const pinned = store.getters.getPinnedChannels.some((/** @type {{ id: string }} */ entry) => entry.id === id)
    const saved = await store.dispatch('updatePinnedChannels', (/** @type {any[]} */ channels) => [
      ...channels.filter(entry => entry.id !== id),
      ...(pinned ? [] : [{ id, name, thumbnail: thumbnail ?? '' }]),
    ])
    if (!saved) showError(t('Channel.Failed to save subscription settings'))
  },
}
