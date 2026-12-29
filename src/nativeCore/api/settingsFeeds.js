// @ts-check
// The RSS feed manager, its podcast search and its RSSHub browser, like
// RssFeedSettings.vue, PodcastSearchPrompt.vue and RssHubFeedPrompt.vue.
import { shallowRef } from 'vue'
import { moveItemToRenderedOrder } from '../../orderedItems.js'
import { channelUnsubscribeConfirmation } from '../../renderer/helpers/contextMenuPrompts.js'
import { getRssFeedLastItems } from '../../renderer/helpers/lastUploads'
import { defineSearchFields, filterBySearch } from '../../renderer/helpers/localSearch.js'
import { buildOpml, getOpmlYouTubeChannelId, parseOpmlFeeds } from '../../renderer/helpers/opml.js'
import { requestCapacitorNotificationPermission } from '../../renderer/helpers/platformFeed'
import { searchPodcasts } from '../../renderer/helpers/podcasts.js'
import { followRssFeed, removeRssFeeds, showRssFeedError } from '../../renderer/helpers/rssFeedActions.js'
import { refreshRssFeedsIfNeeded, retryRssFeed, rssFeedErrors } from '../../renderer/helpers/rssFeeds.js'
import { normalizeHttpUrl } from '../../sharedUtils.js'
import { buildRssHubFeedUrl, fetchRssHubInstances, fetchRssHubServices, normalizeRssHubInstance } from '../../renderer/helpers/rssHub.js'
import { getRelativeTimeFromDate, getTodayDateStrLocalTimezone, showToast } from '../../renderer/helpers/utils'
import store from '../../renderer/store/index'
import { offerFile, readPickedText } from './settingsFiles.js'
import { saveSetting, settingsScope } from './settingsSave.js'
import { locale, t, toastDone, toastError } from './settingsText.js'

/** @typedef {import('../../renderer/helpers/rssFeeds').RssFeed & { avatar?: string, notifications?: boolean }} Feed */

// Untitled feeds show their address, which only matches a query it contains.
const FEED_SEARCH_FIELDS = defineSearchFields(['title'], { identifiers: ['url'] })
const SORT_ORDERS = ['custom', 'name_ascending', 'name_descending', 'last_upload_descending', 'last_upload_ascending']

const reloading = shallowRef(/** @type {ReadonlySet<string>} */ (new Set()))

/** @returns {Feed[]} */
const followedFeeds = () => store.getters.getFollowedRssFeeds

/** @param {Feed} feed */
const feedName = feed => feed.title || feed.url

function toastNotSaved() {
  toastError(t('Subscriptions.RSS Feeds.Feeds Could Not Be Saved'))
}

/**
 * @param {string} order
 * @param {Map<string, number>} lastItems
 */
function sortFeeds(order, lastItems) {
  const feeds = followedFeeds()
  const collator = new Intl.Collator([locale(), 'en'], { sensitivity: 'base', numeric: true })
  const byName = (/** @type {Feed} */ a, /** @type {Feed} */ b) => collator.compare(feedName(a), feedName(b))
  switch (order) {
    case 'name_ascending': return [...feeds].sort(byName)
    case 'name_descending': return [...feeds].sort((a, b) => byName(b, a))
    case 'last_upload_descending':
    case 'last_upload_ascending': {
      const direction = order === 'last_upload_descending' ? -1 : 1
      // Feeds without items come last either way.
      return [...feeds].sort((a, b) => {
        const first = lastItems.get(a.url) ?? null
        const second = lastItems.get(b.url) ?? null
        if (first === null || second === null) return Number(first === null) - Number(second === null) || byName(a, b)
        return (first - second) * direction || byName(a, b)
      })
    }
    default: return feeds
  }
}

function sortOrder() {
  const saved = store.getters.getRssFeedsSortBy
  return SORT_ORDERS.includes(saved) ? saved : 'custom'
}

export const settingFeedSlices = {
  /** @param {{ query?: string, limit?: number }} input */
  'settings.feeds': ({ query = '', limit = 100 }) => {
    const lastItems = getRssFeedLastItems()
    const order = sortOrder()
    const shown = filterBySearch(sortFeeds(order, lastItems), query, FEED_SEARCH_FIELDS, { locale: locale() })
    const failed = new Set(rssFeedErrors.value)
    return {
      count: followedFeeds().length,
      /** Those that match the search, of which `feeds` holds the first ones. */
      shown: shown.map((/** @type {Feed} */ feed) => feed.url),
      sortOrder: order,
      canReorder: order === 'custom' && query.trim() === '' && followedFeeds().length > 1,
      showsBells: store.getters.getNotificationMode !== 'off',
      feeds: shown.slice(0, limit).map((/** @type {Feed} */ feed) => {
        const lastItem = lastItems.get(feed.url)
        return {
          url: feed.url,
          name: feedName(feed),
          avatar: feed.avatar ?? null,
          notifies: feed.notifications === true,
          lastItem: lastItem === undefined
            ? null
            : t('Subscriptions.RSS Feeds.Latest Item', { time: getRelativeTimeFromDate(lastItem, true) }),
          failed: failed.has(feed.url),
          reloading: reloading.value.has(feed.url),
        }
      }),
    }
  },
}

