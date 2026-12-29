import { capacitorHttpFetch } from '../../helpers/api/capacitor-http'
import { fetchTwitchChatReplayPage } from '../../../twitchGql'
import { parseTwitchReplayPage } from './twitchChat'

/**
 * A page of the chat replay of a video from Twitch.
 * @param {string} videoId
 * @param {number} position the second it starts at, or `next` of the page before it
 * @returns {Promise<{ messages: object[], channelId: string | null, next: number | null }>} `next` is null for the last page
 */
export async function getTwitchReplayPage(videoId, position) {
  const { messages, channelId, cursor } = parseTwitchReplayPage(process.env.IS_CAPACITOR
    ? await fetchTwitchChatReplayPage(capacitorHttpFetch, videoId, position)
    : await window.ftElectron.twitchChatReplayPage(videoId, position))
  return {
    messages,
    channelId,
    next: cursor ? Math.max(position + 1, Math.floor(messages.at(-1)?.offset ?? position)) : null
  }
}
