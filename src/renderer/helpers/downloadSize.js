import splitArguments from 'string-argv'

import { AUDIO_LANGUAGE_REGEX, expectedDownloadDuration, formatDownloadTimestamp, matchesOption } from '../../ytDlpArguments.js'

const CONTAINER_ARGS = ['--merge-output-format', '--remux-video']
// Options that pick other streams than the ones the estimates expect, or that cut or convert them
const STREAM_ARGS = [
  '--all-formats',
  '--audio-format',
  '--audio-multistreams',
  '--audio-quality',
  '--download-sections',
  '--extract-audio',
  '--extractor-args',
  '--format',
  '--format-sort',
  '--format-sort-force',
  '--format-sort-reset',
  '--no-audio-multistreams',
  '--no-download',
  '--prefer-free-formats',
  '--preset-alias',
  '--recode-video',
  '--remove-chapters',
  '--S-force',
  '--skip-download',
  '--sponsorblock-remove',
  '--video-multistreams',
  // iOS only narrows its choice, see iosDownloadStreams, while yt-dlp picks the container
  ...(process.env.IS_IOS ? CONTAINER_ARGS : [])
]
// -f/--format, -S/--format-sort, -t/--preset-alias and -x/--extract-audio
const SHORT_STREAM_ARGS = 'fStx'

/**
 * What custom yt-dlp arguments change that the download dialog would otherwise predict.
 * @param {(string | undefined)[]} customArguments the global ones and those of the download
 * @returns {{ streams: boolean, container: boolean }}
 */
export function customArgumentEffects(customArguments) {
  const args = customArguments.flatMap(value => splitArguments(value || ''))
  return {
    streams: args.some(argument => matchesOption(argument, STREAM_ARGS, SHORT_STREAM_ARGS)),
    container: args.some(argument => matchesOption(argument, [...CONTAINER_ARGS, '--embed-thumbnail', '--no-embed-thumbnail'], ''))
  }
}

// yt-dlp's FormatSorter expands codec:<limit> to vcodec:<limit>,acodec.
const VIDEO_CODEC_ORDER = [
  /^av0?1/i, /^vp0?9\.0?2/i, /^vp0?9/i, /^(?:[hx]265|he?vc?)/i,
  /^(?:[hx]264|avc)/i, /^vp0?8/i, /^(?:mp4v|h263)/i, /^theora/i
]
const AUDIO_CODEC_ORDER = [
  /^[af]lac/i, /^(?:wav|aiff)/i, /^opus/i, /^(?:vorbis|ogg)/i, /^aac/i,
  /^mp?4a?/i, /^mp3/i, /^ac-?4/i, /^e-?a?c-?3/i, /^ac-?3/i, /^dts/i
]

function codecRank(codec, order) {
  if (codec === 'none') return -2
  if (!codec) return -1
  const index = order.findIndex(pattern => pattern.test(codec))
  return index < 0 ? 0 : order.length - index
}

// For each -S field, yt-dlp prefers the highest value up to the limit,
// then the lowest one above it. Unspecified fields keep the original order.
function cappedRank(value, limit) {
  if (!limit) return 0
  return value <= limit ? value : -value
}

function hasAudio(format) {
  return format.acodec && format.acodec !== 'none'
}