/** @type {Map<string, import('../../renderer/helpers/rssHub').RssHubService[]>} */
const servicesByInstance = new Map()

export const settingFeedsApi = {
  /** Resolves to whether the feed is followed now. A toast tells why it is not. @param {{ address: string }} input */
  'settings.followFeed': ({ address }) => followRssFeed(address, t),
  /** The app asks before it calls this. @param {{ urls: string[] }} input */
  'settings.removeFeeds': async ({ urls }) => {
    const removal = removeRssFeeds(new Set(urls), t)
    channelUnsubscribeConfirmation.value?.resolve(true)
    channelUnsubscribeConfirmation.value = null
    await removal
  },
  /** @param {{ url: string, title: string }} input */
  'settings.renameFeed': async ({ url, title }) => {
    const saved = await store.dispatch('updateFollowedRssFeeds', (/** @type {Feed[]} */ feeds) => (
      feeds.map(feed => feed.url === url ? { ...feed, title } : feed)))
    if (saved === false) toastNotSaved()
  },
  /** @param {{ url: string, notifies: boolean }} input */
  'settings.setFeedNotifications': async ({ url, notifies }) => {
    const saved = await store.dispatch('updateFollowedRssFeeds', (/** @type {Feed[]} */ feeds) => feeds.map(feed => {
      if (feed.url !== url) return feed
      // Feeds without the flag have notifications off, like those followed before it existed.
      const { notifications: _, ...rest } = feed
      return notifies ? { ...rest, notifications: true } : rest
    }))
    if (saved === false) {
      toastNotSaved()
      return
    }
    const feed = followedFeeds().find(followed => followed.url === url)
    // The bell only changes its icon, so confirm what it did.
    if (feed) {
      toastDone(notifies
        ? t('Subscriptions.RSS Feeds.Item Notifications On', { feed: feedName(feed) })
        : t('Subscriptions.RSS Feeds.Item Notifications Off', { feed: feedName(feed) }), notifies ? 'bell' : 'bell-slash')
    }
    if (notifies) requestCapacitorNotificationPermission()
  },
  /** Moves a feed next to its new neighbors. @param {{ url: string, order: string[] }} input the shown feeds in their new order */
  'settings.moveFeed': async ({ url, order }) => {
    const saved = await store.dispatch('updateFollowedRssFeeds', (/** @type {Feed[]} */ feeds) => (
      moveItemToRenderedOrder(feeds, feed => feed.url, url, order)))
    if (saved === false) toastNotSaved()
  },
  /** @param {{ url: string }} input */
  'settings.retryFeed': async ({ url }) => {
    const feed = followedFeeds().find(followed => followed.url === url)
    if (!feed) return
    reloading.value = new Set([...reloading.value, url])
    try {
      await retryRssFeed(feed)
    } catch (error) {
      showRssFeedError(error, t)
    } finally {
      reloading.value = new Set([...reloading.value].filter(other => other !== url))
    }
  },
  /**
   * Follows the feeds of an OPML file, such as the podcasts exported from a
   * podcast app. YouTube channels belong in the subscriptions instead.
   * @param {{ uri: string }} input
   */
  'settings.importOpml': async ({ uri }) => {
    const content = await readPickedText(uri)
    if (content === null) return
    const outlines = parseOpmlFeeds(content)
    const channelCount = outlines.filter(({ xmlUrl }) => getOpmlYouTubeChannelId(xmlUrl) !== null).length
    const imported = outlines.flatMap(({ xmlUrl, title }) => {
      const url = getOpmlYouTubeChannelId(xmlUrl) === null ? normalizeHttpUrl(xmlUrl) : null
      return url === null ? [] : [{ url, title: title?.trim() ?? '' }]
    })
    if (imported.length === 0 && channelCount === 0) {
      toastError(t('Subscriptions.RSS Feeds.Invalid OPML File'))
      return
    }
    let addedCount = 0
    const saved = await store.dispatch('updateFollowedRssFeeds', (/** @type {Feed[]} */ feeds) => {
      const urls = new Set(feeds.map(feed => feed.url))
      const added = imported.filter(feed => !urls.has(feed.url) && urls.add(feed.url))
      addedCount = added.length
      return [...feeds, ...added]
    })
    if (saved === false) {
      toastNotSaved()
      return
    }
    showToast({
      message: [
        ...(addedCount > 0 ? [t('Subscriptions.RSS Feeds.Feeds Imported', { count: addedCount }, addedCount)] : []),
        ...(addedCount === 0 && imported.length > 0 ? [t('Subscriptions.RSS Feeds.All Feeds Already Followed')] : []),
        ...(channelCount > 0 ? [t('Subscriptions.RSS Feeds.YouTube Channels Skipped')] : []),
      ].join(' '),
      icon: ['fas', addedCount > 0 ? 'check' : 'circle-exclamation'],
      // Users who only see important notifications still learn what was skipped.
      important: channelCount > 0,
    })
    // Loads the new feeds, which also finds their covers.
    if (addedCount > 0) refreshRssFeedsIfNeeded()
  },
  'settings.exportOpml': () => offerFile(
    `rss-feeds-${getTodayDateStrLocalTimezone()}.opml`,
    'application/xml',
    buildOpml('RSS Feeds', followedFeeds().map(feed => ({ xmlUrl: feed.url, title: feedName(feed) }))),
    t('Subscriptions.RSS Feeds.Feeds Exported')
  ),
  /** Asks Apple's podcast directory. @param {{ query: string }} input @param {{ signal: AbortSignal }} context */
  'settings.searchPodcasts': async ({ query }, { signal }) => {
    const followed = new Set(followedFeeds().map(feed => feed.url))
    return (await searchPodcasts(query, signal)).map((/** @type {any} */ podcast) => ({ ...podcast, followed: followed.has(podcast.feedUrl) }))
  },
  /** The public instances. An own one works without this list. */
  'settings.rssHubInstances': async () => (await fetchRssHubInstances()).map(({ url, location }) => {
    const { host, pathname } = new URL(url)
    return { url, label: [host + pathname.replace(/\/$/, ''), location].filter(Boolean).join(' ') }
  }),
  /**
   * The sites that an instance has feeds for, best matches first.
   * @param {{ instance: string, query?: string, limit?: number }} input
   * @param {{ signal: AbortSignal }} context
   */
  'settings.rssHubServices': async ({ instance, query = '', limit = 100 }, { signal }) => {
    const url = normalizeRssHubInstance(instance)
    if (url === null) throw new Error(t('Subscriptions.RSS Feeds.RSSHub.Services Could Not Be Loaded'))
    const scope = settingsScope()
    let services = servicesByInstance.get(url)
    if (!services) {
      services = await fetchRssHubServices(url)
      servicesByInstance.set(url, services)
    }
    // Another instance can be chosen while the services of this one load, or another profile, which has its own.
    if (!signal.aborted && scope === settingsScope() && store.getters.getRssHubInstance !== url) saveSetting('rssHubInstance', url).catch(toastNotSaved)
    const names = services.map(({ name, url }) => url ? `${name} (${url})` : name)
    /** @type {Map<string, number>} */
    const counts = new Map()
    for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
    const text = query.trim().toLocaleLowerCase()
    const matches = services.map((service, index) => ({
      service,
      // Some services share a name and site, so their ID tells them apart.
      label: counts.get(names[index]) === 1 ? names[index] : `${names[index]} · ${service.id}`,
      rank: rankService(service.name.toLocaleLowerCase(), names[index].toLocaleLowerCase(), text),
    })).filter(({ rank }) => rank !== null).sort((a, b) => Number(a.rank) - Number(b.rank))
    return { instance: url, total: matches.length, services: matches.slice(0, limit).map(({ service, label }) => ({ id: service.id, label })) }
  },
  /** @param {{ instance: string, service: string }} input */
  'settings.rssHubRoutes': ({ instance, service }) => (servicesByInstance.get(instance)?.find(({ id }) => id === service)?.routes ?? []).map(route => ({
    ...route,
    // The instance sends what its authors wrote, which can be numbers.
    parameters: route.parameters.map(parameter => ({
      ...parameter,
      default: String(parameter.default),
      options: parameter.options.map(({ value, label }) => ({ value: String(value), label: String(label ?? value) })),
    })),
  })),
  /** @param {{ instance: string, service: string, route: string, values: Record<string, string> }} input */
  'settings.rssHubAddress': ({ instance, service, route, values }) => {
    const found = servicesByInstance.get(instance)?.find(({ id }) => id === service)?.routes.find(({ path }) => path === route)
    return found ? buildRssHubFeedUrl(instance, service, found, values) : { url: null, missing: [] }
  },
}

/**
 * Names that start with the search come first, matches only in the address last.
 * @param {string} name
 * @param {string} label
 * @param {string} query
 */
function rankService(name, label, query) {
  if (query === '' || name.startsWith(query)) return 0
  if (name.split(/[\s\-_.·:()]+/).some(word => word.startsWith(query))) return 1
  if (name.includes(query)) return 2
  return label.includes(query) ? 3 : null
}
