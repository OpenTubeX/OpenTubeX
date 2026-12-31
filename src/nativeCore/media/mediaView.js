// @ts-check
// What the app shows of media of another site, formatted. `mediaPage` is the
// page's own part. The others have the shapes of watch/views, as the player
// shows both kinds of pages with the same controls.
import { proxyRefs } from 'vue'
import store from '../../renderer/store/index'
import { formatDurationAsTimestamp } from '../../renderer/helpers/durationFormat'
import { getAudioTrackName } from '../../renderer/helpers/channel-preferences'
import { canChooseLocalFiles } from '../../renderer/platform/localFiles'
import { mayBeBlockedProxy } from '../../renderer/helpers/proxyBlockHint'
import { isYtDlpMediaUrl } from '../../ytDlpMediaUrl.js'
import { getPlatformChannelRoute } from '../../platforms/routes.js'
import { iconName } from '../format/icons.js'
import { routeText } from '../format/routes.js'
import { t } from '../format/text.js'
import { toListVideo } from '../watch/views/listVideo.js'
import { panelPlaces } from '../watch/views/panelPlaces.js'
import { toolbarAction } from '../watch/views/toolbarAction.js'
import { descriptionView } from '../watch/views/video.js'
import { defaultCaptionIndex } from './mediaSource.js'

/** @typedef {import('./MediaSession.js').MediaSession} MediaSession */
/** @typedef {import('./MediaSession.js').MediaPage} MediaPage */

/** @param {MediaSession} session @param {string} name @returns {any} the bindings of a part, whose refs read as their values */
export function readPart(session, name) {
  const part = session.parts[name]
  return part ? proxyRefs(part) : null
}

/** A link of the shared page: a page of the app, or the address of a website. @param {any} attributes */
function toLink(attributes) {
  if (attributes.to) return { route: routeText(attributes.to), url: null }
  return attributes.href ? { route: null, url: attributes.href } : null
}

/** @param {MediaPage} page */
function creator(page) {
  if (!(page.creatorName || page.creatorChannel) || page.hideUploader) return null
  const channel = page.followableCreatorChannel
  return {
    name: page.creatorName,
    avatar: page.creatorAvatarUrl || null,
    isLive: page.isLiveNow,
    link: toLink(page.creatorLinkAttributes),
    follow: channel && !page.hideUnsubscribeButton ? { platform: channel.platform, id: channel.id } : null,
    liveWith: page.streamCollaborators.map((/** @type {any} */ { id, name, avatar }) => ({ id, name, avatar: avatar ?? null, linked: page.enableChannelLinks })),
    liveWithLabel: t('Video.Stream Together.Live With'),
  }
}

/** The line of facts below the title. @param {MediaPage} page */
function metrics(page) {
  const watching = page.concurrentViewCount === null
    ? null
    : t('Global.Counts.Watching Count', { count: page.formattedConcurrentViewCount }, page.concurrentViewCount)
  const together = page.streamCollaborators.length > 0
  const category = page.liveCategory
  return [
    page.hostname && { icon: 'globe', text: page.hostname, url: page.mediaUrl },
    page.publishedAt !== null && { icon: 'calendar-days', text: page.formattedPublishedDate, label: `${page.publishedDateLabel} ${page.formattedPublishedDate}` },
    page.liveStartedAt !== null
      ? { icon: 'clock', text: '', startedAt: page.liveStartedAt, label: t('Video.Stream Uptime') }
      : page.publishedTimeAgo && { icon: 'clock', text: page.publishedTimeAgo },
    page.formattedViewCount && { icon: 'eye', text: page.formattedViewCount },
    watching && { icon: 'users', text: watching, opensTogether: together },
    // With hidden view counts, the label lists the channels instead
    together && { icon: 'tower-broadcast', text: t('Video.Stream Together.Title'), opensTogether: watching === null },
    category && { icon: 'icons', text: category.name, label: `${t('Description.Video Category')} ${category.name}`, route: category.route ? routeText(category.route) : null },
    page.metadata.categories?.length > 0 && { icon: 'icons', text: page.metadata.categories.join(', '), label: `${t('Description.Video Category')} ${page.metadata.categories.join(', ')}` },
  ].filter(Boolean)
}

