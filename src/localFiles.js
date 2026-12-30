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
