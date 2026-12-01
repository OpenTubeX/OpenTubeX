// @ts-check
import { postGql } from './twitchAccount.js'

/**
 * @typedef {import('./twitchAccount.js').Fetcher} Fetcher
 * @typedef {{ id: string, name: string, animated: boolean }} TwitchEmote
 * @typedef {TwitchEmote & { type: 'subscription', tier: 1 | 2 | 3, usable: boolean }} TwitchSubscriptionEmote
 * @typedef {TwitchEmote & { type: 'follower', tier: null, usable: boolean }} TwitchFollowerEmote
 * @typedef {TwitchSubscriptionEmote | TwitchFollowerEmote} TwitchChannelEmote
 * `usable` says whether the account can send it, and is false when signed out.
 * @typedef {{ ownerId: string | null, ownerName: string, emotes: TwitchEmote[] }} TwitchEmoteGroup
 * The emotes of one channel, or Twitch's own with a null owner.
 * @typedef {{ channel: TwitchChannelEmote[], available: TwitchEmoteGroup[] | null }} TwitchChannelEmotes
 * `channel`: the channel's subscriber emotes of every tier, then its follower emotes.
 * `available`: every emote the account can send in the channel, null when signed out.
 */

const EMOTE_FIELDS = 'id token assetType type'
const CHANNEL_EMOTES_QUERY = `query($id: ID!) {
  user(id: $id) {
    subscriptionProducts { tier emotes { ${EMOTE_FIELDS} } }
    channel {
      localEmoteSets { emotes { ${EMOTE_FIELDS} } }
      self { availableEmoteSets { id owner { id login displayName } emotes { ${EMOTE_FIELDS} } } }
    }
  }
}`

/** @type {Record<string, 1 | 2 | 3>} */
const TIERS = { 1000: 1, 2000: 2, 3000: 3 }

/**
 * The images of a Twitch emote, animated where it is.
 * @param {string} id
 * @param {boolean} dark whether the emote shows on a dark background, which some emotes are drawn for
 * @returns {{ src: string, srcset: string }}
 */
export function getTwitchEmoteImage(id, dark) {
  const base = `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(id)}/default/${dark ? 'dark' : 'light'}`
  return { src: `${base}/1.0`, srcset: `${base}/2.0 2x, ${base}/3.0 3x` }
}

/**
 * @param {any} emote
 * @returns {TwitchEmote | null}
 */
function parseEmote(emote) {
  const id = emote?.id
  const name = emote?.token
  // Twitch's oldest smileys have patterns instead of names, which chat can't send as written.
  if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) || typeof name !== 'string' || !/^[^\s\\]{1,100}$/.test(name)) return null
  return { id, name, animated: emote.assetType === 'ANIMATED' }
}

/**
 * @param {any} data the response of the channel emotes query
 * @returns {TwitchChannelEmotes}
 */
export function parseTwitchChannelEmotes(data) {
  const user = data?.user
  const sets = user?.channel?.self?.availableEmoteSets
  /** @type {Map<string, TwitchEmoteGroup>} */
  const groups = new Map()
  if (Array.isArray(sets)) {
    for (const set of sets) {
      const ownerId = typeof set?.owner?.id === 'string' && /^\d{1,20}$/.test(set.owner.id) ? set.owner.id : null
      const key = ownerId ?? ''
      let group = groups.get(key)
      if (!group) {
        group = { ownerId, ownerName: String(set?.owner?.displayName || set?.owner?.login || ''), emotes: [] }
        groups.set(key, group)
      }
      for (const item of Array.isArray(set?.emotes) ? set.emotes : []) {
        const emote = parseEmote(item)
        if (emote && !group.emotes.some(existing => existing.id === emote.id)) group.emotes.push(emote)
      }
    }
  }
  const available = Array.isArray(sets) ? [...groups.values()].filter(group => group.emotes.length > 0) : null
  const usable = new Set(available?.flatMap(group => group.emotes.map(emote => emote.id)))

  /** @type {TwitchChannelEmote[]} */
  const channel = []
  const seen = new Set()
  const products = Array.isArray(user?.subscriptionProducts) ? user.subscriptionProducts : []
  for (const product of products.toSorted((a, b) => Number(a?.tier) - Number(b?.tier))) {
    const tier = TIERS[product?.tier]
    if (!tier) continue
    for (const item of Array.isArray(product.emotes) ? product.emotes : []) {
      const emote = parseEmote(item)
      if (!emote || seen.has(emote.id)) continue
      seen.add(emote.id)
      channel.push({ ...emote, type: 'subscription', tier, usable: usable.has(emote.id) })
    }
  }
  const localSets = Array.isArray(user?.channel?.localEmoteSets) ? user.channel.localEmoteSets : []
  for (const item of localSets.flatMap(set => Array.isArray(set?.emotes) ? set.emotes : [])) {
    const emote = parseEmote(item)
    if (!emote || item.type !== 'FOLLOWER' || seen.has(emote.id)) continue
    seen.add(emote.id)
    channel.push({ ...emote, type: 'follower', tier: null, usable: usable.has(emote.id) })
  }
  return { channel, available }
}

/**
 * Loads a channel's own emotes, and with an account the emotes it can send there.
 * @param {Fetcher} fetcher
 * @param {string} channelId the channel's Twitch user ID
 * @param {string | null} accessToken null when signed out
 * @param {AbortSignal} [signal]
 * @returns {Promise<TwitchChannelEmotes>}
 * @throws {import('./twitchAccount.js').TwitchUnauthorizedError} once the sign-in ended
 */
export async function fetchTwitchChannelEmotes(fetcher, channelId, accessToken, signal) {
  if (!/^\d{1,20}$/.test(channelId)) throw new Error('Invalid Twitch channel ID')
  const body = await postGql(fetcher, accessToken, CHANNEL_EMOTES_QUERY, { id: channelId }, signal)
  if (body?.errors?.length || !body?.data?.user) throw new Error('Twitch returned no emotes for the channel')
  return parseTwitchChannelEmotes(body.data)
}
