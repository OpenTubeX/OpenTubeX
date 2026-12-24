// @ts-check
import { getTwitchEmoteImage } from '../../../twitchChannelEmotes.js'

/**
 * @typedef {{ name: string, src: string, srcset: string, zeroWidth?: boolean, provider?: EmoteProvider }} Emote
 * @typedef {{ id: string, start: number, end: number }} TwitchEmoteRange
 * Code point positions in the message, with an inclusive end, as Twitch counts them.
 * @typedef {{ type: 'text', text: string } | { type: 'emote', emote: Emote, overlays: Emote[] }} MessagePart
 * @typedef {'bttv' | 'ffz' | '7tv'} EmoteProvider
 * @typedef {(url: string, options: RequestInit) => Promise<Response>} Fetcher
 */

const TWITCH_EMOTE_ID = /^[\w-]{1,64}$/

/**
 * Reads the emotes tag of a chat message, such as `25:0-4,12-16/1902:6-10`.
 * @param {string | undefined} tag
 * @returns {TwitchEmoteRange[]}
 */
export function parseTwitchEmotesTag(tag) {
  if (!tag) return []
  /** @type {TwitchEmoteRange[]} */
  const ranges = []
  for (const entry of tag.split('/')) {
    const [id, positions] = entry.split(':', 2)
    if (!TWITCH_EMOTE_ID.test(id) || !positions) continue
    for (const position of positions.split(',')) {
      const match = /^(\d+)-(\d+)$/.exec(position)
      if (match && Number(match[1]) <= Number(match[2])) ranges.push({ id, start: Number(match[1]), end: Number(match[2]) })
    }
  }
  return ranges.sort((a, b) => a.start - b.start)
}

/**
 * The emotes of a chat replay message, whose fragments are its text and emotes.
 * @param {{ text?: string, emote?: { emoteID?: string } | null }[]} fragments
 * @returns {TwitchEmoteRange[]}
 */
export function getTwitchReplayEmotes(fragments) {
  /** @type {TwitchEmoteRange[]} */
  const ranges = []
  let position = 0
  for (const fragment of fragments) {
    const length = Array.from(fragment.text ?? '').length
    const id = fragment.emote?.emoteID
    if (length > 0 && typeof id === 'string' && TWITCH_EMOTE_ID.test(id)) {
      ranges.push({ id, start: position, end: position + length - 1 })
    }
    position += length
  }
  return ranges
}

/**
 * Twitch does not send the user's own messages back, so their emotes are the
 * words that name one of the user's emotes, as Twitch finds them.
 * @param {string} text
 * @param {Map<string, string>} emoteIds the IDs of the user's emotes by name
 * @returns {TwitchEmoteRange[]}
 */
export function findTwitchEmotesByName(text, emoteIds) {
  /** @type {TwitchEmoteRange[]} */
  const ranges = []
  if (emoteIds.size === 0) return ranges
  let position = 0
  for (const word of text.split(' ')) {
    const length = Array.from(word).length
    const id = emoteIds.get(word)
    if (id !== undefined && length > 0) ranges.push({ id, start: position, end: position + length - 1 })
    position += length + 1
  }
  return ranges
}

/**
 * @param {string} id
 * @param {string} name
 * @param {boolean} dark whether the emote shows on a dark background
 * @returns {Emote}
 */
export function getTwitchEmote(id, name, dark) {
  return { name, ...getTwitchEmoteImage(id, dark) }
}

/**
 * Splits a message into text and emotes. Twitch names the positions of its
 * own emotes, and the other services' emotes are the words that name one.
 * Zero-width emotes cover the emote before them.
 * @param {string} text
 * @param {TwitchEmoteRange[] | undefined} twitchEmotes undefined to leave Twitch's emotes as text
 * @param {Map<string, Emote>} emotes the other services' emotes by name
 * @param {boolean} dark
 * @param {Map<string, { src: string, srcset: string }> | null} [savedImages] the images of Twitch's
 *   emotes that a saved chat holds, by emote ID
 * @returns {MessagePart[] | null} null for a message without emotes
 */
