// @ts-check
// What the page tells about the video: its title, channel, description and
// chapters. Texts are ready to show, in the interface language.
import i18n from '../../../renderer/i18n/index'
import { getSponsorBlockVideoLabelText } from '../sponsorBlockLabels.js'
import { formatDurationAsTimestamp } from '../../../renderer/helpers/durationFormat'
import { formatNumber } from '../../format/text.js'
import store from '../../../renderer/store/index'
import { iconName as registryIconName } from '../../format/icons.js'
import { htmlToSpans } from '../richText.js'
import { resolveRoute } from '../router.js'
import { knownTitle, toTime } from './source.js'

/** @type {any} */
const t = i18n.global.t

/** An icon of the shared code, `['fas', 'eye']`, as the name in the registry. @param {any} icon */
export const iconName = icon => registryIconName(icon) ?? null

/** @param {any} vm */
function chapters(vm) {
  const isKeyMoments = vm.videoChaptersKind === 'keyMoments'
  return {
    title: isKeyMoments ? t('Chapters.Key Moments') : t('Chapters.Chapters'),
    note: vm.videoChaptersKind === 'autoChapters' ? t('Chapters.Auto-generated') : null,
    items: vm.hideChapters
      ? []
      : vm.videoChapters.map((/** @type {any} */ chapter) => ({
          title: chapter.title,
          startSeconds: chapter.startSeconds,
          endSeconds: chapter.endSeconds,
          timestamp: formatDurationAsTimestamp(chapter.startSeconds),
          thumbnail: chapter.thumbnail?.url ?? null,
        })),
  }
}

/** The views, date and category, as `WatchVideoStats` words them. @param {Record<string, any> | null | undefined} stats */
function statistics(stats) {
  if (!stats) return null
  return {
    pending: stats.showSkeleton,
    views: stats.parsedViewCount || null,
    date: stats.dateString || null,
    dateLabel: stats.publishedString,
    timeAgo: stats.publishedTimeAgo || null,
    premiereStarted: stats.isPremiereInProgress ? t('Video.Premiere started', { timeAgo: stats.publishedTimeAgo }) : null,
    showsDate: stats.showExactPublishDates,
  }
}

/** @param {Record<string, any>} values refs that the parts of the page return @returns {Record<string, any>} */
const unwrap = values => new Proxy(values, {
  get: (target, key) => {
    const value = target[/** @type {string} */ (key)]
    return value?.__v_isRef ? value.value : value
  },
})

/** @param {import('../WatchSession.js').WatchSession} session @param {string} name */
export const readPart = (session, name) => {
  const part = session.parts[name]
  return part ? unwrap(part) : null
}

/** @param {any} part the bindings of WatchVideoDescription.vue @param {string} mode */
export function descriptionView(part, mode) {
  const spans = htmlToSpans(part.descriptionContent.html, { timestamps: true })
  return {
    spans,
    // Its first characters preview it on the card, with the short names of links
    preview: spans.filter(span => !span.image).map(span => span.text).join('').slice(0, 600).replaceAll(/\s+/g, ' ').trim().slice(0, 300),
    isEmpty: part.shownDescription === '' && !part.hasMetadata,
    translation: part.translationAvailable
      ? { label: part.translationButtonTitle, loading: part.translationLoading, shown: part.translatedText !== null }
      : null,
    expanded: mode === 'expanded',
  }
}

