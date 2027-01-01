// @ts-check
// The menus of list entries. The core decides what applies to an entry and runs
// what the user picks, as most conditions and effects are in its store.
import store from '../../renderer/store/index'
import { usesInvidiousInstance } from '../../apiBackends'
import { removeTrackingParameters } from '../../trackingParameters'
import { getChannelLinkDetails, getChannelLinkMenuItems, openPlatformChannelWebsite } from '../../renderer/helpers/channel-context-menu'
import { isExternalMediaHistoryId, externalMediaHistoryItem, getExternalMediaHistoryId } from '../../renderer/helpers/externalMediaHistory'
import { getGroupIconProp } from '../../renderer/helpers/groups.js'
import { isPlatformChannelHidden, setChannelTagHidden, setPlatformChannelHidden } from '../../renderer/helpers/hiddenPlatformChannels.js'
import { hideVideo, unhideVideo } from '../../renderer/helpers/hiddenVideos'
import { supportsLiveReminders } from '../../renderer/helpers/liveReminders'
import { resolveMobileContextLinkCopyUrl } from '../../renderer/helpers/mobileLinkActions'
import { openElsewhereMenuItems } from '../../renderer/helpers/openElsewhereMenuItems'
import { playlistGroupKey } from '../../renderer/helpers/playlist-groups.js'
import { setRssFeedItemsSeen } from '../../renderer/helpers/rssFeeds'
import { getYoutubeVideoShareUrl } from '../../renderer/helpers/share'
import { getDeviceMenuItem } from '../../renderer/helpers/tab-device-menu'
import { downloadRemovalQuestion } from '../../renderer/helpers/downloadRemoval'
import { downloadMenuItem } from '../../renderer/helpers/templateDownloads'
import { saveThumbnailManually, supportsThumbnailSaving } from '../../renderer/helpers/thumbnailSaving'
import { getVideoBadgeState } from '../../renderer/helpers/videoBadge.js'
import { downloadSwipeAction, findSwipeDownload, queueSwipeAction } from '../../renderer/helpers/videoSwipeActions'
import { ytDlp } from '../../renderer/helpers/ytDlp'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import i18n from '../../renderer/i18n/index'
import { findPlatformMetadata, getPlatformChannelRoute, getPlatformPlaylistRoute, PLATFORM_ICONS } from '../../platforms/routes.js'
import { copyToClipboard } from './toasts.js'
import { channelAvatars, deArrowOriginals } from '../format/details.js'
import { unwrapEntry } from '../format/filters.js'
import { iconName } from '../format/icons.js'
import {
  compact,
  isMediaUpcoming,
  isNewInFeed,
  isUpcoming,
  isUserPlaylist,
  mediaRoute,
  playlistDetails,
  playlistOf,
  playlistRoute,
  videoLength,
  videoRoute,
  videoThumbnail,
  videoTitle,
} from '../format/items.js'
import { isNewPost } from '../format/posts.js'
import { routeText } from '../format/routes.js'
import { t } from '../format/text.js'
import { findEntry } from '../lists.js'
import { share } from '../platform/share.js'
import { linkApi } from '../shell/links.js'
import { searchPage } from '../shell/search.js'
import { ask, openLink, openPage, openSheet } from './effects.js'
import { hideFeedTypeItem } from './feedTypes.js'
import { removeSavedPlaylist, setPlaylistInGroup, setPlaylistPinned, setQuickBookmarkTarget } from './playlists.js'
import { hasReminder, toggleReminder } from './reminders.js'
import {
  addToQueue,
  isWatched,
  markMediaWatched,
  markVideoWatched,
  mediaAvatar,
  mediaPlaylistEntry,
  mediaQueueVideo,
  playlistEntry,
  queuedFrom,
  quickBookmark,
  removeFromHistory,
  toastImage,
  toggleQuickBookmark,
  unmarkWatched,
  videoNames,
} from './videos.js'

/** @typedef {import('../format/context.js').ItemContext} ItemContext */
/** @typedef {import('./effects.js').Effect} Effect */

/**
 * @typedef {object} MenuItem
 * @property {string} [label]
 * @property {any} [icon]
 * @property {any} [fallbackIcon]
 * @property {string} [type] `separator`
 * @property {string} [id] names it for swipes
 * @property {string} [actionId]
 * @property {string} [shortLabel]
 * @property {boolean} [quickAction]
 * @property {boolean} [pressed]
 * @property {boolean} [checked]
 * @property {boolean} [enabled]
 * @property {boolean} [destructive]
 * @property {boolean} [undo]
 * @property {boolean} [focus] a remote selects it first
 * @property {MenuItem[]} [submenu]
 * @property {() => any} [run]
 *
 * @typedef {{ title: string, thumbnail?: string | null, actions: MenuItem[], items: MenuItem[] }} Menu
 */

const SEPARATOR = Object.freeze({ type: 'separator' })
const localeRef = /** @type {any} */ (i18n.global.locale)

/**
 * The entries that open a page elsewhere.
 * @param {any} route
 * @param {{ title: string, avatar?: string | null, thumbnail?: string | null, opened?: () => void }} page
 * @returns {MenuItem[]}
 */
function openItems(route, { opened, ...page }) {
  return openElsewhereMenuItems(t, (/** @type {{ incognito?: boolean, makeActive?: boolean }} */ { incognito, makeActive }) => {
    if (!incognito) opened?.()
    return openPage(route, { newTab: true, ...page, ...(incognito ? { incognito } : { background: makeActive === false }) })
  })
}

/** @param {any} route @param {{ title: string, avatar?: string | null, thumbnail?: string | null, opened?: () => void }} page @returns {MenuItem[]} */
function backgroundTabItem(route, { opened, ...page }) {
  // Unless "Open in a New Tab" already opens tabs in the background.
  if (store.getters.getOpenNewTabsInBackground || !store.getters.getTabsEnabled) return []
  return [{
    label: t('Context Menu.Open in a Background Tab'),
    shortLabel: t('Context Menu.Background Tab'),
    icon: ['fas', 'clone'],
    run: () => {
      opened?.()
      return openPage(route, { newTab: true, background: true, ...page })
    },
  }]
}

