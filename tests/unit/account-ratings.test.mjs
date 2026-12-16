import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { reactive } from 'vue'
import { accountRatingId, isAccountRating } from '../../src/accountRatings.js'
import { SyncEvents } from '../../src/constants.js'
import { SqliteDatastore } from '../../src/datastores/sqlite.js'
import { createNodeSqliteDriver } from '../../src/datastores/sqliteNode.js'
import { createSerialQueue } from '../../src/serialQueue.js'
import { createIdQuery } from '../../src/datastores/idQuery.js'

// The handlers module imports the platform datastore through a bundler alias.
// Run the actual class on an in-memory SQLite datastore, with a small limit.
const source = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')
const start = source.indexOf('class AccountRatings {')
const classSource = source.slice(start, source.indexOf('\nclass ', start + 1))

function createRatings(t, limit) {
  const store = new SqliteDatastore({ driver: createNodeSqliteDriver(':memory:') })
  t.after(() => store.driver.close())
  return vm.runInNewContext(`${classSource}\nAccountRatings`, {
    db: { accountRatings: store },
    Promise,
    Math,
    createSerialQueue,
    createIdQuery,
    MAX_ACCOUNT_RATINGS: limit,
  })
}

const commentRatingId = (signInId, pageId, commentId) => accountRatingId(signInId, pageId, 'comment', commentId)
const rating = (commentId, ratedAt, pageId = '') => ({
  _id: commentRatingId('sign-in', pageId, commentId),
  signInId: 'sign-in',
  pageId,
  kind: 'comment',
  itemId: commentId,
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
  assert.deepEqual(saved.map(doc => [doc.itemId, doc.rating]).sort(), [['a', 'DISLIKE'], ['b', 'LIKE'], ['c', 'LIKE']])

  await Ratings.delete([commentRatingId('sign-in', '', 'b')])
  assert.equal((await Ratings.find()).length, 2)
  // Ending a sign-in keeps the ratings of a later one.
  await Ratings.save({ ...rating('d', 6), _id: commentRatingId('later', '', 'd'), signInId: 'later' })
  await Ratings.deleteSignIn('sign-in')
  assert.deepEqual((await Ratings.find()).map(doc => doc.signInId), ['later'])
})

test('accepts only well-formed account ratings from windows', () => {
  assert.ok(isAccountRating(rating('a', 1)))
  assert.ok(isAccountRating({ ...rating('a', 1, 'brand'), count: null }))
  const vote = { ...rating('a', 1), _id: accountRatingId('sign-in', '', 'poll', 'a'), kind: 'poll', rating: 2 }
  assert.ok(isAccountRating(vote))
  for (const invalid of [
    // An ID that names another rating
    { ...rating('a', 1), _id: commentRatingId('sign-in', '', 'b') },
    { ...rating('a', 1), rating: 'INDIFFERENT' },
    // A choice for something other than a poll, and a like for a poll
    { ...rating('a', 1), rating: 2 },
    { ...vote, rating: 'LIKE' },
    { ...vote, rating: 1.5 },
    { ...rating('a', 1), _id: accountRatingId('sign-in', '', 'channel', 'a'), kind: 'channel' },
    { ...rating('a', 1), count: -1 },
    // Data besides the rating
    { ...rating('a', 1), extra: 'x' },
    // A time to come, which the limit would never drop
    { ...rating('a', 1), ratedAt: Date.now() + 86_400_000 },
    { ...rating('a\nb', 1) },
    { ...rating('a', 1), signInId: '' },
    null,
  ]) {
    assert.equal(isAccountRating(invalid), false)
  }
})

