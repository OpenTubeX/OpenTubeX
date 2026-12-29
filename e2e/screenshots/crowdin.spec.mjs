// Takes the pictures of the app that translators see on Crowdin. See docs/screenshots/README.md.
import { test as base, expect, defaultThemeClass, goTo, goToSettingsSection, mainProfile, openAdvancedSettings, openInterfaceCustomizer, openCustomThemeEditor, openThemeGallery, sel, submitSearch, YOUTUBE_ACCOUNT } from '../helpers/app.mjs'
import { hashPassword } from '../../src/renderer/helpers/passwords.js'
import { invidiousChannel, invidiousVideo } from '../helpers/invidious.mjs'
import { mockCapacitorPhoneLayout } from '../helpers/mobile.mjs'
import { activeTab, openMockedVideo, openPlayerOptions } from '../helpers/player.mjs'
import { selectChannelTab } from '../helpers/tabs.mjs'
import { fulfillVisualFixture } from '../helpers/visual-fixtures.mjs'
import { clickVideoAction, mockPlayableWatchPage, startFakeLiveChat, watchViewHandle } from '../helpers/watch.mjs'
import { WATCH_PAGE_SEED } from '../helpers/watch-page.mjs'
import { takeTaggedScreenshot } from './stringTags.mjs'

const PASSWORD = await hashPassword('test-settings-password')
const DAY = 24 * 60 * 60 * 1000
const now = Date.now()
const CHANNELS = ['Example Channel', 'Travel Diary', 'Cooking at Home', 'Science Weekly'].map((name, index) => ({
  id: `UC${String.fromCharCode(97 + index).repeat(22)}`, name, thumbnail: `https://yt3.googleusercontent.com/channel${index}=s176`,
}))
const VIDEOS = [
  'A walk through the old town', 'Bread for beginners', 'Why the sky is blue', 'Ten days in the mountains',
  'Building a small shelf', 'Soup for cold days', 'How bridges carry weight', 'The quiet coast',
].map((title, index) => ({
  videoId: `example${String(index).padStart(4, '0')}`,
  title,
  author: CHANNELS[index % CHANNELS.length].name,
  authorId: CHANNELS[index % CHANNELS.length].id,
  published: now - (index + 1) * DAY,
  viewCount: 1200 * (index + 1),
  lengthSeconds: 300 + 45 * index,
  liveNow: false,
  isUpcoming: false,
  type: 'video',
}))
const dateKey = days => new Date(now - days * DAY).toISOString().slice(0, 10)

/** A library with some of everything, and the features on that show more settings. */
const seed = (settings = {}) => ({
  settings: {
    ...WATCH_PAGE_SEED,
    fetchSubscriptionsAutomatically: false,
    highlightChangedSettings: false,
    enableTimestampNotes: true,
    enableVideoMetadataCache: true,
    enableRssFeeds: true,
    enableThumbnailSaving: true,
    useSponsorBlock: true,
    useDeArrowTitles: true,
    useDeArrowThumbnails: true,
    useReturnYouTubeDislikes: true,
    useAiSlopList: true,
    useVoiceOverTranslation: true,
    sponsorBlockEnableSubmission: true,
    useProxy: true,
    vimNavigation: true,
    onlyShowLatestFromChannel: true,
    saveChannelData: true,
    trackRemovedVideos: true,
    enableScreenshot: true,
    useQuickPlaybackSpeedBar: true,
    bedtimeReminder: true,
    timestampNotes: [['note-1', 42, 'The view from the tower'], ['note-2', 130, '']].map(([id, seconds, text]) => ({
      id, videoId: VIDEOS[0].videoId, externalUrl: '', title: VIDEOS[0].title, channelName: VIDEOS[0].author, thumbnail: '', seconds, text, createdAt: now - DAY, updatedAt: now - DAY,
    })),
    subscriptionGroups: [{ id: 'group-1', name: 'Hobbies', channelIds: [CHANNELS[1].id, CHANNELS[2].id] }],
    ...settings,
  },
  profiles: [mainProfile(CHANNELS), { _id: 'profile-2', name: 'Learning', bgColor: '#3f51b5', textColor: '#FFFFFF', subscriptions: [CHANNELS[3]] }],
  history: VIDEOS.slice(0, 6).map((video, index) => ({
    ...video, _id: video.videoId, description: '', watchProgress: index === 1 ? video.lengthSeconds : 60 * index, isWatched: index === 1, timeWatched: now - index * DAY / 2, isLive: false,
  })),
  playlists: [
    ['favorites', 'Favorites', true], ['watchLater', 'Watch Later', true], ['weekend', 'Weekend', false],
  ].map(([_id, playlistName, isProtected]) => ({
    _id,
    playlistName,
    protected: isProtected,
    description: '',
    videos: VIDEOS.slice(0, 5).map((video, index) => ({ ...video, timeAdded: now - index * DAY, playlistItemId: `${_id}-${index}` })),
    createdAt: now - 30 * DAY,
    lastUpdatedAt: now - DAY,
  })),
  subscriptionCache: CHANNELS.map(channel => {
    const timestamp = new Date(now).toISOString()
    return {
      _id: channel.id,
      videos: VIDEOS.filter(video => video.authorId === channel.id),
      videosTimestamp: timestamp,
      shorts: [],
      shortsTimestamp: timestamp,
      liveStreams: [],
      liveStreamsTimestamp: timestamp,
      communityPosts: [],
      communityPostsTimestamp: timestamp,
    }
  }),
  watchStats: [
    ...Array.from({ length: 20 }, (_, day) => ({ _id: dateKey(day), date: dateKey(day), seconds: 1200 + 600 * (day % 5) })),
    { _id: 'history-watch-time-v1', completedAt: now, hadEstimates: false, adjustment: null },
  ],
})

