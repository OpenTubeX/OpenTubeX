// @ts-check
// Sends the messages of a Twitch chat to the interface, formatted, as changes
// to the list it already has. A busy chat changes several times a second,
// which would be too much to send whole each time.
import { computed, shallowReactive, watch } from 'vue'

/** Of the images that come in several sizes, the one that is sharp on most phones. */
const IMAGE_SCALE = 3

/** @param {{ src: string, srcset?: string }} image @returns {string} */
export function imageUrl({ src, srcset }) {
  const sizes = [{ url: src, scale: 1 }, ...(srcset ?? '').split(',').flatMap(entry => {
    const match = /^\s*(\S+)\s+([\d.]+)x\s*$/.exec(entry)
    return match ? [{ url: match[1], scale: Number(match[2]) }] : []
  })].sort((a, b) => a.scale - b.scale)
  return (sizes.find(({ scale }) => scale >= IMAGE_SCALE) ?? sizes[sizes.length - 1]).url
}

/** @param {any} part */
function toPart(part) {
  switch (part.type) {
    case 'emote':
      return { type: 'emote', text: part.title, images: part.layers.map(imageUrl), giant: part.giant === true }
    case 'link':
      return { type: 'link', text: part.text, link: part.href }
    case 'mention':
      return { type: 'mention', text: part.text, login: part.login }
    case 'cheer':
      return { type: 'cheer', text: part.image ? String(part.bits) : part.text, color: part.color ?? null, images: part.image ? [imageUrl(part.image)] : [] }
    default:
      return { type: 'text', text: part.text }
  }
}

/** @param {any} item a message as TwitchChat.vue renders it */
export function toMessage(item) {
  const { message, notice } = item
  return {
    id: message.id,
    login: message.login,
    name: message.name,
    color: item.nameColor,
    time: item.timestamp || null,
    /** The channel of a shared chat that it was sent in. */
    source: item.source?.avatar ? { name: item.source.name, avatar: item.source.avatar } : null,
    badges: item.badges.map((/** @type {any} */ badge) => ({ title: badge.title, url: imageUrl(badge) })),
    parts: item.showContent ? item.parts?.map(toPart) ?? [{ type: 'text', text: item.text }] : [],
    showsContent: item.showContent,
    isAction: item.action,
    notice: notice && { icon: notice.icon, before: notice.before, after: notice.after, user: notice.target },
    label: item.label,
    reply: message.reply
      ? { id: message.reply.id, threadId: message.reply.threadId ?? null, name: message.reply.name, text: message.reply.deleted ? '' : message.reply.text, isDeleted: message.reply.deleted === true }
      : null,
    /** The color of the bar at its side: `primary`, one of Twitch's announcements, or `muted`. */
    accent: item.accent ?? (item.highlighted ? 'primary' : null),
    isDeleted: item.deleted,
    isMention: item.mention,
    canReply: item.replyable,
    canTranslate: item.translatable,
  }
}

/** @typedef {ReturnType<typeof toMessage>} ChatMessage */

/**
 * @typedef {object} ChatChange
 * @property {number} revision one more than that of the change before it
 * @property {ChatMessage[]} add in the order of `ids`
 * @property {ChatMessage[]} update messages that changed in place
 * @property {string[] | null} order the IDs of the whole list, when messages did not only join at the end and leave from the start
 * @property {number} drop how many messages left from the start
 */

/** @param {{ renderedMessages: any[] }} chat the bindings of the chat, whose refs read as their values */
export function useMessageFeed(chat) {
  /** The messages the interface has, in order. @type {any[]} */
  let sent = []
  let revision = 0
  /** @type {((change: ChatChange) => void) | null} */
  let send = null
  /** The panels that show the chat, as one beside a fullscreen video leaves that of the page open. @type {Set<string>} */
  const readers = shallowReactive(new Set())

  /** @param {any[]} items */
  function publish(items) {
    if (!send) return
    const known = new Map(sent.map(item => [item.message.id, item]))
    const ids = new Set(items.map(item => item.message.id))
    const add = items.filter(item => !known.has(item.message.id))
    const update = items.filter(item => known.has(item.message.id) && known.get(item.message.id) !== item)
    const kept = sent.filter(item => ids.has(item.message.id))
    const drop = sent.length - kept.length
    // What a chat does all the time: the oldest messages leave, and new ones come last.
    const moves = kept.some((item, index) => sent[drop + index] !== item) ||
      items.some((item, index) => index < kept.length ? item.message.id !== kept[index].message.id : known.has(item.message.id))
    if (!moves && add.length === 0 && update.length === 0 && drop === 0) return
    sent = items
    send({
      revision: ++revision,
      add: add.map(toMessage),
      update: update.map(toMessage),
      order: moves ? items.map(item => item.message.id) : null,
      drop: moves ? 0 : drop,
    })
  }

  watch(() => chat.renderedMessages, publish, { flush: 'post' })

  return {
    /** Whether the app shows the messages. */
    shown: computed(() => readers.size > 0),
    /**
     * Starts to send changes, and returns what the list holds now.
     * @param {string} reader the panel, which may open again
     * @param {(change: ChatChange) => void} sender reaches every panel
     */
    open(reader, sender) {
      // Other panels have not heard about the latest messages yet.
      publish(chat.renderedMessages)
      readers.add(reader)
      send = sender
      sent = chat.renderedMessages
      return { revision, messages: sent.map(toMessage) }
    },
    /** @param {string} reader */
    close(reader) {
      readers.delete(reader)
      if (readers.size === 0) send = null
    },
  }
}