/** @param {any} entry the playlist entry @param {string | null} image @returns {MenuItem[]} */
function savingItems(entry, image) {
  const { getters } = store
  if (getters.getHidePlaylists || !entry) return []
  /** @type {MenuItem[]} */
  const items = [{
    id: 'addToPlaylist',
    label: t('User Playlists.Add to Playlist'),
    shortLabel: t('User Playlists.Save'),
    icon: ['fac', getters.getPlaylistVideoCounts.has(entry.videoId) ? 'playlist-check' : 'playlist-add'],
    run: () => openSheet('saveToPlaylist', { video: entry }),
  }]
  const bookmark = quickBookmark(entry)
  if (bookmark) {
    const { playlistName } = bookmark.playlist
    items.push({
      id: 'quickBookmark',
      label: bookmark.saved ? t('User Playlists.Remove from Favorites', { playlistName }) : t('User Playlists.Add to Favorites', { playlistName }),
      shortLabel: playlistName,
      icon: bookmark.icon,
      pressed: bookmark.saved,
      focus: true,
      run: () => toggleQuickBookmark(entry, image),
    })
  }
  return items
}

/**
 * The entries of a user playlist's rows.
 * @param {any} data
 * @param {ItemContext} context
 * @param {{ index: number, count: number }} place
 */
function playlistRowItems(data, context, { index, count }) {
  const { playlist } = context
  if (playlist?.type !== 'user') return { actions: [], items: [], remove: null }
  const canMoveUp = playlist.canReorder === true && index > 0
  const canMoveDown = playlist.canReorder === true && index < count - 1
  const move = (/** @type {'up' | 'down' | 'top' | 'bottom'} */ to) => () => { playlist.move?.(data, to) }
  /** @type {MenuItem | null} */
  const remove = playlist.canRemove
    ? {
        id: 'removeFromPlaylist',
        label: t('User Playlists.Remove from Playlist'),
        shortLabel: t('User Playlists.Remove'),
        icon: ['fas', 'trash'],
        undo: true,
        run: () => { playlist.remove?.(data) },
      }
    : null
  return {
    actions: [
      ...(canMoveUp ? [{ id: 'moveUp', label: t('User Playlists.Move Video Up'), shortLabel: t('User Playlists.Move Up'), icon: ['fas', 'arrow-up'], run: move('up') }] : []),
      ...(canMoveDown ? [{ id: 'moveDown', label: t('User Playlists.Move Video Down'), shortLabel: t('User Playlists.Move Down'), icon: ['fas', 'arrow-down'], run: move('down') }] : []),
      ...(remove ? [remove] : []),
    ],
    items: [
      ...(canMoveUp ? [{ label: t('User Playlists.Move Video to the Top'), icon: ['fas', 'arrow-up'], run: move('top') }] : []),
      ...(canMoveDown ? [{ label: t('User Playlists.Move Video to the Bottom'), icon: ['fas', 'arrow-down'], run: move('bottom') }] : []),
    ],
    remove,
  }
}

/**
 * What leads the menu that a mouse opens in lists that ask for it. The sheet has these as buttons already.
 * @param {ItemContext} context @param {MenuItem[]} saving @param {MenuItem[]} actions @returns {MenuItem[]}
 */
function leadingRowActions({ playlist }, saving, actions) {
  return playlist?.type === 'user' && playlist.rowActions ? [...saving.filter(item => item.id === 'addToPlaylist'), ...actions] : []
}

/** One entry stays as it is, several share a submenu. @param {string} label @param {any} icon @param {MenuItem[]} items @returns {MenuItem[]} */
function grouped(label, icon, items) {
  return items.length > 1 ? [{ label, icon, submenu: items }] : items
}