async function useLocalImages(page) {
  await page.route(/^https:\/\/(i\.ytimg\.com|invidious\.test)\/vi|^https:\/\/dearrow-thumb/, route => fulfillVisualFixture(route, 'video-thumbnail'))
  await page.route(/^https:\/\/(yt3\.|invidious\.test\/ggpht\/)/, route => fulfillVisualFixture(route, 'avatar'))
}

/** Answers for YouTube from recordings, but with made-up content. */
async function mockWatchPage(app, page, options) {
  await mockPlayableWatchPage(app, page, { ...options, editNext: replaceRecordedTexts, editComments: replaceRecordedTexts })
  // The mock blocks every image, and the newest route wins.
  await useLocalImages(page)
}

/** Scrolls down and takes a picture of each part. */
async function takeLowerParts(scroller, take) {
  for (let part = 2; part < 12; part++) {
    const moved = await scroller.evaluate(element => {
      const before = element.scrollTop
      element.scrollTop += element.clientHeight * 0.85
      return element.scrollTop - before > 1
    })
    if (!moved) return
    await take(part)
  }
}

const test = base.extend({
  /** Takes pictures, and one more for each lower part of a page with `scroll`, the element around it. */
  shoot: async ({ app, page }, use, testInfo) => {
    page.setDefaultTimeout(8_000)
    await useLocalImages(page)
    const session = await page.context().newCDPSession(page)
    const resize = async (width, height) => {
      await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height])
    }
    await app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setMinimumSize(200, 200))
    await resize(1280, 860)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(page.locator('body')).toHaveClass(defaultThemeClass('light'))
    const seen = new Set()
    const shoot = async (name, { scroll, options } = {}) => {
      const take = async part => {
        const keys = await takeTaggedScreenshot(page, testInfo, part === 1 ? name : `${name}-${part}`, part === 1 ? null : seen)
        for (const key of keys) seen.add(key)
      }
      const scroller = await scroll?.evaluateHandle(root => {
        const area = element => element.clientWidth * element.clientHeight
        return [root, ...root.querySelectorAll('*')]
          .filter(element => ['auto', 'scroll'].includes(getComputedStyle(element).overflowY) && element.scrollHeight - element.clientHeight > 20 && element.checkVisibility())
          .sort((a, b) => area(b) - area(a))[0] ?? document.scrollingElement
      })
      // Opening the advanced options scrolled to them.
      await scroller?.evaluate(element => { element.scrollTop = 0 })
      await take(1)
      if (scroller) await takeLowerParts(scroller, take)
      // The choices of its dropdowns that show at least three more strings
      const selects = options?.getByRole('combobox').filter({ visible: true })
      for (let index = 0; index < await selects?.count(); index++) {
        const select = selects.nth(index)
        const id = await select.getAttribute('aria-controls')
        if (!id?.endsWith('-listbox') || await select.isDisabled()) continue
        await select.click()
        const list = page.locator(`[id="${id}"]`)
        await expect(list).toBeVisible()
        const setting = await select.evaluate(element => element.closest('[data-setting-key]')?.dataset.settingKey ?? '')
        const label = (setting || await select.evaluate(element => document.getElementById(element.getAttribute('aria-labelledby'))?.textContent ?? ''))
          .replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
        if (label) {
          const keys = await takeTaggedScreenshot(page, testInfo, `${name}-${label}`, seen, 3)
          for (const key of keys) seen.add(key)
        }
        await page.keyboard.press('Escape')
        await expect(list).toBeHidden()
      }
    }
    await use(Object.assign(shoot, { resize }))
    // A fresh profile asks before it closes.
    await page.evaluate(() => window.$store.dispatch('updateConfirmCloseApp', false))
  },
})
test.use({ launchArgs: ['--lang=en-US'], systemLocale: 'en_US', seed: seed() })

