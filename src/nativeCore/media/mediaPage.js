// @ts-check
// The page for media of other sites without its interface: the logic of the
// WebView interface (src/renderer/views/ExternalMedia), with a render function
// that mounts the parts that hold logic, under the conditions of its template.
// Both apps share the loading, the history and what plays next this way.
import { h, proxyRefs, ref, shallowRef, watch } from 'vue'
import { useTwitchLiveAds } from '../../renderer/components/FtShakaVideoPlayer/opentubex/useTwitchLiveAds'
import {
  WatchChannelSettingsButton,
  WatchVideoDescription,
  WatchVideoLikes,
  WatchVideoPlaylist,
  WatchVideoTranscript,
} from '../watch/components.js'
import { headless } from '../watch/headless.js'
import { createPlayerComponent } from '../watch/player.js'
import { ExternalMedia } from './components.js'
import { addMediaElement } from './mediaElement.js'
import { createTwitchChatComponent } from './twitchChat.js'

/** What of an ad reaches the shared code, which looks for ads in playlists. The native player found one there already. */
const AD_BREAK = new TextEncoder().encode('#EXTM3U\n#EXT-X-CUE-OUT\n').buffer

/**
 * @typedef {import('../watch/watchPage.js').PageHost} MediaHost
 *
 * @param {MediaHost} host
 * @param {(page: Record<string, any>) => void} onPage gets the page's bindings, whose refs read as their values
 */
export function createMediaPage(host, onPage) {
  /** @type {any} */
  let page = null
  /** The playlist that replaced the one of the source, to leave out ads. */
  const liveManifest = shallowRef(/** @type {string | null} */ (null))
  /** Counts its changes, which the player loads. */
  const sourceKey = ref(0)

  const Player = createPlayerComponent({
    ...host.player,
    tabId: host.tabId,
    getSource: () => host.getSource({ page, manifest: liveManifest.value }),
    extend: addMediaElement,
  })
  const parts = {
    ...Object.fromEntries(Object.entries({
      likes: WatchVideoLikes,
      channelSettings: WatchChannelSettingsButton,
      description: WatchVideoDescription,
      transcript: WatchVideoTranscript,
      playlist: WatchVideoPlaylist,
    }).map(([name, component]) => [name, headless(component, bindings => host.onPart(name, bindings))])),
    chat: createTwitchChatComponent(host),
  }

  const { setup, ...component } = /** @type {any} */ (ExternalMedia)
  return {
    ...component,
    /** @param {any} props @param {any} context */
    setup(props, context) {
      const bindings = setup(props, context)
      page = proxyRefs(bindings)
      onPage(page)

      const playManifest = (/** @type {string | null} */ manifest) => {
        liveManifest.value = manifest
        sourceKey.value++
        return true
      }
      /** @type {ReturnType<typeof useTwitchLiveAds> | null} */
      let ads = null
      // Each load starts with its own playlist, which can have replaced that of yt-dlp.
      watch(bindings.source, (source, _previous, onCleanup) => {
        // A playlist that was requested for the previous source can still arrive.
        let current = true
        onCleanup(() => { current = false })
        liveManifest.value = null
        let fallback = source?.twitchLiveFallbackSrc ?? null
        ads = source?.twitchLiveLogin
          ? useTwitchLiveAds({
              getLogin: () => source.twitchLiveLogin,
              startsReplaced: fallback !== null,
              isLiveSource: () => true,
              replaceLiveSource(manifest) {
                if (!current) return false
                fallback = liveManifest.value ?? source.manifestSrc
                return playManifest(manifest)
              },
              restoreLiveSource: () => fallback !== null && playManifest(fallback),
              reportLoadError(error) { if (current) page.playerErrorHandler(error) },
            })
          : null
      }, { immediate: true, flush: 'sync' })

      // Phones load the chat once its sheet or its fullscreen panel opens, and keep it from then on.
      const chatWanted = ref(false)
      watch(bindings.mobilePanel, panel => { if (panel === 'chat') chatWanted.value = true })

      // Like on the watch page, what a sheet showed stands beside the media once there is room for it.
      watch(() => host.layout.phone, phone => { if (!phone) page.mobilePanel = null })

      // The app knows how much room there is. The page measures the window of the core, which never shows, and does so again when settings change.
      watch([() => host.layout.columns, bindings.theatreLayoutAvailable], ([columns]) => {
        bindings.theatreLayoutAvailable.value = columns > 0
      }, { immediate: true, flush: 'sync' })

      // Unlike YouTube's, the page has no videos to recommend, which code for both of them asks about
      bindings.hideRecommendedVideos = true
      bindings.nativePlayer = {
        sourceKey,
        chatWanted,
        handleAd: () => ads?.handleMediaPlaylistResponse(/** @type {any} */ ({ data: AD_BREAK })),
        /** @param {any} error */
        handleError(error) {
          if (!ads?.handleLoadError(error)) page.playerErrorHandler(error)
        },
        /** @param {{ undecodedTrack: 'sound' | 'picture' | null }} loaded */
        handleLoaded({ undecodedTrack }) {
          ads?.handleLoaded()
          // Streams that cannot be rewound play at normal speed.
          page.playbackRateControlsShown ??= !page.source.isLive || Boolean(page.source.twitchLiveRecording)
          page.handleMediaLoaded()
          page.noticeUndecodedTrack(undecodedTrack)
        },
      }
      return bindings
    },
    /**
     * Like a compiled template, which reads the bindings of the script from its last parameter.
     * @param {any} _context
     * @param {any} _cache
     * @param {any} _props
     * @param {any} vm
     */
    render(_context, _cache, _props, vm) {
      if (vm.ageRestricted && !vm.showsMediaState) return null
      return [renderPlayer(vm, Player), ...renderParts(vm, parts, host)]
    },
  }
}

