// @ts-check

/**
 * Rumble has no public API. Video search uses the JSON service of its apps,
 * since the web page of the search lacks the channels' avatars. The rest reads
 * its web pages: channel pages embed their video lists as JSON for a web
 * component, in the same format, and the channel search is plain HTML. There
 * is no DOMParser in Node, so the HTML is read with regular expressions, one
 * result at a time, and results that don't parse are skipped.
 *
 * @import { Platform, PlatformChannel, PlatformFetch, PlatformItem, PlatformPage, PlatformResult, PlatformSearchOptions } from './types.js'
 */

import { isBrowserCheckResponse, PlatformBrowserCheckError } from './browserCheck.js'
import { count, dateTimestamp, decodeEntities, emptyPage, httpsUrl, removeAll, siteUrl } from './normalize.js'
import { platformFetch, readPlatformResponse } from './request.js'
import { getPlatformMetadata } from './routes.js'

const PLATFORM = 'rumble'
const ORIGIN = 'https://rumble.com'
const MAX_PAGE = 10_000
const RUMBLE_HOSTS = ['rumble.com', 'www.rumble.com']
/** Rumble's own image hosts. Some avatars link to other sites, such as Facebook, which the app shouldn't contact. */
const IMAGE_HOST_PATTERN = /(?:^|\.)rumble\.(?:com|cloud)$/
const CHANNEL_ID_PATTERN = /^(c|user)\/[\w.-]{1,100}$/
const VIDEO_PATH_PATTERN = /^\/(v[a-z\d]{1,20})(?:-[^/]*)?\.html$/i
/** The `livestream_status` values, which match the `live` values that yt-dlp reads from Rumble */
const LIVE_STATUS_UPCOMING = 1
const LIVE_STATUS_LIVE = 2
const CHANNEL_SEARCH_PATH = '/search/channel'
/** The video search returns its results in blocks of this size, and ignores other offsets and limits */
const VIDEO_SEARCH_PAGE_SIZE = 50
/** The filters of the video search, by those of `searchFilters.js` */
const SEARCH_SORTS = /** @type {Record<string, string | undefined>} */ ({ popularity: 'views', date: 'date' })
const SEARCH_DATES = /** @type {Record<string, string | undefined>} */ ({ today: 'today', week: 'this-week', month: 'this-month', year: 'this-year' })
const SEARCH_DURATIONS = /** @type {Record<string, string | undefined>} */ ({ '-4': 'short', '20-': 'long' })
const COUNT_SUFFIXES = /** @type {Record<string, number>} */ ({ k: 1e3, m: 1e6, b: 1e9 })

/**
 * The text of an HTML fragment. Icons go first, since their titles, such as
 * "Verified", aren't part of names.
 * @param {string} html
 */
function text(html) {
  const content = removeAll(html, /<(svg|script|style)\b[\s\S]*?<\/\1\s*>/gi)
  return decodeEntities(content.replaceAll(/<[^>]*>/g, ' '))
    .replaceAll(/\s+/g, ' ')
    .trim()
}

/**
 * Rumble mixes quoted and unquoted attributes.
 * @param {string | undefined} tag an opening tag
 * @param {string} name
 * @returns {string | undefined}
 */
function attribute(tag, name) {
  const match = tag && new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, 'i').exec(tag)
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3]) : undefined
}

/**
 * @param {string} tag
 * @param {string} className
 */
function hasClass(tag, className) {
  return (attribute(tag, 'class') ?? '').split(/\s+/).includes(className)
}

/**
 * The first element with the class: its opening tag and its content up to the
 * first closing tag of its kind, which suits elements without nested ones of
 * the same kind.
 * @param {string} html
 * @param {string} tagName
 * @param {string} className
 * @returns {{ tag: string, content: string } | null}
 */
