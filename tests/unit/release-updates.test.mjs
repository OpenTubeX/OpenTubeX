import assert from 'node:assert/strict'
import test from 'node:test'

import {
  fetchReleasePages,
  findUpdateReleases,
  isOlderRelease,
  scheduleUpdateChecks
} from '../../src/renderer/helpers/releaseUpdates.js'

const releasesOf = tags => tags.map(tag => ({ prerelease: tag.includes('nightly'), tag_name: tag }))
const tagsOf = releases => releases.map(release => release.tag_name)

// The update banner shows the first, newest update
for (const [title, installed, tags, expected] of [
  ['stable builds only update from normal GitHub releases',
    '0.29.0', ['v0.31.0-nightly-200', 'v0.30.0-beta'], ['v0.30.0-beta']],
  ['nightly builds fall back to a newer stable release',
    '0.30.0-nightly-595', ['v0.30.1-beta'], ['v0.30.1-beta']],
  ['nightly builds prefer a newer stable version over an older-version nightly',
    '0.30.0-nightly-595', ['v0.30.0-nightly-596', 'v0.30.1-beta'], ['v0.30.1-beta', 'v0.30.0-nightly-596']],
  ['nightly builds prefer a newer nightly over stable for the same version',
    '0.30.0-nightly-595', ['v0.30.1-beta', 'v0.30.1-nightly-600'], ['v0.30.1-nightly-600', 'v0.30.1-beta']],
  ['nightly build numbers are compared as complete numeric identifiers',
    '0.29.0-nightly-100', ['v0.29.0-nightly-99', 'v0.29.0-nightly-101'], ['v0.29.0-nightly-101']],
  ['the newest semantic version is selected regardless of API order',
    '0.29.0', ['v0.30.0-beta', 'v1.0.0-beta'], ['v1.0.0-beta', 'v0.30.0-beta']],
  ['installed and older releases are excluded from skipped releases',
    '0.29.0', ['v0.30.0-beta', 'v0.29.0-beta', 'v0.28.0-beta'], ['v0.30.0-beta']],
]) {
  test(title, () => {
    assert.deepEqual(tagsOf(findUpdateReleases(releasesOf(tags), installed)), expected)
  })
}

test('stops paging once a page reaches releases that are not newer than the installed build', async () => {
  const pageUrl = page => `https://api.github.com/releases?per_page=10&page=${page}`
  const pages = [['v0.31.0-beta', 'v0.30.1-nightly-350'], ['v0.30.1-beta', 'v0.29.0-beta'], ['v0.28.0-beta']].map(releasesOf)
  const requestedUrls = []
  const fetchPage = async (url) => {
    requestedUrls.push(url)
    const page = Number(new URL(url).searchParams.get('page'))
    return {
      ok: true,
      status: 200,
      headers: { get: () => page < pages.length ? `<${pageUrl(page + 1)}>; rel="next", <${pageUrl(pages.length)}>; rel="last"` : null },
      json: async () => pages[page - 1]
    }
  }

  const releases = await fetchReleasePages(pageUrl(1), fetchPage, '0.29.0')
  assert.deepEqual(requestedUrls, [pageUrl(1), pageUrl(2)])
  assert.deepEqual(tagsOf(findUpdateReleases(releases, '0.29.0')), ['v0.31.0-beta', 'v0.30.1-beta'])

  // Nightly releases older than the installed one also end the search
  requestedUrls.length = 0
  await fetchReleasePages(pageUrl(1), fetchPage, '0.30.1-nightly-400')
  assert.deepEqual(requestedUrls, [pageUrl(1)])
})

test('keeps paging past a stable release listed ahead of newer nightlies', async () => {
  // GitHub's order for these releases, which lists each stable release ahead
  // of the nightlies built on its version
  const pageUrl = page => `https://api.github.com/releases?per_page=3&page=${page}`
  const pages = [
    ['v0.37.3-beta', 'v0.37.2-nightly-2633', 'v0.37.2-beta'],
    ['v0.37.2-nightly-2600', 'v0.37.1-beta'],
    ['v0.37.1-nightly-2559']
  ].map(releasesOf)
  const requestedUrls = []
  const releases = await fetchReleasePages(pageUrl(1), async (url) => {
    requestedUrls.push(url)
    const page = Number(new URL(url).searchParams.get('page'))
    return {
      ok: true,
      status: 200,
      headers: { get: () => page < pages.length ? `<${pageUrl(page + 1)}>; rel="next"` : null },
      json: async () => pages[page - 1]
    }
  }, '0.37.2-nightly-2590')

  assert.deepEqual(requestedUrls, [pageUrl(1), pageUrl(2), pageUrl(3)])
  assert.deepEqual(
    tagsOf(findUpdateReleases(releases, '0.37.2-nightly-2590')),
    ['v0.37.3-beta', 'v0.37.2-nightly-2633', 'v0.37.2-nightly-2600']
  )
})

test('scheduleUpdateChecks repeats checks by wall-clock time', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const hour = 60 * 60 * 1000
  const visibility = Object.assign(new EventTarget(), { hidden: false })
  let checks = 0
  const stop = scheduleUpdateChecks(() => { checks++ }, 6 * hour, visibility)

  t.mock.timers.tick(6 * hour - 1)
  visibility.dispatchEvent(new Event('visibilitychange'))
  assert.equal(checks, 0)

  t.mock.timers.tick(15 * 60 * 1000)
  assert.equal(checks, 1)

  // A suspended app's timers fall behind the clock, so becoming visible checks
  t.mock.timers.setTime(Date.now() + 7 * hour)
  visibility.hidden = true
  visibility.dispatchEvent(new Event('visibilitychange'))
  t.mock.timers.tick(15 * 60 * 1000)
  assert.equal(checks, 1)
  visibility.hidden = false
  visibility.dispatchEvent(new Event('visibilitychange'))
  assert.equal(checks, 2)
  visibility.dispatchEvent(new Event('visibilitychange'))
  assert.equal(checks, 2)

  stop()
  t.mock.timers.tick(12 * hour)
  visibility.dispatchEvent(new Event('visibilitychange'))
  assert.equal(checks, 2)
})

test('update notifications dismiss only older releases', () => {
  assert.equal(isOlderRelease('v0.9.0-beta', 'v0.10.0-beta'), true)
  assert.equal(isOlderRelease('v0.40.0-beta', 'v0.39.0-beta'), false)
  assert.equal(isOlderRelease('v0.39.0-beta', 'v0.39.0-beta'), false)
  assert.equal(isOlderRelease('v0.39.0-nightly-5', 'v0.39.0-nightly-12'), true)
  assert.equal(isOlderRelease('0.38.1', 'v0.39.0-beta'), true)
  assert.equal(isOlderRelease('', 'v0.39.0-beta'), false)
})