/** @param {import('../WatchSession.js').WatchSession} session */
export function videoView(session) {
  const vm = session.vm.value
  if (!vm) return null
  const info = readPart(session, 'info')
  const description = readPart(session, 'description')
  const { getters } = store
  const channelLinks = !getters.getDisableChannelLinks
  const known = knownTitle(vm)
  const title = known || (vm.errorMessage ? vm.getUnavailableVideoTitle() : '')
  return {
    videoId: vm.videoId,
    loading: vm.isLoading,
    metadataPending: vm.watchNextPending,
    title,
    titleSpans: info && known ? htmlToSpans(info.titleHtml) : [{ text: title }],
    // DeArrow replaced the title, which the creator's can take the place of
    deArrow: vm.deArrowTitle === null ? null : { showsOriginal: vm.showOriginalTitle, label: info?.deArrowToggleTitle ?? '' },
    thumbnail: vm.thumbnail || null,
    channel: {
      id: vm.channelId,
      name: vm.channelName,
      summary: info?.collaboratorSummaryName ?? vm.channelName,
      thumbnail: vm.channelThumbnail || null,
      verified: vm.channelVerified,
      verifiedArtist: vm.channelVerifiedArtist,
      subscribersText: vm.channelSubscriptionCountText === '' || getters.getHideChannelSubscriptions
        ? null
        : t('Global.Counts.Subscriber Count', { count: vm.channelSubscriptionCountText }, vm.channelSubscriptionCount ?? 2),
      // For the button that subscribes, which has no room for more than the number
      subscriberCount: getters.getHideChannelSubscriptions ? '' : vm.channelSubscriptionCountText,
      pending: info?.showChannelSkeleton ?? true,
      hidden: getters.getHideUploader,
      showsSubscribe: !getters.getHideUnsubscribeButton,
      route: channelLinks && vm.channelId ? `/channel/${vm.channelId}` : null,
      collaborators: vm.channelCollaborators.length > 1
        ? vm.channelCollaborators.map((/** @type {any} */ { id, name, thumbnail, subtitle }) => ({ id, name, thumbnail: thumbnail ?? null, subtitle: subtitle ?? null }))
        : [],
    },
    stats: statistics(readPart(session, 'stats')),
    compactStats: statistics(readPart(session, 'compactStats')),
    published: vm.videoPublished || null,
    lengthSeconds: vm.videoLengthSeconds,
    isLive: vm.isLive,
    isLiveContent: vm.isLiveContent,
    isUpcoming: vm.isUpcoming,
    isPremiere: vm.isPremiere,
    isPostLiveDvr: vm.isPostLiveDvr,
    isShort: vm.isShort,
    isMusic: vm.isMusicVideo,
    badges: {
      unlisted: vm.isUnlisted,
      ageRestricted: vm.isFamilyFriendly === false,
      aiGenerated: vm.hasAiGeneratedContent,
      sponsorBlock: getSponsorBlockVideoLabelText(vm.sponsorBlockFullVideoCategory),
    },
    description: description && descriptionView(description, vm.videoDescriptionMode),
    disclosures: (vm.contentDisclosures ?? []).map((/** @type {any} */ { label, description: text, attribution }) => ({
      label,
      description: text ?? '',
      attribution: attribution ?? null,
    })),
    infoPanels: vm.infoPanels ?? [],
    license: vm.license || null,
    category: vm.videoCategory || null,
    tags: vm.videoTags.map((/** @type {string} */ tag) => ({
      text: tag,
      route: getters.getHideSearchBar || !description ? null : resolveRoute({ path: `/search/${encodeURIComponent(tag)}`, query: description.searchSettings }).fullPath,
    })),
    games: (description?.shownGames ?? []).map((/** @type {any} */ game) => ({
      title: game.title,
      subtitle: game.subtitle ?? null,
      thumbnail: game.thumbnail ?? null,
      route: game.channelId ? `/channel/${game.channelId}` : null,
    })),
    music: (description?.shownMusicTracks ?? []).map((/** @type {any} */ track) => ({
      title: track.title,
      artist: track.artist || null,
      album: track.album || null,
      label: track.label || null,
      license: track.license || null,
      thumbnail: track.thumbnail ?? null,
      route: track.videoId ? `/watch/${track.videoId}` : track.playlistId ? `/playlist/${track.playlistId}` : null,
      artistRoute: track.channelId ? `/channel/${track.channelId}` : null,
    })),
    sections: vm.videoDescriptionSections.map((/** @type {any} */ section) => ({
      title: section.title,
      items: section.items.map((/** @type {any} */ item) => ({
        title: item.title,
        details: item.details ?? [],
        thumbnail: item.thumbnail ?? null,
        route: item.playlistId ? `/playlist/${item.playlistId}` : null,
      })),
    })),
    summary: vm.aiVideoSummaryMode === 'hide' || vm.videoSummary.length === 0
      ? null
      : { paragraphs: vm.videoSummary, expanded: vm.aiVideoSummaryMode === 'expanded' },
    chapters: chapters(vm),
    premiereDate: toTime(vm.premiereDate),
    linkedVideo: vm.shortsLinkedVideo ? { videoId: vm.shortsLinkedVideo.videoId, title: vm.shortsLinkedVideo.title ?? '' } : null,
    addToPlaylist: { ...vm.addToPlaylistVideoData, premiereDate: toTime(vm.premiereDate) },
  }
}

/** The likes and dislikes, with the account's own. @param {import('../WatchSession.js').WatchSession} session */
export function likesView(session) {
  const likes = readPart(session, 'likes')
  const info = readPart(session, 'info')
  if (!likes || !info) return null
  const { canRate, hideVideoLikesAndDislikes: hidden } = likes
  if (hidden && !canRate) return null
  const format = (/** @type {number | null} */ count) => hidden || count === null ? null : likes.formatCount(count)
  // The panels of fullscreen show the whole counts, also on phones, whose toolbar shortens them.
  const formatInFull = (/** @type {number | null} */ count) => hidden || count === null ? null : formatNumber(count)
  const likeCount = canRate ? likes.shownLikeCount : likes.props.likeCount
  const dislikeCount = canRate ? likes.shownDislikeCount : likes.props.dislikeCount
  return {
    canRate,
    pending: info.showLikesSkeleton,
    rating: likes.rating,
    likes: format(likeCount),
    dislikes: format(dislikeCount),
    fullLikes: formatInFull(likeCount),
    fullDislikes: formatInFull(dislikeCount),
    likePercentage: hidden ? null : likes.likePercentageRatio,
  }
}
