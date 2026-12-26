import assert from 'node:assert/strict'
import test from 'node:test'
import { YTNodes } from 'youtubei.js'
import { createLocalFeedParsers } from '../../src/renderer/helpers/api/local-feed-parsers.js'
import { setUpComponent } from '../helpers/mount-component.mjs'

const { parseLocalSubscriberCount } = createLocalFeedParsers(() => false)

async function readLocalCount(data, previousCount = null) {
  let count = previousCount
  const { setLocalCommentCount } = await setUpComponent('src/renderer/components/CommentSection/CommentSection.vue', {
    stand: { store: { getters: { getActiveProfile: {} } }, loadCommentPins: async () => [], parseLocalSubscriberCount, setCommentCount: value => { count = value } },
  })
  setLocalCommentCount({ header: data && new YTNodes.CommentsHeader(data) })
  return count
}

test('local comment counts fall back to countText when commentsCount is empty', async () => {
  assert.equal(await readLocalCount({ countText: { simpleText: '12,345 Comments' } }), 12345)
  assert.equal(await readLocalCount({ countText: { simpleText: '12,345 Comments' }, commentsCount: { simpleText: '' } }), 12345)
  assert.equal(await readLocalCount({ countText: { simpleText: '12,345 Comments' }, commentsCount: { simpleText: '12K' } }), 12000)
})

test('a missing local comment count stays unknown or preserves the previous total', async () => {
  assert.equal(await readLocalCount(undefined), null)
  assert.equal(await readLocalCount({}, 12345), 12345)
  assert.equal(await readLocalCount({ countText: { simpleText: '0 Comments' } }, 12345), 0)
})