function element(html, tagName, className) {
  for (const match of html.matchAll(new RegExp(`<${tagName}\\b[^>]*>`, 'gi'))) {
    if (!hasClass(match[0], className)) continue
    const start = (match.index ?? 0) + match[0].length
    const close = new RegExp(`</${tagName}\\s*>`, 'gi')
    close.lastIndex = start
    return { tag: match[0], content: html.slice(start, close.exec(html)?.index ?? html.length) }
  }
  return null
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function imageUrl(value) {
  const url = httpsUrl(value)
  return url && IMAGE_HOST_PATTERN.test(new URL(url).hostname) ? url : ''
}

/**
 * @param {unknown} value
 * @returns {string | undefined}
 */
function nonEmpty(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/**
 * Reads counts like "1,234", "1.2K" and "3M".
 * @param {string | undefined} value
 * @returns {number | undefined}
 */
function parseCount(value) {
  const match = /(\d[\d,]*(?:\.\d+)?)\s*([kmb])?(?![a-z])/i.exec(value ?? '')
  if (!match) return undefined
  const number = Number(match[1].replaceAll(',', '')) * (COUNT_SUFFIXES[match[2]?.toLowerCase() ?? ''] ?? 1)
  return Number.isFinite(number) ? Math.round(number) : undefined
}

/**
 * @param {string | null} continuation
 * @returns {number | null} null for continuations this module didn't make
 */
function pageNumber(continuation) {
  if (continuation === null) return 1
  const page = /^\d{1,5}$/.test(continuation) ? Number(continuation) : 0
  return page >= 2 && page <= MAX_PAGE ? page : null
}

/**
 * The ID of the channel a page belongs to.
 * @param {string} url
 * @returns {string | null}
 */
function parseChannelUrl(url) {
  const [, kind, name] = siteUrl(url, RUMBLE_HOSTS)?.pathname.split('/') ?? []
  const id = `${kind}/${name}`
  return CHANNEL_ID_PATTERN.test(id) ? id : null
}

/**
 * @param {string | undefined} href a link on a Rumble page, which can be relative
 */
function channelIdFromLink(href) {
  const url = href ? URL.parse(href, ORIGIN) : null
  return url && parseChannelUrl(url.href)
}

/**
 * The page yt-dlp plays, without tracking parameters such as `e9s`.
 * @param {unknown} href a link on a Rumble page, which can be relative
 * @returns {{ id: string, url: string } | null}
 */
function parseVideoLink(href) {
  if (typeof href !== 'string' || !href) return null
  const url = URL.parse(href, ORIGIN)
  if (!url) return null
  const match = VIDEO_PATH_PATTERN.exec(url.pathname)
  return match && ['https:', 'http:'].includes(url.protocol) && RUMBLE_HOSTS.includes(url.hostname)
    ? { id: match[1], url: `${ORIGIN}${url.pathname}` }
    : null
}

/**
 * Whether the page links to another page of the same listing, as its
 * pagination does.
 * @param {string} html
 * @param {string} path such as `/search/channel` or `/c/Name`
 * @param {number} page
 */
function linksToPage(html, path, page) {
  for (const [tag] of html.matchAll(/<(?:a|link)\b[^>]*>/gi)) {
    if (!tag.includes('page=')) continue
    const href = attribute(tag, 'href')
    if (!href) continue
    const url = URL.parse(href, ORIGIN)
    if (url && RUMBLE_HOSTS.includes(url.hostname) && url.pathname.toLowerCase() === path.toLowerCase() &&
      url.searchParams.get('page') === String(page)) return true
  }
  return false
}

/**
 * Loads a page, or returns null when Rumble doesn't know it.
 * @param {PlatformFetch} fetcher
 * @param {string} url
 * @param {AbortSignal} [signal]
 * @param {'text' | 'json'} [as]
 * @returns {Promise<any>} the page's HTML, or the JSON object
 */
async function request(fetcher, url, signal, as = 'text') {
  const response = await platformFetch(fetcher, url, {
    // Rumble's Cloudflare front answers requests without its cookie with a
    // redirect to the same page, so the session has to keep and send it
    credentials: 'include',
    headers: { Accept: as === 'json' ? 'application/json' : 'text/html' }
  }, signal)
  if (await isBrowserCheckResponse(response)) throw new PlatformBrowserCheckError(PLATFORM, url)
  return readPlatformResponse(response, 'Rumble', { as })
}

/**
 * @param {string} html a channel page
 * @param {string} id the requested channel ID
 * @returns {PlatformChannel}
 */
function parseChannelPage(html, id) {
  // Rumble redirects channel addresses in other letter case to the canonical
  // one, so the ID takes its case and matches the IDs in search results
  const canonical = channelIdFromLink(attribute(/<link\b[^>]*\srel\s*=\s*["']?canonical\b[^>]*>/i.exec(html)?.[0], 'href'))
  const channelId = canonical && canonical.toLowerCase() === id.toLowerCase() ? canonical : id

  const start = html.search(/<div\b[^>]*\sclass\s*=\s*["']?channel-header--container\b/i)
  const end = start === -1 ? -1 : html.indexOf('<section', start)
  const header = start === -1 ? '' : html.slice(start, end === -1 ? start + 30_000 : end)
  const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i.exec(header)
  const avatar = imageUrl(attribute(element(header, 'img', 'channel-header--img')?.tag, 'src'))
  const banner = imageUrl(attribute(element(header, 'img', 'channel-header--backsplash-img')?.tag, 'src'))
  const followerCount = parseCount(/(\d[\d,.]*\s*[kmb]?)\s*followers?\b/i.exec(text(header))?.[1])
  return {
    platform: PLATFORM,
    id: channelId,
    name: (heading && text(heading[1])) || channelId.split('/')[1],
    url: `${ORIGIN}/${channelId}`,
    ...(avatar ? { avatar } : {}),
    ...(banner ? { banner } : {}),
    ...(followerCount === undefined ? {} : { followerCount })
  }
}

/**
 * @param {any} video an entry of the video list of a channel page or the search
 * @param {PlatformChannel | null} channel the channel of the page
 * @param {number} now
 * @returns {PlatformItem | null}
 */
function parseListedVideo(video, channel, now) {
  if (!video || typeof video !== 'object' || (video.object_type !== undefined && video.object_type !== 'video')) return null
  const link = parseVideoLink(video.url) ?? parseVideoLink(video.relative_url)
  if (!link) return null
  // Channel pages can list videos of other channels, such as reposts
  const byId = channelIdFromLink(nonEmpty(video.by?.url) ?? nonEmpty(video.by?.relative_url))
  const own = channel && (!byId || byId.toLowerCase() === channel.id.toLowerCase()) ? channel : null
  const byName = nonEmpty(video.by?.name) ?? ''
  const authorAvatar = imageUrl(video.by?.thumb)
  const isLive = video.livestream_status === LIVE_STATUS_LIVE
  const scheduled = dateTimestamp(video.live_datetime) ?? dateTimestamp(video.upload_date)
  const isUpcoming = !isLive && video.livestream_status === LIVE_STATUS_UPCOMING && scheduled !== null && scheduled > now
  const viewCount = count(isLive ? video.watching_now : video.views)
  const duration = isLive || isUpcoming ? undefined : count(video.duration)
  return {
    platform: PLATFORM,
    id: link.id,
    url: link.url,
    title: nonEmpty(video.title) ?? link.id,
    author: own?.name || byName,
    channelId: own?.id ?? byId ?? '',
    ...(authorAvatar ? { authorAvatar } : {}),
    thumbnail: imageUrl(video.thumb),
    published: isUpcoming ? scheduled : dateTimestamp(video.upload_date),
    ...(duration ? { duration } : {}),
    ...(viewCount === undefined ? {} : { viewCount }),
    ...(isLive ? { isLive: /** @type {true} */ (true) } : {}),
    ...(isUpcoming ? { isUpcoming: /** @type {true} */ (true) } : {})
  }
}

/**
 * Rumble's notice for a channel without videos, in each language its pages
 * come in. Other languages get the English one. If Rumble changes the notice,
 * empty channels fail until this is updated, which keeps their items, rather
 * than a changed page emptying channels that have videos.
 */
const EMPTY_CHANNEL_NOTICES = new Set([
  'No videos found',
  'Keine Videos gefunden',
  'No se han encontrado vídeos',
  'Aucune vidéo trouvée',
  'Nenhum vídeo encontrado'
])

/**
 * The videos of a channel page. They're in JSON for the page's video grids,
 * which the page renders in the browser.
 * @param {string} html
 * @param {PlatformChannel} channel
 * @returns {PlatformItem[]}
 * @throws for pages without a grid that it can read, unless they show an
 * empty channel, so a changed page doesn't count as a channel without videos
 */
function parseChannelVideos(html, channel) {
  const now = Date.now()
  /** @type {Map<string, PlatformItem>} */
  const items = new Map()
  const grids = [...html.matchAll(/<rum-videos-grid\b[^>]*>\s*<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)]
  let readGrids = 0
  for (const [, json] of grids) {
    let videos
    try {
      videos = JSON.parse(json)?.items
    } catch {
      continue
    }
    if (!Array.isArray(videos)) continue
    readGrids++
    for (const video of videos) {
      const item = parseListedVideo(video, channel, now)
      if (item && !items.has(item.id)) items.set(item.id, item)
    }
  }
  // Empty channels have only Rumble's notice in their listing
  const listing = html.match(/<section\b[^>]*\bclass="[^"]*\bchannel-listing__container\b[^"]*"[^>]*>([\s\S]*?)<\/section\s*>/i)?.[1]
  const isEmptyChannel = grids.length === 0 && listing !== undefined && !listing.includes('<') && EMPTY_CHANNEL_NOTICES.has(text(listing))
  if (readGrids === 0 && !isEmptyChannel) throw new Error('The Rumble channel page has no videos it can read')
  return [...items.values()]
}

/**
 * Channel search shows avatars as background images of classes like
 * `user-image--img--id-0`, defined in the page's styles.
 * @param {string} html
 * @returns {PlatformResult[]}
 */
function parseChannelResults(html) {
  /** @type {Map<string, string>} */
  const avatars = new Map()
  for (const [, key, url] of html.matchAll(/\.user-image--img--id-([\w-]+)\s*\{\s*background-image:\s*url\(\s*["']?([^"')\s]+)["']?\s*\)/g)) {
    avatars.set(key, imageUrl(url))
  }

  /** @type {PlatformResult[]} */
  const results = []
  for (const [block] of html.matchAll(/<article\b[^>]*>[\s\S]*?<\/article\s*>/gi)) {
    const id = [...block.matchAll(/<a\b[^>]*>/gi)]
      .map(([tag]) => channelIdFromLink(attribute(tag, 'href')))
      .find(Boolean)
    if (!id || results.some(result => result.kind === 'channel' && result.channel.id === id)) continue
    const heading = /<h3\b[^>]*>([\s\S]*?)<\/h3\s*>/i.exec(block)
    const paragraph = /<p\b[^>]*>([\s\S]*?)<\/p\s*>/i.exec(block)
    const avatarKey = /\buser-image--img--id-([\w-]+)/.exec(block)?.[1]
    const avatar = avatarKey ? avatars.get(avatarKey) : undefined
    const description = paragraph ? text(paragraph[1]) : ''
    const followerCount = parseCount(/(\d[\d,.]*\s*[kmb]?)\s*followers?\b/i.exec(text(block))?.[1])
    results.push({
      kind: 'channel',
      channel: {
        platform: PLATFORM,
        id,
        name: (heading && text(heading[1])) || id.split('/')[1],
        url: `${ORIGIN}/${id}`,
        ...(avatar ? { avatar } : {}),
        ...(description ? { description } : {}),
        ...(followerCount === undefined ? {} : { followerCount })
      }
    })
  }
  return results
}

/** @type {Platform['getChannel']} */
async function getChannel(fetcher, id, signal) {
  if (!CHANNEL_ID_PATTERN.test(id)) return null
  const html = await request(fetcher, `${ORIGIN}/${id}`, signal)
  return html === null ? null : parseChannelPage(html, id)
}

/**
 * The channel's main page, since its videos tab leaves out live streams and
 * recorded broadcasts.
 * @type {Platform['getChannelPage']}
 */
async function getChannelPage(fetcher, channel, tab, continuation, signal) {
  const page = pageNumber(continuation)
  if (tab !== 'videos' || page === null || !CHANNEL_ID_PATTERN.test(channel.id)) return emptyPage()
  const path = `/${channel.id}`
  // Pages after the last one are missing
  const html = await request(fetcher, `${ORIGIN}${path}${page > 1 ? `?page=${page}` : ''}`, signal)
  return html === null ? emptyPage() : parseChannelVideoPage(html, channel, page)
}

/**
 * @param {string} html
 * @param {PlatformChannel} channel
 * @param {number} page
 * @returns {PlatformPage}
 */
function parseChannelVideoPage(html, channel, page) {
  return {
    results: parseChannelVideos(html, channel).map(item => ({ kind: 'item', item })),
    continuation: linksToPage(html, `/${channel.id}`, page + 1) ? String(page + 1) : null
  }
}

/**
 * The channel's page also lists its first videos.
 * @type {Platform['getChannelWithPage']}
 */
async function getChannelWithPage(fetcher, id, tab, signal) {
  if (!CHANNEL_ID_PATTERN.test(id)) return null
  const html = await request(fetcher, `${ORIGIN}/${id}`, signal)
  if (html === null) return null
  const channel = parseChannelPage(html, id)
  // Videos that fail to parse leave the channel shown, with the page to retry
  const page = new Promise(resolve => resolve(tab === 'videos' ? parseChannelVideoPage(html, channel, 1) : emptyPage()))
  page.catch(() => {})
  return { channel, page }
}

/** @type {Platform['getLatestItems']} */
async function getLatestItems(fetcher, channel, signal) {
  const { results } = await getChannelPage(fetcher, channel, 'videos', null, signal)
  return results
    .flatMap(result => result.kind === 'item' ? [result.item] : [])
    // Live streams keep the date they were created, which can be years ago
    .sort((a, b) => Number(Boolean(b.isLive)) - Number(Boolean(a.isLive)) || (b.published ?? 0) - (a.published ?? 0))
}

/**
 * @param {PlatformFetch} fetcher
 * @param {string} terms
 * @param {number} page
 * @param {AbortSignal} [signal]
 * @param {PlatformSearchOptions} [options]
 * @returns {Promise<PlatformPage>}
 */
async function searchVideos(fetcher, terms, page, signal, options) {
  const url = new URL('/service.php', ORIGIN)
  url.searchParams.set('name', 'media.search')
  // Without a version, it searches differently from the website
  url.searchParams.set('api', '7')
  url.searchParams.set('query', terms)
  const sort = SEARCH_SORTS[options?.sort ?? '']
  const date = SEARCH_DATES[options?.time ?? '']
  const duration = SEARCH_DURATIONS[options?.duration ?? '']
  if (sort) url.searchParams.set('sort', sort)
  if (date) url.searchParams.set('date', date)
  if (duration) url.searchParams.set('duration', duration)
  if (page > 1) url.searchParams.set('offset', String((page - 1) * VIDEO_SEARCH_PAGE_SIZE))
  const response = await request(fetcher, url.href, signal, 'json')
  // Errors come as a successful response without items
  const videos = response?.data?.items
  if (!Array.isArray(videos)) throw new Error('Rumble returned no search results')
  const now = Date.now()
  /** @type {Map<string, PlatformItem>} */
  const items = new Map()
  for (const video of videos) {
    const item = parseListedVideo(video, null, now)
    if (item && !items.has(item.id)) items.set(item.id, item)
  }
  // A changed format doesn't count as a search without results
  if (videos.length > 0 && items.size === 0) throw new Error('Rumble returned no search results it can read')
  return {
    results: [...items.values()].map(item => ({ kind: 'item', item })),
    continuation: response.data.has_more === true ? String(page + 1) : null
  }
}

/** @type {Platform['search']} */
async function search(fetcher, query, type, continuation, signal, options) {
  const page = pageNumber(continuation)
  const terms = query.trim()
  if (page === null || !terms) return emptyPage()
  if (type === 'videos') return searchVideos(fetcher, terms, page, signal, options)
  if (type !== 'channels') return emptyPage()
  const url = new URL(CHANNEL_SEARCH_PATH, ORIGIN)
  url.searchParams.set('q', terms)
  if (page > 1) url.searchParams.set('page', String(page))
  const html = await request(fetcher, url.href, signal)
  if (html === null) return emptyPage()
  return {
    results: parseChannelResults(html),
    continuation: linksToPage(html, CHANNEL_SEARCH_PATH, page + 1) ? String(page + 1) : null
  }
}

/** @type {Platform} */
const rumble = {
  ...getPlatformMetadata(PLATFORM),
  parseChannelUrl,
  // Rumble's playlists aren't supported
  getChannel,
  getChannelPage,
  getChannelWithPage,
  getLatestItems,
  search,
  getPlaylist: async () => ({ playlist: null, page: emptyPage() })
}

export default rumble