/** @param {any} video @param {ItemContext} context @param {{ index: number, count: number }} place @returns {Menu} */
function videoMenu(video, context, place) {
  const { getters } = store
  const { videoId } = video
  const names = videoNames(video)
  const { title, authorId } = names
  const image = toastImage(video)
  const route = videoRoute(video, context)
  const page = { title: videoTitle(video), avatar: channelAvatars(video, authorId)[0], thumbnail: image }
  const badge = getVideoBadgeState(video)
  const upcoming = isUpcoming(video)
  const history = getters.getHistoryCacheById[videoId]
  const watched = isWatched(videoId)
  const length = videoLength(video)
  const canWatch = !badge.isLive && !upcoming
  const inSubscriptions = context.page === 'subscriptions'
  const isNew = isNewInFeed(video, context)
  const showsNew = getters.getShowNewSubscriptionFeedIndicators && isNew && !watched
  const playlist = playlistOf(video, context)
  const sharedPlaylistId = playlist && playlist.type !== 'user' && getters.getPlaylist(playlist.id) == null ? playlist.id : ''
  const invidious = usesInvidiousInstance(getters.getBackendPreference, getters.getBackendFallback)
  const instance = getters.getCurrentInvidiousInstanceUrl
  const row = playlistRowItems(video, context, place)
  const deArrow = getters.getDeArrowCache[videoId]
  const copied = { messageOnSuccess: t('Share.YouTube URL copied to clipboard') }
  const saving = savingItems(playlistEntry(video, context), image)
  const queueVideo = { ...video, ...queuedFrom(context.playlist, video.playlistItemId) }
  const devices = getDeviceMenuItem([{ videoId, title }], t)

  /** @type {MenuItem[]} */
  const items = [
    ...context.rowMenu?.(video) ?? [],
    ...leadingRowActions(context, saving, row.actions),
    SEPARATOR, ...openItems(route, page), SEPARATOR,
  ]
  if (!upcoming && video.isShort !== true) {
    items.push({ id: 'playInBackground', label: t('Video.Play in Background'), icon: ['fas', 'headphones'], run: () => openPage(route, { audioOnly: true, background: true, ...page }) })
  }
  // A remote reaches only the card, not its DeArrow button.
  if (getters.getTvLayout && (deArrow?.title || deArrow?.thumbnail || deArrowOriginals.has(videoId))) {
    const original = deArrowOriginals.has(videoId)
    items.push({
      label: original ? t('Video.DeArrow.Show Modified Details') : t('Video.DeArrow.Show Original Details'),
      icon: ['fas', original ? 'eye-slash' : 'eye'],
      run: () => { toggleDeArrow(videoId) },
    })
  }
  items.push(
    { id: 'playNext', label: t('Video.Play Next'), shortLabel: t('Video.Play Next'), icon: ['fas', 'play-next'], quickAction: true, run: () => addToQueue(queueVideo, true, image) },
    { id: 'addToQueue', label: t('Video.Add to Queue'), shortLabel: t('Video.Queue'), icon: ['fas', 'add-to-queue'], quickAction: true, run: () => addToQueue(queueVideo, false, image) },
    SEPARATOR
  )
  if (isNew && (context.newFeed || showsNew)) {
    items.push({ id: 'markSeen', label: t('Subscriptions.Mark As Seen'), icon: ['fas', 'check'], run: () => store.dispatch('markSubscriptionVideoAsSeen', videoId) })
  }
  if (inSubscriptions && typeof video.isNewInSubscriptionFeed === 'boolean' && !isNew) {
    items.push({ label: t('Subscriptions.Mark As Unseen'), icon: ['fas', 'eye-slash'], run: () => store.dispatch('markSubscriptionVideoAsUnseen', videoId) })
  }
  if (canWatch) {
    items.push({
      id: 'history',
      label: watched ? t('Video.Unmark As Watched') : t('Video.Mark As Watched'),
      icon: ['fas', watched ? 'eye-slash' : 'eye'],
      undo: watched,
      run: () => watched ? unmarkWatched(videoId, image) : markVideoWatched(video, context),
    })
    // A saved position within the last 2 seconds already counts as the end.
    if (Number.isFinite(length) && length > 0 && !(watched && history.watchProgress >= length - 2)) {
      items.push({ id: 'markAsFullySeen', label: t('Video.Mark As Fully Watched'), icon: ['fas', 'flag-checkered'], run: () => markVideoWatched(video, context, true) })
    }
  }
  if (history) items.push({ label: t('Video.Remove From History'), icon: ['fas', 'trash'], run: () => removeFromHistory(videoId, image) })
  if (supportsYtDlp && getters.getEnableDownloads && !badge.isUpcoming) {
    items.push(downloadMenuItem({
      label: t('Downloads.Download'),
      actionId: 'download',
      target: () => ({ videoId, title, thumbnail: videoThumbnail(video) ?? undefined }),
      customize: () => /** @type {any} */ (openSheet('download', { videoId, title, thumbnail: videoThumbnail(video) })),
      t,
      locale: localeRef,
    }))
  }
  if (supportsThumbnailSaving && getters.getEnableThumbnailSaving) {
    items.push({
      label: t('Video.Save Thumbnail'),
      icon: ['fas', 'file-image'],
      run: () => saveThumbnailManually({ videoId, title: videoTitle(video), channelName: names.author ?? undefined, published: video.published }, videoThumbnail(video)),
    })
  }
  if (getters.getBackendPreference === 'local' && !badge.isUpcoming && !badge.isLive && !badge.isStation && getters.getVideoCardAiSummaries.includes('menu')) {
    items.push({ label: t('Video.Show AI Summary'), icon: ['fas', 'robot'], run: () => openSheet('videoSummary', { videoId, title }) })
  }
  const hideType = hideFeedTypeItem(authorId, context.feedType, false)
  if (hideType) items.push(hideType)
  items.push(SEPARATOR, ...row.items, SEPARATOR)

  if (context.canHideVideo) {
    const hidden = getters.getVideosHiddenIds.has(videoId)
    items.push({
      label: hidden ? t('Video.Unhide Video') : t('Video.Hide Video'),
      icon: ['fas', hidden ? 'eye' : 'eye-slash'],
      run: () => hidden ? unhideVideo(videoId, t) : hideVideo({ videoId, title, author: names.author ?? '' }, t),
    })
  }
  if (authorId !== null && !inSubscriptions) {
    const hidden = getters.getChannelsHiddenNames.has(authorId)
    items.push({
      label: hidden ? t('Video.Unhide Channel') : t('Video.Hide Channel'),
      icon: ['fas', hidden ? 'user-check' : 'user-lock'],
      run: () => setChannelTagHidden({ name: authorId, preferredName: names.channelName }, !hidden, t),
    })
  }
  items.push(SEPARATOR, ...grouped(t('Share.Copy Link'), ['fas', 'link'], [
    { id: 'copyYoutube', label: t('Context Menu.Copy YouTube Link'), icon: ['fab', 'youtube'], run: async () => { await copyToClipboard(getYoutubeVideoShareUrl(videoId, sharedPlaylistId), copied) } },
    ...(sharedPlaylistId
      ? [{
          label: t('Context Menu.Copy {service} link without playlist', { service: 'YouTube' }),
          icon: ['fab', 'youtube'],
          run: async () => { await copyToClipboard(getYoutubeVideoShareUrl(videoId), copied) },
        }]
      : []),
    ...(invidious
      ? [
          { label: t('Context Menu.Copy Invidious Link'), icon: ['fas', 'link'], run: async () => { await copyToClipboard(invidiousUrl(instance, videoId, sharedPlaylistId)) } },
          ...(sharedPlaylistId
            ? [{
                label: t('Context Menu.Copy {service} link without playlist', { service: 'Invidious' }),
                icon: ['fas', 'link'],
                run: async () => { await copyToClipboard(invidiousUrl(instance, videoId, '')) },
              }]
            : []),
        ]
      : []),
  ]), ...grouped(t('Share.Open Link'), ['fas', 'up-right-from-square'], [
    {
      id: 'openYoutube',
      label: t('Video.Open in YouTube'),
      icon: ['fab', 'youtube'],
      run: () => openLink(`https://www.youtube.com/watch?v=${videoId}${sharedPlaylistId ? `&list=${sharedPlaylistId}` : ''}`),
    },
    ...(invidious ? [{ label: t('Video.Open in Invidious'), icon: ['fas', 'up-right-from-square'], run: () => openLink(invidiousUrl(instance, videoId, sharedPlaylistId)) }] : []),
    ...(authorId !== null ? [{ label: t('Video.Open Channel in YouTube'), icon: ['fab', 'youtube'], run: () => openLink(`https://youtube.com/channel/${authorId}`) }] : []),
    ...(authorId !== null && invidious ? [{ label: t('Video.Open Channel in Invidious'), icon: ['fas', 'up-right-from-square'], run: () => openLink(`${instance}/channel/${authorId}`) }] : []),
  ]), ...(devices ? [devices] : []), {
    id: 'share',
    label: t('Share.Share Link'),
    icon: ['fas', 'share-nodes'],
    run: async () => { await share.shareLink(getYoutubeVideoShareUrl(videoId, sharedPlaylistId)) },
  })

  /** @type {MenuItem[]} */
  const actions = [...backgroundTabItem(route, page), ...saving, ...row.actions]
  if (upcoming && supportsLiveReminders && getters.getNotificationMode !== 'off' && (video.premiereDate != null || video.premiereTimestamp > 0)) {
    const active = hasReminder(videoId)
    actions.push({ label: active ? t('Video.Notification on') : t('Video.Notify me'), icon: ['fas', 'calendar-days'], pressed: active, run: () => toggleReminder(video, title, image) })
  }
  return { title: videoTitle(video), thumbnail: image, actions, items }
}

