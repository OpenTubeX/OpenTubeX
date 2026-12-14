// @ts-check
import Autolinker from 'autolinker'
import { postGql } from '../../../twitchAccount.js'

/**
 * @typedef {import('./twitchEmotes.js').MessagePart} EmotePart
 * @typedef {{ type: 'link', text: string, href: string }} LinkPart
 * @typedef {{ type: 'mention', text: string, login: string }} MentionPart
 * @typedef {{ type: 'cheer', text: string, bits: number, color: string, image: { src: string, srcset: string } | null }} CheerPart
 * @typedef {EmotePart | LinkPart | MentionPart | CheerPart} ChatPart
 * @typedef {{ prefix: string, tiers: number[], template: string }} Cheermote
 * @typedef {{ cheermotes: Map<string, Cheermote>, images: boolean, dark: boolean }} CheerOptions
 */

/** Links have a dot before their top-level domain, or a colon after their scheme. */
const MIGHT_LINK = /[.:]/
/** Like on Twitch, @ and a login mention someone. */
const MENTION = /(?<![\w@])@(\w{1,25})/g
/** Cheers are a cheermote's prefix and the Bits they cheer, such as `Cheer100`. */
const CHEER = /(?<!\S)([a-z]+)(\d{1,7})(?!\S)/gi
/** Twitch's colors for the tiers of Bits that a cheer reaches */
/** @type {[number, string][]} */
const CHEER_COLORS = [[100_000, '#f3a71a'], [10_000, '#f43021'], [5000, '#0099fe'], [1000, '#1db2a5'], [100, '#9c3ee8'], [1, '#979797']]
const CHEERMOTE_TEMPLATE = /^https:\/\/d3aqoihi2n8ty8\.cloudfront\.net\/actions\/PREFIX\/BACKGROUND\/ANIMATION\/TIER\/SCALE\.EXTENSION$/

/**
 * @param {string} text
 * @returns {{ start: number, end: number, href: string }[]}
 */
function findLinks(text) {
  if (!MIGHT_LINK.test(text)) return []
  return Autolinker.parse(text, { urls: { schemeMatches: true, tldMatches: true, ipV4Matches: false }, email: false, phone: false, mention: false, hashtag: false })
    .flatMap(match => {
      if (match.getType() !== 'url') return []
      const matched = match.getMatchedText()
      const scheme = /^([a-z][\w+.-]*):\/\//i.exec(matched)
      // Only web pages open, not other schemes such as ftp://.
      if (scheme && !/^https?$/i.test(scheme[1])) return []
      const href = scheme ? matched : `https://${matched}`
      try {
        // Only web pages open, not other schemes.
        if (!['http:', 'https:'].includes(new URL(href).protocol)) return []
      } catch {
        return []
      }
      return [{ start: match.getOffset(), end: match.getOffset() + matched.length, href }]
    })
}

/**
 * @param {number} bits
 * @param {Cheermote} cheermote
 * @param {CheerOptions} options
 * @returns {CheerPart['image']}
 */
function getCheermoteImage(bits, cheermote, options) {
  const tier = cheermote.tiers.findLast(threshold => threshold <= bits)
  if (!options.images || tier === undefined || !CHEERMOTE_TEMPLATE.test(cheermote.template)) return null
  /** @param {string} scale */
  const url = scale => cheermote.template
    .replace('PREFIX', encodeURIComponent(cheermote.prefix.toLowerCase()))
    .replace('BACKGROUND', options.dark ? 'dark' : 'light')
    .replace('ANIMATION', 'animated')
    .replace('TIER', String(tier))
    .replace('SCALE', scale)
    .replace('EXTENSION', 'gif')
  return { src: url('1'), srcset: `${url('2')} 2x, ${url('4')} 4x` }
}

/**
 * Splits text into its mentions and cheers, and the text between them.
 * @param {string} text
 * @param {CheerOptions | null} cheers null for messages that cheer no Bits
 * @returns {ChatPart[]}
 */
