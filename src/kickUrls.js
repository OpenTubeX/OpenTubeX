// @ts-check
import { siteUrl } from './platforms/normalize.js'

/**
 * Kick's addresses and IDs, which the main process and the renderer check the
 * same way. Slugs name Kick's channels in their addresses and its API.
 */

const KICK_HOSTS = ['kick.com', 'www.kick.com', 'm.kick.com']
const KICK_SLUG_PATTERN = /^[\w-]{1,60}$/
export const KICK_STREAM_ID_PATTERN = /^\d{1,20}$/

/** First path segments of Kick pages that aren't channels */
const RESERVED_PATHS = new Set([
  'about', 'api', 'auth', 'browse', 'careers', 'categories', 'category', 'clips', 'community-guidelines', 'cookies-policy',
  'creator', 'dashboard', 'dmca-policy', 'download', 'downloads', 'drops', 'embed', 'following', 'help', 'login', 'messages',
  'notifications', 'partners', 'popout', 'privacy-policy', 'register', 'search', 'settings', 'signup', 'subscriptions',
  'terms-of-service', 'transactions', 'video', 'videos'
])
/** The pages of a channel besides its main one */
const CHANNEL_SUBPAGES = new Set(['about', 'clips', 'videos'])

/**
 * @param {unknown} value
 * @returns {value is string} whether it is a slug the way Kick writes it, in lowercase
 */
export function isKickSlug(value) {
  return typeof value === 'string' && KICK_SLUG_PATTERN.test(value) && value === value.toLowerCase() && !RESERVED_PATHS.has(value)
}

/**
 * @param {unknown} input
 * @returns {boolean} whether it is the address of a page on Kick
 */
export function isKickUrl(input) {
  return siteUrl(input, KICK_HOSTS) !== null
}

/**
 * The slug of the channel a page belongs to, for the channel's own pages and
 * not for its videos and clips.
 * @param {unknown} input
 * @returns {string | null}
 */
export function parseKickChannelSlug(input) {
  const url = siteUrl(input, KICK_HOSTS)
  // Links to clips can name them in the query of the channel's page
  if (!url || url.searchParams.has('clip')) return null
  const [slug = '', subpage, ...rest] = url.pathname.toLowerCase().split('/').filter(Boolean)
  return isKickSlug(slug) && rest.length === 0 && (subpage === undefined || CHANNEL_SUBPAGES.has(subpage)) ? slug : null
}

/**
 * @param {string} slug
 */
export function getKickChannelUrl(slug) {
  return `https://kick.com/${slug}`
}