/** @param {string} instance @param {string} videoId @param {string} playlistId */
function invidiousUrl(instance, videoId, playlistId) {
  return `${instance}/watch?v=${videoId}${playlistId ? `&list=${playlistId}` : ''}`
}

/** Shows the details of a card that DeArrow changed as they were, or the changed ones again. @param {string} videoId */
export function toggleDeArrow(videoId) {
  if (!deArrowOriginals.delete(videoId)) deArrowOriginals.add(videoId)
}

/**
 * @param {any} item
 * @param {any} data the entry of the list, which can be a saved video
 * @param {ItemContext} context
 * @param {{ index: number, count: number }} place
 * @returns {Menu}
 */
function mediaMenu(item, data, context, place) {
  const { getters } = store
  const historyId = getExternalMediaHistoryId(item.url)
  const platform = findPlatformMetadata(item.platform)
  const image = getters.getThumbnailPreference === 'hidden' ? null : item.thumbnail || null
  const avatar = mediaAvatar(item, context)
  const route = mediaRoute(item.url, data.playlistItemId, context)
  const setSeen = context.setSeen ?? setRssFeedItemsSeen
  const markSeen = () => { if (item.isNew === true) setSeen([item], true) }
  // Opening an item in an incognito tab leaves it new.
  const page = { title: item.title, avatar, thumbnail: image, opened: context.incognito ? undefined : markSeen }
  const history = historyId === null ? undefined : getters.getHistoryCacheById[historyId]
  const watched = !item.isLive && isWatched(historyId)
  const row = playlistRowItems(data, context, place)
  const saving = savingItems(mediaPlaylistEntry(item, avatar), image)
  const queueVideo = supportsYtDlp && historyId !== null ? { ...mediaQueueVideo(item), ...queuedFrom(context.playlist, data.playlistItemId) } : null

  /** @type {MenuItem[]} */
  const items = [
    ...context.rowMenu?.(data) ?? [],
    ...leadingRowActions(context, saving, row.actions),
    SEPARATOR, ...openItems(route, page), SEPARATOR,
  ]
  if (queueVideo) {
    items.push(
      { id: 'playNext', label: t('Video.Play Next'), icon: ['fas', 'play-next'], quickAction: true, run: () => addToQueue(queueVideo, true, image) },
      { id: 'addToQueue', label: t('Video.Add to Queue'), shortLabel: t('Video.Queue'), icon: ['fas', 'add-to-queue'], quickAction: true, run: () => addToQueue(queueVideo, false, image) },
      SEPARATOR
    )
  }
  const markWatched = (/** @type {boolean} */ fully) => async () => {
    if (await markMediaWatched(item, fully, avatar)) markSeen()
  }
  const upcoming = isMediaUpcoming(item)
  if (!item.isLive && !upcoming && historyId !== null) {
    items.push({
      id: 'history',
      label: watched ? t('Video.Unmark As Watched') : t('Video.Mark As Watched'),
      icon: ['fas', watched ? 'eye-slash' : 'eye'],
      undo: watched,
      run: watched ? () => unmarkWatched(historyId, image) : markWatched(false),
    })
    const position = history && Number.isFinite(history.watchProgress) ? history.watchProgress : 0
    const length = history?.lengthSeconds > 0 ? history.lengthSeconds : item.duration
    // Without a length, it only clears the saved position.
    if (length > 0 ? !(watched && position >= length - 2) : position > 0) {
      items.push({ id: 'markAsFullySeen', label: t('Video.Mark As Fully Watched'), icon: ['fas', 'flag-checkered'], run: markWatched(true) })
    }
  }
  const showsNew = getters.getShowNewSubscriptionFeedIndicators && item.isNew === true && !context.newFeed && !watched
  const canChangeSeen = context.page === 'subscriptions' && context.seenActions !== false
  if (canChangeSeen && item.isNew === true && (context.newFeed || showsNew)) {
    items.push({ id: 'markSeen', label: t('Subscriptions.Mark As Seen'), icon: ['fas', 'check'], run: markSeen })
  }
  // Items that aren't new can come back to the New feed, and so can new ones that it leaves out as watched.
  if (canChangeSeen && !context.newFeed && (item.isNew !== true || watched)) {
    items.push({
      label: t('Subscriptions.Mark As Unseen'),
      icon: ['fas', 'eye-slash'],
      run: () => {
        if (watched) store.dispatch('updateHistory', { ...history, isWatched: false })
        setSeen([item], false)
      },
    })
  }
  if (history && historyId !== null) items.push({ label: t('Video.Remove From History'), icon: ['fas', 'trash'], run: () => removeFromHistory(historyId, image) })
  if (supportsYtDlp && getters.getEnableDownloads && !upcoming) {
    const target = { externalUrl: item.url, title: item.title, thumbnail: image ?? undefined }
    items.push(downloadMenuItem({
      label: t('Downloads.Download'),
      actionId: 'download',
      target: () => target,
      customize: () => /** @type {any} */ (openSheet('download', target)),
      t,
      locale: localeRef,
    }))
  }
  // The native client only loads images over HTTPS.
  if (supportsThumbnailSaving && getters.getEnableThumbnailSaving && historyId !== null && /^https:\/\//i.test(item.thumbnail)) {
    items.push({
      label: t('Video.Save Thumbnail'),
      icon: ['fas', 'file-image'],
      run: () => saveThumbnailManually({ videoId: historyId, title: item.title, channelName: item.author, published: item.published ?? undefined }, item.thumbnail),
    })
  }
  const devices = historyId === null ? null : getDeviceMenuItem([{ videoId: historyId, title: item.title }], t)
  items.push(SEPARATOR, ...row.items, SEPARATOR, ...linkItems(item.url, platform, devices), SEPARATOR)
  if (platform && item.channelId) {
    items.push({
      label: t('Platforms.Open Channel', { platform: platform.name }),
      icon: PLATFORM_ICONS[platform.id],
      run: () => openPlatformChannelWebsite(platform.id, item.channelId, t),
    })
  }
  items.push(SEPARATOR)
  // Every broadcast of a channel shares its address, so live streams can't be hidden.
  if (context.canHideVideo && !item.isLive && historyId !== null) {
    const hidden = getters.getVideosHiddenIds.has(historyId)
    items.push({
      label: hidden ? t('Video.Unhide Video') : t('Video.Hide Video'),
      icon: ['fas', hidden ? 'eye' : 'eye-slash'],
      run: () => hidden ? unhideVideo(historyId, t) : hideVideo({ videoId: historyId, title: item.title, author: item.author ?? '' }, t),
    })
  }
  if (platform && item.channelId && context.page !== 'subscriptions') {
    const channel = { platform: platform.id, id: item.channelId, name: item.author, avatar }
    const hidden = isPlatformChannelHidden(channel.platform, channel.id)
    items.push({
      label: hidden ? t('Video.Unhide Channel') : t('Video.Hide Channel'),
      icon: ['fas', hidden ? 'user-check' : 'user-lock'],
      run: () => setPlatformChannelHidden(channel, !hidden, t),
    })
  }
  return {
    title: item.title,
    thumbnail: image,
    actions: [...backgroundTabItem(route, page), ...saving, ...row.actions],
    items,
  }
}

