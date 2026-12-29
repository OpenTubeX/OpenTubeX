// @ts-check
// The page for media of other sites, and its Twitch chat. `watch.open` runs it
// like a Watch page, and the methods and slices of `watch.*`, `transcript.*`
// and `watchPlaylist.*` work with it as well.
//
// `twitchChat.open` returns the messages so far, and `twitchChat.changes`
// events then change that list. An event whose revision is not one more than
// the last means that the app missed one, so it opens the chat again.
import { readChatImage } from '../media/chatImages.js'
import { chatActions, chatEmotes, chatState, composerState, getChat, rewardsState, userState } from '../media/chatView.js'
import { mediaActions } from '../media/mediaActions.js'
import { mediaPage } from '../media/mediaView.js'
import { MediaSession } from '../media/MediaSession.js'
import { emit } from '../transport.js'
import { findSession, getSession } from '../watch/sessions.js'

/** @typedef {{ sessionId: string }} SessionInput */
/** @typedef {SessionInput & { reader: string }} ReaderInput `reader` names the panel that shows the chat */

/** @param {SessionInput} input @returns {MediaSession | null} */
function findMedia(input) {
  const session = findSession(input)
  return session instanceof MediaSession ? session : null
}

/** @param {SessionInput} input */
function getMedia(input) {
  const session = getSession(input)
  if (!(session instanceof MediaSession)) throw new Error('The page shows a video of YouTube')
  return session
}

/**
 * @param {string} area
 * @param {Record<string, (session: MediaSession, input: any) => unknown>} actions
 */
const methods = (area, actions) => Object.fromEntries(Object.entries(actions)
  .map(([name, run]) => [`${area}.${name}`, (/** @type {SessionInput} */ input) => run(getMedia(input), input)]))

/** @param {(session: MediaSession) => unknown} read @returns {(input: SessionInput) => unknown} null while no such page is open */
const slice = read => input => {
  const session = findMedia(input)
  return session && read(session)
}

export const mediaApi = {
  ...methods('media', mediaActions),
  ...methods('twitchChat', chatActions),
  /** @param {ReaderInput} input */
  'twitchChat.open': input => getChat(getMedia(input)).tools.feed.open(input.reader, (/** @type {import('../media/chatMessages.js').ChatChange} */ change) =>
    emit('twitchChat.changes', { sessionId: input.sessionId, ...change })),
  /** Stops the events once no panel shows the chat. New messages then wait until one does. @param {ReaderInput} input */
  'twitchChat.close': input => findMedia(input)?.parts.chat?.tools.feed.close(input.reader),
  /** A page of the emote picker, or of the emotes that a reward unlocks. @param {SessionInput & Parameters<typeof chatEmotes>[1]} input */
  'twitchChat.emotes': input => chatEmotes(getMedia(input), input),
  /** An image that came with a saved chat, which only the core can read, in Base64. @param {{ url: string }} input */
  'twitchChat.image': ({ url }) => readChatImage(url),
}

export const mediaSlices = {
  'media.page': slice(mediaPage),
  'twitchChat.state': slice(chatState),
  'twitchChat.composer': slice(composerState),
  'twitchChat.rewards': slice(rewardsState),
  'twitchChat.user': slice(userState),
}
