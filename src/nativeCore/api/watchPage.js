// @ts-check
// Everything a watch page needs, which loads with the first one.
import { chatApi } from './chat.js'
import { commentsApi } from './comments.js'
import { playlistSessionApi } from './playlistSession.js'
import { sponsorBlockApi } from './sponsorblock.js'
import { transcriptApi } from './transcript.js'
import { watchApi } from './watch.js'

export const watchPageApi = {
  ...watchApi,
  ...commentsApi,
  ...chatApi,
  ...playlistSessionApi,
  ...transcriptApi,
  ...sponsorBlockApi,
}