/** @param {string} url @param {{ id: string, name: string } | null} platform @param {MenuItem | null} [devices] @returns {MenuItem[]} */
function linkItems(url, platform, devices) {
  url = removeTrackingParameters(url)
  return [
    { id: 'copyYoutube', label: t('Share.Copy Link'), icon: ['fas', 'link'], run: async () => { await copyToClipboard(url) } },
    {
      id: 'openYoutube',
      label: platform ? t('Platforms.Open Website', { platform: platform.name }) : t('Share.Open Link'),
      icon: platform ? PLATFORM_ICONS[platform.id] : ['fas', 'up-right-from-square'],
      run: () => openLink(url),
    },
    ...(devices ? [devices] : []),
    { id: 'share', label: t('Share.Share Link'), icon: ['fas', 'share-nodes'], run: async () => { await share.shareLink(url) } },
  ]
}

/** @param {any} playlist @param {ItemContext} context @returns {Menu} */
function playlistMenu(playlist, context) {
  const { getters } = store
  const user = isUserPlaylist(playlist)
  const { id, title, videoThumbnail: thumbnail, videoCount } = playlistDetails(playlist)
  const items = [...openItems(playlistRoute(playlist, context), { title }), SEPARATOR]
  const videoIds = user
    ? playlist.videos.filter((/** @type {any} */ video) => !isExternalMediaHistoryId(video.videoId)).map((/** @type {any} */ video) => video.videoId)
    : []
  const downloadCount = user ? videoIds.length : videoCount
  if (supportsYtDlp && getters.getEnableDownloads && downloadCount > 0) {
    const target = { playlistId: user ? '' : id, playlistKey: id, videoIds, isPlaylist: true, videoCount: downloadCount, title, thumbnail: thumbnail ?? undefined }
    items.push(downloadMenuItem({
      label: t('Downloads.Download Playlist'),
      target: () => target,
      customize: () => /** @type {any} */ (openSheet('download', target)),
      t,
      locale: localeRef,
    }))
  }
  if (user || playlist.isPlaylistBookmark === true) {
    const pinned = getters.getPinnedPlaylistIds.includes(id)
    items.push({
      label: pinned ? t('User Playlists.Unpin from Navigation') : t('User Playlists.Pin to Navigation'),
      icon: ['fas', pinned ? 'thumbtack-slash' : 'thumbtack'],
      run: () => setPlaylistPinned(id, 'navigation', !pinned),
    })
  }
  if (context.playlistsPage) {
    const pinned = getters.getUserPlaylistsPinnedIds.includes(id)
    items.push({
      label: pinned ? t('User Playlists.Unpin from Top of Playlists') : t('User Playlists.Pin to Top of Playlists'),
      icon: ['fas', 'arrow-up-to-line'],
      run: () => setPlaylistPinned(id, 'top', !pinned),
    }, playlistGroupsItem(playlistGroupKey(playlist)))
  }
  if (user) {
    const isTarget = getters.getActiveQuickBookmarkTargetPlaylistId === id
    items.push({
      label: isTarget ? t('User Playlists.Quick Bookmark Enabled') : t('User Playlists.Enable Quick Bookmark With This Playlist'),
      icon: isTarget ? getters.getQuickBookmarkIcon : ['far', 'bookmark'],
      enabled: !isTarget,
      run: () => { setQuickBookmarkTarget(id) },
    })
  }
  if (playlist.isPlaylistBookmark === true) {
    items.push({ label: t('User Playlists.Remove Saved Playlist'), icon: ['fas', 'bookmark'], run: () => removeSavedPlaylist(id) })
  }
  // Playlists here link to YouTube when synced with or copied from a playlist there.
  const youTubeId = user ? playlist.youTube?.playlistId ?? playlist.sourcePlaylistId : id
  if (youTubeId) {
    items.push({
      label: t('Context Menu.Copy YouTube Link'),
      icon: ['fab', 'youtube'],
      run: async () => { await copyToClipboard(`https://www.youtube.com/playlist?list=${encodeURIComponent(youTubeId)}`) },
    })
  }
  return { title, thumbnail, actions: [], items }
}

