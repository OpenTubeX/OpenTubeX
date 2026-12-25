import bilibili from '../platforms/bilibili.js'
import dailymotion from '../platforms/dailymotion.js'
import kick from '../platforms/kick.js'
import soundcloud from '../platforms/soundcloud.js'
import twitch from '../platforms/twitch.js'
import { httpsUrl } from '../platforms/normalize.js'
import { readLimitedText } from '../platforms/request.js'
import { findPlatformByHost } from '../platforms/routes.js'
import { withRequestTimeout } from '../sharedUtils.js'
import { getKickChannelUrl, isKickSlug } from '../kickUrls.js'
import { TWITCH_GQL_URL } from '../twitchGql.js'
import { isTwitchLogin, TWITCH_EMBED_HOSTS, TWITCH_HOSTS } from '../twitchUrls.js'

const MAX_RESPONSE_BYTES = 1_000_000
const REQUEST_TIMEOUT_MS = 3000
/** The only hosts that the platforms' channel lookups may request */
const PLATFORM_API_HOSTS = { twitch: new URL(TWITCH_GQL_URL).host, dailymotion: 'api.dailymotion.com', bilibili: 'app.bilibili.com', bilibiliLive: 'api.live.bilibili.com', kick: 'kick.com' }

/**
 * @typedef {(url: string, options: RequestInit) => Promise<Response>} Fetcher
 */

/**
 * A fetch for a platform's channel lookup that only requests the platform's
 * API, follows no redirects, gives up after a few seconds, and reads at most
 * a megabyte, as these requests come from addresses that yt-dlp extracted.
 * @param {Fetcher} fetchPage
 * @param {string} host the API's
 * @returns {Fetcher}
 */
export function boundedPlatformFetch(fetchPage, host) {
  return async (url, init) => {
    if (new URL(url).host !== host) throw new Error(`Creator lookups may not request ${new URL(url).host}`)
    const response = await fetchPage(url, {
      ...init,
      credentials: 'omit',
      redirect: 'manual',
      signal: withRequestTimeout(init?.signal ?? undefined, REQUEST_TIMEOUT_MS)
    })
    // Redirects and other failures fail the lookup unread
    if (!response.ok) {
      await response.body?.cancel()
      return response
    }
    const contentType = response.headers.get('content-type')
    return new Response(await readLimitedText(response, MAX_RESPONSE_BYTES), {
      status: response.status,
      headers: contentType ? { 'Content-Type': contentType } : {}
    })
  }
}

/**
 * Names the streamer of a Bilibili live room, whose metadata from yt-dlp names
 * nobody, so that its page links the streamer's channel like videos do.
 * @param {Record<string, unknown>} info
 * @param {Fetcher} fetchPage
 * @returns {Promise<Record<string, unknown>>} the metadata, with the streamer where they were found
 */
