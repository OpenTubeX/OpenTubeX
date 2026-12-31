import { onActivated, watch } from 'vue'
import store from '../../../store/index'
import { getSavedChannelPreference } from '../../../helpers/channel-preferences'
import { getReadableLanguagesFromSettings } from '../../../helpers/original-text'
import { DUB_ROLES, getAudioTrackLanguage, getDefaultAudioVariants, ORIGINAL_AUDIO } from '../../../helpers/player/defaultAudioTrack'
import { isStableVolumeOf, STABLE_VOLUME } from '../../../helpers/player/sabrAudioTracks'
import { deduplicateAudioTracks } from '../../../helpers/player/utils'

/**
 * Chooses the audio track to play, and reports the one that plays and the one the user picks.
 * @param {import('./playerContext').PlayerContext & {
 *   hasMultipleAudioTracks: import('vue').Ref<boolean>,
 * }} options
 */
export function useAudioTracks({ props, emit, events, getPlayer, hasLoaded, shortsNavigationSuspended, hasMultipleAudioTracks }) {
  /** @returns {string | null} the language saved for this video's channel, or `ORIGINAL_AUDIO` */
  function getChannelAudioLanguage() {
    const value = getSavedChannelPreference(store, props.channelId, 'audioTrack')
    return typeof value === 'string' && value !== '' ? value : null
  }

  /**
   * The variants with the audio track to play.
   * @param {shaka.extern.Track[]} variants
   */
  function chooseAudioVariants(variants) {
    return getDefaultAudioVariants(variants, {
      picked: props.pickedAudioTrack,
      channelLanguage: getChannelAudioLanguage(),
      // The languages the user reads, when dubs replace original audio in other languages
      dubLanguages: store.getters.getAutoSelectDubs ? getReadableLanguagesFromSettings() : null,
      stableVolume: store.getters.getPreferStableVolume
    })
  }

  /**
   * Lets playback start with the picked track or the channel's language, instead of loading the
   * main audio first. Shaka can't tell which dubs replace the original audio, and videos without
   * the track start with the main audio, so the track is chosen again once the source has loaded.
   * @returns {shaka.extern.AudioPreference[]}
   */
  function getPreferredAudio() {
    const { label = null, language: pickedLanguage = null } = props.pickedAudioTrack ?? {}
    const preferences = label ? [{ label }] : []
    // DASH manifests only tell it from Voice Boost by its label, which has the name of the track
    // too when a video has several. Those videos start with the regular audio.
    const prefersStableVolume = store.getters.getPreferStableVolume && !props.pickedAudioTrack
    const stableVolumeRoles = prefersStableVolume ? ['drc'] : []
    for (const language of [pickedLanguage, getChannelAudioLanguage()]) {
      if (language === ORIGINAL_AUDIO) break
      if (language === null) continue
      preferences.push(...[...stableVolumeRoles, 'main', ...DUB_ROLES].map(role => ({ language, role })))
      // Dubs in HLS have no roles. Elsewhere this would also match audio descriptions.
      if (props.manifestMimeType === 'application/x-mpegurl') preferences.push({ language })
    }
    if (prefersStableVolume) preferences.push({ role: 'drc' }, { label: STABLE_VOLUME })
    return [...preferences, { role: 'main' }]
  }

  /**
   * The label of the track to play after a source switch: the picked track's or the preferred
   * Stable Volume's, which the previous source can have lacked, or else the one of the track
   * that played.
   * @param {string | undefined} previousLabel
   */
  function getLabelAfterSourceSwitch(previousLabel) {
    const { pickedAudioTrack } = props
    const isWanted = pickedAudioTrack
      ? label => !!label && label === pickedAudioTrack.label
      : label => store.getters.getPreferStableVolume && isStableVolumeOf(label, previousLabel)
    return getPlayer().getVariantTracks().find(({ label }) => isWanted(label))?.label ?? previousLabel
  }

  /** Automatic quality keeps the audio it started with, so switch it when another track should play. */
  function selectAudioTrack() {
    if (!hasMultipleAudioTracks.value) return

    const variants = chooseAudioVariants(getPlayer().getVariantTracks())
    if (variants.length === 0 || variants.some(variant => variant.active)) return

    const { language, label } = variants[0]
    const track = [...deduplicateAudioTracks(getPlayer().getAudioTracks()).values()]
      .find(audioTrack => audioTrack.language === language && audioTrack.label === label)
    if (track) getPlayer().selectAudioTrack(track)
  }

  function emitAudioTrack() {
    const variants = getPlayer()?.getVariantTracks() ?? []
    emit('audio-track-updated', getAudioTrackLanguage(variants, variants.find(variant => variant.active)?.language))
  }

  // Retained Shorts players share the page's value with the one that is shown, so a
  // hidden one keeps its changes to itself and reports its track once it returns
  function handleAudioTrackChanged() {
    if (!shortsNavigationSuspended.value) emitAudioTrack()
  }

  onActivated(() => {
    if (hasLoaded.value) emitAudioTrack()
  })

  watch(() => [props.webAudioTracks, props.pendingWebAudioLabel], () => {
    events.dispatchEvent(new CustomEvent('webAudioTracksChanged'))
  })

  /** @param {{ label: string | null, language: string }} track */
  function handleAudioTrackPicked({ label, language }) {
    emit('audio-track-user-set', {
      label: label || null,
      language: getAudioTrackLanguage(getPlayer().getVariantTracks(), language)
    })
  }

  return {
    chooseAudioVariants,
    getPreferredAudio,
    getLabelAfterSourceSwitch,
    selectAudioTrack,
    handleAudioTrackChanged,
    handleAudioTrackPicked,
  }
}

/** @typedef {ReturnType<typeof useAudioTracks>} AudioTracks */
