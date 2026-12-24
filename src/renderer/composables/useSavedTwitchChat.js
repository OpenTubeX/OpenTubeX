import { onScopeDispose, ref, shallowRef } from 'vue'

import { openTwitchChatFile } from '../helpers/twitchChatFile'

/**
 * @typedef {import('../helpers/twitchChatFile').OpenChatFile} OpenChatFile
 *
 * @typedef {object} SavedTwitchChat
 * @property {Promise<OpenChatFile | null>} opened the file, null when it can't be read
 * @property {import('vue').ShallowRef<OpenChatFile | null>} file null until it is read
 * @property {import('vue').Ref<boolean>} loading
 */

/**
 * The saved chat of the downloaded Twitch VOD that a page plays.
 */
export function useSavedTwitchChat() {
  /** @type {import('vue').ShallowRef<SavedTwitchChat | null>} */
  const savedChat = shallowRef(null)
  let close = () => {}

  /** @param {string} url */
  function openChat(url) {
    closeChat()
    const file = shallowRef(null)
    const loading = ref(true)
    let closed = false
    const opened = openTwitchChatFile(url).then(result => {
      if (closed) {
        result.close()
        return null
      }
      file.value = result
      return result
    }, error => {
      console.warn('The saved chat could not be read, so the replay loads from Twitch', error)
      return null
    }).finally(() => { loading.value = false })
    close = () => {
      closed = true
      file.value?.close()
    }
    savedChat.value = { opened, file, loading }
    return opened
  }

  function closeChat() {
    close()
    close = () => {}
    savedChat.value = null
  }

  onScopeDispose(closeChat)
  return { savedChat, openChat, closeChat }
}
