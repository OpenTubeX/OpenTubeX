import { getChatPage, parseTwitchChatFile } from '../helpers/twitchChatFileFormat.js'

/**
 * Keeps the messages of a saved chat, of which a long stream has hundreds of
 * thousands, and hands out the few that the replay shows.
 * @type {import('../helpers/twitchChatFileFormat.js').ChatMessage[]}
 */
let messages = []

globalThis.addEventListener('message', async ({ data }) => {
  const { id, file, position } = data
  try {
    if (file) {
      const { messages: read, ...details } = await parseTwitchChatFile(file)
      messages = read
      globalThis.postMessage({ id, result: details })
    } else {
      globalThis.postMessage({ id, result: getChatPage(messages, position) })
    }
  } catch (error) {
    globalThis.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
})
