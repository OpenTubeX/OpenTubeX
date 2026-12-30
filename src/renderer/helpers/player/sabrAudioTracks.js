// @ts-check

export const STABLE_VOLUME = 'Stable Volume'
const VOICE_BOOST = 'Voice Boost'

/**
 * The label of an audio track in the SABR manifest, which youtubei.js also uses in its DASH manifests.
 * @param {{ label?: string, isDrc?: boolean, isVoiceBoost?: boolean }} format
 * @param {boolean} hasEnhancedAudio whether the video has a Stable Volume or Voice Boost track
 * @returns {string | null}
 */
export function getSabrAudioTrackLabel({ label, isDrc, isVoiceBoost }, hasEnhancedAudio) {
  const enhancement = isDrc ? STABLE_VOLUME : isVoiceBoost ? VOICE_BOOST : null
  if (label) return enhancement ? `${label} (${enhancement})` : label
  return hasEnhancedAudio ? enhancement ?? 'Original' : null
}

/**
 * Whether a label, which is the same in all manifests, names the Stable Volume version of a track.
 * @param {string | null | undefined} label
 * @param {string | null | undefined} trackLabel
 */
export function isStableVolumeOf(label, trackLabel) {
  // Videos with a single track leave out its name
  return label === STABLE_VOLUME || (!!trackLabel && label === `${trackLabel} (${STABLE_VOLUME})`)
}

/**
 * Whether a label names the Stable Volume or Voice Boost version of a track.
 * @param {string | null | undefined} label
 */
export function isEnhancedAudioLabel(label) {
  return [STABLE_VOLUME, VOICE_BOOST].some(name => label === name || label?.endsWith(` (${name})`))
}

/**
 * The Stable Volume and Voice Boost tracks that the WEB client offers and the
 * visionOS client doesn't, which leaves out Voice Boost, and Stable Volume for
 * videos with dubs.
 * @param {import('youtubei.js').Misc.Format[]} webFormats
 * @param {import('youtubei.js').Misc.Format[]} visionOsFormats
 * @returns {{ label: string, language: string | null, isStableVolume: boolean, isOriginal: boolean }[]}
 */
export function getWebOnlyAudioTracks(webFormats, visionOsFormats) {
  /** @param {import('youtubei.js').Misc.Format} format */
  const getKey = format => `${format.audio_track?.id ?? ''}-${format.is_drc ? 'drc' : 'vb'}`
  /** @param {import('youtubei.js').Misc.Format} format */
  const isEnhanced = format => format.has_audio && !!(format.is_drc || format.is_vb)

  const known = new Set(visionOsFormats.filter(isEnhanced).map(getKey))
  const tracks = []
  for (const format of webFormats.filter(isEnhanced)) {
    const key = getKey(format)
    if (known.has(key)) continue
    known.add(key)
    tracks.push({
      label: /** @type {string} */ (getSabrAudioTrackLabel({
        label: format.audio_track?.display_name,
        isDrc: format.is_drc,
        isVoiceBoost: format.is_vb,
      }, true)),
      language: format.language ?? null,
      isStableVolume: !!format.is_drc,
      // YouTube only describes the audio of videos with several tracks
      isOriginal: !format.audio_track || !!format.is_original,
    })
  }
  return tracks
}
