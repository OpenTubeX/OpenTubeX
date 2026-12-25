import { expect, goToSettingsSection, test } from '../../helpers/app.mjs'

function lineDelimitedFixture(firstRecord, lastRecord) {
  return [
    JSON.stringify(firstRecord),
    ' \t ',
    '',
    '{"broken":',
    JSON.stringify(lastRecord)
  ].join('\r\n')
}

async function mockImportFile(page, filename, content) {
  await page.evaluate(({ filename, content }) => {
    Object.defineProperty(window, 'showOpenFilePicker', {
      configurable: true,
      value: async () => [{
        getFile: async () => new File(
          [content],
          filename,
          { type: 'application/x-freetube-db' }
        )
      }]
    })
  }, { filename, content })
}

async function expectRowError(page) {
  await expect(page.locator('.toast', {
    hasText: 'Invalid JSON at row 4, skipping item'
  })).toHaveCount(1)
}

function subscriptionProfile(_id, channelId) {
  return {
    _id,
    name: _id,
    bgColor: '#000000',
    textColor: '#FFFFFF',
    subscriptions: [{ id: channelId, name: channelId, thumbnail: null }]
  }
}

function watchRecord(videoId, timeWatched) {
  return {
    _id: videoId,
    author: 'Issue 866',
    authorId: 'UCissue866',
    isLive: false,
    lengthSeconds: 60,
    published: 0,
    timeWatched,
    title: videoId,
    type: 'video',
    videoId,
    watchProgress: 0
  }
}

function playlistRecord(_id) {
  return {
    _id,
    playlistName: _id,
    videos: []
  }
}

function playlistVideo(videoId) {
  return {
    lengthSeconds: 60,
    timeAdded: 1,
    title: videoId,
    videoId
  }
}

function searchRecord(_id, lastUpdatedAt) {
  return { _id, lastUpdatedAt }
}

for (const { type, button, filename, content, success, read, expected } of [
  {
    type: 'settings',
    button: 'Import settings',
    filename: 'settings.db',
    content: lineDelimitedFixture({ _id: 'uiScale', value: 125 }, { _id: 'rememberHistory', value: false }),
    success: 'All settings have been successfully imported',
    read: () => [window.$store.getters.getUiScale, window.$store.getters.getRememberHistory],
    expected: [125, false]
  },
  {
    type: 'subscriptions',
    button: 'Import subscriptions',
    filename: 'subscriptions.db',
    content: lineDelimitedFixture(
      subscriptionProfile('issue866-profile-a', 'UCissue866-a'),
      subscriptionProfile('issue866-profile-b', 'UCissue866-b')
    ),
    success: 'All subscriptions and profiles have been successfully imported',
    read: () => window.$store.getters.getProfileList[0].subscriptions
      .map(({ id }) => id).filter(id => id.startsWith('UCissue866-')).sort(),
    expected: ['UCissue866-a', 'UCissue866-b']
  },
  {
    type: 'watch history',
    button: 'Import history',
    filename: 'watch-history.db',
    content: lineDelimitedFixture(watchRecord('issue866a01', 1), watchRecord('issue866b02', 2)),
    success: 'All watched history has been successfully imported',
    read: () => Object.keys(window.$store.getters.getHistoryCacheById)
      .filter(videoId => videoId.startsWith('issue866')).sort(),
    expected: ['issue866a01', 'issue866b02']
  },
  {
    type: 'playlists',
    button: 'Import playlists',
    filename: 'playlists.db',
    content: [
      lineDelimitedFixture(
        playlistRecord('issue866-playlist-a'),
        { ...playlistRecord('issue866-playlist-mixed-videos'), videos: [null, playlistVideo('issue866-playlist-video')] }
      ),
      JSON.stringify({ ...playlistRecord('issue866-playlist-invalid-videos'), videos: null }),
      JSON.stringify(playlistRecord('issue866-playlist-b'))
    ].join('\r\n'),
    success: '3/4 playlists have been successfully imported',
    read: () => Object.fromEntries(window.$store.getters.getAllPlaylists
      .filter(({ _id }) => _id.startsWith('issue866-playlist-'))
      .map(({ _id, videos }) => [_id, videos.map(({ videoId }) => videoId)])),
    expected: {
      'issue866-playlist-a': [],
      'issue866-playlist-b': [],
      'issue866-playlist-mixed-videos': ['issue866-playlist-video']
    }
  },
  {
    type: 'search history',
    button: 'Import search history',
    filename: 'search-history.db',
    content: lineDelimitedFixture(searchRecord('issue866-search-a', 1), searchRecord('issue866-search-b', 2)),
    success: 'All search history has been successfully imported',
    read: () => window.$store.getters.getSearchHistoryEntries
      .map(({ query }) => query).filter(query => query.startsWith('issue866-search-')).sort(),
    expected: ['issue866-search-a', 'issue866-search-b']
  }
]) {
  test(`line-delimited ${type} keep valid rows around a malformed row`, async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', error => pageErrors.push(error.message))
    const dataSection = await goToSettingsSection(page, 'data')
    await mockImportFile(page, filename, content)
    await dataSection.getByRole('button', { name: button, exact: true }).click()

    await expectRowError(page)
    await expect(page.locator('.toast', { hasText: success })).toBeVisible()
    await expect.poll(() => page.evaluate(read)).toEqual(expected)
    expect(pageErrors).toEqual([])
  })
}

