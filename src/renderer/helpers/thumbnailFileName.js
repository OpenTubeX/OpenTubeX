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
function truncateFilenameStem(stem) {
  const encoder = new TextEncoder()
  if (encoder.encode(stem).length <= MAX_FILENAME_STEM_BYTES) return stem

  let truncated = ''
  for (const character of stem) {
    if (encoder.encode(truncated + character).length > MAX_FILENAME_STEM_BYTES) break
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

  const fileName = truncateFilenameStem(pieces.map((piece, index) => index % 2 === 1 ? keywords[piece] : piece).join(''))
    // Windows drops trailing dots and spaces
    .replace(/[. ]+$/, '')
  if (fileName === '') {
    throw new Error(t('Settings.Player Settings.Screenshot.Error.Empty File Name'))
  }
  return fileName
}
