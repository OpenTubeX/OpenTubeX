import Autolinker from 'autolinker'
import { isVideoId } from '../../sharedUtils.js'
import { getVideoParamsFromUrl } from './utils'

/**
 * The videos that the links in a text open, such as links copied from a chat
 * together with other text. Each video appears once, in the order of its first link.
 * @param {string} text
 * @returns {string[]}
 */
export function extractLinkedVideoIds(text) {
  // Setting a single-line field's value removes line breaks instead of turning them
  // into spaces, which joins links that were on separate lines.
  const separated = text.replaceAll(/(?<=\S)(?=https?:\/\/)/gi, ' ')
  const videoIds = new Set()
  for (const match of Autolinker.parse(separated, { email: false, phone: false, mention: false, hashtag: false })) {
    if (match.getType() !== 'url') continue
    const { videoId } = getVideoParamsFromUrl(match.getUrl())
    if (isVideoId(videoId)) videoIds.add(videoId)
  }
  return [...videoIds]
}
