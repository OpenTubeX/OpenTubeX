/** @typedef {import('./main/ytDlpPlayback').YtDlpPlaybackFormat} YtDlpPlaybackFormat */
/** @typedef {import('./main/ytDlpPlayback').YtDlpPlaybackCaption} YtDlpPlaybackCaption */

import { isDubbedCaptionLanguage, isSameLanguage } from './captionLanguages.js'
import { getTranslationLanguage } from './youtubeSubtitle.js'
import { buildYtDlpStoryboardVtt } from './main/ytDlpStoryboard.js'

const PLAYBACK_FORMAT_OUTPUT_FIELDS = [
  'format_id',
  'url',
  'manifest_url',
  'http_headers',
  'protocol',
  'ext',
  'vcodec',
  'acodec',
  'width',
  'height',
  'fps',
  'tbr',
  'abr',
  'filesize',
  'filesize_approx',
  'asr',
  'audio_channels',
  'language',
  'format_note',
  'dynamic_range',
  'available_at',
  'target_duration',
  // Every Post-Live-DVR fragment carries the total count, so one is enough.
  'fragments.0.fragment_count'
].join(',')
const INFO_FIELDS = [
  'description', 'uploader', 'uploader_id', 'uploader_url', 'uploader_thumbnail', 'uploader_avatar',
  'channel', 'channel_url', 'channel_thumbnail', 'channel_avatar', 'thumbnail', 'webpage_url',
  'view_count', 'upload_date', 'is_live', 'live_status', 'duration', 'manifest_url', 'requested_subtitles'
]
const EXTERNAL_INFO_FIELDS = [
  'timestamp', 'release_date', 'release_timestamp', 'concurrent_view_count', 'like_count', 'dislike_count',
  'comment_count', 'repost_count', 'save_count', 'series', 'season', 'season_number', 'episode', 'episode_number',
  'track', 'track_number', 'artists', 'artist', 'album', 'genres', 'license', 'categories', 'tags', 'age_limit',
  'availability', 'media_type'
]
const jsonField = name => `,"${name}":%(${name}|null)j`

function playbackInfoOutputTemplate(formatFields, external = false, storyboardFields = 'protocol,width,height,fps,rows,columns,fragments,http_headers') {
  return [
    // yt-dlp appends the extraction's date and time to the title of a livestream, unlike to its fulltitle.
    '{"title":%(fulltitle,title|null)j',
    ...INFO_FIELDS.map(jsonField),
    ',"chapters":%(chapters.:.{start_time,end_time,title})j',
    ...(external ? [...EXTERNAL_INFO_FIELDS, 'subtitles'].map(jsonField) : []),
  `,"formats":%(formats.:.{${formatFields}})j`,
  // yt-dlp lists formats only when the extractor returns several. A single
  // media file, such as a Spreaker episode, is its own format.
  ...(external ? [`,"single_format":%(.{${formatFields}})j`] : []),
  // Project the selected storyboard only, avoiding the much larger media
  // fragment arrays that can occur in the full formats list.
  `,"storyboard":%(.{${storyboardFields}})j}`
  ].join('')
}

export const PLAYBACK_INFO_OUTPUT_TEMPLATE = playbackInfoOutputTemplate(PLAYBACK_FORMAT_OUTPUT_FIELDS)
export const EXTERNAL_PLAYBACK_FORMAT_SELECTOR = 'bestvideo*+bestaudio/best,mhtml'
export const EXTERNAL_PLAYBACK_INFO_OUTPUT_TEMPLATE = playbackInfoOutputTemplate(PLAYBACK_FORMAT_OUTPUT_FIELDS, true)
// Desktop keeps these scoped cookies in the main process; Android uses its
// native cookie jar and must not return them to the WebView.
export const PLAYBACK_INFO_WITH_COOKIES_OUTPUT_TEMPLATE = playbackInfoOutputTemplate(
  `${PLAYBACK_FORMAT_OUTPUT_FIELDS},cookies`,
  true,
  'protocol,width,height,fps,rows,columns,fragments,http_headers,cookies'
)