/** @param {MediaSession} session */
function likes(session) {
  const part = readPart(session, 'likes')
  if (!part || part.hideVideoLikesAndDislikes) return null
  const { likeCount, dislikeCount } = part.props
  if (likeCount === null && dislikeCount === null) return null
  return {
    fullLikes: likeCount === null ? null : part.formatCount(likeCount),
    dislikes: dislikeCount === null ? null : part.formatCount(dislikeCount),
    fullDislikes: dislikeCount === null ? null : part.formatCount(dislikeCount),
    likePercentage: part.likePercentageRatio,
  }
}

/** Settings to remember for the channel. @param {MediaSession} session */
function channelSettings(session) {
  return (readPart(session, 'channelSettings')?.actions ?? []).map((/** @type {any} */ { value, label, settingLabel, icon, saved, disabled }) => ({
    type: value,
    label,
    icon: iconName(icon),
    enabled: !disabled,
    forgetLabel: saved ? t('Display Label', { label: t('Settings.Channel Settings.Forget Value'), value: settingLabel }) : null,
  }))
}

/** The buttons below the media. @param {MediaSession} session */
function actions(session) {
  const page = /** @type {MediaPage} */ (session.vm.value)
  const { mediaPlaylistSaving: saving } = page
  const { quickBookmark, liveChat, transcript, openOnDevice, customizeLayout } = page.toolbarActions
  const listed = (/** @type {string} */ id, /** @type {any} */ action) => action?.visible && { id, ...toolbarAction(action) }
  return [
    saving.canSave.value && { id: 'addToPlaylist', label: t('User Playlists.Add to Playlist'), icon: iconName(saving.addToPlaylistIcon.value), active: false },
    quickBookmark.visible && { id: 'quickBookmark', label: quickBookmark.label, icon: iconName(quickBookmark.icon), active: saving.isQuickBookmarked.value },
    channelSettings(session).length > 0 && { id: 'channelSettings', label: t('Video.Save Channel Setting'), icon: 'floppy-disk', active: false },
    listed('liveChat', liveChat),
    listed('transcript', transcript),
    listed('openOnDevice', openOnDevice),
    // Phones have none.
    listed('customizeLayout', customizeLayout),
    !page.hideSharingActions && { id: 'share', label: t('Share.Share Video'), icon: 'share-nodes', active: false },
    page.downloadAvailable && { id: 'download', label: t('Downloads.Download'), icon: 'download', active: false },
  ].filter(Boolean)
}

/** @param {MediaPage} page */
function errorCard(page) {
  if (!page.errorMessage) return null
  const { getters } = store
  return {
    title: page.info?.title || page.hostname || page.mediaLabel || t('Change Format.Stream Source'),
    origin: page.info?.title && page.hostname ? page.hostname : null,
    message: page.errorMessage,
    hint: mayBeBlockedProxy(page.errorMessage, getters.getUseProxy) ? t('Settings.Proxy Settings.Proxy May Be Blocked') : null,
    retry: isYtDlpMediaUrl(page.mediaUrl) ? t("User Playlists.SinglePlaylistView['Retry']") : null,
    chooseFile: page.localFileGone && canChooseLocalFiles.value ? t('Local Files.Choose File') : null,
    retryWithCookies: page.canRetryWithCookies ? t('Video.Try With Configured Cookies') : null,
  }
}

/** @param {MediaPage} page */
function chapters(page) {
  return page.chapters.map((/** @type {any} */ chapter) => ({
    title: chapter.title,
    startSeconds: chapter.startSeconds,
    endSeconds: chapter.endSeconds ?? null,
    timestamp: formatDurationAsTimestamp(chapter.startSeconds),
    thumbnail: chapter.image ?? null,
  }))
}

