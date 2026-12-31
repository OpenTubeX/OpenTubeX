// @ts-check
// Lists show every kind of entry in one shape, `ListItem` of the interface's
// model package: texts in the interface language, and what the card marks.
import { computed, toRaw } from 'vue'
import store from '../../renderer/store/index'
import { youtubeImageUrlToInvidious } from '../../renderer/helpers/api/invidious-image-url'
import { cardDownloadId } from '../../renderer/helpers/downloadPlayback.js'
import {
  externalMediaHistoryItem,
  getExternalMediaAuthorId,
  getExternalMediaHistoryId,
  isExternalMediaHistoryId,
} from '../../renderer/helpers/externalMediaHistory'
import { hasExactPublicationDate } from '../../renderer/helpers/feed-metadata.js'
import { getHistoryEntryProgress, isHistoryEntryWatched, lastViewedPlaylistQuery } from '../../renderer/helpers/history.js'
import { followsItemChannel } from '../../renderer/helpers/platformFeed'
import { isPlatformEnabled } from '../../renderer/helpers/platformEnabled'
import { getRssFeedLinkAttributes, findMediaFileFeedUrl } from '../../renderer/helpers/rssFeedLinks'
import { sharedVideoCardLabels } from '../../renderer/helpers/sharedLabels'
import { getStreamTogetherRows } from '../../renderer/helpers/streamTogether'
import { getUpcomingPremiereTimestamp } from '../../renderer/helpers/subscription-entries.js'
import { isSubscriptionEntryNew } from '../../renderer/helpers/subscription-seen-videos'
import { getSavedVideoThumbnailUrl, getShortThumbnailUrl, getVideoThumbnailUrl, toDistractionFreeTitle } from '../../renderer/helpers/utils'
import { getDeArrowThumbnail, getDeArrowTitle } from '../../renderer/helpers/sponsorblock.js'
import { getVideoBadgeState } from '../../renderer/helpers/videoBadge.js'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import {
  findPlatformMetadata,
  getPlatformCategoryRoute,
  getPlatformChannelRoute,
  getPlatformPlaylistRoute,
  PLATFORM_ICONS,
} from '../../platforms/routes.js'
import { now } from './clock.js'
import {
  channelAvatars,
  collaborators as videoCollaborators,
  deArrowOriginals,
  imageUrl,
  originalChannelNames,
  originalTexts,
  platformAvatar,
  sponsorLabels,
} from './details.js'
import { videoDuration } from './duration.js'
import { unwrapEntry } from './filters.js'
import { iconName } from './icons.js'
import { formatPost } from './posts.js'
import { routeText } from './routes.js'
import {
  channelsText,
  dateText,
  dateTimeText,
  formatDurationAsTimestamp,
  formatNumber,
  progressPercent,
  relativeText,
  subscribersText,
  t,
  toNumber,
  videosText,
  viewsText,
  watchingText,
} from './text.js'

/** @typedef {import('./context.js').ItemContext} ItemContext */

const PROGRESS_SAVING_MODES = ['auto', 'semi-auto']
/** Platforms delete some videos after a while, which matters once it is soon. */
const EXPIRY_NOTICE_MS = 7 * 24 * 60 * 60 * 1000
const MAX_TITLE_LENGTH = 255
const MAX_DESCRIPTION_LENGTH = 300

/** @param {any} entry @param {ItemContext} context */
function withOverrides(entry, context) {
  const own = context.overridesFor?.(entry)
  return context.overrides || own ? { ...entry, ...context.overrides, ...own } : entry
}

/** @param {any} historyEntry */
function watchDateText(historyEntry) {
  const time = historyEntry?.timeWatched
  // Restored backups can hold times outside the range of dates.
  if (!store.getters.getShowWatchDates || typeof time !== 'number' || time <= 0 || Number.isNaN(new Date(time).getTime())) return undefined
  return t('Video.Watched On', { date: dateTimeText(time) })
}

/**
 * The query for the playlist of a list, or for the one that a video was last watched in.
 * @param {string | null} historyId @param {string | undefined} playlistItemId @param {ItemContext} context
 * @returns {Record<string, string | undefined>}
 */
function playlistQuery(historyId, playlistItemId, { playlist, lastViewedPlaylist }) {
  if (playlist) return { playlistId: playlist.id, playlistType: playlist.type, playlistItemId }
  if (!lastViewedPlaylist || historyId === null || !store.getters.getSaveVideoHistoryWithLastViewedPlaylist) return {}
  return lastViewedPlaylistQuery(store.getters.getHistoryCacheById[historyId])
}

/**
 * What media of another site opens with. Only playlists of the user have such media.
 * @param {string} url @param {string | undefined} playlistItemId @param {ItemContext} context
 */
export function mediaRoute(url, playlistItemId, context) {
  const { playlist } = context
  return {
    path: '/external-media',
    query: { url, ...(playlist && playlist.type !== 'user' ? {} : playlistQuery(getExternalMediaHistoryId(url), playlistItemId, context)) },
  }
}

