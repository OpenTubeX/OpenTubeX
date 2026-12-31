// @ts-check

import { chapterTitle, normalizePlainText, orderChapters, parseNormalPlayTime, parsePodcastDuration, truncatePlainText } from './podcasts.js'
import { normalizeHttpUrl } from '../../sharedUtils.js'

/**
 * Feeds come from any server, so everything read from them is untrusted:
 * links must be web URLs, and HTML is only ever read as text.
 */

/** The longest description an item keeps, in characters */
export const MAX_RSS_DESCRIPTION_LENGTH = 1500
/**
 * Only the newest items of each feed keep their description and chapters,
 * which keeps the cached items of feeds with long back catalogs small.
 */
export const MAX_DETAILED_RSS_ITEMS = 100
const ATOM_NAMESPACE = 'http://www.w3.org/2005/Atom'

/** @typedef {import('./rssFeeds.js').RssFeedItem} RssFeedItem */

/**
 * @param {Element} parent
 * @param {string[]} names
 */
function childElements(parent, names) {
  return Array.from(parent.children).filter(child => names.includes(child.localName))
}

/**
 * @param {Element} parent
 * @param {string[]} names
 */
function childText(parent, names) {
  for (const child of childElements(parent, names)) {
    const text = child.textContent?.trim()
    if (text) return text
  }
  return ''
}

/**
 * Atom text constructs can contain HTML. Only the text of the inert parsed
 * document is kept, so supplied markup never renders.
 * @param {Element} parent
 * @param {string[]} names
 */
function childPlainText(parent, names) {
  const element = childElements(parent, names).find(child => child.textContent?.trim())
  const text = element?.textContent?.trim() ?? ''
  return element?.getAttribute('type') === 'html'
    ? new DOMParser().parseFromString(text, 'text/html').body.textContent?.trim() ?? ''
    : text
}

/** Audio and video files, and the HLS and DASH playlists of streams */
const MEDIA_TYPE = /^(?:audio|video)\/|^application\/(?:x-mpegurl|vnd\.apple\.mpegurl|dash\+xml)$/i

/**
 * Podcast episodes play from their media, their page often only has show notes.
 * @param {Element} item
 * @param {string} base
 * @returns {string | null}
 */
function itemMedia(item, base) {
  // Types can carry parameters, such as the profiles of a DASH playlist
  const media = [
    ...childElements(item, ['enclosure']).map(element => [element.getAttribute('url'), element.getAttribute('type')]),
    ...childElements(item, ['link']).filter(link => link.getAttribute('rel') === 'enclosure')
      .map(link => [link.getAttribute('href'), link.getAttribute('type')])
  ].find(([url, type]) => MEDIA_TYPE.test(type?.split(';')[0].trim() ?? '') && normalizeHttpUrl(url, base))
  return media ? normalizeHttpUrl(media[0], base) : null
}

/**
 * The page of an item
 * @param {Element} item
 * @param {string} base
 * @returns {string | null}
 */
function itemLink(item, base) {
  const links = childElements(item, ['link'])

  // Atom links carry their target in `href`, preferring the alternate page
  const atomLink = links.find(link => link.hasAttribute('href') && (link.getAttribute('rel') ?? 'alternate') === 'alternate')
  const link = normalizeHttpUrl(atomLink?.getAttribute('href') ?? links.find(link => !link.hasAttribute('href'))?.textContent, base)
  if (link) return link

  const guid = childElements(item, ['guid'])[0]
  if (guid && guid.getAttribute('isPermaLink') !== 'false') {
    const permalink = normalizeHttpUrl(guid.textContent, base)
    if (permalink) return permalink
  }
  return null
}

/**
 * Podcast episodes link their audio or video as an enclosure.
 * @param {Element} item
 */
