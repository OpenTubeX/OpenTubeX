import store from '../store/index'
import { offerGroupsForFollowed } from './addToGroupToast'
import { holdAndroidBackgroundWork } from './androidBackgroundSync.js'
import { confirmUnsubscription } from './contextMenuPrompts'
import { addLoadedRssFeed, fetchRssFeed, getRssFeedKey, updateMissingRssFeedAvatars } from './rssFeeds'
import { normalizeHttpUrl } from '../../sharedUtils'
import { showToast } from './utils'
import { mergeRememberedOrder } from '../../orderedItems'
import { PlatformBrowserCheckError } from '../../platforms/browserCheck'

/**
 * Following and removing RSS feeds, from the feed manager in the settings and
 * from the channel list.
 * @typedef {(key: string, parameters?: object, plural?: number) => string} Translate
 */

/** @param {Translate} t */
export function showFeedsNotSavedToast(t) {
  showToast({ message: t('Subscriptions.RSS Feeds.Feeds Could Not Be Saved'), icon: ['fas', 'circle-exclamation'] })
}

/**
 * @param {unknown} error
 * @param {Translate} t
 */
export function showRssFeedError(error, t) {
  const message = error instanceof PlatformBrowserCheckError
    ? t('Subscriptions.RSS Feeds.Feed Requires Browser Check')
    : t('Subscriptions.RSS Feeds.Feed Could Not Be Loaded')
  showToast({ message, icon: ['fas', 'circle-exclamation'] })
}

/**
 * Follows the feed at an address and offers to add it to a group, or tells why it can't.
 * @param {string} text
 * @param {Translate} t
 * @returns {Promise<boolean>} whether the feed is followed now
 */
export async function followRssFeed(text, t) {
  const url = normalizeHttpUrl(text)
  if (url === null) {
    showToast({ message: t('Subscriptions.RSS Feeds.Invalid Feed URL'), icon: ['fas', 'circle-exclamation'] })
    return false
  }
  if (store.getters.getFollowedRssFeeds.some(feed => feed.url === url)) {
    showToast({ message: t('Subscriptions.RSS Feeds.Feed Already Followed'), icon: ['fas', 'circle-exclamation'] })
    return false
  }

  // Lets the feed load and save in a hidden Android app
  const releaseBackgroundHold = holdAndroidBackgroundWork()
  try {
    // Loading the feed first rejects addresses that aren't feeds and finds its title
    const result = await fetchRssFeed(url)
    const feed = { url, title: result.title }
    // Cached before saving, so that the RSS tab doesn't reload every feed for the new one
    await addLoadedRssFeed(feed, result)
    const added = followed => followed.some(({ url }) => url === feed.url) ? followed : [...followed, feed]
    if (await store.dispatch('updateFollowedRssFeeds', added) === false) {
      throw new Error('The feed could not be saved')
    }
    updateMissingRssFeedAvatars([[feed, result]])
    offerGroupsForFollowed(getRssFeedKey(url), feed.title || url, t)
    return true
  } catch (error) {
    showRssFeedError(error, t)
    return false
  } finally {
    releaseBackgroundHold()
  }
}

/**
 * The order of the followed feeds when feeds were last removed, which keeps the
 * removed ones, so that undoing several removals in any order puts every feed
 * back between the same neighbors
 * @type {string[]}
 */
let rememberedOrder = []

/**
 * Asks before unfollowing feeds, like before unsubscribing from YouTube channels.
 * @param {Set<string>} urls
 * @param {Translate} t
 */
function confirmRssFeedRemoval(urls, t) {
  if (urls.size !== 1) return confirmUnsubscription(t('Subscriptions.RSS Feeds.Unsubscribe Selected Prompt', { count: urls.size }, urls.size))
  const [url] = urls
  /** @type {import('./rssFeeds').RssFeed | undefined} */
  const feed = store.getters.getFollowedRssFeeds.find(followed => followed.url === url)
  return confirmUnsubscription(t('Channels.Unsubscribe Prompt', { channelName: feed?.title || url }))
}

/**
 * Stops following feeds once confirmed, and offers to undo it.
 * @param {Set<string>} urls
 * @param {Translate} t
 * @returns {Promise<void>} once the feeds are saved, or right away when the removal is canceled
 */
export async function removeRssFeeds(urls, t) {
  if (urls.size === 0 || !await confirmRssFeedRemoval(urls, t)) return
  // Undo restores the feeds as they were saved
  /** @type {import('./rssFeeds').RssFeed[]} */
  let removed = []
  const saved = await store.dispatch('updateFollowedRssFeeds', (followed) => {
    removed = followed.filter(feed => urls.has(feed.url))
    if (removed.length === 0) return followed
    rememberedOrder = mergeRememberedOrder(followed.map(feed => feed.url), rememberedOrder)
    return followed.filter(feed => !urls.has(feed.url))
  })
  if (saved === false) {
    showFeedsNotSavedToast(t)
    return
  }
  if (removed.length === 0) return

  showToast({
    message: t('Subscriptions.RSS Feeds.Feeds Removed', { count: removed.length }, removed.length),
    icon: ['fas', 'trash'],
    buttons: [undoRemovalButton(removed, t)],
  })
}

/**
 * @param {import('./rssFeeds').RssFeed[]} removed
 * @param {Translate} t
 */
function undoRemovalButton(removed, t) {
  return {
    label: t('Undo'),
    icon: ['fas', 'arrow-rotate-left'],
    primary: true,
    action: () => undoRemoval(removed, t),
  }
}

/**
 * @param {import('./rssFeeds').RssFeed[]} removed
 * @param {Translate} t
 */
async function undoRemoval(removed, t) {
  const removedFeeds = new Map(removed.map(feed => [feed.url, feed]))
  const saved = await store.dispatch('updateFollowedRssFeeds', (followed) => {
    const followedFeeds = new Map(followed.map(feed => [feed.url, feed]))
    // Feeds followed again meanwhile, such as by sync, stay where they are
    const order = mergeRememberedOrder(followed.map(feed => feed.url), rememberedOrder, url => removedFeeds.has(url))
    // Feeds that no remembered order holds, such as after reopening the settings, go last
    const restored = order.map(url => followedFeeds.get(url) ?? removedFeeds.get(url))
    const ordered = new Set(order)
    const missing = removed.filter(feed => !ordered.has(feed.url))
    return restored.length === followed.length && missing.length === 0 ? followed : [...restored, ...missing]
  })
  if (saved !== false) return
  // The toast that offered Undo has closed, so the error offers it again
  showToast({
    message: t('Subscriptions.RSS Feeds.Feeds Could Not Be Saved'),
    icon: ['fas', 'circle-exclamation'],
    buttons: [undoRemovalButton(removed, t)],
  })
}
