// @ts-check
// Home: rows of what the user can continue with, and the recommendations.
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import store from '../../renderer/store/index'
import { moveItemToRenderedOrder } from '../../orderedItems'
import { useSubscriptionChannelUpdates } from '../../renderer/composables/useSubscriptionChannelUpdates'
import { formatWatchDuration } from '../../renderer/helpers/digitalWellbeing'
import { downloadActivityText } from '../../renderer/helpers/downloadActivity'
import { getExternalMediaHistoryId } from '../../renderer/helpers/externalMediaHistory'
import { getRecentDownloads, HOME_FEED_SECTION_IDS, normalizeHomeSectionLayout } from '../../renderer/helpers/homeSections'
import { liveReminder, supportsLiveReminders } from '../../renderer/helpers/liveReminders'
import { getNewSubscriptionFeedSourcesKey, SUBSCRIPTION_FEED_CATEGORIES } from '../../renderer/helpers/newSubscriptionFeed'
import { getNewSubscriptionFeedOptions, useHomeNewSubscriptionEntries } from '../../renderer/helpers/sharedNewSubscriptionFeed'
import { queueItemListData } from '../../renderer/helpers/videoBadge'
import { currentWeekWatchSeconds, toDateKey } from '../../renderer/helpers/watchStatsPeriods'
import { isSignedInToYouTube } from '../../renderer/helpers/youtube-account-state'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import { openPage, openSettings } from '../actions/effects.js'
import { now } from '../format/clock.js'
import { iconName } from '../format/icons.js'
import { formatEntry, playlistOf } from '../format/items.js'
import { routeText } from '../format/routes.js'
import { dateTimeText, t } from '../format/text.js'
import { createList, findEntry, listInfo } from '../lists.js'
import { createRecommendations, createYouTubeRecommendations } from './homeRecommendations.js'

/** @type {Record<string, { label: () => string, icon: any, route?: string }>} */
const SECTIONS = {
  continueWatching: { label: () => t('Home Page.Continue watching'), icon: ['fas', 'clock-rotate-left'], route: '/history' },
  recommendations: { label: () => t('Home Page.Recommended for you'), icon: ['fas', 'thumbs-up'] },
  youtubeRecommendations: { label: () => t('YouTube Account.Recommendations'), icon: ['fab', 'youtube'] },
  newSinceLastVisit: { label: () => t('Home Page.New since last visit'), icon: ['fas', 'fire'], route: '/subscriptions?tab=new' },
  watchQueue: { label: () => t('Home Page.Watch queue'), icon: ['fas', 'bars-progress'] },
  playlists: { label: () => t('Home Page.Recent playlists'), icon: ['far', 'bookmark'], route: '/userplaylists' },
  recentDownloads: { label: () => t('Home Page.Recent downloads'), icon: ['fas', 'download'] },
  reminders: { label: () => t('Home Page.Upcoming reminders'), icon: ['fas', 'clock'] },
  watchStats: { label: () => t('Home Page.Watch statistics'), icon: ['fas', 'chart-line'], route: '/stats' },
}

/** @param {string} category */
function categoryLabel(category) {
  switch (category) {
    case 'shorts': return { text: t('Global.Shorts'), icon: 'clapperboard' }
    case 'live': return { text: t('Global.Live'), icon: 'tower-broadcast' }
    case 'posts': return { text: t('Global.Posts'), icon: 'message' }
    default: return { text: t('Global.Videos'), icon: 'video' }
  }
}

/** @param {any} download */
function downloadStatusText(download) {
  // A row shows no progress, so transfers keep the short status.
  const activity = download.status === 'downloading' ? '' : downloadActivityText(download, t)
  if (activity !== '') return activity
  switch (download.status) {
    case 'queued': return t('Downloads.Queued')
    case 'paused': return t('Downloads.Paused')
    case 'pausing': return t('Downloads.Pausing')
    case 'preparing': return t('Downloads.Preparing')
    case 'downloading': return t('Downloads.Downloading')
    case 'processing': return t('Downloads.Processing')
    default: return t('Downloads.Download Complete')
  }
}

/** The page that plays a download, or null when no file of it can play. @param {any} download */
function downloadRoute(download) {
  const firstFile = download.files?.find((/** @type {any} */ file) => file.available !== false)
  if (!['video', 'audio'].includes(download.mode) || firstFile?.videoId == null) return null
  /** @type {Record<string, string>} */
  const query = { downloadId: String(download.id) }
  if (download.playlistId) {
    query.playlistId = download.playlistId
  } else if (download.playlistKey) {
    query.playlistId = download.playlistKey
    query.playlistType = 'user'
  }
  return { path: `/watch/${firstFile.videoId}`, query }
}