function selectVideoStreams(formats, quality, videoCodec, videoOnly = false) {
  const resolutionLimit = Number(quality)
  const codecLimit = videoCodec ? codecRank(videoCodec, VIDEO_CODEC_ORDER) : 0
  let video = null
  let audio = null
  let bestResolution = -Infinity
  let bestVideoCodec = -Infinity
  let bestCombinedAudio = -Infinity
  let bestSeparateAudio = -Infinity
  for (const format of formats) {
    if (!format.vcodec) continue
    const audioRank = codecLimit ? codecRank(format.acodec, AUDIO_CODEC_ORDER) : 0
    if (format.vcodec === 'none') {
      if (hasAudio(format) && audioRank >= bestSeparateAudio) {
        audio = format
        bestSeparateAudio = audioRank
      }
      continue
    }
    // Like yt-dlp's `bv`, which takes a format with an unknown audio codec for a combined one
    if (videoOnly && format.acodec !== 'none') continue
    const resolution = Math.min(format.width || Infinity, format.height || Infinity)
    if (!Number.isFinite(resolution) || resolution <= 0) continue
    const resolutionRank = cappedRank(resolution, resolutionLimit)
    const videoRank = codecLimit ? cappedRank(codecRank(format.vcodec, VIDEO_CODEC_ORDER), codecLimit) : 0
    // Formats arrive worst to best, so take the last match on a tie.
    const preference = resolutionRank - bestResolution || videoRank - bestVideoCodec || audioRank - bestCombinedAudio
    if (preference >= 0) {
      video = format
      bestResolution = resolutionRank
      bestVideoCodec = videoRank
      bestCombinedAudio = audioRank
    }
  }
  return { video, audio }
}

function streamBytes(format, duration, seconds) {
  if (!format) return null
  if (format.fileSize > 0) return duration ? format.fileSize * (seconds / duration) : format.fileSize
  const bitrate = format.bitrate ?? (format.vcodec === 'none' ? format.audioBitrate : null)
  return bitrate > 0 && seconds ? bitrate * seconds / 8 : null
}

function audioBytes(audio, audioFormat, duration, seconds) {
  if (!audio) return null
  const codec = /^(aac|mp4a)/.test(audio.acodec) ? 'm4a' : audio.acodec
  if (!audioFormat || audioFormat === codec) {
    if (audio.vcodec === 'none') return streamBytes(audio, duration, seconds)
    // Extracting audio from a combined format must exclude the video bytes.
    return audio.audioBitrate > 0 && seconds ? audio.audioBitrate * seconds / 8 : null
  }
  if (!seconds) return null

  // Transcodes don't retain the source bitrate. Approximate yt-dlp's default
  // quality for stereo audio, and FLAC at about 60% of 16-bit PCM.
  const channels = audio.audioChannels || 2
  const bitrate = audioFormat === 'flac'
    ? (audio.audioSampleRate || 48000) * channels * 16 * 0.6
    : { mp3: 130000, m4a: 192000, opus: 96000 }[audioFormat] * channels / 2
  return bitrate * seconds / 8
}

function canPredict(info) {
  return info?.formats?.length > 0 && !info.isLive && info.liveStatus !== 'is_upcoming'
}

// The audio format yt-dlp picks for each language, or null unless every language has one.
// Like the separate audio in selectVideoStreams, a video codec preference also ranks audio codecs.
function languageAudio(formats, languages, videoCodec) {
  if (!Array.isArray(languages) || languages.length === 0) return null
  const audio = languages.map((language) => {
    let picked = null
    let bestRank = -Infinity
    for (const format of formats) {
      if (format.vcodec !== 'none' || !hasAudio(format) || format.language !== language) continue
      const rank = videoCodec ? codecRank(format.acodec, AUDIO_CODEC_ORDER) : 0
      if (rank >= bestRank) {
        picked = format
        bestRank = rank
      }
    }
    return picked
  })
  return audio.every(Boolean) ? audio : null
}

// iOS narrows its own choice for YouTube videos down to what its players support, with the
// selector in opentubex_ios_ytdlp.py
function iosDownloadStreams(formats, options, quality) {
  const videos = formats.filter(({ vcodec, ext }) => ext === 'mp4' && /^avc1/.test(vcodec))
  const m4a = formats.filter(({ vcodec, ext }) => vcodec === 'none' && ext === 'm4a')
  const videoOnly = selectVideoStreams(videos, quality, '', true).video
  const tracks = languageAudio(formats, options.audioLanguages)
  if (tracks) {
    if (videoOnly) return { video: videoOnly, audio: tracks.map(track => languageAudio(m4a, [track.language])?.[0] ?? track) }
    const { video } = selectVideoStreams(formats, quality, '', true)
    if (video) return { video, audio: tracks }
  }
  const audio = m4a.findLast(hasAudio)
  if (videoOnly && audio) return { video: videoOnly, audio: [audio] }
  // `best` takes a silent stream only when the whole video is silent
  const silent = formats.every(({ acodec }) => acodec === 'none')
  return { video: selectVideoStreams(videos.filter(({ acodec }) => silent || acodec !== 'none'), quality, '').video, audio: [] }
}

