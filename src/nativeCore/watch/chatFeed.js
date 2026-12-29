// @ts-check
// Sends a live chat to the interface as changes to the list it already has. A
// busy chat changes several times a second, which would be too much to send
// whole each time.
import { watch } from 'vue'
import { resolveColorValue } from '../../renderer/helpers/colors'
import { cachedSpans, htmlToSpans } from './richText.js'

/** Of a Super Chat whose theme color is gone. */
const FALLBACK_COLOR = '#039be5'

/** @typedef {{ status: string, text?: string }} Translation */

/** Only one that shows, not that a message needs none. @param {Translation | undefined} translation */
const shownTranslation = translation => translation?.status === 'loading' || translation?.status === 'shown' ? translation : undefined

/** @param {any} comment @param {boolean} revealed @param {Translation | undefined} translation */
function describe(comment, revealed, translation) {
  const { author } = comment
  return {
    id: comment.id,
    time: comment.timestampText || null,
    author: {
      id: author.id,
      name: author.name,
      thumbnail: author.thumbnailUrl ?? null,
      isOwner: author.isOwner === true,
      isModerator: author.isModerator === true,
      isVerified: author.isVerified === true,
      isMember: author.isMember === true,
    },
    badge: comment.badge?.url ? { url: comment.badge.url, label: comment.badge.tooltip ?? '' } : null,
    text: cachedSpans(comment, comment.message),
    // YouTube says so in place of what a removed message said, until the user reveals it
    deleted: comment.deleted === true,
    original: comment.deleted && revealed ? htmlToSpans(comment.deletedMessage) : null,
    superChat: comment.superChat ? { amount: comment.superChat.amount, color: resolveColorValue(comment.superChat.colorClass.replace(/^main/, ''), FALLBACK_COLOR) } : null,
    translatable: comment.translatable === true,
    translation: translation ? { status: translation.status, text: translation.text ?? null } : null,
  }
}

/** @typedef {ReturnType<typeof describe>} ChatMessage */

/**
 * @typedef {object} ChatChange
 * @property {number} revision one more than that of the change before it
 * @property {ChatMessage[]} add at the end of the list
 * @property {string[]} remove
 * @property {ChatMessage[]} update messages that changed in place
 */

/** @param {Record<string, any>} chat the bindings of the live chat */
export function useChatFeed(chat) {
  /** @type {Map<string, any>} the messages the interface has, by ID */
  let sent = new Map()
  /** @type {Set<string>} */
  let sentRevealed = new Set()
  let revision = 0
  /** @type {((change: ChatChange) => void) | null} */
  let send = null
  /** The panels that show the chat, as one beside a fullscreen video leaves that of the page open. @type {Set<string>} */
  const readers = new Set()

  const isRevealed = (/** @type {string} */ id) => chat.revealedComments.value.has(id)
  const toMessage = (/** @type {any} */ message, /** @type {boolean} */ revealed) => describe(message, revealed, shownTranslation(chat.chatTranslations.get(message.id)))

  /** @param {Set<string>} [translated] messages whose translation changed, which is not part of them */
  function publish(translated) {
    if (!send) return
    const messages = chat.comments
    /** @type {Map<string, any>} */
    const next = new Map()
    /** @type {ChatChange} */
    const change = { revision: 0, add: [], remove: [], update: [] }
    for (const message of messages) {
      next.set(message.id, message)
      const known = sent.get(message.id)
      if (known === undefined) change.add.push(toMessage(message, isRevealed(message.id)))
      else if (known !== message || isRevealed(message.id) !== sentRevealed.has(message.id) || translated?.has(message.id)) change.update.push(toMessage(message, isRevealed(message.id)))
    }
    for (const id of sent.keys()) if (!next.has(id)) change.remove.push(id)
    sent = next
    sentRevealed = new Set(chat.revealedComments.value)
    if (change.add.length + change.remove.length + change.update.length === 0) return
    change.revision = ++revision
    send(change)
  }

  watch([() => chat.comments.length, () => chat.comments.at(-1), () => chat.comments[0], chat.revealedComments, () => chat.comments.filter((/** @type {any} */ message) => message.deleted).length], () => publish(), { flush: 'post' })
  watch(() => new Map(chat.chatTranslations), (translations, before) => {
    publish(new Set([...translations.keys(), ...before.keys()].filter(id => shownTranslation(translations.get(id)) !== shownTranslation(before.get(id)))))
  }, { flush: 'post' })

  return {
    /**
     * Starts to send changes, and returns what the list holds now.
     * @param {string} reader the panel, which may open again
     * @param {(change: ChatChange) => void} sender reaches every panel
     */
    open(reader, sender) {
      // Other panels have not heard about the latest messages yet.
      publish()
      readers.add(reader)
      sent = new Map(chat.comments.map((/** @type {any} */ message) => [message.id, message]))
      sentRevealed = new Set(chat.revealedComments.value)
      send = sender
      return { revision, messages: chat.comments.map((/** @type {any} */ message) => toMessage(message, isRevealed(message.id))) }
    },
    /** @param {string} reader */
    close(reader) {
      readers.delete(reader)
      if (readers.size === 0) send = null
    },
    /** @param {any} message */
    toMessage: message => toMessage(message, isRevealed(message.id)),
  }
}

/** @typedef {ReturnType<typeof useChatFeed>} ChatFeed */
