import { computed, ref, watch } from 'vue'
import {
  getCodecPrefixes,
  getFallbackCodecPrefixes,
  getVideoCodecPreferences,
  preferredVideoDecodingAttributes,
} from '../../../helpers/player/videoCodecPreference'
import { AutoQualityAbrManager, supportsSmoothCodecSwitching } from '../../../helpers/player/AutoQualityAbrManager'
import { chooseStartVariant, loadBandwidthEstimate, saveBandwidthEstimate } from '../../../helpers/player/startQuality'
import {
  getDashDecodingConfigs,
  installDecodingInfoCache,
  prewarmDecodingInfo,
} from '../../../helpers/player/decodingInfoCache'
import store from '../../../store/index'
import { manifestPreprocessorTXml } from '../../../helpers/player/utils'
import { resolveSegmentPrefetchLimit } from '../../../helpers/player/segmentPrefetch'
import { getBufferingConfig } from '../../../helpers/player/buffering'
import { getAutoQualityMaxPixels } from '../../../helpers/player/networkQualityLimit'
import { getCaptionTextDisplayerConfig } from './useCaptionDisplay'

/**
 * Starts automatic quality at what the last videos measured on this kind of
 * connection, instead of the browser's coarse guess.
 * @returns {Partial<shaka.extern.AbrConfiguration>}
 */
function getBandwidthEstimateConfig() {
  const estimate = loadBandwidthEstimate()
  return estimate === null ? {} : { defaultBandwidthEstimate: estimate, useNetworkInformation: false }
}

// The estimate needs a few segments before it says more than its default
const BANDWIDTH_ESTIMATE_MIN_SEGMENTS = 4
const BANDWIDTH_ESTIMATE_SAVE_INTERVAL_MS = 15_000

/**
 * Shaka's configuration for each format: buffering, the automatic quality, the starting variant and the bandwidth estimate that the next videos reuse.
 * @param {import('./playerContext').PlayerContext & {
 *   audioTracks: import('./useAudioTracks').AudioTracks,
 *   captionDisplay: import('./useCaptionDisplay').CaptionDisplay,
 *   captionTracks: import('./useCaptionTracks').CaptionTracks,
 *   networkQuality: import('./useNetworkQualityLimit').NetworkQualityLimit,
 *   playerVisible: import('vue').ComputedRef<any>,
 *   getRestoreCaptionIndex: () => number | null,
 * }} options
 */
