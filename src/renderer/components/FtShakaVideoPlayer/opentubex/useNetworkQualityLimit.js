import { computed, ref, watch } from 'vue'
import store from '../../../store/index'
import { MANIFEST_TYPE_SABR } from '../../../helpers/player/SabrManifestParser'
import { getAutoQualityFallback, streamsSupportAutoQuality } from '../../../helpers/player/autoQuality'
import {
  getAutoQualityMaxPixels,
  getLimitedConnection,
  getNetworkQualityLimit,
  limitQuality,
  networkMetered,
  networkRoaming,
} from '../../../helpers/player/networkQualityLimit'
import { findLegacyFormatForQuality, getLegacyFormatResolution } from '../../../helpers/player/legacyFormats'

const NETWORK_CHANGE_SAFE_MARGIN_SECONDS = 5

/** @param {string} limit a network quality limit, such as `'720'` or `'none'` */
function limitHeight(limit) {
  return limit === 'none' ? Infinity : Number.parseInt(limit)
}

/**
 * The preferred quality, which metered and roaming networks can limit. Follows network changes while a video plays, for adaptive and legacy formats.
 * @param {import('./playerContext').PlayerContext & {
 *   captionTracks: import('./useCaptionTracks').CaptionTracks,
 *   activeLegacyFormat: import('vue').ShallowRef<object | null>,
 *   getActiveVariantQuality: () => string | null,
 *   setRestoreCaptionIndex: (value: number | null) => void,
 *   setRestoreCaptionTranslation: (value: any) => void,
 *   setDashQuality: (quality: number, audioBandwidth?: number, label?: string, options?: { keepActiveQuality?: boolean, language?: string }) => void,
 * }} options
 */
