import { toNativeWebVtt, toStyledYouTubeCaptionUrl } from '../../../helpers/player/youtubeTimedText'
import { files as platformFiles } from '../../../platform/files'
import { computed, onActivated, shallowRef } from 'vue'
import shaka from 'shaka-player'
import store from '../../../store/index'
import { getSubtitleRequestUrl, isTranslatedCaptionUrl } from '../../../helpers/player/subtitleCookies'
import { TranslationDownloadNotConfirmedError } from '../../../helpers/translation/downloadConfirmation'
import { getPreferredCaption } from '../../../../captionLanguages'
import {
  createLocalCaption,
  LOCAL_CAPTION_FILE_TYPES,
  normalizeLocalCaptionText,
} from '../../../helpers/player/localCaptions'
import { showToast } from '../../../helpers/utils'

export function findMatchingTextTrack(textTracks, caption) {
  if (!caption) {
    return null
  }

  const originalTextId = caption.originalTextId ?? caption.id

  return textTracks.find(track => originalTextId != null && track.originalTextId === originalTextId) ??
    textTracks.find(track => track.language === caption.language && track.label === caption.label) ??
    null
}

/** A translated caption track that could not be translated, which playback goes on without. */
export class CaptionTranslationError extends Error {
  /** @param {unknown} cause */
  constructor(cause) {
    super('Could not translate the captions', { cause })
    this.name = 'CaptionTranslationError'
  }
}

/**
 * A track element only reads WebVTT.
 * @param {string} captionUrl
 */
function toNativeCaptionUrl(captionUrl) {
  const url = new URL(captionUrl)
  url.searchParams.set('fmt', 'vtt')
  return url.toString()
}

/**
 * Loads the captions of a native track once it is shown, again after an
 * attempt failed, until the track is removed.
 * @param {HTMLTrackElement} element
 * @param {() => Promise<string>} getSource the URL of the captions
 * @param {string} errorMessage
 */
function loadNativeTrackWhenShown(element, getSource, errorMessage) {
  const textTracks = element.parentElement?.textTracks
  if (!textTracks) return
  let loading = false
  // Captions turned off and on again while loading, which can now be the user's pick
  let changedWhileLoading = false
  const load = async () => {
    if (!element.isConnected) {
      textTracks.removeEventListener('change', load)
      return
    }
    if (loading) {
      changedWhileLoading = true
      return
    }
    if (element.track.mode === 'disabled') return
    loading = true
    changedWhileLoading = false
    try {
      element.src = await getSource()
      textTracks.removeEventListener('change', load)
      return
    } catch (error) {
      if (!(error instanceof TranslationDownloadNotConfirmedError)) console.error(errorMessage, error)
    } finally {
      loading = false
    }
    if (changedWhileLoading) load()
  }
  textTracks.addEventListener('change', load)
  load()
}

/**
 * Adds the video's, translated and local captions to the player, and selects between them.
 * @param {import('./playerContext').PlayerContext & {
 *   secondaryCaptions: ReturnType<typeof import('./useSecondaryCaptions').useSecondaryCaptions>,
 *   shortsControls: import('./useShortsControls').ShortsControls,
 *   handleError: (error: shaka.util.Error, context: string, details: object | null) => void,
 *   getLoadGeneration: () => number,
 *   setRestoreCaptionIndex: (value: number | null) => void,
 *   showOverlayControls: () => void,
 * }} options
 */
