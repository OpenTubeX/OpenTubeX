import { computed } from 'vue'
import store from '../../../store/index'
import { getLocalFileId } from '../../../../localFiles.js'
import { getAvailableFullscreenActions } from '../../../helpers/fullscreenActions'

/**
 * Which buttons show beside the video in full screen and full window, and what they do.
 * @param {import('./playerContext').PlayerContext & {
 *   sponsorBlock: import('./useSponsorBlockSegments').SponsorBlockSegments,
 * }} options
 */
export function useFullscreenActions({ props, emit, video, isLive, sponsorBlock }) {
  const showFullscreenShareAction = computed(() => !store.getters.getHideSharingActions && getLocalFileId(props.externalUrl) === null)
  const showFullscreenPlaylistAction = computed(() => !store.getters.getHidePlaylists)
  const visibleFullscreenActions = computed(() => getAvailableFullscreenActions(store.getters.getFullscreenActions, {
    queue: props.queueAvailable,
    download: props.downloadAvailable,
    recommendations: props.recommendationsAvailable,
    playlist: props.watchingPlaylist,
    liveChat: props.liveChatAvailable,
    comments: props.commentsAvailable,
    sponsorBlock: sponsorBlock.useSponsorBlock.value && !props.isUpcoming,
    transcript: props.transcriptAvailable && props.captions.length > 0 && !isLive.value && !props.isUpcoming,
    share: showFullscreenShareAction.value,
    addToPlaylist: showFullscreenPlaylistAction.value && props.playlistVideoData != null,
    quickBookmark: props.quickBookmarkEnabled,
  }))
  const isInAnyPlaylist = computed(() => store.getters.getPlaylistVideoCounts.has(props.videoId))

  function getShareTimestamp() {
    const currentTime = Math.floor(video.value?.currentTime ?? 0)
    return Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0
  }

  function openDownload() {
    if (props.downloadAvailable) emit('open-download')
  }

  function toggleQuickBookmark() {
    emit('toggle-quick-bookmark')
  }

  return {
    showFullscreenPlaylistAction,
    visibleFullscreenActions,
    isInAnyPlaylist,
    getShareTimestamp,
    openDownload,
    toggleQuickBookmark,
  }
}

/** @typedef {ReturnType<typeof useFullscreenActions>} FullscreenActions */