/** @param {any} vm @param {any} Player */
function renderPlayer(vm, Player) {
  const { source, nativePlayer } = vm
  if (vm.showsMediaState || !source) return null
  return h(Player, {
    ref: 'player',
    key: vm.loadGeneration,
    videoId: vm.historyId ?? vm.mediaUrl,
    externalUrl: vm.mediaUrl,
    channelId: vm.channelPreferenceKey,
    format: source.manifestSrc ? (source.audioOnly ? 'audio' : 'dash') : 'legacy',
    playbackSourceKey: nativePlayer.sourceKey.value,
    startTime: vm.startTime,
    isLive: source.isLive,
    offline: source.localFile === true,
    presented: vm.isTabPresented ?? true,
    openedInBackground: vm.openedInBackground,
    autoplayRequested: vm.queuedAutoplay,
    suppressAutoplay: vm.pausedForRecovery,
    onError: nativePlayer.handleError,
    onTwitchAd: nativePlayer.handleAd,
    onLoaded: nativePlayer.handleLoaded,
    onPlay: vm.handlePlay,
    // Not every start of playback reports that the viewer asked for it.
    onPlaying: vm.handlePlay,
    onPause: vm.handlePlaybackStopped,
    onWaiting: vm.handleBuffering,
    onEnded: vm.handleMediaEnded,
    onTimeupdate: vm.updateCurrentTime,
    onSeeking: (/** @type {number | undefined} */ position) => { if (position !== undefined) vm.handleSeeking(position) },
    onViewerSeek(/** @type {number} */ position) {
      vm.handleSeeking(position)
      vm.handleViewerSeek()
    },
    onSeeked: vm.handleSeeked,
    onVolumeUpdated: vm.updateVolume,
    onVolumeUserSet: (/** @type {number} */ value) => vm.handleChannelPreferenceUserSet('volume', value),
    onVolumeBoostUpdated: (/** @type {number | null} */ value) => { vm.currentVolumeBoost = value },
    onPlaybackRateUpdated: vm.updatePlaybackRate,
    onPlaybackRateControlsChange: (/** @type {boolean} */ shown) => { vm.playbackRateControlsShown = shown },
    onPlaybackRateUserSet: (/** @type {number} */ value) => vm.handleChannelPreferenceUserSet('playbackSpeed', value),
    onVideoQualityUpdated: (/** @type {string} */ value) => { vm.currentVideoQuality = String(value) },
    onVideoQualityUserSet: (/** @type {string} */ value) => vm.handleChannelPreferenceUserSet('videoQuality', String(value)),
    onAudioTrackUpdated: (/** @type {string | null} */ value) => { vm.currentAudioTrack = value },
    onAudioTrackUserSet: vm.handleAudioTrackUserSet,
    onSubtitlesStateUpdated: (/** @type {boolean} */ value) => { vm.currentSubtitlesState = value },
    onSubtitlesStateUserSet: vm.handleSubtitlesStateUserSet,
    onLoopedChapterChange: (/** @type {number | null} */ index) => { vm.loopedChapterIndex = index },
  })
}

