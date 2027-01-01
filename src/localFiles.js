// @ts-check
import { DOWNLOADED_MEDIA_MIME_TYPES } from './constants.js'

/**
 * Files of this device that the user opens in the app. Their pages name them
 * by a random ID, `local:<id>`, so no path reaches the renderer, a tab or
 * another device.
 */

const ADDRESS_PREFIX = 'local:'

/** Media files that the app plays */
export const LOCAL_MEDIA_MIME_TYPES = {
  ...DOWNLOADED_MEDIA_MIME_TYPES,
  m4b: 'audio/mp4',
  mka: 'audio/x-matroska',
  oga: 'audio/ogg',
  ogv: 'video/ogg',
  weba: 'audio/webm',
}

/** Media files that no engine of the app plays. They open to say so, and to offer the external player. */
const UNPLAYABLE_MEDIA_EXTENSIONS = ['asf', 'avi', 'flv', 'm2ts', 'mpeg', 'mpg', 'mts', 'rm', 'rmvb', 'ts', 'vob', 'wma', 'wmv']

export const LOCAL_MEDIA_EXTENSIONS = [...Object.keys(LOCAL_MEDIA_MIME_TYPES), ...UNPLAYABLE_MEDIA_EXTENSIONS]

/** Subtitle files, which show with the media file that they lie beside or were opened with */
export const LOCAL_SUBTITLE_EXTENSIONS = ['srt', 'vtt', 'ass', 'ssa']

/** @param {string} name */
function getExtension(name) {
  return /\.([^./\\]+)$/.exec(name)?.[1].toLowerCase() ?? ''
}

/** @param {string} name */
export function getLocalMediaMimeType(name) {
  const extension = getExtension(name)
  return Object.hasOwn(LOCAL_MEDIA_MIME_TYPES, extension) ? LOCAL_MEDIA_MIME_TYPES[/** @type {keyof typeof LOCAL_MEDIA_MIME_TYPES} */ (extension)] : null
}

/** @param {string} name */
export function isLocalMediaFileName(name) {
  return LOCAL_MEDIA_EXTENSIONS.includes(getExtension(name))
}

/** @param {string} name */
export function isLocalSubtitleFileName(name) {
  return LOCAL_SUBTITLE_EXTENSIONS.includes(getExtension(name))
}

/**
 * Whether an opened folder leaves out a file or folder, such as the `._` files
 * that macOS adds on other drives, which are named like media, and the trash.
 * @param {string} name
 */
export function isHiddenFileName(name) {
  return name.startsWith('.') || name.toUpperCase() === '$RECYCLE.BIN'
}

/**
 * What a subtitle file adds to the name of its media file, such as `en.forced`
 * for `Film.en.forced.srt` beside `Film.mkv`.
 * @param {string} mediaName
 * @param {string} subtitleName
 * @returns {string | null} null for the subtitles of another file
 */
export function getSubtitleSuffix(mediaName, subtitleName) {
  if (!isLocalSubtitleFileName(subtitleName)) return null
  const media = mediaName.replace(/\.[^.]+$/, '')
  const subtitle = subtitleName.replace(/\.[^.]+$/, '')
  // Lowercase letters can be longer, such as those of İ
  if (subtitle.slice(0, media.length).toLowerCase() !== media.toLowerCase()) return null
  return subtitle.length === media.length ? '' : subtitle[media.length] === '.' ? subtitle.slice(media.length + 1) : null
}

/** @param {string} id */
export function getLocalFileAddress(id) {
  return ADDRESS_PREFIX + id
}

/**
 * @param {unknown} address
 * @returns {string | null} the ID of the file, null for anything but a local file
 */
export function getLocalFileId(address) {
  return typeof address === 'string' ? /^local:([\w-]{1,64})$/.exec(address)?.[1] ?? null : null
}

/**
 * Files in the order a file manager lists them, episode 2 before episode 10.
 * @type {(a: string, b: string) => number}
 */
export const compareFileNames = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare

/**
 * A page as other devices may get it, without what names a file of this device.
 * @param {string} route a full path of the app
 * @returns {string | null} null for a page that plays a local file
 */
export function getShareableRoute(route) {
  const url = URL.parse(route, 'https://opentubex.invalid')
  if (!url) return route
  if (url.pathname === '/external-media' && getLocalFileId(url.searchParams.get('url')) !== null) return null
  if (!url.searchParams.has('downloadId') && !url.searchParams.has('downloadFilePath')) return route
  url.searchParams.delete('downloadId')
  url.searchParams.delete('downloadFilePath')
  return `${url.pathname}${url.search}${url.hash}`
}
