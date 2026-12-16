import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { commentRatingId, isCommentRating } from '../../src/commentRatings.js'
import { SyncEvents } from '../../src/constants.js'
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
  // Ending a sign-in keeps the ratings of a later one.
  await Ratings.save({ ...rating('d', 6), _id: commentRatingId('later', '', 'd'), signInId: 'later' })
  await Ratings.deleteSignIn('sign-in')
  assert.deepEqual((await Ratings.find()).map(doc => doc.signInId), ['later'])
})

test('accepts only well-formed comment ratings from windows', () => {
  assert.ok(isCommentRating(rating('a', 1)))
  assert.ok(isCommentRating({ ...rating('a', 1, 'brand'), count: null }))
  for (const invalid of [
    // An ID that names another rating
    { ...rating('a', 1), _id: commentRatingId('sign-in', '', 'b') },
    { ...rating('a', 1), rating: 'INDIFFERENT' },
    { ...rating('a', 1), count: -1 },
    // Data besides the rating
    { ...rating('a', 1), extra: 'x' },
    // A time to come, which the limit would never drop
    { ...rating('a', 1), ratedAt: Date.now() + 86_400_000 },
    { ...rating('a\nb', 1) },
    { ...rating('a', 1), signInId: '' },
    null,
  ]) {
    assert.equal(isCommentRating(invalid), false)
  }
})

