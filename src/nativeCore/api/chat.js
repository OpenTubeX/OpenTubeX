// @ts-check
// Live chat and chat replay of an open Watch page. `chat.open` returns the
// messages so far, and `chat.changes` events then change that list. An event
// whose revision is not one more than the last means that the app missed one,
// so it opens the chat again.
import { defineSlices } from '../slices.js'
import { emit } from '../transport.js'
import { findSession, getSession } from '../watch/sessions.js'
import { pageMethods, pageSlice, useWatch } from './watch.js'

/** @typedef {import('./watch.js').SessionInput} SessionInput */
/** @typedef {SessionInput & { reader: string }} ReaderInput `reader` names the panel that shows the chat */

export const chatApi = {
  ...pageMethods('chat', ['enable', 'select', 'translate', 'reveal', 'follow'], watch => watch.chatActions),
  /** @param {ReaderInput} input @returns {Promise<{ revision: number, messages: import('../watch/chatFeed.js').ChatMessage[] }>} */
  'chat.open': async input => {
    const { getChat } = await useWatch()
    return getChat(getSession(input)).tools.open(input.reader, (/** @type {import('../watch/chatFeed.js').ChatChange} */ change) =>
      emit('chat.changes', { sessionId: input.sessionId, ...change }))
  },
  /** Stops the events once no panel shows the chat, which goes on, so that it is current when it shows again. @param {ReaderInput} input */
  'chat.close': input => findSession(input)?.parts.chat?.tools.close(input.reader),
}

defineSlices({
  'chat.state': pageSlice((watch, session) => watch.chatView(session)),
})
