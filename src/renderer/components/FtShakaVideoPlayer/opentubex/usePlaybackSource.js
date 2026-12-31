import { getAndroidAppActive, waitForAndroidAppState } from '../../../helpers/appVisibility.js'
import { ref, shallowRef, watch } from 'vue'
import shaka from 'shaka-player'
import { interruptSourceLoad } from '../../../helpers/player/androidMediaErrors'
import { getUndecodablePacketSkip, isRejectedPacketError } from '../../../helpers/player/undecodablePackets'
import { retainIosMediaSources } from '../../../helpers/player/dlnaCast'
import store from '../../../store/index'
import { tabMediaCoordinator } from '../../../tabs/TabMediaCoordinator'
import { deduplicateAudioTracks, findMostSimilarAudioBandwidth, logShakaError } from '../../../helpers/player/utils'
import { MANIFEST_TYPE_SABR } from '../../../helpers/player/SabrManifestParser'
import { getSavedChannelPreference } from '../../../helpers/channel-preferences'
import { getDashQualityFromDimensions } from '../../../helpers/player/videoQuality'
import { findMatchingTextTrack } from './useCaptionTracks'
import { playMedia } from './playMedia'
import { ErrorCategory, ErrorCode, ErrorSeverity } from './shakaEnums'

/**
 * Loads the video's source and its tracks. Switching the format, refreshed streams and damaged packets reload it, and the playback state, quality and captions are restored afterward.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackState: import('./playbackState').PlaybackState,
 *   abRepeat: ReturnType<typeof import('./useAbRepeat').useAbRepeat>,
 *   audioTracks: import('./useAudioTracks').AudioTracks,
 *   autoplay: import('./useAutoplay').Autoplay,
 *   captionTracks: import('./useCaptionTracks').CaptionTracks,
 *   errors: import('./usePlayerErrors').PlayerErrors,
 *   networkQuality: import('./useNetworkQualityLimit').NetworkQualityLimit,
 *   playbackIntent: import('./usePlaybackIntent').PlaybackIntent,
 *   playbackSpeed: import('./usePlayerPlaybackRate').PlayerPlaybackRate,
 *   playerConfig: import('./usePlayerConfig').PlayerConfig,
 *   presentationModes: import('./usePresentationModes').PresentationModes,
 *   qualitySelection: import('./useQualitySelection').QualitySelection,
 *   requests: import('./usePlayerRequests').PlayerRequests,
 *   seekBarMarkers: import('./useSeekBarMarkers').SeekBarMarkers,
 *   shortsControls: import('./useShortsControls').ShortsControls,
 *   thumbnails: import('./useChapterThumbnails').ChapterThumbnails,
 *   timestampNotes: import('./useTimestampNotes').TimestampNotes,
 *   waitCountdown: import('./useWaitCountdown').WaitCountdown,
 *   activeLegacyFormat: import('vue').ShallowRef<object | null>,
 *   getCurrentTime: () => any,
 *   hasMultipleAudioTracks: import('vue').Ref<boolean>,
 *   presentedOutsideTab: import('vue').ComputedRef<boolean>,
 *   shortsPaused: import('vue').Ref<boolean>,
 *   twitchLiveAds: ReturnType<typeof import('./useTwitchLiveAds').useTwitchLiveAds>,
 *   twitchLiveRewind: ReturnType<typeof import('./useTwitchLiveRewind').useTwitchLiveRewind>,
 * }} options
 */