/** yt-dlp prints one JSON line for the media and another when an image grid exists. */
export function parseYtDlpPlaybackInfo(stdout, stderr = '') {
  const [media, ...additional] = stdout.trim().split('\n').map(line => JSON.parse(line))
  if (!media || typeof media !== 'object') throw new Error('yt-dlp returned invalid playback metadata')
  // A final client timeout can leave formats from other clients in the output.
  // Retry warnings are historical when yt-dlp subsequently exits successfully.
  const timeoutWarnings = stderr.match(/^WARNING:.*(?:timed?\s*out|time-?out).*$/gmi) ?? []
  if (timeoutWarnings.some(warning => !/\bRetrying \(\d+\/\d+\)/i.test(warning))) {
    media.incomplete = true
  }
  const singleFormat = media.single_format
  delete media.single_format
  if ((!Array.isArray(media.formats) || media.formats.length === 0) && typeof singleFormat?.url === 'string') {
    media.formats = [singleFormat]
  }
  const noFormatsReason = getNoFormatsReason(stderr)
  if (noFormatsReason) media.noFormatsReason = noFormatsReason
  const storyboard = [media, ...additional]
    .find(info => info?.storyboard?.protocol === 'mhtml')?.storyboard
  if (storyboard) media.storyboard = storyboard
  return media
}

/**
 * --ignore-no-formats-error turns an extractor's explanation for missing
 * formats, such as "There is no video in this post", into a warning. yt-dlp
 * follows it with its own unprefixed warning; extractor warnings carry their name.
 * @param {string} stderr
 */
function getNoFormatsReason(stderr) {
  const lines = stderr.split(/\r?\n/).map(line => line.trim())
  const end = lines.findIndex(line => /^WARNING: (?:No video formats found!$|This video is DRM protected$|Only images are available for download\.)/.test(line))
  if (end === -1) return null
  if (lines[end].endsWith('DRM protected')) return lines[end].slice('WARNING: '.length)
  return lines.slice(0, end).findLast(line => /^WARNING: \[[^\]]+\] /.test(line))?.slice('WARNING: '.length) ?? null
}

/**
 * @param {unknown} value
 * @returns {number | null}
 */
export function toFiniteNumber(value) {
  const number = typeof value === 'string' ? parseFloat(value) : value
  return typeof number === 'number' && Number.isFinite(number) ? number : null
}

/**
 * @param {unknown} value
 * @returns {string | null}
 */
export function toNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** @param {unknown} value */
function stringList(value) {
  return Array.isArray(value) ? value.filter(item => typeof item === 'string' && item.length > 0).slice(0, 100) : []
}

