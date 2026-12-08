// @ts-check
import { postGql } from '../../../twitchAccount.js'

/**
 * @typedef {import('../../../twitchAccount.js').Fetcher} Fetcher
 * @typedef {{ title: string, src: string, srcset: string }} TwitchBadge
 * Badges by `setID/version`, as chat names them.
 * @typedef {Map<string, TwitchBadge>} TwitchBadgeMap
 */

const BADGE_FIELDS = 'setID version title imageURL(size: NORMAL)'
const GLOBAL_BADGES_QUERY = `query { badges { ${BADGE_FIELDS} } }`
const CHANNEL_BADGES_QUERY = `query($id: ID!) { user(id: $id) { broadcastBadges { ${BADGE_FIELDS} } } }`
const BADGE_KEY = /^[\w-]+\/[\w-]+$/
const CACHE_MS = 60 * 60 * 1000

/**
 * @param {any} badge a badge of Twitch's API
 * @returns {string | null} its key, null when it names no badge
 */
function getBadgeKey(badge) {
  const key = typeof badge?.setID === 'string' && typeof badge.version === 'string' ? `${badge.setID}/${badge.version}` : ''
  return BADGE_KEY.test(key) ? key : null
}

/**
 * The badges a chat message names, in Twitch's order.
 * @param {string | undefined} tag the `badges` tag of a chat message, like `moderator/1,subscriber/12`
 * @returns {string[]}
 */
export function parseTwitchBadgesTag(tag) {
  return (tag ?? '').split(',').filter(key => BADGE_KEY.test(key))
}

/**
 * @param {unknown} badges the `userBadges` of a chat replay message
 * @returns {string[]}
 */
export function getTwitchReplayBadges(badges) {
  if (!Array.isArray(badges)) return []
  return badges.flatMap(badge => getBadgeKey(badge) ?? [])
}

/**
 * @param {unknown} badges
 * @returns {TwitchBadgeMap}
 */
export function parseTwitchBadges(badges) {
  /** @type {TwitchBadgeMap} */
  const parsed = new Map()
  if (!Array.isArray(badges)) return parsed
  for (const badge of badges) {
    const key = getBadgeKey(badge)
    // Only Twitch's own images load, in the sizes Twitch offers.
    const image = /^https:\/\/static-cdn\.jtvnw\.net\/badges\/v1\/([\da-f-]{1,64})\/1$/.exec(badge?.imageURL ?? '')
    if (key === null || !image) continue
    const base = `https://static-cdn.jtvnw.net/badges/v1/${image[1]}`
    parsed.set(key, { title: String(badge.title ?? ''), src: `${base}/1`, srcset: `${base}/2 2x, ${base}/3 4x` })
  }
  return parsed
}

/** @type {{ time: number, badges: Promise<TwitchBadgeMap> } | null} */
let globalBadges = null
/**
 * The channels' own badges, of the channel in use and those that share its chat
 * @type {Map<string, { time: number, badges: Promise<TwitchBadgeMap> }>}
 */
const channelBadges = new Map()

/**
 * @param {Fetcher} fetcher
 * @param {string} query
 * @param {Record<string, string>} variables
 * @param {(data: any) => unknown} select
 */
async function fetchBadges(fetcher, query, variables, select) {
  const body = await postGql(fetcher, null, query, variables)
  if (body?.errors?.length || !body?.data) throw new Error('Twitch returned no badges')
  return parseTwitchBadges(select(body.data))
}

/**
 * Twitch's badges, with the channel's own subscriber and Bits badges in place
 * of the global ones.
 * @param {Fetcher} fetcher
 * @param {string | null} channelId the channel's Twitch user ID, null while it is unknown
 * @returns {Promise<TwitchBadgeMap>}
 */
export async function loadTwitchBadges(fetcher, channelId) {
  const now = Date.now()
  if (!globalBadges || now - globalBadges.time >= CACHE_MS) {
    const badges = fetchBadges(fetcher, GLOBAL_BADGES_QUERY, {}, data => data.badges)
    const entry = { time: now, badges }
    globalBadges = entry
    // A failed request is tried again the next time chat opens.
    badges.catch(() => { if (globalBadges === entry) globalBadges = null })
  }
  const id = channelId !== null && /^\d{1,20}$/.test(channelId) ? channelId : null
  // Expired badges go, so visiting many channels doesn't keep them all.
  for (const [cachedId, cached] of channelBadges) {
    if (now - cached.time >= CACHE_MS) channelBadges.delete(cachedId)
  }
  let entry = id === null ? undefined : channelBadges.get(id)
  if (id !== null && !entry) {
    const badges = fetchBadges(fetcher, CHANNEL_BADGES_QUERY, { id }, data => data.user?.broadcastBadges)
    const added = { time: now, badges }
    entry = added
    channelBadges.set(id, added)
    badges.catch(() => { if (channelBadges.get(id) === added) channelBadges.delete(id) })
  }
  const channel = !entry
    ? Promise.resolve(new Map())
    : entry.badges.catch(error => {
        // The global badges still show.
        console.warn('Could not load the Twitch badges of the channel', error)
        return new Map()
      })
  const [globalMap, channelMap] = await Promise.all([globalBadges.badges, channel])
  return new Map([...globalMap, ...channelMap])
}
