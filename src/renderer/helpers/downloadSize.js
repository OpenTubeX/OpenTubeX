import { expectedDownloadDuration } from '../../ytDlpArguments.js'

// yt-dlp's FormatSorter ranks VP9 profile 2 separately from ordinary VP9.
const VIDEO_CODEC_ORDER = [
  /^av0?1/i, /^vp0?9\.0?2/i, /^vp0?9/i, /^(?:[hx]265|he?vc?)/i,
  /^(?:[hx]264|avc)/i, /^vp0?8/i, /^(?:mp4v|h263)/i, /^theora/i
]

function codecRank(codec) {
  const index = VIDEO_CODEC_ORDER.findIndex(pattern => pattern.test(codec))
  return index < 0 ? 0 : VIDEO_CODEC_ORDER.length - index
}

// For each -S field, yt-dlp prefers the highest value up to the limit,
// then the lowest one above it. Unspecified fields keep the original order.
function cappedRank(value, limit) {
  if (!limit) return 0
  return value <= limit ? value : -value
}

function selectVideo(formats, quality, videoCodec) {
  const resolutionLimit = Number(quality)
  const codecLimit = videoCodec ? codecRank(videoCodec) : 0
  let best = null
  let bestResolution = -Infinity
  let bestCodec = -Infinity
  for (const format of formats) {
    if (!format.vcodec || format.vcodec === 'none') continue
    const resolution = Math.min(format.width || Infinity, format.height || Infinity)
    if (!Number.isFinite(resolution) || resolution <= 0) continue
    const resolutionRank = cappedRank(resolution, resolutionLimit)
    const codec = codecLimit ? cappedRank(codecRank(format.vcodec), codecLimit) : 0
    // Formats arrive worst to best, so take the last match on a tie.
    if (resolutionRank > bestResolution || (resolutionRank === bestResolution && codec >= bestCodec)) {
      best = format
      bestResolution = resolutionRank
      bestCodec = codec
    }
  }
  return best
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
  const hasAudio = format => format.acodec && format.acodec !== 'none'
  const audio = info.formats.findLast(format => format.vcodec === 'none' && hasAudio(format))
  if (options.mode === 'audio') {
    return audioBytes(audio ?? info.formats.findLast(hasAudio), choice, info.duration, seconds)
  }

  const video = selectVideo(info.formats, choice, options.videoCodec)
  const videoSize = streamBytes(video, info.duration, seconds)
  if (videoSize === null || video.acodec !== 'none') return videoSize
  const audioSize = streamBytes(audio, info.duration, seconds)
  return audioSize === null ? null : videoSize + audioSize
}