function splitWords(text, cheers) {
  /** @type {{ start: number, end: number, part: ChatPart }[]} */
  const found = []
  for (const match of text.matchAll(MENTION)) {
    found.push({ start: match.index, end: match.index + match[0].length, part: { type: 'mention', text: match[0], login: match[1].toLowerCase() } })
  }
  if (cheers !== null) {
    for (const match of text.matchAll(CHEER)) {
      const cheermote = cheers.cheermotes.get(match[1].toLowerCase())
      const bits = Number(match[2])
      if (!cheermote || bits === 0) continue
      const color = CHEER_COLORS.find(([threshold]) => bits >= threshold)?.[1] ?? '#979797'
      found.push({ start: match.index, end: match.index + match[0].length, part: { type: 'cheer', text: match[0], bits, color, image: getCheermoteImage(bits, cheermote, cheers) } })
    }
  }
  return joinParts(text, found)
}

/**
 * @param {string} text
 * @param {{ start: number, end: number, part: ChatPart }[]} found
 * @param {(between: string) => ChatPart[]} [splitBetween]
 * @returns {ChatPart[]}
 */
function joinParts(text, found, splitBetween = between => [{ type: 'text', text: between }]) {
  if (found.length === 0) return splitBetween(text)
  /** @type {ChatPart[]} */
  const parts = []
  let position = 0
  for (const { start, end, part } of found.toSorted((a, b) => a.start - b.start)) {
    if (start < position) continue
    if (start > position) parts.push(...splitBetween(text.slice(position, start)))
    parts.push(part)
    position = end
  }
  if (position < text.length) parts.push(...splitBetween(text.slice(position)))
  return parts
}

/**
 * Finds the links, mentions, and cheers in the text of a message, which its
 * emotes split into parts already, or not, when it has none.
 * @param {EmotePart[] | null} parts
 * @param {string} text
 * @param {CheerOptions | null} cheers
 * @returns {ChatPart[] | null} null for a message that is only text
 */
export function splitTwitchMessageText(parts, text, cheers) {
  /** @type {ChatPart[]} */
  const split = (parts ?? [{ type: 'text', text }]).flatMap(part => {
    if (part.type !== 'text') return [part]
    return joinParts(
      part.text,
      findLinks(part.text).map(({ start, end, href }) => ({ start, end, part: { type: 'link', text: part.text.slice(start, end), href } })),
      between => splitWords(between, cheers)
    )
  })
  return split.every(part => part.type === 'text') ? parts : split
}

/**
 * @param {any} groups Twitch's cheer groups
 * @param {Map<string, Cheermote>} cheermotes
 */
function addCheermotes(groups, cheermotes) {
  if (!Array.isArray(groups)) return
  for (const group of groups) {
    const template = group?.templateURL
    if (typeof template !== 'string' || !CHEERMOTE_TEMPLATE.test(template) || !Array.isArray(group.nodes)) continue
    for (const node of group.nodes) {
      const prefix = node?.prefix
      if (typeof prefix !== 'string' || !/^[a-z]{1,40}$/i.test(prefix) || !Array.isArray(node.tiers)) continue
      const tiers = node.tiers.map(tier => tier?.bits).filter(bits => Number.isSafeInteger(bits) && bits > 0).sort((a, b) => a - b)
      if (tiers.length > 0) cheermotes.set(prefix.toLowerCase(), { prefix, tiers, template })
    }
  }
}

/**
 * The cheermotes of Twitch and of the channel by their prefix in lowercase,
 * the channel's last, as they win.
 * @param {any} body Twitch's answer to the cheermotes query
 * @returns {Map<string, Cheermote>}
 */
export function parseTwitchCheermotes(body) {
  if (body?.errors?.length || !body?.data) throw new Error('Twitch returned no cheermotes')
  /** @type {Map<string, Cheermote>} */
  const cheermotes = new Map()
  addCheermotes(body.data.cheerConfig?.groups, cheermotes)
  addCheermotes(body.data.user?.cheer?.cheerGroups, cheermotes)
  return cheermotes
}

const CHEERMOTES_QUERY = 'query($id: ID!) { cheerConfig { groups { templateURL nodes { prefix tiers { bits } } } } ' +
  'user(id: $id) { cheer { cheerGroups { templateURL nodes { prefix tiers { bits } } } } } }'
