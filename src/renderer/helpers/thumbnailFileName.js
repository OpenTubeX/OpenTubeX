// @ts-check

export const DEFAULT_THUMBNAIL_FILENAME_PATTERN = '%c - %v [%i]'

// Characters that no common file system allows, replaced with their full-width forms
const FORBIDDEN_FILENAME_CHARACTERS = {
  '<': '＜',
  '>': '＞',
  ':': '：',
  '"': '＂',
  '/': '／',
  '\\': '＼',
  '|': '｜',
  '?': '？',
  '*': '＊'
}
const FORBIDDEN_FILENAME_CHARACTER = /[<>:"/\\|?*]/
// Windows reserves these device names, also before an extension, such as `CON.jpg`
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[\d¹²³]|lpt[\d¹²³])(?= *(?:\.|$))/i
// File systems allow 255 bytes per name; this leaves room for a duplicate suffix and the extension.
const MAX_FILENAME_STEM_BYTES = 200

/**
 * @param {string | undefined} value
 */
function sanitizeFilenameValue(value) {
  return String(value ?? '')
    // eslint-disable-next-line no-control-regex
    .replaceAll(/[\u0000-\u001f\u007f]/g, '')
    .replaceAll(new RegExp(FORBIDDEN_FILENAME_CHARACTER, 'g'), character => FORBIDDEN_FILENAME_CHARACTERS[character])
    .trim()
}

/**
 * @param {string} stem
 */
function truncateFilenameStem(stem, limit = MAX_FILENAME_STEM_BYTES) {
  const encoder = new TextEncoder()
  if (encoder.encode(stem).length <= limit) return stem

  let truncated = ''
  for (const character of stem) {
    if (encoder.encode(truncated + character).length > limit) break
    truncated += character
  }
  return truncated
}

/**
 * Builds a thumbnail's file name, without its extension, from a pattern.
 * @param {string} pattern
 * @param {{ date: Date, videoId: string, title?: string, channelName?: string }} video
 * @param {(key: string) => string} t translates the error messages
 * @returns {string}
 */
export function parseThumbnailFileName(pattern, { date, videoId, title, channelName }, t) {
  const pad = (number, length = 2) => String(number).padStart(length, '0')
  const keywords = {
    '%Y': String(date.getFullYear()),
    '%M': pad(date.getMonth() + 1),
    '%D': pad(date.getDate()),
    '%H': pad(date.getHours()),
    '%N': pad(date.getMinutes()),
    '%S': pad(date.getSeconds()),
    '%i': videoId,
    '%c': sanitizeFilenameValue(channelName),
    '%v': sanitizeFilenameValue(title)
  }
  const pieces = pattern.split(/(%[YMDHNSicv])/)

  if (pieces.some((piece, index) => index % 2 === 0 && FORBIDDEN_FILENAME_CHARACTER.test(piece))) {
    throw new Error(t('Settings.Player Settings.Screenshot.Error.Forbidden Characters'))
  }

  // Windows drops trailing dots and spaces
  const trim = (/** @type {string} */ stem) => stem.replace(/[. ]+$/, '')
  let fileName = trim(truncateFilenameStem(pieces.map((piece, index) => index % 2 === 1 ? keywords[piece] : piece).join('')))
  // Checked on the final name, and with room for the underscore
  if (WINDOWS_RESERVED_NAME.test(fileName)) {
    fileName = trim(truncateFilenameStem(fileName, MAX_FILENAME_STEM_BYTES - 1)).replace(WINDOWS_RESERVED_NAME, '$1_')
  }
  if (fileName === '') {
    throw new Error(t('Settings.Player Settings.Screenshot.Error.Empty File Name'))
  }
  return fileName
}

// The renderer's automatic saves, the desktop main process and the Android
// worker (AutomaticThumbnails.java) use the helpers below, so the closed-app
// refreshes save the same files.

export const THUMBNAIL_IMAGE_EXTENSIONS = Object.freeze({
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/png': 'png',
  'image/apng': 'apng',
  'image/avif': 'avif',
  'image/gif': 'gif'
})

/** YouTube answers a missing thumbnail size with an image of this size. */
export const MISSING_THUMBNAIL_SIZE = Object.freeze({ width: 120, height: 90 })

/**
 * The sizes of a video's thumbnail to try in order, largest first.
 * @param {string} baseUrl `https://i.ytimg.com` or the Invidious instance
 * @param {string} videoId
 * @returns {string[]}
 */
export function getThumbnailUrls(baseUrl, videoId) {
  return ['maxresdefault', 'sddefault', 'hqdefault', 'mqdefault'].map(name => `${baseUrl}/vi/${videoId}/${name}.jpg`)
}

/**
 * Feeds choose the address, so only extensions of images are taken from it, not
 * ones the system would run.
 * @param {string} mimeType
 * @param {string} url
 * @returns {string}
 */
export function getThumbnailExtension(mimeType, url) {
  return THUMBNAIL_IMAGE_EXTENSIONS[mimeType] ?? new URL(url).pathname.match(/\.(avif|bmp|gif|ico|jpe?g|png|webp)$/i)?.[1].toLowerCase() ?? 'jpg'
}

/**
 * The date a thumbnail's file name shows: the upload date when it is known,
 * otherwise the time it was saved.
 * @param {unknown} published in milliseconds
 * @param {number} [now]
 * @returns {Date}
 */
export function getThumbnailFileDate(published, now = Date.now()) {
  const time = Number(published)
  return new Date(Number.isFinite(time) && time > 0 && time <= now ? time : now)
}