const settingsWindow = page => page.locator('.settingsWindow')
/** Makes the settings window as large as a tall app window, so its pages need fewer pictures. */
async function enlargeSettings(page, shoot) {
  await shoot.resize(1280, 1300)
  const maximize = settingsWindow(page).getByRole('button', { name: 'Maximize', exact: true })
  if (await maximize.isVisible()) await maximize.click()
}
const dialog = (page, name) => page.getByRole('dialog', name ? { name } : {}).filter({ visible: true }).last()

for (const [name, section] of [
  ['general-behavior', 'general-behavior'], ['general-tabs', 'general-tabs'], ['general-notifications', 'general-notifications'], ['general-language', 'general-language'],
  ['appearance-theme', 'theme'], ['appearance-layout', 'layout'], ['appearance-navigation', 'appearance-navigation'], ['appearance-video-lists', 'content-appearance'],
  ['player-playback', 'playback'], ['player-controls', 'player'], ['player-viewing', 'player-viewing'], ['player-captions', 'caption-appearance'],
  ['add-ons', 'add-ons'], ['subscriptions-feeds', 'subscription'], ['subscriptions-channels', 'channel'], ['downloads', 'download'],
  ['focus-distraction-free', 'distraction'], ['focus-digital-wellbeing', 'wellbeing'], ['focus-parental-control', 'parental-control'],
  ['privacy', 'privacy'], ['data', 'data'], ['data-storage', 'storage'], ['accounts-sync', 'sync'], ['accounts-youtube', 'youtube-account'],
  ['advanced-providers', 'proxy'], ['advanced-external', 'external-software'], ['advanced-troubleshooting', 'diagnostics'],
]) {
  test(`settings ${name}`, async ({ page, shoot }) => {
    const content = await goToSettingsSection(page, section)
    await enlargeSettings(page, shoot)
    await openAdvancedSettings(content)
    await expect(content.getByText(/^Checking /).filter({ visible: true })).toHaveCount(0)
    await shoot(`settings-${name}`, { scroll: settingsWindow(page), options: content })
  })
}

test('yt-dlp source', async ({ page, shoot }) => {
  const content = await goToSettingsSection(page, 'external-software')
  await enlargeSettings(page, shoot)
  await content.getByRole('combobox', { name: 'yt-dlp source' }).click()
  await shoot('settings-advanced-external-yt-dlp-source')
})

// Pages and dialogs that a button in Settings opens.
for (const [name, section, button] of [
  ['quick-speed-bar', 'playback', 'Customize quick playback speed bar'], ['saved-channels', 'channel', /channels/i],
  ['rss-feeds', 'subscription', 'Manage RSS feeds'], ['automatic-downloads', 'download', /^Manage automatic downloads/],
  ['app-icon', 'theme', 'App icon'], ['tray-icon', 'theme', 'Tray icon'], ['download-templates', 'download', /^Manage download templates/],
  ['page-view-types', 'content-appearance', 'Layouts per page'], ['export-backup', 'data', 'Export backup'],
]) {
  test(`settings subpage ${name}`, async ({ page, shoot }) => {
    const content = await goToSettingsSection(page, section)
    await openAdvancedSettings(content)
    await content.getByRole('button', { name: button }).filter({ visible: true }).first().click()
    await enlargeSettings(page, shoot)
    await shoot(`settings-${name}`, { scroll: settingsWindow(page) })
  })
}