/** What a video opens with, like the links of the other apps' cards. @param {any} video @param {ItemContext} context */
export function videoRoute(video, context) {
  const { getters } = store
  const { playlist } = context
  const query = playlistQuery(video.videoId, video.playlistItemId, context)
  // A YouTube playlist can list a video more than once, so the entry at this position opens.
  if (playlist && playlist.type !== 'user' && !query.playlistItemId && Number.isInteger(video.index)) query.playlistItemIndex = String(video.index)
  if (playlist?.sortOrder) query.playlistSortOrder = playlist.sortOrder
  const localId = supportsYtDlp && getters.getEnableDownloads ? getters.getLocalPlaybackDownloadIds.get(video.videoId) : undefined
  const downloadId = video.downloadId ? cardDownloadId(getters.getYtDlpDownloads, video.videoId, video.downloadId, localId) : localId
  if (downloadId !== undefined && downloadId !== '') query.downloadId = String(downloadId)
  if (typeof video.isShort === 'boolean') query.short = String(video.isShort)
  if (video.isMusic === true) query.musicVideo = 'true'
  if (video.isShort === true) {
    if (video.shortSource === 'channel' && video.shortChannelId) {
      query.shortSource = 'channel'
      query.shortChannelId = video.shortChannelId
    } else if (context.page === 'subscriptions') {
      query.shortSource = 'subscriptions'
    }
  }
  // Queued downloads open the exact file they were queued from.
  return { path: `/watch/${video.videoId}`, query: { ...query, ...video.route?.query } }
}

/** The playlist a video opens with. @param {any} video @param {ItemContext} context */
export function playlistOf(video, context) {
  const { query } = videoRoute(video, context)
  return query.playlistId ? { id: query.playlistId, type: query.playlistType ?? '' } : null
}

/**
 * The view count of the video in its channel's subscription cache.
 * @param {any} video
 */
function subscriptionViewCount(video) {
  if (typeof video.authorId !== 'string') return undefined
  const { videoCache, shortsCache, liveCache } = store.state.subscriptionCache
  for (const cache of [videoCache, shortsCache, liveCache]) {
    const videos = cache[video.authorId]?.videos
    const entry = Array.isArray(videos) && toRaw(videos).find(({ videoId }) => videoId === video.videoId)
    if (entry) return entry.viewCount
  }
  return undefined
}

/**
 * History, playlists and the subscription feeds keep the count from when they
 * saved the video. View counts rarely drop, so the highest known one shows.
 * @param {any} video
 * @param {ItemContext} context
 */
export function shownViewCount(video, context) {
  const own = video.viewCount
  const { isLive, isUpcoming, isStation } = getVideoBadgeState(video)
  if (!Number.isFinite(own) || isLive || isUpcoming || isStation) return own
  if (context.page !== 'history' && context.playlist?.type !== 'user' && typeof video.isNewInSubscriptionFeed !== 'boolean') return own
  return Math.max(own, ...[store.getters.getHistoryCacheById[video.videoId]?.viewCount, subscriptionViewCount(video)].filter(Number.isFinite))
}

/** Whether a premiere is still to come. A cached entry can say so after it started. @param {any} video */
export function isUpcoming(video) {
  const premiere = getUpcomingPremiereTimestamp(video)
  return premiere != null ? premiere > Math.max(now.value, 0) : getVideoBadgeState(video).isUpcoming
}

/** @param {any} video @param {ItemContext} context */
export function isNewInFeed(video, context) {
  if (context.page !== 'subscriptions') return video.isNewInSubscriptionFeed === true
  return isSubscriptionEntryNew(video, store.getters.getSubscriptionSeenVideosById, store.getters.getActiveDataScope, 'videoId')
}

/** The length in seconds, from the history when the list has none, as RSS feeds. @param {any} video */
export function videoLength(video) {
  const lacksLength = video.lengthSeconds === '' || video.lengthSeconds === '0:00'
  return lacksLength ? store.getters.getHistoryCacheById[video.videoId]?.lengthSeconds ?? video.lengthSeconds : video.lengthSeconds
}

/** @param {any} video @param {{ isLive: boolean, isStation: boolean }} badge @param {ItemContext} context */
function publishedText(video, badge, context) {
  const premiere = getUpcomingPremiereTimestamp(video)
  if (premiere != null && (video.premiereDate != null || video.premiereTimestamp > 0)) return dateTimeText(premiere, true)
  if (typeof video.published !== 'number' || video.published <= 0 || badge.isLive || badge.isStation) return undefined
  return context.page === 'history' || (store.getters.getShowExactPublishDates && hasExactPublicationDate(video))
    ? dateText(video.published)
    : relativeText(video.published)
}

/** How many watch or watched a video. @param {any} video @param {{ isLive: boolean, isUpcoming: boolean, isStation: boolean }} badge @param {number | null} count */
function audienceText(video, { isLive, isUpcoming, isStation }, count) {
  if (isLive || isStation) return count === null ? video.viewCountText || undefined : watchingText(count)
  return count === null || isUpcoming || video.premium ? undefined : viewsText(count)
}