// Picked audio tracks join a video-only stream (`bv`), unless the video lacks one of them
// or a video-only stream. Otherwise yt-dlp falls back to `bv*+ba/b`.
function downloadStreams(formats, options, quality) {
  if (process.env.IS_IOS && !options.externalUrl && !options.videoFormat && !options.videoCodec) {
    return iosDownloadStreams(formats, options, quality)
  }
  const tracks = languageAudio(formats, options.audioLanguages, options.videoCodec)
  const video = tracks && selectVideoStreams(formats, quality, options.videoCodec, true).video
  if (video) return { video, audio: tracks }
  // `bv*+ba` needs a separate audio stream. Without one, `b` takes the best combined format, if there is one.
  const combined = formats.filter(format => format.vcodec !== 'none' && format.acodec !== 'none')
  const joinsAudio = combined.length === 0 || formats.some(format => format.vcodec === 'none' && hasAudio(format))
  const streams = selectVideoStreams(joinsAudio ? formats : combined, quality, options.videoCodec)
  return { video: streams.video, audio: streams.video && streams.video.acodec !== 'none' ? [] : [streams.audio] }
}

/** The video stream yt-dlp picks for a maximum resolution, or null when the formats don't tell. */
export function selectDownloadVideo(info, options, quality) {
  if (!canPredict(info) || options.mode !== 'video') return null
  return downloadStreams(info.formats, options, quality).video
}

// yt-dlp's get_compatible_ext, which compares the codecs without their zeros, such as `av01` as `av1`
const CONTAINER_CODECS = [
  ['mp4', new Set(['av1', 'hevc', 'avc1', 'mp4a', 'ac-4', 'h264', 'aacl', 'ec-3'])],
  ['webm', new Set(['av1', 'vp9', 'vp8', 'opus', 'vrbs', 'vp9x', 'vp8x'])]
]
const COMPATIBLE_EXTENSIONS = [
  new Set(['mp3', 'mp4', 'm4a', 'm4p', 'm4b', 'm4r', 'm4v', 'ismv', 'isma', 'mov']),
  new Set(['webm', 'weba'])
]

function mergedExtension(video, audio) {
  if (audio.length > 1) return 'mkv'
  const streams = [video, ...audio]
  const codecs = streams.map(({ vcodec }, index) => (index === 0 ? vcodec : audio[0].acodec)
    ?.split('.')[0].replaceAll('0', '').toLowerCase())
  const container = CONTAINER_CODECS.find(([, supported]) => codecs.every(codec => supported.has(codec)))
  if (container) return container[0]
  const compatible = streams.every(({ ext }) => ext === video.ext) ||
    COMPATIBLE_EXTENSIONS.some(extensions => streams.every(({ ext }) => extensions.has(ext)))
  return compatible ? video.ext : 'mkv'
}

/** The container yt-dlp picks on its own for a maximum resolution, or '' when the formats don't tell. */
export function selectDownloadContainer(info, options, quality) {
  if (!canPredict(info) || options.mode !== 'video') return ''
  const streams = downloadStreams(info.formats, options, quality)
  if (!streams.video) return ''
  const audio = streams.audio.filter(Boolean)
  let extension = streams.video.ext
  if (audio.length > 0) {
    extension = mergedExtension(streams.video, audio)
    // yt-dlp can't embed covers in WebM files
    if (extension === 'webm' && options.embedThumbnail && info.thumbnail) extension = 'mkv'
  }
  return extension === 'webm' ? 'WebM' : extension.toUpperCase()
}