export function splitTwitchMessage(text, twitchEmotes, emotes, dark, savedImages = null) {
  if (!twitchEmotes?.length && emotes.size === 0) return null
  /** @type {MessagePart[]} */
  const parts = []
  let hasEmotes = false

  /** @param {string} value */
  const addText = value => {
    if (value === '') return
    const last = parts.at(-1)
    if (last?.type === 'text') last.text += value
    else parts.push({ type: 'text', text: value })
  }

  /** @param {Emote} emote */
  const addEmote = emote => {
    hasEmotes = true
    const last = parts.at(-1)
    const beforeLast = parts.at(-2)
    if (emote.zeroWidth && last?.type === 'text' && /^\s+$/.test(last.text) && beforeLast?.type === 'emote') {
      parts.pop()
      beforeLast.overlays.push(emote)
    } else {
      parts.push({ type: 'emote', emote, overlays: [] })
    }
  }

  /** @param {string} value */
  const addWords = value => {
    if (emotes.size === 0) {
      addText(value)
      return
    }
    for (const word of value.split(/(\s+)/)) {
      const emote = word.trim() === '' ? undefined : emotes.get(word)
      if (emote) addEmote(emote)
      else addText(word)
    }
  }

  if (!twitchEmotes?.length) {
    addWords(text)
    return hasEmotes ? parts : null
  }

  const characters = Array.from(text)
  let position = 0
  for (const range of twitchEmotes) {
    if (range.start < position || range.end >= characters.length) continue
    addWords(characters.slice(position, range.start).join(''))
    const name = characters.slice(range.start, range.end + 1).join('')
    const savedImage = savedImages?.get(range.id)
    addEmote(savedImage ? { name, ...savedImage } : getTwitchEmote(range.id, name, dark))
    position = range.end + 1
  }
  addWords(characters.slice(position).join(''))
  return hasEmotes ? parts : null
}

/** BetterTTV's emotes that cover the emote before them */
const BTTV_ZERO_WIDTH = new Set(['cvHazmat', 'cvMask', 'IceCold', 'SoSnowy', 'SantaHat', 'TopHat', 'ReinDeer', 'CandyCane'])

/**
 * @param {unknown} list BetterTTV's emotes
 * @returns {Emote[]}
 */
export function parseBttvEmotes(list) {
  if (!Array.isArray(list)) return []
  return list.flatMap(emote => {
    if (typeof emote?.code !== 'string' || emote.code === '' || !/^[a-f\d]{24}$/i.test(emote.id ?? '')) return []
    const base = `https://cdn.betterttv.net/emote/${emote.id}`
    return [{
      name: emote.code,
      src: `${base}/1x.webp`,
      srcset: `${base}/2x.webp 2x, ${base}/3x.webp 3x`,
      zeroWidth: BTTV_ZERO_WIDTH.has(emote.code),
      provider: /** @type {const} */ ('bttv')
    }]
  })
}

/**
 * @param {any} payload a channel of BetterTTV
 * @returns {Emote[]}
 */
export function parseBttvChannelEmotes(payload) {
  return parseBttvEmotes([...(Array.isArray(payload?.channelEmotes) ? payload.channelEmotes : []), ...(Array.isArray(payload?.sharedEmotes) ? payload.sharedEmotes : [])])
}

/**
 * Reads FrankerFaceZ's emote sets: the global ones it shows everyone, or a
 * channel's. Modifier emotes only change the emote before them in
 * FrankerFaceZ's own chat, so they stay text.
 * @param {any} payload
 * @returns {Emote[]}
 */
export function parseFfzEmotes(payload) {
  const sets = payload?.sets
  if (!sets || typeof sets !== 'object') return []
  const setIds = Array.isArray(payload.default_sets) ? payload.default_sets.map(String) : Object.keys(sets)
  return setIds.flatMap(setId => {
    const emoticons = sets[setId]?.emoticons
    if (!Array.isArray(emoticons)) return []
    return emoticons.flatMap(emote => {
      if (typeof emote?.name !== 'string' || emote.name === '' || emote.modifier === true || !Number.isSafeInteger(emote.id)) return []
      const scales = emote.animated && typeof emote.animated === 'object' ? emote.animated : emote.urls
      const base = `https://cdn.frankerfacez.com/emote/${emote.id}${scales === emote.animated ? '/animated' : ''}`
      const larger = ['2', '4'].filter(scale => scales?.[scale]).map(scale => `${base}/${scale} ${scale}x`)
      return [{ name: emote.name, src: `${base}/1`, srcset: larger.join(', '), provider: /** @type {const} */ ('ffz') }]
    })
  })
}

/**
 * @param {any} set a 7TV emote set
 * @returns {Emote[]}
 */
