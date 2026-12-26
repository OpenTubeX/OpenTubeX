import Autolinker from 'autolinker'
import { isVideoId } from '../../sharedUtils.js'
import { checkYoutubeChannelId } from './channels'
import { isYtDlpMediaUrl } from '../../ytDlpMediaUrl.js'
import { shouldOpenExternalMediaUrl } from './externalMediaUrlChecks.js'

/**
 * @typedef {object} PastedLink
 * @property {'video' | 'channel' | 'playlist' | 'hashtag'} type
 * @property {string} id the video or playlist ID, the hashtag as in the URL, or the channel's ID, handle or name
 * @property {string} text the link as it was pasted
 * @property {string} path the route it opens
 * @property {Record<string, string>} [query]
 */

/**
 * @param {string} text the link as it was pasted
 * @param {string} url
 * @param {any} info what `getYoutubeUrlInfo` found at the URL
 * @param {string} invidiousInstanceUrl
 * @returns {PastedLink | null}
 */
function toPastedLink(text, url, info, invidiousInstanceUrl) {
  // Other sites have pages at the paths of YouTube's channel names and hashtags
  const fromOtherSite = () => shouldOpenExternalMediaUrl(url, invidiousInstanceUrl)
  switch (info.urlType) {
    case 'video':
      return isVideoId(info.videoId) ? { type: 'video', id: info.videoId, text, path: `/watch/${info.videoId}` } : null
    case 'channel':
      return checkYoutubeChannelId(info.channelId) || !fromOtherSite()
        ? { type: 'channel', id: info.channelId, text, path: `/channel/${info.channelId}/${info.subPath}`, query: { url: info.url } }
        : null
    case 'playlist':
      // The ID becomes a part of the request's path on Invidious
      return /^[\w-]+$/.test(info.playlistId) && (info.playlistId.startsWith('PL') || !fromOtherSite())
        ? { type: 'playlist', id: info.playlistId, text, path: `/playlist/${info.playlistId}`, query: info.query }
        : null
    case 'hashtag':
      return fromOtherSite()
        ? null
        : { type: 'hashtag', id: info.hashtag.toLowerCase(), text, path: `/hashtag/${encodeURIComponent(info.hashtag)}` }
    default:
      return null
  }
}

/**
 * The videos, channels, playlists and hashtags that a text links to, such as
 * links copied from a chat together with other text. Each one appears once, in
 * the order of its first link.
 * @param {string} text
 * @param {(url: string) => Promise<any>} getUrlInfo the `getYoutubeUrlInfo` action
 * @param {string} invidiousInstanceUrl
 * @returns {Promise<PastedLink[]>}
 */
export async function extractPastedLinks(text, getUrlInfo, invidiousInstanceUrl) {
  // Setting a single-line field's value removes line breaks instead of turning them
  // into spaces, which joins links that were on separate lines. A link in another
  // one's query, such as a search for links, belongs to it.
  const separated = text.replaceAll(/(?<=\S)(?<![?&][^\s=&]+=|\+)(?=https?:\/\/)/gi, ' ')
  /** @type {Map<string, PastedLink>} */
  const links = new Map()
  for (const match of Autolinker.parse(separated, { email: false, phone: false, mention: false, hashtag: false })) {
    if (match.getType() !== 'url') continue
    // With a scheme, also when the pasted link has none
    const url = match.getUrl()
    // Links that this rejects would pass as ones from YouTube below
    if (!isYtDlpMediaUrl(url)) continue
    const link = toPastedLink(match.getMatchedText(), url, await getUrlInfo(url), invidiousInstanceUrl)
    if (link === null) continue
    let key = `${link.type} ${link.id}`
    // Channels can have the same name at /c/ and /user/. Unlike IDs, names ignore their case.
    if (link.type === 'channel' && !checkYoutubeChannelId(link.id)) key = `channel ${link.query.url.toLowerCase()}`
    if (!links.has(key)) links.set(key, link)
  }
  return [...links.values()]
}