/** @param {any} video */
function videoTags(video) {
  const labels = sharedVideoCardLabels.value
  return [
    store.getters.getIsAiSlopLabeled(video) && { id: 'ai', label: labels.possiblyAiGenerated, icon: 'robot' },
    video.isMembersOnly && { id: 'members', label: labels.membersOnly, icon: 'users' },
    video.isNew && { id: 'new', label: labels.newLabel },
    video.is4k && { id: '4k', label: labels.label4k },
    video.is8k && { id: '8k', label: labels.label8k },
    video.isVr180 && { id: 'vr180', label: labels.vr180 },
    video.isVr360 && { id: 'vr360', label: labels.vr360 },
    video.is3d && { id: '3d', label: labels.label3d },
    video.hasCaptions && { id: 'subtitles', label: labels.subtitles },
  ].filter(Boolean)
}

/** @param {string | null | undefined} category */
function sponsorLabel(category) {
  switch (category) {
    case 'exclusive_access': return { category, icon: 'ticket', text: t('Video.Sponsor Block category.exclusive access') }
    case 'selfpromo': return { category, icon: 'bullhorn', text: t('Video.Sponsor Block category.self-promotion') }
    case 'sponsor': return { category, icon: 'rectangle-ad', text: t('Video.Sponsor Block category.sponsor') }
    default: return undefined
  }
}

/** The image that lists show for a video, null for the placeholder. @param {any} video @param {boolean} [portrait] */
export function videoThumbnail(video, portrait = false) {
  const { getters } = store
  const preference = getters.getThumbnailPreference
  if (preference === 'hidden') return null
  const backend = getters.getBackendPreference
  const instance = getters.getCurrentInvidiousInstanceUrl
  return (portrait
    ? getShortThumbnailUrl(video, backend, instance, preference, getters.getUseDataSaverThumbnails)
    : getVideoThumbnailUrl(video.videoId, backend, instance, preference)) ?? null
}

/** @param {any} video @param {ItemContext} context */
function videoChannel(video, context) {
  if (video.author == null) return undefined
  const { getters } = store
  const channels = video.collaborators?.length > 0 ? video.collaborators : videoCollaborators.get(video.videoId) ?? []
  const id = video.authorId ?? channels[0]?.id ?? null
  /** @type {Set<string>} */
  const subscribedIds = getters.getActiveSubscribedChannelIdSet
  // Collaborations open a list of their channels, which a lookup may have to find first.
  const several = Boolean(video.hasCollaborators) || channels.length > 1 || id === null
  const linked = !getters.getDisableChannelLinks
  return {
    id: id ?? undefined,
    name: originalTexts.get(video.videoId)?.author ?? video.author,
    avatars: getters.getHideChannelAvatars ? undefined : channelAvatars(video, id),
    route: linked && !several ? `/channel/${id}` : undefined,
    collaboration: linked && several,
    verified: video.authorVerified === true,
    artist: video.authorVerifiedArtist === true,
    subscribed: context.subscribedBadges === true && ((id !== null && subscribedIds.has(id)) ||
      channels.some((/** @type {{ id: string }} */ channel) => subscribedIds.has(channel.id))),
    platform: context.platformBadges ? { id: 'youtube', name: 'YouTube', icon: 'fab:youtube' } : undefined,
  }
}

/** The title a video's page and tab show. @param {any} video */
export function videoTitle(video) {
  return getDeArrowTitle(video.videoId) ?? originalTexts.get(video.videoId)?.title ?? video.title ?? ''
}

/** The badge of videos in the quick bookmark playlist, except in that playlist itself. @param {string | null} videoId @param {ItemContext} context */
function quickBookmarkBadge(videoId, context) {
  const { getters } = store
  if (getters.getHidePlaylists || !getters.getQuickBookmarkVideoIds.has(videoId)) return undefined
  const playlist = getters.getQuickBookmarkPlaylist
  if (context.playlist?.id === playlist._id) return undefined
  return { icon: iconName(getters.getQuickBookmarkSavedIcon), label: playlist.playlistName }
}