/** @param {string} key @returns {MenuItem} */
function playlistGroupsItem(key) {
  const groups = store.getters.getPlaylistGroupList
  return {
    label: t('Subscription Groups.Groups'),
    icon: ['fas', 'folder-open'],
    submenu: [
      ...groups.map((/** @type {any} */ group) => {
        const included = group.playlistIds.includes(key)
        return {
          label: group.name,
          icon: getGroupIconProp(group.icon) ?? ['fas', 'folder-open'],
          checked: included,
          run: () => setPlaylistInGroup(group.id, key, !included),
        }
      }),
      ...(groups.length > 0 ? [SEPARATOR] : []),
      { label: t('Subscription Groups.New Group'), icon: ['fas', 'plus'], run: () => openSheet('groupEditor', { kind: 'playlist', memberIds: [key] }) },
    ],
  }
}

/** @param {any} post @param {ItemContext} context @returns {Menu} */
function postMenu(post, context) {
  const isNew = isNewPost(post, context)
  const shown = context.newFeed || store.getters.getShowNewSubscriptionFeedIndicators
  const hideType = hideFeedTypeItem(post.authorId, context.feedType, true)
  return {
    title: post.author ?? '',
    actions: [],
    items: [
      {
        label: t('Context Menu.Copy YouTube Link'),
        icon: ['fab', 'youtube'],
        run: async () => { await copyToClipboard(`https://www.youtube.com/post/${post.postId}`, { messageOnSuccess: t('Share.YouTube URL copied to clipboard') }) },
      },
      ...(isNew && shown && post.postId
        ? [{ id: 'markSeen', label: t('Subscriptions.Mark As Seen'), icon: ['fas', 'check'], run: () => store.dispatch('markSubscriptionPostAsSeen', post.postId) }]
        : []),
      ...(hideType ? [hideType] : []),
    ],
  }
}

/** @param {any} playlist @returns {Menu} */
function platformPlaylistMenu(playlist) {
  const platform = findPlatformMetadata(playlist.platform)
  return {
    title: playlist.title,
    thumbnail: playlist.thumbnail,
    actions: [],
    items: [...openItems(getPlatformPlaylistRoute(playlist.platform, playlist.id), { title: playlist.title }), SEPARATOR, ...linkItems(playlist.url, platform)],
  }
}

/**
 * The menu of a channel, which its name in lists opens.
 * @param {{ id: string, name: string, thumbnail?: string | null, platform?: string, url?: string }} channel
 * @returns {Menu}
 */
function channelMenu({ id, name, thumbnail, platform, url }) {
  const channel = platform ? { platform, id, name, avatar: thumbnail, url } : { id, name, thumbnail: thumbnail ?? null }
  const route = /** @type {string} */ (routeText(platform ? getPlatformChannelRoute(platform, id) : `/channel/${id}`))
  return { title: name, thumbnail, actions: [], items: [...getChannelLinkMenuItems(channel, t), ...addressItems(route, { title: name, avatar: thumbnail })] }
}

/**
 * What every link's menu ends with.
 * @param {string} url an address, or the route of a page
 * @param {{ title?: string, avatar?: string | null }} page
 * @param {boolean} [opensInApp]
 * @returns {MenuItem[]}
 */
function addressItems(url, page, opensInApp = true) {
  const appUrl = location.href.split('#')[0]
  const route = url.startsWith('/') ? url : null
  // The app's own addresses mean nothing outside of it.
  const outsideUrl = resolveMobileContextLinkCopyUrl(route === null ? url : `${appUrl}#${route}`, appUrl)
  // An address of YouTube or of a channel opens in the app too, see `openMobileContextLink` of src/renderer/App.vue.
  const open = (newTab = false) => route === null ? linkApi['shell.openLink']({ url, title: page.title, newTab }) : openPage(route, { newTab, ...page })
  return [
    { label: t('Share.Open Link'), icon: ['fas', 'link'], run: () => open() },
    ...(opensInApp && store.getters.getTabsEnabled
      ? [{ label: t('Context Menu.Open in a New Tab'), icon: ['fas', 'arrow-up-right-from-square'], run: () => open(true) }]
      : []),
    ...(outsideUrl === null
      ? []
      : [
          { label: t('Share.Copy Link'), icon: ['fas', 'copy'], run: () => copyToClipboard(outsideUrl) },
          { label: t('Share.Share Link'), icon: ['fas', 'share-nodes'], run: () => share.shareLink(outsideUrl) },
        ]),
  ]
}