const VIDEO_CODEC_NAMES = [
  [/^av0?1/i, 'AV1'], [/^vp0?9/i, 'VP9'], [/^(?:[hx]265|he?vc?)/i, 'H.265'],
  [/^(?:[hx]264|avc)/i, 'H.264'], [/^vp0?8/i, 'VP8']
]

/** Describes a video stream like YouTube's quality labels, e.g. 1080p60 HDR · VP9. */
export function describeVideoFormat(format) {
  const { width, height, fps, dynamicRange, vcodec } = format
  // YouTube names the quality by the 16:9 frame the video fits in, so 3840x1600 is 2160p.
  const lines = Number(format.formatNote?.match(/^(\d{3,4})p/)?.[1]) ||
    (width && height ? Math.max(Math.min(width, height), Math.round(Math.max(width, height) * 9 / 16)) : null)
  const quality = lines
    ? [`${lines}p${fps > 30 ? Math.round(fps) : ''}`, dynamicRange && dynamicRange !== 'SDR' ? 'HDR' : ''].filter(Boolean).join(' ')
    : ''
  const codec = VIDEO_CODEC_NAMES.find(([pattern]) => pattern.test(vcodec ?? ''))?.[1] ?? ''
  return { quality, codec }
}

/**
 * A video's audio tracks by language, with the one yt-dlp picks by default first.
 * YouTube names each track in the format note, e.g. `German (Germany) original (default), medium`.
 * @returns {{ language: string, kind: 'original' | 'dubbed' | 'descriptive' | '' }[]}
 */
export function listDownloadAudioTracks(info) {
  if (!canPredict(info)) return []
  // Formats arrive worst to best, so the last one of each language is the one yt-dlp picks.
  const formats = new Map()
  let defaultFormat = null
  for (const format of info.formats) {
    // Downloads only select tracks by the languages they accept
    if (format.vcodec !== 'none' || !hasAudio(format) || !AUDIO_LANGUAGE_REGEX.test(format.language ?? '')) continue
    formats.set(format.language, format)
    defaultFormat = format
  }
  return [...formats.entries()]
    .sort(([, a], [, b]) => Number(b === defaultFormat) - Number(a === defaultFormat))
    .map(([language, format]) => {
      const note = format.formatNote ?? ''
      const kind = /\boriginal\b/i.test(note)
        ? 'original'
        : /-desc$/i.test(language) || /\bdescriptive\b/i.test(note)
          ? 'descriptive'
          : /\bdubbed\b/i.test(note) ? 'dubbed' : ''
      return { language, kind }
    })
}

/**
 * The time range to estimate the size of chapters with, which only depends on how long they are
 * together. It is empty, which gives no estimate, when the media's stated length can't be right.
 * @param {{ start: number, end: number }[]} chapters
 * @param {number | null | undefined} duration
 */
export function chaptersSizeRange(chapters, duration) {
  const length = duration ?? Infinity
  const seconds = chapters.some(({ start }) => start >= length)
    ? 0
    : chapters.reduce((total, { start, end }) => total + Math.min(end, length) - start, 0)
  return { startTime: '0:00', endTime: formatDownloadTimestamp(seconds) }
}

/** Estimate the final media size, never the temporary space needed for processing. */
export function estimateDownloadSize(info, options, choice) {
  if (!canPredict(info) || options.mode === 'subtitles') return null

  const seconds = expectedDownloadDuration(options, info.duration)
  if ((options.startTime || options.endTime) && (!info.duration || !seconds)) return null
  if (options.mode === 'audio') {
    const audio = languageAudio(info.formats, options.audioLanguages?.slice(0, 1))?.[0] ??
      info.formats.findLast(format => format.vcodec === 'none' && hasAudio(format))
    return audioBytes(audio ?? info.formats.findLast(hasAudio), choice, info.duration, seconds)
  }

  const { video, audio } = downloadStreams(info.formats, options, choice)
  const videoSize = streamBytes(video, info.duration, seconds)
  if (videoSize === null) return null
  const audioSizes = audio.map(format => streamBytes(format, info.duration, seconds))
  return audioSizes.includes(null) ? null : audioSizes.reduce((total, size) => total + size, videoSize)
}
