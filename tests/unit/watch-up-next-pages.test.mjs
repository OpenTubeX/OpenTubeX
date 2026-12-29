import assert from 'node:assert/strict'
import test from 'node:test'

import { loadWatch } from '../helpers/watch.mjs'

const errors = []
const { methods } = await loadWatch({ console: { error: (...args) => errors.push(args) } })

const videos = (...ids) => ids.map(videoId => ({ videoId }))

/** A Watch view whose Up Next lists `first`. Videos whose ID starts with `hidden` are left out, and `watched` ones go last. */
function createView(first, loadNext) {
  const view = {
    get canLoadMoreRecommendations() { return this.loadNextRecommendations !== null },
    get shownRecommendedVideos() { return this.recommendedVideos.filter(({ videoId }) => !videoId.startsWith('hidden')) },
    isListedRecommendation: () => true,
    sortWatchedVideosLast: (a, b) => a.videoId.startsWith('watched') - b.videoId.startsWith('watched'),
    setRecommendedVideos: methods.setRecommendedVideos,
    loadMore: methods.loadMoreRecommendations,
    get ids() { return this.recommendedVideos.map(({ videoId }) => videoId) },
  }
  view.setRecommendedVideos(first, loadNext)
  return view
}

test('Up Next adds each page once at its end, where watched videos stay behind the others of their page', async () => {
  const last = async () => ({ videos: videos('d'), loadNext: null })
  const view = createView(videos('watched1', 'a'), async () => ({ videos: videos('watched2', 'a', 'c', 'c'), loadNext: last }))
  assert.deepEqual(view.ids, ['a', 'watched1'])
  await Promise.all([view.loadMore(), view.loadMore()])
  assert.deepEqual(view.ids, ['a', 'watched1', 'c', 'watched2'])
  await view.loadMore()
  assert.deepEqual(view.ids, ['a', 'watched1', 'c', 'watched2', 'd'])
  assert.equal(view.canLoadMoreRecommendations, false)
  assert.equal(view.recommendationsLoading, false)
})

test('a page of hidden videos loads the next one, but not without end', async () => {
  let page = 1
  const loadNext = async () => {
    page++
    return { videos: videos(page === 3 ? 'shown' : `hidden${page}`), loadNext }
  }
  const view = createView(videos('a'), loadNext)
  await view.loadMore()
  assert.deepEqual(view.ids, ['a', 'hidden2', 'shown'])
  await view.loadMore()
  assert.equal(page, 6)
  assert.equal(view.recommendationsLoading, false)
})

test('a page that arrives after another video opened does not reach its Up Next', async () => {
  for (const settle of ['resolve', 'reject']) {
    const late = Promise.withResolvers()
    const view = createView(videos('a'), () => late.promise)
    const loading = view.loadMore()
    const nextPage = Promise.withResolvers()
    view.setRecommendedVideos(videos('other'), () => nextPage.promise)
    const loadingOther = view.loadMore()
    late[settle](settle === 'resolve' ? { videos: videos('b'), loadNext: null } : new Error('late'))
    await loading
    assert.deepEqual(view.ids, ['other'])
    assert.equal(view.recommendationsLoading, true)
    assert.equal(view.recommendationsError, null)
    nextPage.resolve({ videos: videos('more'), loadNext: null })
    await loadingOther
    assert.deepEqual(view.ids, ['other', 'more'])
  }
})

test('a failed page can load again', async () => {
  let failed = false
  const view = createView(videos('a'), async () => {
    if (!failed) {
      failed = true
      throw new Error('offline')
    }
    return { videos: videos('b'), loadNext: null }
  })
  await view.loadMore()
  assert.deepEqual([view.recommendationsError, view.recommendationsLoading, view.ids], ['offline', false, ['a']])
  assert.equal(errors.length, 1)
  await view.loadMore()
  assert.deepEqual([view.recommendationsError, view.ids], [null, ['a', 'b']])
})
