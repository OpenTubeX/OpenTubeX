import { reactive } from 'vue'

import store from '../store/index'
import { platformResultKey } from '../../platforms/results'
import { getExternalMediaHistoryId, isExternalMediaHidden } from './externalMediaHistory'
import { isVideoHiddenByPreferences } from './subscriptionFilters'

/**
 * Whether a list shows the entry blurred because a block list matches it.
 * Lists that blur entries must remove them with the `...ToRemove` block list getters.
 * The hidden videos apply where hidden channels do, and also in subscription feeds.
 * @param {object} video
 * @param {{ useChannelsHidden?: boolean, useVideosHidden?: boolean, hideChannelsBasedOnText?: boolean }} [options]
 */
export function isBlurredByBlockLists(video, { useChannelsHidden = true, useVideosHidden = useChannelsHidden, hideChannelsBasedOnText = true } = {}) {
  return store.getters.getBlurBlockedItemsActive && isVideoHiddenByPreferences(video, {
    hiddenChannelNames: useChannelsHidden ? store.getters.getActiveChannelsHiddenNames : undefined,
    hiddenVideoIds: useVideosHidden ? store.getters.getActiveVideosHiddenIds : undefined,
    forbiddenTitles: store.getters.getActiveForbiddenTitles,
    hideChannelsBasedOnText,
  })
}

/**
 * Whether one of the texts, such as a title and its channel's name, contains
 * forbidden text of the block list
 * @param {(string | undefined | null)[]} texts
 * @param {string[]} forbiddenTitles in lowercase
 */
export function containsForbiddenText(texts, forbiddenTitles) {
  if (forbiddenTitles.length === 0) return false
  return texts.some(text => {
    const lowerCaseText = text?.toLowerCase()
    return lowerCaseText != null && forbiddenTitles.some(forbidden => lowerCaseText.includes(forbidden))
  })
}

/**
 * Whether a list of items of other platforms or RSS feeds shows the item
 * blurred, as the block list matches its title or channel, or hides the item
 * @param {{ url: string, title?: string, author?: string, isLive?: boolean }} item
 */
export function isFeedItemBlurred(item) {
  return store.getters.getBlurBlockedItemsActive && (
    containsForbiddenText([item.title, item.author], store.getters.getActiveForbiddenTitles) ||
    isExternalMediaHidden(item, store.getters.getActiveVideosHiddenIds)
  )
}

/**
 * Keys of blocked items revealed this session, shared so that windowed and cached lists
 * keep them revealed when they remount the item.
 * @type {Set<string>}
 */
export const revealedBlockedItems = reactive(new Set())

/**
 * The key that reveals an item of another platform or an RSS feed: the ID it is
 * hidden with. The broadcasts of a channel share theirs, so live streams have
 * the key of the broadcast.
 * @param {{ url: string, platform?: string, id?: string, isLive?: boolean }} item
 */
export function feedItemRevealKey(item) {
  return (item.isLive ? null : getExternalMediaHistoryId(item.url)) ?? platformResultKey({ kind: 'item', item })
}

// Hiding a video or showing it again forgets its reveal, so a hidden video is
// covered even when its title was blocked already, and in cards that weren't
// mounted to see the change.
store.watch((_state, getters) => getters.getVideosHiddenIds, (ids, previous) => {
  for (const videoId of [...ids, ...previous]) {
    if (ids.has(videoId) !== previous.has(videoId)) revealedBlockedItems.delete(videoId)
  }
})