/**
 * The menu of a link, see `openMobileLinkContextMenu` of
 * src/renderer/components/FtMobileContextMenu/FtMobileContextMenu.vue.
 * @param {{ url: string, text: string, isTitle?: boolean, avatar?: string | null, isTime?: boolean }} input url: an address,
 *   or the route of a page. isTitle: the text names the linked page. isTime: it leads to a time of the video on the page
 * @returns {Promise<Menu>}
 */
async function linkMenu({ url, text, isTitle = false, avatar, isTime = false }) {
  const [{ getAppLinkUrl, getVideoLinkDetails, getVideoLinkMenuItems }, { findEnabledPlatformChannel }] = await Promise.all([
    import('../../renderer/helpers/youtube-link-context-menu'),
    import('../../renderer/helpers/enabledPlatforms'),
  ])
  // Notifications have the address that the app gives a route.
  const appUrl = `${location.href.split('#')[0]}#`
  if (url.startsWith(`${appUrl}/`)) url = url.slice(appUrl.length)
  // The shared code reads what a link shows from its element.
  const link = document.createElement('a')
  link.href = url.startsWith('/') ? appUrl + url : url
  link.textContent = text
  if (isTitle) link.dataset.linkIcon = ''
  if (avatar) link.dataset.tabAvatar = avatar
  if (isTime) link.dataset.time = ''
  const video = getVideoLinkDetails(link)
  if (video) return { title: video.title || text || url, actions: [], items: getVideoLinkMenuItems(video, { t, locale: localeRef }) }

  const channel = getChannelLinkDetails(link, getAppLinkUrl(link.href))
  const opensInApp = url.startsWith('/') || /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//.test(url) || await findEnabledPlatformChannel(url, { anyHost: false }) !== null
  // A channel that the link doesn't name is named by its ID.
  const items = addressItems(url, { title: isTitle ? text : channel && channel.name !== channel.id ? channel.name : undefined, avatar }, opensInApp)
  if (!channel) return { title: text || url, actions: [], items }
  const thumbnail = ('platform' in channel ? channel.avatar : channel.thumbnail) ?? avatar
  // The link's own entries copy the address of channels on other sites.
  return {
    title: channel.name,
    thumbnail,
    actions: [],
    items: [...getChannelLinkMenuItems({ ...channel, ...('platform' in channel ? { avatar: thumbnail } : { thumbnail }) }, t, { copyLink: !('url' in channel && channel.url) }), ...items],
  }
}

/**
 * @param {any} data
 * @param {ItemContext} context
 * @param {{ index: number, count: number }} place
 * @returns {Menu | null}
 */
function entryMenu(data, context, place) {
  const { type, entry } = unwrapEntry(data, context)
  switch (type) {
    case 'video':
    case 'shortVideo':
      return isExternalMediaHistoryId(entry.videoId) ? mediaMenu(externalMediaHistoryItem(entry), entry, context, place) : videoMenu({ ...entry, ...context.overrides, ...context.overridesFor?.(entry) }, context, place)
    case 'media': return mediaMenu({ ...entry, ...context.overridesFor?.(entry) }, entry, context, place)
    case 'playlist': return playlistMenu(entry, context)
    case 'platform-playlist': return platformPlaylistMenu(entry)
    case 'community': return postMenu(entry, context)
    case 'channel': return channelMenu({ id: entry.id ?? entry.authorId, name: entry.name ?? entry.author, thumbnail: entry.thumbnail })
    case 'platform-channel': return channelMenu({ ...entry, thumbnail: entry.avatar })
    default: return null
  }
}

/**
 * What a swipe over a card does, by the settings. Swiping again reverses it.
 * @param {any} data
 * @param {ItemContext} context
 * @param {{ index: number, count: number }} place
 * @param {'left' | 'right'} direction
 * @returns {MenuItem | null}
 */
export function swipeItem(data, context, place, direction) {
  const { getters } = store
  /** @type {string} */
  let action = direction === 'left' ? getters.getThumbnailLeftSwipeAction : getters.getThumbnailRightSwipeAction
  const { type, entry } = unwrapEntry(data, context)
  if (action === 'disabled' || !['video', 'shortVideo', 'media'].includes(type)) return null
  const menu = entryMenu(data, context, place)
  if (!menu) return null
  const media = type === 'media' ? entry : isExternalMediaHistoryId(entry.videoId) ? externalMediaHistoryItem(entry) : null
  const videoId = media ? getExternalMediaHistoryId(media.url) : entry.videoId
  if (media?.isLive && ['addToPlaylist', 'quickBookmark', 'history', 'markAsFullySeen'].includes(action)) return null
  if (action === 'addToQueue' || action === 'playNext') {
    const video = { ...(media ? mediaQueueVideo(media) : { ...entry, videoId }), ...queuedFrom(context.playlist, entry.playlistItemId) }
    if (media && (!supportsYtDlp || videoId === null)) return null
    return queueSwipeAction(action, /** @type {any[]} */ ([video]), getters.getWatchQueue, {
      t: /** @type {any} */ (t),
      commit: store.commit,
      add: (/** @type {boolean} */ playNext) => addToQueue(video, playNext, menu.thumbnail),
    })
  }
  if (action === 'download' && supportsYtDlp && getters.getEnableDownloads) {
    const reverse = downloadSwipeAction(findSwipeDownload(getters.getYtDlpDownloads, media ? '' : videoId, media?.url), {
      t: /** @type {any} */ (t),
      cancel: (/** @type {any} */ download) => ytDlp.ytDlpCancelDownload(download.id),
      remove: (/** @type {any} */ download) => removeDownloadsQuestion([download]),
    })
    if (reverse) return reverse
  }
  if (action === 'markAsFullySeen' && (isWatched(videoId) || (media && !menu.items.some(item => item.id === action)))) action = 'history'
  // In a user playlist, saving removes the entry, and so does the bookmark in its own playlist.
  if (context.playlist?.type === 'user' && context.playlist.canRemove &&
    (action === 'addToPlaylist' || (action === 'quickBookmark' && context.playlist.id === getters.getQuickBookmarkPlaylist?._id))) action = 'removeFromPlaylist'
  const item = [...menu.actions, ...menu.items].find(candidate => (candidate.id ?? candidate.actionId) === action)
  if (!item?.run || item.enabled === false) return null
  return { ...item, undo: item.undo === true || item.pressed === true }
}

