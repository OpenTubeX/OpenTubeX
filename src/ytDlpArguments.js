/** Build the same yt-dlp options for desktop, Android, and iOS. */
import { peerTubeYtDlpUrl } from './platforms/peertube.js'
import { findPlatformByHost } from './platforms/routes.js'
import { isYtDlpMediaUrl } from './ytDlpMediaUrl.js'
import { isVideoId } from './sharedUtils.js'
import { parseTwitchVodId } from './twitchUrls.js'
import splitArguments from 'string-argv'

export const PLAYLIST_ID_REGEX = /^[\w-]{10,128}$/
export const DOWNLOAD_TITLE_FILENAME_BYTE_LIMIT = 200
// Names the post-processor, such as Merger or EmbedThumbnail, its state, and how far it is, if it says so
export const PROCESSING_PREFIX = '__OPENTUBEX_PROCESSING__:'
/** The post-processor that saves the chat of Twitch VODs, see src/ytDlpPlugins/opentubex_twitch_chat.py */
export const TWITCH_CHAT_POSTPROCESSOR = 'OpenTubeXTwitchChat'
const TWITCH_CHAT_EXTRACTOR_ARGS = 'opentubextwitchchat'
/** Whose emote and badge images a saved chat can hold */
export const TWITCH_CHAT_IMAGES = Object.freeze(['twitch', 'badges', 'bttv', 'ffz', '7tv'])
const QUALITY_REGEX = /^\d{3,4}$/
const VIDEO_FORMATS = ['mp4', 'mkv', 'webm']
const VIDEO_CODECS = ['h264', 'h265', 'vp9', 'av1']
const AUDIO_FORMATS = ['mp3', 'm4a', 'opus', 'flac']
// A language tag as yt-dlp reports it for an audio track, e.g. `de`, `en-US` or `en-US-desc`
export const AUDIO_LANGUAGE_REGEX = /^[a-z]{2,3}(?:-[a-z0-9]{1,8}){0,3}$/i
export const MAX_AUDIO_LANGUAGES = 20
export const SUBTITLE_FORMATS = ['srt', 'vtt', 'ass', 'lrc']
/**
 * yt-dlp writes to pipes in the system's code page, which on Windows is usually
 * not UTF-8, and drops the characters that code page lacks. Forcing UTF-8 keeps
 * non-English file paths and messages intact when they are read back.
 */
export const YT_DLP_UTF8_OUTPUT_ARGUMENTS = Object.freeze(['--encoding', 'utf-8'])

/**
 * A field that a `--print` template formats with `j`, which yt-dlp prints as
 * JSON, or as `NA` when the media lacks it.
 * @param {string} field
 * @returns {unknown} undefined when it is neither
 */
export function parseYtDlpPrintedField(field) {
  if (field === 'NA') return null
  try {
    return JSON.parse(field)
  } catch {
    return undefined
  }
}

/**
 * What yt-dlp extracts for a validated web media URL: the URL itself, or a
 * form that its extractor for the site takes on more hosts.
 * @param {string} url
 */
export function ytDlpMediaInput(url) {
  return peerTubeYtDlpUrl(url) ?? url
}
/**
 * Has yt-dlp impersonate a browser for the media of platforms that only
 * serve browsers, see `ytDlpImpersonate`. Only desktop's yt-dlp has the
 * curl_cffi targets; Android sends Rumble's requests through its own Chrome
 * transport instead.
 * @param {string} url
 */
export function ytDlpImpersonationArguments(url) {
  const browser = findPlatformByHost(new URL(url).hostname.toLowerCase())?.ytDlpImpersonate
  return browser ? ['--impersonate', browser] : []
}
/**
 * yt-dlp's default clients for signed-in sessions return no HLS manifest for
 * videos. Mesh videos need one, as the player cannot render their projection
 * mesh, so add the client that yt-dlp recommends for it:
 * https://github.com/yt-dlp/yt-dlp/issues/17143
 * @param {boolean} useAuthentication
 * @param {boolean} preferHls
 */
export function playbackClientArguments(useAuthentication, preferHls) {
  return useAuthentication && preferHls ? ['--extractor-args', 'youtube:player_client=default,web_safari'] : []
}
/**
 * Clients that keep returning formats while YouTube rate-limits yt-dlp's
 * default clients with HTTP 429. They only offer H.264 formats up to 1080p,
 * and yt-dlp skips `ios_producer` when it passes cookies.
 */
const RATE_LIMIT_FALLBACK_CLIENT_ARGUMENTS = ['--extractor-args', 'youtube:player_client=web_embedded,ios_producer']
/**
 * Whether a YouTube extraction should be repeated with the fallback clients:
 * YouTube answered with HTTP 429 and yt-dlp found no media formats, either
 * failing or, with `--ignore-no-formats-error`, returning only storyboards.
 * @param {string} stderr
 * @param {{ protocol?: unknown }[] | null} formats null when the extraction failed
 */