/** @param {Record<string, unknown>} info */
export function mapExternalPlaybackMetadata(info) {
  const duration = toFiniteNumber(info.duration)
  const chapters = Array.isArray(info.chapters) ? info.chapters : []
  const artists = stringList(info.artists)
  const artist = toNonEmptyString(info.artist)
  return {
    timestamp: toFiniteNumber(info.timestamp),
    releaseDate: toNonEmptyString(info.release_date),
    releaseTimestamp: toFiniteNumber(info.release_timestamp),
    concurrentViewCount: toFiniteNumber(info.concurrent_view_count),
    likeCount: toFiniteNumber(info.like_count),
    dislikeCount: toFiniteNumber(info.dislike_count),
    commentCount: toFiniteNumber(info.comment_count),
    repostCount: toFiniteNumber(info.repost_count),
    saveCount: toFiniteNumber(info.save_count),
    series: toNonEmptyString(info.series),
    season: toNonEmptyString(info.season),
    seasonNumber: toFiniteNumber(info.season_number),
    episode: toNonEmptyString(info.episode),
    episodeNumber: toFiniteNumber(info.episode_number),
    track: toNonEmptyString(info.track),
    trackNumber: toFiniteNumber(info.track_number),
    artists: artists.length > 0 ? artists : artist ? [artist] : [],
    album: toNonEmptyString(info.album),
    genres: stringList(info.genres),
    license: toNonEmptyString(info.license),
    categories: stringList(info.categories),
    tags: stringList(info.tags),
    ageLimit: toFiniteNumber(info.age_limit),
    availability: toNonEmptyString(info.availability),
    mediaType: toNonEmptyString(info.media_type),
    chapters: chapters.flatMap((chapter, index) => {
      if (chapter === null || typeof chapter !== 'object') return []
      const startSeconds = toFiniteNumber(chapter.start_time)
      const next = chapters[index + 1]
      const nextStartSeconds = next && typeof next === 'object' ? toFiniteNumber(next.start_time) : null
      // The last chapter of a Twitch stream that is still being recorded ends where it starts
      const statedEndSeconds = toFiniteNumber(chapter.end_time)
      const endSeconds = (next === undefined && statedEndSeconds === startSeconds ? null : statedEndSeconds) ??
        (startSeconds !== null && nextStartSeconds !== null && nextStartSeconds > startSeconds ? nextStartSeconds : null) ?? duration
      if (startSeconds === null || startSeconds < 0 || (endSeconds !== null && endSeconds <= startSeconds)) return []
      return [{ startSeconds, endSeconds, title: toNonEmptyString(chapter.title) ?? String(index + 1) }]
    })
  }
}

/** The headers of yt-dlp's requests that the app sends along with the player's requests for external media. */
export const EXTERNAL_STREAM_HEADER_NAMES = new Set([
  'accept', 'accept-language', 'origin', 'referer', 'sec-fetch-mode', 'user-agent'
])

/**
 * The requests of external media whose headers and cookies the app adds to
 * the player's requests: its formats with their mirrors, storyboard and subtitles.
 * @param {Record<string, any>} info yt-dlp's playback metadata
 * @returns {Record<string, any>[]}
 */
export function getExternalStreamRequests(info) {
  const storyboard = info.storyboard?.protocol === 'mhtml'
    ? [{ ...info.storyboard, url: info.storyboard.fragments?.[0]?.url }]
    : []
  const formats = (Array.isArray(info.formats) ? info.formats : []).flatMap(format =>
    format.mirror_url ? [format, { ...format, url: format.mirror_url }] : [format])
  const subtitles = info.requested_subtitles && typeof info.requested_subtitles === 'object'
    ? Object.values(info.requested_subtitles).filter(subtitle => subtitle && typeof subtitle === 'object')
    : []
  return [...storyboard, ...formats, ...subtitles]
}

/**
 * What a later app session needs to register the requests again, without
 * cookies, which stay in memory.
 * @param {Record<string, any>[]} requests
 */
export function toReusableStreamRequests(requests) {
  return requests.map(request => ({
    url: toNonEmptyString(request.url),
    manifest_url: toNonEmptyString(request.manifest_url),
    protocol: typeof request.protocol === 'string' ? request.protocol : '',
    http_headers: Object.fromEntries(Object.entries(request.http_headers ?? {})
      .filter(([name, value]) => EXTERNAL_STREAM_HEADER_NAMES.has(name.toLowerCase()) && typeof value === 'string')),
    ...(request.protocol === 'mhtml' && Array.isArray(request.fragments)
      ? { fragments: request.fragments.map(fragment => ({ url: toNonEmptyString(fragment?.url) })) }
      : {})
  }))
}

/**
 * The extensions of the Content-Type subtypes of direct audio links, as
 * yt-dlp's `mimetype2ext` names them.
 * @type {Record<string, string>}
 */
