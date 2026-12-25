import assert from 'node:assert/strict'
import test from 'node:test'
import { buildRecommendationProfileAsync, rankRecommendationCandidatesAsync, recommendationFeatures } from '../../src/renderer/helpers/recommendations.js'
const DAY = 86400000
const now = Date.UTC(2026, 8, 6)
const watched = (videoId, extra = {}) => ({ videoId, title: 'Linux desktop customization', authorId: 'linux', author: 'Linux channel', lengthSeconds: 600, watchProgress: 500, timeWatched: now, type: 'video', ...extra })
const video = (videoId, extra = {}) => ({ videoId, title: 'Linux desktop shortcuts', authorId: 'new-channel', type: 'video', ...extra })
const options = { now }
const profile = (history, extra = {}) => buildRecommendationProfileAsync(history, { ...options, ...extra })
// Ranks the way Home does
const rank = async (candidates, history, extra = {}) => {
  const rankOptions = { ...options, ...extra }
  const ranked = await rankRecommendationCandidatesAsync(candidates, await buildRecommendationProfileAsync(history, rankOptions), rankOptions)
  return ranked.map(item => item.video)
}
const ids = list => list.map(video => video.videoId)

test('empty or malformed history does not invent interests', async () => {
  for (const history of [null, [], [null, {}, false], 'invalid']) {
    assert.deepEqual((await profile(history)).channels, [])
    assert.deepEqual(await rank([video('candidate')], history), [])
  }
})
test('uses at most 1000 recent history videos but excludes every history ID', async () => {
  const history = [watched('old', { authorId: 'old', timeWatched: now - DAY }), ...Array.from({ length: 1000 }, (_, i) => watched(`recent${i}`))]
  assert.deepEqual((await profile(history)).channels, ['linux'])
  assert.deepEqual((await rank([video('old'), video('unseen')], history)).map(v => v.videoId), ['unseen'])
})
test('saved videos remain eligible to watch, while every history entry is excluded', async () => {
  assert.equal((await rank([video('saved')], [], { saved: [watched('saved')] })).length, 1)
  assert.deepEqual((await rank([video('partial'), video('complete'), video('new')], [watched('partial', { watchProgress: 1 }), watched('complete', { isWatched: true })])).map(v => v.videoId), ['new'])
})
test('dismissal excludes the video and penalizes similar topics without blocking unrelated interests', async () => {
  const history = [watched('linux'), watched('food', { title: 'Sourdough bread baking', authorId: 'food' })]
  const linux = video('linux-new')
  const food = video('food-new', { title: 'Sourdough bread starter', authorId: 'baker' })
  const records = [{ ...video('dismissed'), feedback: 'dismiss', feedbackAt: now }]
  const before = (await rankRecommendationCandidatesAsync([linux], await profile(history), options))[0].score
  const after = (await rankRecommendationCandidatesAsync([linux], await profile(history, { records }), options))[0].score
  assert.ok(after < before / 2)
  assert.equal((await rank([linux, food, video('dismissed')], history, { records }))[0].videoId, 'food-new')
})
test('more-like-this feedback creates a persistent interest and a related seed', async () => {
  const records = [{ ...video('liked', { title: 'Sourdough bread baking' }), feedback: 'positive', feedbackAt: now }]
  const p = await profile([], { records })
  assert.ok(p.hasInterests)
  assert.equal(p.seeds[0].videoId, 'liked')
  assert.equal((await rank([video('bread', { title: 'Sourdough starter maintenance' })], [], { records })).length, 1)
})
test('hide-channel feedback excludes all of that channel, including related candidates', async () => {
  const records = [{ ...video('blocked'), feedback: 'blockChannel', feedbackAt: now }]
  assert.deepEqual(await rank([video('other', { recommendationSources: [{ type: 'related', id: 'seed' }] })], [watched('seed')], { records }), [])
})
test('appended recommendations count the shown feed toward channel caps and duplicate titles', async () => {
  const history = [watched('seed'), watched('second-seed', { authorId: 'second' })]
  const kept = [...Array.from({ length: 3 }, (_, i) => video(`shown${i}`, { title: '', authorId: 'linux' })), video('shown-title'), video('shown-short', { title: 'Linux', authorId: 'third' })]
  const candidates = [
    kept[4],
    ...Array.from({ length: 4 }, (_, i) => video(`linux${i}`, { title: '', authorId: 'linux' })),
    ...Array.from({ length: 2 }, (_, i) => video(`second${i}`, { title: '', authorId: 'second' })),
    video('duplicate', { authorId: 'second' }),
  ]
  assert.deepEqual(ids(await rank(candidates, history, { kept, limit: 24 })).sort(), ['second0', 'second1'])
  assert.equal((await rank(candidates, history, { kept, limit: kept.length + 1 })).length, 1)
  // Each page of 24 lets a channel add up to three more, so loading more does
  // not run dry once the first page used up the channels the sources return.
  const firstPage = Array.from({ length: 24 }, (_, i) => video(`page${i}`, { title: '', authorId: `channel${i % 8}` }))
  const nextPage = Array.from({ length: 32 }, (_, i) => video(`next${i}`, { title: '', authorId: `channel${i % 8}` }))
  const channelHistory = Array.from({ length: 8 }, (_, i) => watched(`seed${i}`, { authorId: `channel${i}` }))
  assert.equal((await rank(nextPage, channelHistory, { kept: firstPage, limit: 48 })).length, 24)
})
test('subscriptions provide a cold-start feed without inventing unrelated interests', async () => {
  assert.deepEqual(ids(await rank([video('sub', { authorId: 'subscribed' }), video('other')], [], { subscriptions: [{ id: 'subscribed' }] })), ['sub'])
})
test('invalid candidates and future dates cannot poison ranking; inputs are not mutated', async () => {
  const history = [watched('seed')]
  const candidate = video('result')
  const before = structuredClone({ history, candidate })
  assert.equal((await rank([null, {}, { videoId: 7 }, { ...candidate, type: 'playlist' }, candidate], history))[0], candidate)
  assert.deepEqual(await rank([candidate], history, { limit: 0 }), [])
  assert.deepEqual({ history, candidate }, before)
  assert.deepEqual((await profile([watched('seed', { timeWatched: now + DAY })])).channelWeights, (await profile(history)).channelWeights)
})