export function usePlayerConfig({
  props,
  playerPaused,
  getPlayer,
  audioTracks,
  captionDisplay,
  captionTracks,
  networkQuality,
  playerVisible,
  getRestoreCaptionIndex,
}) {
  /** The video streams that automatic quality chooses from, see AutoQualityAbrManager */
  let autoQualityVideoIds = new Set()

  /**
   * How many segments per stream shaka-player downloads in parallel ahead of the playhead.
   * @type {import('vue').ComputedRef<number>}
   */
  const segmentPrefetchLimit = computed(() => {
    return resolveSegmentPrefetchLimit(store.getters.getSegmentPrefetchLimit, networkQuality.isSabrPlayback.value)
  })

  watch(segmentPrefetchLimit, (newValue) => {
    getPlayer()?.configure('streaming.segmentPrefetchLimit', newValue)
  })

  /** Whether the current source is a single file that the browser buffers itself (src=) */
  const progressivePlayback = ref(false)

  // A paused video in a hidden tab, such as one opened in the background,
  // only buffers its start, so it doesn't slow down the video the user watches.
  const bufferingHidden = computed(() => !playerVisible.value && playerPaused.value)

  /** @type {import('vue').ComputedRef<ReturnType<typeof getBufferingConfig>>} */
  const bufferingConfig = computed(() => getBufferingConfig({
    bufferAhead: store.getters.getBufferAhead,
    bufferBehind: store.getters.getBufferBehind,
    bufferBeforePlaying: store.getters.getBufferBeforePlaying,
  }, progressivePlayback.value, bufferingHidden.value))

  watch(bufferingConfig, (newValue) => {
    getPlayer()?.configure({ streaming: newValue })
  })

  installDecodingInfoCache()

  /** @type {AutoQualityAbrManager | null} */
  let abrManager = null

  let bandwidthEstimateSegments = 0
  let bandwidthEstimateSavedAt = 0

  function saveMeasuredBandwidth() {
    if (++bandwidthEstimateSegments < BANDWIDTH_ESTIMATE_MIN_SEGMENTS ||
      Date.now() - bandwidthEstimateSavedAt < BANDWIDTH_ESTIMATE_SAVE_INTERVAL_MS ||
      props.localFilePlayback || networkQuality.isSabrPlayback.value) return
    bandwidthEstimateSavedAt = Date.now()
    saveBandwidthEstimate(abrManager?.getBandwidthEstimate() ?? NaN)
  }

  /**
   * @param {'dash'|'audio'|'legacy'} format
   * @param {boolean} useAutoQuality
   * @returns {shaka.extern.PlayerConfiguration}
   */
  function getPlayerConfig(format, useAutoQuality = false) {
    // Prefer hardware decoding, then predicted smoothness. Equal weights can
    // otherwise let a software-decoded codec win on bandwidth.
    const decodingAttributes = format === 'dash' ? preferredVideoDecodingAttributes : []
    const preferredCodecs = getCodecPrefixes(store.getters.getPreferredVideoCodec)
    const fallbackCodecs = getFallbackCodecPrefixes(store.getters.getPreferredVideoCodec, store.getters.getFallbackVideoCodec)
    // Keep every codec selectable, automatic quality chooses them itself
    const dontChooseCodecs = supportsSmoothCodecSwitching()

    return {
      streaming: {
        ...bufferingConfig.value,
        segmentPrefetchLimit: segmentPrefetchLimit.value,
        dontChooseCodecs,
        // Otherwise shaka-player downloads whole src= files (e.g. downloaded MP3s) through its
        // networking engine to read their ID3 tags, which fails for downloadmedia:// URLs
        processSrcEqualMetadata: false,
        // Shaka gives up on src= files without metadata after 30 seconds, but leaves the video
        // element loading. On a slow connection the video then plays while the player never
        // finishes loading. The element reports the sources that really fail, so wait for it.
        loadTimeout: 24 * 60 * 60
      },
      manifest: {
        disableVideo: format === 'audio',

        // makes captions work for live streams and doesn't seem to have any negative affect on VOD videos
        segmentRelativeVttTiming: true,
        dash: {
          manifestPreprocessorTXml: (mpd) => {
            manifestPreprocessorTXml(mpd)
            // Shaka checks codec support for each pairing of these tracks before it loads any media
            prewarmDecodingInfo(getDashDecodingConfigs(mpd))
          }
        },
        // shaka-player 5.2 stopped defaulting to sequence mode. Without it, HLS segments that
        // restart their timestamps after a discontinuity get appended at the wrong position
        hls: {
          sequenceMode: true
        },
      },
      abrFactory: () => {
        abrManager = new AutoQualityAbrManager(preferredCodecs, fallbackCodecs, decodingAttributes, (videoIds) => {
          autoQualityVideoIds = videoIds
        }, variants => props.format === 'dash' && !networkQuality.preferAutoQuality.value
          ? chooseStartVariant(variants, networkQuality.preferredVideoQuality.value)
          : null, (retriedVariants) => {
          // When the stream that just failed is offered again, Shaka keeps it
          // selected without requesting its segments again
          const activeId = getPlayer()?.getVariantTracks().find(track => track.active)?.id
          if (retriedVariants.some(variant => variant.id === activeId)) getPlayer().retryStreaming()
        })
        return abrManager
      },
      // Used when Shaka still chooses the codecs, see supportsSmoothCodecSwitching
      preferredDecodingAttributes: decodingAttributes,
      abr: {
        enabled: useAutoQuality,
        ...getBandwidthEstimateConfig(),

        // These only affect the "auto" quality, users can still manually select whatever quality they want.
        // On webOS, the scaled frame hides the screen's real resolution from the player (src/webos/frame.js).
        restrictToElementSize: !process.env.IS_WEBOS,
        restrictions: {
          maxPixels: getAutoQualityMaxPixels(networkQuality.networkQualityLimit.value)
        }
      },

      // Prefer this audio before codec/channel preferences. If there is
      // no main role, Shaka falls back to the manifest's primary track.
      preferredAudio: audioTracks.getPreferredAudio(),

      // Shaka automatically shows a matching preferred text track on load.
      // Only give it a preference when captions should be enabled or restored.
      preferredText: getRestoreCaptionIndex() === null
        ? []
        : [{
            language: captionTracks.getCaptionToEnable()?.language ?? captionTracks.preferredCaptionLocale.value,
            role: '',
            format: '',
            forced: false,
          }],

      textDisplayer: {
        ...getCaptionTextDisplayerConfig(captionDisplay.captionSettings.value),
        subtitleDelay: captionDisplay.usesNativeCaptionTracks() ? 0 : captionDisplay.getCaptionTimingOffset(),
      },

      // Shaka limits automatic quality to the first of these codecs that the video has.
      // With a fallback, AutoQualityAbrManager chooses from all of them instead, to play higher
      // resolutions in the fallback. Without smooth codec switching, the fallback only replaces
      // a missing preferred codec.
      preferredVideo: getVideoCodecPreferences(
        dontChooseCodecs && fallbackCodecs.length > 0 ? [] : [...preferredCodecs, ...fallbackCodecs]
      )
    }
  }

  const useVrMode = computed(() => {
    return props.format === 'dash' && (props.vrProjection === 'EQUIRECTANGULAR' || props.vrProjection === 'VR180')
  })

  return {
    getAutoQualityVideoIds: () => autoQualityVideoIds,
    progressivePlayback,
    bufferingConfig,
    setBandwidthEstimateSegments: value => { bandwidthEstimateSegments = value },
    saveMeasuredBandwidth,
    getPlayerConfig,
    useVrMode,
  }
}

/** @typedef {ReturnType<typeof usePlayerConfig>} PlayerConfig */