// The renderer side, with the datastore, YouTube and the app around it replaced.
const mocks = {
  account: { signInId: 'sign-in', pageId: null },
  handlers: null,
  listener: null,
  perform: null,
  // The errors the failure toasts name
  errors: [],
}
globalThis.__commentRatingMocks = mocks
const mockedModules = {
  '../store/index': 'export default { getters: { get getYouTubeAccount() { return globalThis.__commentRatingMocks.account } } }',
  '../i18n/index': 'export default { global: { t: (key, { error }) => { globalThis.__commentRatingMocks.errors.push(error); return key } } }',
  '../../datastores/handlers/index': 'export const DBCommentRatingHandlers = new Proxy({}, { get: (_, name) => (...args) => globalThis.__commentRatingMocks.handlers[name](...args) })',
  './api/youtube-account': 'export const performYouTubeCommentAction = (...args) => globalThis.__commentRatingMocks.perform(...args)',
  './utils': "export const ERROR_TOAST_ICON = 'error'; export const showToast = () => {}",
}
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(mockedModules, specifier) && /\/helpers\/(commentRatings|accountActionState)\.js$/.test(context.parentURL ?? '')) {
      return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(mockedModules[specifier])}` }
    }
    if (specifier.startsWith('.') && !specifier.endsWith('.js')) return nextResolve(`${specifier}.js`, context)
    return nextResolve(specifier, context)
  }
})
const { getCommentRating, rateComment } = await import('../../src/renderer/helpers/commentRatings.js')
hooks.deregister()

const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const target = { videoId: 'video' }

/**
 * Signs in anew, so the ratings are read again, from `find`.
 * @param {string} signInId
 * @param {() => Promise<object[]>} find
 */
function signIn(signInId, find) {
  mocks.account = { signInId, pageId: null }
  mocks.errors.length = 0
  mocks.handlers = {
    find,
    delete: async () => null,
    save: async () => [],
    // Only the first successful read listens.
    onChange: listener => { mocks.listener = listener },
  }
}

/** @param {string} signInId */
const savedRating = (signInId, commentId, value) => ({ ...rating(commentId, 1), _id: commentRatingId(signInId, '', commentId), signInId, rating: value })

test('a comment rating waits for a failed read of the saved ratings to succeed', async () => {
  const originalError = console.error
  console.error = () => {}
  try {
    let failingReads = 2
    signIn('failing-read', async () => {
      if (failingReads-- > 0) throw new Error('Database busy')
      return [savedRating('failing-read', 'liked', 'LIKE')]
    })
    const actions = []
    mocks.perform = async action => { actions.push(action) }

    assert.equal(getCommentRating('liked'), null)
    await settle()
    // Without the saved like, a click would like the comment again instead of taking the like back.
    await rateComment('liked', target, 'LIKE', 10)
    assert.deepEqual(actions, [])
    assert.deepEqual(mocks.errors, ['Database busy'])

    await rateComment('liked', target, 'LIKE', 10)
    await settle()
    assert.deepEqual(actions, ['unlike'])
    assert.equal(getCommentRating('liked'), null)
  } finally {
    console.error = originalError
  }
})

test('a failed comment rating returns to a rating another window saved meanwhile', async () => {
  const originalError = console.error
  console.error = () => {}
  try {
    signIn('other-window', async () => [])
    const { promise: held, reject } = Promise.withResolvers()
    mocks.perform = () => held
    await rateComment('other', target, 'LIKE', 3)
    assert.equal(getCommentRating('other'), 'LIKE')

    // Another window disliked it while this window's like goes out.
    mocks.listener(SyncEvents.GENERAL.UPSERT, { rating: savedRating('other-window', 'other', 'DISLIKE'), removed: [] })
    reject(new Error('Offline'))
    await settle()
    assert.equal(getCommentRating('other'), 'DISLIKE')
    assert.deepEqual(mocks.errors, ['Offline'])
  } finally {
    console.error = originalError
  }
})

test('a comment rating the limit drops still takes back the rating YouTube has', async () => {
  const originalError = console.error
  console.error = () => {}
  try {
    signIn('evicted', async () => [savedRating('evicted', 'old', 'LIKE')])
    const actions = []
    const { promise: held, reject } = Promise.withResolvers()
    mocks.perform = action => {
      actions.push(action)
      return actions.length === 1 ? held : Promise.resolve()
    }
    // A dislike goes out, and taking it back waits behind it.
    await rateComment('old', target, 'DISLIKE', 3)
    await rateComment('old', target, 'DISLIKE', 3)
    // Another window's save drops the old like from the device, not from YouTube.
    mocks.listener(SyncEvents.GENERAL.UPSERT, { rating: savedRating('evicted', 'new', 'LIKE'), removed: [commentRatingId('evicted', '', 'old')] })
    reject(new Error('Offline'))
    await settle()
    assert.deepEqual(actions, ['dislike', 'unlike'])
    assert.equal(getCommentRating('old'), null)
  } finally {
    console.error = originalError
  }
})

test('a rating another window took back during a read stays taken back', async () => {
  // A window that listens already, which reads again for a new sign-in.
  signIn('before-read', async () => [])
  getCommentRating('any')
  await settle()
  const { promise: read, resolve } = Promise.withResolvers()
  signIn('during-read', () => read)
  assert.equal(getCommentRating('gone'), null)
  mocks.listener(SyncEvents.GENERAL.DELETE_MULTIPLE, [commentRatingId('during-read', '', 'gone')])
  resolve([savedRating('during-read', 'gone', 'LIKE'), savedRating('during-read', 'kept', 'DISLIKE')])
  await settle()
  assert.equal(getCommentRating('gone'), null)
  assert.equal(getCommentRating('kept'), 'DISLIKE')
})

test('a read after a failed one shows the saved ratings, not what arrived during the failed one', async () => {
  const originalError = console.error
  console.error = () => {}
  try {
    // A window that listens already, which reads again for a new sign-in.
    signIn('listening', async () => [])
    getCommentRating('any')
    await settle()
    const { promise: failedRead, reject } = Promise.withResolvers()
    let reads = 0
    signIn('retried', () => ++reads === 1 ? failedRead : Promise.resolve([savedRating('retried', 'changed', 'DISLIKE')]))
    getCommentRating('changed')
    mocks.listener(SyncEvents.GENERAL.UPSERT, { rating: savedRating('retried', 'changed', 'LIKE'), removed: [] })
    reject(new Error('Database busy'))
    await settle()
    // The saved rating changed again after the like, and the next read has it.
    getCommentRating('changed')
    await settle()
    assert.equal(getCommentRating('changed'), 'DISLIKE')
  } finally {
    console.error = originalError
  }
})
