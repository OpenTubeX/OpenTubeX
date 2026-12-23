import { getIOSMediaElementUrl } from '../../../helpers/player/iosMediaTransport'
import { registerIOSMedia } from '../../../helpers/ytDlp'
import store from '../../../store/index'
import { LegacyQualitySelection } from '../player-components/LegacyQualitySelection'
import { deduplicateAudioTracks, findMostSimilarAudioBandwidth } from '../../../helpers/player/utils'
import { getDefaultAudioVariants } from '../../../helpers/player/defaultAudioTrack'
import { getReadableLanguagesFromSettings } from '../../../helpers/original-text'
import { avoidUnreachableGoogleVideoHost } from '../../../helpers/player/googleVideoFallback'
import { findLegacyFormatForQuality } from '../../../helpers/player/legacyFormats'
import { waitForYtDlpFormatAvailability } from '../../../helpers/player/ytDlpFormatAvailability'
import { getDashQualityFromDimensions } from '../../../helpers/player/videoQuality'
import { shakaControls, shakaOverflowMenu } from './usePlayerControls'

/**
 * @param {number | undefined} width
 * @param {number | undefined} height
 * @returns {string | null}
 */
function getQualityFromDimensions(width, height) {
  if (typeof width !== 'number' || typeof height !== 'number') {
    return null
  }

  return `${height > width ? width : height}`
}

/**
 * The languages the user reads, when dubs replace original audio in other languages.
 * @returns {string[] | null}
 */
export function getAutoDubLanguages() {
  return store.getters.getAutoSelectDubs ? getReadableLanguagesFromSettings() : null
}

/**
 * Changes the quality and audio track of adaptive streams, and switches between the legacy formats.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackState: import('./playbackState').PlaybackState,
 *   networkQuality: import('./useNetworkQualityLimit').NetworkQualityLimit,
 *   playbackIntent: import('./usePlaybackIntent').PlaybackIntent,
 *   playbackSpeed: import('./usePlayerPlaybackRate').PlayerPlaybackRate,
 *   playerConfig: import('./usePlayerConfig').PlayerConfig,
 *   playerControls: import('./usePlayerControls').PlayerControls,
 *   activeLegacyFormat: import('vue').ShallowRef<object | null>,
 *   getFormatSwitchGeneration: () => number,
 *   getCurrentTime: () => any,
 *   handleError: (error: shaka.util.Error, context: string, details: object | null) => void,
 *   hasMultipleAudioTracks: import('vue').Ref<boolean>,
 *   loadPlaybackSource: (url: string, startTime: number | null, mimeType: string) => Promise<void>,
 * }} options
 */
