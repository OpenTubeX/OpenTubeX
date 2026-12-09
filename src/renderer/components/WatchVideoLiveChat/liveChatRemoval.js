import { YTNodes } from 'youtubei.js'

/**
 * @typedef {object} LiveChatRemoval
 * @property {string} [itemId] the message removed
 * @property {string} [authorId] the channel whose messages are removed
 * @property {import('youtubei.js').YTNodes.Text | null} deletedMessage what shows in place of the
 * messages, null when they disappear
 */

/**
 * The messages that a moderator removed, or that YouTube marks as deleted,
 * such as those of a user who was banned or put in a timeout.
 * @param {import('youtubei.js').YTNode} action a live chat action
 * @returns {LiveChatRemoval | null}
 */
export function getLiveChatRemoval(action) {
  if (action.is(YTNodes.MarkChatItemAsDeletedAction)) {
    return { itemId: action.target_item_id, deletedMessage: action.deleted_state_message }
  }
  if (action.is(YTNodes.MarkChatItemsByAuthorAsDeletedAction)) {
    return { authorId: action.external_channel_id, deletedMessage: action.deleted_state_message }
  }
  if (action.is(YTNodes.RemoveChatItemAction)) {
    return { itemId: action.target_item_id, deletedMessage: null }
  }
  if (action.is(YTNodes.RemoveChatItemByAuthorAction)) {
    return { authorId: action.external_channel_id, deletedMessage: null }
  }
  return null
}

/**
 * @param {LiveChatRemoval} removal
 * @param {{ id: string, author?: { id?: string } }} comment
 */
export function removesLiveChatComment(removal, comment) {
  return removal.itemId !== undefined
    ? Boolean(removal.itemId) && comment.id === removal.itemId
    : Boolean(removal.authorId) && comment.author?.id === removal.authorId
}
