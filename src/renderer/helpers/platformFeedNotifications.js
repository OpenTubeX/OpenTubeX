import { computed } from 'vue'
import store from '../store/index'
import { getPlatformChannelKey } from '../../platforms/routes'
import { getExternalMediaHistoryId } from './externalMediaHistory'
import { getHiddenPlatformChannelName } from './hiddenPlatformChannels'
import { getPlatformChannelNotifications } from './platformFeed'
import { ANNOUNCED_PLATFORM_ITEMS_KEY } from './rssFeedNewItems.js'
import { announceFeedItems } from './rssFeedNotifications'
import { toRssFeedSeenMarks } from './rssFeedSeenItems'
import { isBlockedFromNotifications } from './subscriptionFilters'

/**
 * @typedef {import('../../platforms/types').PlatformItem} PlatformItem
 * @typedef {{ channel: import('./platformFeed').FollowedChannel, item: PlatformItem, type: 'videos' | 'clips', key: string }} PlatformAnnouncement
 * `key` identifies the item's seen mark
 */

const followedChannelsByKey = computed(() => new Map(
  store.getters.getFollowedChannels.map(channel => [getPlatformChannelKey(channel), channel])
))

/**
 * Whether the item is still to be announced, as the user can turn off the
 * channel's notifications, or see the item, while the refresh saves it, and
 * the block lists can match it.
 * @param {PlatformAnnouncement} announcement
 */
function isStillAnnounced({ channel, item, type, key }) {
  const current = followedChannelsByKey.value.get(getPlatformChannelKey(channel))
  return !!current && getPlatformChannelNotifications(current).includes(type) &&
    toRssFeedSeenMarks(store.getters.getRssFeedSeenItems).get(key) !== true &&
    !isBlockedFromNotifications({ videoId: getExternalMediaHistoryId(item.url), title: item.title, author: channel.name, authorId: getHiddenPlatformChannelName(channel) })
}

/**
 * Announces the new videos and clips of followed channels whose notifications
 * include them, like the new items of RSS feeds. Items that another window
 * announced already are left out.
 * @param {PlatformAnnouncement[]} announcements
 * @returns {Promise<PlatformAnnouncement[]>} the announcements it notified about
 */
export function announcePlatformItems(announcements) {
  // Just the name, like uploads, so narrow notifications don't cut it off
  return announceFeedItems(announcements, ANNOUNCED_PLATFORM_ITEMS_KEY, isStillAnnounced, ({ channel }) => channel.name)
}