const DIRECT_AUDIO_EXTENSIONS = {
  mpeg: 'mp3',
  mp3: 'mp3',
  aac: 'aac',
  aacp: 'aac',
  'x-aac': 'aac',
  mp4: 'm4a',
  'x-m4a': 'm4a',
  ogg: 'ogg',
  opus: 'opus',
  webm: 'webm',
}
const DIRECT_AUDIO_EXTENSION_VALUES = new Set(Object.values(DIRECT_AUDIO_EXTENSIONS))

/**
 * yt-dlp's generic extractor names the format of a direct audio link after the
 * subtype of its Content-Type, but takes its extension from the URL, such as
 * `audio` for an Icecast stream at `/stream.audio`.
 * @param {Record<string, unknown>} format
 * @returns {string}
 */
function getPlaybackFormatExtension(format) {
  const ext = typeof format.ext === 'string' ? format.ext : ''
  if (format.vcodec !== 'none' || DIRECT_AUDIO_EXTENSION_VALUES.has(ext) || typeof format.format_id !== 'string') return ext
  return Object.hasOwn(DIRECT_AUDIO_EXTENSIONS, format.format_id) ? DIRECT_AUDIO_EXTENSIONS[format.format_id] : ext
}

/**
 * @param {Record<string, unknown>} format
 * @returns {YtDlpPlaybackFormat}
 */
export function mapPlaybackFormat(format) {
  const bitrate = toFiniteNumber(format.tbr)
  const audioBitrate = toFiniteNumber(format.abr)

  return {
    formatId: String(format.format_id),
    url: toNonEmptyString(format.url),
    ...(format.mirror_url ? { mirrorUrl: format.mirror_url } : {}),
    manifestUrl: toNonEmptyString(format.manifest_url),
    protocol: typeof format.protocol === 'string' ? format.protocol : '',
    ext: getPlaybackFormatExtension(format),
    vcodec: toNonEmptyString(format.vcodec),
    acodec: toNonEmptyString(format.acodec),
    width: toFiniteNumber(format.width),
    height: toFiniteNumber(format.height),
    fps: toFiniteNumber(format.fps),
    fileSize: toFiniteNumber(format.filesize) ?? toFiniteNumber(format.filesize_approx),
    // yt-dlp reports bitrates in kbit/s
    bitrate: bitrate === null ? null : Math.round(bitrate * 1000),
    audioBitrate: audioBitrate === null ? null : Math.round(audioBitrate * 1000),
    audioSampleRate: toFiniteNumber(format.asr),
    audioChannels: toFiniteNumber(format.audio_channels),
    language: toNonEmptyString(format.language),
    formatNote: toNonEmptyString(format.format_note),
    dynamicRange: toNonEmptyString(format.dynamic_range),
    availableAt: toFiniteNumber(format.available_at),
    targetDuration: toFiniteNumber(format.target_duration),
    fragmentCount: toFiniteNumber(format['fragments.0.fragment_count']) ??
      (Array.isArray(format.fragments) ? format.fragments.length : null)
  }
}

/**
 * Finds the language of the original audio track of a YouTube video with multiple audio tracks, e.g. AI dubs.
 * yt-dlp's top-level language follows the selected formats, which are storyboards during playback.
 * @param {unknown} formats
 * @returns {string | null}
 */
export function getOriginalAudioLanguage(formats) {
  if (!Array.isArray(formats)) return null

  for (const format of formats) {
    const url = toNonEmptyString(format?.url)
    if (url === null) continue

    // googlevideo puts the audio track details into the URL
    const xtags = URL.parse(url)?.searchParams.get('xtags')?.split(':')
    if (xtags?.includes('acont=original')) {
      return xtags.find(tag => tag.startsWith('lang='))?.slice('lang='.length) || toNonEmptyString(format.language)
    }
  }

  return null
}