/** @param {any} data @param {ItemContext} context @param {boolean} short */
function formatVideo(data, context, short) {
  const { getters } = store
  const video = withOverrides(data, context)
  const id = video.videoId
  const history = getters.getHistoryCacheById[id]
  const badge = getVideoBadgeState(video)
  const watched = isHistoryEntryWatched(history)
  const length = videoLength(video)
  const deArrow = getters.getDeArrowCache[id]
  const showOriginal = deArrowOriginals.has(id)
  const ownTitle = originalTexts.get(id)?.title ?? video.title ?? ''
  const deArrowTitle = getters.getUseDeArrowTitles && deArrow?.title &&
    String(video.title).localeCompare(deArrow.title, undefined, { sensitivity: 'accent' }) !== 0
    ? deArrow.title
    : null
  const deArrowImage = getDeArrowThumbnail(id)
  const title = !showOriginal && getters.getUseDeArrowTitles && deArrow?.title ? deArrow.title : ownTitle
  const usesDeArrowImage = deArrowImage !== null && !showOriginal
  const hasDuration = typeof length === 'number' && length > 0
  const hasLengthText = typeof length === 'string' && length !== '' && length !== '0:00'
  const seconds = hasDuration ? length : getters.getUseDeArrowTitles && !hasLengthText ? deArrow?.videoDuration : undefined
  const duration = seconds > 0
    ? videoDuration({ lengthSeconds: seconds, author: video.author, authorId: video.authorId, isMusic: video.isMusic }, {
        tabId: context.tabId,
        playlist: () => getters.getPlaylist(playlistOf(video, context)?.id),
      })
    : { text: hasLengthText ? length : '', regular: undefined }
  const progress = history && hasDuration && PROGRESS_SAVING_MODES.includes(getters.getWatchedProgressSavingMode)
    ? progressPercent(history.watchProgress / length)
    : 0
  const downloaded = supportsYtDlp && getters.getEnableDownloads && getters.getLocalPlaybackDownloadIds.has(id)
  const status = badge.isPremiere
    ? t('Video.Premiere')
    : badge.isLive ? t('Video.Live') : badge.isUpcoming ? t('Video.Upcoming') : badge.isStation ? t('Video.Station') : null
  const badgeText = status ?? duration.text
  const isNew = getters.getShowNewSubscriptionFeedIndicators && isNewInFeed(video, context) && !context.newFeed && !watched
  // As in useThumbnailPlayback.js.
  const previews = getters.getThumbnailPreviewMode !== 'off' && getters.getThumbnailPreference !== 'hidden' && !short &&
    !getters.getUseDataSaverThumbnails && !getters.getShowFamilyFriendlyOnly && !getters.getWellbeingStopsAutoplay
  return {
    id,
    type: short ? 'short' : 'video',
    title: getters.getShowDistractionFreeTitles ? toDistractionFreeTitle(title) : title,
    route: routeText(videoRoute(video, context)),
    thumbnail: usesDeArrowImage ? deArrowImage : videoThumbnail(video, short),
    fitThumbnail: usesDeArrowImage && !short,
    preview: previews && typeof video.thumbnailPreviewUrl === 'string' ? video.thumbnailPreviewUrl : undefined,
    deArrow: deArrowImage !== null || deArrowTitle !== null || showOriginal ? { showsOriginal: showOriginal } : undefined,
    channel: videoChannel(video, context),
    badge: badgeText || downloaded
      ? {
          text: badgeText,
          regular: status === null ? duration.regular : undefined,
          kind: badge.isLive ? 'live' : badge.isPremiere || badge.isUpcoming ? 'upcoming' : badge.isStation ? 'station' : 'duration',
          downloaded,
          music: video.isMusic === true,
        }
      : undefined,
    quickBookmark: quickBookmarkBadge(id, context),
    label: getters.getUseSponsorBlock ? sponsorLabel(sponsorLabels.get(id)) : undefined,
    progress: progress > 0 ? progress : undefined,
    watched,
    isNew,
    views: getters.getHideVideoViews ? undefined : audienceText(video, badge, toNumber(shownViewCount(video, context))),
    date: publishedText(video, badge, context),
    hiddenVideos: hiddenVideosText(video.subscriptionHiddenVideoCount),
    watchDate: watched ? watchDateText(history) : undefined,
    tags: videoTags(video),
    description: typeof video.description === 'string' && video.description !== '' ? video.description.slice(0, MAX_DESCRIPTION_LENGTH) : undefined,
    isLive: badge.isLive,
    isUpcoming: isUpcoming(video),
    lengthSeconds: hasDuration ? length : undefined,
    startsAt: isUpcoming(video) ? getUpcomingPremiereTimestamp(video) ?? undefined : undefined,
    playlistItemId: video.playlistItemId,
    queueItemId: video.queueItemId,
    reason: video.recommendationReason ? recommendationReason(video.recommendationReason) : undefined,
  }
}

/** @param {{ type: string, text?: string }} reason */
function recommendationReason({ type, text }) {
  switch (type) {
    case 'related': return t('Home Page.Related to', { title: text })
    case 'channel': return t('Home Page.More from', { channel: text })
    case 'topic': return t('Home Page.Matches interest', { topic: text })
    default: return t('Subscriptions.Subscriptions')
  }
}

/** @param {any} item @param {string | null} avatar */
function streamTogether(item, avatar) {
  const { getters } = store
  const channels = item.isLive && Array.isArray(item.collaborators) ? item.collaborators : []
  if (channels.length === 0) return undefined
  const total = item.collaborationViewerCount
  return {
    summary: !getters.getHideVideoViews && Number.isFinite(total) ? t('Video.Stream Together.Total Viewers', { count: formatNumber(total) }, total) : undefined,
    channels: getStreamTogetherRows({ id: item.channelId, name: item.author, avatar: avatar ?? undefined, viewerCount: item.viewCount }, channels,
      getters.getHideVideoViews ? null : watchingText).map(row => ({
      id: row.id,
      name: row.name,
      avatar: row.thumbnail || null,
      viewers: row.subtitle || undefined,
      route: item.platform ? routeText(getPlatformChannelRoute(item.platform, row.id)) : undefined,
    })),
  }
}