export function usePlaybackSource({
  props,
  emit,
  tabId,
  mediaTabId,
  events,
  video,
  isActiveTab,
  isLive,
  hasLoaded,
  hasPlaybackPosition,
  playerPaused,
  showPoster,
  videoLayoutReady,
  getPlayer,
  getUi,
  playbackState,
  abRepeat,
  audioTracks,
  autoplay,
  captionTracks,
  errors,
  networkQuality,
  playbackIntent,
  playbackSpeed,
  playerConfig,
  presentationModes,
  qualitySelection,
  requests,
  seekBarMarkers,
  shortsControls,
  thumbnails,
  timestampNotes,
  waitCountdown,
  activeLegacyFormat,
  getCurrentTime,
  hasMultipleAudioTracks,
  presentedOutsideTab,
  shortsPaused,
  twitchLiveAds,
  twitchLiveRewind,
}) {
  /**
   * The subtitles state that was saved for this video's channel, if there is one.
   * @returns {boolean | null}
   */
  function getSavedChannelSubtitlesState() {
    const value = getSavedChannelPreference(store, props.channelId, 'subtitlesState')
    return typeof value === 'boolean' ? value : null
  }

  /** @type {number|null} */
  let restoreCaptionIndex = props.playerHandoffState?.captionIndex ?? null
  // An auto-translation picked in the menu, which isn't in props.captions and has to be added again
  let restoreCaptionTranslation = null

  /**
   * Hides the active caption before a source reload, as Shaka and the browser keep showing it, and
   * remembers it, including a translation that the reload removes, for once the new source loaded.
   * @returns {boolean} whether a caption was active
   */
  function holdActiveCaption() {
    const textTracks = getPlayer().getTextTracks()
    const activeCaptionIndex = textTracks.findIndex(caption => caption.active)
    if (activeCaptionIndex < 0) return false

    const activeCaption = captionTracks.captionSources.get(getPlayer())?.get(textTracks[activeCaptionIndex].id)
    restoreCaptionTranslation = activeCaption && !props.captions.some(caption => caption.id === activeCaption.id) &&
      props.captionTranslations.some(caption => caption.id === activeCaption.id)
      ? activeCaption
      : null
    restoreCaptionIndex = activeCaptionIndex
    getPlayer().selectTextTrack(null, false)
    return true
  }

  // The channel's subtitles state is more specific than the global default, so it wins
  const enableSubtitlesInitially = getSavedChannelSubtitlesState() ?? store.getters.getEnableSubtitlesByDefault

  // Caption tracks are added in parallel, so Shaka's track order can differ from props.captions.
  // Remember the caption itself to find its track once they are loaded.
  let initialCaption = null
  // Downloads can mount before their metadata brings the captions
  let mountedWithoutCaptions = props.captions.length === 0

  if (restoreCaptionIndex === null && enableSubtitlesInitially && props.captions.length > 0) {
    initialCaption = captionTracks.getCaptionToEnable()
    restoreCaptionIndex = initialCaption ? props.captions.indexOf(initialCaption) : 0
  }

  // The legacy formats that the player registers itself for iOS, and the streams
  // of yt-dlp's manifests, must keep loading while the source stays open.
  const loadedPlaybackSource = shallowRef(null)
  retainIosMediaSources(() => [loadedPlaybackSource.value])

  /**
   * The source load in progress, which settles without an error once it loaded, failed, or was replaced.
   * @type {Promise<void> | null}
   */
  let pendingSourceLoad = null
  let sourceLoadRequests = 0
  /** @type {AbortController | null} */
  let foregroundLoadAbortController = null

  /** Ends a src= load that waits for its file, so that another source can replace it. */
  async function interruptPendingSourceLoad() {
    if (pendingSourceLoad === null || getPlayer()?.getLoadMode() !== shaka.Player.LoadMode.SRC_EQUALS) return
    interruptSourceLoad(video.value)
    // Shaka unloads the failed source, which would cancel a load that started meanwhile
    await pendingSourceLoad
  }

  /**
   * @param {string} url
   * @param {number|null} startTime
   * @param {string} mimeType
   */
  async function loadPlaybackSource(url, startTime, mimeType) {
    foregroundLoadAbortController?.abort()
    const loadingPlayer = getPlayer()
    const mediaElement = video.value
    const request = ++sourceLoadRequests
    if (pendingSourceLoad !== null) {
      await interruptPendingSourceLoad()
      // A newer request doesn't wait while Shaka already unloads the pending source
      if (loadingPlayer !== getPlayer() || request !== sourceLoadRequests) return
    }
    const autoplays = () => mediaElement.autoplay && !playbackState.initialAutoplayCanceled &&
      (isActiveTab.value || presentedOutsideTab.value)
    if (process.env.IS_ANDROID && !props.localFilePlayback && autoplays() && mediaElement.played.length === 0 &&
      // A format switch that resumes playback keeps its running service.
      (playbackState.pendingFormatSwitchState === null || playbackState.pendingFormatSwitchState.wasPaused || playbackState.pendingFormatSwitchState.awaitingAutoplay)) {
      // Android cannot start a fresh playback service from a hidden activity.
      // Metadata can finish after the app-state pause sweep, so defer this
      // initial load until foreground protection can be established, unless
      // the service already runs for this video.
      if (getAndroidAppActive() !== true && !tabMediaCoordinator.holdsPlaybackService(mediaTabId)) {
        const controller = new AbortController()
        const generation = formatSwitchGeneration
        foregroundLoadAbortController = controller
        while (getAndroidAppActive() !== true) {
          const activityState = getAndroidAppActive()
          if (activityState === false && !store.getters.getContinuePlaybackWhenScreenIsLocked) break
          await waitForAndroidAppState(controller.signal, activityState)
          if (controller.signal.aborted) return
        }
        if (foregroundLoadAbortController === controller) foregroundLoadAbortController = null
        if (controller.signal.aborted || loadingPlayer !== getPlayer() || generation !== formatSwitchGeneration) return
      }
      const continuesHidden = store.getters.getContinuePlaybackWhenScreenIsLocked
      // Protect pending autoplay before the asynchronous load: even its
      // first response can arrive after Android hides the activity.
      // A queued startup seek is a position, but has not played any media.
      // The hold ends by itself if the media never plays, unlike playback.
      if ((getAndroidAppActive() === true || (continuesHidden && tabMediaCoordinator.holdsPlaybackService(mediaTabId))) && autoplays()) {
        tabMediaCoordinator.holdPlaybackStart(mediaTabId)
      } else if (!continuesHidden) {
        // A player initialized while hidden missed the pause sweep. Cancel
        // autoplay without publishing a paused session that starts a service.
        playbackState.initialAutoplayCanceled = true
        mediaElement.autoplay = false
        mediaElement.pause()
      }
    }
    const restoreNativeStart = () => {
      if (getPlayer() !== loadingPlayer || playbackState.pendingMetadataSeek !== null ||
        hasPlaybackPosition.value || mediaElement.seeking || startTime == null) return
      playbackState.startPositionSeekPending = true
      mediaElement.currentTime = startTime
    }
    const prepareStartTime = () => {
      // Native playback still reports NOT_LOADED at this event.
      if (loadingPlayer.getManifestType() !== null) return
      // Native playback otherwise restores saved progress on canplay, after
      // a user may have sought. Restore it at metadata readiness instead.
      loadingPlayer.updateStartTime(null)
      mediaElement.addEventListener('loadedmetadata', restoreNativeStart, { once: true })
    }
    loadingPlayer.addEventListener('canupdatestarttime', prepareStartTime, { once: true })
    playbackState.sourceStartTime = startTime
    // Diagnostic reports have no other record of which stream each load used
    console.warn(`Loading video ${props.videoId} from ${props.playbackEngine} extraction: ${props.format} (${mimeType}) at ${Math.round(startTime ?? 0)}s`)
    playerConfig.progressivePlayback.value = /^(?:audio|video)\//.test(mimeType ?? '')
    loadingPlayer.configure({ streaming: playerConfig.bufferingConfig.value })
    loadedPlaybackSource.value = url
    try {
      // Chromium plays QuickTime files, and older versions Matroska ones,
      // while it tells Shaka that it can't, so those load as MP4 files.
      const loadedType = props.localFilePlayback && playerConfig.progressivePlayback.value && mediaElement.canPlayType(mimeType) === ''
        ? mimeType.replace(/\/.*/, '/mp4')
        : mimeType
      const load = loadingPlayer.load(url, startTime, loadedType)
      const settle = () => { if (pendingSourceLoad === settled) pendingSourceLoad = null }
      const settled = load.then(settle, settle)
      pendingSourceLoad = settled
      await load
    } finally {
      loadingPlayer.removeEventListener('canupdatestarttime', prepareStartTime)
      mediaElement.removeEventListener('loadedmetadata', restoreNativeStart)
    }
  }

  /** YouTube can hold SABR responses back for a while */
  function configureRetryTimeout() {
    const expectedRetryTimeout = process.env.SUPPORTS_LOCAL_API && requests.getSabrStream() ? 30 * 1000 * 2 : 30 * 1000
    if (getPlayer().getConfiguration?.()?.streaming?.retryParameters?.timeout !== expectedRetryTimeout) {
      getPlayer().configure({
        streaming: {
          retryParameters: {
            timeout: expectedRetryTimeout,
          }
        }
      })
    }
  }

  async function performFirstLoad(isCurrentLoad = () => true, startTime = props.startTime) {
    const generation = formatSwitchGeneration
    const isCurrentInitialLoad = () => generation === formatSwitchGeneration && isCurrentLoad()
    waitCountdown.clearSabrBackoffTimer()
    waitCountdown.clearPreRollTimer()
    configureRetryTimeout()

    // Online metadata may include a preroll deadline even when playing a download.
    const initialLoadDelayMs = props.delayLoadUntilUnix - Date.now()
    if (!props.localFilePlayback && initialLoadDelayMs > 0 && (props.format === 'legacy' || props.manifestMimeType !== MANIFEST_TYPE_SABR)) {
      waitCountdown.startPreRollTimer(initialLoadDelayMs)
      await new Promise((resolve) => setTimeout(resolve, initialLoadDelayMs))
      if (!getUi() || !getPlayer() || !isCurrentInitialLoad()) return
      waitCountdown.clearPreRollTimer()
    }

    if (props.format === 'dash' || props.format === 'audio') {
      try {
        await loadPlaybackSource(twitchLiveRewind.manifestSrc.value, startTime, props.manifestMimeType)
        if (!getUi() || !getPlayer() || !isCurrentInitialLoad()) return

        if (props.format === 'dash') {
          // Let shaka-player's ABR pick the variant when auto quality is preferred.
          // Otherwise playback already started in the chosen quality, see chooseStartVariant.
          if (!networkQuality.preferAutoQuality.value) {
            // Nobody sees the video since it started loading
            if (getPlayer().getConfiguration().abr.enabled) getPlayer().configure({ abr: { enabled: false } })
            qualitySelection.setDashQuality(networkQuality.preferredVideoQuality.value, undefined, undefined, { keepActiveQuality: true })
          } else {
            // Media that nobody saw while it loaded started without it
            if (!getPlayer().getConfiguration().abr.enabled) getPlayer().configure({ abr: { enabled: true } })
            audioTracks.selectAudioTrack()
          }
          networkQuality.setVisibilityChangedWhileLoading(false)
        } else {
          let variants = getPlayer().getVariantTracks()

          if (hasMultipleAudioTracks.value) {
            variants = audioTracks.chooseAudioVariants(variants)
          }

          if (variants.length > 0) {
            const highestBandwidth = Math.max(...variants
              .map(variant => variant.audioBandwidth)
              .filter(Number.isFinite))
            const selectedVariant = variants.find(variant => (
              variant.audioBandwidth === highestBandwidth
            )) ?? variants[0]

            getPlayer().selectVariantTrack(selectedVariant)
          }
        }
      } catch (error) {
        if (getUi() && getPlayer() && isCurrentInitialLoad() && !twitchLiveAds.handleLoadError(error)) {
          errors.handleError(error, 'loading dash/audio manifest and setting default quality in mounted')
        }
      }
    } else {
      await qualitySelection.setLegacyQuality(startTime)
    }
  }

  // Shaka can emit loaded again on the same player (format switch) while an
  // earlier handleLoaded still waits for its caption tracks.
  let loadGeneration = 0
  // The load whose own captions were already added to the player. Before
  // the first load, handleLoaded() adds the latest captions itself.
  let videoCaptionsGeneration = -1

  // A download can start playing before its metadata, which brings the captions.
  watch(() => props.captions, async (captions, previous) => {
    if (previous.length > 0 || captions.length === 0 || !getPlayer() || !hasLoaded.value || videoCaptionsGeneration !== loadGeneration || isLive.value) return
    if (process.env.SUPPORTS_LOCAL_API && props.format !== 'legacy' && props.manifestMimeType === MANIFEST_TYPE_SABR) return
    const loadedPlayer = getPlayer()
    const generation = loadGeneration
    await Promise.all(captions.map(captionTracks.addVideoCaption))
    if (getPlayer() !== loadedPlayer || !hasLoaded.value || generation !== loadGeneration) return

    // Apply the subtitle default the load had no captions for, unless a track was chosen meanwhile.
    // The late metadata can also bring the channel, so its preference is read now.
    // Later loads of this player, such as format switches, keep the viewer's choice.
    mountedWithoutCaptions = false
    const textTracks = getPlayer().getTextTracks()
    const enableSubtitles = getSavedChannelSubtitlesState() ?? store.getters.getEnableSubtitlesByDefault
    if (enableSubtitles && !textTracks.some(track => track.active)) {
      const textTrack = findMatchingTextTrack(textTracks, captionTracks.getCaptionToEnable()) ?? textTracks[0]
      if (textTrack) getPlayer().selectTextTrack(textTrack, false)
    }
    shortsControls.syncShortsCaptionsEnabled()
    emit('subtitles-state-updated', getPlayer().getTextTracks().some(track => track.active))
  })

  /** @type {WeakMap<shaka.Player, { depth: number }>} */
  const tracksChangedBatches = new WeakMap()

  /**
   * Coalesces the player's trackschanged events while `work` runs into one per
   * task. Shaka dispatches one for each added caption track, and each rebuilds
   * the caption, quality and audio menus, which kept videos with many captions
   * from requesting their first segments for hundreds of milliseconds.
   * @template T
   * @param {shaka.Player} target
   * @param {() => Promise<T>} work
   * @returns {Promise<T>}
   */
  async function coalesceTracksChanged(target, work) {
    let batch = tracksChangedBatches.get(target)
    if (!batch) {
      batch = { depth: 0 }
      tracksChangedBatches.set(target, batch)
      const dispatch = target.dispatchEvent
      let pending = false
      target.dispatchEvent = event => {
        if (event.type !== 'trackschanged') return dispatch.call(target, event)
        if (!pending) {
          pending = true
          setTimeout(() => {
            pending = false
            dispatch.call(target, event)
          })
        }
        return false
      }
    }
    batch.depth++
    try {
      return await work()
    } finally {
      if (--batch.depth === 0) {
        tracksChangedBatches.delete(target)
        // Uses the prototype's method again
        delete target.dispatchEvent
      }
    }
  }

  /**
   * Adds the captions and thumbnail tracks, also restores the previously selected captions track,
   * if this was triggered by a format change and the user had the captions enabled.
   */
  async function handleLoaded() {
    const loadedPlayer = getPlayer()
    const generation = ++loadGeneration
    // Files loaded while this runs are already added to the player
    const reloadedLocalCaptions = captionTracks.localCaptions.value
    hasLoaded.value = true
    // Ideally we would set this in the `streaming` event handler, but for HLS this is only set to true after the loaded event fires.
    // The recording of an ongoing Twitch broadcast is an EVENT playlist, with a finite but growing duration
    isLive.value = getPlayer().isLive() || (props.isLive && getPlayer().isDynamic())
    playbackSpeed.restorePendingPlaybackRate()
    const mediaElement = video.value
    // Native HLS can emit canplay before Shaka finishes loading its tracks.
    // Seeks already applied in that interval must not survive to a later rebuffer.
    if (videoLayoutReady.value && getPlayer().getManifestType() === null && mediaElement.readyState >= 3) playbackState.pendingMetadataSeek = null
    // Background tabs may finish loading without emitting play or pause.
    shortsPaused.value = playbackIntent.isPausedByUser(mediaElement)
    if (process.env.IS_ELECTRON && !mediaElement.autoplay && mediaElement.paused) {
      window.ftElectron.tabs.setPlaybackState('paused', tabId)
    }
    if (props.format === 'legacy' && activeLegacyFormat.value?.localFile &&
      mediaElement.videoWidth > 0 && mediaElement.videoHeight > 0) {
      const format = activeLegacyFormat.value
      format.width = mediaElement.videoWidth
      format.height = mediaElement.videoHeight
      format.qualityLabel = `${format.width}×${format.height} • ${format.localFileLabel}`
      events.dispatchEvent(new CustomEvent('legacyFormatMetadataChanged'))
    }
    emit('loaded', {
      duration: mediaElement.duration,
      width: mediaElement.videoWidth,
      height: mediaElement.videoHeight
    })

    // The container's resize observer remembers the inline height once loading
    // resizes the player, without forcing a layout of the rendering page.

    // getAudioTracks() returns an empty array when no variant is active, so we can't do this in the `streaming` event
    hasMultipleAudioTracks.value = deduplicateAudioTracks(getPlayer().getAudioTracks()).size > 1

    if (process.env.SUPPORTS_LOCAL_API && props.format !== 'legacy' && props.manifestMimeType === MANIFEST_TYPE_SABR) {
      requests.setSabrManifest(getPlayer().getManifest())
    }

    // Shaka cannot add external text tracks to a live presentation. Keep any
    // captions supplied by the live manifest instead. SABR already includes
    // the thumbnails, chapters and subtitles in its manifest.
    if (!isLive.value && (!process.env.SUPPORTS_LOCAL_API || props.format === 'legacy' || props.manifestMimeType !== MANIFEST_TYPE_SABR)) {
      videoCaptionsGeneration = generation

      await coalesceTracksChanged(loadedPlayer, () => {
        const promises = props.captions.map(captionTracks.addVideoCaption)

        if (props.storyboardSrc) {
          promises.push(
            // Only log the error, as the thumbnails are a nice to have
            // If an error occurs with them, it's not critical
            getPlayer().addThumbnailsTrack(props.storyboardSrc, 'text/vtt')
              .catch(error => logShakaError(error, 'addThumbnailsTrack', props.videoId, props.storyboardSrc))
          )
        }

        return Promise.all(promises)
      })

      // Switching videos while caption tracks were still downloading tears
      // the player down; the rejected track promises are swallowed above.
      // destroyPlayer() clears hasLoaded before its own awaits, so this also
      // catches a teardown that has not nulled the player yet.
      if (getPlayer() !== loadedPlayer || !hasLoaded.value || generation !== loadGeneration) {
        return
      }
    }

    // After the video's own captions, so that a restored caption index still matches the same track
    if (!isLive.value) {
      for (const caption of reloadedLocalCaptions) {
        try {
          await captionTracks.addCaptionTrack(caption, loadedPlayer)
        } catch (error) {
          errors.handleError(error, 'addTextTrackAsync', caption)
        }

        if (getPlayer() !== loadedPlayer || !hasLoaded.value || generation !== loadGeneration) {
          return
        }
      }
    }

    // Kept until restored, so a reload that replaces this one restores it instead
    const translation = restoreCaptionTranslation
    let translationTrack = null
    if (translation !== null && restoreCaptionIndex !== null && !isLive.value) {
      try {
        // The source's captions can come with fresh URLs, such as after expired streams
        translationTrack = await captionTracks.addCaptionTrack(props.captionTranslations.find(caption => caption.id === translation.id) ?? translation, loadedPlayer)
      } catch (error) {
        errors.handleError(error, 'addTextTrackAsync', translation)
      }

      if (getPlayer() !== loadedPlayer || !hasLoaded.value || generation !== loadGeneration) {
        return
      }
    }
    restoreCaptionTranslation = null

    thumbnails.loadChapterThumbnails()

    if (restoreCaptionIndex !== null) {
      const index = restoreCaptionIndex
      restoreCaptionIndex = null

      const textTracks = getPlayer().getTextTracks()
      // A translation that could not be added again must not fall back to the index of another track
      const textTrack = translation !== null ? translationTrack : findMatchingTextTrack(textTracks, initialCaption) ?? textTracks[index]
      initialCaption = null

      if (textTrack) {
        getPlayer().selectTextTrack(textTrack, false)
      }
    } else if (mountedWithoutCaptions && props.captions.length > 0) {
      // Captions that arrived between mounting and loading were added above,
      // but the subtitle default was decided while there were none.
      mountedWithoutCaptions = false
      const textTracks = getPlayer().getTextTracks()
      if ((getSavedChannelSubtitlesState() ?? store.getters.getEnableSubtitlesByDefault) && !textTracks.some(track => track.active)) {
        const textTrack = findMatchingTextTrack(textTracks, captionTracks.getCaptionToEnable()) ?? textTracks[0]
        if (textTrack) getPlayer().selectTextTrack(textTrack, false)
      }
    }
    shortsControls.syncShortsCaptionsEnabled()
    emit('subtitles-state-updated', getPlayer().getTextTracks().some(track => track.active))

    // Chapters that arrived while the tracks above loaded already drew markers
    seekBarMarkers.refreshChapterMarkers()
    abRepeat.refreshAbRepeatMarkers()
    timestampNotes.refreshTimestampNoteMarkers()

    presentationModes.applyPendingPresentationModes()

    if (props.resumePlaybackAfterSabrReload && !props.pauseForStreamRecovery && !playbackState.automaticResumeCanceled) {
      playMedia(video.value)
    }
    if (props.resumePlaybackAfterSabrReload || autoplay.suppressInitialAutoplay) {
      emit('resume-playback-after-sabr-reload-done')
    }
  }

  async function unloadForFormatSwitch() {
    // Drops a quality that still waits to replace a pending source
    sourceLoadRequests++
    // The previous frame disappears when Shaka unloads. Keep the normal
    // player dimensions filled with the thumbnail until the new format has
    // produced a frame of its own.
    showPoster.value = true
    video.value?.removeAttribute('poster')
    // Unloading clears the video's intrinsic dimensions, which would collapse
    // the player to the empty video's 150px default height until the new
    // source reports its own. Keep the ratio until it has loaded a frame.
    if (video.value?.videoWidth > 0 && video.value.videoHeight > 0) {
      video.value.style.aspectRatio = `${video.value.videoWidth} / ${video.value.videoHeight}`
    }

    requests.cancelPlayerRequestFilters()
    // The next load's captions are restored or shown by default, not picked by the user yet
    captionTracks.setCaptionsChosenByUser(false)
    try {
      await interruptPendingSourceLoad()
      await getPlayer().unload()
    } catch { } finally {
      requests.setPlayerUnloading(false)
    }
  }

  let formatSwitchGeneration = 0

  /** @type {number|null} */
  let restartedSourceKey = null
  /** Whether the next source switch replaces a broken stream, which keeps the queued start */
  let recoverySourceSwitch = false

  /**
   * The last restart past packets that the decoder rejected, for further
   * failures nearby.
   * @type {import('../../../helpers/player/undecodablePackets').UndecodablePacketSkip | null}
   */
  let undecodablePacketSkip = null
  /**
   * Where the source reloads after the decoder rejected a packet, and whether it plays.
   * @type {{ position: number, resume: boolean } | null}
   */
  let undecodablePacketRestart = null
  const undecodablePacketRestarts = ref(0)

  /**
   * A media element can't continue after its decoder rejects a packet, such as
   * a corrupt audio frame in a Twitch VOD. Shaka's MediaSource recovery would
   * resume before it and decode it again, and the seek that resumes into the
   * emptied buffer allows its next recovery right away, so it can retry the
   * packet forever without reporting the error. Reload the source past it
   * instead, or report the error.
   * @param {Event} event
   */
  function skipUndecodablePacket(event) {
    const mediaElement = video.value
    if (event.target !== mediaElement || undecodablePacketRestart !== null ||
      !isRejectedPacketError(mediaElement.error)) return
    event.stopImmediatePropagation()
    // The first load and format switches report the error, as their position
    // isn't where the packet failed
    const skip = hasLoaded.value && playbackState.pendingFormatSwitchState === null
      ? getUndecodablePacketSkip(mediaElement.error, mediaElement.currentTime, undecodablePacketSkip)
      : null
    if (skip === null) {
      const { code, message } = mediaElement.error
      errors.handleError(new shaka.util.Error(ErrorSeverity.CRITICAL, ErrorCategory.MEDIA, ErrorCode.VIDEO_ERROR, code, null, message),
        'decoder rejected a packet')
      return
    }

    undecodablePacketSkip = skip
    // The media element pauses before this event, which playerPaused only learns afterwards
    const awaitingAutoplay = mediaElement.autoplay && mediaElement.played.length === 0 && !playbackState.initialAutoplayCanceled
    undecodablePacketRestart = { position: skip.position, resume: !playerPaused.value || awaitingAutoplay }
    console.warn(`Restarting playback at ${skip.position.toFixed(2)}s after ${mediaElement.error.message}`)
    undecodablePacketRestarts.value++
  }

  watch(
    () => [props.format, props.playbackSourceKey, twitchLiveRewind.mode.value, twitchLiveRewind.liveManifestSrc.value, undecodablePacketRestarts.value],
    /**
     * Handles changing between formats. It tries its best to backup and restore the settings:
     * - playback position
     * - paused state
     * - playback rate
     * - audio track
     * - captions track
     * - video quality
     * @param {'dash'|'audio'|'legacy'} newFormat
     * @param {'dash'|'audio'|'legacy'} oldFormat
     */
    async ([newFormat, newSourceKey], [oldFormat, oldSourceKey]) => {
      const generation = ++formatSwitchGeneration
      const packetRestart = undecodablePacketRestart
      undecodablePacketRestart = null
      // Other sources start without the damage
      if (packetRestart === null) undecodablePacketSkip = null
      // A queued copy of the same video replaced this player's source, so it
      // starts over, also after format fallbacks. Fallbacks of other queued
      // loads, such as playlist advances, keep their requested start.
      const recovery = recoverySourceSwitch
      recoverySourceSwitch = false
      if (props.autoplayRequested && newSourceKey !== oldSourceKey && !recovery) restartedSourceKey = newSourceKey
      const queuedSourceSwitch = packetRestart === null && props.autoplayRequested && newSourceKey === restartedSourceKey
      foregroundLoadAbortController?.abort()
      const isCurrentFormatSwitch = () => generation === formatSwitchGeneration
      errors.setIgnoreErrors(true)

      // format switch happened before the player loaded, probably because of an error
      // as there are no previous player settings to restore, we should treat it like this was the original format
      if (!hasLoaded.value && playbackState.pendingFormatSwitchState === null) {
        // A source that failed to load keeps the position it was loading from
        const startTime = packetRestart?.position ??
          (queuedSourceSwitch ? 0 : playbackState.sourceStartTime === undefined ? props.startTime : getCurrentTime())
        await unloadForFormatSwitch()
        if (!isCurrentFormatSwitch()) return
        requests.ensureSabrStream()

        if (newFormat === 'audio' && props.thumbnail) {
          // A media element that has already painted video frames may keep
          // its last frame instead of showing a newly assigned poster. Reset
          // it after Shaka detaches the video source so audio-only playback
          // reliably returns to the thumbnail.
          video.value.poster = props.thumbnail
          video.value.load()
        }

        errors.setIgnoreErrors(false)

        getPlayer().configure(playerConfig.getPlayerConfig(newFormat, networkQuality.preferAutoQuality.value))

        await performFirstLoad(isCurrentFormatSwitch, startTime)
        return
      }

      const video_ = video.value
      const twitchSwitchStartTime = twitchLiveRewind.takeSwitchStartTime()
      const switchStartTime = packetRestart?.position ?? twitchSwitchStartTime
      if (switchStartTime !== undefined) {
        // Seeks queued before the switch use the previous source's timeline
        playbackState.pendingMetadataSeek = null
        if (playbackState.pendingFormatSwitchState !== null) playbackState.pendingFormatSwitchState.playbackPosition = switchStartTime
      }
      if (playbackState.pendingFormatSwitchState === null) {
        const activeVariant = oldFormat === 'legacy'
          ? undefined
          : getPlayer().getVariantTracks().find(track => track.active)

        // The quality that plays while nobody sees the video isn't one to return to. The
        // format has changed by now, so this asks about the source that is being replaced.
        const playedLowestVideo = oldFormat === 'dash' && networkQuality.lowersDashVideo.value
        const usedAutoQuality = oldFormat === 'dash' && !playedLowestVideo && getPlayer().getConfiguration().abr.enabled
        // The WEB client's streams, which replace visionOS's for some audio tracks, only play a fixed quality
        const losesAutoQuality = usedAutoQuality && !networkQuality.autoQualitySupported.value

        // Queue the current speed before unloading so later user choices
        // replace it instead of being overwritten by a pre-switch snapshot.
        playbackSpeed.queuePlaybackRateRestore()
        // A new source, such as refreshed streams, can arrive before autoplay starts
        // The media element paused for the rejected packet
        const pausedByUser = packetRestart ? !packetRestart.resume : playbackIntent.isPausedByUser(video_)
        playbackState.pendingFormatSwitchState = {
          oldFormat,
          wasPaused: pausedByUser,
          // Pausing it during the switch only cancels autoplay, as the element is already paused
          awaitingAutoplay: packetRestart === null && video_.paused && !pausedByUser,
          // Twitch's live playlist and the broadcast's recording have different timelines
          playbackPosition: switchStartTime === undefined ? getCurrentTime() : switchStartTime,
          // Only a DASH source has an ABR configuration to carry over, and not while nobody sees
          // the video, which turns it off. Otherwise fall back to the user's preference.
          useAutoQuality: oldFormat === 'dash' && !playedLowestVideo
            ? usedAutoQuality && !losesAutoQuality
            : networkQuality.viewerPrefersAutoQuality(playedLowestVideo ? 'dash' : newFormat),
          audioBandwidth: activeVariant?.audioBandwidth,
          label: activeVariant?.label,
          language: activeVariant?.language,
          previousQuality: oldFormat === 'dash' && activeVariant && !playedLowestVideo
            ? (activeVariant.height > activeVariant.width ? activeVariant.width : activeVariant.height)
            : undefined,
          dashQuality: playedLowestVideo || losesAutoQuality
            ? null
            : oldFormat === 'dash' && activeVariant
              ? getDashQualityFromDimensions(activeVariant.width, activeVariant.height) ?? undefined
              : undefined,
          dashQualityLimit: networkQuality.preferredVideoQuality.value
        }

        if (!playbackState.pendingFormatSwitchState.wasPaused) {
          video_.pause()
        }

        if (!holdActiveCaption()) {
          restoreCaptionTranslation = null
          restoreCaptionIndex = null
        }

        // Shaka clears its manifest before unload() finishes. A timeupdate can
        // still arrive from the media element in that window, so stop handlers
        // from querying player state as soon as the format switch begins.
        hasLoaded.value = false
        hasPlaybackPosition.value = false
      }

      // Start the queued item instead of restoring the previous source's end.
      if (queuedSourceSwitch) {
        playbackState.pendingFormatSwitchState.wasPaused = false
        playbackState.pendingFormatSwitchState.playbackPosition = 0
      }

      const switchState = playbackState.pendingFormatSwitchState
      const {
        oldFormat: sourceFormat,
        playbackPosition,
        audioBandwidth,
        label: previousLabel,
        language,
        previousQuality,
        dashQuality,
        dashQualityLimit
      } = playbackState.pendingFormatSwitchState
      // It resumes once the video is seen again
      const useAutoQuality = playbackState.pendingFormatSwitchState.useAutoQuality && !networkQuality.playsLowestVideo.value
      // Where the switch resumes, while the media element has no position
      playbackState.sourceStartTime = playbackPosition

      if (newFormat === 'audio' || newFormat === 'dash') {
        let dimension
        if (newFormat === 'dash' && !useAutoQuality) {
          // A new source for the same format, such as refreshed streams, keeps its quality. Others use the
          // preferred quality instead of the active legacy format's dimensions, as the legacy formats top
          // out at 360p and the user may never have chosen that themselves.
          dimension = sourceFormat === 'dash' && dashQuality !== null ? dashQuality : networkQuality.preferredVideoQuality.value
        }

        await unloadForFormatSwitch()
        if (!isCurrentFormatSwitch()) return
        requests.ensureSabrStream()

        if (newFormat === 'audio' && props.thumbnail) {
          video_.poster = props.thumbnail
          video_.load()
        }

        errors.setIgnoreErrors(false)

        configureRetryTimeout()
        getPlayer().configure(playerConfig.getPlayerConfig(newFormat, useAutoQuality))

        try {
          await loadPlaybackSource(twitchLiveRewind.manifestSrc.value, playbackPosition, props.manifestMimeType)
          if (!isCurrentFormatSwitch()) return

          const label = audioTracks.getLabelAfterSourceSwitch(previousLabel)
          // The source starts with a newly picked track. Its variant closest to the previous track's
          // bandwidth can have another codec, and WebKit fails when the codec changes this early.
          const keepActiveAudio = label !== previousLabel &&
            getPlayer().getVariantTracks().some(variant => variant.active && variant.label === label)
          if (useAutoQuality) {
            if (label) {
              for (const track of deduplicateAudioTracks(getPlayer().getAudioTracks()).values()) {
                if (label === track.label) {
                  getPlayer().selectAudioTrack(track)
                  break
                }
              }
            } else {
              audioTracks.selectAudioTrack()
            }
          } else {
            // 0 for the lowest quality
            if (dimension !== undefined) {
              // A network change while the source loaded skipped applying its quality limit
              qualitySelection.setDashQuality(dashQualityLimit === networkQuality.preferredVideoQuality.value ? dimension : networkQuality.preferredVideoQuality.value, audioBandwidth, label, { language, keepActiveAudio })
            } else if (!keepActiveAudio) {
              let variants = getPlayer().getVariantTracks()

              if (label) {
                variants = variants.filter(variant => variant.label === label)
              } else if (variants.length > 1) {
                variants = audioTracks.chooseAudioVariants(variants)
              }

              let chosenVariant

              if (typeof audioBandwidth === 'number') {
                chosenVariant = findMostSimilarAudioBandwidth(variants, audioBandwidth)
              } else {
                chosenVariant = variants.reduce((previous, current) => {
                  return previous === null || current.bandwidth > previous.bandwidth ? current : previous
                }, null)
              }

              if (chosenVariant) {
                getPlayer().selectVariantTrack(chosenVariant)
              }
            }
          }
          if (newFormat === 'dash') networkQuality.applyVisibilityChange()
        } catch (error) {
          // The reload of the replaced playlist reuses the state from before the switch
          if (!isCurrentFormatSwitch() || twitchLiveAds.handleLoadError(error)) return
          activeLegacyFormat.value = null
          // Nothing loaded, so the next switch, such as the fallback for this
          // error, restores the paused state and position from before this one.
          errors.handleError(error, 'loading dash/audio manifest for format switch', `${sourceFormat} -> ${newFormat}`)
          return
        }
        activeLegacyFormat.value = null
      } else {
        await unloadForFormatSwitch()
        if (!isCurrentFormatSwitch()) return

        errors.setIgnoreErrors(false)

        await qualitySelection.setLegacyQuality(playbackPosition, previousQuality)
        // The autoplay attribute starts the new source, so a paused video is
        // only paused again once it has loaded.
        await qualitySelection.getLegacyFormatSelection()
        if (!isCurrentFormatSwitch()) return
      }

      playbackState.pendingFormatSwitchState = null
      // A pause during the switch updates its state.
      if (playbackIntent.formatSwitchEndsPaused(switchState)) {
        video_.pause()
      } else {
        playMedia(video_)
      }

      if (newFormat === 'legacy') {
        networkQuality.applyPendingLegacyNetworkLimit()
      }
      networkQuality.setLegacyNetworkLimitPending(null)
    }
  )

  return {
    getRestoreCaptionIndex: () => restoreCaptionIndex,
    setRestoreCaptionIndex: value => { restoreCaptionIndex = value },
    holdActiveCaption,
    abortForegroundLoad: () => foregroundLoadAbortController?.abort(),
    loadPlaybackSource,
    performFirstLoad,
    getLoadGeneration: () => loadGeneration,
    handleLoaded,
    getFormatSwitchGeneration: () => formatSwitchGeneration,
    setRecoverySourceSwitch: value => { recoverySourceSwitch = value },
    skipUndecodablePacket,
  }
}

/** @typedef {ReturnType<typeof usePlaybackSource>} PlaybackSource */