/**
 * Maps yt-dlp's selected WebVTT subtitles and keeps translated tracks separate,
 * so the player can load translations only when the user selects one.
 * @param {unknown} requestedSubtitles
 * @param {unknown} [manualSubtitles]
 * @param {boolean} [allowHttp]
 * @param {unknown} [originalLanguage] the language of the original YouTube audio track, as this relies on YouTube's caption URLs
 * @returns {{ captions: YtDlpPlaybackCaption[], captionTranslations: YtDlpPlaybackCaption[] }}
 */
export function mapPlaybackCaptions(requestedSubtitles, manualSubtitles = null, allowHttp = false, originalLanguage = null) {
  if (requestedSubtitles === null || typeof requestedSubtitles !== 'object') {
    return { captions: [], captionTranslations: [] }
  }

  const captions = new Map()
  const captionTranslations = new Map()

  for (const [requestedLanguage, subtitle] of Object.entries(requestedSubtitles)) {
    if (subtitle === null || typeof subtitle !== 'object') continue
    const mimeType = {
      vtt: 'text/vtt',
      srt: 'text/srt',
      ttml: 'application/ttml+xml',
      dfxp: 'application/ttml+xml'
    }[subtitle.ext]
    if (typeof mimeType !== 'string') continue

    const subtitleUrl = toNonEmptyString(subtitle.url)
    if (subtitleUrl === null) continue

    const url = URL.parse(subtitleUrl)
    if (!url) continue
    if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:') &&
      !(allowHttp && url.protocol === 'capacitor:' && url.hostname === 'localhost' &&
        url.pathname.startsWith('/_opentubex_media/'))) continue

    const sourceLanguage = toNonEmptyString(url.searchParams.get('lang'))
    const rawTargetLanguage = toNonEmptyString(url.searchParams.get('tlang'))
    const targetLanguage = rawTargetLanguage && getTranslationLanguage(rawTargetLanguage, sourceLanguage)
    const isTranslation = targetLanguage !== null && targetLanguage !== sourceLanguage
    const language = isTranslation
      ? targetLanguage
      : sourceLanguage ?? requestedLanguage.replace(/-orig$/, '')
    const subtitleName = toNonEmptyString(subtitle.name)
    const label = subtitleName ?? language
    const manualTracks = manualSubtitles && typeof manualSubtitles === 'object'
      ? manualSubtitles[requestedLanguage]
      : null
    const isManual = Array.isArray(manualTracks) && manualTracks.some(track =>
      track && typeof track === 'object' && track.ext === subtitle.ext && track.url === subtitleUrl
    )
    const caption = {
      url: url.toString(),
      language,
      label,
      mimeType,
      ...(isTranslation
        ? {
            id: `yt-dlp:${requestedLanguage}`,
            translationName: label,
            ...(sourceLanguage === null ? {} : { originalLanguage: sourceLanguage })
          }
        : { isAutoGenerated: !isManual })
    }
    const destination = isTranslation ? captionTranslations : captions
    const existing = destination.get(language)
    const priority = Number(requestedLanguage === language) + Number(subtitleName !== null)

    if (existing === undefined || priority > existing.priority) {
      destination.set(language, { caption, priority })
    }
  }

  const mappedCaptions = [...captions.values()].map(({ caption }) => caption)
  const mappedTranslations = [...captionTranslations.values()].map(({ caption }) => caption)
  const language = toNonEmptyString(originalLanguage)
  const autoGeneratedCaptions = mappedCaptions.filter(caption => new URL(caption.url).searchParams.get('kind') === 'asr')
  const captionLanguages = mappedCaptions.map(caption => caption.language)

  for (const caption of language ? mappedCaptions : []) {
    caption.isDubbed = autoGeneratedCaptions.includes(caption) &&
      isDubbedCaptionLanguage(caption.language, language, captionLanguages)
    caption.isOriginalLanguage = !!language && isSameLanguage(caption.language, language)
  }

  // yt-dlp translates from the first auto-generated track, which may transcribe a dub
  const originalCaption = language && mappedCaptions.find(caption => isSameLanguage(caption.language, language))
  if (originalCaption) {
    for (const translation of mappedTranslations) {
      if (translation.originalLanguage === undefined || isSameLanguage(translation.originalLanguage, language)) continue

      const url = new URL(originalCaption.url)
      url.searchParams.set('tlang', translation.language)
      translation.url = url.toString()
      translation.originalLanguage = originalCaption.language
    }
  }

  return { captions: mappedCaptions, captionTranslations: mappedTranslations }
}