for (const editor of ['navigation', 'quick settings', 'subscription tabs', 'watch page', 'control bar', 'fullscreen actions', 'mini player']) {
  test(`customize ${editor}`, async ({ page, shoot }) => {
    await openInterfaceCustomizer(page, editor)
    await enlargeSettings(page, shoot)
    await shoot(`customize-${editor.replace(' ', '-')}`, { scroll: settingsWindow(page) })
  })
}

test('themes', async ({ page, shoot }) => {
  await goToSettingsSection(page, 'theme')
  await openThemeGallery(page)
  await enlargeSettings(page, shoot)
  await shoot('settings-themes', { scroll: settingsWindow(page) })
  await openCustomThemeEditor(page)
  await shoot('settings-custom-theme', { scroll: settingsWindow(page) })
  await page.locator('.customThemeEditor .colorFieldTrigger').first().click()
  await expect(page.locator('.colorPickerPopover')).toBeVisible()
  await shoot('color-picker')
})

test('settings search and shortcuts', async ({ page, shoot }) => {
  await goTo(page, 'settings')
  await page.locator('.settingsHeaderActions').getByRole('button', { name: 'Indicators', exact: true }).click()
  await shoot('settings-indicators')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Show Keyboard Shortcuts' }).click()
  await enlargeSettings(page, shoot)
  await shoot('keyboard-shortcuts', { scroll: settingsWindow(page) })
})

for (const [name, route] of [
  ['home', 'home'], ['subscriptions', 'subscriptions'], ['subscribed-channels', 'subscribedchannels'], ['history', 'history'], ['stats', 'stats'],
  ['notes', 'notes'], ['playlists', 'userplaylists'],
]) {
  test(`page ${name}`, async ({ page, shoot }) => {
    await goTo(page, route)
    await expect(page.locator(sel.activeTab)).not.toHaveText(route === 'subscriptions' ? /^$/ : /Subscriptions/)
    await shoot(name, { scroll: page.locator('body') })
  })
}

