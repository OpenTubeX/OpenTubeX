import { capacitorHttpFetch } from '../../helpers/api/capacitor-http'
import { fetchTwitchChatReplayPage } from '../../../twitchGql'

export async function getTwitchReplayPage(videoId, position) {
  if (!process.env.IS_CAPACITOR) return window.ftElectron.twitchChatReplayPage(videoId, position)
  return fetchTwitchChatReplayPage(capacitorHttpFetch, videoId, position)
}