export function useNetworkQualityLimit({
  props,
  events,
  hasLoaded,
  getPlayer,
  captionTracks,
  activeLegacyFormat,
  getActiveVariantQuality,
  setRestoreCaptionIndex,
  setRestoreCaptionTranslation,
  setDashQuality,
}) {
  /**
   * The numeric quality that the user prefers, before the network quality limit lowers it.
   * Auto is handled separately by `preferAutoQuality`, so that the quality selection
   * code paths, which all work with resolutions, keep a usable value to fall back to.
   * @type {import('vue').ComputedRef<number>}
   */
  const unlimitedVideoQuality = computed(() => {
    // A channel specific auto falls back like the default quality does
    if (props.currentVideoQuality === 'auto') {
      return parseInt(getAutoQualityFallback())
    }

    const value = Number.parseInt(props.currentVideoQuality)
    if (!Number.isNaN(value)) {
      return value
    }

    const defaultQuality = store.getters.getDefaultQuality
    return parseInt(defaultQuality === 'auto' ? getAutoQualityFallback() : defaultQuality)
  })

  /**
   * The quality limit for metered and roaming networks that applies to the active network.
   * @type {import('vue').ComputedRef<string>}
   */
  const networkQualityLimit = computed(() => {
    return getNetworkQualityLimit(store.getters.getMeteredNetworkQualityLimit, store.getters.getRoamingQualityLimit)
  })

  /**
   * Whether the user picked a quality in the player since the network became metered or started roaming.
   * The network quality limit leaves their choice alone until the network changes.
   * A reload keeps it, unless the network became metered or started roaming again in the meantime.
   */
  const networkQualityLimitOverridden = ref(props.playerHandoffState?.networkQualityLimitOverridden === true &&
    props.playerHandoffState.limitedConnection === getLimitedConnection())

  /** @type {import('vue').ComputedRef<number>} */
  const preferredVideoQuality = computed(() => {
    // Below every quality, which picks the lowest one
    if (props.playsSilentlyInBackground) {
      return 0
    }

    if (networkQualityLimitOverridden.value) {
      return unlimitedVideoQuality.value
    }

    return parseInt(limitQuality(`${unlimitedVideoQuality.value}`, networkQualityLimit.value))
  })

  // Apply the limit for metered and roaming networks when the network or the limit changes during
  // playback, for example when leaving Wi-Fi for mobile data, and lift it again when returning
  watch([networkMetered, networkRoaming, networkQualityLimit], ([metered, roaming, limit], [wasMetered, wasRoaming, previousLimit]) => {
    // A quality the viewer picked no longer bypasses the limit
    const overrideEnded = ((metered && !wasMetered) || (roaming && !wasRoaming)) && networkQualityLimitOverridden.value
    if ((metered && !wasMetered) || (roaming && !wasRoaming)) {
      networkQualityLimitOverridden.value = false
    }

    if (!getPlayer()) {
      return
    }

    getPlayer().configure('abr.restrictions.maxPixels', getAutoQualityMaxPixels(networkQualityLimit.value))

    if (props.format === 'legacy') {
      // A progressive source only reloads for a different quality the limit asks for
      if (limit === previousLimit && !overrideEnded) return
      // A stricter limit leaves a source at or below it alone, a lifted one returns to the preferred quality
      const onlyLower = overrideEnded || limitHeight(limit) < limitHeight(previousLimit)
      if (hasLoaded.value) {
        switchLegacyFormatForNetwork({ onlyLower })
      } else {
        // The source that is loading may not match the new limit. Compare with the limit it started
        // with once it loaded, as a limit that changes back meanwhile asks for nothing.
        legacyNetworkLimitPending = {
          previousLimit: legacyNetworkLimitPending?.previousLimit ?? previousLimit,
          overrideEnded: (legacyNetworkLimitPending?.overrideEnded ?? false) || overrideEnded
        }
      }
      return
    }

    if (props.format !== 'dash' || !hasLoaded.value || getPlayer().getConfiguration().abr.enabled) {
      return
    }

    const activeVariant = getPlayer().getVariantTracks().find(track => track.active)
    const activeQuality = Number(getActiveVariantQuality())
    setDashQuality(
      preferredVideoQuality.value,
      typeof activeVariant?.audioBandwidth === 'number' ? activeVariant.audioBandwidth : undefined,
      activeVariant?.label || undefined,
      {
        keepActiveQuality: true,
        language: activeVariant?.language,
        // A lower quality plays what is already buffered first, as it no longer costs data.
        // A higher one replaces the buffer, which can last minutes at a low quality, but keeps
        // a few seconds of it so playback doesn't stall.
        clearBufferSafeMargin: preferredVideoQuality.value > activeQuality ? NETWORK_CHANGE_SAFE_MARGIN_SECONDS : null
      }
    )
  })

  /** Whether the network quality limit changed while a legacy source loaded */
  /**
   * A network quality limit change while a legacy source loaded: the limit before it, and whether
   * a quality the viewer picked stopped bypassing the limit.
   * @type {{ previousLimit: string, overrideEnded: boolean } | null}
   */
  let legacyNetworkLimitPending = null

  /** Applies a network quality limit that changed while the legacy source loaded */
  function applyPendingLegacyNetworkLimit() {
    const pending = legacyNetworkLimitPending
    legacyNetworkLimitPending = null
    if (pending === null) return
    const limit = networkQualityLimit.value
    if (limit === pending.previousLimit && !pending.overrideEnded) return
    switchLegacyFormatForNetwork({
      onlyLower: pending.overrideEnded || limitHeight(limit) < limitHeight(pending.previousLimit)
    })
  }

  /**
   * Progressive sources don't adapt, so switch loaded legacy playback to the format of the preferred
   * quality like the quality menu does, keeping its position, rate, paused state and captions.
   * @param {{ onlyLower: boolean }} options `onlyLower` keeps a source at or below the preferred quality
   */
  function switchLegacyFormatForNetwork({ onlyLower }) {
    legacyNetworkLimitPending = null
    if (props.legacyFormats.length === 0 || activeLegacyFormat.value === null) return

    const format = findLegacyFormatForQuality(props.legacyFormats, preferredVideoQuality.value)
    const readResolution = getLegacyFormatResolution(props.legacyFormats)
    const targetResolution = readResolution(format)
    const activeResolution = readResolution(activeLegacyFormat.value)
    // Another format of the same quality, which the viewer may have picked, meets the limit too.
    // A source of unknown quality may be above the limit.
    if (activeResolution === targetResolution ||
      (onlyLower && activeResolution !== null && targetResolution !== null && activeResolution < targetResolution)) return

    events.dispatchEvent(new CustomEvent('setLegacyFormat', {
      detail: {
        format,
        keepsPlaybackState: true
      }
    }))
  }

  /**
   * Hides the active caption before a legacy source reload, as the browser keeps showing it,
   * and remembers it, including a translation that the reload removes, for once the new source loaded.
   */
  function holdActiveCaptionForLegacyReload() {
    const textTracks = getPlayer().getTextTracks()
    const activeCaptionIndex = textTracks.findIndex(caption => caption.active)
    if (activeCaptionIndex < 0) return

    const activeCaption = captionTracks.captionSources.get(getPlayer())?.get(textTracks[activeCaptionIndex].id)
    setRestoreCaptionTranslation(activeCaption && !props.captions.some(caption => caption.id === activeCaption.id) &&
      props.captionTranslations.some(caption => caption.id === activeCaption.id)
      ? activeCaption
      : null)
    setRestoreCaptionIndex(activeCaptionIndex)
    getPlayer().selectTextTrack(null, false)
  }

  /** Whether the tab of media that played silently showed while a source switch loaded */
  let restoresQualityAfterLoad = false

  // Media that played silently in a background tab plays the preferred quality once its tab shows
  watch(() => props.playsSilentlyInBackground, (silent) => {
    if (silent || !getPlayer() || props.format !== 'dash') {
      return
    }
    if (!hasLoaded.value) {
      // The first load uses the preferred quality on its own, a source switch doesn't
      restoresQualityAfterLoad = true
      return
    }
    restoreQualityAfterBackground()
  })

  function restoreQualityAfterBackground() {
    if (preferAutoQuality.value) {
      getPlayer().configure({ abr: { enabled: true } })
      return
    }

    const activeVariant = getPlayer().getVariantTracks().find(track => track.active)
    setDashQuality(
      preferredVideoQuality.value,
      typeof activeVariant?.audioBandwidth === 'number' ? activeVariant.audioBandwidth : undefined,
      activeVariant?.label || undefined,
      { keepActiveQuality: true, language: activeVariant?.language, clearBufferSafeMargin: NETWORK_CHANGE_SAFE_MARGIN_SECONDS }
    )
  }

  /** @type {import('vue').ComputedRef<boolean>} */
  const preferAutoQuality = computed(() => {
    if (!autoQualitySupported.value || props.playsSilentlyInBackground) {
      return false
    }

    if (props.currentVideoQuality === 'auto') {
      return true
    }

    // Only fall back to the setting when no quality was passed in,
    // e.g. before the watch page has resolved a channel specific one
    return Number.isNaN(Number.parseInt(props.currentVideoQuality)) &&
      store.getters.getDefaultQuality === 'auto'
  })

  /** @type {import('vue').ComputedRef<boolean>} */
  const isSabrPlayback = computed(() => {
    return !!process.env.SUPPORTS_LOCAL_API &&
      props.format !== 'legacy' &&
      props.manifestMimeType === MANIFEST_TYPE_SABR
  })

  /** @type {import('vue').ComputedRef<boolean>} */
  const autoQualitySupported = computed(() => {
    return streamsSupportAutoQuality(props.format, isSabrPlayback.value)
  })

  return {
    unlimitedVideoQuality,
    networkQualityLimit,
    networkQualityLimitOverridden,
    preferredVideoQuality,
    setLegacyNetworkLimitPending: value => { legacyNetworkLimitPending = value },
    applyPendingLegacyNetworkLimit,
    holdActiveCaptionForLegacyReload,
    getRestoresQualityAfterLoad: () => restoresQualityAfterLoad,
    setRestoresQualityAfterLoad: value => { restoresQualityAfterLoad = value },
    restoreQualityAfterBackground,
    preferAutoQuality,
    isSabrPlayback,
    autoQualitySupported,
  }
}

/** @typedef {ReturnType<typeof useNetworkQualityLimit>} NetworkQualityLimit */