/** Whether a stream of another site is still to come. @param {any} item */
export function isMediaUpcoming(item) {
  return item.isUpcoming === true && !item.isLive && (item.published === null || item.published > now.value)
}

/** How many others the limit of a channel hides from a feed. @param {number | undefined} count */
const hiddenVideosText = (count = 0) => count > 0 ? t('Channel.More videos hidden', { count: formatNumber(count) }, count) : undefined

/** Items of other sites and feeds. @param {any} data @param {ItemContext} context */
function formatMedia(data, context) {
  const { getters } = store
  const item = withOverrides(data, context)
  const platform = findPlatformMetadata(item.platform)
  const icon = platform ? iconName(PLATFORM_ICONS[platform.id]) : undefined
  const historyId = getExternalMediaHistoryId(item.url)
  const history = historyId === null ? undefined : getters.getHistoryCacheById[historyId]
  const watched = !item.isLive && isHistoryEntryWatched(history)
  const hidesImages = getters.getThumbnailPreference === 'hidden'
  const avatar = platformAvatar({ platform: item.platform, channelId: item.channelId, avatar: context.avatar || item.authorAvatar })
  const channelRoute = platform && item.channelId ? routeText(getPlatformChannelRoute(platform.id, item.channelId)) : undefined
  const feedUrl = platform ? null : item.feedUrl ?? findMediaFileFeedUrl(item.url)
  const feedRoute = feedUrl ? routeText(/** @type {any} */ (getRssFeedLinkAttributes(feedUrl)?.to)) : undefined
  const together = streamTogether(item, avatar)
  const upcoming = isMediaUpcoming(item)
  const downloaded = supportsYtDlp && getters.getEnableDownloads && historyId !== null && getters.getLocalEpisodeDownloadIds.has(historyId)
  const duration = item.isLive || upcoming || !(item.duration > 0)
    ? null
    : videoDuration({ lengthSeconds: item.duration, authorId: getExternalMediaAuthorId(item.platform, item.channelId) }, {
        tabId: context.tabId,
        playlist: () => context.playlist?.type === 'user' ? getters.getPlaylist(context.playlist.id) : null,
      })
  const badgeText = item.isLive ? t('Video.Live') : upcoming ? t('Video.Upcoming') : duration?.text ?? ''
  const expires = Number.isFinite(item.expires) && !item.isLive && item.expires > now.value && item.expires - now.value <= EXPIRY_NOTICE_MS
    ? relativeText(item.expires)
    : null
  const mutedText = !(item.mutedSeconds > 0)
    ? null
    : item.mutedSeconds < 3600
      ? formatNumber(Math.ceil(item.mutedSeconds / 60), { style: 'unit', unit: 'minute', unitDisplay: 'short' })
      : formatNumber(item.mutedSeconds / 3600, { style: 'unit', unit: 'hour', unitDisplay: 'short', maximumFractionDigits: 1 })
  const category = context.category !== false && item.isLive && item.category
    ? {
        name: item.category,
        route: platform && item.categoryId && isPlatformEnabled(platform.id) ? routeText(getPlatformCategoryRoute(platform.id, item.categoryId)) : undefined,
      }
    : undefined
  const chapters = getters.getHideChapters || item.isLive ? [] : item.chapters ?? []
  const route = mediaRoute(item.url, data.playlistItemId, context)
  return {
    id: historyId ?? item.url,
    type: 'media',
    title: item.title,
    route: routeText(route),
    url: item.url,
    thumbnail: hidesImages ? null : item.thumbnail || null,
    preview: getters.getThumbnailPreviewMode !== 'off' && !hidesImages && !item.isLive ? item.previewStrip || undefined : undefined,
    placeholderIcon: icon ?? 'rss',
    // A feed without a name for its author shows none.
    channel: item.author || platform
      ? {
          id: item.channelId || undefined,
          name: item.author || t('Platforms.Anonymous'),
          avatars: getters.getHideChannelAvatars || (!avatar && !channelRoute) ? undefined : [avatar, ...(together?.channels.slice(1, 3).map(row => row.avatar) ?? [])],
          route: getters.getDisableChannelLinks || together ? undefined : channelRoute ?? feedRoute,
          subscribed: context.subscribedBadges === true && followsItemChannel(item),
          platform: platform
            ? { id: platform.id, name: platform.name, icon }
            : context.platformBadges
              ? item.enclosure
                ? { id: 'podcasts', name: t('Channel.Podcasts.Podcasts'), icon: 'podcast' }
                : { id: 'rss', name: t('Settings.Subscription Settings.RSS Feeds'), icon: 'rss' }
              : undefined,
          moreChannels: together ? t('Video.Stream Together.More Channels', { count: together.channels.length - 1 }, together.channels.length - 1) : undefined,
        }
      : undefined,
    streamTogether: together,
    badge: badgeText || downloaded
      ? { text: badgeText, regular: duration?.regular, kind: item.isLive ? 'live' : upcoming ? 'upcoming' : 'duration', downloaded }
      : undefined,
    quickBookmark: quickBookmarkBadge(historyId, context),
    progress: item.isLive ? undefined : progressPercent(getHistoryEntryProgress(history, item.duration)) || undefined,
    watched,
    isNew: getters.getShowNewSubscriptionFeedIndicators && item.isNew === true && !context.newFeed && !watched,
    views: getters.getHideVideoViews || !Number.isFinite(item.viewCount) ? undefined : item.isLive ? watchingText(item.viewCount) : viewsText(item.viewCount),
    date: item.published == null || item.isLive
      ? undefined
      : context.page === 'history' || (getters.getShowExactPublishDates && item.published <= now.value) ? dateText(item.published) : relativeText(item.published),
    hiddenVideos: hiddenVideosText(item.subscriptionHiddenVideoCount),
    category,
    watchDate: watched ? watchDateText(history) : undefined,
    chapters: chapters.map((/** @type {any} */ chapter, /** @type {number} */ index) => {
      const end = chapters[index + 1]?.startSeconds ?? item.duration
      const start = formatDurationAsTimestamp(chapter.startSeconds)
      return {
        title: chapter.title,
        detail: end > chapter.startSeconds ? `${start} – ${formatDurationAsTimestamp(end)}` : start,
        image: hidesImages ? undefined : chapter.image,
        icon: platform ? 'gamepad' : 'list-ol',
        route: routeText({ ...route, query: { ...route.query, timestamp: String(chapter.startSeconds) } }),
      }
    }),
    expires: expires ? { label: t('Video.Expires', { time: expires }), short: expires } : undefined,
    muted: mutedText ? { label: t('Video.Muted Duration', { duration: mutedText }), short: mutedText } : undefined,
    description: item.description || undefined,
    isLive: item.isLive === true,
    isUpcoming: upcoming,
    lengthSeconds: item.duration > 0 ? item.duration : undefined,
    playlistItemId: data.playlistItemId,
    queueItemId: data.queueItemId,
  }
}

