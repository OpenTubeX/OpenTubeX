// @ts-check
// Live chat and its replay, from the WebView interface's panel, which polls,
// buffers replays ahead of the video and translates.
import i18n from '../../../renderer/i18n/index'
import store from '../../../renderer/store/index'
import { readPart } from './video.js'

/** @type {any} */
const t = i18n.global.t

/** @param {import('../WatchSession.js').WatchSession} session */
export function getChat(session) {
  const part = session.parts.chat
  if (!part) throw new Error('No live chat is open')
  return part
}

/** @param {import('../WatchSession.js').WatchSession} session */
export function chatView(session) {
  const chat = readPart(session, 'chat')
  if (!chat) return null
  const { getters } = store
  return {
    title: chat.isReplay ? t('Video.Live Chat Replay') : t('Video.Live Chat'),
    isReplay: chat.isReplay,
    loading: chat.isLoading,
    error: chat.hasError ? { message: chat.errorMessage, canEnable: chat.showEnableChat, canRetry: chat.chatFailed } : null,
    watching: !chat.isReplay && chat.watchingCount !== null && !chat.hideVideoViews
      ? t('Global.Counts.Watching Count', { count: chat.formattedWatchingCount }, chat.watchingCount)
      : null,
    canFilter: chat.canFilter,
    filter: getters.getLiveChatFilter,
    showsTimestamps: chat.showLiveChatTimestamps,
    translates: chat.translationEnabled,
    translatesAutomatically: chat.autoTranslateChat,
    popoutUrl: chat.isReplay ? null : `https://www.youtube.com/live_chat?is_popout=1&v=${encodeURIComponent(chat.props.videoId)}`,
    superChats: chat.superChatComments.map(chat.tools.toMessage),
    /** The tapped message, and whether it is in another language. */
    active: chat.activeRow
      ? { id: chat.activeRow.dataset.messageId, translatable: chat.offersTranslation(chat.activeRow.dataset.messageId), label: chat.activeTranslateLabel }
      : null,
  }
}

export const chatActions = {
  /** Loads the chat after an error, or from YouTube with another backend. @param {import('../WatchSession.js').WatchSession} session */
  enable: session => getChat(session).enableLiveChat(),
  /** Marks the message that the user tapped, or none. @param {import('../WatchSession.js').WatchSession} session @param {{ id: string | null }} input */
  select(session, { id }) {
    // The shared code follows the row of the list, of which it only reads the message
    getChat(session).activeRow.value = id === null ? null : { dataset: { messageId: id } }
  },
  /** Translates a message, or shows its original again. @param {import('../WatchSession.js').WatchSession} session @param {{ id: string }} input */
  translate(session, { id }) {
    const chat = getChat(session)
    const comment = chat.findComment(id)
    if (comment) return chat.toggleTranslation(comment.id, comment.translationText)
  },
  /** Shows what a removed message said. @param {import('../WatchSession.js').WatchSession} session @param {{ id: string }} input */
  reveal(session, { id }) {
    const chat = getChat(session)
    const comment = chat.findComment(id)
    if (comment) chat.revealComment(comment)
  },
  /**
   * Whether the list follows new messages. While the user reads older ones, it
   * keeps more of them and changes less often.
   * @param {import('../WatchSession.js').WatchSession} session
   * @param {{ following: boolean }} input
   */
  follow(session, { following }) {
    const { liveChatList } = getChat(session)
    if (following) liveChatList.returnToLiveEdge()
    else liveChatList.stayAtEnd = false
  },
}