export async function completeYtDlpCreator(info, fetchPage) {
  if (info.uploader_id) return info
  let roomId
  try {
    const pageUrl = new URL(info.webpage_url)
    roomId = pageUrl.protocol === 'https:' && pageUrl.hostname === 'live.bilibili.com'
      ? pageUrl.pathname.match(/^\/(?:blanc\/)?([1-9]\d{0,15})$/)?.[1]
      : undefined
  } catch {
    return info
  }
  if (!roomId) return info
  try {
    const fetchRoom = boundedPlatformFetch(fetchPage, PLATFORM_API_HOSTS.bilibiliLive)
    const response = await fetchRoom(`https://${PLATFORM_API_HOSTS.bilibiliLive}/live_user/v1/UserInfo/get_anchor_in_room?roomid=${roomId}`, {})
    const anchor = response.ok ? (await response.json())?.data?.info : null
    const uid = Number.isSafeInteger(anchor?.uid) && anchor.uid > 0 ? String(anchor.uid) : null
    if (!uid) return info
    const name = typeof anchor.uname === 'string' ? anchor.uname.trim() : ''
    // Bilibili links some images over plain HTTP or without a scheme
    const avatar = httpsUrl(typeof anchor.face === 'string' ? anchor.face.replace(/^(?:http:)?\/\//, 'https://') : '')
    return {
      ...info,
      uploader_id: uid,
      ...(name && !info.uploader ? { uploader: name } : {}),
      ...(avatar && !info.uploader_avatar ? { uploader_avatar: avatar } : {})
    }
  } catch {
    return info
  }
}

/**
 * Resolve a creator image from yt-dlp metadata or a public creator profile.
 * Only known first-party endpoints are requested; arbitrary extractor URLs
 * must not become main-process network requests.
 * @param {Record<string, unknown>} info
 * @param {Fetcher} fetchPage
 * @param {{ skipPlatforms?: boolean }} [options] `skipPlatforms` leaves out the creators whose
 *   channels the media page finds and loads itself, so playback does not wait for them
 * @returns {Promise<string | null>}
 */
export async function resolveYtDlpCreatorAvatarUrl(info, fetchPage, { skipPlatforms = false } = {}) {
  const supplied = httpsUrl(info.channel_thumbnail) || httpsUrl(info.channel_avatar) ||
    httpsUrl(info.uploader_thumbnail) || httpsUrl(info.uploader_avatar)
  if (supplied) return supplied
  // The address that the media page looks the channel up with
  const creatorUrl = (info.channel ? info.channel_url : info.uploader_url) || getCreatorUrl(info)
  if (skipPlatforms && [twitch, soundcloud, dailymotion, bilibili, kick].some(platform => platform.parseChannelUrl(creatorUrl))) return null

  let pageUrl
  try {
    pageUrl = new URL(info.webpage_url)
  } catch {
    return null
  }
  if (pageUrl.protocol !== 'https:') return null

  try {
    const twitchCreatorUrl = getTwitchCreatorUrl(info)
    if (twitchCreatorUrl) {
      // An @ keeps all-digit logins apart from user IDs
      const channel = await twitch.getChannel(boundedPlatformFetch(fetchPage, PLATFORM_API_HOSTS.twitch), `@${new URL(twitchCreatorUrl).pathname.slice(1)}`)
      return channel?.avatar || null
    }
    // Without an xid, yt-dlp gives the owner's screen name, which can be another user's username
    const dailymotionCreatorUrl = getDailymotionCreatorUrl(info)
    if (dailymotionCreatorUrl) {
      const channel = await dailymotion.getChannel(boundedPlatformFetch(fetchPage, PLATFORM_API_HOSTS.dailymotion), new URL(dailymotionCreatorUrl).pathname.slice(1))
      return channel?.avatar || null
    }
    const bilibiliCreatorUrl = getBilibiliCreatorUrl(info)
    if (bilibiliCreatorUrl) {
      const channel = await bilibili.getChannel(boundedPlatformFetch(fetchPage, PLATFORM_API_HOSTS.bilibili), new URL(bilibiliCreatorUrl).pathname.slice(1))
      return channel?.avatar || null
    }
    const kickCreatorUrl = getKickCreatorUrl(info)
    if (kickCreatorUrl) {
      // The feed waits for the avatar, so it doesn't wait for Kick's rate limit
      const channel = await kick.getChannel(boundedPlatformFetch(fetchPage, PLATFORM_API_HOSTS.kick), new URL(kickCreatorUrl).pathname.slice(1),
        AbortSignal.timeout(REQUEST_TIMEOUT_MS))
      return channel?.avatar || null
    }
    return await scrapeCreatorAvatar(pageUrl, httpsUrl(info.uploader_url), fetchPage)
  } catch {
    return null
  }
}

/**
 * The avatar on the profile page of a SoundCloud or TikTok creator, whose
 * platforms have no lookup.
 * @param {URL} pageUrl
 * @param {string} uploaderUrl
 * @param {Fetcher} fetchPage
 */
async function scrapeCreatorAvatar(pageUrl, uploaderUrl, fetchPage) {
  if (!uploaderUrl) return null
  const profileHost = new URL(uploaderUrl).hostname
  const source = ['soundcloud', 'tiktok'].find(site =>
    [`${site}.com`, `www.${site}.com`].includes(pageUrl.hostname) && [`${site}.com`, `www.${site}.com`].includes(profileHost))
  if (!source) return null

  const response = await fetchPage(uploaderUrl, {
    credentials: 'omit',
    redirect: 'manual',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  })
  if (!response.ok || !(response.headers.get('content-type') ?? '').includes('text/html')) return null
  const body = await readLimitedText(response, MAX_RESPONSE_BYTES)

  if (source === 'tiktok') {
    const script = body.match(/<script\b[^>]*\bid=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1]
    const avatar = script?.match(/"avatarThumb":"((?:\\.|[^"\\])*)"/)?.[1]
    return avatar ? httpsUrl(JSON.parse(`"${avatar}"`)) || null : null
  }

  const imageMeta = [...body.matchAll(/<meta\b[^>]*>/gi)].find(([tag]) =>
    /\b(?:property|name)=["']og:image["']/i.test(tag))?.[0]
  const imageUrl = httpsUrl(imageMeta?.match(/\bcontent=["']([^"']+)/i)?.[1]?.replaceAll('&amp;', '&'))
  return imageUrl.includes('/avatars-') ? imageUrl : null
}

/** @param {Record<string, unknown>} info */
export function getTwitchCreatorUrl(info) {
  try {
    const pageUrl = new URL(info.webpage_url)
    if (pageUrl.protocol !== 'https:' || ![...TWITCH_HOSTS, ...TWITCH_EMBED_HOSTS].includes(pageUrl.hostname)) return null
    // Clips name the broadcaster's display name, which can differ from the
    // login, and their uploader is whoever made the clip. The clip page names the login.
    const clipLogin = pageUrl.pathname.match(/^\/([^/]+)\/clip\//)?.[1]
    const isClip = pageUrl.hostname === 'clips.twitch.tv' || clipLogin !== undefined
    const login = [clipLogin, isClip ? info.channel : info.channel ?? info.uploader_id].find(isTwitchLogin)
    return login ? `https://www.twitch.tv/${login.toLowerCase()}` : null
  } catch {
    return null
  }
}

/**
 * Dailymotion media name their owner's xid, whose page redirects to the
 * owner's username.
 * @param {Record<string, unknown>} info
 */
export function getDailymotionCreatorUrl(info) {
  try {
    const pageUrl = new URL(info.webpage_url)
    if (pageUrl.protocol !== 'https:' || findPlatformByHost(pageUrl.hostname)?.id !== 'dailymotion') return null
    return typeof info.uploader_id === 'string' && /^x[a-z\d]{1,19}$/i.test(info.uploader_id)
      ? `https://www.dailymotion.com/${info.uploader_id}`
      : null
  } catch {
    return null
  }
}

/**
 * Bilibili videos name their uploader's mid, and live rooms after `completeYtDlpCreator`.
 * @param {Record<string, unknown>} info
 */
export function getBilibiliCreatorUrl(info) {
  try {
    const pageUrl = new URL(info.webpage_url)
    if (pageUrl.protocol !== 'https:' || findPlatformByHost(pageUrl.hostname)?.id !== 'bilibili') return null
    return typeof info.uploader_id === 'string' && /^[1-9]\d{0,19}$/.test(info.uploader_id)
      ? `https://space.bilibili.com/${info.uploader_id}`
      : null
  } catch {
    return null
  }
}

/**
 * Kick media name their channel's slug.
 * @param {Record<string, unknown>} info
 */
export function getKickCreatorUrl(info) {
  try {
    const pageUrl = new URL(info.webpage_url)
    if (pageUrl.protocol !== 'https:' || findPlatformByHost(pageUrl.hostname)?.id !== 'kick') return null
    const slug = typeof info.uploader_id === 'string' ? info.uploader_id.toLowerCase() : null
    return isKickSlug(slug) ? getKickChannelUrl(slug) : null
  } catch {
    return null
  }
}

/**
 * The creator's page on platforms whose metadata from yt-dlp doesn't link it.
 * @param {Record<string, unknown>} info
 */
export function getCreatorUrl(info) {
  return getTwitchCreatorUrl(info) ?? getDailymotionCreatorUrl(info) ?? getBilibiliCreatorUrl(info) ?? getKickCreatorUrl(info)
}