/** @param {any} channel @param {ItemContext} context */
function formatChannel(channel, context) {
  const { getters } = store
  const local = channel.dataSource === 'local'
  const id = local ? channel.id : channel.authorId
  const subscribers = local ? channel.subscribers : channel.subCount
  const videos = local ? channel.videos : channel.channelHandle != null ? null : channel.videoCount
  const handle = local ? channel.handle : channel.channelHandle
  const image = local ? channel.thumbnail : youtubeImageUrlToInvidious(channel.authorThumbnails?.at(-1)?.url ?? null)
  return {
    id,
    type: 'channel',
    title: (local ? originalChannelNames.get(id) ?? channel.name : channel.author) ?? '',
    route: getters.getDisableChannelLinks ? undefined : `/channel/${id}`,
    thumbnail: imageUrl(image),
    isGame: channel.isGame === true,
    channel: {
      id,
      name: (local ? channel.name : channel.author) ?? '',
      handle: handle || undefined,
      verified: channel.authorVerified === true,
      artist: channel.authorVerifiedArtist === true,
      subscribed: getters.getActiveSubscribedChannelIdSet.has(id),
      platform: context.platformBadges ? { id: 'youtube', name: 'YouTube', icon: 'fab:youtube' } : undefined,
    },
    count: !getters.getHideChannelSubscriptions && subscribers != null
      ? subscribersText(subscribers)
      : handle || videos == null ? undefined : videosText(videos),
    description: (local ? channel.descriptionShort : channel.description) || undefined,
    canSubscribe: !getters.getHideUnsubscribeButton && channel.isGame !== true,
    tags: getters.getIsAiSlopLabeled({ authorId: id })
      ? [{ id: 'ai', label: sharedVideoCardLabels.value.possiblyAiGenerated, icon: 'robot' }]
      : [],
  }
}

/** @param {any} playlist */
export function isUserPlaylist(playlist) {
  return playlist._id != null
}