function isPodcastEpisode(item) {
  return [
    ...childElements(item, ['enclosure']),
    ...childElements(item, ['link']).filter(link => link.getAttribute('rel') === 'enclosure')
  ].some(element => /^(?:audio|video)\//.test(element.getAttribute('type') ?? ''))
}

/**
 * @param {Element} item
 * @param {string} base
 */
function itemThumbnail(item, base) {
  const descendants = Array.from(item.getElementsByTagName('*'))
  const candidates = [
    ...descendants.filter(element => element.localName === 'thumbnail').map(element => element.getAttribute('url')),
    ...descendants.filter(element => element.localName === 'content' &&
      (element.getAttribute('medium') === 'image' || element.getAttribute('type')?.startsWith('image/')))
      .map(element => element.getAttribute('url')),
    ...childElements(item, ['enclosure']).filter(element => element.getAttribute('type')?.startsWith('image/'))
      .map(element => element.getAttribute('url')),
    ...childElements(item, ['image']).map(element => element.getAttribute('href'))
  ]
  for (const candidate of candidates) {
    const url = normalizeHttpUrl(candidate, base)
    if (url) return url
  }

  // Feeds such as RSSHub put the thumbnail into the HTML description. The
  // parsed document is inert, so its images don't load.
  for (const html of childElements(item, ['encoded', 'content', 'description', 'summary'])) {
    const source = html.getAttribute('type') === 'xhtml' ? html.innerHTML : html.textContent
    if (!source?.includes('<img')) continue
    const image = new DOMParser().parseFromString(source, 'text/html').querySelector('img[src]')
    const url = normalizeHttpUrl(image?.getAttribute('src'), base)
    if (url) return url
  }
  return ''
}

/**
 * @param {Element} item
 */
function itemAuthor(item) {
  const atomAuthor = childElements(item, ['author']).find(author => author.children.length > 0)
  if (atomAuthor) return childText(atomAuthor, ['name'])
  // RSS 2.0 authors are email addresses, usually followed by the name
  const author = childText(item, ['creator', 'author'])
  return author.match(/^\S+@\S+\s+\((.+)\)$/)?.[1] ?? author
}

/**
 * Time zone names that feeds use although `Date.parse` only knows the North
 * American ones, without those that name several zones, such as BST and IST.
 */
const TIME_ZONE_OFFSETS = {
  WET: '+0000',
  WEST: '+0100',
  CET: '+0100',
  MET: '+0100',
  CEST: '+0200',
  MEST: '+0200',
  EET: '+0200',
  SAST: '+0200',
  EEST: '+0300',
  MSK: '+0300',
  HKT: '+0800',
  AWST: '+0800',
  JST: '+0900',
  KST: '+0900',
  ACST: '+0930',
  AEST: '+1000',
  ACDT: '+1030',
  AEDT: '+1100',
  NZST: '+1200',
  NZDT: '+1300'
}

/** @param {string} text */
function parseFeedDate(text) {
  const published = Date.parse(text)
  if (!Number.isNaN(published)) return published
  return Date.parse(text.replace(/\b[A-Z]{3,4}$/i, name => TIME_ZONE_OFFSETS[name.toUpperCase()] ?? name))
}

/**
 * @param {Element} item
 */
function itemPublished(item) {
  // Publication dates win over update dates, whatever their order in the feed
  for (const name of ['published', 'pubDate', 'issued', 'date', 'updated']) {
    const published = parseFeedDate(childText(item, [name]))
    if (!Number.isNaN(published)) return published
  }
  return null
}

/**
 * The feed's own image, for example a podcast cover or a channel avatar.
 * @param {Element} channel
 * @param {string} base
 */
function feedImage(channel, base) {
  const candidates = [
    ...childElements(channel, ['image']).flatMap(image => [image.getAttribute('href'), childText(image, ['url'])]),
    childText(channel, ['icon']),
    childText(channel, ['logo'])
  ]
  for (const candidate of candidates) {
    const url = normalizeHttpUrl(candidate, base)
    if (url) return url
  }
  return null
}

/** Elements on lines of their own in the text of a description */
const BLOCK_ELEMENTS = 'address, article, aside, blockquote, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, ol, p, pre, section, table, tr, ul'

/**
 * The text of an HTML fragment, with its paragraphs, line breaks and list
 * items on lines of their own. The parsed document is inert, so its scripts
 * don't run and its images don't load, and only its text is kept.
 * @param {string} html
 */
export function htmlToPlainText(html) {
  const body = new DOMParser().parseFromString(html, 'text/html').body
  for (const element of body.querySelectorAll('script, style, template, noscript, iframe, object, svg, math')) element.remove()
  for (const br of body.querySelectorAll('br')) br.replaceWith('\n')
  for (const item of body.querySelectorAll('li')) item.prepend('• ')
  for (const block of body.querySelectorAll(BLOCK_ELEMENTS)) {
    // Text before the block, such as an introduction, ends its line, while the end of a block already did
    const previous = block.previousSibling
    if (previous && !(previous.nodeType === 1 && /** @type {Element} */ (previous).matches(BLOCK_ELEMENTS)) && previous.textContent?.trim()) block.before('\n')
    block.append('\n')
  }
  return normalizePlainText(body.textContent ?? '')
}

/**
 * The show notes of an episode or the summary of an item, as plain text.
 * Podcasts put their full show notes into `content:encoded`, Atom feeds into
 * `content`, and the other elements usually repeat them shorter.
 * @param {Element} item
 */
function itemDescription(item) {
  for (const name of ['encoded', 'content', 'description', 'summary']) {
    for (const element of childElements(item, [name])) {
      // Atom marks HTML, other feeds use HTML in all of them
      const atom = element.namespaceURI === ATOM_NAMESPACE
      // Without the parameters of MIME types, such as the charset
      const type = atom ? (element.getAttribute('type')?.split(';')[0].trim().toLowerCase() || 'text') : 'html'
      // Atom content can also link to its text elsewhere, and Media RSS content is media
      if (element.hasAttribute('src') || element.hasAttribute('url')) continue
      // Atom encodes content of other types than text and XML with Base64
      if (!['text', 'html', 'xhtml'].includes(type) && !type.startsWith('text/') && !/[+/]xml(-dtd|-external-parsed-entity)?(;|$)/.test(type)) continue
      const text = type === 'xhtml' || type === 'application/xhtml+xml'
        ? htmlToPlainText(element.innerHTML)
        : type === 'html' || type === 'text/html' ? htmlToPlainText(element.textContent ?? '') : normalizePlainText(element.textContent ?? '')
      if (text) return truncatePlainText(text, MAX_RSS_DESCRIPTION_LENGTH)
    }
  }
  return ''
}

/**
 * The chapters that Podlove Simple Chapters list in the item.
 * @param {Element} item
 * @param {string} base
 * @returns {{ startSeconds: number, title: string, image?: string }[]}
 */
function itemInlineChapters(item, base) {
  const container = childElements(item, ['chapters']).find(element => childElements(element, ['chapter']).length > 0)
  if (!container) return []
  return orderChapters(childElements(container, ['chapter']).flatMap((chapter, index) => {
    const startSeconds = parseNormalPlayTime(chapter.getAttribute('start') ?? '')
    if (startSeconds === undefined) return []
    const image = normalizeHttpUrl(chapter.getAttribute('image'), base)
    return [{ startSeconds, title: chapterTitle(chapter.getAttribute('title'), index), ...(image ? { image } : {}) }]
  }))
}

/**
 * The JSON chapters file of the Podcasting 2.0 namespace, which loads once the
 * episode opens.
 * @param {Element} item
 * @param {string} base
 */
function itemChaptersUrl(item, base) {
  const element = childElements(item, ['chapters']).find(element => element.hasAttribute('url') &&
    /^application\/json(?:\+chapters)?$/i.test(element.getAttribute('type')?.split(';')[0].trim() ?? 'application/json+chapters'))
  return normalizeHttpUrl(element?.getAttribute('url'), base)
}

/**
 * Decodes a feed's bytes in the encoding that its byte order mark, its
 * `Content-Type` charset or its XML declaration names, in that order, as
 * RFC 7303 describes, and as UTF-8 otherwise.
 * @param {Uint8Array} bytes
 * @param {string | null} [contentType]
 * @returns {string}
 */
export function decodeRssFeed(bytes, contentType) {
  const bom = bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF
    ? 'utf-8'
    : bytes[0] === 0xFE && bytes[1] === 0xFF
      ? 'utf-16be'
      : bytes[0] === 0xFF && bytes[1] === 0xFE ? 'utf-16le' : null
  const charset = contentType?.match(/;\s*charset\s*=\s*"?([^";\s]+)/i)?.[1]
  // The declaration is ASCII in every encoding that it can name, and ends at
  // its first `>`. Some servers send whitespace before it.
  const declarationStart = bytes.findIndex(byte => ![0x20, 0x09, 0x0A, 0x0D].includes(byte))
  const declarationEnd = bytes[declarationStart] === 0x3C ? bytes.indexOf(0x3E, declarationStart) : -1
  const declared = declarationEnd === -1
    ? undefined
    : new TextDecoder('latin1').decode(bytes.subarray(declarationStart, declarationEnd + 1))
      .match(/^<\?xml\s[^>]*?\bencoding\s*=\s*["']([A-Za-z][\w.-]*)["']/)?.[1]
  for (const label of [bom, charset, declared]) {
    if (!label) continue
    try {
      return new TextDecoder(label).decode(bytes)
    } catch {
      // Unknown labels fall through to the next source.
    }
  }
  return new TextDecoder().decode(bytes)
}

/**
 * @param {string} source
 * @returns {Document | null} null when the source isn't well-formed XML
 */
function parseXml(source) {
  const document = new DOMParser().parseFromString(source, 'application/xml')
  return document.getElementsByTagName('parsererror').length > 0 ? null : document
}

const XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos'])
// Feeds use a handful of HTML entities; this bounds the work for malformed ones.
const MAX_REPAIRED_ENTITY_NAMES = 256

/**
 * Replaces HTML named entities, which XML doesn't define, with character
 * references, and escapes ampersands that start no reference. CDATA sections
 * stay unchanged.
 * @param {string} source
 */
function repairEntities(source) {
  // Text outside CDATA sections, found with a forward scan, as a lazy regex
  // rescans the rest for each unclosed CDATA opener
  /** @type {{ text: string, cdata: boolean }[]} */
  const parts = []
  let position = 0
  while (position < source.length) {
    const start = source.indexOf('<![CDATA[', position)
    const end = start === -1 ? -1 : source.indexOf(']]>', start + 9)
    if (end === -1) break
    parts.push({ text: source.slice(position, start), cdata: false }, { text: source.slice(start, end + 3), cdata: true })
    position = end + 3
  }
  parts.push({ text: source.slice(position), cdata: false })

  const names = new Set()
  for (const part of parts) {
    if (part.cdata) continue
    for (const [, name] of part.text.matchAll(/&([a-z][a-z\d]*);/gi)) {
      if (names.size === MAX_REPAIRED_ENTITY_NAMES) break
      if (!XML_ENTITIES.has(name)) names.add(name)
    }
  }
  // One HTML document decodes them all; DOMParser runs no scripts and loads nothing.
  const paragraphs = new DOMParser().parseFromString([...names].map(name => `<p>&${name};</p>`).join(''), 'text/html')
    .querySelectorAll('p')
  /** @type {Map<string, string>} */
  const decoded = new Map([...names].map((name, index) => {
    const text = paragraphs[index]?.textContent ?? ''
    return [name, text === `&${name};` ? `&amp;${name};` : [...text].map(character => `&#${character.codePointAt(0)};`).join('')]
  }))
  // Names past the limit stay as written, escaped.
  const decode = (/** @type {string} */ name) => decoded.get(name) ?? `&amp;${name};`
  return parts.map(({ text, cdata }) => cdata
    ? text
    : text.replaceAll(/&(?:(#\d+|#x[\da-f]+)|([a-z][a-z\d]*));|&/gi,
        (match, numeric, name) => numeric ? match : name ? (XML_ENTITIES.has(name) ? match : decode(name)) : '&amp;')
  ).join('')
}

/**
 * Reads RSS 2.0, RSS 1.0 (RDF) and Atom feeds.
 * @param {string} source
 * @param {string} feedUrl the followed address, which identifies the feed's items
 * @param {string} [baseUrl] the address after redirects, for relative links
 * @returns {{ title: string, items: RssFeedItem[], image: string | null, isRssHub: boolean }}
 */
export function parseRssFeed(source, feedUrl, baseUrl = feedUrl) {
  // XML allows nothing before its declaration, but some servers send whitespace there.
  source = source.trimStart()
  let document = parseXml(source)
  // Hand-written feeds often use HTML entities such as `&nbsp;` or a bare `&`.
  if (document === null) document = parseXml(repairEntities(source))
  const root = document?.documentElement
  if (!root || !['rss', 'RDF', 'feed'].includes(root.localName)) {
    throw new Error('Not an RSS or Atom feed')
  }

  const channel = root.localName === 'feed' ? root : childElements(root, ['channel'])[0]
  if (!channel) throw new Error('Not an RSS or Atom feed')

  const title = childPlainText(channel, ['title']) || new URL(feedUrl).hostname
  const image = feedImage(channel, baseUrl)
  const entries = root.localName === 'feed'
    ? childElements(root, ['entry'])
    : childElements(root.localName === 'RDF' ? root : channel, ['item'])

  const parsed = entries.flatMap(entry => {
    // Podcast feeds without a page link still point to their media
    const media = itemMedia(entry, baseUrl) ??
      (itemLink(entry, baseUrl) ? null : normalizeHttpUrl(childElements(entry, ['enclosure'])[0]?.getAttribute('url'), baseUrl))
    const url = media ?? itemLink(entry, baseUrl)
    if (!url) return []
    const podcastEpisode = isPodcastEpisode(entry)
    const duration = podcastEpisode ? parsePodcastDuration(childText(entry, ['duration'])) : undefined
    const chaptersUrl = itemChaptersUrl(entry, baseUrl)
    /** @type {RssFeedItem} */
    const item = {
      id: childText(entry, ['id', 'guid']) || url,
      url,
      title: childPlainText(entry, ['title']) || url,
      author: itemAuthor(entry) || title,
      // Episodes without their own image show the podcast's cover
      thumbnail: itemThumbnail(entry, baseUrl) || (podcastEpisode ? image ?? '' : ''),
      published: itemPublished(entry),
      feedUrl,
      ...(duration === undefined ? {} : { duration }),
      // Media files carry no title or cover of their own, so the item supplies them
      ...(media === null ? {} : { enclosure: true }),
      ...(chaptersUrl === null ? {} : { chaptersUrl })
    }
    return [{ item, entry }]
  })
  parsed.sort((a, b) => compareFeedItems(a.item, b.item))
  // Reading the HTML of every item would take long for feeds with many items
  const items = parsed.map(({ item, entry }, index) => {
    if (index >= MAX_DETAILED_RSS_ITEMS) return item
    const description = itemDescription(entry)
    const chapters = itemInlineChapters(entry, baseUrl)
    return {
      ...item,
      ...(description ? { description } : {}),
      ...(chapters.length > 0 ? { chapters } : {})
    }
  })
  return {
    title,
    items,
    image,
    isRssHub: childText(channel, ['generator']).startsWith('RSSHub')
  }
}

/**
 * Newest first, undated items last.
 * @param {RssFeedItem} a
 * @param {RssFeedItem} b
 */
export function compareFeedItems(a, b) {
  return (b.published ?? -Infinity) - (a.published ?? -Infinity)
}