/**
 * @typedef DownloadSubtitleLanguage
 * @property {string} code the language that `--sub-langs` selects
 * @property {string | null} language the BCP 47 tag on YouTube, where yt-dlp names languages in English
 * @property {string | null} name
 * @property {boolean} automatic
 * @property {boolean} translation whether YouTube machine-translates the auto-generated track
 * @property {string[]} aliases other codes that select the same track, which saved selectors can name
 */

/**
 * The subtitle languages a download of this media can select: its own tracks, then
 * YouTube's translations of its auto-generated track. Downloads skip YouTube's
 * translations of the other tracks (see `skip=translated_subs`), so they are left out.
 * @param {unknown} requestedSubtitles yt-dlp's `requested_subtitles` with `--write-subs --write-auto-subs --sub-langs all`
 * @param {unknown} manualSubtitles yt-dlp's `subtitles`, which only other sites print
 * @param {boolean} isYouTubeVideo
 * @returns {DownloadSubtitleLanguage[]}
 */
export function mapDownloadSubtitleLanguages(requestedSubtitles, manualSubtitles, isYouTubeVideo) {
  if (requestedSubtitles === null || typeof requestedSubtitles !== 'object') return []
  /** @type {DownloadSubtitleLanguage[]} */
  const manual = []
  /** @type {Map<string, DownloadSubtitleLanguage>} */
  const automaticOriginals = new Map()
  /** @type {Map<string, string[]>} */
  const automaticCodes = new Map()
  /** @type {DownloadSubtitleLanguage[]} */
  const translations = []

  for (const [code, subtitle] of Object.entries(requestedSubtitles)) {
    // `--sub-langs` separates languages with commas
    if (code === '' || code.includes(',') || subtitle === null || typeof subtitle !== 'object') continue
    const name = toNonEmptyString(subtitle.name)
    if (!isYouTubeVideo) {
      const isManual = manualSubtitles !== null && typeof manualSubtitles === 'object' && Object.hasOwn(manualSubtitles, code)
      manual.push({ code, language: null, name, automatic: !isManual, translation: false, aliases: [] })
      continue
    }

    const parameters = URL.parse(toNonEmptyString(subtitle.url) ?? '')?.searchParams
    if (!parameters) continue
    const sourceLanguage = toNonEmptyString(parameters.get('lang'))
    const targetLanguage = toNonEmptyString(parameters.get('tlang'))
    // Such as the `live_chat` of a stream replay
    if (sourceLanguage === null) continue
    if (parameters.get('kind') !== 'asr') {
      // `de-en` and `en-en` translate the `en` track
      if (targetLanguage === null && code === sourceLanguage) {
        manual.push({ code, language: sourceLanguage, name, automatic: false, translation: false, aliases: [] })
      }
    } else if (targetLanguage !== null && targetLanguage !== sourceLanguage) {
      translations.push({ code, language: targetLanguage, name, automatic: true, translation: true, aliases: [] })
    } else {
      // yt-dlp lists the auto-generated track as `en-orig` and, unless another track is `en`, as `en`
      automaticCodes.set(sourceLanguage, [...automaticCodes.get(sourceLanguage) ?? [], code])
      if (!automaticOriginals.has(sourceLanguage) || code.endsWith('-orig')) {
        automaticOriginals.set(sourceLanguage, { code, language: sourceLanguage, name, automatic: true, translation: false, aliases: [] })
      }
    }
  }

  const automatic = [...automaticOriginals].map(([language, track]) =>
    ({ ...track, aliases: (automaticCodes.get(language) ?? []).filter(code => code !== track.code) }))
  return [...manual, ...automatic, ...translations]
}

