import { expectedDownloadDuration } from '../../ytDlpArguments.js'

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

function selectVideoStreams(formats, quality, videoCodec) {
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

/** Estimate the final media size, never the temporary space needed for processing. */
export function estimateDownloadSize(info, options, choice) {
  if (!info?.formats?.length || info.isLive || info.liveStatus === 'is_upcoming' || options.mode === 'subtitles') return null

  const seconds = expectedDownloadDuration(options, info.duration)
  if ((options.startTime || options.endTime) && (!info.duration || !seconds)) return null
  if (options.mode === 'audio') {
    const audio = info.formats.findLast(format => format.vcodec === 'none' && hasAudio(format))
    return audioBytes(audio ?? info.formats.findLast(hasAudio), choice, info.duration, seconds)
  }

  const { video, audio } = selectVideoStreams(info.formats, choice, options.videoCodec)
  const videoSize = streamBytes(video, info.duration, seconds)
  if (videoSize === null || video.acodec !== 'none') return videoSize
  const audioSize = streamBytes(audio, info.duration, seconds)
  return audioSize === null ? null : videoSize + audioSize
}