test('handles a diverse thousand-video vocabulary without exceeding argument limits', async () => {
  const word = n => `topic${n.toString(36).replace(/\d/g, digit => String.fromCharCode(103 + Number(digit)))}`
  const history = Array.from({ length: 1000 }, (_, i) => watched(`seed${i}`, {
    title: Array.from({ length: 80 }, (_, j) => word(i * 240 + j)).join(' '),
    description: Array.from({ length: 80 }, (_, j) => word(i * 240 + 80 + j)).join(' '),
    keywords: Array.from({ length: 80 }, (_, j) => word(i * 240 + 160 + j)),
  }))
  assert.ok((await profile(history)).interests.size > 100000)
})

test('description links and markup do not become topics', () => {
  const description = 'Rust &amp; WebAssembly tutorial<br><a href="https://www.youtube.com/redirect?q=https%3A%2F%2Fexample.org">https://example.org/guide</a> see www.example.net'
  assert.deepEqual([...recommendationFeatures({ description }).keys()].sort(), ['rust', 'see', 'tutorial', 'webassembly'])
  // History keeps 500 characters of a description, which can end inside a tag
  const cut = 'Rust tutorial ' + ' '.repeat(460) + '<a dir="auto" href="https://www.you'
  assert.deepEqual([...recommendationFeatures({ description: cut }).keys()].sort(), ['rust', 'tutorial'])
  // Plain-text descriptions can contain a lone angle bracket, also at the limit
  const plain = 'Rust <3 WebAssembly, i<length tutorial'
  assert.deepEqual([...recommendationFeatures({ description: plain }).keys()].sort(), ['length', 'rust', 'tutorial', 'webassembly'])
  assert.deepEqual([...recommendationFeatures({ description: ' '.repeat(480) + plain }).keys()].sort(), ['length', 'rust', 'tutorial', 'webassembly'])
  // A quoted `>` stays inside its tag
  assert.deepEqual([...recommendationFeatures({ description: '<a title="2 > 1" href="https://example.com">Rust</a> tutorial' }).keys()].sort(), ['rust', 'tutorial'])
  // Comparisons are not tags, and escaped query parameters stay part of their URL
  assert.deepEqual([...recommendationFeatures({ description: 'Rust: when x < 10, compile WebAssembly; when x > 20, stop. https://example.org/?id=1&amp;campaign=sponsor' }).keys()].sort(), ['compile', 'rust', 'stop', 'webassembly'])
})
test('ignores malformed subscriptions while retaining channel strings and objects', async () => {
  for (const subscriptions of [null, {}, 'channel']) {
    assert.deepEqual([...(await profile([], { subscriptions })).subscriptions], [])
  }
  const subscriptions = [null, undefined, {}, false, 42, { id: null }, '', 'string-channel', { id: 'object-channel' }]
  assert.deepEqual([...(await profile([], { subscriptions })).subscriptions], ['string-channel', 'object-channel'])
})
