// @ts-check
// What the native player plays for media of other sites, see watch/views/source.js.
import { getPreferredCaption } from '../../captionLanguages.js'
import { getSavedChannelPreference } from '../../renderer/helpers/channel-preferences'
import { getReadableLanguagesFromSettings } from '../../renderer/helpers/original-text'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'

/** @typedef {import('./MediaSession.js').MediaPage} MediaPage */

/**
 * The captions to start with, or null to start without.
 * @param {MediaPage} page
 */
export function defaultCaptionIndex(page) {
  const captions = page.source?.captions ?? []
  if (captions.length === 0) return null
  const chosen = page.currentSubtitlesState ?? getSavedChannelPreference(store, page.channelPreferenceKey, 'subtitlesState')
  if (!(typeof chosen === 'boolean' ? chosen : store.getters.getEnableSubtitlesByDefault)) return null
  const caption = getPreferredCaption(captions, store.getters.getPreferredCaptionLocale || i18n.global.locale.value, store.getters.getEnableCaptionTranslations)
  return caption ? captions.indexOf(caption) : 0
}

/**
 * Where a downloaded file is. The page has its address in the WebView's own
 * scheme, which only a WebView can load.
 * @param {string} url
 */
function fileUrl(url) {
  const [, scheme, path] = /\/_capacitor_(file|content)_(\/.*)$/s.exec(url) ?? []
  // The address holds the path as it is, so a name with a `#` or `%` has to be escaped
  if (scheme === 'file') return `file://${path.split('/').map(encodeURIComponent).join('/')}`
  return scheme === 'content' ? `content:/${path}` : url
}

/**
 * @param {object} input
 * @param {MediaPage} input.page
 * @param {string | null} input.manifest the playlist that replaced the one of the source, to leave out ads
 */
export function mediaSource({ page, manifest }) {
  const { source, info } = page
  const locate = (/** @type {string | null} */ url) => source.localFile && url !== null ? fileUrl(url) : url
  const language = getSavedChannelPreference(store, page.channelPreferenceKey, 'audioTrack')
  return {
    videoId: page.historyId ?? page.mediaUrl,
    title: info.title ?? '',
    format: source.manifestSrc ? (source.audioOnly ? 'audio' : 'dash') : 'legacy',
    manifestSrc: locate(manifest ?? source.manifestSrc),
    manifestMimeType: source.manifestMimeType,
    legacyFormats: source.legacyFormats.map((/** @type {any} */ format) => ({ ...format, url: locate(format.url) })),
    separateAudioUrl: source.separateAudioUrl ?? null,
    // Coub media plays on until the viewer leaves it, unlike other videos under a longer soundtrack.
    loopsEndlessly: Boolean(source.separateAudioUrl) && page.isCoub,
    activePlaybackEngine: 'yt-dlp',
    activePlaybackEngineVersion: info.version ?? null,
    audioOnly: source.audioOnly === true,
    localFile: source.localFile === true,
    isLive: source.isLive === true,
    isLiveDvrEnabled: source.isLive === true && Boolean(source.manifestSrc),
    twitchSubOnlyVod: source.twitchSubOnlyVod === true,
    twitchLiveLogin: source.twitchLiveLogin ?? null,
    twitchLiveRecording: source.twitchLiveRecording ?? null,
    playbackRate: source.isLive === true ? 1 : page.currentPlaybackRate,
    videoQuality: page.currentVideoQuality ?? String(store.getters.getDefaultQuality),
    audio: {
      picked: page.pickedAudioTrack,
      channelLanguage: typeof language === 'string' && language !== '' ? language : null,
      dubLanguages: store.getters.getAutoSelectDubs ? getReadableLanguagesFromSettings() : null,
    },
    captionIndex: defaultCaptionIndex(page),
    durationSeconds: info.duration || null,
  }
}