/**
 * The codes a `--sub-langs` value selects, matched like yt-dlp's `orderedSet_from_options`:
 * comma-separated, case-insensitive regular expressions, `all`, and `-` to exclude.
 * @param {string} selector
 * @param {string[]} codes
 */
export function matchSubtitleLanguages(selector, codes) {
  const patterns = selector.split(',').map(pattern => pattern.trim()).filter(Boolean).map((pattern) => {
    const discard = pattern.startsWith('-')
    const source = discard ? pattern.slice(1) : pattern
    if (source === 'all') return { discard, test: () => true }
    try {
      const regex = new RegExp(`^(?:${source})$`, 'i')
      return { discard, test: code => regex.test(code) }
    } catch {
      // yt-dlp rejects the whole value
      return { discard, test: () => false }
    }
  })
  return codes.filter(code => patterns.reduce((selected, { discard, test }) => test(code) ? !discard : selected, false))
}

/**
 * The codes of the tracks a `--sub-langs` value selects, by their code or an alias.
 * @param {string} selector
 * @param {{ code: string, aliases?: string[] }[]} tracks
 */
export function matchSubtitleTracks(selector, tracks) {
  const codes = track => [track.code, ...track.aliases ?? []]
  const matched = new Set(matchSubtitleLanguages(selector, tracks.flatMap(codes)))
  return tracks.filter(track => codes(track).some(code => matched.has(code))).map(track => track.code)
}

/**
 * A `--sub-langs` value that selects exactly these codes.
 * @param {string[]} codes
 */
export function subtitleLanguagesSelector(codes) {
  return codes.map(code => code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(',')
}

/**
 * What the player and downloads read from yt-dlp's info, without the version,
 * captions and stream requests, which the apps add in their own ways.
 * @param {object} info
 * @param {object[]} formats the formats of `info`, with the URLs they play from
 * @param {{ creatorUrl: string | null, creatorAvatarUrl: string | null }} creator looked up when yt-dlp doesn't name it
 */
export function mapYtDlpPlaybackInfo(info, formats, { creatorUrl, creatorAvatarUrl }) {
  return {
    incomplete: info.incomplete === true,
    noFormatsReason: toNonEmptyString(info.noFormatsReason),
    title: toNonEmptyString(info.title),
    description: toNonEmptyString(info.description),
    uploader: toNonEmptyString(info.uploader),
    uploaderUrl: toNonEmptyString(info.uploader_url) ?? creatorUrl,
    uploaderThumbnail: info.channel ? null : creatorAvatarUrl,
    channel: toNonEmptyString(info.channel),
    channelUrl: toNonEmptyString(info.channel_url) ?? creatorUrl,
    channelThumbnail: info.channel ? creatorAvatarUrl : null,
    thumbnail: toNonEmptyString(info.thumbnail),
    webpageUrl: toNonEmptyString(info.webpage_url),
    viewCount: toFiniteNumber(info.view_count),
    uploadDate: toNonEmptyString(info.upload_date),
    isLive: !!info.is_live,
    liveStatus: toNonEmptyString(info.live_status),
    duration: toFiniteNumber(info.duration),
    externalMetadata: mapExternalPlaybackMetadata(info),
    hlsManifestUrl: toNonEmptyString(info.manifest_url) ??
      formats.find(format => format.protocol === 'm3u8_native' && format.manifest_url)?.manifest_url ??
      null,
    storyboardVtt: buildYtDlpStoryboardVtt([info.storyboard], toFiniteNumber(info.duration)),
    formats: formats.filter(format => format.protocol !== 'mhtml').map(mapPlaybackFormat),
  }
}