export function isRateLimitedExtraction(stderr, formats) {
  return /\bHTTP Error 429\b/.test(stderr) && !(formats ?? []).some(format => format?.protocol !== 'mhtml')
}
/**
 * Runs a YouTube playback extraction with the given clients, and once more with
 * the fallback clients when YouTube rate-limited it. A failed fallback rethrows
 * its error with `rateLimitFallback` set, so callers do not retry it again.
 * @template T
 * @param {(clientArguments: string[]) => Promise<T>} extract
 * @param {string[]} clientArguments
 * @param {(resultOrError: any) => boolean} isRateLimited checks a result or a thrown error
 * @returns {Promise<{ result: T, rateLimitFallback: boolean }>}
 */
export async function extractWithRateLimitFallback(extract, clientArguments, isRateLimited) {
  let result
  try {
    result = await extract(clientArguments)
  } catch (error) {
    if (!isRateLimited(error)) throw error
  }
  if (result !== undefined && !isRateLimited(result)) return { result, rateLimitFallback: false }
  try {
    return { result: await extract(RATE_LIMIT_FALLBACK_CLIENT_ARGUMENTS), rateLimitFallback: true }
  } catch (error) {
    if (error && typeof error === 'object') error.rateLimitFallback = true
    throw error
  }
}
/**
 * @param {boolean} isYouTubeVideo
 * @param {boolean} [forDownload] lists YouTube's own tracks under the codes a download selects
 */
export function playbackSubtitleArguments(isYouTubeVideo, forDownload = false) {
  return [
    ...(!isYouTubeVideo || forDownload ? ['--write-subs'] : []),
    '--write-auto-subs', '--sub-langs', 'all',
    '--sub-format', isYouTubeVideo ? 'vtt' : 'vtt/srt/ttml/dfxp'
  ]
}
/**
 * Lets desktop yt-dlp solve YouTube's JavaScript challenges with Electron's bundled
 * Node.js (run with `ELECTRON_RUN_AS_NODE=1`) when Deno is not installed.
 * Builds before 2025.11.12 reject the option, so skip them and unknown versions.
 * @param {string | null} version
 * @param {string} nodePath
 */
export function jsRuntimeArguments(version, nodePath) {
  const date = /^\d{4}\.\d{2}\.\d{2}/.exec(version ?? '')?.[0]
  return date !== undefined && date >= '2025.11.12' ? ['--js-runtimes', `node:${nodePath}`] : []
}
/**
 * Whether a download saves the chat replay of its Twitch VOD.
 * @param {{ externalUrl?: string, saveChat?: boolean, mode?: string } | null | undefined} payload
 */
export function savesTwitchChat(payload) {
  return payload?.saveChat === true && payload.mode !== 'subtitles' && parseTwitchVodId(payload.externalUrl) !== null
}
/**
 * Loads OpenTubeX's yt-dlp plugins (see src/ytDlpPlugins), from a release that supports
 * `--plugin-dirs`: the one that translates YouTube's machine-translated subtitles itself, and
 * the one that saves the chat of Twitch VODs. yt-dlp stops when a `--use-postprocessor` plugin
 * fails to load, so only downloads that need one load it, and none whose custom arguments turn
 * plugin folders off.
 * @param {string | null} version
 * @param {string} pluginDirectory
 * @param {string[]} args
 * @param {{ translateCaptions?: boolean }} [options]
 * @returns {string[]}
 */
export function pluginArguments(version, pluginDirectory, args, { translateCaptions = true } = {}) {
  const date = /^\d{4}\.\d{2}\.\d{2}/.exec(version ?? '')?.[0]
  // 2025.02.19 accepts --plugin-dirs but looks up post-processors before loading them from it
  if (date === undefined || date < '2025.03.21' || args.some(arg => matchesOption(arg, ['--no-plugin-dirs'], ''))) return []
  const postprocessors = []
  if (translateCaptions && args.some(arg => matchesOption(arg, [
    '--write-subs', '--write-srt', '--write-auto-subs', '--write-automatic-subs', '--all-subs', '--embed-subs'
  ], ''))) postprocessors.push('OpenTubeXCaptionTranslation:when=video')
  if (args.some(arg => arg.startsWith(`${TWITCH_CHAT_EXTRACTOR_ARGS}:`))) {
    postprocessors.push(`${TWITCH_CHAT_POSTPROCESSOR}:when=before_dl;stage=save`, `${TWITCH_CHAT_POSTPROCESSOR}:when=after_move;stage=move`)
  }
  return postprocessors.length === 0
    ? []
    : ['--plugin-dirs', pluginDirectory, ...postprocessors.flatMap(name => ['--use-postprocessor', name])]
}
const SPONSORBLOCK_CATEGORIES = ['sponsor', 'intro', 'outro', 'selfpromo', 'interaction', 'music_offtopic', 'preview', 'filler']
// Keeps local-playlist URLs comfortably below Windows' process command-line limit.
export const MAX_LOCAL_PLAYLIST_VIDEOS = 500
// Options that run programs, load configs or inputs, replace yt-dlp, or write
// files outside the download folder (a written config can carry `--exec`).
// Metadata options can set internal fields such as `__finaldir` and
// `filepath`, which move or write the download anywhere, compatibility
// options can turn off yt-dlp's file extension safety checks, and trimming
// file names can cut a checked folder name down to `..`.
export const DENIED_CUSTOM_ARGS = [
  '--alias',
  // yt-dlp before 2025.09.23 accepts it for --ffmpeg-location
  '--avconv-location',
  '--batch-file',
  '--cache-dir',
  '--compat-options',
  '--config-location',
  '--config-locations',
  '--cookies',
  '--download-archive',
  '--downloader',
  '--downloader-args',
  '--enable-file-urls',
  '--exec',
  '--exec-before-download',
  '--external-downloader',
  '--external-downloader-args',
  '--ffmpeg-location',
  '--js-runtimes',
  '--load-info-json',
  '--load-pages',
  '--metadata-from-title',
  '--netrc-cmd',
  '--output',
  '--output-na-placeholder',
  '--parse-metadata',
  '--paths',
  '--plugin-dirs',
  '--postprocessor-args',
  '--ppa',
  '--print-to-file',
  '--remote-components',
  '--replace-in-metadata',
  '--trim-file-names',
  '--trim-filenames',
  '--update',
  '--update-to',
  '--use-postprocessor',
  '--write-pages'
]
// Exact options win over abbreviations, so these prefixes of denied options are safe.
export const ALLOWED_PREFIXES = ['--netrc', '--print']
// -U/--update, -a/--batch-file, -P/--paths and -o/--output
export const DENIED_SHORT_ARGS = 'UaPo'
// Short options that take a value consume the rest of a combined argument such as `-fbest`.
export const SHORT_ARGS_WITH_VALUES = '2INOPRSafoprtu'
/**
 * yt-dlp accepts unambiguous prefixes of long options, so `--exec-befor` runs `--exec-before-download`,
 * and combined short options, so `-xo` is `-x -o`.
 */