/** The page. @param {MediaSession} session */
export function mediaPage(session) {
  const page = session.vm.value
  if (!page) return null
  const chatTarget = page.twitchChatTarget
  const chat = page.chatAvailable && chatTarget
    ? { title: chatTarget.type === 'replay' ? t('Video.Live Chat Replay') : t('Video.Live Chat'), isReplay: chatTarget.type === 'replay' }
    : null
  if (page.showsMediaState) {
    return {
      url: page.mediaUrl,
      loading: page.loading ? { origin: page.hostname || null } : null,
      error: page.loading ? null : errorCard(page),
      chat,
      panels: panels(page),
    }
  }
  if (!page.info) return null
  if (page.ageRestricted) return { url: page.mediaUrl, isAgeRestricted: true, panels: panels(page) }
  return {
    url: page.mediaUrl,
    ambient: Boolean(page.ambientModeActive),
    title: page.info.title || page.mediaUrl,
    upcoming: page.source ? null : t('Video.Upcoming'),
    badges: page.statusBadges,
    metrics: metrics(page),
    engagement: page.engagement.map((/** @type {any} */ { icon, text }) => ({ icon: iconName(icon), text })),
    creator: creator(page),
    together: page.streamCollaborators.length > 0
      ? {
          summary: page.streamTogetherSummary,
          channels: page.streamTogetherRows.map((/** @type {any} */ row, /** @type {number} */ index) => ({
            id: row.id,
            name: row.name,
            avatar: row.thumbnail || null,
            viewers: row.subtitle || null,
            route: routeText(getPlatformChannelRoute('twitch', index === 0 ? page.liveStreamInfo?.channelId ?? row.id : page.streamCollaborators[index - 1].id)),
          })),
        }
      : null,
    metadata: { title: t('Video.Metadata'), rows: page.metadataRows.map((/** @type {any} */ { label, value }) => ({ label, value: String(value) })) },
    chat,
    panels: panels(page),
    downloadInput: { externalUrl: page.mediaUrl, title: page.info.title || page.mediaUrl, thumbnail: page.thumbnail || null, mediaInfo: page.info },
  }
}

/** @param {MediaPage} page */
function panels(page) {
  const loaded = !page.showsMediaState && page.info !== null
  return {
    open: page.mobilePanel,
    chat: loaded && Boolean(page.chatAvailable),
    chatOpen: Boolean(page.chatAvailable) && page.chatOpen,
    transcript: loaded && page.transcriptAvailable,
    transcriptOpen: loaded && page.transcriptPanelOpen,
    chapters: loaded && page.chapters.length > 0,
    chaptersOpen: loaded && page.chaptersPanelOpen,
    playlist: page.playlistPanelAvailable,
    queue: page.queueAvailable,
    theater: page.useTheatreMode,
  }
}

/** The state of the page as watch/views/state.js words it. @param {MediaSession} session */
export function mediaState(session) {
  const page = session.vm.value
  if (!page) return null
  const shown = panels(page)
  return {
    videoId: page.historyId ?? page.mediaUrl,
    route: session.shownRoute,
    loading: page.loading,
    streamsPending: null,
    connection: null,
    hasPlayer: session.player.value !== null,
    hiddenAsAgeRestricted: page.ageRestricted && !page.showsMediaState,
    isPrivate: false,
    error: page.loading || !page.errorMessage ? null : { message: page.errorMessage, icon: 'circle-exclamation', customIcon: false, hint: null, actions: [] },
    upcoming: null,
    paidTrailer: null,
    offline: page.source?.localFile === true,
    actions: page.showsMediaState || !page.info ? [] : actions(session),
    channelSettings: channelSettings(session),
    likes: likes(session),
    quickBookmark: null,
    formats: null,
    panels: {
      open: shown.open,
      comments: false,
      transcript: shown.transcript,
      transcriptOpen: shown.transcriptOpen,
      chat: shown.chat,
      chatOpen: shown.chatOpen,
      chatIsReplay: page.twitchChatTarget?.type === 'replay',
      playlist: shown.playlist,
      queue: store.getters.getWatchQueueLength,
      nextInQueue: page.nextInQueueTitle ?? null,
      chapters: shown.chapters,
      chaptersOpen: shown.chaptersOpen,
      sponsorBlock: false,
      sponsorBlockOpen: false,
      metadataOpen: false,
      commentsOpen: false,
      highlightedComment: null,
    },
    places: panelPlaces(page.pageLayout, page.isPanelShown),
    theater: { possible: page.pageLayout.startColumnShown || page.pageLayout.endColumnShown, enabled: page.useTheatreMode },
    secondaryReady: true,
    commentPreviews: [],
    commentPreviewsPending: false,
    playing: session.player.value?.state.report.paused === false,
    chapterIndex: page.currentChapterIndex,
    loopedChapter: page.loopedChapterIndex,
    shorts: null,
    playback: {
      rate: page.currentPlaybackRate,
      quality: page.currentVideoQuality,
      audioTrack: page.currentAudioTrack === null ? null : getAudioTrackName(page.currentAudioTrack, t),
      subtitles: page.currentSubtitlesState,
    },
    channelWhitelisted: false,
  }
}

