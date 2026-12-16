import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { commentRatingId, isCommentRating } from '../../src/commentRatings.js'
import { SqliteDatastore } from '../../src/datastores/sqlite.js'
import { createNodeSqliteDriver } from '../../src/datastores/sqliteNode.js'
import { createSerialQueue } from '../../src/serialQueue.js'
import { createIdQuery } from '../../src/datastores/idQuery.js'

// The handlers module imports the platform datastore through a bundler alias.
// Run the actual class on an in-memory SQLite datastore, with a small limit.
const source = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')
const start = source.indexOf('class CommentRatings {')
const classSource = source.slice(start, source.indexOf('\nclass ', start + 1))

function createRatings(t, limit) {
  const store = new SqliteDatastore({ driver: createNodeSqliteDriver(':memory:') })
  t.after(() => store.driver.close())
  return vm.runInNewContext(`${classSource}\nCommentRatings`, {
    db: { commentRatings: store },
    Promise,
    Math,
    createSerialQueue,
    createIdQuery,
    MAX_COMMENT_RATINGS: limit,
  })
}

const rating = (commentId, ratedAt, pageId = '') => ({
  _id: commentRatingId('sign-in', pageId, commentId),
  signInId: 'sign-in',
  pageId,
  commentId,
  rating: 'LIKE',
  count: 10,
  includesOwn: false,
  ratedAt,
})

test('keeps the newest comment ratings of each channel up to the limit', async t => {
  const Ratings = createRatings(t, 3)
  await Ratings.save(rating('a', 1))
  await Ratings.save(rating('a', 1, 'brand'))
  await Ratings.save(rating('b', 2))
  // Rating a comment again keeps a single, newer rating of it.
  assert.deepEqual(await Ratings.save({ ...rating('a', 4), rating: 'DISLIKE' }), [])
  assert.deepEqual(await Ratings.save(rating('c', 5)), [commentRatingId('sign-in', 'brand', 'a')])

  const saved = await Ratings.find()
  assert.deepEqual(saved.map(doc => [doc.commentId, doc.rating]).sort(), [['a', 'DISLIKE'], ['b', 'LIKE'], ['c', 'LIKE']])

  await Ratings.delete([commentRatingId('sign-in', '', 'b')])
  assert.equal((await Ratings.find()).length, 2)
  await Ratings.deleteAll()
  assert.deepEqual(await Ratings.find(), [])
})

test('accepts only well-formed comment ratings from windows', () => {
  assert.ok(isCommentRating(rating('a', 1)))
  assert.ok(isCommentRating({ ...rating('a', 1, 'brand'), count: null }))
  for (const invalid of [
    // An ID that names another rating
    { ...rating('a', 1), _id: commentRatingId('sign-in', '', 'b') },
    { ...rating('a', 1), rating: 'INDIFFERENT' },
    { ...rating('a', 1), count: -1 },
    // A time to come, which the limit would never drop
    { ...rating('a', 1), ratedAt: Date.now() + 86_400_000 },
    { ...rating('a\nb', 1) },
    { ...rating('a', 1), signInId: '' },
    null,
  ]) {
    assert.equal(isCommentRating(invalid), false)
  }
})
