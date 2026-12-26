import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'
import {
  DEFAULT_AUTOMATIC_DOWNLOAD_RULE,
  getAutomaticThumbnailRule,
  matchesAutomaticDownloadRule,
  matchesClosedAppThumbnailRule,
  normalizeAutomaticDownloadRule,
  parseAutomaticDownloadRules
} from '../../src/renderer/helpers/automaticDownloadRules.js'

const DAY = 24 * 60 * 60 * 1000
const now = Date.parse('2026-08-14T12:00:00Z')

function video (extra = {}) {
  return {
    videoId: 'abcdefghijk',
    title: 'Weekly Open Source Roundup',
    published: now - DAY,
    lengthSeconds: 600,
    isNewInSubscriptionFeed: true,
    ...extra
  }
}

test('parses and normalizes automatic download rules', () => {
  assert.deepEqual(parseAutomaticDownloadRules(''), {})
  assert.deepEqual(parseAutomaticDownloadRules('[]'), {})
  assert.deepEqual(normalizeAutomaticDownloadRule({
    includeVideos: false,
    includeShorts: true,
    minDurationSeconds: '30',
    maxFileSizeMb: 0,
    titleIncludes: null
  }), {
    ...DEFAULT_AUTOMATIC_DOWNLOAD_RULE,
    includeVideos: false,
    includeShorts: true,
    minDurationSeconds: 30,
    maxFileSizeMb: null,
    titleIncludes: ''
  })
})

test('only admits entries announced after the rule was enabled', () => {
  const rule = { enabledAt: now - 2 * DAY }

  assert.equal(matchesAutomaticDownloadRule(video(), 'videos', rule, now), true)
  assert.equal(matchesAutomaticDownloadRule(video({ published: now - 3 * DAY }), 'videos', rule, now), false)
  assert.equal(matchesAutomaticDownloadRule(video({ isNewInSubscriptionFeed: false }), 'videos', rule, now), false)
  assert.equal(matchesAutomaticDownloadRule(video({ published: undefined }), 'videos', rule, now), false)
})

test('applies content-type, duration, age, and title filters', () => {
  const rule = {
    enabledAt: now - 10 * DAY,
    includeVideos: true,
    includeShorts: false,
    includeLivestreams: false,
    minDurationSeconds: 300,
    maxDurationSeconds: 900,
    maxAgeDays: 2,
    titleIncludes: 'linux, open source',
    titleExcludes: 'sponsored, trailer'
  }

  assert.equal(matchesAutomaticDownloadRule(video(), 'videos', rule, now), true)
  assert.equal(matchesAutomaticDownloadRule(video({ lengthSeconds: '2:00' }), 'videos', rule, now), false)
  assert.equal(matchesAutomaticDownloadRule(video({ lengthSeconds: 1200 }), 'videos', rule, now), false)
  assert.equal(matchesAutomaticDownloadRule(video({ lengthSeconds: '0:00' }), 'videos', rule, now), true)
  // Only yt-dlp checks unknown durations again, so thumbnails skip them.
  assert.equal(matchesAutomaticDownloadRule(video({ lengthSeconds: '0:00' }), 'videos', rule, now, { requireKnownDuration: true }), false)
  assert.equal(matchesAutomaticDownloadRule(video({ published: now - 3 * DAY }), 'videos', rule, now), false)
  assert.equal(matchesAutomaticDownloadRule(video({ title: 'A sponsored open source roundup' }), 'videos', rule, now), false)
  assert.equal(matchesAutomaticDownloadRule(video({ title: 'Unrelated update' }), 'videos', rule, now), false)
  assert.equal(matchesAutomaticDownloadRule(video(), 'shorts', rule, now), false)
  assert.equal(matchesAutomaticDownloadRule(video({ liveNow: true }), 'videos', rule, now), false)
})