// The renderer side, with the datastore, YouTube and the app around it replaced.
// Reactive, so turning the setting off runs the watcher that hides ratings read from YouTube.
const mocks = reactive({
  account: { signInId: 'sign-in', pageId: null },
  handlers: null,
  listener: null,
  perform: null,
  // The errors the failure toasts name
  errors: [],
  loadRatings: false,
})
globalThis.__accountRatingMocks = mocks
const mockedModules = {
  '../store/index': 'export default { getters: { get getYouTubeAccount() { return globalThis.__accountRatingMocks.account }, get getYouTubeAccountLoadRatings() { return globalThis.__accountRatingMocks.loadRatings } } }',
  '../i18n/index': 'export default { global: { t: (key, { error }) => { globalThis.__accountRatingMocks.errors.push(error); return key } } }',
  '../../datastores/handlers/index': 'export const DBAccountRatingHandlers = new Proxy({}, { get: (_, name) => (...args) => globalThis.__accountRatingMocks.handlers[name](...args) })',
  './api/youtube-account': 'export const performYouTubeCommentAction = (...args) => globalThis.__accountRatingMocks.perform(...args); export const rateYouTubeVideo = async () => {}; export const getCurrentYouTubeAccount = () => globalThis.__accountRatingMocks.account',
  './utils': "export const ERROR_TOAST_ICON = 'error'; export const showToast = () => {}",
}
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(mockedModules, specifier) && /\/helpers\/(accountRatings|accountActionState)\.js$/.test(context.parentURL ?? '')) {
      return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(mockedModules[specifier])}` }
    }
    if (specifier.startsWith('.') && !specifier.endsWith('.js')) return nextResolve(`${specifier}.js`, context)
    return nextResolve(specifier, context)
  }
})
const { getCommentRating, getShownCommentLikeCount, getVideoRating, rateComment, rateVideo, startAccountRatingRecord, startAccountRatingsRead } = await import('../../src/renderer/helpers/accountRatings.js')
hooks.deregister()

const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const target = { videoId: 'video' }

/**
 * Signs in anew, so the ratings are read again, from `find`.
 * @param {string} signInId
 * @param {() => Promise<object[]>} find
 */
function signIn(signInId, find) {
  mocks.account = { signInId, pageId: null, credentials: { refresh_token: signInId } }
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

test('ratings read from YouTube show only while allowed and keep changes made since the read started', async () => {
  signIn('from-account', async () => [savedRating('from-account', 'saved', 'LIKE')])
  const deleted = []
  mocks.handlers.delete = async ids => { deleted.push(ids) }
  const { promise: held, resolve } = Promise.withResolvers()
  mocks.perform = () => held
  getCommentRating('saved')
  await settle()
  assert.equal(startAccountRatingsRead(), null)

  mocks.loadRatings = true
  try {
    const read = startAccountRatingsRead()
    // Liked here while the read is under way, which the read may lack.
    await rateComment('changed', target, 'LIKE', 5)
    resolve()
    await settle()
    await read.apply('comment', [['saved', null], ['elsewhere', 'DISLIKE'], ['changed', null]])
    // YouTube no longer has the saved like, and the like made elsewhere shows.
    assert.equal(getCommentRating('saved'), null)
    assert.equal(getCommentRating('elsewhere'), 'DISLIKE')
    assert.equal(getCommentRating('changed'), 'LIKE')
    assert.equal(getShownCommentLikeCount('changed', 5), 6)

    // Counts loaded after the like made elsewhere already include it, so taking it back subtracts it.
    await startAccountRatingsRead().apply('comment', [['elsewhere', 'LIKE']])
    assert.equal(getShownCommentLikeCount('elsewhere', 7), 7)
    mocks.perform = async () => {}
    await rateComment('elsewhere', target, 'LIKE', 7)
    await settle()
    assert.equal(getShownCommentLikeCount('elsewhere', 7), 6)

    // A like that went out while a read was under way, and YouTube confirmed before it ended.
    const { promise: held2, resolve: release2 } = Promise.withResolvers()
    mocks.perform = () => held2
    await rateComment('confirmed', target, 'LIKE', 3)
    const readDuringLike = startAccountRatingsRead()
    release2()
    await settle()
    await readDuringLike.apply('comment', [['confirmed', null]])
    assert.equal(getCommentRating('confirmed'), 'LIKE')

    // Another window's like after a read started is newer than what the read found.
    const slowRead = startAccountRatingsRead()
    mocks.listener(SyncEvents.GENERAL.UPSERT, { rating: savedRating('from-account', 'other-window', 'LIKE'), removed: [] })
    await slowRead.apply('comment', [['other-window', null]])
    assert.equal(getCommentRating('other-window'), 'LIKE')
  } finally {
    mocks.loadRatings = false
  }
  await settle()
  // Turned off, only the ratings made here show, without the one YouTube no longer has.
  assert.deepEqual(deleted, [[commentRatingId('from-account', '', 'saved')], [commentRatingId('from-account', '', 'elsewhere')]])
  assert.equal(getCommentRating('saved'), null)
  assert.equal(getCommentRating('changed'), 'LIKE')
  assert.equal(getCommentRating('elsewhere'), null)
  assert.equal(getCommentRating('other-window'), 'LIKE')
})

test('a like the app made through the synced Liked videos playlist shows and is saved, unless a newer rating was made', async () => {
  signIn('playlist', async () => [])
  const saved = []
  mocks.handlers.save = async rating => { saved.push(rating); return [] }
  await startAccountRatingRecord('video', 'liked', mocks.account)('LIKE')
  assert.equal(getVideoRating('liked'), 'LIKE')
  assert.deepEqual(saved.map(rating => [rating.kind, rating.itemId, rating.rating]), [['video', 'liked', 'LIKE']])
  // Removing it from the playlist takes the like back.
  await startAccountRatingRecord('video', 'liked', mocks.account)(null)
  assert.equal(getVideoRating('liked'), null)

  // Disliked on the watch page while the playlist's like goes out.
  const record = startAccountRatingRecord('video', 'raced', mocks.account)
  await rateVideo('raced', 'DISLIKE', 10, 0)
  await settle()
  await record('LIKE')
  assert.equal(getVideoRating('raced'), 'DISLIKE')
})

test('a read from YouTube waits for the saved ratings, also when reading them failed once', async () => {
  const originalError = console.error
  console.error = () => {}
  try {
    let reads = 0
    signIn('retried-read', async () => {
      if (reads++ === 0) throw new Error('Database busy')
      return [savedRating('retried-read', 'stale', 'LIKE')]
    })
    const deleted = []
    mocks.handlers.delete = async ids => { deleted.push(ids) }
    mocks.loadRatings = true
    // Before the first read of the saved ratings fails
    await startAccountRatingsRead().apply('comment', [['stale', null]])
    mocks.loadRatings = false
    await settle()
    // YouTube no longer has the like, so it doesn't come back once reading stops.
    assert.deepEqual(deleted, [[commentRatingId('retried-read', '', 'stale')]])
    assert.equal(getCommentRating('stale'), null)
  } finally {
    mocks.loadRatings = false
    console.error = originalError
  }
})

test('a failed change of a rating read from YouTube shows the count as loaded after opting out', async () => {
  const originalError = console.error
  console.error = () => {}
  try {
    signIn('hidden', async () => [])
    getCommentRating('read')
    await settle()
    mocks.loadRatings = true
    await startAccountRatingsRead().apply('comment', [['read', 'LIKE']])
    const { promise: held, reject } = Promise.withResolvers()
    mocks.perform = () => held
    await rateComment('read', target, 'DISLIKE', 5)
    assert.equal(getShownCommentLikeCount('read', 5), 4)
    mocks.loadRatings = false
    await settle()
    reject(new Error('Offline'))
    await settle()
    assert.equal(getCommentRating('read'), null)
    assert.equal(getShownCommentLikeCount('read', 5), 5)

    // Taking back a like read from YouTube that goes through after opting out still subtracts it.
    mocks.loadRatings = true
    await startAccountRatingsRead().apply('comment', [['taken-back', 'LIKE']])
    const { promise: heldUnlike, resolve: releaseUnlike } = Promise.withResolvers()
    mocks.perform = () => heldUnlike
    await rateComment('taken-back', target, 'LIKE', 5)
    mocks.loadRatings = false
    await settle()
    releaseUnlike()
    await settle()
    assert.equal(getCommentRating('taken-back'), null)
    assert.equal(getShownCommentLikeCount('taken-back', 5), 4)

    // A failed change that a later one, which goes through, follows keeps the counts too.
    mocks.loadRatings = true
    await startAccountRatingsRead().apply('comment', [['queued', 'LIKE']])
    const { promise: heldDislike, reject: failDislike } = Promise.withResolvers()
    let sends = 0
    mocks.perform = () => sends++ === 0 ? heldDislike : Promise.resolve()
    await rateComment('queued', target, 'DISLIKE', 5)
    await rateComment('queued', target, 'DISLIKE', 5)
    mocks.loadRatings = false
    await settle()
    failDislike(new Error('Offline'))
    await settle()
    assert.equal(getCommentRating('queued'), null)
    assert.equal(getShownCommentLikeCount('queued', 5), 4)
  } finally {
    mocks.loadRatings = false
    console.error = originalError
  }
})
