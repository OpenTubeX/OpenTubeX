const MAX_STORYBOARD_CUES = 50000

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function finitePositiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

/**
 * @param {number} seconds
 */
function formatVttTimestamp(seconds) {
  const totalMilliseconds = Math.round(seconds * 1000)
  const hours = Math.floor(totalMilliseconds / 3_600_000)
  const minutes = Math.floor((totalMilliseconds % 3_600_000) / 60_000)
  const remainingSeconds = Math.floor((totalMilliseconds % 60_000) / 1000)
  const milliseconds = totalMilliseconds % 1000

  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${remainingSeconds.toString().padStart(2, '0')}.${milliseconds.toString().padStart(3, '0')}`
}

// Seconds between the frames of YouTube's storyboards, by the length of the video
const YOUTUBE_INTERVALS = [1, 2, 5, 10]

/**
 * yt-dlp and yattee-server divide the duration by the number of frames. YouTube
 * takes a frame at every whole interval and one more at the end, so the frames
 * would drift from the video by up to a whole interval.
 * @param {string} url
 * @param {number} frameCount
 * @param {number | null} duration
 * @returns {number | undefined} the interval in seconds, if this is a YouTube storyboard
 */
export function getYouTubeStoryboardInterval(url, frameCount, duration) {
  if (duration === null || !url.startsWith('https://i.ytimg.com/')) return undefined
  // The duration is rounded to seconds, which can change the count by one.
  return YOUTUBE_INTERVALS.find(interval => Math.abs(Math.ceil(duration / interval) + 1 - frameCount) <= 1)
}

/**
 * Converts yt-dlp's image-grid fragments into the WebVTT thumbnail track Shaka expects.
 * @param {unknown[]} formats
 * @param {number | null} videoDuration
 * @returns {string | null}
 */
export function buildYtDlpStoryboardVtt(formats, videoDuration) {
  const storyboards = formats.flatMap((format) => {
    if (format === null || typeof format !== 'object' || format.protocol !== 'mhtml') return []

    const width = finitePositiveNumber(format.width)
    const height = finitePositiveNumber(format.height)
    const fps = finitePositiveNumber(format.fps)
    const rows = finitePositiveNumber(format.rows)
    const columns = finitePositiveNumber(format.columns)
    if (width === null || height === null || fps === null || rows === null || columns === null || !Array.isArray(format.fragments)) {
      return []
    }

    const fragments = format.fragments.flatMap((fragment) => {
      if (fragment === null || typeof fragment !== 'object') {
        return []
      }

      // A line break or `-->` in the URL would start a new cue in the generated WebVTT.
      // Such fragments keep their time span, so later thumbnails stay in place.
      const url = typeof fragment.url === 'string' && /^https?:\/\/\S+$/.test(fragment.url) && !fragment.url.includes('-->')
        ? fragment.url
        : null
      return [{
        url,
        duration: finitePositiveNumber(fragment.duration)
      }]
    })

    return fragments.every(fragment => fragment.url === null)
      ? []
      : [{ width, height, fps, rows: Math.floor(rows), columns: Math.floor(columns), fragments }]
  })

  const storyboard = storyboards.sort((left, right) =>
    (right.width * right.height) - (left.width * left.height)
  )[0]
  if (storyboard === undefined) return null

  const nominalInterval = 1 / storyboard.fps
  const cellsPerFragment = storyboard.rows * storyboard.columns
  const duration = finitePositiveNumber(videoDuration)
  const durationLimit = duration ?? Number.POSITIVE_INFINITY
  const url = storyboard.fragments.find(fragment => fragment.url !== null).url
  const interval = getYouTubeStoryboardInterval(url, Math.round(storyboard.fps * duration), duration) ?? nominalInterval
  let currentTime = 0
  let generatedCueCount = 0
  let vtt = 'WEBVTT\n\n'

  for (const fragment of storyboard.fragments) {
    if (generatedCueCount >= MAX_STORYBOARD_CUES) break

    const fragmentDuration = fragment.duration ?? cellsPerFragment * nominalInterval
    const cueCount = Math.min(cellsPerFragment, Math.ceil((fragmentDuration / nominalInterval) - 1e-6))
    if (fragment.url === null) {
      // skip the time span in one step, as its cells add no cues
      currentTime = Math.min(currentTime + cueCount * interval, durationLimit)
      continue
    }

    for (
      let index = 0;
      index < cueCount && currentTime < durationLimit && generatedCueCount < MAX_STORYBOARD_CUES;
      index++
    ) {
      const endTime = Math.min(currentTime + interval, durationLimit)
      const x = (index % storyboard.columns) * storyboard.width
      const y = Math.floor(index / storyboard.columns) * storyboard.height

      vtt += `${formatVttTimestamp(currentTime)} --> ${formatVttTimestamp(endTime)}\n`
      vtt += `${fragment.url}#xywh=${x},${y},${storyboard.width},${storyboard.height}\n\n`
      currentTime = endTime
      generatedCueCount++
    }
  }

  return generatedCueCount > 0 ? vtt : null
}