/** @param {any[]} downloads @returns {Effect} */
export function removeDownloadsQuestion(downloads) {
  const { ids, title, messages, action } = downloadRemovalQuestion(downloads, false, t)
  return ask({
    title,
    message: messages.join('\n\n'),
    confirm: action,
    icon: 'trash',
    destructive: true,
    method: 'downloads.remove',
    input: { ids },
  })
}

/** Menus that the interface shows or just closed. @type {Map<string, Map<string, MenuItem>>} */
const openMenus = new Map()
let nextMenu = 1
const MAX_MENUS = 6

/** What the app shows of an entry or button. @param {MenuItem} item */
export const shownEntry = item => compact({
  label: item.label,
  shortLabel: item.shortLabel,
  icon: iconName(item.icon),
  quick: item.quickAction,
  checked: item.checked ?? item.pressed,
  isToggle: item.checked !== undefined || item.pressed !== undefined,
  disabled: item.enabled === false,
  destructive: item.destructive,
  undo: item.undo,
  focus: item.focus,
})

/** @param {Menu} menu */
export function registerMenu(menu) {
  const id = `m${nextMenu++}`
  /** @type {Map<string, MenuItem>} */
  const items = new Map()
  openMenus.set(id, items)
  if (openMenus.size > MAX_MENUS) openMenus.delete(/** @type {string} */ (openMenus.keys().next().value))
  /** @param {MenuItem[]} list @returns {any[]} */
  const describe = list => {
    const described = []
    for (const item of list) {
      if (item.type === 'separator') {
        if (described.length > 0 && !described.at(-1)?.separator) described.push({ separator: true })
        continue
      }
      const key = String(items.size)
      items.set(key, item)
      described.push(compact({
        id: key,
        ...shownEntry(item),
        submenu: item.submenu ? describe(item.submenu) : undefined,
        runs: item.submenu && item.run ? true : undefined,
      }))
    }
    if (described.at(-1)?.separator) described.pop()
    return described
  }
  return { id, title: menu.title, thumbnail: menu.thumbnail ?? undefined, actions: describe(menu.actions), items: describe(menu.items) }
}

/**
 * What an action is for: an entry of a list, or a video that is in none.
 * @param {{ list?: string, key?: string, video?: any, media?: any, incognito?: boolean }} target `incognito` when it shows
 *   in such a tab, which lists that all tabs share, such as the feeds, don't know
 */
export function resolveTarget({ list, key, video, media, incognito }) {
  if (video) return { data: { type: 'video', ...video }, context: /** @type {ItemContext} */ ({ page: 'other' }), place: { index: 0, count: 1 } }
  if (media) return { data: { kind: 'item', item: media }, context: /** @type {ItemContext} */ ({ page: 'other' }), place: { index: 0, count: 1 } }
  const found = list && key ? findEntry({ list, key }) : null
  if (!found) throw new Error('This entry is no longer in the list')
  return { data: found.data, context: incognito ? { ...found.context, incognito } : found.context, place: { index: found.index, count: found.count } }
}

export const menuApi = {
  /** The keyboard's shortcut for cards. Like the menu, it marks a new entry as seen first. @param {{ list: string, key: string }} target */
  'item.mark': async target => {
    const { data, context, place } = resolveTarget(target)
    const items = entryMenu(data, context, place)?.items ?? []
    await (items.find(item => item.id === 'markSeen') ?? items.find(item => item.id === 'history'))?.run?.()
  },
  /** The menu of a list entry, or of a video or media item that is in no list. @param {{ list?: string, key?: string, video?: any, media?: any, incognito?: boolean }} target */
  'menu.open': target => {
    const { data, context, place } = resolveTarget(target)
    const menu = entryMenu(data, context, place)
    return menu && registerMenu(menu)
  },
  /** @param {{ id: string, name: string, thumbnail?: string, platform?: string, url?: string }} channel */
  'menu.channel': channel => registerMenu(channelMenu(channel)),
  /** @param {Parameters<typeof linkMenu>[0]} link */
  'menu.link': async link => registerMenu(await linkMenu(link)),
  /** The menu of a row below the search field. @param {Parameters<typeof searchPage>[0] & { text?: string | null }} input */
  'menu.search': async ({ text, ...input }) => {
    const page = await searchPage(input)
    return page && registerMenu(await linkMenu({ url: /** @type {string} */ (routeText(page)), text: text ?? input.query, isTitle: page.link != null && text != null && text !== input.query }))
  },
  /** What swiping over a card does, null when nothing. @param {{ list: string, key: string, direction: 'left' | 'right' }} input */
  'menu.swipe': ({ list, key, direction }) => {
    const { data, context, place } = resolveTarget({ list, key })
    const item = swipeItem(data, context, place, direction)
    if (!item) return null
    const menu = registerMenu({ title: '', actions: [item], items: [] })
    return { menu: menu.id, item: menu.actions[0] }
  },
  /** Runs what the user picked. @param {{ menu: string, item: string }} input @returns {Promise<Effect | null>} */
  'menu.run': async ({ menu, item }) => {
    const picked = openMenus.get(menu)?.get(item)
    if (!picked?.run) throw new Error('This menu is no longer open')
    const effect = await picked.run()
    return effect && typeof effect === 'object' && 'type' in effect ? effect : null
  },
}