test('page removed-videos', async ({ page, shoot }) => {
  const tab = await page.evaluate(() => window.ftElectron.tabs.create({ route: '/removed-videos', makeActive: false }))
  await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
  await expect(page).toHaveURL(/#\/removed-videos/)
  await shoot('removed-videos')
})

test('playlist', async ({ page, shoot }) => {
  await goTo(page, 'userplaylists')
  await page.locator('a[href*="playlist/weekend"]').filter({ visible: true }).first().click()
  await expect(page.locator('.playlistOptions').filter({ visible: true })).toBeVisible()
  await shoot('playlist')
  await page.locator('.playlistOptions').filter({ visible: true }).getByRole('button', { name: 'More', exact: true }).click()
  await shoot('playlist-menu')
})

test('playlist editing', async ({ page, shoot }) => {
  await goTo(page, 'userplaylists')
  await page.locator('a[href*="playlist/weekend"]').filter({ visible: true }).first().click()
  await page.locator('.playlistOptions').filter({ visible: true }).getByRole('button', { name: /^Edit/ }).first().click()
  await shoot('playlist-edit')
})

test('playlist dialogs', async ({ page, shoot }) => {
  await goTo(page, 'userplaylists')
  await page.evaluate(videos => window.$store.dispatch('showAddToPlaylistPromptForManyVideos', { videos }), VIDEOS.slice(0, 2))
  await expect(dialog(page)).toBeVisible()
  await shoot('add-to-playlist')
  await dialog(page).getByRole('button', { name: /Create New Playlist|New Playlist/ }).first().click()
  await shoot('create-playlist')
})

test('search', async ({ page, shoot }) => {
  await page.locator('.navFilterButton').click()
  await expect(dialog(page)).toBeVisible()
  await shoot('search-filters', { scroll: dialog(page) })
})

test('command palette', async ({ page, shoot }) => {
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible()
  await shoot('command-palette', { scroll: page.getByRole('dialog', { name: 'Command palette' }) })
})

test('header menus', async ({ page, shoot }) => {
  await page.locator('.profileTrigger').click()
  await expect(page.locator('.quickSettingsMenu')).toBeVisible()
  await shoot('quick-settings', { scroll: page.locator('.quickSettingsMenu') })
  await page.keyboard.press('Escape')
  await goTo(page, 'downloads')
  await shoot('downloads')
})

test('tab organizer', async ({ page, shoot }) => {
  await page.evaluate(async titles => {
    for (const title of titles) await window.ftElectron.tabs.create({ route: { path: '/subscriptions' }, title, activate: false, lazyLoad: true })
  }, VIDEOS.slice(0, 4).map(video => video.title))
  await page.locator(sel.tabOrganizerButton).click()
  const organizer = page.getByRole('dialog', { name: 'Tab Organizer', exact: true })
  await expect(organizer).toBeVisible()
  await shoot('tab-organizer', { scroll: organizer })
  await organizer.getByRole('button', { name: 'Create Group', exact: true }).click()
  await shoot('tab-organizer-create-group')
  await page.keyboard.press('Escape')
  await organizer.getByRole('button', { name: 'Select All', exact: true }).click()
  await organizer.getByRole('button', { name: 'Create Group', exact: true }).click()
  await dialog(page, 'Create Group').getByRole('textbox').fill('Reading')
  await dialog(page, 'Create Group').getByRole('textbox').press('Enter')
  await organizer.locator('.tabGroup').getByRole('button', { name: /icon|color/i }).first().click()
  await expect(organizer.locator('.groupIconPicker')).toBeVisible()
  await shoot('tab-organizer-group-icons')
})

test('menus of tabs and videos', async ({ page, shoot }) => {
  await goTo(page, 'history')
  await page.locator('.ft-list-video .title').first().click({ button: 'right' })
  await expect(page.locator('.contextMenu').first()).toBeVisible()
  await shoot('video-context-menu')
  await page.keyboard.press('Escape')
  await page.locator(sel.tabs).first().click({ button: 'right' })
  await expect(page.locator('.contextMenu').first()).toBeVisible()
  await shoot('tab-context-menu')
})

test('subscription group and channel settings', async ({ page, shoot }) => {
  await goTo(page, 'subscribedchannels')
  await page.getByRole('button', { name: 'New Group' }).first().click()
  await expect(dialog(page, 'New Group')).toBeVisible()
  await shoot('subscription-group', { scroll: dialog(page, 'New Group') })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Subscription settings' }).first().click()
  await shoot('subscription-settings')
})

test('profiles', async ({ page, shoot }) => {
  await goToSettingsSection(page, 'subscription')
  await page.getByRole('button', { name: 'Open profile manager' }).click()
  await enlargeSettings(page, shoot)
  await shoot('profiles', { scroll: settingsWindow(page) })
  await page.getByRole('button', { name: 'Create New Profile' }).click()
  await shoot('profile-create', { scroll: settingsWindow(page) })
})

test.describe('fresh installation', () => {
  test.use({ showTutorial: true, seed: { freshProfile: true } })
  test('tutorial', async ({ page, shoot }) => {
    const tutorial = page.locator('.tutorialOverlay')
    await expect(tutorial).toBeVisible()
    await shoot('tutorial')
    await tutorial.getByRole('button', { name: 'Start fresh' }).click()
    for (let step = 2; step < 12; step++) {
      await shoot(`tutorial-step-${step}`)
      const next = tutorial.getByRole('button', { name: 'Next', exact: true })
      if (await next.count() === 0) break
      await next.click()
    }
  })
})

test('about', async ({ page, shoot }) => {
  await page.evaluate(() => window.$store.dispatch('showSettingsWindow', 'about'))
  await expect(settingsWindow(page)).toBeVisible()
  await shoot('about', { scroll: settingsWindow(page) })
})

const COMMENTS = ['What a lovely place, I went there last summer.', 'Thanks for making this!', 'Which camera do you use?']

/** The recorded responses hold real people's videos and comments. Replaces them with made-up ones. */
function replaceRecordedTexts(json) {
  let videos = 0
  let comments = 0
  const edit = value => {
    if (!value || typeof value !== 'object') return
    const lockup = value.lockupMetadataViewModel
    if (lockup) {
      const video = VIDEOS[++videos % VIDEOS.length]
      lockup.title = { content: video.title }
      const channel = lockup.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]
      if (channel) channel.text = { content: video.author }
    }
    const comment = value.commentEntityPayload
    if (comment?.author) {
      comments++
      comment.author.displayName = `@viewer${comments}`
      comment.properties.content = { content: COMMENTS[comments % COMMENTS.length] }
    }
    for (const [key, child] of Object.entries(value)) {
      if (/^(attributedDescription|attributedDescriptionBodyText)$/.test(key)) value[key] = { content: 'A quiet walk past the market, the church and the old city wall.' }
      else if (typeof child === 'string') value[key] = child.replaceAll('Me at the zoo', VIDEOS[0].title).replace(/^jawed$/, VIDEOS[0].author)
      else edit(child)
    }
  }
  edit(json)
}