export function isDeniedCustomArgument(argument) {
  // Everything after `--` is a URL, including the options OpenTubeX adds later.
  if (argument === '--') return true
  return matchesOption(argument, DENIED_CUSTOM_ARGS, DENIED_SHORT_ARGS, ALLOWED_PREFIXES)
}
export function matchesOption(argument, longOptions, shortOptions, allowedPrefixes = []) {
  if (/^-[^-]/.test(argument)) {
    for (const option of argument.slice(1)) {
      if (shortOptions.includes(option)) return true
      if (SHORT_ARGS_WITH_VALUES.includes(option)) return false
    }
    return false
  }
  const option = argument.split('=')[0]
  return option.startsWith('--') && option.length > 2 && !allowedPrefixes.includes(option) &&
    longOptions.some(longOption => longOption.startsWith(option))
}
// Options that select, order, number, stop, or combine playlist entries across the
// whole playlist, which separate processes each handling some entries cannot share.
const PLAYLIST_ORDER_ARGS = [
  '--abort-on-error',
  '--autonumber-start',
  '--break-match-filters',
  '--break-on-existing',
  '--break-on-reject',
  '--break-per-input',
  '--lazy-playlist',
  '--max-downloads',
  '--no-ignore-errors',
  '--playlist-end',
  '--playlist-items',
  '--playlist-random',
  '--playlist-reverse',
  '--playlist-start',
  '--skip-playlist-after-errors'
]
/**
 * How many yt-dlp processes can download parts of a playlist at the same time.
 * @param {{ isPlaylist?: boolean, playlistId?: string, videoIds?: string[], videoCount?: number }} payload
 * @param {string[]} args the arguments built for the whole download
 */
export function playlistDownloadPartLimit(payload, args) {
  if (payload.isPlaylist !== true || args.some(argument => matchesOption(argument, PLAYLIST_ORDER_ARGS, 'I'))) return 1
  // Concatenation needs every entry in one process.
  if (args.some((argument, index) => matchesOption(argument, ['--concat-playlist'], '') &&
    (argument.includes('=') ? argument.split('=')[1] : args[index + 1]) !== 'never')) return 1
  // Without an index in the file name, entries with the same title would write the same file.
  const outputTemplate = args[args.lastIndexOf('--output') + 1] ?? ''
  // `%%` is a literal percent sign, such as one in a local playlist's title.
  if (!/(?<!%)(?:%%)*%\((?:playlist_index|autonumber|opentubex_playlist_index)\)/.test(outputTemplate)) return 1
  const videoIds = Array.isArray(payload.videoIds) ? payload.videoIds : []
  if (videoIds.length > 0) return videoIds.length
  // Without the count, extra processes could find no entry and still hold a slot.
  return Number.isSafeInteger(payload.videoCount) && payload.videoCount > 0 ? payload.videoCount : 1
}
/**
 * Splits a download into the arguments of up to `count` yt-dlp processes.
 * Remote playlists give every process every `count`th entry, so the entries
 * keep their playlist index. Local playlists give each process consecutive
 * videos, so their autonumbers keep the playlist order.
 * @param {{ isPlaylist?: boolean, playlistId?: string, videoIds?: string[], videoCount?: number }} payload
 * @param {string[]} args the arguments built for the whole download, ending with its URLs
 * @param {number} count
 * @returns {{ shared: string[], parts: string[][] }} the options of every process, and the options and URLs of each one
 */
