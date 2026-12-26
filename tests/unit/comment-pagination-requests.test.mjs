import assert from 'node:assert/strict'
import test from 'node:test'

import { usesInvidiousApi } from '../../src/apiBackends.js'
import { setUpComponent } from '../helpers/mount-component.mjs'

async function createComments() {
  const requests = []
  const notices = []
  const comments = await setUpComponent('src/renderer/components/CommentSection/CommentSection.vue', {
    props: { id: 'video' },
    stand: {
      store: { getters: { getActiveProfile: {}, getBackendPreference: 'invidious', getBackendFallback: true } },
      loadCommentPins: async () => [],
      invidiousGetComments: (options) => {
        const request = Promise.withResolvers()
        requests.push({ options, request })
        return request.promise
      },
      getCommentDataLocal: async () => notices.push('local fallback'),
      usesInvidiousApi,
      showApiErrorToast: () => notices.push('error toast'),
      showInvidiousFallbackToast: () => notices.push('fallback toast'),
      console: { error: () => {} },
      process: { env: { SUPPORTS_LOCAL_API: true } },
    },
  })
  const page = (ids, continuation) => ({ response: { commentCount: 10, continuation }, commentData: ids.map(id => ({ id })) })
  return { comments, requests, notices, page }
}

const ids = ({ commentData }) => commentData.value.map(comment => comment.id).join(',')

test('a page of the previous sort order cannot join the new results', async () => {
  const { comments, requests, page } = await createComments()
  const initial = comments.getCommentData()
  requests[0].request.resolve(page(['top-1'], 'top-page-2'))
  await initial

  comments.getMoreComments()
  const resorted = comments.handleSortChange('newest')
  requests[2].request.resolve(page(['new-1'], 'new-page-2'))
  await resorted
  requests[1].request.resolve(page(['top-2'], 'top-page-3'))
  await new Promise(setImmediate)

  assert.equal(ids(comments), 'new-1')
  assert.equal(comments.nextPageToken.value, 'new-page-2')
  assert.equal(comments.isLoadingMoreComments.value, false)
})

test('a failed page keeps the loaded comments and waits for a retry', async () => {
  const { comments, requests, notices, page } = await createComments()
  const initial = comments.getCommentData()
  requests[0].request.resolve(page(['top-1'], 'top-page-2'))
  await initial

  comments.getMoreComments()
  requests[1].request.reject(new Error('Pagination failed'))
  await new Promise(setImmediate)

  assert.equal(ids(comments), 'top-1')
  assert.equal(comments.moreCommentsLoadFailed.value, true, 'automatic loading stops')
  assert.deepEqual(notices, ['error toast'], 'no backend fallback restarts the list')

  comments.getMoreComments()
  assert.equal(comments.moreCommentsLoadFailed.value, false)
  requests[2].request.resolve(page(['top-2'], null))
  await new Promise(setImmediate)
  assert.equal(ids(comments), 'top-1,top-2')
})
