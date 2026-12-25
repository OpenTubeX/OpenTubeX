import assert from 'node:assert/strict'
import test from 'node:test'

import {
  getCommentReplyCount,
  getReplyContinuationToken,
  getReplyLoadState,
  isMissingReplyResponseError
} from '../../src/renderer/helpers/comment-replies.js'

test('refreshes a stale advertised count after newer replies load', () => {
  const comment = {
    numReplies: 1,
    replies: [
      { replies: [] },
      { replies: [] },
      { replies: [] }
    ]
  }

  assert.equal(getCommentReplyCount(comment), 3)
})

test('knows from the loaded and advertised replies whether more or missing ones remain', () => {
  for (const [loaded, advertised, hasContinuation, hasMore, hasMissingReplies, showReplies] of [
    [0, 1, false, false, true, false],
    [1, 1, false, false, false, true],
    [2, 3, false, false, true, true],
    [3, 4, true, true, false, true],
  ]) {
    assert.deepEqual(getReplyLoadState(loaded, advertised, hasContinuation), { hasMore, hasMissingReplies, showReplies })
  }
})

test('recognizes a missing reply continuation response', () => {
  const missingResponseError = Object.assign(new Error('Unexpected response'), { info: {} })

  assert.equal(isMissingReplyResponseError(missingResponseError), true)
  assert.equal(isMissingReplyResponseError(new Error('Unexpected response')), false)
  assert.equal(isMissingReplyResponseError(Object.assign(new Error('Network error'), { info: {} })), false)
  assert.equal(isMissingReplyResponseError('Unexpected response'), false)
})

test('gets a reply continuation token from its endpoint', () => {
  const commentThread = {
    comment_replies_data: {
      sub_threads: [
        { type: 'CommentThread' },
        { type: 'ContinuationItem', endpoint: { payload: { token: 'reply-token' } } }
      ]
    }
  }

  assert.equal(getReplyContinuationToken(commentThread), 'reply-token')
})

test('prefers a reply continuation button token', () => {
  const commentThread = {
    comment_replies_data: {
      sub_threads: [{
        type: 'ContinuationItem',
        button: { endpoint: { payload: { token: 'button-token' } } },
        endpoint: { payload: { token: 'endpoint-token' } }
      }]
    }
  }

  assert.equal(getReplyContinuationToken(commentThread), 'button-token')
})

test('returns null when a reply continuation is unavailable', () => {
  assert.equal(getReplyContinuationToken({ comment_replies_data: null }), null)
  assert.equal(getReplyContinuationToken({ comment_replies_data: {} }), null)
  assert.equal(getReplyContinuationToken({ comment_replies_data: { sub_threads: undefined } }), null)
})
