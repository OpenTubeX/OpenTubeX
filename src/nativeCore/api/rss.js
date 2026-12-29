// @ts-check
// Following RSS feeds and podcasts. The settings manage them, see settingsFeeds.js.
import { followRssFeed, removeRssFeeds } from '../../renderer/helpers/rssFeedActions'
import { t } from '../format/text.js'

export const rssApi = {
  /** Follows the feed at an address, and tells the user why it can't. @param {{ url: string }} input */
  'rss.follow': ({ url }) => followRssFeed(url, t),
  /** Stops following feeds, after asking when the setting says so, and offers to undo it. @param {{ urls: string[] }} input */
  'rss.remove': ({ urls }) => removeRssFeeds(new Set(urls), t),
}
