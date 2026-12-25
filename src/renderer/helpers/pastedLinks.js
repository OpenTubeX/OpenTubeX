import Autolinker from 'autolinker'
import { isVideoId } from '../../sharedUtils.js'
import { checkYoutubeChannelId } from './channels'
import { shouldOpenExternalMediaUrl } from './externalMediaUrlChecks.js'

/**
 * @typedef {object} PastedLink
 * @property {'video' | 'channel' | 'playlist' | 'hashtag'} type
 * @property {string} id the video or playlist ID, the hashtag as in the URL, or the channel's ID, handle or name
 * @property {string} url the link as it was pasted
 * @property {string} path the route it opens
 * @property {Record<string, string>} [query]
 */

/**
 * @param {string} url
 * @param {any} info what `getYoutubeUrlInfo` found at the URL
 * @param {string} invidiousInstanceUrl
 * @returns {PastedLink | null}
 */
function toPastedLink(url, info, invidiousInstanceUrl) {
  // Other sites have pages at the paths of YouTube's channel names and hashtags
  const fromOtherSite = () => shouldOpenExternalMediaUrl(url, invidiousInstanceUrl)
  switch (info.urlType) {
    case 'video':
      return isVideoId(info.videoId) ? { type: 'video', id: info.videoId, url, path: `/watch/${info.videoId}` } : null
    case 'channel':
      return checkYoutubeChannelId(info.channelId) || !fromOtherSite()
        ? { type: 'channel', id: info.channelId, url, path: `/channel/${info.channelId}/${info.subPath}`, query: { url: info.url } }
        : null
    case 'playlist':
      return { type: 'playlist', id: info.playlistId, url, path: `/playlist/${info.playlistId}`, query: info.query }
    case 'hashtag':
      return fromOtherSite()
        ? null
        : { type: 'hashtag', id: info.hashtag.toLowerCase(), url, path: `/hashtag/${encodeURIComponent(info.hashtag)}` }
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
  // into spaces, which joins links that were on separate lines.
  const separated = text.replaceAll(/(?<=\S)(?=https?:\/\/)/gi, ' ')
  /** @type {Map<string, PastedLink>} */
  const links = new Map()
  for (const match of Autolinker.parse(separated, { email: false, phone: false, mention: false, hashtag: false })) {
    if (match.getType() !== 'url') continue
    const url = match.getUrl()
    const link = toPastedLink(url, await getUrlInfo(url), invidiousInstanceUrl)
    if (link === null) continue
    // Channels can have the same name at /c/ and /user/, and handles ignore their case
    const key = `${link.type} ${link.type === 'channel' ? link.query.url.toLowerCase() : link.id}`
    if (!links.has(key)) links.set(key, link)
  }
  return [...links.values()]
}