/** What the player shows and offers, as watch/views/source.js words it. @param {MediaSession} session */
export function mediaPlayerInfo(session) {
  const page = session.vm.value
  const next = page.companionLoopsEndlessly || page.isCoub ? null : page.nextQueuedItem
  return {
    videoId: page.historyId ?? page.mediaUrl,
    externalUrl: page.mediaUrl,
    title: page.info?.title || page.hostname,
    artist: page.musicPlayerArtist,
    channelId: page.channelPreferenceKey,
    channelName: page.creatorName,
    channelThumbnail: page.creatorAvatarUrl || null,
    thumbnail: page.thumbnail || null,
    duration: page.info?.duration ?? null,
    aspectRatio: null,
    isMusic: false,
    musicMediaType: null,
    musicMode: page.musicMode,
    shortsPlayer: false,
    paidPromotionMs: null,
    endScreen: [],
    canSkipNext: page.nextQueuedItem !== null,
    canSkipPrevious: page.canSkipToPrevious,
    autoplay: { possible: false, enabled: false },
    countdown: null,
    upNext: next ? toListVideo(next, { tabId: session.tabId }) : null,
    waitingForConnection: false,
    recoveryNotice: null,
    downloaded: page.source?.localFile === true,
    offline: page.source?.localFile === true,
    ambientMode: Boolean(page.ambientModeActive),
  }
}

/** @param {any} caption */
const toCaption = ({ url, language, label, mimeType, isAutoGenerated, isEmbedded }) => ({
  id: url,
  url,
  label,
  language,
  mimeType,
  isAutoGenerated: isAutoGenerated === true,
  isDubbed: false,
  isAutotranslated: false,
  translationName: null,
  originalLanguage: null,
  isEmbedded: isEmbedded === true,
})

/** What belongs to the timeline, as watch/views/source.js words it. @param {MediaPage} page */
export function mediaTimeline(page) {
  const { source } = page
  return {
    videoId: page.historyId ?? page.mediaUrl,
    captions: (source?.captions ?? []).map(toCaption),
    captionTranslations: (source?.captionTranslations ?? []).map(toCaption),
    captionIndex: defaultCaptionIndex(page),
    preferredCaptionIndex: page.getPreferredCaptionIndex(source?.captions ?? []),
    storyboard: source?.storyboardSrc ?? null,
    popularity: [],
    annotations: [],
  }
}

/** The parts of watch/views/video.js that a player shows. @param {MediaSession} session */
export function mediaVideo(session) {
  const page = session.vm.value
  if (!page) return null
  const title = page.info?.title ?? ''
  const description = readPart(session, 'description')
  const { tags = [], license = null } = description?.props ?? {}
  return {
    videoId: page.historyId ?? page.mediaUrl,
    loading: page.loading,
    metadataPending: false,
    title,
    titleSpans: [{ text: title }],
    deArrow: null,
    thumbnail: page.thumbnail || null,
    channel: {
      id: page.channelPreferenceKey,
      name: page.creatorName,
      summary: page.creatorName,
      thumbnail: page.creatorAvatarUrl || null,
      verified: false,
      verifiedArtist: false,
      subscribersText: null,
      pending: page.loading,
      hidden: page.hideUploader,
      showsSubscribe: false,
      route: toLink(page.creatorLinkAttributes)?.route ?? null,
      collaborators: [],
    },
    stats: null,
    compactStats: null,
    published: null,
    lengthSeconds: page.info?.duration ?? 0,
    isLive: page.source?.isLive === true,
    isLiveContent: page.source?.isLive === true,
    isUpcoming: page.info?.liveStatus === 'is_upcoming',
    isPremiere: false,
    isPostLiveDvr: false,
    isShort: false,
    isMusic: false,
    badges: { unlisted: false, ageRestricted: false, aiGenerated: false, sponsorBlock: null },
    description: description && descriptionView(description, store.getters.getVideoDescriptionMode),
    disclosures: [],
    infoPanels: [],
    license,
    category: null,
    tags: tags.map((/** @type {string} */ tag) => ({
      text: tag,
      route: description?.hideSearchBar ? null : routeText({ path: `/search/${encodeURIComponent(tag)}`, query: description?.searchSettings }),
    })),
    games: [],
    music: [],
    sections: [],
    summary: null,
    chapters: { title: t('Chapters.Chapters'), note: null, items: chapters(page) },
    premiereDate: null,
    linkedVideo: null,
    addToPlaylist: page.mediaPlaylistEntry,
  }
}