/**
 * The new entries of all feeds. While a refresh runs, only finished channels
 * update them, so that not every response rebuilds the row.
 */
function useNewEntries() {
  const live = useHomeNewSubscriptionEntries()
  /** @type {import('vue').ShallowRef<any[] | null>} */
  const snapshot = shallowRef(null)
  const update = () => { if (snapshot.value !== null) snapshot.value = live.value }
  watch(() => store.getters.getSubscriptionFeedRefreshInProgress || store.getters.getSubscriptionFeedImportTab !== null,
    active => { snapshot.value = active ? live.value : null }, { immediate: true, flush: 'sync' })
  for (const category of /** @type {readonly import('./subscriptionFeed.js').FeedCategory[]} */ (SUBSCRIPTION_FEED_CATEGORIES)) useSubscriptionChannelUpdates(category, update, () => true)
  // The user's own changes show at once, also during a refresh.
  watch([
    () => getNewSubscriptionFeedOptions(store.getters.getActiveProfile.subscriptions),
    () => getNewSubscriptionFeedSourcesKey(store.getters),
    () => store.getters.getSubscriptionSeenVideos,
    () => store.getters.getSubscriptionSeenPosts,
    () => store.state.history.historyEntriesRevision,
    () => store.getters.getShowNewSubscriptionFeed,
  ], update)
  return computed(() => snapshot.value ?? live.value)
}

/** @param {() => boolean} visible */
function useReminders(visible) {
  const reminders = shallowRef(/** @type {any[]} */ ([]))
  let generation = 0
  const load = async () => {
    const current = ++generation
    try {
      const records = await liveReminder.list()
      if (current === generation) reminders.value = records
    } catch (error) {
      console.warn('Could not load live reminders', error)
    }
  }
  /** @type {(() => void) | null} */
  let stop = null
  const end = () => {
    stop?.()
    stop = null
    generation++
  }
  watch(visible, isVisible => {
    end()
    if (!supportsLiveReminders || !isVisible) {
      reminders.value = []
      return
    }
    load()
    stop = liveReminder.onUpdated(load)
  }, { immediate: true })
  onScopeDispose(end)
  return reminders
}

