import { readFile } from 'node:fs/promises'
import { test, expect, sel, abortUnmockedRequest, goTo, defaultThemeClass } from '../../helpers/app.mjs'
import { fulfillVisualFixture, expectImagesLoaded } from '../../helpers/visual-fixtures.mjs'

const channelId = 'UCaaaaaaaaaaaaaaaaaaaaaa'
const translatedName = 'Übersetzter Kanalname'
const originalName = 'Original Channel'
const rss = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
  <title>${originalName}</title><author><name>${originalName}</name></author>
</feed>`

async function mockSearch(page, respondToFeed) {
  await page.route(/^https?:\/\//, abortUnmockedRequest)
  await page.route('https://yt3.ggpht.com/**', route => fulfillVisualFixture(route, 'avatar'))
  await page.route('https://www.youtube.com/feeds/videos.xml**', respondToFeed)
  await page.route('https://www.youtube.com/youtubei/v1/search**', route => route.fulfill({
    json: {
      contents: {
        twoColumnSearchResultsRenderer: {
          primaryContents: {
            sectionListRenderer: {
              contents: [{
                itemSectionRenderer: {
                  contents: [{
                    channelRenderer: {
                      channelId,
                      title: { simpleText: translatedName },
                      thumbnail: { thumbnails: [{ url: 'https://yt3.ggpht.com/channel-avatar', width: 160, height: 160 }] },
                      navigationEndpoint: { browseEndpoint: { browseId: channelId } },
                      subscriberCountText: { simpleText: '@examplechannel' },
                      videoCountText: { simpleText: '1.2K subscribers' },
                      descriptionSnippet: { simpleText: '' }
                    }
                  }]
                }
              }]
            }
          }
        }
      }
    }
  }))
}

async function search(page, query = 'example channel') {
  await page.locator(sel.searchInput).fill(query)
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.locator('.ft-list-channel')).toBeVisible()
}

async function setPreference(page, value) {
  await page.evaluate(value => {
    const store = window.$store
    return store.dispatch('updateAvoidTranslation', value)
  }, value)
}

for (const avoidTranslation of ['entire_app', 'watch_only']) {
  test.describe(`channel names with untranslated text ${avoidTranslation}`, () => {
    test.use({
      seed: {
        settings: {
          avoidTranslation,
          listType: 'grid',
          baseTheme: 'system',
        }
      }
    })

    test('uses the original channel name only for Entire App', async ({ page }, testInfo) => {
      let feedRequests = 0
      await mockSearch(page, route => {
        feedRequests++
        expect(new URL(route.request().url()).searchParams.get('channel_id')).toBe(channelId)
        return route.fulfill({ contentType: 'application/atom+xml', body: rss })
      })
      await search(page)
      const card = page.locator('.ft-list-channel')
      const expectedName = avoidTranslation === 'entire_app' ? originalName : translatedName
      await expect(card.locator('.h3Title')).toHaveText(expectedName)
      expect(feedRequests).toBe(avoidTranslation === 'entire_app' ? 1 : 0)

      if (avoidTranslation === 'entire_app') {
        await expectImagesLoaded(card.locator('img'))
        for (const theme of ['dark', 'light']) {
          await page.emulateMedia({ colorScheme: theme })
          await expect(page.locator('body')).toHaveClass(defaultThemeClass(theme))
          await card.screenshot({ path: testInfo.outputPath(`original-channel-${theme}.png`), animations: 'disabled' })
        }
        await card.getByRole('button', { name: 'Subscribe', exact: true }).click()
        await expect.poll(() => page.evaluate(() => {
          const store = window.$store
          return store.getters.getProfileList.find(profile => profile._id === 'allChannels')?.subscriptions
        })).toContainEqual(expect.objectContaining({ id: channelId, name: originalName }))
      }

      // Another search recreates the card and reuses the resolved name.
      await search(page, 'another channel search')
      await expect(page.locator('.ft-list-channel .h3Title')).toHaveText(expectedName)
      expect(feedRequests).toBe(avoidTranslation === 'entire_app' ? 1 : 0)
    })
  })
}

test.describe('channel name request lifecycle', () => {
  test.use({ seed: { settings: { avoidTranslation: 'entire_app' } } })

  test('preserves the search name when the RSS feed is unavailable', async ({ page }) => {
    let requested = false
    await mockSearch(page, route => {
      requested = true
      return route.fulfill({ status: 404, body: 'Not found' })
    })
    await search(page)
    await expect.poll(() => requested).toBe(true)
    await expect(page.locator('.ft-list-channel .h3Title')).toHaveText(translatedName)
  })

  test('ignores a late original name after disabling the preference', async ({ page }) => {
    let releaseFeed
    await mockSearch(page, async route => {
      await new Promise(resolve => { releaseFeed = resolve })
      await route.fulfill({ contentType: 'application/atom+xml', body: rss })
    })
    await search(page)
    await expect.poll(() => typeof releaseFeed).toBe('function')
    await setPreference(page, 'disabled')
    const feedFinished = page.waitForEvent('requestfinished', request => request.url().includes('/feeds/videos.xml'))
    releaseFeed()
    await feedFinished
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await expect(page.locator('.ft-list-channel .h3Title')).toHaveText(translatedName)
    // The completed response is cached and applied when the setting is enabled again.
    await setPreference(page, 'entire_app')
    await expect(page.locator('.ft-list-channel .h3Title')).toHaveText(originalName)
    await setPreference(page, 'watch_only')
    await expect(page.locator('.ft-list-channel .h3Title')).toHaveText(translatedName)
  })
})

test.describe('original names for existing subscriptions', () => {
  const savedName = 'Saved Channel Name'
  test.use({
    seed: {
      // The startup page would refresh the seeded subscription. Once the test
      // mocks YouTube, an aborted refresh puts its origin, and the search,
      // behind network recovery's backoff.
      settings: { avoidTranslation: 'entire_app', fetchSubscriptionsAutomatically: false },
      profiles: [{
        _id: 'allChannels',
        name: 'All Channels',
        bgColor: '#000000',
        textColor: '#FFFFFF',
        subscriptions: [{ id: channelId, name: savedName, thumbnail: '' }]
      }]
    }
  })

  test('preserves existing names while resolving and reusing original names', async ({ page }) => {
    let releaseFeed
    let feedRequests = 0
    await mockSearch(page, async route => {
      feedRequests++
      await new Promise(resolve => { releaseFeed = resolve })
      await route.fulfill({ contentType: 'application/atom+xml', body: rss })
    })
    const subscription = () => page.evaluate(() => {
      const store = window.$store
      return store.getters.getProfileList[0].subscriptions[0]
    })
    await search(page)
    await expect.poll(() => typeof releaseFeed).toBe('function')
    // Search can update the avatar while it waits, but must not persist a translated name.
    await expect.poll(async () => (await subscription()).thumbnail).toBe('https://yt3.ggpht.com/channel-avatar')
    expect((await subscription()).name).toBe(savedName)
    releaseFeed()
    await expect(page.locator('.ft-list-channel .h3Title')).toHaveText(originalName)
    await expect.poll(async () => (await subscription()).name).toBe(originalName)

    await search(page, 'another channel search')
    await expect(page.locator('.ft-list-channel .h3Title')).toHaveText(originalName)
    await expect.poll(async () => (await subscription()).name).toBe(originalName)
    expect(feedRequests).toBe(1)
  })

  test('replaces saved translated names in the channel list', async ({ page }) => {
    await mockSearch(page, route => route.fulfill({ contentType: 'application/atom+xml', body: rss }))
    await goTo(page, 'subscribedchannels')
    const channel = page.locator('.channel').filter({ has: page.locator('.channelName') })
    await expect(channel.locator('.channelName')).toHaveText(originalName)
    await expect.poll(() => page.evaluate(() => {
      const store = window.$store
      return store.getters.getProfileList[0].subscriptions[0].name
    })).toBe(originalName)
  })
})

test.describe('playlist owner names', () => {
  test.use({
    seed: {
      settings: { avoidTranslation: 'entire_app', backendPreference: 'local', backendFallback: false, enableSearchSuggestions: false }
    }
  })

  test('updates the tab title and saved playlist when the original owner name arrives', async ({ page }) => {
    const playlistId = 'PL-translated-owner'
    const lockup = JSON.parse(await readFile(new URL('../../fixtures/innertube/watch/review-channel-lockup.json', import.meta.url), 'utf8'))
    let releaseFeed
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    await page.route('https://i.ytimg.com/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
    await page.route('https://www.youtube.com/feeds/videos.xml**', async route => {
      await new Promise(resolve => { releaseFeed = resolve })
      await route.fulfill({ contentType: 'application/atom+xml', body: rss })
    })
    await page.route('https://www.youtube.com/youtubei/v1/browse**', route => route.fulfill({
      json: {
        metadata: { playlistMetadataRenderer: { title: 'Owner playlist', description: '' } },
        sidebar: {
          playlistSidebarRenderer: {
            items: [{
              playlistSidebarPrimaryInfoRenderer: {
                title: { simpleText: 'Owner playlist' },
                stats: [{ simpleText: '1 video' }, { simpleText: 'No views' }],
                thumbnailRenderer: {
                  playlistVideoThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/sampleVid01/hqdefault.jpg', width: 480, height: 360 }] } }
                }
              }
            }, {
              playlistSidebarSecondaryInfoRenderer: {
                videoOwner: {
                  videoOwnerRenderer: {
                    title: { runs: [{ text: translatedName, navigationEndpoint: { browseEndpoint: { browseId: channelId } } }] },
                    thumbnail: { thumbnails: [] }
                  }
                }
              }
            }]
          }
        },
        contents: {
          twoColumnBrowseResultsRenderer: {
            tabs: [{
              tabRenderer: {
                selected: true,
                content: {
                  sectionListRenderer: {
                    contents: [{
                      itemSectionRenderer: {
                        contents: [{ playlistVideoListRenderer: { playlistId, contents: [{ lockupViewModel: lockup }] } }]
                      }
                    }]
                  }
                }
              }
            }]
          }
        }
      }
    }))

    await page.locator(sel.searchInput).fill(`https://www.youtube.com/playlist?list=${playlistId}`)
    await page.locator(sel.searchInput).press('Enter')
    const info = page.locator('.playlistInfo')
    await expect(info).toContainText(translatedName)
    await expect.poll(() => typeof releaseFeed).toBe('function')
    await info.getByTitle('Save Playlist').click()
    const savedOwner = () => page.evaluate(id => window.$store.getters.getPlaylistBookmark(id)?.uploader.name, playlistId)
    await expect.poll(savedOwner).toBe(translatedName)

    releaseFeed()
    await expect(info).toContainText(originalName)
    await expect(page.locator('.tab.active .tabTitleText')).toHaveText(`Owner playlist | ${originalName}`)
    await expect.poll(savedOwner).toBe(originalName)
  })
})