export function splitDownloadArguments(payload, args, count) {
  const videoIds = Array.isArray(payload.videoIds) ? payload.videoIds : []
  const shared = args.slice(0, args.length - Math.max(1, videoIds.length))
  const urls = args.slice(shared.length)
  const parts = Math.min(count, playlistDownloadPartLimit(payload, args))
  if (!(parts > 1)) return { shared, parts: [urls] }
  if (videoIds.length === 0) {
    return { shared, parts: Array.from({ length: parts }, (_, index) => ['--playlist-items', `${index + 1}::${parts}`, ...urls]) }
  }
  return {
    shared,
    parts: Array.from({ length: parts }, (_, index) => {
      const start = Math.floor(index * urls.length / parts)
      return ['--autonumber-start', String(start + 1), ...urls.slice(start, Math.floor((index + 1) * urls.length / parts))]
    })
  }
}
/**
 * Reads a local playlist entry's position from the `index` parameter of its URL.
 * yt-dlp's autonumber counts only the videos that reach processing, so a video
 * that fails would shift the numbers, and so the file names, of the ones after it.
 * The native bridges accept `--parse-metadata` only with this value.
 */
const LOCAL_PLAYLIST_INDEX_METADATA = 'original_url:[?&]index=(?P<opentubex_playlist_index>[0-9]+)(?:&|$)'
/**
 * Deletes subtitle files after embedding them. The native bridges accept
 * `--compat-options` only with this value, as others can turn off yt-dlp's
 * file extension safety checks.
 */
export const EMBEDDED_SUBTITLES_COMPAT_OPTION = 'no-keep-subs'
const TIME_REGEX = /^(?:\d+:)?[0-5]?\d:[0-5]\d(?:\.\d+)?$/
/**
 * Parses a download section timestamp (`MM:SS` or `HH:MM:SS`, with optional
 * fractional seconds) into seconds, or returns null when invalid.
 * @param {unknown} value
 * @returns {number | null}
 */
export function parseDownloadTimestamp(value) {
  if (typeof value !== 'string' || !TIME_REGEX.test(value)) return null
  return value.split(':').reduce((total, segment) => total * 60 + Number(segment), 0)
}
/**
 * The timestamp that `parseDownloadTimestamp` reads.
 * @param {number} seconds
 */
export function formatDownloadTimestamp(seconds) {
  const milliseconds = Math.round(seconds * 1000)
  const whole = Math.floor(milliseconds / 1000)
  const pad = value => String(value).padStart(2, '0')
  const fraction = milliseconds % 1000
  return `${Math.floor(whole / 3600)}:${pad(Math.floor(whole / 60) % 60)}:${pad(whole % 60)}${fraction > 0 ? `.${String(fraction).padStart(3, '0')}` : ''}`
}
/**
 * Expected duration in seconds of the downloaded media for FFmpeg progress
 * reporting, accounting for any `--download-sections` time range.
 * @param {{ mode?: string, startTime?: string, endTime?: string } | null | undefined} payload
 * @param {number | null | undefined} videoDuration
 * @returns {number | null}
 */
export function expectedDownloadDuration(payload, videoDuration) {
  const duration = typeof videoDuration === 'number' && Number.isFinite(videoDuration) && videoDuration > 0
    ? videoDuration
    : null
  if (!payload || payload.mode === 'subtitles') return duration
  const start = parseDownloadTimestamp(payload.startTime)
  const end = parseDownloadTimestamp(payload.endTime)
  if (start === null && end === null) return duration
  const effectiveStart = start ?? 0
  const effectiveEnd = end === null
    ? duration
    : duration === null ? end : Math.min(end, duration)
  if (effectiveEnd === null || effectiveEnd <= effectiveStart) return null
  return effectiveEnd - effectiveStart
}
export const AUTOMATIC_NUMBER_LIMITS = Object.freeze({
  minDurationSeconds: 31_536_000,
  maxDurationSeconds: 31_536_000,
  minFileSizeMb: 1_000_000,
  maxFileSizeMb: 1_000_000,
  maxAgeDays: 36_500
})
/**
 * Whether custom arguments save only sections of the media. yt-dlp accepts
 * unambiguous prefixes, which `--download-s` starts, as `--download-archive`
 * shares the rest.
 * @param {unknown} argsString
 */
export function hasDownloadSectionsArgument(argsString) {
  if (typeof argsString !== 'string' || argsString.trim() === '') return false
  return splitArguments(argsString).some(argument => {
    const option = argument.split('=')[0]
    return option.startsWith('--download-s') && '--download-sections'.startsWith(option)
  })
}
/**
 * The payload a download saves, which notes whether the global custom
 * arguments saved sections, as changing them later doesn't change the files
 * @template {{ globalSections?: boolean }} T
 * @param {T} payload
 * @param {unknown} globalArgs
 * @returns {T}
 */
export function withGlobalSectionsFlag(payload, globalArgs) {
  const { globalSections, ...rest } = payload
  return /** @type {T} */ (hasDownloadSectionsArgument(globalArgs) ? { ...rest, globalSections: true } : rest)
}
export function automaticNumber(value, maximum) {
  return Number.isFinite(Number(value)) && Number(value) > 0 && Number(value) <= maximum
    ? Number(value)
    : null
}

