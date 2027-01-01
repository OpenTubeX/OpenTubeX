// @ts-check
// The channels the profile is subscribed to or follows, on every site, and its RSS feeds.
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import store from '../../renderer/store/index'
import { getPlatformChannelKey, getPlatformChannelRoute, parsePlatformChannelKey, PLATFORM_ICONS, PLATFORM_METADATA } from '../../platforms/routes.js'
import { moveItemToRenderedOrder } from '../../orderedItems'
import { onLastUploadChange } from '../../renderer/helpers/channelIndex'
import { formatDate } from '../../renderer/helpers/dateFormat.js'
import { readStored, writeStored } from '../../renderer/helpers/deviceStorage'
import { enabledPlatforms } from '../../renderer/helpers/enabledPlatforms'
import {
  formatInactivityPeriod,
  getActivityLevel,
  getPlatformLastUploads,
  getRssFeedLastItems,
  INACTIVITY_PERIODS,
  isInactive,
  loadYouTubeLastUploads,
} from '../../renderer/helpers/lastUploads'
import { getEmptyGroupState } from '../../renderer/helpers/emptyGroup'
import { defineSearchFields, filterBySearch } from '../../renderer/helpers/localSearch'
import { getPlatformErrorRows, getRssErrorRows } from '../../renderer/helpers/followedFeedErrorRows'
import { getFollowedChannels, loadPlatformFeedCache, platformFeed } from '../../renderer/helpers/platformFeed'
import { followRssFeed } from '../../renderer/helpers/rssFeedActions'
import { getRssFeedLinkAttributes } from '../../renderer/helpers/rssFeedLinks'
import { getRssFeedKey, loadRssFeedCache, rssFeedItems } from '../../renderer/helpers/rssFeeds'
import { listsSubscriptionChannelError } from '../../renderer/helpers/subscription-channels'
import {
  filterByGroup,
  getGroupsByChannelId,
  sortSubscribedChannels,
  SUBSCRIBED_CHANNELS_SORT_BY_OPTIONS as SORT_BY,
  UNGROUPED_SUBSCRIPTION_GROUP_ID,
} from '../../renderer/helpers/subscription-groups'
import { subscriptionChannelErrors } from '../../renderer/helpers/subscriptionRefreshErrors'
import { getIconForSortPreference, getRelativeTimeFromDate } from '../../renderer/helpers/utils'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import { followByAddress, isAddress, platformNames } from '../actions/addChannel.js'
import { ask } from '../actions/effects.js'
import { groupTabs } from '../api/playlists.js'
import { channelThumbnail } from '../format/channelThumbnail.js'
import { iconName } from '../format/icons.js'
import { compact } from '../format/items.js'
import { routeText } from '../format/routes.js'
import { formatNumber, locale, t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'

const PLATFORM_STORAGE_KEY = 'channelsPlatform'
const VIEW_STORAGE_KEY = 'channelsView'
/** A refresh of the feeds updates channels one at a time, and each reload reads every listed one. */
const RELOAD_INTERVAL_MS = 1000
/** How many groups a row names before the rest are counted. */
const SHOWN_GROUPS = 3

/**
 * @typedef {object} Entry
 * @property {string} key as in the subscription groups, which is unique across platforms
 * @property {string} type
 * @property {string} platform `youtube`, `rss` or another platform
 * @property {string} id
 * @property {string} name
 * @property {string | null} handle
 * @property {string | null} thumbnail
 * @property {string | undefined} route
 * @property {string} [url]
 * @property {any} [avatar]
 */

/** The search looks at names and handles, and at IDs or addresses as they are typed. */
const SEARCH_FIELDS = defineSearchFields(['name', 'handle'], { identifiers: [(/** @type {Entry} */ entry) => entry.id] })

/** @param {any} channel @returns {Entry} */
function youTubeEntry({ id, name, handle, thumbnail }) {
  return { key: id, type: 'channel', platform: 'youtube', id, name: name ?? id, handle: typeof handle === 'string' ? handle : null, thumbnail: channelThumbnail(thumbnail), route: `/channel/${id}` }
}

/** @param {any} channel @returns {Entry} */
function platformEntry(channel) {
  const { platform, id, name, avatar, url } = channel
  return { key: getPlatformChannelKey(channel), type: 'platform-channel', platform, id, name, handle: null, thumbnail: avatar || null, avatar, url, route: routeText(/** @type {any} */ (getPlatformChannelRoute(platform, id))) }
}

/** @param {{ url: string, title?: string, avatar?: string }} feed @returns {Entry} */
function rssEntry({ url, title, avatar }) {
  // Feeds have no page, so they open their entries in the feed tab.
  return { key: getRssFeedKey(url), type: 'rss-feed', platform: 'rss', id: url, name: title || url, handle: null, thumbnail: avatar || null, url, route: routeText(/** @type {any} */ (getRssFeedLinkAttributes(url)?.to)) }
}

/** @param {string} order */
function sortLabel(order) {
  switch (order) {
    case SORT_BY.NameDescending: return t('User Playlists.Sort By.NameDescending')
    case SORT_BY.Custom: return t('Playlist.Sort By.Custom')
    case SORT_BY.LastUploadNewest: return t('Channels.Sort By.Last Upload Newest')
    case SORT_BY.LastUploadOldest: return t('Channels.Sort By.Last Upload Oldest')
    case SORT_BY.RecentlyAdded: return t('Channels.Sort By.Recently Added')
    default: return t('User Playlists.Sort By.NameAscending')
  }
}

/** When each listed channel uploaded last, by entry key. @param {() => string[]} channelIds @param {() => boolean} needed */
function useLastUploads(channelIds, needed) {
  const uploads = shallowRef(/** @type {Map<string, number>} */ (new Map()))
  const loadedAt = ref(Date.now())
  const savedChanges = ref(0)
  const listed = computed(() => new Set(channelIds()))
  onScopeDispose(onLastUploadChange((/** @type {string} */ id) => { if (listed.value.has(id)) savedChanges.value++ }))
  const feedsEnabled = () => supportsYtDlp && store.getters.getEnableRssFeeds
  let request = 0
  let lastLoad = Number.NEGATIVE_INFINITY
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null

  async function load() {
    timer = null
    lastLoad = performance.now()
    const current = ++request
    const ignore = () => {}
    const [youTube] = await Promise.all([
      loadYouTubeLastUploads(channelIds()),
      // Startup reads the cached entries of other sites and of feeds only when a page needs them.
      Promise.resolve(loadPlatformFeedCache()).then(ignore, ignore),
      feedsEnabled() ? Promise.resolve(loadRssFeedCache()).then(ignore, ignore) : null,
    ])
    if (current !== request) return
    loadedAt.value = Date.now()
    const feeds = feedsEnabled() ? [...getRssFeedLastItems()].map(([url, time]) => /** @type {const} */ ([getRssFeedKey(url), time])) : []
    uploads.value = new Map([...youTube, ...getPlatformLastUploads(), ...feeds])
  }

  watch(() => {
    if (!needed()) return false
    const { videoCache, shortsCache, liveCache } = store.state.subscriptionCache
    return [
      store.getters.getSubscriptionCacheReady, platformFeed.value, feedsEnabled(), rssFeedItems.value, savedChanges.value,
      ...channelIds().flatMap(id => [videoCache[id]?.timestamp, shortsCache[id]?.timestamp, liveCache[id]?.timestamp]),
    ]
  }, isNeeded => {
    if (!isNeeded || timer !== null) return
    const wait = Math.max(0, lastLoad + RELOAD_INTERVAL_MS - performance.now())
    timer = setTimeout(load, wait)
  }, { immediate: true })
  onScopeDispose(() => {
    clearTimeout(timer ?? undefined)
    request++
  })
  return { uploads, loadedAt }
}

/** @param {{ platform?: string, query?: string, inactiveFor?: number }} input @param {{ id: string }} page */
export function createSubscribedChannels(input, page) {
  const { getters } = store
  const query = ref(input.query ?? '')
  // The last platform stays selected for later visits.
  const requestedPlatform = ref(input.platform ?? readStored(PLATFORM_STORAGE_KEY) ?? 'youtube')
  const isListView = ref(readStored(VIEW_STORAGE_KEY) === 'list')
  const inactiveFor = ref(INACTIVITY_PERIODS.includes(Number(input.inactiveFor)) ? Number(input.inactiveFor) : 0)
  const isAdding = ref(false)

  const feedsEnabled = () => supportsYtDlp && getters.getEnableRssFeeds
  const platforms = computed(() => [
    { id: 'all', name: t('Subscriptions.Platforms.All Platforms'), icon: iconName(['fas', 'globe']) },
    { id: 'youtube', name: 'YouTube', icon: iconName(['fab', 'youtube']) },
    ...enabledPlatforms.value.map(platform => ({ id: platform.id, name: platform.name, icon: iconName(PLATFORM_ICONS[platform.id]) })),
    ...(feedsEnabled() ? [{ id: 'rss', name: t('Settings.Subscription Settings.RSS Feeds'), icon: iconName(['fas', 'rss']) }] : []),
  ])
  const hasOtherSources = computed(() => platforms.value.length > 2)
  const platform = computed(() => hasOtherSources.value && platforms.value.some(({ id }) => id === requestedPlatform.value) ? requestedPlatform.value : 'youtube')

  // Only subscriptions on YouTube have an order of their own. The platforms
  // keep separate lists, so the list of all can't tell what was added last.
  const sorts = computed(() => Object.values(SORT_BY).filter(order => {
    switch (platform.value) {
      case 'youtube': return true
      case 'all':
      case 'rss': return order !== SORT_BY.Custom && order !== SORT_BY.RecentlyAdded
      default: return order !== SORT_BY.Custom
    }
  }))
  const sortBy = computed(() => sorts.value.includes(getters.getSubscribedChannelsSortBy) ? getters.getSubscribedChannelsSortBy : SORT_BY.NameAscending)
  const sortsByUpload = () => sortBy.value === SORT_BY.LastUploadNewest || sortBy.value === SORT_BY.LastUploadOldest

  /** Every channel, as sorting and filtering by activity compare them all. */
  const channelIds = computed(() => [...new Set([...getters.getActiveProfile.subscriptions, ...getters.getSubscriptionRootProfile.subscriptions].map((/** @type {{ id: string }} */ channel) => channel.id))])
  const showsUploads = computed(() => isListView.value || inactiveFor.value > 0 || sortsByUpload())
  const { uploads, loadedAt } = useLastUploads(() => channelIds.value, () => showsUploads.value)

  const collator = computed(() => new Intl.Collator([locale(), 'en'], { sensitivity: 'base', numeric: true }))
  /** @type {import('vue').ShallowRef<string[] | null>} Shown while the new order is saved */
  const unsavedOrder = shallowRef(null)
  const customOrder = () => unsavedOrder.value ?? getters.getSubscribedChannelsCustomOrderList

  const feeds = () => feedsEnabled() ? getters.getFollowedRssFeeds : []
  /** @type {import('vue').ComputedRef<Entry[]>} Every entry of the platform, in any group */
  const platformEntries = computed(() => {
    const lists = (/** @type {string} */ id) => platform.value === 'all' || platform.value === id
    return [
      ...(lists('youtube') ? getters.getActiveProfile.subscriptions.map(youTubeEntry) : []),
      ...getFollowedChannels().filter(channel => lists(channel.platform)).map(platformEntry),
      ...(lists('rss') ? feeds().map(rssEntry) : []),
    ]
  })
  /** @type {import('vue').ComputedRef<Entry[]>} Those of the selected group, before searching */
  const entries = computed(() => sortSubscribedChannels(
    filterByGroup(platformEntries.value, getters.getActiveGroupFilter, entry => entry.key),
    sortBy.value,
    // Only YouTube subscriptions have one, whose IDs are their keys.
    customOrder(),
    collator.value,
    entry => uploads.value.get(/** @type {Entry} */ (entry).key) ?? null
  ))
  const activeEntries = computed(() => inactiveFor.value > 0
    ? entries.value.filter(entry => isInactive(uploads.value.get(entry.key), inactiveFor.value, loadedAt.value))
    : entries.value)
  const shownEntries = computed(() => query.value.trim() === '' || isAddress(query.value)
    ? activeEntries.value
    : filterBySearch(activeEntries.value, query.value, SEARCH_FIELDS, { locale: locale() }))

  const groups = computed(() => getGroupsByChannelId(getters.getSubscriptionGroupList))
  const canReorder = () => platform.value === 'youtube' && sortBy.value === SORT_BY.Custom && query.value === '' && inactiveFor.value === 0

  /** The channels whose last refresh failed, as the boxes of the feeds list them. */
  const errors = computed(() => {
    /** @type {Map<string, { text: string, details: string }>} */
    const found = new Map()
    if (!isListView.value) return found
    const channels = new Map(getters.getActiveProfile.subscriptions.map((/** @type {{ id: string }} */ channel) => [channel.id, channel]))
    for (const [id, feedErrors] of subscriptionChannelErrors) {
      const channel = channels.get(id)
      if (!channel) continue
      const shown = Object.entries(feedErrors).filter(([feed, error]) => error !== undefined && listsSubscriptionChannelError(channel, /** @type {any} */ (feed))).map(([, error]) => /** @type {any} */ (error))
      if (shown.length === 0) continue
      found.set(id, {
        text: shown.some(error => error.unavailable) ? t('Channel.This channel does not exist') : t('Channels.Refresh Failed'),
        details: [...new Set(shown.flatMap(error => error.reasons))].join('\n'),
      })
    }
    for (const { id, reasons, unavailable } of getPlatformErrorRows(getFollowedChannels())) {
      found.set(id, { text: unavailable ? t('Channel.This channel does not exist') : t('Channels.Refresh Failed'), details: reasons.join('\n') })
    }
    for (const { id, reasons } of getRssErrorRows(feeds())) found.set(getRssFeedKey(id), { text: t('Channels.Refresh Failed'), details: reasons.join('\n') })
    return found
  })

  // The selection stays while searching, so that channels can be gathered from several searches.
  const selected = shallowRef(/** @type {Set<string>} */ (new Set()))
  const clearSelection = () => { selected.value = new Set() }
  // Channels unfollowed elsewhere or on a platform that is no longer shown leave the selection.
  watch(platformEntries, listed => {
    if (selected.value.size === 0) return
    const keys = new Set(listed.map(entry => entry.key))
    selected.value = new Set([...selected.value].filter(key => keys.has(key)))
  })
  watch([() => getters.getActiveProfile._id, isListView], clearSelection)
  // Channels added to or removed from groups can leave the shown group, so they would stay selected out of sight.
  watch(() => getters.getSubscriptionGroupList, (/** @type {{ id: string, channelIds: string[] }[]} */ list, /** @type {{ id: string, channelIds: string[] }[]} */ previous) => {
    const keys = [...selected.value]
    if (keys.length === 0) return
    const before = new Map(previous.map(group => [group.id, new Set(group.channelIds)]))
    const isMoved = list.some(group => {
      const members = new Set(group.channelIds)
      return keys.some(key => members.has(key) !== (before.get(group.id)?.has(key) ?? false))
    })
    if (isMoved) clearSelection()
  })
  watch(() => getters.getActiveProfile._id, () => { query.value = '' })
  const selectable = () => isListView.value ? shownEntries.value : []
  const isSubscribed = (/** @type {string} */ key) => getters.getActiveSubscribedChannelIdSet.has(key)
  /** Only YouTube channels can be unsubscribed from together. */
  const onlyYouTubeSelected = () => [...selected.value].every(isSubscribed)
  /** RSS feeds have other settings. */
  const selectionHasSettings = () => [...selected.value].every(key => isSubscribed(key) || parsePlatformChannelKey(key) !== null)
  const followsAnything = () => getters.getSubscriptionRootProfile.subscriptions.length > 0 || getFollowedChannels().length > 0 || feeds().length > 0

  /** @param {Entry} entry */
  function entryGroups(entry) {
    // The tab of ungrouped channels doesn't repeat that each is ungrouped.
    if (!isListView.value || getters.getSubscriptionGroupList.length === 0 || getters.getActiveSubscriptionGroupId === UNGROUPED_SUBSCRIPTION_GROUP_ID) return undefined
    const all = groups.value.get(entry.key) ?? []
    return {
      shown: all.slice(0, SHOWN_GROUPS).map((/** @type {any} */ { name, icon }) => ({ name, icon: icon ? iconName(typeof icon === 'string' ? ['fas', icon] : icon) : undefined })),
      more: all.length > SHOWN_GROUPS ? t('Channels.More Groups', { count: all.length - SHOWN_GROUPS }) : undefined,
      moreNames: all.slice(SHOWN_GROUPS).map((/** @type {any} */ { name }) => name).join(', ') || undefined,
      none: all.length === 0 ? t('Subscription Groups.Ungrouped') : undefined,
    }
  }

  const list = createList(`${page.id}/channels`, {
    items: () => shownEntries.value,
    filter: false,
    details: false,
    key: entry => entry.key,
    format(entry, _context, { key, index, count }) {
      const upload = uploads.value.get(entry.key)
      const source = platforms.value.find(({ id }) => id === entry.platform)
      return compact({
        key,
        type: 'subscription',
        id: entry.id,
        title: entry.name,
        thumbnail: entry.thumbnail,
        route: getters.getDisableChannelLinks ? undefined : entry.route,
        url: entry.url,
        placeholderIcon: entry.platform === 'rss' ? 'rss' : 'circle-user',
        description: entry.handle,
        canMoveUp: canReorder() && index > 0,
        canMoveDown: canReorder() && index < count - 1,
        subscription: {
          platform: entry.platform,
          platformLabel: platform.value === 'all' ? { name: source?.name ?? entry.platform, icon: source?.icon ?? 'globe' } : undefined,
          groups: entryGroups(entry),
          activity: isListView.value ? getActivityLevel(upload, loadedAt.value) : undefined,
          lastUpload: upload !== undefined
            ? showsUploads.value ? t('Channels.Last Upload', { time: getRelativeTimeFromDate(upload, true) }) : undefined
            : isListView.value ? t('Channels.Last Upload Unknown') : undefined,
          lastUploadDate: upload !== undefined && isListView.value ? formatDate(upload, locale(), getters.getDateFormat, { dateStyle: 'long' }) : undefined,
          error: errors.value.get(entry.key),
          selected: selected.value.has(entry.key),
          canUnsubscribe: !getters.getHideUnsubscribeButton,
        },
      })
    },
  })

  function empty() {
    if (entries.value.length === 0 && platformEntries.value.length > 0) {
      return { icon: 'users', message: getEmptyGroupState(t).message, description: '', canImport: false }
    }
    if (entries.value.length === 0) {
      const name = platforms.value.find(({ id }) => id === platform.value)?.name ?? ''
      /** @returns {[string, string]} */
      const texts = () => {
        switch (platform.value) {
          case 'youtube': return [t('Channels.Empty'), t('Subscriptions.No Subscriptions Description')]
          case 'rss': return [t('Subscriptions.RSS Feeds.No Feeds'), t('Subscriptions.RSS Feeds.Description', { rssHub: 'RSSHub' })]
          case 'all': return [
            t('Channels.Empty'),
            enabledPlatforms.value.length < PLATFORM_METADATA.length
              ? t('Subscriptions.Platforms.Platform Description', { platform: platformNames(enabledPlatforms.value.map(entry => entry.name), 'conjunction') })
              : t('Subscriptions.Platforms.Description'),
          ]
          default: return [t('Subscriptions.Platforms.No Platform Channels', { platform: name }), t('Subscriptions.Platforms.Platform Description', { platform: name })]
        }
      }
      const [message, description] = texts()
      return { icon: 'users', message, description, canImport: ['youtube', 'all'].includes(platform.value) }
    }
    return inactiveFor.value > 0 && activeEntries.value.length === 0
      ? { icon: 'clock', message: t('Channels.No Inactive Channels', { period: formatInactivityPeriod(inactiveFor.value, locale()) }), description: '', canImport: false }
      : null
  }

  function selection() {
    const shown = selectable()
    const selectedShown = shown.filter(entry => selected.value.has(entry.key)).length
    return {
      ids: [...selected.value],
      text: selected.value.size > 0 ? t('Profile.{number} selected', { number: selected.value.size }) : null,
      all: selectedShown === 0 ? 'off' : selectedShown === shown.length ? 'on' : 'mixed',
      hasSettings: selectionHasSettings(),
      canUnsubscribe: !getters.getHideUnsubscribeButton && onlyYouTubeSelected(),
    }
  }

  /** @param {string} id */
  function selectPlatform(id) {
    requestedPlatform.value = id
    writeStored(PLATFORM_STORAGE_KEY, id)
  }

  return {
    state() {
      const count = shownEntries.value.length
      const isRss = platform.value === 'rss'
      return {
        platforms: hasOtherSources.value ? platforms.value : [],
        platform: platform.value,
        groups: followsAnything() ? groupTabs(getters.getSubscriptionGroupList, UNGROUPED_SUBSCRIPTION_GROUP_ID, t('Subscription Groups.Ungrouped')) : [],
        group: getters.getActiveSubscriptionGroupId,
        canCreateGroup: followsAnything(),
        count: t('Channels.Count', { number: formatNumber(count) }, count),
        query: query.value,
        search: {
          placeholder: isRss ? t('Subscriptions.RSS Feeds.Search Or Paste Feed') : t('Subscriptions.Platforms.Search Or Paste Channel'),
          // An address is followed instead of searched for.
          addLabel: isAddress(query.value) ? isRss ? t('Subscriptions.RSS Feeds.Add Feed') : t('Subscriptions.Platforms.Add Channel') : null,
          adding: isAdding.value,
          // Without channels to search, the field is where they are added.
          open: platformEntries.value.length === 0,
        },
        sort: { value: sortBy.value, icon: iconName(getIconForSortPreference(sortBy.value)), options: sorts.value.map(value => ({ value, label: sortLabel(value) })) },
        activity: {
          value: String(inactiveFor.value),
          options: [
            { value: '0', label: t('Channels.Any Activity') },
            ...INACTIVITY_PERIODS.map(days => ({ value: String(days), label: t('Channels.Inactive For', { period: formatInactivityPeriod(days, locale()) }) })),
          ],
        },
        isListView: isListView.value,
        canReorder: canReorder(),
        selection: selection(),
        empty: empty(),
        list: listInfo(list),
      }
    },
    /** @param {string} text */
    setQuery(text) { query.value = text },
    selectPlatform,
    /** @param {number} days */
    setInactiveFor(days) { inactiveFor.value = days },
    /** @param {boolean} listView */
    setView(listView) {
      isListView.value = listView
      writeStored(VIEW_STORAGE_KEY, listView ? 'list' : 'grid')
    },
    /** Follows the channel or feed at the address in the search field. */
    async add() {
      const text = query.value
      if (isAdding.value || !isAddress(text)) return
      isAdding.value = true
      try {
        if (platform.value === 'rss') {
          if (await followRssFeed(text, t)) query.value = ''
          return
        }
        const followed = await followByAddress(text)
        if (followed === null) return
        query.value = ''
        // Shows the new channel when it is on another platform than the selected one.
        if (platform.value !== 'all' && platform.value !== followed) selectPlatform(followed)
      } finally {
        isAdding.value = false
      }
    },
    /** @param {string} id @param {string[]} order the loaded rows after the move */
    async move(id, order) {
      if (!canReorder()) return
      const saved = customOrder()
      const ordered = new Set(saved)
      const missing = getters.getSubscriptionRootProfile.subscriptions.filter((/** @type {{ id: string }} */ channel) => !ordered.has(channel.id))
      // Channels outside of the group or profile keep their places.
      const full = [...saved, ...sortSubscribedChannels(missing, SORT_BY.NameAscending, [], collator.value).map((/** @type {{ id: string }} */ channel) => channel.id)]
      const next = moveItemToRenderedOrder(full, entry => entry, id, order)
      if (next === full) return
      unsavedOrder.value = next
      await store.dispatch('updateSubscribedChannelsCustomOrder', next)
      if (unsavedOrder.value === next) unsavedOrder.value = null
    },
    /** @param {string[]} ids @param {boolean} isSelected */
    select(ids, isSelected) {
      const next = new Set(selected.value)
      for (const id of ids) {
        if (isSelected) next.add(id)
        else next.delete(id)
      }
      selected.value = next
    },
    /** Selects every shown channel, or none of them when all are selected. */
    toggleAll() {
      const ids = selectable().map(entry => entry.key)
      const isSelected = ids.every(id => selected.value.has(id))
      this.select(ids, !isSelected)
    },
    clearSelection,
    /** @returns {import('../actions/effects.js').Effect | null} */
    unsubscribeSelected() {
      const ids = [...selected.value]
      if (ids.length === 0) return null
      const shown = new Set(shownEntries.value.map(entry => entry.key))
      const hidden = ids.filter(id => !shown.has(id)).length
      return ask({
        title: t('Channel.Unsubscribe'),
        message: [
          t('Channels.Unsubscribe Selected Prompt', { count: ids.length }, ids.length),
          ...(hidden > 0 ? [t('Channels.Selected Channels Hidden', { count: hidden }, hidden)] : []),
        ].join('\n'),
        confirm: t('Channel.Unsubscribe'),
        icon: 'trash',
        destructive: true,
        method: 'subscription.unsubscribeAll',
        input: { ids },
      })
    },
  }
}
