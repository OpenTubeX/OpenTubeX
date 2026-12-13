import { test, expect, goTo } from '../../helpers/app.mjs'
import { captureAppFramebuffer } from '../../helpers/screenshots.mjs'

const CHANNEL = 'UCaaaaaaaaaaaaaaaaaaaaaa'
const SUMMARIZED = 'aaaaaaaaaa1'
const PARAGRAPHS = [
  'The presenter compares three placeholder tools and explains when each one is the better choice.',
  'A closing section recommends the second tool for most people.'
]

const now = Date.now()
const HOUR = 3600000

function feedVideo (videoId, title, published) {
  return {
    videoId,
    title,
    author: 'Channel A',
    authorId: CHANNEL,
    published,
    viewCount: 1000,
    lengthSeconds: 120,
    liveNow: false,
    isUpcoming: false,
    type: 'video'
  }
}

function summaryResponse (paragraphs) {
  return {
    contents: {
      twoColumnWatchNextResults: {
        results: {
          results: {
            contents: paragraphs.length === 0
              ? []
              : [{
                  expandableMetadataRenderer: {
                    expandedContent: {
                      videoSummaryContentViewModel: {
                        paragraphs: paragraphs.map(content => ({ videoSummaryParagraphViewModel: { text: { content } } }))
                      }
                    }
                  }
                }]
          }
        }
      }
    }
  }
}

test.use({
  seed: {
    settings: {
      fetchSubscriptionsAutomatically: false,
      videoCardAiSummaries: ['menu', 'hover']
    },
    profiles: [{
      _id: 'allChannels',
      name: 'All Channels',
      bgColor: '#000000',
      textColor: '#FFFFFF',
      subscriptions: [{ id: CHANNEL, name: 'Channel A', thumbnail: '' }]
    }],
    subscriptionCache: [{
      _id: CHANNEL,
      videos: [
        feedVideo(SUMMARIZED, 'Summarized video', now - HOUR),
        feedVideo('aaaaaaaaaa2', 'Video without a summary', now - 2 * HOUR)
      ],
      videosTimestamp: new Date(now - HOUR).toISOString()
    }]
  }
})

test('video cards show YouTube AI summaries from the context menu and on hover', async ({ app, page }, testInfo) => {
  const lookups = []
  await page.route('**/youtubei/v1/next**', (route) => {
    const videoId = route.request().postDataJSON()?.videoId
    lookups.push(videoId)
    return route.fulfill({ json: summaryResponse(videoId === SUMMARIZED ? PARAGRAPHS : []) })
  })
  await goTo(page, 'subscriptions')

  const cards = page.locator('.ft-list-video')
  const summarized = cards.filter({ hasText: 'Summarized video' })
  const unsummarized = cards.filter({ hasText: 'Video without a summary' })
  const menu = page.getByRole('menu', { name: 'Context menu', exact: true })
  const showSummary = menu.getByRole('menuitem', { name: 'Show AI Summary', exact: true })
  const prompt = page.getByRole('dialog', { name: 'AI-generated video summary' })
  await expect(summarized).toBeVisible()

  await summarized.locator('.title').click({ button: 'right' })
  await showSummary.click()
  await expect(prompt.locator('.summaryParagraph')).toHaveText(PARAGRAPHS)
  await expect(prompt.getByText('Summarized video', { exact: true })).toBeVisible()
  await captureAppFramebuffer(app, testInfo, 'summary prompt')
  await prompt.getByRole('button', { name: 'Close' }).click()
  await expect(prompt).toHaveCount(0)

  await unsummarized.locator('.title').click({ button: 'right' })
  await showSummary.click()
  await expect(prompt.getByText('YouTube has no AI summary for this video', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(prompt).toHaveCount(0)

  // The first lookup is cached, so hovering requests nothing more
  const popover = page.locator('.videoSummaryPopover')
  await summarized.locator('.videoThumbnail').hover()
  await expect(popover).toBeVisible()
  await expect(popover.locator('.popoverParagraph')).toHaveText(PARAGRAPHS)
  expect(lookups).toEqual([SUMMARIZED, 'aaaaaaaaaa2'])
  await captureAppFramebuffer(app, testInfo, 'summary popover')

  // Leaving the card hides the popover
  await page.mouse.move(1, 1)
  await expect(popover).toBeHidden()

  // Invidious users never contact YouTube for summaries
  await page.evaluate(() => window.$store.dispatch('updateBackendPreference', 'invidious'))
  await summarized.locator('.title').click({ button: 'right' })
  await expect(menu.getByRole('menuitem', { name: 'Play Next', exact: true })).toBeVisible()
  await expect(showSummary).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(lookups).toHaveLength(2)
})