/** Opens the recorded video, paused. */
async function openVideo(app, page, shoot, options) {
  await shoot.resize(1280, 1200)
  await mockWatchPage(app, page, options)
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  return watchViewHandle(page)
}

test('watch page', async ({ app, page, shoot }) => {
  await openVideo(app, page, shoot, { captionTranslations: true })
  await shoot('watch')
  await page.locator(`${activeTab} .watchVideoInfo .shareButton .iconButton`).filter({ visible: true }).click()
  await expect(page.locator('.linkSections').filter({ visible: true })).toBeVisible()
  await shoot('watch-share')
})

test('watch page comments', async ({ app, page, shoot }) => {
  await openVideo(app, page, shoot, { ownerReply: true })
  await expect(page.locator(`${activeTab} .commentsTitle`)).toBeVisible()
  await page.locator(`${activeTab} .commentsTitle`).evaluate(title => title.scrollIntoView({ block: 'start' }))
  await shoot('watch-comments')
})

test('watch page panels', async ({ app, page, shoot }) => {
  const watchView = await openVideo(app, page, shoot, { captionTranslations: true })
  await watchView.evaluate(view => { view.showTranscript = true })
  await expect(page.locator('.transcriptCard')).toBeVisible()
  await shoot('watch-transcript')
})

test('watch page live chat', async ({ app, page, shoot }) => {
  await startFakeLiveChat(await openVideo(app, page, shoot), {
    messages: [
      { id: 'one', text: 'Hello from the coast!', author: '@viewer1' }, { id: 'two', text: 'Great view today', author: '@viewer2' },
      { id: 'three', text: 'Thank you for the stream!', amount: '$10.00', author: '@viewer3' },
    ],
  })
  await expect(page.locator('.liveChatComments')).toBeVisible()
  await shoot('watch-live-chat')
})

test('watch page formats and downloads', async ({ app, page, shoot }) => {
  await openVideo(app, page, shoot)
  await clickVideoAction(page, 'Change Media Formats')
  await expect(dialog(page, 'Change Media Formats')).toBeVisible()
  await shoot('watch-change-formats')
})

test.describe('password', () => {
  test.use({ seed: { ...seed({ settingsPassword: PASSWORD }) } })
  test('settings password', async ({ page, shoot }) => {
    await goTo(page, 'settings')
    await expect(settingsWindow(page).locator('input[type="password"]')).toBeVisible()
    await shoot('settings-password')
  })
})

test('SponsorBlock submission', async ({ app, page, shoot }) => {
  await openVideo(app, page, shoot)
  await page.locator('.ftVideoPlayer').hover()
  await page.locator('.sponsorblock-start-button').click()
  await page.locator('.ftVideoPlayer video').evaluate(video => { video.currentTime += 5 })
  await page.locator('.ftVideoPlayer').hover()
  await page.locator('.sponsorblock-end-button').click()
  await expect(page.locator('.sponsorBlockSubmissionMenu')).toBeVisible()
  await shoot('sponsorblock-submission')
})

test('timestamp note', async ({ app, page, shoot }) => {
  await openVideo(app, page, shoot)
  await page.locator('.ftVideoPlayer').hover()
  await page.keyboard.press('n')
  await expect(page.getByRole('dialog', { name: /^Note at / })).toBeVisible()
  await shoot('timestamp-note')
})

test('queue', async ({ app, page, shoot }) => {
  await page.evaluate(videos => videos.forEach(video => window.$store.commit('addVideoToWatchQueue', { video: { ...video, thumbnail: `https://i.ytimg.com/vi/${video.videoId}/mqdefault.jpg` } })), VIDEOS.slice(1, 5))
  await openVideo(app, page, shoot)
  await shoot('watch-queue')
})

test.describe('digital wellbeing', () => {
  test.use({ seed: { ...seed({ dailyWatchTimeLimit: 10 }) } })
  test('watch time limit', async ({ app, page, shoot }) => {
    await mockWatchPage(app, page)
    await submitSearch(page, 'https://www.youtube.com/watch?v=jNQXAC9IVRw')
    await expect(dialog(page, 'Daily watch time limit reached')).toBeVisible({ timeout: 30_000 })
    await shoot('watch-time-limit')
  })
})