/** What a playlist's card, menu and downloads show of it. @param {any} playlist */
export function playlistDetails(playlist) {
  const { getters } = store
  const backend = getters.getBackendPreference
  const instance = getters.getCurrentInvidiousInstanceUrl
  if (isUserPlaylist(playlist)) {
    const first = playlist.videos[0]
    const thumbnail = first ? getSavedVideoThumbnailUrl(first, backend, instance) ?? null : null
    return { id: playlist._id, title: playlist.playlistName, thumbnail: playlist.customThumbnail || thumbnail, videoThumbnail: thumbnail, videoCount: playlist.videos.length }
  }
  if (playlist.dataSource === 'local') {
    return {
      id: playlist.playlistId,
      title: playlist.title,
      thumbnail: imageUrl(playlist.thumbnail),
      videoThumbnail: imageUrl(playlist.thumbnail),
      channelName: playlist.channelName,
      channelId: playlist.channelId,
      videoCount: playlist.videoCount,
      itemCountText: playlist.itemCountText,
    }
  }
  let thumbnail = playlist.playlistThumbnail || null
  if (thumbnail && playlist.proxyThumbnail !== false) {
    thumbnail = thumbnail.replace(/(?:mq|hq|sd)default\.(jpg|webp)(?=[?#]|$)/, 'maxresdefault.$1')
    // Yattee servers don't proxy images.
    if (backend !== 'yattee' && (playlist.isPlaylistBookmark !== true || backend === 'invidious')) thumbnail = thumbnail.replace('https://i.ytimg.com', instance)
  }
  return { id: playlist.playlistId, title: playlist.title, thumbnail, videoThumbnail: thumbnail, channelName: playlist.author, channelId: playlist.authorId, videoCount: playlist.videoCount }
}

/** @param {any} playlist @param {ItemContext} context */
export function playlistRoute(playlist, context) {
  const user = isUserPlaylist(playlist)
  const thumbnail = playlist.dataSource === 'local' ? playlist.thumbnail : playlist.playlistThumbnail
  return {
    path: `/playlist/${user ? playlist._id : playlist.playlistId}`,
    query: {
      playlistType: user ? 'user' : '',
      searchQueryText: context.searchQuery,
      ...(!user && typeof thumbnail === 'string' ? { playlistThumbnail: thumbnail } : {}),
      // The playlist page lists a show's seasons.
      ...(!user && playlist.isShow === true ? { show: '1' } : {}),
    },
  }
}

/** @param {any} playlist @param {ItemContext} context */
function formatPlaylist(playlist, context) {
  const { getters } = store
  const user = isUserPlaylist(playlist)
  const details = playlistDetails(playlist)
  const title = typeof details.title === 'string' ? details.title : ''
  const channelName = typeof details.channelName === 'string' && details.channelName !== '' ? details.channelName : null
  const channelId = details.channelId || null
  const count = details.itemCountText ?? (details.videoCount < 0 ? '∞' : toNumber(details.videoCount) === null ? undefined : formatNumber(details.videoCount))
  return {
    id: details.id,
    type: 'playlist',
    title: title.length <= MAX_TITLE_LENGTH ? title : `${title.slice(0, MAX_TITLE_LENGTH)}...`,
    route: routeText(playlistRoute(playlist, context)),
    thumbnail: getters.getThumbnailPreference === 'hidden' ? null : details.thumbnail,
    playlist: {
      kind: user ? 'user' : playlist.isPlaylistBookmark === true ? 'saved' : 'remote',
      icon: user ? 'list' : playlist.isPodcast ? 'podcast' : playlist.isAlbum ? 'music' : playlist.isCourse ? 'graduation-cap' : playlist.isShow ? 'tv' : 'list',
      count,
      videoCount: toNumber(details.videoCount) ?? undefined,
      isTextCount: details.itemCountText !== undefined,
      pinned: context.playlistsPage === true && getters.getUserPlaylistsPinnedIds.includes(details.id),
      synced: user && Boolean(playlist.youTube),
    },
    channel: channelName !== null
      ? {
          id: channelId ?? undefined,
          name: channelName,
          avatars: getters.getHideChannelAvatars || !channelId ? undefined : channelAvatars(playlist, channelId),
          route: channelId && !getters.getDisableChannelLinks ? `/channel/${channelId}` : undefined,
          subscribed: context.subscribedBadges === true && channelId !== null && getters.getActiveSubscribedChannelIdSet.has(channelId),
          platform: context.platformBadges ? { id: 'youtube', name: 'YouTube', icon: 'fab:youtube' } : undefined,
        }
      : undefined,
  }
}

/** @param {any} hashtag */
function formatHashtag(hashtag) {
  return {
    id: hashtag.title,
    type: 'hashtag',
    title: hashtag.title,
    route: `/hashtag/${encodeURIComponent(hashtag.title.slice(1))}`,
    count: [
      hashtag.channelCount == null ? null : channelsText(hashtag.channelCount),
      hashtag.videoCount == null ? null : videosText(hashtag.videoCount),
    ].filter(Boolean).join(' • ') || undefined,
  }
}

/** @param {any} channel */
function formatPlatformChannel(channel) {
  const { getters } = store
  const platform = findPlatformMetadata(channel.platform)
  return {
    id: channel.id,
    type: 'platformChannel',
    title: channel.name,
    url: channel.url,
    route: getters.getDisableChannelLinks ? undefined : routeText(getPlatformChannelRoute(channel.platform, channel.id)),
    thumbnail: channel.avatar || null,
    channel: {
      id: channel.id,
      name: channel.name,
      platform: platform ? { id: platform.id, name: platform.name, icon: iconName(PLATFORM_ICONS[platform.id]) } : undefined,
      subscribed: followsItemChannel({ platform: channel.platform, channelId: channel.id }),
    },
    count: getters.getHideChannelSubscriptions || !Number.isFinite(channel.followerCount)
      ? undefined
      : t('Platforms.Follower Count', { count: formatNumber(channel.followerCount, { notation: 'compact' }) }, channel.followerCount),
    canSubscribe: !getters.getHideUnsubscribeButton,
    description: channel.description || undefined,
  }
}

/** @param {any} playlist @param {ItemContext} context */
function formatPlatformPlaylist(playlist, context) {
  const { getters } = store
  const platform = findPlatformMetadata(playlist.platform)
  const avatar = platformAvatar({ platform: playlist.platform, channelId: playlist.channelId, avatar: playlist.authorAvatar })
  const channelRoute = playlist.channelId ? routeText(getPlatformChannelRoute(playlist.platform, playlist.channelId)) : undefined
  return {
    id: playlist.id,
    type: 'platformPlaylist',
    title: playlist.title,
    url: playlist.url,
    route: routeText(getPlatformPlaylistRoute(playlist.platform, playlist.id)),
    thumbnail: getters.getThumbnailPreference === 'hidden' ? null : playlist.thumbnail || null,
    playlist: { kind: 'platform', icon: 'list', count: Number.isFinite(playlist.itemCount) ? formatNumber(playlist.itemCount) : undefined },
    channel: playlist.author
      ? {
          id: playlist.channelId || undefined,
          name: playlist.author,
          avatars: getters.getHideChannelAvatars || (!avatar && !channelRoute) ? undefined : [avatar],
          route: getters.getDisableChannelLinks ? undefined : channelRoute,
          subscribed: context.subscribedBadges === true && followsItemChannel(playlist),
          platform: platform ? { id: platform.id, name: platform.name, icon: iconName(PLATFORM_ICONS[platform.id]) } : undefined,
        }
      : undefined,
  }
}

/** @param {any} category */
function formatPlatformCategory(category) {
  return {
    id: category.id,
    type: 'category',
    title: category.name,
    url: category.url,
    route: routeText(getPlatformCategoryRoute(category.platform, category.id)),
    thumbnail: category.thumbnail || null,
    count: category.viewerCount == null || store.getters.getHideVideoViews ? undefined : watchingText(category.viewerCount),
  }
}

/** @type {import('vue').ComputedRef<Set<string>>} */
const followedFeedUrls = computed(() => new Set(store.getters.getFollowedRssFeeds.map((/** @type {{ url: string }} */ feed) => feed.url)))

/** @param {any} podcast */
function formatPodcast(podcast) {
  return {
    id: podcast.feedUrl,
    type: 'podcast',
    title: podcast.title,
    url: podcast.feedUrl,
    thumbnail: podcast.artwork || null,
    channel: {
      id: podcast.feedUrl,
      name: podcast.author ?? '',
      subscribed: followedFeedUrls.value.has(podcast.feedUrl),
      platform: { id: 'podcasts', name: t('Channel.Podcasts.Podcasts'), icon: 'podcast' },
    },
    canSubscribe: true,
  }
}

/**
 * @param {any} data
 * @param {ItemContext} context
 */
function formatItem(data, context) {
  const { type, entry } = unwrapEntry(data, context)
  switch (type) {
    case 'video':
    case 'shortVideo':
      if (isExternalMediaHistoryId(entry.videoId)) {
        return formatMedia({ ...externalMediaHistoryItem(entry), authorAvatar: entry.authorThumbnail, playlistItemId: entry.playlistItemId, queueItemId: entry.queueItemId }, context)
      }
      return formatVideo(entry, context, context.shorts === true && store.getters.getUseCustomShortsPlayer === true)
    case 'media': return formatMedia(entry, context)
    case 'channel': return formatChannel(entry, context)
    case 'playlist': return formatPlaylist(entry, context)
    case 'hashtag': return formatHashtag(entry)
    case 'community': return formatPost(entry, context, formatItem)
    case 'platform-channel': return formatPlatformChannel(entry)
    case 'platform-playlist': return formatPlatformPlaylist(entry, context)
    case 'platform-category': return formatPlatformCategory(entry)
    case 'platform-podcast': return formatPodcast(entry)
    default: return null
  }
}

/**
 * An entry of a list. Fields without a value and `false` flags are left out.
 * @param {any} data
 * @param {ItemContext} context
 * @param {{ key: string, index: number, count: number }} extra
 */
export function formatEntry(data, context, { key, index, count }) {
  const item = formatItem(data, context)
  if (!item) return null
  return compact({
    key,
    ...item,
    position: context.numbered ? index + 1 : context.overridesFor?.(data)?.listPosition,
    canMoveUp: context.playlist?.canReorder === true && index > 0,
    canMoveDown: context.playlist?.canReorder === true && index < count - 1,
    canRemove: context.playlist?.canRemove === true,
  })
}

/** @param {Record<string, any>} object */
export function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) =>
    value !== undefined && value !== false && value !== null && !(Array.isArray(value) && value.length === 0)))
}
