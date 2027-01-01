import { watch } from 'vue'

import i18n from '../i18n/index'
import store from '../store/index'
import { PlatformBrowserCheckError } from '../../platforms/browserCheck'
import { PlatformChannelNotFoundError } from '../../platforms/request'
import { getPlatformChannelKey, getPlatformChannelRoute, getPlatformName } from '../../platforms/routes'
import { sanitizeRequestErrorMessage } from './api/requestDiagnostics'
import { sortErrorRows } from './followedFeedErrors'
import { canPassBrowserCheck, passBrowserCheck } from './platformFetch'
import { platformFeedErrors, platformFeedRefreshing, refreshPlatformFeed, updatePlatformChannelRefreshErrors } from './platformFeed'
import { getRssFeedLinkAttributes } from './rssFeedLinks'
import { refreshRssFeeds, rssFeedErrors, rssFeedsRefreshing } from './rssFeeds'
import { showToast } from './utils'

/**
 * A channel or feed that could not be refreshed, as the boxes above the feeds list it.
 * @typedef {object} RefreshErrorRow
 * @property {string} id
 * @property {string} name
 * @property {string | null} thumbnail
 * @property {{ to: import('vue-router').RouteLocationRaw, 'data-tab-title': string, onClick?: () => void } | null} link
 * @property {string[]} reasons readable failure reasons
 * @property {string} trace technical details for bug reports
 * @property {boolean} unavailable whether the channel does not exist anymore, so a retry can't help
 * @property {boolean} [needsCheck] whether retrying first lets the user pass a browser check
 */

/**
 * A canceled refresh records no errors, so those of an aborted request come from its time limit.
 * @param {any} error
 */
function describeError(error) {
  return ['TimeoutError', 'AbortError'].includes(error?.name) ? 'The request timed out' : sanitizeRequestErrorMessage(error)
}

/**
 * The channels on other platforms whose last refresh failed, except those whose errors the user hid.
 * @param {import('./platformFeed').FollowedChannel[]} channels
 * @returns {(RefreshErrorRow & { channel: import('./platformFeed').FollowedChannel })[]}
 */
export function getPlatformErrorRows(channels) {
  const { t } = i18n.global
  return sortErrorRows(channels.flatMap((channel) => {
    const id = getPlatformChannelKey(channel)
    const failure = platformFeedErrors.value.get(id)
    if (failure === undefined || channel.showRefreshErrors === false) return []
    const unavailable = failure.error instanceof PlatformChannelNotFoundError
    const needsCheck = canPassBrowserCheck(failure.error)
    return [{
      id,
      channel,
      name: channel.name,
      thumbnail: channel.avatar || null,
      link: { to: getPlatformChannelRoute(channel.platform, channel.id), 'data-tab-title': channel.name },
      reasons: [unavailable
        ? t('Channel.This channel does not exist')
        : needsCheck
          ? t('Platforms.Browser Check', { platform: getPlatformName(channel.platform) })
          : describeError(failure.error)],
      trace: failure.trace,
      unavailable,
      needsCheck
    }]
  }))
}

/**
 * The RSS feeds whose last refresh failed.
 * @param {import('./rssFeeds').RssFeed[]} feeds
 * @returns {RefreshErrorRow[]}
 */
export function getRssErrorRows(feeds) {
  const { t } = i18n.global
  return sortErrorRows(feeds.flatMap((feed) => {
    const failure = rssFeedErrors.value.get(feed.url)
    return failure === undefined
      ? []
      : [{
          id: feed.url,
          name: feed.title || feed.url,
          thumbnail: feed.avatar || null,
          link: getRssFeedLinkAttributes(feed.url),
          reasons: [failure.error instanceof PlatformBrowserCheckError
            ? t('Subscriptions.RSS Feeds.Feed Requires Browser Check')
            : describeError(failure.error)],
          trace: failure.trace,
          unavailable: false
        }]
  }))
}

/**
 * Loads channels on other platforms again. Where their platform asked for a browser
 * check, the user can pass it first.
 * @param {{ id: string }[]} rows
 */
export async function retryPlatformChannels(rows) {
  const keys = new Set(rows.map(row => row.id))
  const check = [...platformFeedErrors.value].find(([key, { error }]) => keys.has(key) && canPassBrowserCheck(error))?.[1].error
  if (check instanceof PlatformBrowserCheckError) {
    // Also loads after the user closed the check, as the channel may load without it
    await passBrowserCheck(check).catch(error => console.error('Failed to open the browser check', error))
    // A refresh that started meanwhile may have loaded the channels before the user passed the check
    if (platformFeedRefreshing.value) await new Promise(resolve => watch(platformFeedRefreshing, resolve, { once: true }))
    for (const key of keys) if (!platformFeedErrors.value.has(key)) keys.delete(key)
    if (keys.size === 0) return
  }
  // Starting another refresh would abort the running one
  if (!platformFeedRefreshing.value) await refreshPlatformFeed({ onlyKeys: keys })
}

/**
 * Loads RSS feeds again. The others keep their items.
 * @param {{ id: string }[]} rows
 */
export async function retryRssFeeds(rows) {
  if (rssFeedsRefreshing.value) return
  const urls = new Set(rows.map(row => row.id))
  /** @type {import('./rssFeeds').RssFeed[]} */
  const feeds = store.getters.getFollowedRssFeeds
  await refreshRssFeeds(feeds, { cachedUrls: new Set(feeds.map(feed => feed.url).filter(url => !urls.has(url))), retry: true })
}

/**
 * No longer lists the errors of a followed channel, or lists them again.
 * @param {{ platform: string, id: string, name: string }} channel
 * @param {boolean} shown
 */
export async function setPlatformErrorsShown(channel, shown) {
  const { t } = i18n.global
  if (!await updatePlatformChannelRefreshErrors([channel], shown)) {
    showToast({ message: t('Channel.Failed to save subscription settings'), icon: ['fas', 'circle-exclamation'] })
  } else if (!shown) {
    showToast({
      message: t('Subscriptions.Channel Errors.Channel Hidden', { channel: channel.name }),
      icon: ['fas', 'eye-slash'],
      action: () => { setPlatformErrorsShown(channel, true) }
    })
  }
}