test('allows opted-in Shorts and started livestreams but not upcoming streams', () => {
  const rule = {
    enabledAt: now - 2 * DAY,
    includeVideos: false,
    includeShorts: true,
    includeLivestreams: true
  }

  assert.equal(matchesAutomaticDownloadRule(video(), 'shorts', rule, now), true)
  assert.equal(matchesAutomaticDownloadRule(video({ liveNow: true }), 'live', rule, now), true)
  assert.equal(matchesAutomaticDownloadRule(video({ isUpcoming: true }), 'live', rule, now), false)
  assert.equal(matchesAutomaticDownloadRule(video({ premiere: true }), 'videos', rule, now), false)
})

test('closed-app refreshes save the thumbnails of uploads published since saving them was turned on', () => {
  const rule = getAutomaticThumbnailRule({ enabledAt: now - 10 * DAY, saveThumbnail: true, saveThumbnailEnabledAt: now - 2 * DAY, includeLivestreams: true })

  // They can't tell which uploads are new in the feed.
  assert.equal(matchesClosedAppThumbnailRule(video({ isNewInSubscriptionFeed: false }), 'videos', rule, now), true)
  assert.equal(matchesClosedAppThumbnailRule(video({ published: now - 3 * DAY }), 'videos', rule, now), false)
  assert.equal(matchesClosedAppThumbnailRule(video({ isUpcoming: true, published: now + DAY }), 'live', rule, now), true)
  // Upcoming streams whose date didn't parse are newer than any rule, even after the clock moved back
  assert.equal(matchesClosedAppThumbnailRule(video({ isUpcoming: true, published: undefined }), 'live', rule, now), true)
  assert.equal(matchesClosedAppThumbnailRule(video({ isUpcoming: true, published: undefined }), 'live', rule, now - 3 * DAY), true)
  assert.equal(matchesClosedAppThumbnailRule(video({ published: undefined }), 'videos', rule, now), false)
  assert.equal(matchesClosedAppThumbnailRule(video(), 'videos', getAutomaticThumbnailRule({ saveThumbnail: true }), now), false)
  // Rules saved before the thumbnail time existed start with the rule.
  assert.equal(getAutomaticThumbnailRule({ enabledAt: now - 10 * DAY, saveThumbnail: true }).enabledAt, now - 10 * DAY)
})

test('a removed automatic download stays removed after a restart, while its video is still new', async () => {
  const saved = new Map()
  const localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) }
  const started = []
  /** Each load is a start of the app, whose list of downloads has this record. */
  const start = async record => {
    const module = await loadModule('src/renderer/helpers/automaticDownloads.js', {
      localStorage,
      supportsYtDlp: true,
      store: {
        getters: {
          getEnableDownloads: true,
          getYtDlpAutomaticDownloadRules: JSON.stringify({ channel: { enabledAt: 1 } }),
          getYtDlpDownloads: record ? { [record.id]: record } : {},
        },
      },
      getDownloadTemplateOptions: () => ({ mode: 'video' }),
      parseCustomDownloadTemplates: () => [],
      saveAutomaticThumbnails: async () => {},
      getCleanupKinds: () => ({ videos: false }),
      withThumbnail: () => ({}),
      ytDlp: { ytDlpDownload: async ({ videoId }) => { started.push(videoId); return { id: 1 } } },
    })
    return { ...module, refresh: () => module.startAutomaticDownloadsForChannel({ id: 'channel' }, [video({ published: Date.now() })], 'videos', key => key, null) }
  }

  const record = { id: 1, videoId: 'abcdefghijk', automatic: true, status: 'failed' }
  const failed = await start(record)
  failed.keepAutomaticDownloadRemoved(record)
  await failed.refresh()
  assert.deepEqual(started, ['abcdefghijk'], 'a failed one may be tried again')

  const completed = await start({ ...record, status: 'completed' })
  completed.keepAutomaticDownloadRemoved({ ...record, status: 'completed' })
  await (await start(null)).refresh()
  assert.deepEqual(started, ['abcdefghijk'])
})