export function useCaptionTracks({
  props,
  emit,
  t,
  locale,
  container,
  hasLoaded,
  getPlayer,
  secondaryCaptions,
  shortsControls,
  handleError,
  getLoadGeneration,
  setRestoreCaptionIndex,
  showOverlayControls,
}) {
  // Retained Shorts players share the page's value with the other players
  onActivated(() => {
    if (hasLoaded.value) emit('subtitles-state-updated', getPlayer().getTextTracks().some(track => track.active))
  })

  const preferredCaptionLocale = computed(() => {
    return store.getters.getPreferredCaptionLocale || locale.value
  })
  let lastSelectedCaptionTrack = null

  function getCaptionToEnable() {
    return getPreferredCaption(
      props.captions,
      preferredCaptionLocale.value,
      store.getters.getEnableCaptionTranslations
    )
  }

  const captionSources = new WeakMap()

  /**
   * Subtitle files the user loaded for this video, added again whenever the player reloads it.
   * @type {import('vue').ShallowRef<{ url: string, label: string, language: string, mimeType: string }[]>}
   */
  const localCaptions = shallowRef(props.playerHandoffState?.localCaptions ?? [])

  function getTextTrackToEnable(textTracks) {
    return findMatchingTextTrack(textTracks, lastSelectedCaptionTrack) ??
      findMatchingTextTrack(textTracks, getCaptionToEnable()) ??
      textTracks[0]
  }

  function clearDisplayedCaptions() {
    const textContainer = container.value?.getElementsByClassName('shaka-text-container')[0]

    if (textContainer instanceof HTMLElement) {
      textContainer.replaceChildren()
    }
  }

  function wrapTextTrackSelection() {
    const selectTextTrack = getPlayer().selectTextTrack.bind(getPlayer())

    // Shaka's own UI only passes the track, so anything without `isUserAction`
    // is a selection the user made themselves. Only picking a track in the menu
    // changes the remembered auto-translation, toggling captions on doesn't.
    getPlayer().selectTextTrack = (track = null, isUserAction = true, isTrackChoice = isUserAction) => {
      const activeTextTrack = getPlayer().getTextTracks().find(textTrack => textTrack.active)

      if (isUserAction) {
        // A caption chosen while the tracks are still being added must not be replaced by the restored one,
        // nor by an auto-translation picked earlier that is still translating.
        setRestoreCaptionIndex(null)
        captionTranslationSelectionGeneration++

        // For videos played from a URL, Shaka applies the preferred captions only after the first frame
        // has loaded, if no captions are on by then. Drop the preference so it can't undo the user's choice.
        if (getPlayer().getConfiguration().preferredText.length > 0) {
          getPlayer().configure('preferredText', [])
        }

        emit('subtitles-state-user-set', track !== null)
      }

      if (track === null) {
        clearDisplayedCaptions()
      } else {
        lastSelectedCaptionTrack = track
        captionsChosenByUser = isUserAction

        if (isTrackChoice) {
          rememberAutoTranslatedCaption(track)
        }

        // Picking the shown captions again loads them again when they weren't translated
        const reload = isUserAction && activeTextTrack?.id === track.id &&
          untranslatedCaptionUrls.has(captionOfTrack(track)?.url)
        if (activeTextTrack && (activeTextTrack.id !== track.id || reload)) {
          selectTextTrack(null)
          clearDisplayedCaptions()
        }
      }

      selectTextTrack(track)
      emit('subtitles-state-updated', track !== null)
    }
  }

  /**
   * Lets the user pick an SRT or WebVTT file and shows it as a new caption track.
   * @param {shaka.Player} captionPlayer
   * @returns {Promise<boolean>}
   */
  async function loadLocalCaption(captionPlayer) {
    try {
      const file = await platformFiles.pickFile({
        description: t('Video.Player.Subtitle File.Subtitle Files'),
        acceptedTypes: LOCAL_CAPTION_FILE_TYPES,
        rememberDirectoryId: 'local-captions',
      })
      if (file === null || captionPlayer !== getPlayer()) {
        return false
      }

      const text = normalizeLocalCaptionText(file.name, await file.text())
      const caption = createLocalCaption(file.name, text, captionPlayer.getTextTracks().map(track => track.label))
      // Check the file now, Shaka would only parse it once the track is shown
      const cues = caption && shaka.text.TextEngine.findParser(caption.mimeType)().parseMedia(
        new TextEncoder().encode(text),
        { periodStart: 0, segmentStart: 0, segmentEnd: Infinity, vttOffset: 0 },
        caption.url,
        []
      )
      if (!cues?.length) {
        throw new Error(`${file.name} contains no SRT or WebVTT subtitles`)
      }

      const track = await addCaptionTrack(caption, captionPlayer)
      if (captionPlayer !== getPlayer() || track === null) {
        return false
      }

      localCaptions.value = [...localCaptions.value, caption]
      captionPlayer.selectTextTrack(track)
      return true
    } catch (error) {
      console.error('Failed to load the subtitle file', error)
      showToast({ message: t('Video.Player.Subtitle File.Error'), icon: ['fas', 'circle-exclamation'] })
      return false
    }
  }

  let captionTranslationSelectionGeneration = 0
  // Whether the user picked the shown captions, rather than a default or a restored choice, which
  // decides whether translating them counts as automatic, see `translationModelDownloads`.
  let captionsChosenByUser = false
  let nextNativeCaptionPlaceholder = 0

  /**
   * The URLs of translated captions that were shown without translating them, as they would have needed
   * a model download that automatic translations don't start. Picking them in the menu loads them again.
   * @type {Set<string>}
   */
  const untranslatedCaptionUrls = new Set()

  /**
   * Translates captions when they load, which means once they're shown, not
   * when the track is added: most added translations are never shown.
   * @param {string} url
   * @param {string} [captionUrl] the URL of the caption track, when it requests another format
   * @param {boolean} [automatic] whether the user didn't pick the captions
   * @returns {Promise<string>}
   */
  async function getTranslatedCaptionRequestUrl(url, captionUrl = url, automatic = !captionsChosenByUser) {
    const selectionGeneration = captionTranslationSelectionGeneration
    try {
      const translatedUrl = await getSubtitleRequestUrl(url, store.getters, undefined, undefined, { automatic })
      untranslatedCaptionUrls.delete(captionUrl)
      return translatedUrl
    } catch (error) {
      if (automatic && error instanceof TranslationDownloadNotConfirmedError) {
        untranslatedCaptionUrls.add(captionUrl)
        // After Shaka handled the failed request, unless the user picked captions since, which load again
        if (selectionGeneration === captionTranslationSelectionGeneration) {
          queueMicrotask(() => showOriginalOfUntranslatedCaptions(captionUrl))
        }
      }
      throw error
    }
  }

  /**
   * Shows the captions that a translation would have translated, while the
   * translation is still shown without its text.
   * @param {string} translationUrl
   */
  function showOriginalOfUntranslatedCaptions(translationUrl) {
    const tracks = getPlayer()?.getTextTracks() ?? []
    const activeTrack = tracks.find(track => track.active)
    if (!activeTrack || captionOfTrack(activeTrack)?.url !== translationUrl) return

    /** @param {string} url */
    const withoutTranslation = (url) => {
      const parsed = new URL(url)
      parsed.searchParams.delete('tlang')
      parsed.searchParams.delete('fmt')
      return parsed.toString()
    }
    const original = withoutTranslation(translationUrl)
    // Tracks from a SABR manifest, and legacy automatic captions, are only found through the caption list.
    const originalTrack = tracks.find((track) => {
      const url = track.id !== activeTrack.id ? captionOfTrack(track)?.url : undefined
      return url !== undefined && !isTranslatedCaptionUrl(url) && URL.canParse(url) && withoutTranslation(url) === original
    })
    if (originalTrack) getPlayer().selectTextTrack(originalTrack, false)
  }

  /**
   * The caption that a text track shows.
   * @param {shaka.extern.Track} track
   */
  function captionOfTrack(track) {
    return captionSources.get(getPlayer())?.get(track.id) ??
      props.captions.find(caption => findMatchingTextTrack([track], caption))
  }

  /**
   * Native WebVTT tracks bypass Shaka's networking engine, so authenticate
   * external captions before handing them to the player as well. Translated
   * ones load through the request filter, or for native tracks, once shown.
   * @param {{ url: string, label: string, language: string, mimeType: string }} caption
   * @param {shaka.Player} [captionPlayer]
   * @returns {Promise<shaka.extern.Track | null>} null when another source loaded meanwhile
   */
  async function addCaptionTrack(caption, captionPlayer = getPlayer()) {
    const generation = getLoadGeneration()
    const loaded = hasLoaded.value
    const translated = isTranslatedCaptionUrl(caption.url)
    // Shaka parses YouTube's styled format itself, while track elements only read WebVTT
    const styledUrl = toStyledYouTubeCaptionUrl(caption.url)
    // Shaka would load other formats of native tracks right away, so a translation or styled captions
    // start as an empty WebVTT track, which they replace once they are shown.
    const nativeTrack = captionPlayer.getLoadMode() === shaka.Player.LoadMode.SRC_EQUALS && (translated || styledUrl !== caption.url)
    const url = nativeTrack
      ? `data:text/vtt;charset=utf-8,WEBVTT%0A%0ANOTE%20${++nextNativeCaptionPlaceholder}%0A`
      : translated
        ? caption.url
        // Track elements read only WebVTT that the browser parses, while Shaka's parser also reads
        // YouTube's srv3 captions and fixes YouTube's WebVTT in local files, see `CaptionTextParser`.
        // The caption keeps its text, as a later source can play with Shaka's parser again.
        : captionPlayer.getLoadMode() === shaka.Player.LoadMode.SRC_EQUALS && caption.url.startsWith('data:text/vtt')
          ? `data:text/vtt;charset=utf-8,${encodeURIComponent(toNativeWebVtt(decodeURIComponent(caption.url.slice(caption.url.indexOf(',') + 1))))}`
          : await getSubtitleRequestUrl(styledUrl, store.getters)
    // A source that loaded while the request was authenticated adds its own captions
    if (generation !== getLoadGeneration() || (loaded && !hasLoaded.value)) return null
    const track = await captionPlayer.addTextTrackAsync(
      url,
      caption.language,
      'captions',
      nativeTrack ? 'text/vtt' : caption.mimeType,
      undefined,
      caption.label
    )
    if (nativeTrack) {
      const element = [...captionPlayer.getMediaElement()?.querySelectorAll('track') ?? []].find(element => element.src === url)
      if (element && translated) {
        const nativeUrl = toNativeCaptionUrl(caption.url)
        loadNativeTrackWhenShown(element, () => getTranslatedCaptionRequestUrl(nativeUrl, caption.url), 'Failed to translate the captions')
      } else if (element) {
        loadNativeTrackWhenShown(element, async () => {
          const response = await fetch(await getSubtitleRequestUrl(styledUrl, store.getters))
          if (!response.ok) throw new Error(`Captions request failed with HTTP ${response.status}`)
          return `data:text/vtt;charset=utf-8,${encodeURIComponent(toNativeWebVtt(await response.text()))}`
        }, 'Failed to load the captions')
      }
    }
    if (!captionSources.has(captionPlayer)) captionSources.set(captionPlayer, new Map())
    captionSources.get(captionPlayer).set(track.id, caption)
    return track
  }

  /**
   * @param {{ url: string, label: string, language: string, mimeType: string }} caption
   * @param {shaka.Player} captionPlayer
   * @returns {Promise<boolean>}
   */
  async function selectCaptionTranslation(caption, captionPlayer) {
    if (captionPlayer.isLive()) {
      return false
    }

    const selectionGeneration = ++captionTranslationSelectionGeneration
    let track = findMatchingTextTrack(captionPlayer.getTextTracks(), caption)

    try {
      // The menu waits for the translation, which a later choice overtakes. Loading the track reuses it.
      if (isTranslatedCaptionUrl(caption.url)) {
        const nativeTrack = captionPlayer.getLoadMode() === shaka.Player.LoadMode.SRC_EQUALS
        await getTranslatedCaptionRequestUrl(nativeTrack ? toNativeCaptionUrl(caption.url) : caption.url, caption.url, false)
      }
      track ??= await addCaptionTrack(caption, captionPlayer)
      if (track === null) return false
    } catch (error) {
      // A download the user declined needs no message
      if (!(error instanceof TranslationDownloadNotConfirmedError)) handleError(error, 'addTextTrackAsync', caption)
      return false
    }

    if (
      selectionGeneration !== captionTranslationSelectionGeneration ||
      captionPlayer !== getPlayer()
    ) {
      return false
    }

    captionPlayer.selectTextTrack(track)
    return true
  }

  /**
   * Picking an auto-translation makes later videos open with captions translated into the same language,
   * picking any other track forgets it again.
   * @param {shaka.extern.Track} track
   */
  function rememberAutoTranslatedCaption(track) {
    const caption = captionOfTrack(track)
    const language = caption?.isAutotranslated ? caption.language : ''

    if (language !== store.getters.getAutoTranslatedCaptionLocale) {
      store.dispatch('updateAutoTranslatedCaptionLocale', language)
    }
  }

  function handleTextTrackChanged() {
    shortsControls.syncShortsCaptionsEnabled()
    secondaryCaptions.restoreSecondaryCaption()
    secondaryCaptions.updateSecondaryCaptionText()
  }

  function toggleCaptions() {
    const textTracks = getPlayer().getTextTracks()

    if (textTracks.length === 0) {
      return false
    }

    if (textTracks.some(track => track.active)) {
      getPlayer().selectTextTrack(null)
    } else {
      getPlayer().selectTextTrack(getTextTrackToEnable(textTracks), true, false)
    }

    showOverlayControls()
    return true
  }

  /**
   * Adds one of the video's captions to the player.
   * @param {{ url: string, label: string, language: string, mimeType: string }} caption
   */
  function addVideoCaption(caption) {
    if (props.format === 'legacy') {
      const url = new URL(caption.url)

      // Translations load once they're shown, see `addCaptionTrack`.
      if (url.hostname.endsWith('.youtube.com') && url.pathname === '/api/timedtext' && !isTranslatedCaptionUrl(caption.url) &&
        url.searchParams.get('caps') === 'asr' && url.searchParams.get('kind') === 'asr' && url.searchParams.get('fmt') === 'vtt') {
        const loadedPlayer = getPlayer()
        const generation = getLoadGeneration()
        return (async () => {
          try {
            const response = await fetch(await getSubtitleRequestUrl(caption.url, store.getters))
            let text = await response.text()

            // position:0% for LTR text and position:100% for RTL text
            text = text.replaceAll(/ align:start position:(?:10)?0%$/gm, '')

            const url = `data:${caption.mimeType};charset=utf-8,${encodeURIComponent(text)}`

            // A source that loaded meanwhile, such as another quality, adds its own captions
            if (getPlayer() !== loadedPlayer || !hasLoaded.value || generation !== getLoadGeneration()) return

            await getPlayer().addTextTrackAsync(
              url,
              caption.language,
              'captions',
              caption.mimeType,
              undefined, // codec, only needed if the captions are inside a container (e.g. mp4)
              caption.label
            )
          } catch (error) {
            if (error instanceof shaka.util.Error) {
              handleError(error, 'addTextTrackAsync', caption)
            } else {
              console.error(error)
            }
          }
        })()
      }
    }
    return addCaptionTrack(caption)
      .catch(error => handleError(error, 'addTextTrackAsync', caption))
  }

  return {
    preferredCaptionLocale,
    getCaptionToEnable,
    captionSources,
    localCaptions,
    wrapTextTrackSelection,
    loadLocalCaption,
    getCaptionTranslationSelectionGeneration: () => captionTranslationSelectionGeneration,
    setCaptionTranslationSelectionGeneration: value => { captionTranslationSelectionGeneration = value },
    setCaptionsChosenByUser: value => { captionsChosenByUser = value },
    getTranslatedCaptionRequestUrl,
    addCaptionTrack,
    selectCaptionTranslation,
    handleTextTrackChanged,
    toggleCaptions,
    addVideoCaption,
  }
}

/** @typedef {ReturnType<typeof useCaptionTracks>} CaptionTracks */