export function useQualitySelection({
  props,
  emit,
  events,
  video,
  getPlayer,
  playbackState,
  networkQuality,
  playbackIntent,
  playbackSpeed,
  playerConfig,
  playerControls,
  activeLegacyFormat,
  getFormatSwitchGeneration,
  getCurrentTime,
  handleError,
  hasMultipleAudioTracks,
  loadPlaybackSource,
}) {
  /**
   * @returns {string | null}
   */
  function getActiveVariantQuality() {
    const activeVariant = getPlayer()?.getVariantTracks().find(track => track.active)

    if (!activeVariant) {
      return null
    }

    const quality = getDashQualityFromDimensions(activeVariant.width, activeVariant.height)
    return quality === null ? null : `${quality}`
  }

  /**
   * Automatic quality starts with the main audio, so switch it to a dub in a
   * readable language when the original audio is in none.
   */
  function selectReadableDubAudioTrack() {
    const dubLanguages = getAutoDubLanguages()
    if (!dubLanguages || !hasMultipleAudioTracks.value) return

    const variants = getDefaultAudioVariants(getPlayer().getVariantTracks(), dubLanguages)
    if (variants.length === 0 || variants.some(variant => variant.active)) return

    const { language, label } = variants[0]
    const track = [...deduplicateAudioTracks(getPlayer().getAudioTracks()).values()]
      .find(audioTrack => audioTrack.language === language && audioTrack.label === label)
    if (track) getPlayer().selectAudioTrack(track)
  }

  /**
   * @param {number} quality
   * @param {number | undefined} audioBandwidth
   * @param {string | undefined} label
   * @param {object} [options]
   * @param {boolean} [options.keepActiveQuality] leaves a variant of the same quality playing,
   *   which the start of playback already chose
   * @param {number | null} [options.clearBufferSafeMargin] replaces the buffered media after this many
   *   seconds with the new quality, instead of playing all of it first
   * @param {string} [options.language] the audio language to keep when the audio has no label
   */
  function setDashQuality(quality, audioBandwidth, label, { keepActiveQuality = false, clearBufferSafeMargin = null, language } = {}) {
    let variants = getPlayer().getVariantTracks()

    if (label) {
      variants = variants.filter(variant => variant.label === label)
    } else if (language && variants.some(variant => variant.language === language)) {
      variants = variants.filter(variant => variant.language === language)
    } else if (hasMultipleAudioTracks.value) {
      variants = getDefaultAudioVariants(variants, getAutoDubLanguages())
    }

    // In the codecs that automatic quality would play, so the preferred codec
    // can limit the resolution
    const autoVariants = variants.filter(variant => playerConfig.getAutoQualityVideoIds().has(variant.videoId))
    if (autoVariants.length > 0) {
      variants = autoVariants
    }

    if (variants.length === 0) return
    const isPortrait = variants[0].height > variants[0].width

    let matches = variants.filter(variant => {
      return quality === getDashQualityFromDimensions(variant.width, variant.height)
    })

    if (matches.length === 0) {
      matches = variants.filter(variant => {
        return quality > (isPortrait ? variant.width : variant.height)
      })
    }

    if (matches.length === 0) {
      const dimension = isPortrait ? 'width' : 'height'
      const lowest = Math.min(...variants.map(variant => variant[dimension]).filter(Number.isFinite))
      matches = variants.filter(variant => variant[dimension] === lowest)
      if (matches.length === 0) matches = [variants[0]]
    }

    matches.sort((a, b) => isPortrait ? b.width - a.width : b.height - a.height)

    let chosenVariant

    if (typeof audioBandwidth === 'number') {
      const width = matches[0].width
      const height = matches[0].height

      matches = matches.filter(variant => variant.width === width && variant.height === height)

      chosenVariant = findMostSimilarAudioBandwidth(matches, audioBandwidth)
    } else {
      chosenVariant = matches[0]
    }

    if (keepActiveQuality) {
      const active = getPlayer().getVariantTracks().find(track => track.active)
      // Playback starts with the main audio, which a readable dub may replace
      if (active && active.language === chosenVariant.language && active.label === chosenVariant.label &&
        getDashQualityFromDimensions(active.width, active.height) ===
        getDashQualityFromDimensions(chosenVariant.width, chosenVariant.height)) return
    }

    if (clearBufferSafeMargin === null) {
      getPlayer().selectVariantTrack(chosenVariant)
    } else {
      getPlayer().selectVariantTrack(chosenVariant, true, clearBufferSafeMargin)
    }
  }

  /**
   * @param {number|null} playbackPosition
   * @param {number|undefined} previousQuality
   * @param {number|null|undefined} playbackRate
   */
  async function setLegacyQuality(playbackPosition = null, previousQuality = undefined, playbackRate = undefined) {
    if (typeof previousQuality === 'undefined') {
      previousQuality = networkQuality.preferredVideoQuality.value
    }

    if (props.legacyFormats.length === 0) { return }

    const format = findLegacyFormatForQuality(props.legacyFormats, previousQuality)

    hasMultipleAudioTracks.value = false

    events.dispatchEvent(new CustomEvent('setLegacyFormat', {
      detail: {
        format,
        playbackPosition,
        playbackRate
      }
    }))
  }

  /** Settles once the latest legacy format has loaded or failed to */
  let legacyFormatSelection = Promise.resolve()

  /** @returns {NonNullable<import('./playbackState').PlaybackState['selectionPlaybackState']>} the released state */
  function releaseSelectionPlaybackState() {
    const state = /** @type {NonNullable<import('./playbackState').PlaybackState['selectionPlaybackState']>} */ (playbackState.selectionPlaybackState)
    playbackState.selectionPlaybackState = null
    video.value?.removeEventListener('play', state.trackPlayback)
    video.value?.removeEventListener('pause', state.trackPlayback)
    return state
  }

  /**
   * A format switch restores the playback state itself, so only undo what the
   * selections changed. A pause, also one requested meanwhile, keeps autoplay off.
   */
  function releaseReplacedSelection() {
    if (playbackState.selectionPlaybackState === null) return
    const { wasPaused, autoplay, autoplayDisabled } = releaseSelectionPlaybackState()
    if (autoplayDisabled && !wasPaused && video.value) video.value.autoplay = autoplay
  }

  function registerLegacyQualitySelection() {
    let selectionGeneration = 0

    events.addEventListener('setLegacyFormat', (/** @type {CustomEvent} */ event) => {
      legacyFormatSelection = selectLegacyFormat(event)
    })

    /** @param {CustomEvent} event */
    async function selectLegacyFormat(event) {
      const currentSelectionGeneration = ++selectionGeneration
      // A format or source switch while this selection waits replaces it
      const currentFormatSwitchGeneration = getFormatSwitchGeneration()
      const {
        format,
        // A reload that replaces another one still loading resumes where that one would
        playbackPosition = getCurrentTime(),
        playbackRate = playbackSpeed.getPlaybackRateToRestore(),
        userSelected = false,
        // A selection during playback keeps it playing or paused, unlike the one a format switch makes
        keepsPlaybackState = userSelected
      } = event.detail
      const mediaElement = video.value

      if (keepsPlaybackState && playbackState.selectionPlaybackState === null) {
        const state = {
          wasPaused: playbackIntent.isPausedByUser(mediaElement),
          autoplay: mediaElement.autoplay,
          // Playing or pausing while the selection is pending replaces that state. Loading the
          // new source pauses the element without a pause event, so this only sees other changes.
          trackPlayback: () => { state.wasPaused = mediaElement.paused }
        }
        mediaElement.addEventListener('play', state.trackPlayback)
        mediaElement.addEventListener('pause', state.trackPlayback)
        playbackState.selectionPlaybackState = state
      }

      playbackSpeed.queuePlaybackRateRestore(playbackRate)

      // A format switch already hid the captions
      if (keepsPlaybackState) {
        networkQuality.holdActiveCaptionForLegacyReload()
      }

      activeLegacyFormat.value = event.detail.format
      emit('legacy-format-selected', format)
      const quality = getQualityFromDimensions(format.width, format.height)

      // Only remember the quality when the user picked it themselves. The legacy formats top out
      // at 360p, so remembering an automatically chosen one would downgrade the preferred quality
      // when switching back to the DASH formats.
      if (userSelected && quality !== null) {
        networkQuality.networkQualityLimitOverridden.value = true
        emit('video-quality-updated', quality)
        emit('video-quality-user-set', quality)
      }

      let loaded = false
      try {
        const isAvailable = await waitForYtDlpFormatAvailability(format)
        // The media element loads progressive streams without the request filter
        const url = avoidUnreachableGoogleVideoHost(format.url)
        const mediaElementUrl = process.env.IS_IOS && isAvailable ? await getIOSMediaElementUrl(url, registerIOSMedia) : url

        if (currentSelectionGeneration !== selectionGeneration) {
          return
        }
        if (currentFormatSwitchGeneration !== getFormatSwitchGeneration()) {
          releaseReplacedSelection()
          return
        }

        if (!isAvailable) {
          throw new Error('yt-dlp format availability delay is too long')
        }

        if (playbackState.selectionPlaybackState?.wasPaused) {
          mediaElement.autoplay = false
          playbackState.selectionPlaybackState.autoplayDisabled = true
        }

        await loadPlaybackSource(mediaElementUrl, playbackPosition, format.mimeType)
        loaded = true
      } catch (error) {
        if (currentSelectionGeneration === selectionGeneration && currentFormatSwitchGeneration === getFormatSwitchGeneration()) {
          handleError(error, 'setLegacyFormat', event.detail)
        }
      }

      if (currentSelectionGeneration !== selectionGeneration) {
        return
      }
      if (currentFormatSwitchGeneration !== getFormatSwitchGeneration()) {
        releaseReplacedSelection()
        return
      }

      if (playbackState.selectionPlaybackState !== null) {
        const { wasPaused, autoplay } = releaseSelectionPlaybackState()

        if (loaded) {
          // Pausing also keeps the restored autoplay attribute from starting the new source.
          if (wasPaused) {
            mediaElement.pause()
          } else {
            mediaElement.play().catch(() => {})
          }
        }

        mediaElement.autoplay = autoplay
      }

      // A format switch applies a limit that changed meanwhile once it restored the playback state
      if (loaded && playbackState.pendingFormatSwitchState === null) {
        networkQuality.applyPendingLegacyNetworkLimit()
      }
    }
  }

  /**
   * Registers the legacy quality controls, which the player removes from the
   * global factories again once its custom controls are cleaned up.
   */
  function registerLegacyQualityControls() {
    /**
     * @implements {shaka.extern.IUIElement.Factory}
     */
    class LegacyQualitySelectionFactory {
      create(rootElement, controls) {
        return new LegacyQualitySelection(
          () => activeLegacyFormat.value,
          props.legacyFormats,
          events,
          rootElement,
          controls
        )
      }
    }

    const legacyQualitySelectionFactory = new LegacyQualitySelectionFactory()

    playerControls.registerOwnElement(shakaControls, 'ft_legacy_quality', legacyQualitySelectionFactory)
    playerControls.registerOwnElement(shakaOverflowMenu, 'ft_legacy_quality', legacyQualitySelectionFactory)
  }

  function emitChosenQuality() {
    if (props.format === 'legacy' || getPlayer().getConfiguration().abr.enabled) {
      return
    }

    const quality = getActiveVariantQuality()

    // Keep reporting the preferred quality while the network quality limit lowers it,
    // so that it comes back on an unlimited network and in channel settings. Videos
    // without a quality within the limit play their lowest one, above the limit.
    if (quality !== null && !(networkQuality.preferredVideoQuality.value < networkQuality.unlimitedVideoQuality.value &&
      Number(quality) < networkQuality.unlimitedVideoQuality.value)) {
      emit('video-quality-updated', quality)
    }
  }

  return {
    getActiveVariantQuality,
    selectReadableDubAudioTrack,
    setDashQuality,
    setLegacyQuality,
    getLegacyFormatSelection: () => legacyFormatSelection,
    registerLegacyQualitySelection,
    registerLegacyQualityControls,
    emitChosenQuality,
  }
}

/** @typedef {ReturnType<typeof useQualitySelection>} QualitySelection */
