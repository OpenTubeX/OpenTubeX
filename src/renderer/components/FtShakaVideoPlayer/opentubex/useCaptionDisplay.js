import { setupCaptionCueLayout } from '../../../helpers/player/captionCueLayout'
import { computed, watch } from 'vue'
import shaka from 'shaka-player'
import { bindIosNativeCaptions } from '../../../helpers/player/iosNativeCaptions'
import { bindNativeCaptionTiming } from '../../../helpers/player/nativeCaptionTiming'
import store from '../../../store/index'
import {
  CAPTION_FONT_FAMILIES,
  DEFAULT_CAPTION_SETTINGS,
  getCaptionPlayerVariables,
  getCaptionStyle,
  getSecondaryCaptionPosition,
  parseCaptionSettings,
} from '../../../helpers/player/caption-settings'

/**
 * The text displayer configuration of the saved caption settings.
 * @param {import('../../../helpers/player/caption-settings').CaptionSettings} settings
 * @returns {Partial<shaka.extern.TextDisplayerConfiguration>}
 */
export function getCaptionTextDisplayerConfig(settings) {
  return {
    fontFamily: CAPTION_FONT_FAMILIES[settings.fontFamily],
    fontColor: settings.fontColor,
    fontOpacity: settings.fontOpacity ?? Number.NaN,
    fontScaleFactor: settings.fontScaleFactor,
    backgroundColor: settings.backgroundColor,
    backgroundOpacity: settings.backgroundOpacity ?? Number.NaN,
    characterEdgeStyle: shaka.config.CharacterEdgeStyle[settings.characterEdgeStyle],
    positionArea: shaka.config.PositionArea[settings.positionArea],
  }
}

/**
 * The caption settings that the captions menu configured.
 * @param {shaka.extern.TextDisplayerConfiguration} config
 * @returns {import('../../../helpers/player/caption-settings').CaptionSettings}
 */
function getCaptionSettingsFromTextDisplayer(config) {
  /** @param {Record<string, unknown>} values */
  const nameOf = (values, value) => Object.keys(values).find(name => values[name] === value)
  return parseCaptionSettings({
    // Font families that aren't Shaka's come from cues, which the menu doesn't offer
    fontFamily: nameOf(CAPTION_FONT_FAMILIES, config.fontFamily),
    fontColor: config.fontColor,
    fontOpacity: Number.isNaN(config.fontOpacity) ? null : config.fontOpacity,
    fontScaleFactor: config.fontScaleFactor,
    backgroundColor: config.backgroundColor,
    backgroundOpacity: Number.isNaN(config.backgroundOpacity) ? null : config.backgroundOpacity,
    characterEdgeStyle: nameOf(shaka.config.CharacterEdgeStyle, config.characterEdgeStyle),
    positionArea: nameOf(shaka.config.PositionArea, config.positionArea),
  })
}

export function resetCaptionSettings() {
  store.dispatch('updateDefaultCaptionSettings', JSON.stringify(DEFAULT_CAPTION_SETTINGS))
}

/**
 * How captions look and when they show: the caption style, the timing offset, and the layout of the caption lines.
 * @param {import('./playerContext').PlayerContext & {
 *   videoGeometry: import('./useVideoGeometry').VideoGeometry,
 *   handleTextTrackChanged: () => void,
 *   updateSecondaryCaptionText: () => void,
 *   wrapTextTrackSelection: () => void,
 * }} options
 */
