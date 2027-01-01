// @ts-check
// The prompt that starts a download with options, and then shows its progress.
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import store from '../../renderer/store/index'
import { isVideoId } from '../../sharedUtils.js'
import { parseTwitchVodId } from '../../twitchUrls'
import { formatDownloadTimestamp, MAX_AUDIO_LANGUAGES, MAX_LOCAL_PLAYLIST_VIDEOS, parseDownloadTimestamp } from '../../ytDlpArguments'
import { usesYtDlpCookiesFor } from '../../ytDlpCookieUses'
import { matchSubtitleTracks, subtitleLanguagesSelector } from '../../ytDlpMetadata'
import { displayAndroidPath } from '../../renderer/helpers/androidStorage'
import { downloadLookupError, downloadStartFailedMessage } from '../../renderer/helpers/downloadErrors'
import { canStopRecording } from '../../renderer/helpers/downloadActivity'
import { chaptersSizeRange, customArgumentEffects, describeVideoFormat, estimateDownloadSize, listDownloadAudioTracks, selectDownloadContainer, selectDownloadVideo } from '../../renderer/helpers/downloadSize'
import {
  baseDownloadOptions,
  DEFAULT_DOWNLOAD_TEMPLATES,
  filterDownloadTimeInput,
  getDownloadTemplateOptions,
  normalizeDownloadOptions,
} from '../../renderer/helpers/downloadTemplates'
import { formatDurationAsTimestamp } from '../../renderer/helpers/durationFormat'
import { formatBytes } from '../../renderer/helpers/fileSize'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../renderer/helpers/restricted-playback'
import { deleteDownloadTemplate, saveDownloadTemplate } from '../../renderer/helpers/saveDownloadTemplates'
import { downloadStartedMessage, findActiveDownload, getRssEpisodeChapters, getRssEpisodeDownloadFields, getTwitchChatDownloadFields, openDownloadsButton } from '../../renderer/helpers/templateDownloads'
import { ytDlp } from '../../renderer/helpers/ytDlp'
import { DOWNLOADS_NEED_FOLDER, folders } from '../../renderer/platform/folders'
import { showError, showToast } from '../actions/toasts.js'
import { downloadProgress, isUnfinished } from '../format/downloads.js'
import { areDownloadOptionsValid, customTemplates, describeDownloadOptions, formatChoices, formatKey, QUALITIES, templateChoices } from '../format/downloadOptions.js'
import { locale, t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'

const DEFAULT_TEMPLATE = 'video:best'

/** @param {string} value */
const optionsOfTemplate = value => getDownloadTemplateOptions(value, customTemplates())

/**
 * The user picks the folder with the system's picker.
 * @param {() => Promise<string | null>} choose
 */
async function chooseFolder(choose) {
  try {
    return await choose()
  } catch (error) {
    showError(error?.message || t('Settings.Data Settings.Unable to write file'))
    return null
  }
}

/**
 * @template {string | number} T
 * Switches the parts of a download, such as its videos, that are left out.
 * @param {Set<T>} deselected
 * @param {T[]} listed the parts the user can see
 * @param {T[] | 'all' | 'none'} numbers toggles the parts, unless all or none are meant
 */
function toggleParts(deselected, listed, numbers) {
  const next = new Set(deselected)
  if (numbers === 'all') for (const number of listed) next.delete(number)
  else if (numbers === 'none') for (const number of listed) next.add(number)
  else for (const number of numbers) if (!next.delete(number)) next.add(number)
  return next
}

/** @param {string} language */
function languageName(language) {
  try {
    const name = new Intl.DisplayNames([locale(), 'en'], { type: 'language' }).of(language)
    // Unknown tags come back as they are.
    if (name && name.toLowerCase() !== language.toLowerCase()) return name
  } catch {
    // Not a valid language tag.
  }
  return null
}

/** @param {{ language: string, kind?: string }} track */
function audioTrackName({ language, kind }) {
  const name = languageName(language.replace(/-desc$/i, '')) ?? language
  switch (kind) {
    case 'original': return t('Downloads.Audio Track.Original', { language: name })
    case 'dubbed': return t('Downloads.Audio Track.Dubbed', { language: name })
    case 'descriptive': return t('Downloads.Audio Track.Descriptive', { language: name })
    default: return name
  }
}

/**
 * @typedef {object} DownloadTarget
 * @property {string} title
 * @property {string} [thumbnail]
 * @property {string} [videoId]
 * @property {string} [externalUrl] media of another site
 * @property {any} [mediaInfo] the formats of that media, when its page loaded them
 * @property {string[]} [videoIds]
 * @property {string} [playlistId]
 * @property {string} [playlistKey]
 * @property {boolean} [isPlaylist]
 * @property {number} [videoCount]
 *
 * @typedef {object} PlaylistVideos the videos of the playlist page that opened the prompt
 * @property {() => any[]} videos
 * @property {() => boolean} loading
 * @property {() => boolean} hasMore
 * @property {() => void} loadAll
 */

/**
 * @param {DownloadTarget} target
 * @param {{ id: string }} page
 * @param {PlaylistVideos | null} playlist
 */
export function createDownloadPrompt(target, page, playlist) {
  const { getters } = store
  const { title, thumbnail = '', videoId = '', externalUrl = '', mediaInfo = null, playlistId = '', playlistKey = '', isPlaylist = false } = target
  const base = Object.freeze(baseDownloadOptions(locale()))
  const normalize = (/** @type {any} */ source) => normalizeDownloadOptions(source, base)
  const options = reactive(/** @type {Record<string, any>} */ ({ ...base }))
  const template = ref('')
  const isChanged = ref(false)
  const downloadId = ref(/** @type {number | null} */ (/** @type {any} */ (findActiveDownload(getters.getYtDlpDownloads, target))?.id ?? null))
  const starting = ref(false)

  // #region templates
  /** @param {string} value */
  function loadTemplate(value) {
    Object.assign(options, normalize(optionsOfTemplate(value) ?? {}))
    template.value = value
    isChanged.value = false
  }
  // The last used template can have been deleted.
  loadTemplate(optionsOfTemplate(getters.getYtDlpSelectedTemplate) === null ? DEFAULT_TEMPLATE : getters.getYtDlpSelectedTemplate)

  /** @param {string} key @param {any} value */
  function setOption(key, value) {
    options[key] = value
    const current = JSON.stringify(normalize(options))
    const matching = [template.value, ...DEFAULT_DOWNLOAD_TEMPLATES.map(entry => entry.value), ...customTemplates().map(entry => `template:${entry.name}`)]
      .find(candidate => JSON.stringify(normalize(optionsOfTemplate(candidate) ?? {})) === current)
    isChanged.value = matching === undefined
    if (matching === undefined) return
    template.value = matching
    store.dispatch('updateYtDlpSelectedTemplate', matching)
  }
  // #endregion

  // #region what the media offers
  const lookup = shallowRef(/** @type {{ pending: boolean, info: any }} */ ({ pending: false, info: mediaInfo }))
  const canLookUp = () => downloadId.value === null && !isPlaylist
  const lookupId = externalUrl || (isVideoId(videoId) ? videoId : '')
  // The pages of other sites hand over the formats they loaded.
  const looksUp = canLookUp() && mediaInfo === null && lookupId !== ''
  function lookUp() {
    // Downloads from other sites never use the cookies.
    const useCookies = !externalUrl && usesYtDlpCookiesFor(getters.getYtDlpCookieUses, 'downloads') && hasConfiguredRestrictedPlaybackAuthentication(getters)
    lookup.value = { pending: true, info: null }
    ytDlp.ytDlpGetPlaybackInfo(lookupId, useCookies, true, false, false, true).then(
      (/** @type {any} */ info) => { lookup.value = { pending: false, info } },
      () => { lookup.value = { pending: false, info: null } }
    )
  }
  if (looksUp) lookUp()
  const argumentEffects = computed(() => customArgumentEffects([getters.getYtDlpDownloadCustomArgs, options.customArgs]))
  const canEstimate = () => canLookUp() && options.mode !== 'subtitles' && !argumentEffects.value.streams
  const playbackInfo = () => canEstimate() ? lookup.value.info : null

  // Picked for this download only, as one video's tracks rarely match another's.
  const pickedLanguages = ref(/** @type {string[]} */ ([]))
  /** @type {import('vue').ComputedRef<any[]>} */
  const audioTracks = computed(() => canLookUp() ? listDownloadAudioTracks(lookup.value.info) : [])
  const selectedLanguages = () => {
    const values = audioTracks.value.map(track => track.language)
    const available = pickedLanguages.value.filter(language => values.includes(language))
    if (available.length === 0) return values.slice(0, 1)
    return options.mode === 'video' ? available : available.slice(0, 1)
  }
  // Until a track is picked yt-dlp chooses the default one itself, unless a codec
  // preference could make it rank another language first.
  const requestedLanguages = () => options.mode !== 'subtitles' && audioTracks.value.length > 1 &&
    (pickedLanguages.value.length > 0 || (options.mode === 'video' && Boolean(options.videoCodec)))
    ? selectedLanguages()
    : []
  const streamOptions = () => ({
    ...normalize(options),
    audioLanguages: requestedLanguages(),
    ...(chapterDownloads.value === null ? {} : chaptersSizeRange(chapterDownloads.value, lookup.value.info?.duration)),
  })

  function qualityChoices() {
    const info = options.mode === 'video' ? playbackInfo() : null
    const streams = Object.fromEntries(QUALITIES.map(quality => [quality, info ? selectDownloadVideo(info, streamOptions(), quality) : null]))
    // Limits that pick the same stream offer one choice, so it is listed once: as the selected one, or the lowest.
    return QUALITIES.filter(quality => {
      const video = streams[quality]
      if (!quality || !video) return true
      const same = QUALITIES.filter(other => other && streams[other] === video)
      return same.includes(options.quality) ? quality === options.quality : quality === same.at(-1)
    }).map(quality => {
      const name = streams[quality] ? describeVideoFormat(streams[quality]).quality : ''
      return {
        value: quality,
        label: quality ? name || `${quality}p` : t('Downloads.Best Available'),
        detail: quality ? undefined : name || undefined,
        size: sizeOf(info, quality),
      }
    })
  }

  /** @param {any} info @param {string} value */
  function sizeOf(info, value) {
    const size = info?.formats ? estimateDownloadSize(info, streamOptions(), value) : null
    return Number.isFinite(size) && /** @type {number} */ (size) > 0 ? formatBytes(/** @type {number} */ (size)) : undefined
  }

  function codecChoices() {
    const info = playbackInfo()
    // The codec that Automatic picks at the chosen resolution.
    const video = options.mode === 'video' && info ? selectDownloadVideo(info, { ...streamOptions(), videoCodec: '' }, options.quality) : null
    return formatChoices(options).map(choice => ({
      ...choice,
      detail: choice.value === '' && video ? describeVideoFormat(video).codec || undefined : undefined,
      size: options.mode === 'audio' ? sizeOf(info, choice.value) : undefined,
    }))
  }

  /** @param {import('../format/downloadOptions.js').Choice[]} containers */
  function containerChoices(containers) {
    const info = playbackInfo()
    const automatic = info && !argumentEffects.value.container ? selectDownloadContainer(info, { ...streamOptions(), videoFormat: '' }, options.quality) : ''
    return containers.map(choice => choice.value === '' ? { ...choice, detail: automatic || undefined } : choice)
  }

  /** The video's own subtitles, or null when only a text can select them. @returns {{ code: string, aliases: string[], translation: boolean, label: string }[] | null} */
  function subtitleTracks() {
    if (isPlaylist) return null
    if (lookup.value.pending) return []
    const languages = lookup.value.info?.subtitleLanguages
    if (!Array.isArray(languages)) return null
    const tracks = languages.map(track => {
      const name = (track.language && languageName(track.language)) || track.name || track.code
      return {
        code: track.code,
        aliases: track.aliases ?? [],
        translation: Boolean(track.translation),
        label: track.automatic && !track.translation ? t('Video.Player.Auto-generated Caption Template', { language: name }) : name,
      }
    })
    return [...tracks.filter(track => !track.translation), ...tracks.filter(track => track.translation).toSorted((a, b) => a.label.localeCompare(b.label, locale()))]
  }

  function subtitles() {
    const tracks = subtitleTracks()
    const enabled = options.mode === 'subtitles' || options.includeSubtitles
    if (tracks === null) return { enabled, loading: false, tracks: null, selected: [], emptyLabel: '' }
    const emptyLabel = lookup.value.pending
      ? options.subtitleLanguages || t('Downloads.Automatic')
      : tracks.length === 0 ? t('Downloads.No Subtitles Available') : options.subtitleLanguages.trim() === '' ? t('Downloads.Automatic') : t('Global.None')
    return {
      enabled: enabled && (lookup.value.pending || tracks.length > 0),
      loading: lookup.value.pending,
      tracks: tracks.map(({ code, label, translation }) => ({ value: code, label, translation })),
      selected: matchSubtitleTracks(options.subtitleLanguages, tracks),
      emptyLabel,
    }
  }
  // #endregion

  // #region videos of a playlist
  // Positions start at 1, like the index in file names. Videos of YouTube
  // playlists keep theirs, which counts entries that the page leaves out.
  const videos = computed(() => (playlist?.videos() ?? []).map((video, index) => {
    const position = playlistId !== '' && Number.isSafeInteger(video.index) && video.index >= 0 ? video.index + 1 : index + 1
    // Positions change with the user's own playlists, whose entries have an ID, and with the order of a mix, whose videos have an index.
    return { videoId: video.videoId, title: video.title, position, id: video.playlistItemId ?? video.index ?? position }
  }).filter(video => typeof video.videoId === 'string' && video.videoId !== ''))
  // Further pages load as selected, so the prompt remembers the others.
  const deselected = shallowRef(/** @type {Set<string | number>} */ (new Set()))
  const selectedVideos = computed(() => videos.value.filter(video => !deselected.value.has(video.id)))
  const isPartial = () => selectedVideos.value.length < videos.value.length
  // One of the user's own playlists can change while the prompt is open.
  const isOwnPlaylist = playlist !== null && playlistId === ''
  const videoCount = () => isOwnPlaylist ? videos.value.length : target.videoCount ?? 0
  /** A whole playlist of the platform downloads by its own ID instead of those of its videos, which are limited. */
  const sendsVideos = () => isPartial() || isOwnPlaylist
  const hasTooManyVideos = () => sendsVideos() && selectedVideos.value.length > MAX_LOCAL_PLAYLIST_VIDEOS
  const isSelectionValid = () => !hasTooManyVideos() && (!sendsVideos() || selectedVideos.value.length > 0) && !(isPartial() && playlist?.loading() === true)
  const videoList = createList(`${page.id}/videos`, {
    items: () => videos.value,
    filter: false,
    details: false,
    key: video => String(video.position),
    format: (video, _context, { key }) => ({ key, type: 'choice', title: video.title, position: video.position, selected: !deselected.value.has(video.id) }),
  })

  function videoSelection() {
    if (!isPlaylist || !playlist) return null
    const total = Math.max(videos.value.length, videoCount())
    const count = isPartial() ? selectedVideos.value.length : total
    return {
      list: listInfo(videoList),
      count,
      total,
      allSelected: !isPartial(),
      notice: playlist.loading() ? t('Downloads.Loading Remaining Videos') : playlist.hasMore() ? t('Downloads.Unloaded Videos Excluded') : null,
      error: hasTooManyVideos() ? t('Downloads.Too Many Videos Selected', { max: MAX_LOCAL_PLAYLIST_VIDEOS }) : null,
    }
  }
  // #endregion

  // #region chapters
  const timeRange = computed(() => {
    const { startTime, endTime } = normalize(options)
    return { start: parseDownloadTimestamp(startTime), end: parseDownloadTimestamp(endTime) }
  })
  const splitsChapters = () => options.splitChapters && options.mode !== 'subtitles' && canLookUp()
  /** @returns {any[]} */
  const mediaChapters = () => splitsChapters() ? lookup.value.info?.externalMetadata?.chapters ?? [] : []
  /** The chapters that only the feed of a podcast episode lists, null until they are needed. */
  const feedChapters = shallowRef(/** @type {{ pending: boolean, chapters: any[] } | null} */ (null))
  watch(() => splitsChapters() && externalUrl !== '' && !lookup.value.pending && mediaChapters().length === 0, async needed => {
    if (!needed || feedChapters.value !== null) return
    feedChapters.value = { pending: true, chapters: [] }
    feedChapters.value = { pending: false, chapters: await getRssEpisodeChapters(externalUrl, lookup.value.info?.duration) }
  }, { immediate: true, flush: 'sync' })
  const chaptersLoading = () => lookup.value.pending || feedChapters.value?.pending === true
  const chaptersFromFeed = () => mediaChapters().length === 0 || lookup.value.info.externalMetadata.chaptersFromFeed === true
  /** The chapters that the download can split off, cut to the time range. */
  const chapters = computed(() => {
    if (!splitsChapters()) return []
    const start = timeRange.value.start ?? 0
    const end = timeRange.value.end ?? Infinity
    const duration = lookup.value.info?.duration ?? Infinity
    const listed = mediaChapters().length > 0 ? mediaChapters() : feedChapters.value?.chapters ?? []
    return listed.map((chapter, index) => ({
      number: index + 1,
      title: chapter.title,
      start: Math.max(start, chapter.startSeconds),
      // The length that a feed states can be shorter than the file.
      end: Math.min(end, chaptersFromFeed() && index === listed.length - 1 ? Infinity : chapter.endSeconds ?? duration),
    })).filter(chapter => chapter.start < chapter.end)
  })
  // Keeps the choice for chapters that the time range hides.
  const deselectedChapters = shallowRef(/** @type {Set<number>} */ (new Set()))
  const selectedChapters = computed(() => chapters.value.filter(({ number }) => !deselectedChapters.value.has(number)))
  /** yt-dlp can only split whole media at all chapters, so any other choice downloads each chapter as a section. */
  const chapterDownloads = computed(() => {
    if (chapters.value.length === 0) return null
    const wholeMedia = timeRange.value.start === null && timeRange.value.end === null
    return wholeMedia && !chaptersFromFeed() && selectedChapters.value.length === chapters.value.length ? null : selectedChapters.value
  })
  // A time range, or an episode whose chapters only its feed knows, is only split once they are known.
  const chaptersPending = () => splitsChapters() && chaptersLoading() && (externalUrl !== '' || timeRange.value.start !== null || timeRange.value.end !== null)
  const chapterList = createList(`${page.id}/chapters`, {
    items: () => chapters.value,
    filter: false,
    details: false,
    key: chapter => String(chapter.number),
    format: ({ number, title: name, start }, _context, { key }) => ({
      key, type: 'choice', title: `${name} (${formatDurationAsTimestamp(start)})`, position: number, selected: !deselectedChapters.value.has(number),
    }),
  })

  function chapterSelection() {
    if (!splitsChapters() || (!chaptersLoading() && chapters.value.length === 0)) return null
    return {
      list: chaptersLoading() ? null : listInfo(chapterList),
      count: selectedChapters.value.length,
      total: chapters.value.length,
      allSelected: selectedChapters.value.length === chapters.value.length,
      notice: chaptersLoading() ? t('Downloads.Activity.Fetching Info') : chapterDownloads.value === null ? null : t('Downloads.Selected Chapters Only'),
      error: null,
    }
  }
  // #endregion

  function progress() {
    if (downloadId.value === null) return null
    const download = getters.getYtDlpDownloads[downloadId.value] ?? { id: downloadId.value, status: 'preparing', percent: 0 }
    const { text, ...details } = downloadProgress(download)
    return {
      id: downloadId.value,
      ...details,
      text: text ?? (download.status === 'completed' ? t('Downloads.Download Complete') : t('Downloads.Download Cancelled')),
      notice: download.titleTruncated ? t('Downloads.File Name Shortened') : undefined,
      canStop: canStopRecording(download),
      canCancel: isUnfinished(download),
    }
  }

  function folder() {
    // A started download keeps its own folder, whatever the options are by now.
    const started = downloadId.value === null ? null : getters.getYtDlpDownloads[downloadId.value]?.retryPayload
    const path = (started ? started.folder : options.folder) || getters.getYtDlpDownloadFolderPath
    const required = DOWNLOADS_NEED_FOLDER && path === ''
    return {
      name: path !== '' ? displayAndroidPath(path) : required ? t('Downloads.Folder Required') : t('Downloads.System Downloads Folder'),
      required,
      label: required ? t('Downloads.Select Folder') : t('Downloads.Choose Folder'),
      canReset: options.folder !== '',
    }
  }

  const canStart = () => downloadId.value === null && !starting.value && areDownloadOptionsValid(options) && isSelectionValid() && !chaptersPending() && chapterDownloads.value?.length !== 0

  /** What the prompt shows now, as one download for each chapter that is cut out. */
  function requests() {
    const selection = isPartial() ? selectedVideos.value : null
    const languages = requestedLanguages()
    const request = {
      ...normalize(options),
      ...(languages.length > 0 ? { audioLanguages: languages } : {}),
      videoId,
      ...(externalUrl ? { externalUrl, ...getTwitchChatDownloadFields() } : {}),
      // A selection keeps the playlist ID, which plays the downloaded videos in the playlist.
      videoIds: sendsVideos() ? selectedVideos.value.map(video => video.videoId) : [...target.videoIds ?? []],
      ...(selection ? { playlistIndexes: selection.map(video => video.position) } : {}),
      playlistId,
      playlistKey,
      isPlaylist,
      ...(isPlaylist && videoCount() > 0 && !selection ? { videoCount: videoCount() } : {}),
      title,
      thumbnail,
      // Changed options no longer describe the template they started from.
      template: isChanged.value ? '' : template.value,
    }
    return chapterDownloads.value?.map(({ number, title: name, start, end }) => ({
      ...request,
      startTime: formatDownloadTimestamp(start),
      endTime: end === Infinity ? '' : formatDownloadTimestamp(end),
      chapter: { number, title: name },
      title: `${title} - ${name}`,
    })) ?? [request]
  }

  return {
    state() {
      const details = describeDownloadOptions(options)
      const saved = customTemplates().some(({ name }) => `template:${name}` === template.value)
      const { required } = folder()
      const languages = audioTracks.value
      return {
        title: isPlaylist ? t('Downloads.Download Playlist') : t('Downloads.Download'),
        name: title,
        thumbnail: thumbnail || null,
        template: isChanged.value ? 'unsaved' : template.value,
        templates: [...templateChoices(), ...(isChanged.value ? [{ value: 'unsaved', label: t('Downloads.Unsaved') }] : [])],
        canDeleteTemplate: saved,
        templateName: saved ? template.value.slice('template:'.length) : '',
        options: {
          ...details,
          qualities: qualityChoices(),
          containers: containerChoices(details.containers),
          format: { ...details.format, choices: codecChoices() },
        },
        loadingSizes: canEstimate() && lookup.value.pending,
        lookupError: looksUp && !lookup.value.pending ? downloadLookupError(lookup.value.info, t) : null,
        audio: canLookUp() && (mediaInfo !== null || lookupId !== '')
          ? {
              tracks: languages.map(track => ({ value: track.language, label: audioTrackName(/** @type {any} */ (track)) })),
              selected: selectedLanguages(),
              multiple: options.mode === 'video',
              enabled: options.mode !== 'subtitles' && (lookup.value.pending || languages.length > 1),
              loading: lookup.value.pending,
            }
          : null,
        subtitles: subtitles(),
        // Only recordings of Twitch streams have a chat to keep.
        canSaveChat: parseTwitchVodId(externalUrl) !== null,
        selection: videoSelection(),
        chapters: chapterSelection(),
        folder: folder(),
        canStart: !required && canStart(),
        progress: progress(),
      }
    },
    /** @param {string} value */
    selectTemplate(value) {
      if (value === 'unsaved' || optionsOfTemplate(value) === null) return
      loadTemplate(value)
      store.dispatch('updateYtDlpSelectedTemplate', value)
    },
    /** @param {string} key an option, or `format` for the select that fits the kind of media @param {any} value */
    set(key, value) {
      if (key === 'format') setOption(formatKey(options), value)
      else if (key === 'startTime' || key === 'endTime') setOption(key, filterDownloadTimeInput(value))
      else if (key in base) setOption(key, value)
    },
    retryLookup() {
      if (looksUp && !lookup.value.pending) lookUp()
    },
    /** @param {string[]} languages */
    setAudioLanguages(languages) {
      // More can't be merged into one file.
      if (languages.length > MAX_AUDIO_LANGUAGES) return
      // Players name the tracks by their language, which the metadata step writes.
      if (languages.length > 1 && selectedLanguages().length < 2 && !options.embedMetadata) setOption('embedMetadata', true)
      pickedLanguages.value = languages
    },
    /** @param {string[]} codes */
    setSubtitles(codes) { setOption('subtitleLanguages', subtitleLanguagesSelector(codes)) },
    /** @param {string} input @returns {Promise<boolean>} whether it is saved */
    async saveTemplate(input) {
      const name = input.trim()
      if (name === '' || !areDownloadOptionsValid(options)) return false
      const value = `template:${name}`
      const saved = normalize(options)
      const outcome = await saveDownloadTemplate({ name, options: saved }, value === template.value ? name : '')
      if (outcome !== 'saved') {
        showError(outcome === 'taken' ? t('Downloads.Template Name Exists', { name }) : t('Settings.Data Settings.Unable to write file'))
        return false
      }
      // The user can have changed the options meanwhile.
      if (JSON.stringify(normalize(options)) === JSON.stringify(saved)) {
        template.value = value
        isChanged.value = false
        store.dispatch('updateYtDlpSelectedTemplate', value)
      } else if (template.value === value) isChanged.value = true
      showToast({ message: t('Downloads.Template Saved', { name }), icon: ['fas', 'floppy-disk'] })
      return true
    },
    async deleteTemplate() {
      const deleted = template.value
      if (!deleted.startsWith('template:')) return
      const before = JSON.stringify(normalize(options))
      if (!await deleteDownloadTemplate(deleted.slice('template:'.length))) {
        showError(t('Settings.Data Settings.Unable to write file'))
        return
      }
      if (template.value !== deleted) return
      if (JSON.stringify(normalize(options)) === before) {
        loadTemplate(DEFAULT_TEMPLATE)
      } else {
        // The user changed the options meanwhile, which stay without the template.
        template.value = DEFAULT_TEMPLATE
        isChanged.value = true
      }
    },
    /** Choosing videos needs all of them. */
    selectVideos() { playlist?.loadAll() },
    /** @param {number[] | 'all' | 'none'} positions */
    toggleVideos(positions) {
      const toggled = Array.isArray(positions) ? videos.value.filter(video => positions.includes(video.position)).map(video => video.id) : positions
      deselected.value = toggleParts(deselected.value, videos.value.map(video => video.id), toggled)
    },
    /** @param {number[] | 'all' | 'none'} numbers */
    toggleChapters(numbers) { deselectedChapters.value = toggleParts(deselectedChapters.value, chapters.value.map(chapter => chapter.number), numbers) },
    /** Picks a folder for this download, or the template that it is saved as. */
    async chooseFolder() {
      // Android has no default folder until the user picks one.
      if (folder().required) {
        await chooseFolder(() => folders.choose('ytDlpDownloadFolderPath'))
        return
      }
      const picked = await chooseFolder(folders.chooseForTemplate)
      if (picked !== null) setOption('folder', picked)
    },
    /** @returns {Promise<boolean>} whether the prompt has nothing more to show */
    async start() {
      if (!canStart()) return false
      // Collected first, as the prompt can change while the feed of an episode is looked up.
      const downloads = requests()
      const cutChapters = chapterDownloads.value?.map(chapter => chapter.number) ?? []
      starting.value = true
      try {
        const episode = externalUrl ? await getRssEpisodeDownloadFields(externalUrl) : {}
        const started = []
        let failed = null
        for (const request of downloads) {
          // One at a time, as the first one can ask for a permission.
          const result = /** @type {any} */ (await ytDlp.ytDlpDownload(/** @type {any} */ ({ ...request, ...episode })))
          if (!result || !('id' in result)) {
            failed = result
            break
          }
          started.push(result)
        }
        if (started.length < downloads.length) {
          // Another try leaves out the chapters that started.
          deselectedChapters.value = new Set([...deselectedChapters.value, ...cutChapters.slice(0, started.length)])
          if (failed && 'error' in failed) showError(downloadStartFailedMessage(failed, options.customArgs, getters.getYtDlpDownloadCustomArgs, t))
          return false
        }
        if (started.length === 1) {
          downloadId.value = started[0].id
          return false
        }
        // The prompt shows the progress of a single download.
        showToast({
          message: downloadStartedMessage(started.find(({ waitingFor }) => waitingFor !== 'unmetered') ?? started[0], title, t),
          icon: ['fas', 'download'],
          buttons: [openDownloadsButton(t)],
        })
        return true
      } finally {
        starting.value = false
      }
    },
    async cancel() {
      if (downloadId.value !== null) await ytDlp.ytDlpCancelDownload(downloadId.value)
    },
    async stop() {
      if (downloadId.value !== null) await ytDlp.ytDlpControlDownload(downloadId.value, 'stop')
    },
  }
}
