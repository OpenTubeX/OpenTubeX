import store from '../store/index'
import { getPlatformChannelKey } from '../../platforms/routes'
import { getPlatformChannelNotifications } from './platformFeed'
import { announceFeedItem, rssFeedNotificationsShown, takeUnannouncedFeedItems } from './rssFeedNotifications'
import { toRssFeedSeenMarks } from './rssFeedSeenItems'

/**
 * @typedef {import('../../platforms/types').PlatformItem} PlatformItem
 * @typedef {{ channel: import('./platformFeed').FollowedChannel, item: PlatformItem, type: 'videos' | 'clips', key: string }} PlatformAnnouncement
 * `key` identifies the item's seen mark
 */

/**
 * Whether the item is still to be announced, as the user can turn off the
 * channel's notifications, or see the item, while the refresh saves it.
 * @param {PlatformAnnouncement} announcement
 */
function isStillAnnounced({ channel, type, key }) {
  const channelKey = getPlatformChannelKey(channel)
  const current = store.getters.getFollowedChannels.find(followed => getPlatformChannelKey(followed) === channelKey)
  return !!current && getPlatformChannelNotifications(current).includes(type) &&
    toRssFeedSeenMarks(store.getters.getRssFeedSeenItems).get(key) !== true
}

/**
 * Announces the new videos and clips of followed channels whose notifications
 * include them, like the new items of RSS feeds. Items that another window
 * announced already are left out.
 * @param {PlatformAnnouncement[]} announcements
 */
export async function announcePlatformItems(announcements) {
  if (announcements.length === 0 || !rssFeedNotificationsShown()) return
  for (const announcement of await takeUnannouncedFeedItems(announcements)) {
    if (!isStillAnnounced(announcement)) continue
    const { channel, item } = announcement
    // Just the name, like uploads, so narrow notifications don't cut it off
    await announceFeedItem({ url: item.url, title: channel.name, body: item.title, thumbnail: item.thumbnail })
      // One failed notification must not skip the others
      .catch(error => console.error('Failed to announce a new platform item', error))
  }
}
