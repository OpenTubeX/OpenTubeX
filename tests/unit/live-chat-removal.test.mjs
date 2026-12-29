import assert from 'node:assert/strict'
import test from 'node:test'
import { Parser } from 'youtubei.js'

import { getLiveChatRemoval, removesLiveChatComment } from '../../src/renderer/components/WatchVideoLiveChat/liveChatRemoval.js'

const deletedStateMessage = { runs: [{ text: '[message deleted]' }] }
const message = { id: 'message-1', author: { id: 'UC-author' } }
const other = { id: 'message-2', author: { id: 'UC-other' } }

test('reads the live chat messages YouTube removes or marks as deleted', () => {
  const marked = getLiveChatRemoval(Parser.parseItem({ markChatItemAsDeletedAction: { deletedStateMessage, targetItemId: 'message-1' } }))
  assert.equal(marked.deletedMessage.toString(), '[message deleted]')
  assert.equal(removesLiveChatComment(marked, message), true)
  assert.equal(removesLiveChatComment(marked, other), false)

  const byAuthor = getLiveChatRemoval(Parser.parseItem({ markChatItemsByAuthorAsDeletedAction: { deletedStateMessage, externalChannelId: 'UC-author' } }))
  assert.equal(removesLiveChatComment(byAuthor, { id: 'message-3', author: { id: 'UC-author' } }), true)
  assert.equal(removesLiveChatComment(byAuthor, other), false)

  const removed = getLiveChatRemoval(Parser.parseItem({ removeChatItemAction: { targetItemId: 'message-1' } }))
  assert.equal(removed.deletedMessage, null)
  assert.equal(removesLiveChatComment(removed, message), true)

  const removedByAuthor = getLiveChatRemoval(Parser.parseItem({ removeChatItemByAuthorAction: { externalChannelId: 'UC-author' } }))
  assert.equal(removesLiveChatComment(removedByAuthor, message), true)
  assert.equal(removesLiveChatComment(removedByAuthor, other), false)

  // An action without a target removes nothing.
  assert.equal(removesLiveChatComment(getLiveChatRemoval(Parser.parseItem({ removeChatItemAction: {} })), message), false)
  assert.equal(getLiveChatRemoval(Parser.parseItem({ addChatItemAction: { item: {} } })), null)
})
