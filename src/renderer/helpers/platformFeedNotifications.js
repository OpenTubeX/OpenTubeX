import store from '../store/index'
import { getPlatformChannelKey } from '../../platforms/routes'
import { getPlatformChannelNotifications } from './platformFeed'
import { ANNOUNCED_PLATFORM_ITEMS_KEY } from './rssFeedNewItems.js'
import { announceFeedItem, rssFeedNotificationsShown, takeUnannouncedFeedItems } from './rssFeedNotifications'
import { toRssFeedSeenMarks } from './rssFeedSeenItems'

/**
 * @typedef {import('../../platforms/types').PlatformItem} PlatformItem
 * @typedef {{ channel: import('./platformFeed').FollowedChannel, item: PlatformItem, type: 'videos' | 'clips', key: string }} PlatformAnnouncement
 * `key` identifies the item's seen mark
 */

/** @type {{ list: import('./platformFeed').FollowedChannel[] | null, byKey: Map<string, import('./platformFeed').FollowedChannel> }} */
const followedIndex = { list: null, byKey: new Map() }

/**
 * The followed channels by key, indexed again only when the list changes
 */
function getFollowedChannelsByKey() {
  const list = store.getters.getFollowedChannels
  if (followedIndex.list !== list) {
    followedIndex.list = list
    followedIndex.byKey = new Map(list.map(channel => [getPlatformChannelKey(channel), channel]))
  }
  return followedIndex.byKey
}

/**
 * Whether the item is still to be announced, as the user can turn off the
 * channel's notifications, or see the item, while the refresh saves it.
 * @param {PlatformAnnouncement} announcement
 */
function isStillAnnounced({ channel, type, key }) {
  const current = getFollowedChannelsByKey().get(getPlatformChannelKey(channel))
  return !!current && getPlatformChannelNotifications(current).includes(type) &&
    toRssFeedSeenMarks(store.getters.getRssFeedSeenItems).get(key) !== true
}

/**
 * Announces the new videos and clips of followed channels whose notifications
 * include them, like the new items of RSS feeds. Items that another window
 * announced already are left out.
 * @param {PlatformAnnouncement[]} announcements
 * @returns {Promise<PlatformAnnouncement[]>} the announcements it notified about
 */
export async function announcePlatformItems(announcements) {
  /** @type {PlatformAnnouncement[]} */
  const announced = []
  if (announcements.length === 0 || !rssFeedNotificationsShown()) return announced
  for (const announcement of await takeUnannouncedFeedItems(announcements, ANNOUNCED_PLATFORM_ITEMS_KEY)) {
    if (!isStillAnnounced(announcement)) continue
    const { channel, item } = announcement
    // Just the name, like uploads, so narrow notifications don't cut it off
    await announceFeedItem({ url: item.url, title: channel.name, body: item.title, thumbnail: item.thumbnail, isWanted: () => isStillAnnounced(announcement) })
      // One failed notification must not skip the others
      .then(() => announced.push(announcement), error => console.error('Failed to announce a new platform item', error))
  }
  return announced
}
