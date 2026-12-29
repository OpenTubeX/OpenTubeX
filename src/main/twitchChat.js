import { net } from 'electron'
import { fetchTwitchChatReplayPage } from '../twitchGql'
import { fetchTwitchLiveVod, fetchTwitchSubOnlyVod } from '../twitchSubOnlyVod'
import { fetchTwitchAdFreeLivePlaylist } from '../twitchLiveAds'
import { isTwitchAccessToken } from '../twitchAccount'
import { TWITCH_ID_PATTERN } from '../twitchUrls'

export async function handleTwitchSubOnlyVod(event, videoId) {
  if (typeof videoId !== 'string' || !TWITCH_ID_PATTERN.test(videoId)) return null
  return fetchTwitchSubOnlyVod(videoId, (url, options) => net.fetch(url, options))
}

export async function handleTwitchLiveVod(event, login) {
  if (typeof login !== 'string') return null
  return fetchTwitchLiveVod(login, (url, options) => net.fetch(url, options))
}

export async function handleTwitchAdFreeLivePlaylist(event, login, allowAds, accessToken) {
  if (typeof login !== 'string' || typeof allowAds !== 'boolean' ||
    (accessToken !== null && !isTwitchAccessToken(accessToken))) return null
  return fetchTwitchAdFreeLivePlaylist(login, (url, options) => net.fetch(url, options), allowAds, accessToken)
}

export async function handleTwitchChatReplayPage(event, videoId, position) {
  if (typeof videoId !== 'string' || !TWITCH_ID_PATTERN.test(videoId)) return null
  const isCursor = typeof position === 'string' && position.length < 2048
  if (!isCursor && !(Number.isInteger(position) && position >= 0 && position <= 864000)) return null
  return fetchTwitchChatReplayPage((url, options) => net.fetch(url, options), videoId, position)
}