/**
 * @param {any} vm
 * @param {Record<string, any>} parts
 * @param {MediaHost} host
 */
function renderParts(vm, parts, host) {
  const loaded = !vm.showsMediaState && vm.info
  const target = vm.twitchChatTarget
  return [
    loaded && h(parts.likes, { likeCount: vm.metadata.likeCount ?? null, dislikeCount: vm.metadata.dislikeCount ?? null }),
    loaded && vm.source && h(parts.channelSettings, {
      channelId: vm.channelPreferenceKey,
      currentPlaybackRate: vm.currentPlaybackRate,
      currentVideoQuality: vm.currentVideoQuality,
      currentAudioTrack: vm.currentAudioTrack,
      currentSubtitlesState: vm.currentSubtitlesState,
      currentVolume: vm.currentVolume,
      currentVolumeBoost: vm.currentVolumeBoost,
      // Phones and tablets only have the volume of the device.
      types: vm.channelPreferenceTypes.filter((/** @type {string} */ type) => type !== 'volume'),
      onSave: vm.saveChannelPreferenceManually,
    }),
    loaded && vm.hasDescription && h(parts.description, {
      description: vm.descriptionHtml,
      tags: vm.metadata.tags ?? [],
      tagPlatform: vm.followableCreatorChannel?.platform ?? null,
      license: vm.metadata.license ?? null,
      alwaysExpanded: true,
    }),
    loaded && vm.transcriptPanelOpen && h(parts.transcript, {
      captions: vm.transcriptCaptions,
      currentTime: vm.getCurrentTime,
      preferredCaptionIndex: vm.preferredTranscriptCaptionIndex,
      videoTitle: vm.info.title ?? '',
      onTimestampEvent: vm.playTranscriptSegment,
    }),
    loaded && vm.chatAvailable && vm.chatOpen && (vm.nativePlayer.chatWanted.value || !host.layout.phone) && h(parts.chat, {
      ref: 'twitchChat',
      key: `${target.type}:${target.id}`,
      target,
      savedChat: vm.savedChat,
      timeOffset: vm.chatTimeOffset,
      channelName: vm.creatorName,
      currentTime: vm.getCurrentTime,
      seekCount: vm.seekCount,
      seeking: vm.seeking,
      onClose: vm.closeChat,
    }),
    // It stays while media loads, so it can skip media that fails to load.
    vm.playlistPanelAvailable && h(parts.playlist, {
      ref: 'watchVideoPlaylist',
      watchViewLoading: vm.loading,
      playlistId: vm.mediaPlaylist.playlist.value._id,
      playlistType: 'user',
      videoId: vm.historyId,
      playlistItemId: vm.mediaPlaylist.playlistItemId.value,
      onPausePlayer: () => vm.player?.pause(),
      onRestartCurrentVideo: vm.restartMedia,
      onSkipAvailabilityChange: (/** @type {object} */ availability) => { vm.playlistSkipAvailability = availability },
    }),
  ]
}