test('invalid-only line-delimited imports do not report success', async ({ page }) => {
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))
  const dataSection = await goToSettingsSection(page, 'data')
  const imports = [
    {
      filename: 'issue-866-subscriptions.db',
      button: 'Import subscriptions',
      success: 'All subscriptions and profiles have been successfully imported'
    },
    {
      filename: 'issue-866-watch-history.db',
      button: 'Import history',
      success: 'All watched history has been successfully imported'
    },
    {
      filename: 'issue-866-playlists.db',
      button: 'Import playlists',
      success: /playlists? ha(?:s|ve) been successfully imported/
    },
    {
      filename: 'issue-866-search-history.db',
      button: 'Import search history',
      success: 'All search history has been successfully imported'
    }
  ]

  for (const [index, { filename, button, success }] of imports.entries()) {
    await mockImportFile(page, filename, ' \t \r\n'.repeat(index + 1) + '{"broken":')
    await dataSection.getByRole('button', { name: button, exact: true }).click()

    await expect(page.locator('.toast', {
      hasText: `Invalid JSON at row ${index + 2}, skipping item`
    })).toHaveCount(1)
    await expect(page.locator('.toast', { hasText: success })).toHaveCount(0)

    await mockImportFile(page, filename, '{}')
    await dataSection.getByRole('button', { name: button, exact: true }).click()
    await expect(page.locator('.toast', { hasText: success })).toHaveCount(0)
  }

  expect(pageErrors).toEqual([])
})

test('importing the FreeTube subscription cache as subscriptions points to the right file', async ({ page }) => {
  const dataSection = await goToSettingsSection(page, 'data')
  const subscriptionsBefore = await page.evaluate(() => window.$store.getters.getProfileList[0].subscriptions.length)
  const videos = [watchRecord('cache000001', 1)]
  await mockImportFile(page, 'subscription-cache.db', Array.from({ length: 500 }, (_, index) => JSON.stringify({
    _id: `UC${String(index).padStart(22, '0')}`,
    videos,
    videosTimestamp: 1,
    shorts: videos,
    shortsTimestamp: 1,
    liveStreams: [],
    liveStreamsTimestamp: 1,
    communityPosts: [],
    communityPostsTimestamp: 1
  })).join('\n'))
  await dataSection.getByRole('button', { name: 'Import subscriptions', exact: true }).click()

  await expect(page.locator('.toast')).toHaveText(/Choose profiles\.db or a subscriptions export instead/)
  expect(await page.evaluate(() => window.$store.getters.getProfileList[0].subscriptions.length)).toBe(subscriptionsBefore)
})

test('a large file of the wrong kind warns once per problem instead of freezing', async ({ page }) => {
  const dataSection = await goToSettingsSection(page, 'data')
  await mockImportFile(page, 'history.db', Array.from({ length: 5000 }, (_, index) => (
    JSON.stringify(watchRecord(`wrong${index}`, index))
  )).join('\n'))
  await dataSection.getByRole('button', { name: 'Import subscriptions', exact: true }).click()

  await expect(page.locator('.toast', { hasText: 'Profile object has insufficient data, skipping item' })).toHaveCount(1)
  await expect(page.locator('.toast', { hasText: 'Unknown data key: videoId' })).toHaveCount(1)
})