export function useCaptionDisplay({
  props,
  events,
  container,
  getPlayer,
  videoGeometry,
  handleTextTrackChanged,
  updateSecondaryCaptionText,
  wrapTextTrackSelection,
}) {
  let iosCaptionsCleanup = null
  let captionCueLayoutCleanup = null
  let nativeCaptionTiming = null
  /** @type {shaka.extern.TextDisplayer | null} */
  let captionTextDisplayer = null

  const captionSettings = computed(() => parseCaptionSettings(store.getters.getDefaultCaptionSettings))
  const captionStyle = computed(() => getCaptionStyle(captionSettings.value))
  const captionsUseAppFont = computed(() => captionSettings.value.fontFamily === 'DEFAULT')
  const secondaryCaptionPosition = computed(() => getSecondaryCaptionPosition(captionSettings.value.positionArea))
  // Timing belongs to the current video, rather than the saved appearance settings.
  let captionTimingOffset = props.playerHandoffState?.captionTimingOffset ?? 0

  function updateCaptionTiming(offset) {
    if (!Number.isFinite(offset)) return
    captionTimingOffset = offset
    applyCaptionTiming()
    updateSecondaryCaptionText()
    events.dispatchEvent(new Event('captionTimingChanged'))
  }

  function usesNativeCaptionTracks() {
    return getPlayer()?.getLoadMode() === shaka.Player.LoadMode.SRC_EQUALS
  }

  function applyCaptionTiming() {
    getPlayer()?.configure('textDisplayer.subtitleDelay', usesNativeCaptionTracks() ? 0 : captionTimingOffset)
    nativeCaptionTiming?.update()
  }

  watch([() => props.videoId, () => props.externalUrl], () => updateCaptionTiming(0))

  /**
   * Saves the style picked in the captions menu, which configures the player.
   * @param {shaka.Player} captionPlayer
   */
  function saveCaptionSettings(captionPlayer) {
    const settings = getCaptionSettingsFromTextDisplayer(captionPlayer.getConfiguration().textDisplayer)
    if (Object.entries(settings).some(([setting, value]) => !Object.is(captionSettings.value[setting], value))) {
      store.dispatch('updateDefaultCaptionSettings', JSON.stringify(settings))
    }
  }

  // The settings can also change in the settings, or on another device
  watch(captionSettings, settings => {
    getPlayer()?.configure({ textDisplayer: getCaptionTextDisplayerConfig(settings) })
  })

  const captionPlayerVariables = computed(() => {
    return {
      ...getCaptionPlayerVariables(videoGeometry.videoElementLayoutHeight.value, captionSettings.value.fontScaleFactor),
      '--caption-background': captionStyle.value.background,
    }
  })

  /** @param {HTMLVideoElement} videoElement */
  function bindCaptionLayout(videoElement) {
    captionCueLayoutCleanup = setupCaptionCueLayout(container.value)
    if (process.env.IS_IOS) iosCaptionsCleanup = bindIosNativeCaptions(videoElement)
  }

  /**
   * @param {shaka.extern.TextDisplayer.Factory} textDisplayFactory
   * @returns {shaka.extern.TextDisplayer.Factory}
   */
  function rememberTextDisplayer(textDisplayFactory) {
    return instance => {
      captionTextDisplayer = textDisplayFactory(instance)
      return captionTextDisplayer
    }
  }

  /**
   * Applies the caption timing and follows the viewer's caption choices.
   * @param {HTMLVideoElement} videoElement
   */
  function bindCaptions(videoElement) {
    nativeCaptionTiming = bindNativeCaptionTiming(
      videoElement,
      () => usesNativeCaptionTracks() ? captionTimingOffset : null,
      () => captionTextDisplayer?.remove(0, Infinity)
    )
    getPlayer().addEventListener('loaded', applyCaptionTiming)
    const captionPlayer = getPlayer()
    getPlayer().addEventListener('configurationchanged', () => saveCaptionSettings(captionPlayer))
    wrapTextTrackSelection()
    getPlayer().addEventListener('textchanged', handleTextTrackChanged)
  }

  function releaseCaptions() {
    iosCaptionsCleanup?.()
    iosCaptionsCleanup = null
    captionCueLayoutCleanup?.()
    captionCueLayoutCleanup = null
    nativeCaptionTiming?.release()
    nativeCaptionTiming = null
    captionTextDisplayer = null
    getPlayer()?.removeEventListener('loaded', applyCaptionTiming)
  }

  return {
    captionSettings,
    captionStyle,
    captionsUseAppFont,
    secondaryCaptionPosition,
    getCaptionTimingOffset: () => captionTimingOffset,
    updateCaptionTiming,
    usesNativeCaptionTracks,
    captionPlayerVariables,
    bindCaptionLayout,
    rememberTextDisplayer,
    bindCaptions,
    releaseCaptions,
  }
}

/** @typedef {ReturnType<typeof useCaptionDisplay>} CaptionDisplay */