const CHEERMOTES_CACHE_MS = 60 * 60 * 1000
/** @type {Map<string, { time: number, cheermotes: Promise<Map<string, Cheermote>> }>} */
const cheermoteCache = new Map()

/**
 * Loads the cheermotes that a channel's chat shows.
 * @param {import('../../../twitchAccount.js').Fetcher} fetcher
 * @param {string} channelId
 * @returns {Promise<Map<string, Cheermote>>}
 */
export function loadTwitchCheermotes(fetcher, channelId) {
  const now = Date.now()
  // Expired ones go, so visiting many channels doesn't keep them all.
  for (const [id, entry] of cheermoteCache) {
    if (now - entry.time >= CHEERMOTES_CACHE_MS) cheermoteCache.delete(id)
  }
  const cached = cheermoteCache.get(channelId)
  if (cached) return cached.cheermotes
  const cheermotes = postGql(fetcher, null, CHEERMOTES_QUERY, { id: channelId }).then(parseTwitchCheermotes)
  const entry = { time: now, cheermotes }
  cheermoteCache.set(channelId, entry)
  // A failed request is tried again with the next cheer.
  cheermotes.catch(() => { if (cheermoteCache.get(channelId) === entry) cheermoteCache.delete(channelId) })
  return cheermotes
}

const DEFAULT_NAME_COLORS = ['#FF0000', '#0000FF', '#008000', '#B22222', '#FF7F50', '#9ACD32', '#FF4500', '#2E8B57', '#DAA520', '#D2691E', '#5F9EA0', '#1E90FF', '#FF69B4', '#8A2BE2', '#00FF7F']
/** The lightest and darkest names that still read well on dark and light backgrounds, in OKLab lightness */
const MIN_DARK_THEME_LIGHTNESS = 0.66
const MAX_LIGHT_THEME_LIGHTNESS = 0.56
/** @type {Map<string, string>} */
const nameColorCache = new Map()

/** @param {number} value 0 to 255 */
function toLinear(value) {
  const channel = value / 255
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

/** @param {number} value */
function fromLinear(value) {
  return value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055
}

/**
 * @param {number} lightness
 * @param {number} a
 * @param {number} b
 * @returns {number[]} sRGB channels from 0 to 1, which can be out of range
 */
function oklabToRgb(lightness, a, b) {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.2914855480 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ].map(fromLinear)
}

/**
 * The color of a viewer's name, which Twitch picks for viewers who chose none,
 * lightened on dark backgrounds and darkened on light ones until it reads well,
 * as viewers choose theirs for Twitch's own background.
 * @param {string} color `#RRGGBB`, or empty
 * @param {string} login
 * @param {boolean} dark
 */
export function getTwitchNameColor(color, login, dark) {
  let hex = color
  if (!/^#[\da-f]{6}$/i.test(hex)) {
    let hash = 0
    for (const character of login) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
    hex = DEFAULT_NAME_COLORS[hash % DEFAULT_NAME_COLORS.length]
  }
  const key = `${dark ? 'd' : 'l'}${hex.toLowerCase()}`
  const cached = nameColorCache.get(key)
  if (cached !== undefined) return cached
  const [r, g, b] = [1, 3, 5].map(index => toLinear(Number.parseInt(hex.slice(index, index + 2), 16)))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const lightness = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  const target = dark ? Math.max(lightness, MIN_DARK_THEME_LIGHTNESS) : Math.min(lightness, MAX_LIGHT_THEME_LIGHTNESS)
  let result = hex
  if (target !== lightness) {
    // Colors that no screen shows at the new lightness lose some of their saturation instead.
    let channels = oklabToRgb(target, a, bb)
    for (let chroma = 0.9; chroma > 0 && channels.some(channel => channel < 0 || channel > 1); chroma -= 0.1) {
      channels = oklabToRgb(target, a * chroma, bb * chroma)
    }
    result = `#${channels.map(channel => Math.round(Math.min(Math.max(channel, 0), 1) * 255).toString(16).padStart(2, '0')).join('')}`
  }
  if (nameColorCache.size >= 500) nameColorCache.clear()
  nameColorCache.set(key, result)
  return result
}
