import { DOWNLOADED_MEDIA_MIME_TYPES } from '../../constants.js'
import { withTimeoutFallback } from '../../sharedUtils.js'
import { isPlayableDownloadFile } from './downloadPlayback.js'
import { openTwitchChatFile } from './twitchChatFile.js'

/**
 * Twitch VODs that the user saved with other tools and adds to the downloads
 * together with their chat.
 *
 * @typedef {{ token: string, name: string, url: string }} PickedFile the token names the file to the app's native side
 * @typedef {{ duration: number | null, width: number, height: number }} LocalMediaInfo
 *
 * @typedef {object} LocalTwitchVod
 * @property {string} media the token of its video or audio file
 * @property {string} chat the token of its chat file
 * @property {string} videoId
 * @property {string} title
 * @property {string} author
 * @property {boolean} audioOnly
 * @property {number} duration 0 when unknown
 * @property {number} width
 * @property {number} height
 * @property {string} startTime where in the VOD the file starts, empty for the whole VOD
 * @property {string} endTime
 */

const MEDIA_TIMEOUT_MS = 20_000
/** Other tools cut videos at the segments of the stream, which last some seconds */
const CUT_TOLERANCE_SECONDS = 30

/**
 * Reads the length and size of a media file, which also tells whether the app can play it.
 * @param {PickedFile} file
 * @returns {Promise<LocalMediaInfo>}
 */
export async function readLocalMedia({ name, url }) {
  // Downloads play by the extension of their file
  const extension = name.split('.').at(-1).toLowerCase()
  if (!Object.hasOwn(DOWNLOADED_MEDIA_MIME_TYPES, extension) || !isPlayableDownloadFile({ extension })) {
    throw new Error('The file is not a video')
  }
  const video = document.createElement('video')
  video.preload = 'metadata'
  video.muted = true
  const loaded = new Promise((resolve, reject) => {
    video.onloadedmetadata = () => resolve({
      duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null,
      width: video.videoWidth,
      height: video.videoHeight
    })
    video.onerror = () => reject(new Error(video.error?.message || 'The file can not be played'))
  })
  video.src = url
  return await withTimeoutFallback(loaded, MEDIA_TIMEOUT_MS, null).then(info => {
    if (info === null) throw new Error('The file did not load')
    return info
  }).finally(() => {
    video.onloadedmetadata = null
    video.onerror = null
    video.removeAttribute('src')
    video.load()
  })
}

/**
 * Reads what a chat file says about its VOD.
 * @param {PickedFile} file
 * @returns {Promise<import('./twitchChatFileFormat.js').ChatVideo>}
 */
export async function readLocalChat({ url }) {
  const chat = await openTwitchChatFile(url)
  chat.close()
  if (chat.video.id === null) throw new Error('The chat file names no Twitch video')
  return chat.video
}

/** @param {number} seconds */
function toDownloadTime(seconds) {
  const milliseconds = Math.round(seconds * 1000)
  const whole = Math.floor(milliseconds / 1000)
  const pad = value => String(value).padStart(2, '0')
  const fraction = milliseconds % 1000
  return `${Math.floor(whole / 3600)}:${pad(Math.floor(whole / 60) % 60)}:${pad(whole % 60)}${fraction > 0 ? `.${String(fraction).padStart(3, '0')}` : ''}`
}

/**
 * The part of the VOD that a file has, such as a clip, whose chat file starts
 * at the same second. A chat that was cut on its own belongs to a longer file,
 * which the whole VOD's length tells apart when only a few seconds were cut.
 * @param {import('./twitchChatFileFormat.js').ChatVideo} video
 * @param {number | null} duration the media file's
 */
export function getLocalVodSection(video, duration) {
  const span = video.end === null ? null : video.end - video.start
  // The chat of a clip ends after the length, which is the clip's own
  const whole = duration !== null && span !== null && video.length !== null && video.length >= video.end - 1 &&
    Math.abs(duration - video.length) < Math.abs(duration - span)
  if (video.start > 0 && !whole && (duration === null || span === null || duration <= span + CUT_TOLERANCE_SECONDS)) {
    return { startTime: toDownloadTime(video.start), endTime: video.end === null ? '' : toDownloadTime(video.end) }
  }
  const cut = video.length !== null && duration !== null && duration < video.length - CUT_TOLERANCE_SECONDS
  return { startTime: '', endTime: cut ? toDownloadTime(duration) : '' }
}

/**
 * @param {{ media: PickedFile, mediaInfo: LocalMediaInfo, chat: PickedFile, video: import('./twitchChatFileFormat.js').ChatVideo }} files
 * @returns {LocalTwitchVod}
 */
export function describeLocalTwitchVod({ media, mediaInfo, chat, video }) {
  return {
    media: media.token,
    chat: chat.token,
    videoId: video.id,
    title: video.title ?? media.name.replace(/\.[^.]+$/, ''),
    author: video.channelName ?? video.channelLogin ?? '',
    audioOnly: mediaInfo.width === 0,
    duration: mediaInfo.duration ?? 0,
    width: mediaInfo.width,
    height: mediaInfo.height,
    ...getLocalVodSection(video, mediaInfo.duration)
  }
}
