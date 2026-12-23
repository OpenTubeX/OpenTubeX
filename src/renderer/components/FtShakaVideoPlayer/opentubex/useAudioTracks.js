import store from '../../../store/index'
import { getSavedChannelPreference } from '../../../helpers/channel-preferences'
import { getReadableLanguagesFromSettings } from '../../../helpers/original-text'
import { DUB_ROLES, getAudioTrackLanguage, getDefaultAudioVariants, ORIGINAL_AUDIO } from '../../../helpers/player/defaultAudioTrack'
import { deduplicateAudioTracks } from '../../../helpers/player/utils'

/**
 * Chooses the audio track to play, and reports the one that plays and the one the user picks.
 * @param {import('./playerContext').PlayerContext & {
 *   hasMultipleAudioTracks: import('vue').Ref<boolean>,
 * }} options
 */
export function useAudioTracks({ props, emit, getPlayer, hasMultipleAudioTracks }) {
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
      dubLanguages: store.getters.getAutoSelectDubs ? getReadableLanguagesFromSettings() : null
    })
  }

  /**
   * Lets playback start with the picked track or the channel's language, instead of loading the
   * main audio first. Shaka can't tell which dubs replace the original audio, and videos without
   * the track start with the main audio, so the track is chosen again once the source has loaded.
   * @returns {shaka.extern.AudioPreference[]}
   */
  function getPreferredAudio() {
    const main = { role: 'main' }
    const label = props.pickedAudioTrack?.label
    const language = props.pickedAudioTrack?.language ?? getChannelAudioLanguage()
    return [
      ...label ? [{ label }] : [],
      ...language && language !== ORIGINAL_AUDIO
        // HLS tracks have no roles
        ? [...['main', ...DUB_ROLES].map(role => ({ language, role })), { language }]
        : [],
      main
    ]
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

  /** @param {shaka.extern.AudioTrack} track */
  function handleAudioTrackPicked({ label, language }) {
    emit('audio-track-user-set', {
      label: label || null,
      language: getAudioTrackLanguage(getPlayer().getVariantTracks(), language)
    })
  }

  return {
    chooseAudioVariants,
    getPreferredAudio,
    selectAudioTrack,
    emitAudioTrack,
    handleAudioTrackPicked,
  }
}

/** @typedef {ReturnType<typeof useAudioTracks>} AudioTracks */