function escapeRegularExpression(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function automaticTitleRegex(includedTerms, excludedTerms) {
  if (includedTerms.length === 0 && excludedTerms.length === 0) {
    return null
  }

  const include = includedTerms.length === 0
    ? ''
    : `(?=.*(?:${includedTerms.map(escapeRegularExpression).join('|')}))`
  const exclude = excludedTerms.length === 0
    ? ''
    : `(?!.*(?:${excludedTerms.map(escapeRegularExpression).join('|')}))`
  return `(?i)^${include}${exclude}.*$`
}

// yt-dlp reads `TYPES:` before an output template as the files it applies to,
// such as `thumbnail:/absolute/path`.
const OUTPUT_TEMPLATE_TYPES = 'chapter|subtitle|thumbnail|description|annotation|infojson|link|pl_video|pl_thumbnail|pl_description|pl_infojson'
const OUTPUT_TEMPLATE_TYPE_PREFIX = new RegExp(`^(?:${OUTPUT_TEMPLATE_TYPES})(?:,(?:${OUTPUT_TEMPLATE_TYPES}))*:`, 'i')
/**
 * Whether a download filename template is a relative path that stays in the
 * download folder. yt-dlp ignores `--paths` for absolute templates and expands
 * `~` and environment variables, so those, drive letters and `..` segments are
 * refused. `%` is refused as well because raw `%(...)` fields with literal
 * defaults can expand to `..`; templates use the `{field}` placeholders.
 * @param {unknown} template
 */
export function isSafeDownloadFilenameTemplate(template) {
  // Anything else falls back to the default template.
  if (typeof template !== 'string') return true
  const value = template.trim()
  // A field before a colon in the first segment can form a Windows drive, as in `{author}:/x`.
  return !/[$%]/.test(value) && !/^[^/\\]*\}[^/\\]*:/.test(value) && !leavesDownloadFolder(value)
}
/**
 * Text that an output template contains literally, as one part of a path.
 * @param {string} text
 * @param {string} fallback for text without any usable character
 * @param {number} length
 */
function literalPathPart(text, fallback, length) {
  // yt-dlp expands ~ and $VARIABLES in output templates, and Android refuses ones with `..`
  const part = text.replaceAll(/[<>:"/\\|?*$]|\.{2,}(?!\.*$)/g, '_').replace(/^~/, '_')
    .split('').map(character => character.charCodeAt(0) < 32 ? '_' : character).join('')
    .replace(/[. ]+$/, '').slice(0, length) || fallback
  return (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) ? `_${part}` : part).replaceAll('%', '%%')
}
/** @param {string} template */
function leavesDownloadFolder(template) {
  return /^(?:[/\\~]|[a-z]:)/i.test(template) ||
    OUTPUT_TEMPLATE_TYPE_PREFIX.test(template) ||
    template.split(/[/\\]/).some((segment, index, segments) => {
      if (/^\s*\.{2,}\s*$/.test(segment)) return true
      if (index === segments.length - 1) return false
      // A folder's fields can expand to nothing, so its other text must not be dots alone.
      const literal = segment.replaceAll(/\{[^}]*\}|%\([^)]*\)[^a-zA-Z]*[a-zA-Z]/g, '')
      return /^[\s.]*$/.test(literal) && literal.split('.').length > 2
    })
}
// Characters that --restrict-filenames normalizes to dots.
const DOT_LIKE_CHARACTERS = '.\\u2024\\u2025\\u2026\\ufe19\\ufe30\\ufe52\\uff0e'
/**
 * A Python pattern for --replace-in-metadata that matches field values yt-dlp
 * may turn into `.` or `..`. yt-dlp keeps such a value as a directory name, which
 * then leaves the download folder. Sanitizing can drop control characters and,
 * with --restrict-filenames, non-ASCII ones, but never ASCII letters or digits.
 * Titles are cut to 200 bytes, which keeps at least their first 50 characters,
 * so only a letter or digit among those counts.
 */