test('download dialogs', async ({ page, shoot }) => {
  await goTo(page, 'history')
  await page.locator('.ft-list-video .title').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Download', exact: true }).click()
  await expect(dialog(page)).toBeVisible()
  await shoot.resize(1280, 1300)
  await dialog(page).locator('details:not([open]) > summary').evaluateAll(summaries => summaries.forEach(summary => summary.click()))
  await shoot('download-video', { scroll: dialog(page), options: dialog(page) })
})

test('downloads with items', async ({ page, shoot }) => {
  const download = (id, values) => ({
    id,
    videoId: VIDEOS[id].videoId,
    title: VIDEOS[id].title,
    mode: 'video',
    status: 'completed',
    percent: 100,
    destination: `Videos/${id}.webm`,
    destinations: [`Videos/${id}.webm`],
    files: [{ videoId: VIDEOS[id].videoId, author: VIDEOS[id].author, path: `Videos/${id}.webm`, extension: 'webm' }],
    sizeBytes: 74_000_000,
    ...values,
  })
  await goTo(page, 'downloads')
  await page.evaluate(downloads => downloads.forEach(item => window.$store.commit('upsertYtDlpDownload', item)), [
    download(1), download(2, { status: 'downloading', percent: 62, speed: '4.2MiB/s', eta: '00:19', destination: '', destinations: [], files: [] }),
    download(3, { status: 'error', percent: 10, errorMessage: 'The connection was reset', destination: '', destinations: [], files: [] }),
    download(4, { status: 'queued', percent: 0, destination: '', destinations: [], files: [] }),
  ])
  await expect(page.locator('.downloadRow')).toHaveCount(4)
  await shoot('downloads-with-items')
})

test('sync', async ({ page, shoot }) => {
  await page.route('https://sync.opentubex.org/health', route => route.fulfill({
    json: { status: 'ok', privacy_policy_url: 'https://operator.example/privacy', capabilities: { encrypted_sync: 1, live_sync: 1, key_pairing: 1 } },
  }))
  const section = await goToSettingsSection(page, 'sync')
  await section.locator('label.switch-label').filter({ hasText: 'Enable sync' }).click()
  await expect(section.getByRole('button', { name: 'Log in' })).toBeVisible()
  await enlargeSettings(page, shoot)
  await openAdvancedSettings(section)
  await shoot('sync-login', { scroll: settingsWindow(page) })
})

test('sync signed in', async ({ page, shoot }) => {
  const section = await goToSettingsSection(page, 'sync')
  await page.evaluate(() => {
    const store = window.$store
    store.commit('setSyncServerUrl', '')
    store.commit('setSyncServerUsername', 'example')
    store.commit('setSyncServerToken', 'test-token')
    store.commit('setSyncServerPrivacyMode', 'enhanced')
    store.commit('setSyncServerActivity', ['added', 'removed', 'updated'].map((action, index) => ({
      id: String(index), deviceName: 'Laptop', collection: 'subscriptions', action, item: `Channel ${index + 1}`, createdAt: Date.now() - index * 60000,
    })))
    store.commit('setSyncServerLiveSupported', true)
    store.commit('setSyncServerEnabled', true)
  })
  await expect(section.locator('.syncActivity')).toBeVisible()
  await enlargeSettings(page, shoot)
  await openAdvancedSettings(section)
  await shoot('sync-signed-in', { scroll: settingsWindow(page) })
})

for (const account of ['youtube', 'twitch', 'odysee']) {
  test(`sign in to ${account}`, async ({ page, shoot }) => {
    const section = await goToSettingsSection(page, `${account}-account`)
    await section.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(dialog(page, 'Sign in')).toBeVisible()
    await shoot(`sign-in-${account}`)
  })
}

test('youtube account', async ({ page, shoot }) => {
  await page.evaluate(account => window.$store.commit('setYouTubeAccount', account), YOUTUBE_ACCOUNT)
  await goToSettingsSection(page, 'youtube-account')
  await enlargeSettings(page, shoot)
  await shoot('youtube-account', { scroll: settingsWindow(page) })
})