export function parseSevenTvEmotes(set) {
  if (!Array.isArray(set?.emotes)) return []
  return set.emotes.flatMap(emote => {
    if (typeof emote?.name !== 'string' || emote.name === '' || !/^[a-z\d]{1,64}$/i.test(emote.id ?? '')) return []
    const base = `https://cdn.7tv.app/emote/${emote.id}`
    return [{
      name: emote.name,
      src: `${base}/1x.webp`,
      srcset: `${base}/2x.webp 2x, ${base}/3x.webp 3x`,
      // The first flag of an emote in a set makes it zero-width.
      zeroWidth: ((Number(emote.flags) || 0) & 1) === 1,
      provider: /** @type {const} */ ('7tv')
    }]
  })
}

/** @type {Record<EmoteProvider, { global: string, channel: (id: string) => string, parseGlobal: (payload: any) => Emote[], parseChannel: (payload: any) => Emote[] }>} */
const PROVIDERS = {
  bttv: {
    global: 'https://api.betterttv.net/3/cached/emotes/global',
    channel: id => `https://api.betterttv.net/3/cached/users/twitch/${id}`,
    parseGlobal: parseBttvEmotes,
    parseChannel: parseBttvChannelEmotes
  },
  ffz: {
    global: 'https://api.frankerfacez.com/v1/set/global',
    channel: id => `https://api.frankerfacez.com/v1/room/id/${id}`,
    parseGlobal: parseFfzEmotes,
    parseChannel: parseFfzEmotes
  },
  '7tv': {
    global: 'https://7tv.io/v3/emote-sets/global',
    channel: id => `https://7tv.io/v3/users/twitch/${id}`,
    parseGlobal: parseSevenTvEmotes,
    parseChannel: payload => parseSevenTvEmotes(payload?.emote_set)
  }
}

/** Later providers win when two share an emote name, like in chat clients that show them all. */
export const EMOTE_PROVIDERS = /** @type {EmoteProvider[]} */ (['ffz', 'bttv', '7tv'])

const CACHE_MS = 10 * 60 * 1000
const REQUEST_TIMEOUT_MS = 15_000
/** @type {Map<string, { time: number, emotes: Promise<Emote[]> }>} */
const emoteCache = new Map()

/**
 * Loads a provider's global emotes, or a channel's. A channel that does not
 * use the provider has none.
 * @param {Fetcher} fetcher
 * @param {EmoteProvider} provider
 * @param {string | null} channelId the channel's Twitch user ID, null for the global emotes
 * @returns {Promise<Emote[]>}
 */
export function loadEmotes(fetcher, provider, channelId) {
  if (channelId !== null && !/^\d{1,20}$/.test(channelId)) return Promise.resolve([])
  const key = `${provider}:${channelId ?? 'global'}`
  // Expired lists go, so visiting many channels doesn't keep them all.
  for (const [cachedKey, entry] of emoteCache) {
    if (Date.now() - entry.time >= CACHE_MS) emoteCache.delete(cachedKey)
  }
  const cached = emoteCache.get(key)
  if (cached && Date.now() - cached.time < CACHE_MS) return cached.emotes
  const source = PROVIDERS[provider]
  const emotes = (async () => {
    const response = await fetcher(channelId === null ? source.global : source.channel(channelId), {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    if (response.status === 404 && channelId !== null) return []
    if (!response.ok) throw new Error(`${provider} emotes returned HTTP ${response.status}`)
    return (channelId === null ? source.parseGlobal : source.parseChannel)(await response.json())
  })()
  emoteCache.set(key, { time: Date.now(), emotes })
  // A failed request is tried again the next time chat opens.
  emotes.catch(() => {
    if (emoteCache.get(key)?.emotes === emotes) emoteCache.delete(key)
  })
  return emotes
}

/**
 * The emotes of the providers in use, by name. A channel's emotes win over
 * global ones of the same name. A provider that fails adds none.
 * @param {Fetcher} fetcher
 * @param {EmoteProvider[]} providers
 * @param {string | null} channelId
 * @returns {Promise<Map<string, Emote>>}
 */
export async function loadEmoteMap(fetcher, providers, channelId) {
  const ordered = EMOTE_PROVIDERS.filter(provider => providers.includes(provider))
  const sources = [
    ...ordered.map(provider => /** @type {const} */ ([provider, null])),
    ...(channelId === null ? [] : ordered.map(provider => /** @type {const} */ ([provider, channelId])))
  ]
  const lists = await Promise.all(sources.map(async ([provider, id]) => {
    try {
      return await loadEmotes(fetcher, provider, id)
    } catch (error) {
      console.warn(`Could not load ${provider} emotes`, error)
      return []
    }
  }))
  /** @type {Map<string, Emote>} */
  const emotes = new Map()
  for (const list of lists) {
    for (const emote of list) emotes.set(emote.name, emote)
  }
  return emotes
}
