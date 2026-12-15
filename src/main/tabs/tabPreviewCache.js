import { createHash, randomUUID } from 'crypto'

// Previews are lossy tolerant screenshots, and JPEG stores them at roughly a
// third of the PNG size, which pays for capturing them at a sharp resolution.
export const TAB_PREVIEW_JPEG_QUALITY = 82
export const TAB_PREVIEW_FILE_EXTENSION = '.jpg'
// `.png` is still accepted so caches written by older versions keep working.
const TAB_PREVIEW_FILE_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:jpg|png)$/i
// Avatars are named after their contents so that every tab of the same channel
// points at one file instead of storing a byte identical copy each. Older caches
// still hold per tab avatars under the random name above, which stay valid.
const TAB_AVATAR_FILE_PATTERN = /^avatar-[0-9a-f]{32}\.jpg$/i
const TAB_AVATAR_HASH_LENGTH = 32
const TAB_PREVIEW_DATA_URL_PATTERN = /^data:image\/(?:jpeg|png);base64,([A-Za-z0-9+/=]+)$/
// Previews are written to a temporary name and renamed into place, so a failed
// write cannot truncate the entry that is already there.
const TAB_PREVIEW_TEMP_SUFFIX = '.tmp'
const TAB_PREVIEW_TEMP_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:jpg|png)\.tmp$/i
const PNG_MAGIC = 0x89504e47

/**
 * @param {unknown} value
 * @returns {string | null} the file name, or null when it is not one of ours
 */
export function normalizeTabPreviewFileName(value) {
  return typeof value === 'string' &&
    (TAB_PREVIEW_FILE_PATTERN.test(value) || TAB_AVATAR_FILE_PATTERN.test(value))
    ? value
    : null
}

/**
 * @returns {string}
 */
export function createTabPreviewFileName() {
  return randomUUID() + TAB_PREVIEW_FILE_EXTENSION
}

/**
 * The name of the cache entry that holds these exact avatar bytes. Tabs of the
 * same channel resolve to the same name and therefore share a single file.
 * @param {Buffer} buffer
 * @returns {string}
 */
export function createTabAvatarFileName(buffer) {
  const hash = createHash('sha256').update(buffer).digest('hex').slice(0, TAB_AVATAR_HASH_LENGTH)
  return `avatar-${hash}${TAB_PREVIEW_FILE_EXTENSION}`
}

/**
 * A scratch name to write to before renaming over the real entry.
 * @returns {string}
 */
export function createTabPreviewTempFileName() {
  return createTabPreviewFileName() + TAB_PREVIEW_TEMP_SUFFIX
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isTabPreviewTempFileName(value) {
  return typeof value === 'string' && TAB_PREVIEW_TEMP_PATTERN.test(value)
}

/**
 * Whether a cached file can be overwritten in place, which is only true when
 * its extension matches what this version writes.
 * @param {string | null} fileName
 * @returns {boolean}
 */
export function isReusableTabPreviewFileName(fileName) {
  return typeof fileName === 'string' && fileName.toLowerCase().endsWith(TAB_PREVIEW_FILE_EXTENSION)
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isTabPreviewDataUrl(value) {
  return typeof value === 'string' && TAB_PREVIEW_DATA_URL_PATTERN.test(value)
}

/**
 * The grayscale filter a preview was captured with: '' for none, otherwise the
 * grayscale scope. Anything else counts as none.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeTabPreviewFilter(value) {
  return typeof value === 'string' && /^\w{0,32}$/.test(value) ? value : ''
}

/**
 * @param {Buffer} buffer
 * @returns {string}
 */
export function tabPreviewBufferToDataUrl(buffer) {
  // Caches can hold PNGs written by older versions, so the type comes from the
  // file's magic bytes rather than from what this version writes.
  const isPng = buffer.length >= 4 && buffer.readUInt32BE(0) === PNG_MAGIC
  return `data:image/${isPng ? 'png' : 'jpeg'};base64,` + buffer.toString('base64')
}

/**
 * Picks the cached previews that no tab refers to any more. Tabs delete their
 * own preview when they close, so these are the ones left behind by a crash or
 * a forced quit, with nothing left to point at them.
 *
 * Scratch files are always stale here: this runs before any window exists, so
 * one can only be left over from a write that never finished.
 *
 * Anything else that is not a preview file name is left alone rather than
 * deleted, so an unrelated file that ends up in the directory survives.
 * @param {Iterable<string>} fileNames directory listing
 * @param {Iterable<unknown>} referencedFileNames names still in use
 * @returns {string[]}
 */
export function selectOrphanedTabPreviews(fileNames, referencedFileNames) {
  const referenced = new Set()
  for (const fileName of referencedFileNames) {
    const normalized = normalizeTabPreviewFileName(fileName)
    if (normalized != null) {
      referenced.add(normalized.toLowerCase())
    }
  }

  return Array.from(fileNames).filter(fileName => (
    isTabPreviewTempFileName(fileName) ||
    (normalizeTabPreviewFileName(fileName) != null && !referenced.has(fileName.toLowerCase()))
  ))
}