export const DOT_FIELD_PATTERN = `^(?![\\s\\S]{0,49}[A-Za-z0-9])(?=[\\s\\S]*[${DOT_LIKE_CHARACTERS}])[\\s\\S]*\\Z`
export function buildYtDlpDownloadArguments(payload, globalArguments = '') {
  if (!payload || !['video', 'audio', 'subtitles', 'custom'].includes(payload.mode)) throw new Error('invalid-download')
  const videoIds = payload.videoIds ?? []
  if (!Array.isArray(videoIds) || videoIds.some(id => !isVideoId(id))) throw new Error('invalid-video-ids')
  if (videoIds.length > MAX_LOCAL_PLAYLIST_VIDEOS) throw new Error('too-many-videos')
  // A selection of a playlist's videos keeps their playlist positions in file names.
  const playlistIndexes = payload.playlistIndexes ?? videoIds.map((_, index) => index + 1)
  if (!Array.isArray(playlistIndexes) || playlistIndexes.length !== videoIds.length ||
    playlistIndexes.some(index => !Number.isSafeInteger(index) || index < 1)) throw new Error('invalid-playlist-indexes')
  // A selection of a remote playlist's videos downloads them like a local playlist.
  const isRemotePlaylist = payload.isPlaylist === true && typeof payload.playlistId === 'string' &&
    PLAYLIST_ID_REGEX.test(payload.playlistId) && videoIds.length === 0
  const externalUrl = payload.externalUrl
  if (externalUrl !== undefined && (!isYtDlpMediaUrl(externalUrl) || payload.isPlaylist === true || isVideoId(payload.videoId) || videoIds.length > 0 || payload.automatic === true)) {
    throw new Error('invalid-media-url')
  }
  if (externalUrl === undefined && !isRemotePlaylist && !isVideoId(payload.videoId) && videoIds.length === 0) throw new Error('invalid-video-id')
  const subtitlesOnly = payload.mode === 'subtitles'
  const subtitleFormat = SUBTITLE_FORMATS.includes(payload.subtitleFormat) ? payload.subtitleFormat : ''
  const customArgs = splitArguments(payload.customArgs || '')
  const globalCustomArgs = splitArguments(globalArguments)
  if ([...globalCustomArgs, ...customArgs].some(isDeniedCustomArgument)) throw new Error('unsupported-custom-argument')
  if (!isSafeDownloadFilenameTemplate(payload.filenameTemplate)) throw new Error('invalid-filename-template')
  const includesSubtitles = subtitlesOnly || payload.includeSubtitles === true
  const youTubeExtractorArguments = [
    // yt-dlp also asks this client, which keeps returning formats up to 1080p
    // while YouTube rate-limits the default ones with HTTP 429. It adds no
    // formats to the best ones and is skipped when cookies are passed.
    'player_client=default,ios_producer',
    // YouTube advertises a machine translation of every subtitle track into every other
    // language, which multiplies a language selector like `de.*` into dozens of requests
    // and runs into its rate limiting.
    ...includesSubtitles ? ['skip=translated_subs'] : []
  ]
  // A later --extractor-args replaces every earlier one for the same site, so
  // these come first and custom arguments can replace them.
  const args = [
    // `--print` turns on quiet mode, which hides the lines that show what yt-dlp is
    // doing before and after the transfer. Custom arguments can still turn it back on.
    '--no-quiet',
    ...externalUrl === undefined ? ['--extractor-args', `youtube:${youTubeExtractorArguments.join(';')}`] : [],
    ...globalCustomArgs
  ]
  if (savesTwitchChat(payload)) {
    const images = Array.isArray(payload.chatImages) ? payload.chatImages.filter(image => TWITCH_CHAT_IMAGES.includes(image)) : []
    args.push('--extractor-args', `${TWITCH_CHAT_EXTRACTOR_ARGS}:images=${images.join(',')}`)
  }
  if (!isRemotePlaylist) args.push('--no-playlist')
  let outputTemplate = typeof payload.filenameTemplate === 'string' && payload.filenameTemplate.trim() !== ''
    ? payload.filenameTemplate.trim()
    : '{title} [{id}].{ext}'
  const truncatesLongTitles = outputTemplate.includes('{title}')
  const namesPlaylist = /\{playlist(?:_index)?\}/.test(outputTemplate)
  const localPlaylistTitle = literalPathPart(typeof payload.title === 'string' ? payload.title : '', 'Playlist', 120)
  const chapter = Number.isSafeInteger(payload.chapter?.number) && typeof payload.chapter.title === 'string' ? payload.chapter : null
  const templateFields = {
    // A chapter's name takes some of the 255 bytes that a file name can have
    title: `%(title).${chapter === null ? DOWNLOAD_TITLE_FILENAME_BYTE_LIMIT : 100}B`,
    author: '%(uploader)s',
    upload_date: '%(upload_date)s',
    id: '%(id)s',
    playlist: isRemotePlaylist ? '%(playlist_title)s' : localPlaylistTitle,
    playlist_index: isRemotePlaylist
      ? '%(playlist_index)03d'
      : videoIds.length > 0 ? '%(opentubex_playlist_index)03d' : '%(autonumber)03d',
    ext: '%(ext)s'
  }
  for (const [field, replacement] of Object.entries(templateFields)) {
    outputTemplate = outputTemplate.replaceAll(`{${field}}`, replacement)
  }
  if (!outputTemplate.includes('%(ext)')) {
    outputTemplate += '.%(ext)s'
  }
  if (chapter !== null) {
    // Like the names that --split-chapters gives, whose numbers tell chapters of the same title apart
    const shortTitle = new TextDecoder().decode(new TextEncoder().encode(chapter.title).slice(0, 90)).replace(/\uFFFD+$/, '')
    const extension = outputTemplate.endsWith('.%(ext)s') ? '.%(ext)s' : ''
    outputTemplate = `${outputTemplate.slice(0, outputTemplate.length - extension.length)} - ` +
      `${String(chapter.number).padStart(3, '0')} ${literalPathPart(shortTitle, 'Chapter', 90)}${extension}`
  }
  if (payload.isPlaylist === true && !namesPlaylist && !outputTemplate.startsWith(`${localPlaylistTitle}/`)) {
    outputTemplate = isRemotePlaylist
      ? `%(playlist_title)s/%(playlist_index)03d - ${outputTemplate}`
      : `${localPlaylistTitle}/${templateFields.playlist_index} - ${outputTemplate}`
  }
  // The playlist title is inserted literally, so check the result as well.
  if (leavesDownloadFolder(outputTemplate)) throw new Error('invalid-filename-template')
  // Text fields that name a folder are checked for dot-only values.
  const directoryFields = [...new Set([...outputTemplate.split(/[/\\]/).slice(0, -1).join('/').matchAll(/%\((\w+)/g)]
    .map(match => match[1]))].filter(field => ['title', 'uploader', 'id', 'playlist_title', 'upload_date', 'ext'].includes(field))
  args.push('--output', outputTemplate)
  if (!isRemotePlaylist && videoIds.length > 0) args.push('--parse-metadata', LOCAL_PLAYLIST_INDEX_METADATA)

  // The audio tracks to download by language, instead of yt-dlp's choice of the original one.
  // A format the custom arguments select takes precedence, even one set before ours.
  const selectsFormat = [...globalCustomArgs, ...customArgs].some(argument => matchesOption(argument, ['--format'], 'f'))
  const audioLanguages = !selectsFormat && Array.isArray(payload.audioLanguages)
    ? [...new Set(payload.audioLanguages.filter(language => typeof language === 'string' && AUDIO_LANGUAGE_REGEX.test(language)))]
        .slice(0, MAX_AUDIO_LANGUAGES)
    : []
  switch (payload.mode) {
    case 'video': {
      if (audioLanguages.length > 0) {
        // A video-only stream, as yt-dlp would keep the audio of a combined one instead of the
        // picked tracks. Falls back to the default selection when the video lacks one of them.
        args.push('-f', `bv${audioLanguages.map(language => `+ba[language=${language}]`).join('')}/bv*+ba/b`)
      }
      // The metadata step labels each track with its language
      if (audioLanguages.length > 1) args.push('--audio-multistreams')
      const formatSorting = []
      if (typeof payload.quality === 'string' && QUALITY_REGEX.test(payload.quality)) {
        formatSorting.push(`res:${payload.quality}`)
      }
      if (typeof payload.videoCodec === 'string' && VIDEO_CODECS.includes(payload.videoCodec)) {
        formatSorting.push(`codec:${payload.videoCodec}`)
      }
      if (formatSorting.length > 0) {
        args.push('-S', formatSorting.join(','))
      }
      if (typeof payload.videoFormat === 'string' && VIDEO_FORMATS.includes(payload.videoFormat)) {
        args.push('--merge-output-format', payload.videoFormat, '--remux-video', payload.videoFormat)
      }
      break
    }
    case 'audio':
      args.push('--extract-audio')
      if (audioLanguages.length > 0) args.push('-f', `ba[language=${audioLanguages[0]}]/ba/b`)
      if (typeof payload.audioFormat === 'string' && AUDIO_FORMATS.includes(payload.audioFormat)) {
        args.push('--audio-format', payload.audioFormat)
      }
      break
    case 'subtitles':
      // `--print` turns on quiet mode, which hides the lines naming the written
      // subtitle files. Nothing else reports them, as only the media file yt-dlp
      // isn't downloading here would reach the `after_move` print below.
      args.push('--skip-download', '--no-quiet')
      break
    case 'custom':
      break
  }

  const startTime = !subtitlesOnly && typeof payload.startTime === 'string' && TIME_REGEX.test(payload.startTime) ? payload.startTime : ''
  const endTime = !subtitlesOnly && typeof payload.endTime === 'string' && TIME_REGEX.test(payload.endTime) ? payload.endTime : ''
  const savesSection = startTime !== '' || endTime !== ''
  // yt-dlp keeps the times of the whole media's chapters for a section of it, which would
  // split and mark the section at the wrong places
  if (!subtitlesOnly && payload.splitChapters === true && !savesSection) {
    args.push('--split-chapters')
  }
  if (!subtitlesOnly && payload.removeSponsorblock === true) {
    const categories = Array.isArray(payload.sponsorBlockCategories)
      ? payload.sponsorBlockCategories.filter(category => SPONSORBLOCK_CATEGORIES.includes(category))
      : SPONSORBLOCK_CATEGORIES
    if (categories.length > 0) args.push('--sponsorblock-remove', categories.join(','))
  }
  if (includesSubtitles) {
    args.push('--write-subs', '--write-auto-subs')
    if (!subtitlesOnly && payload.embedSubtitles === true) {
      args.push('--embed-subs')
      // yt-dlp keeps the embedded subtitle files when `--write-subs` asked for
      // them, unless this compatibility option is set. With `--no-overwrites`, it
      // embeds an existing file of the same name instead, which isn't this download's.
      const keepsExistingFiles = payload.automatic === true ||
        [...globalCustomArgs, ...customArgs].some(arg => matchesOption(arg, ['--no-overwrites'], 'w'))
      if (!keepsExistingFiles) args.push('--compat-options', EMBEDDED_SUBTITLES_COMPAT_OPTION)
    }
    if (typeof payload.subtitleLanguages === 'string' && payload.subtitleLanguages.trim() !== '') {
      args.push('--sub-langs', payload.subtitleLanguages.trim())
    }
    if (subtitleFormat !== '') {
      // YouTube serves most formats itself, so prefer downloading the requested one directly.
      // The converter only runs once every track has downloaded, so it would otherwise leave
      // the original files behind whenever a download fails partway through.
      args.push('--sub-format', `${subtitleFormat}/best`, '--convert-subs', subtitleFormat)
    }
  }
  if (!subtitlesOnly && payload.embedThumbnail === true) {
    args.push('--embed-thumbnail')
  }
  if (!subtitlesOnly && payload.embedMetadata === true) {
    args.push('--embed-metadata', savesSection ? '--no-embed-chapters' : '--embed-chapters')
  }
  if (payload.automatic === true) {
    const minDurationSeconds = automaticNumber(payload.minDurationSeconds, AUTOMATIC_NUMBER_LIMITS.minDurationSeconds)
    const maxDurationSeconds = automaticNumber(payload.maxDurationSeconds, AUTOMATIC_NUMBER_LIMITS.maxDurationSeconds)
    const minFileSizeMb = automaticNumber(payload.minFileSizeMb, AUTOMATIC_NUMBER_LIMITS.minFileSizeMb)
    const maxFileSizeMb = automaticNumber(payload.maxFileSizeMb, AUTOMATIC_NUMBER_LIMITS.maxFileSizeMb)
    const maxAgeDays = automaticNumber(payload.maxAgeDays, AUTOMATIC_NUMBER_LIMITS.maxAgeDays)
    const titleRegex = automaticTitleRegex(
      Array.isArray(payload.titleIncludes) ? payload.titleIncludes : [],
      Array.isArray(payload.titleExcludes) ? payload.titleExcludes : []
    )
    const durationFilters = [
      `channel_id = ${payload.channelId}`,
      minDurationSeconds === null ? null : `duration >= ${minDurationSeconds}`,
      maxDurationSeconds === null ? null : `duration <= ${maxDurationSeconds}`
    ].filter(Boolean)

    if (durationFilters.length > 0) args.push('--match-filter', durationFilters.join(' & '))
    if (minFileSizeMb !== null) args.push('--min-filesize', `${minFileSizeMb}M`)
    if (maxFileSizeMb !== null) args.push('--max-filesize', `${maxFileSizeMb}M`)
    if (maxAgeDays !== null) args.push('--dateafter', `now-${Math.ceil(maxAgeDays)}days`)
    if (titleRegex !== null) args.push('--match-title', titleRegex)
    args.push('--no-overwrites')
  }
  if (savesSection) {
    args.push('--download-sections', `*${startTime || '0'}-${endTime || 'inf'}`)
    // Otherwise FFmpeg copies the streams, which takes no longer than any download, but can
    // only start at a keyframe. Re-encoded into the MPEG-TS that yt-dlp uses for streams that are
    // still live, the video would be MPEG-2, which browsers can't play.
    if (payload.preciseCuts === true) args.push('--force-keyframes-at-cuts', '--no-hls-use-mpegts')
  }
  args.push(...customArgs)
  // Parts of a split playlist show their entries' playlist index and the whole playlist's
  // count. A playlist in one process counts the entries it selects, like --playlist-items.
  const position = playlistDownloadPartLimit(payload, args) > 1
    ? '%(playlist_index|)s\t%(playlist_count,n_entries|)s'
    : '%(playlist_autonumber|)s\t%(n_entries|)s'
  args.push(
    '--no-simulate',
    '--print', `video:__OPENTUBEX_PREPARING__:%(id)s\t${position}\t%(title)j`,
    '--print', 'video:__OPENTUBEX_LIVE__:%(is_live)s\t%(duration|)s',
    // The codecs tell the video and audio streams of a merged format apart
    '--progress-template', 'download:__OPENTUBEX_DOWNLOAD__:%(progress.status)s\t%(progress._percent_str)s\t%(progress._speed_str)s\t%(progress._eta_str)s\t%(info.vcodec|)s\t%(info.acodec|)s',
    // Only the chat of Twitch VODs reports how far it is
    '--progress-template', `postprocess:${PROCESSING_PREFIX}%(progress.postprocessor)s\t%(progress.status)s\t%(progress.percent|)s`
  )

  if (externalUrl !== undefined) {
    args.push(ytDlpMediaInput(new URL(externalUrl).href))
  } else if (isRemotePlaylist) {
    args.push(`https://www.youtube.com/playlist?list=${payload.playlistId}`)
  } else if (videoIds.length > 0) {
    args.push(...videoIds.map((videoId, index) => `https://www.youtube.com/watch?v=${videoId}&index=${playlistIndexes[index]}`))
  } else {
    args.push(`https://www.youtube.com/watch?v=${payload.videoId}`)
  }

  return { args, truncatesLongTitles, directoryFields }
}