/** @param {{ tab?: string, incognito?: boolean }} input @param {{ id: string }} page */
export function createHomePage(input, page) {
  const { getters } = store
  const params = shallowRef(input)
  const isIncognito = () => params.value.incognito === true

  const layout = computed(() => normalizeHomeSectionLayout(getters.getHomeSectionLayout))
  /** @param {string} id */
  const isSupported = id => {
    switch (id) {
      case 'recentDownloads': return supportsYtDlp
      case 'reminders': return supportsLiveReminders && getters.getNotificationMode !== 'off'
      case 'youtubeRecommendations': return isSignedInToYouTube(getters)
      default: return true
    }
  }
  const configurable = computed(() => layout.value.filter(section => isSupported(section.id)))
  const visible = computed(() => {
    const sections = configurable.value.filter(section => section.visible)
    // A feed that is the only section fills the overview, so it needs no tab.
    return sections.length === 1 && HOME_FEED_SECTION_IDS.includes(sections[0].id)
      ? [{ ...sections[0], full: true }]
      : sections
  })
  /** @param {string} id */
  const isVisible = id => visible.value.some(section => section.id === id)
  const showsRecommendations = computed(() => isVisible('recommendations'))
  const showsYouTubeRecommendations = computed(() => isVisible('youtubeRecommendations'))
  const recommendations = createRecommendations(page.id, showsRecommendations, isIncognito)
  const youTube = createYouTubeRecommendations(page.id, showsYouTubeRecommendations, isIncognito)

  const newEntries = useNewEntries()
  const reminders = useReminders(() => isVisible('reminders'))
  const playlists = computed(() => getters.getAllPlaylists
    .filter((/** @type {any} */ playlist) => playlist.videos.length > 0 || !['favorites', 'watchLater'].includes(playlist._id))
    .toSorted((/** @type {any} */ a, /** @type {any} */ b) => {
      const time = (/** @type {any} */ playlist) => playlist.lastPlayedAt ?? playlist.lastUpdatedAt ?? playlist.createdAt ?? 0
      return time(b) - time(a)
    }))

  /** @param {string} id @param {Omit<import('../lists.js').ListOptions, 'context'> & { context?: any }} options */
  const row = (id, options) => createList(`${page.id}/${id}`, { filter: false, ...options, context: () => ({ page: 'home', incognito: isIncognito(), ...options.context }) })
  /** @type {Record<string, import('../lists.js').List>} */
  const rows = {
    continueWatching: row('continueWatching', { items: () => getters.getContinueWatchingHistory(), key: video => video.videoId, context: { lastViewedPlaylist: true } }),
    newSinceLastVisit: row('newSinceLastVisit', {
      items: () => newEntries.value.map(({ category, entry }) => ({
        ...entry,
        type: category === 'posts' ? 'community' : 'video',
        ...(category === 'shorts' ? { isShort: true } : {}),
        feedCategory: category,
      })),
      key: entry => entry.videoId ?? entry.postId,
      context: { page: 'subscriptions', channelsHidden: false, videosHidden: true, canHideVideo: true, newFeed: true },
      format(entry, context, extra) {
        const item = formatEntry(entry, context, extra)
        return item && { ...item, title: entry.title ?? entry.postText ?? t('Global.Posts'), contentType: categoryLabel(entry.feedCategory) }
      },
    }),
    // The queue keeps items of other sites, which open their own page.
    watchQueue: row('watchQueue', { items: () => getters.getWatchQueue.map(queueItemListData), key: video => video.queueItemId }),
    playlists: row('playlists', { items: () => playlists.value, key: playlist => playlist._id }),
    recentDownloads: row('recentDownloads', {
      items: () => getRecentDownloads(getters.getYtDlpDownloads),
      key: download => String(download.id),
      details: false,
      format: (download, _context, { key }) => {
        const route = downloadRoute(download)
        return { key, type: 'activity', title: download.title, description: downloadStatusText(download), icon: 'download', route: route ? routeText(route) : undefined }
      },
    }),
    reminders: row('reminders', {
      items: () => reminders.value,
      key: reminder => reminder.videoId,
      details: false,
      format: (reminder, _context, { key }) => ({
        key,
        type: 'activity',
        title: reminder.notificationBody,
        description: dateTimeText(reminder.startTimestamp),
        icon: 'clock',
        route: `/watch/${reminder.videoId}`,
      }),
    }),
  }

  const hasWatchStats = () => getters.getRememberHistory && getters.getEnableWatchStats &&
    Object.values(getters.getWatchSecondsByDate).some(seconds => /** @type {number} */ (seconds) > 0)

  /** @param {string} id */
  function hasContent(id) {
    switch (id) {
      case 'recommendations':
      case 'youtubeRecommendations': return true
      case 'watchStats': return hasWatchStats()
      case 'newSinceLastVisit': return getters.getShowNewSubscriptionFeed && rows[id].entries.value.length > 0
      default: return rows[id].entries.value.length > 0
    }
  }

  const tabs = computed(() => {
    const feeds = HOME_FEED_SECTION_IDS.filter(id => visible.value.some(section => section.id === id && !section.full) &&
      (id !== 'recommendations' || (recommendations.enabled.value && recommendations.hasHistory.value)))
    return ['overview', ...feeds]
  })
  const tab = computed(() => tabs.value.includes(params.value.tab ?? '') ? /** @type {string} */ (params.value.tab) : 'overview')

  /** @param {{ id: string, full?: boolean }} section */
  function sectionState({ id, full = false }) {
    const { label, icon, route } = SECTIONS[id]
    const isFeed = HOME_FEED_SECTION_IDS.includes(id)
    return {
      id,
      label: label(),
      icon: iconName(icon),
      route,
      full,
      // The feed has a tab of its own, which its row leads to.
      hasTab: isFeed && tabs.value.includes(id),
      list: isFeed ? undefined : listInfo(rows[id]),
      recommendations: id === 'recommendations' ? recommendations.state() : undefined,
      youTube: id === 'youtubeRecommendations' ? youTube.state() : undefined,
      stats: id === 'watchStats' ? watchStats() : undefined,
    }
  }

  function watchStats() {
    const seconds = getters.getWatchSecondsByDate
    const today = new Date(now.value)
    return [
      { label: t('Stats.Today'), value: formatWatchDuration(t, seconds[toDateKey(today)] ?? 0) },
      { label: t('Stats.This week'), value: formatWatchDuration(t, currentWeekWatchSeconds(seconds, Number(getters.getStatsWeekStartsOn), today)) },
    ]
  }

  /** @param {{ id: string, visible: boolean, full?: true }[]} sections */
  const saveLayout = sections => store.dispatch('updateHomeSectionLayout', sections)

  return {
    /** @param {{ tab?: string, incognito?: boolean }} next */
    update(next) { params.value = next },
    recommendations,
    youTube,
    state() {
      const overview = tab.value === 'overview'
      const shown = visible.value.filter(section => hasContent(section.id))
      const last = shown.at(-1)?.id
      const allHidden = visible.value.length === 0
      const hasActivity = shown.some(section => section.id !== 'recommendations' || recommendations.list.entries.value.length > 0)
      return {
        tabs: tabs.value.map(id => ({ id, label: id === 'overview' ? t('Home Page.Overview') : SECTIONS[id].label(), icon: iconName(id === 'overview' ? ['fas', 'house'] : SECTIONS[id].icon) })),
        tab: tab.value,
        sections: (overview ? shown : [{ id: tab.value, full: true }]).map(section => ({
          ...sectionState(section),
          // Loading more on its own would keep the sections below out of reach.
          loadsMore: section.full === true && (!overview || section.id === last),
        })),
        /** Hiding every section makes Home a blank start page. */
        blank: allHidden,
        empty: !overview || allHidden || hasActivity
          ? null
          : {
              icon: 'clapperboard',
              message: t('Home Page.Nothing here yet'),
              description: t('Home Page.Empty description'),
              // A remote can't reach the header's search, nor easily the settings.
              canSearch: getters.getTvLayout && !getters.getHideSearchBar,
              canImport: getters.getTvLayout,
            },
        customize: configurable.value.map(section => ({
          id: section.id,
          label: SECTIONS[section.id].label(),
          icon: iconName(SECTIONS[section.id].icon),
          visible: section.visible,
          full: visible.value.some(shownSection => shownSection.id === section.id && shownSection.full === true),
          // Home shows only this section, which then always shows in full.
          fullLocked: visible.value.length === 1,
          canBeFull: HOME_FEED_SECTION_IDS.includes(section.id),
        })),
      }
    },
    /** @param {string} id @param {{ visible?: boolean, full?: boolean }} change */
    async setSection(id, change) {
      await saveLayout(layout.value.map(section => {
        if (section.id !== id) return section
        const { full: wasFull, ...rest } = section
        const full = change.full ?? wasFull
        return { ...rest, visible: change.visible ?? section.visible, ...(full ? { full: /** @type {const} */ (true) } : {}) }
      }))
    },
    /** @param {string} id @param {string[]} order the sections as the list shows them after the move */
    async moveSection(id, order) {
      const reordered = moveItemToRenderedOrder(layout.value, section => section.id, id, order)
      if (reordered !== layout.value) await saveLayout(reordered)
    },
    /**
     * What tapping an entry of a row does besides opening it.
     * @param {string} section @param {string} key
     * @returns {import('../actions/effects.js').Effect | null}
     */
    open(section, key) {
      const listId = `${page.id}/${section}`
      const found = findEntry({ list: listId, key })
      if (!found) return null
      const list = found.list
      const item = /** @type {any} */ (list.options.format
        ? list.options.format(found.data, found.context, { key, index: found.index, count: found.count })
        : formatEntry(found.data, found.context, { key, index: found.index, count: found.count }))
      if (section === 'recommendations') recommendations.clicked(key)
      if (section === 'watchQueue') {
        store.commit('removeVideoFromWatchQueue', found.data.queueItemId)
        store.commit('setPlayedQueueVideo', found.data)
      }
      if (section === 'continueWatching') {
        const playlist = playlistOf(found.data, found.context)
        // A video that a tab already plays continues there, unless it was last played from a playlist that the tab does not have.
        const tabWithVideo = getters.getTabsEnabled && getters.getTabs.find((/** @type {any} */ candidate) => candidate.isActivatable &&
          (!playlist || candidate.route.query?.playlistId === playlist.id) &&
          (candidate.route.path === `/watch/${found.data.videoId}` ||
            (candidate.route.path === '/external-media' && getExternalMediaHistoryId(candidate.route.query?.url) === found.data.videoId)))
        if (tabWithVideo) return { type: 'tab', id: tabWithVideo.id }
      }
      if (section === 'recentDownloads' && !item?.route) return openSettings('downloads')
      return item?.route ? openPage(item.route, { title: item.title, thumbnail: item.thumbnail ?? null }) : null
    },
  }
}