/** Answers like an Invidious server, for pages that need results. */
async function useInvidious(page) {
  await page.evaluate(async () => {
    await window.$store.dispatch('updateDefaultInvidiousInstance', 'https://invidious.test')
    window.$store.commit('setCurrentInvidiousInstance', 'https://invidious.test')
    await window.$store.dispatch('updateBackendPreference', 'invidious')
  })
  const videos = VIDEOS.map(video => invidiousVideo({
    ...video, published: Math.floor(video.published / 1000), publishedText: '1 day ago', viewCountText: '1K views', videoThumbnails: [], authorVerified: false,
  }))
  await page.route('https://invidious.test/api/v1/popular**', route => route.fulfill({ json: videos }))
  await page.route('https://invidious.test/api/v1/search**', route => route.fulfill({
    json: new URL(route.request().url()).searchParams.get('page') === '1'
      ? [...videos.slice(0, 4), { type: 'channel', authorId: CHANNELS[0].id, author: CHANNELS[0].name, authorThumbnails: [], channelHandle: '@example', subCount: 1000, videoCount: 12, description: '' }]
      : [],
  }))
  await page.route('https://invidious.test/api/v1/channels/**', route => route.fulfill({
    json: new URL(route.request().url()).pathname.split('/')[5] === undefined
      ? invidiousChannel({ author: CHANNELS[0].name, authorId: CHANNELS[0].id, tabs: ['videos', 'shorts', 'streams', 'playlists', 'posts', 'about'] })
      : { videos: [], playlists: [], comments: [], continuation: null },
  }))
}

test('search results', async ({ page, shoot }) => {
  await useInvidious(page)
  await submitSearch(page, 'example')
  await expect(page.locator('.ft-list-channel')).toBeVisible()
  await shoot('search-results')
})

test('page popular', async ({ page, shoot }) => {
  await useInvidious(page)
  await goTo(page, 'popular')
  await expect(page.locator('.ft-list-video').filter({ visible: true }).nth(5)).toBeVisible()
  await shoot('popular')
})

test('page trending', async ({ page, shoot }) => {
  await goTo(page, 'trending')
  await expect(page.getByRole('tablist', { name: 'Trending Tabs' })).toBeVisible()
  await shoot('trending')
})

test('history filters', async ({ page, shoot }) => {
  await goTo(page, 'history')
  await page.getByRole('button', { name: /filter/i }).filter({ visible: true }).last().click()
  await expect(page.locator('.historyFilters')).toBeVisible()
  await shoot('history-filters')
  await page.locator('.historyDateFilter button').first().click()
  await shoot('date-picker')
})

test('phone player', async ({ app, page, shoot }) => {
  await openVideo(app, page, shoot, { captionTranslations: true })
  await shoot.resize(412, 860)
  await mockCapacitorPhoneLayout(page)
  await shoot('phone-watch')
  await page.locator('.ftVideoPlayer').hover()
  await page.locator('.ftVideoPlayer .shaka-overflow-menu-button').click({ force: true })
  await shoot('phone-player-options')
})

test('channel', async ({ page, shoot }) => {
  await useInvidious(page)
  await goTo(page, 'subscribedchannels')
  await page.locator(`a[href*="${CHANNELS[0].id}"]`).filter({ visible: true }).first().click()
  await expect(page.locator('.channelDetails:visible #aboutTab')).toBeAttached()
  await expect(page.locator('.channelContent:visible .statusMessage')).toBeVisible()
  await shoot('channel')
  await selectChannelTab(page, 'about')
  await shoot('channel-about')
})

test('player menus', async ({ app, page, shoot }) => {
  await openVideo(app, page, shoot, { captionTranslations: true })
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  await openPlayerOptions(player)
  await shoot('player-options')
  for (const [name, button] of [['speed', '.shaka-playbackrate-button'], ['captions', '.shaka-caption-button']]) {
    await player.locator(`.shaka-overflow-menu > ${button}`).click()
    await shoot(`player-${name}`)
    await player.evaluate(element => element.ui.getControls().hideSettingsMenus())
    await openPlayerOptions(player)
  }
})

test('phone', async ({ page, shoot }) => {
  await shoot.resize(412, 860)
  await mockCapacitorPhoneLayout(page)
  await shoot('phone-subscriptions')
  await page.locator('.sideNav .moreOptionNav').click()
  await shoot('phone-more')
})
