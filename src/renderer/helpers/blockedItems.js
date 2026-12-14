import { reactive } from 'vue'

import store from '../store/index'
import { isVideoHiddenByPreferences } from './subscriptionFilters'

/**
 * Whether a list shows the entry blurred because a block list matches it.
 * Lists that blur entries must remove them with the `...ToRemove` block list getters.
 * `useChannelsHidden` also covers the hidden videos, which apply where hidden channels do.
 * @param {object} video
 * @param {{ useChannelsHidden?: boolean, hideChannelsBasedOnText?: boolean }} [options]
 */
export function isBlurredByBlockLists(video, { useChannelsHidden = true, hideChannelsBasedOnText = true } = {}) {
  return store.getters.getBlurBlockedItemsActive && isVideoHiddenByPreferences(video, {
    hiddenChannelNames: useChannelsHidden ? store.getters.getActiveChannelsHiddenNames : undefined,
    hiddenVideoIds: useChannelsHidden ? store.getters.getActiveVideosHiddenIds : undefined,
    forbiddenTitles: store.getters.getActiveForbiddenTitles,
    hideChannelsBasedOnText,
  })
}

/**
 * Keys of blocked items revealed this session, shared so that windowed and cached lists
 * keep them revealed when they remount the item.
 * @type {Set<string>}
 */
export const revealedBlockedItems = reactive(new Set())

// Showing a hidden video forgets its reveal, so hiding it again covers it even
// in cards that weren't mounted to see the change.
store.watch((_state, getters) => getters.getVideosHiddenIds, (ids, previous) => {
  for (const videoId of previous) {
    if (!ids.has(videoId)) revealedBlockedItems.delete(videoId)
  }
})
