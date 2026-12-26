// @ts-check

/**
 * Helpers that read the values of platform responses and the addresses users
 * enter, which every platform module validates the same way.
 *
 * @import { PlatformChannel, PlatformItem, PlatformPage, PlatformPlaylist, PlatformResult } from './types.js'
 */

const NAMED_ENTITIES = /** @type {Record<string, string>} */ ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' })

/**
 * @param {unknown} value
 * @returns {string} the trimmed string, or empty for other values
 */
export function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * @param {unknown} value
 * @returns {number | undefined} the value if it is a finite number that isn't negative
 */
export function count(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/**
 * @param {unknown} value a date string, such as an ISO 8601 one
 * @returns {number | null} ms since 1970
 */
export function dateTimestamp(value) {
  const time = typeof value === 'string' ? Date.parse(value) : Number.NaN
  return Number.isNaN(time) ? null : time
}

/**
 * @param {unknown} value seconds since 1970
 * @returns {number | null} ms since 1970
 */
export function unixTimestamp(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value * 1000 : null
}

/**
 * @returns {PlatformPage}
 */
export function emptyPage() {
  return { results: [], continuation: null }
}

/**
 * @param {PlatformItem | null} item
 * @returns {PlatformResult[]} the item as a result, or none without it
 */
export function itemResults(item) {
  return item ? [{ kind: 'item', item }] : []
}

/**
 * @param {PlatformChannel | null} channel
 * @returns {PlatformResult[]}
 */
export function channelResults(channel) {
  return channel ? [{ kind: 'channel', channel }] : []
}

/**
 * @param {PlatformPlaylist | null} playlist
 * @returns {PlatformResult[]}
 */
export function playlistResults(playlist) {
  return playlist ? [{ kind: 'playlist', playlist }] : []
}

/**
 * Images and pages that platforms link to. Credentials in them would reach
 * other sites, so such addresses are left out like other invalid ones.
 * @param {unknown} value
 * @returns {string} the normalized address, or empty for other values
 */
export function httpsUrl(value) {
  if (typeof value !== 'string') return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''
  } catch {
    return ''
  }
}

/**
 * A page of a platform's site that a user entered. Other ports and addresses
 * with credentials aren't the platform's pages.
 * @param {unknown} input
 * @param {readonly string[] | ((hostname: string) => unknown)} hosts the site's hostnames in lowercase, or whether a hostname is one of them
 * @param {{ bareHost?: boolean }} [options] `bareHost` also takes addresses without a scheme, such as `example.com/name`
 * @returns {URL | null}
 */
export function siteUrl(input, hosts, { bareHost = false } = {}) {
  if (typeof input !== 'string') return null
  const value = input.trim()
  try {
    const url = new URL(bareHost && !/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? `https://${value}` : value)
    const isSiteHost = typeof hosts === 'function' ? hosts(url.hostname) : hosts.includes(url.hostname)
    return ['https:', 'http:'].includes(url.protocol) && !url.port && !url.username && !url.password && isSiteHost
      ? url
      : null
  } catch {
    return null
  }
}

/**
 * Decodes the character references of HTML text. Text that only looks like
 * one, such as a lone `&`, stays as it is.
 * @param {string} value
 */
export function decodeEntities(value) {
  return value.replaceAll(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,6}));/gi, (entity, decimal, hex, name) => {
    if (name) return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : entity
    const code = decimal ? Number(decimal) : Number.parseInt(hex, 16)
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : entity
  })
}

/**
 * Removes the matches of `pattern` until none is left, since removing one can
 * join the parts of another, as with `<scr<script>ipt>`.
 * @param {string} value
 * @param {RegExp} pattern a global pattern
 */
export function removeAll(value, pattern) {
  let content = value
  for (let previous; content !== previous;) {
    previous = content
    content = content.replaceAll(pattern, '')
  }
  return content
}

/**
 * Sorts items newest first, in place, the undated ones last.
 * @template {{ published: number | null }} T
 * @param {T[]} items
 * @returns {T[]}
 */
export function sortNewestFirst(items) {
  return items.sort((a, b) => (b.published ?? -Infinity) - (a.published ?? -Infinity))
}
