// Takes the pictures of the website's homepage. See docs/screenshots/README.md.
import { writeFile } from 'node:fs/promises'

import { test as base, expect, defaultThemeClass, goTo, goToSettingsSection, openInterfaceCustomizer } from '../helpers/app.mjs'
import { mockCapacitorPhoneLayout } from '../helpers/mobile.mjs'
import { expectVisibleImagesLoaded, waitForUiSettled } from '../helpers/screenshots.mjs'

const DAY = 24 * 60 * 60 * 1000
const BLENDER_STUDIO = {
  id: 'UCz75RVbH8q2jdBJ4SnwuZZQ',
  name: 'Blender Studio',
  thumbnail: 'https://yt3.googleusercontent.com/YbwH7a-sj1obL4iayp8McKsoU7xSWmcI5T-V6UMAokamhlm0WOtWsSVnlaC6uv5l0BCWzZbodA=s176-c-k-c0x00ffffff-no-rj',
}
const BLENDER = {
  id: 'UCSMOQeBJ2RAnuFungnQOxLg',
  name: 'Blender',
  thumbnail: 'https://yt3.googleusercontent.com/ytc/AIdro_nqhez5E1j4YzrCvzTAAB6z_KDFFZznqWv0x-vfY2gsXdY=s176-c-k-c0x00ffffff-no-rj',
}
// The film on the homepage. The website plays its own copy over these pictures.
const SPRING = 'WhWc3b3KhnY'
const SPRITE_FRIGHT = '_cMxraX_5RE'

// The ages and view counts stay the same in every run, so pictures only change with the app.
const VIDEOS = [
  ['39h7ZJbRcsw', 'OVERGROWN - Blender Feature Film (Teaser)', 81, 445_549, 99, BLENDER_STUDIO],
  ['l5OZu-IrXpw', 'SINGULARITY - Painterly Space Adventure', 391, 634_107, 225, BLENDER_STUDIO],
  ['u9lj-c29dxI', 'WING IT! - Blender Open Movie', 238, 1_201_494, 1197, BLENDER_STUDIO],
  ['UXqq0ZvbOnk', 'CHARGE - Blender Open Movie', 263, 2_588_491, 1468, BLENDER_STUDIO],
  [SPRITE_FRIGHT, 'Sprite Fright - Blender Open Movie', 630, 9_639_275, 1880, BLENDER_STUDIO],
  ['PVGeM40dABA', 'Coffee Run - Blender Open Movie', 185, 1_021_565, 2398, BLENDER_STUDIO],
  [SPRING, 'Spring - Blender Open Movie', 464, 11_079_598, 2819, BLENDER_STUDIO],
  ['pKmSdY56VtY', 'HERO – Blender Grease Pencil Showcase', 237, 916_508, 3172, BLENDER],
  ['RJnKaAtBPhA', 'The Daily Dweebs', 60, 256_753, 3351, BLENDER_STUDIO],
  ['mN0zPOpADL4', 'Agent 327: Operation Barbershop', 232, 9_501_333, 3508, BLENDER_STUDIO],
  ['SkVqJ1SGeL0', 'Caminandes 3: Llamigos', 150, 1_088_569, 3979, BLENDER],
  ['lqiN98z6Dak', 'Glass Half - Blender animated cartoon', 193, 260_222, 4071, BLENDER],
  ['Y-rmzh0PI3c', 'Cosmos Laundromat - First Cycle', 731, 1_312_008, 4152, BLENDER],
  ['aqz-KE-bpKQ', 'Big Buck Bunny 60fps 4K', 635, 23_715_643, 4425, BLENDER],
].map(([videoId, title, lengthSeconds, viewCount, days, channel]) => ({
  videoId,
  title,
  lengthSeconds,
  viewCount,
  author: channel.name,
  authorId: channel.id,
  published: Date.now() - days * DAY,
  type: 'video',
}))
const PLAYLIST = [SPRING, SPRITE_FRIGHT, 'UXqq0ZvbOnk', 'u9lj-c29dxI', 'l5OZu-IrXpw', 'Y-rmzh0PI3c', 'SkVqJ1SGeL0', 'aqz-KE-bpKQ', 'PVGeM40dABA']

const seed = (settings = {}) => ({
  settings: {
    fetchSubscriptionsAutomatically: false,
    enableAutoplay: false,
    playNextVideo: false,
    hideComments: true,
    hideLiveChat: true,
    hideRecommendedVideos: true,
    highlightChangedSettings: false,
    useSponsorBlock: true,
    ...settings,
  },
  profiles: [{ _id: 'allChannels', name: 'All Channels', bgColor: '#f34132', textColor: '#FFFFFF', subscriptions: [BLENDER_STUDIO, BLENDER] }],
  subscriptionCache: [BLENDER_STUDIO, BLENDER].map(({ id }) => ({
    _id: id,
    videosTimestamp: new Date().toISOString(),
    videos: VIDEOS.filter(video => video.authorId === id).map(video => ({ ...video, liveNow: false, isUpcoming: false })),
  })),
  playlists: [{
    _id: 'open-movies',
    playlistName: 'Open movies',
    protected: false,
    description: 'Films made in Blender',
    videos: PLAYLIST.map((id, index) => ({
      ...VIDEOS.find(({ videoId }) => videoId === id),
      timeAdded: Date.now() - index * DAY,
      playlistItemId: `item-${index}`,
    })),
    createdAt: Date.now() - DAY,
    lastUpdatedAt: Date.now() - DAY,
  }],
})

// SponsorBlock's API is mocked: Spring has no sponsor, so the homepage shows examples.
const segment = (category, start, end) => ({
  category, actionType: 'skip', segment: [start, end], UUID: `${category}${start}`.padEnd(65, '0'), videoDuration: 464, locked: 1, votes: 5, description: '',
})
const CREDITS = segment('outro', 427, 464)
const EXAMPLES = [segment('sponsor', 96, 141), segment('selfpromo', 214, 232), segment('interaction', 300, 312), CREDITS]

// Numbers YouTube counts on, in the text around the player.
const COUNTS = [
  [/^\s*[\d,]+ views\s*$/, '11,079,598 views'],
  [/^\s*[\d.]+M views\s*$/, '11M views'],
  [/^\s*\d+ years ago\s*$/, '7 years ago'],
  [/[\d.]+[KM] subscribers\s*$/, '579K subscribers'],
  [/subscribe [\d.]+[KM]\s*$/, 'subscribe 579K'],
]

/** The visible element of a selector. Earlier pages stay mounted but hidden. */
const visible = (page, selector) => page.locator(selector).filter({ visible: true }).first()

const test = base.extend({
  /** Whether Spring gets the example segments, or only its real one. */
  exampleSegments: [false, { option: true }],
  /** Resizes the window, switches the theme, and takes and measures pictures. */
  camera: async ({ app, page, exampleSegments }, use, testInfo) => {
    const segments = exampleSegments ? EXAMPLES : [CREDITS]
    await page.route('**/api/skipSegments/**', route => route.fulfill({ json: [{ videoID: SPRING, hash: '', segments }] }))
    await app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setMinimumSize(200, 200))
    const session = await page.context().newCDPSession(page)
    await page.addStyleTag({
      content: `.os-scrollbar, [data-sonner-toaster], .panelResizeHandle { visibility: hidden !important; } ::-webkit-scrollbar { display: none !important; } * { outline: none !important; }
        /* The countdown of the SponsorBlock notice */
        .skippedSegmentTimer { font-size: 0 !important; } .skippedSegmentTimer::after { content: '3s'; font-size: 12px; }`,
    })
    const pictures = {}
    const positions = {}
    const camera = {
      async resize(width, height) {
        await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
        await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height])
      },
      async theme(theme) {
        await page.emulateMedia({ colorScheme: theme })
        await expect(page.locator('body')).toHaveClass(defaultThemeClass(theme))
      },
      /**
       * @param {string} name the file in the website's src/assets/home
       * @param {object} options
       * @param {number} [options.scale] picture pixels per CSS pixel
       * @param {import('@playwright/test').Locator} [options.element] takes only this element, with its round corners
       * @param {number} [options.width] width of the element's picture
       * @param {[number, number]} [options.pointer] a place where the pointer highlights nothing
       */
      async take(name, { scale = 2, element, width, pointer = [0, 0] } = {}) {
        await page.mouse.move(...pointer)
        await page.evaluate(() => document.activeElement?.blur())
        await expectVisibleImagesLoaded(page)
        await waitForUiSettled(page)
        // When the header renders again, it may lose the button.
        if (name.startsWith('phone-')) await expect(tabButton(page)).toBeVisible()
        await page.evaluate(counts => {
          for (const root of document.querySelectorAll('.watchVideoInfo, .watchVideoDescription')) {
            const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
            while (texts.nextNode()) {
              for (const [source, text] of counts) texts.currentNode.data = texts.currentNode.data.replace(new RegExp(source), text)
            }
          }
          for (const likes of document.querySelectorAll('.likeCount .countValue')) {
            likes.textContent = /[KM]/.test(likes.textContent) ? '382K' : '382,146'
          }
        }, COUNTS.map(([pattern, text]) => [pattern.source, text]))
        const clip = await (element ?? page.locator('html')).evaluate((target, whole) => {
          const { x, y, width, height } = target.getBoundingClientRect()
          return whole
            ? { x: scrollX, y: scrollY, width: innerWidth, height: innerHeight }
            : { x: x + scrollX, y: y + scrollY, width, height, radius: parseFloat(getComputedStyle(target).borderRadius) || 14 }
        }, !element)
        const { radius, ...area } = clip
        if (width) scale = width / area.width
        // Electron ignores the device scale factor in captures, so the clip scales the page instead.
        const { data } = await session.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip: { ...area, scale } })
        await expect(thumbnail(page), 'The thumbnail must not cover the film').toHaveCount(0, { timeout: 1000 })
        await writeFile(testInfo.outputPath(`${name}.png`), Buffer.from(data, 'base64'))
        pictures[name] = radius ? { radius: radius * scale } : {}
      },
      /** Notes where a video is in a picture, in CSS pixels. The website puts its film there. */
      async measure(name, element) {
        const { x, y, width, height } = await element.boundingBox()
        const round = value => Math.round(value * 100) / 100
        positions[name] = {
          window: await page.evaluate(() => [innerWidth, innerHeight]),
          video: [x, y, width, height].map(round),
        }
      },
    }
    await use(camera)
    await writeFile(testInfo.outputPath('pictures.json'), JSON.stringify({ pictures, positions }))
  },
})
test.use({ launchArgs: ['--lang=en-US'], systemLocale: 'en_US', seed: seed() })

const video = page => visible(page, '.ftVideoPlayer video')
/** The player's cover while it loads or replaces a stream */
const thumbnail = page => page.locator('.countdownPoster').filter({ visible: true })
const player = page => visible(page, '.ftVideoPlayer')
/** Shows how many tabs are open in the Android app */
const tabButton = page => page.locator('.capacitorPhoneTabSwitcherButton')

async function waitForPlayback(page) {
  // Until it has played, the player shows the thumbnail.
  await expect.poll(() => video(page).evaluate(element => element.played.length > 0 && element.videoWidth)).toBeGreaterThan(1000)
}

async function openVideo(page, id) {
  await visible(page, `a[href*="watch/${id}"]`).click()
  await waitForPlayback(page)
}

/** Opens Spring as the first video of a playlist. */
async function openSpring(page) {
  await goTo(page, 'userplaylists')
  await visible(page, 'a[href*="playlist/open-movies"]').click()
  await openVideo(page, SPRING)
}

/** Plays from `start` until `end` has passed. */
async function play(page, start, end) {
  // The player may still replace its first stream with a better one, which stops playback.
  await expect(() => video(page).evaluate((element, start) => { element.currentTime = start; return element.play() }, start)).toPass()
  await expect.poll(() => video(page).evaluate(element => element.currentTime)).toBeGreaterThan(end)
}

async function pauseAt(page, time) {
  // When the player replaces its stream meanwhile, the thumbnail stays until the next seek.
  await expect(async () => {
    await video(page).evaluate((element, time) => {
      delete element.buffered
      element.pause()
      element.currentTime = time
    }, time)
    await expect.poll(() => video(page).evaluate(({ paused, seeking, readyState, currentTime }) => ({ paused, seeking, ready: readyState >= 2, currentTime })), { timeout: 10_000 })
      .toEqual({ paused: true, seeking: false, ready: true, currentTime: time })
    await expect(thumbnail(page)).toHaveCount(0, { timeout: 1000 })
  }).toPass()
  // How much has loaded differs in every run, and the seek bar shows it.
  await video(page).evaluate((element, end) => {
    Object.defineProperty(element, 'buffered', { configurable: true, value: { length: 1, start: () => 0, end: () => end } })
    element.dispatchEvent(new Event('progress'))
  }, time + 40)
}

async function takeThemes(page, camera, prefix, scale) {
  for (const [theme, name] of [
    ['nordic', 'nordic'], ['rosePineDawn', 'rose-pine-dawn'], ['catppuccinMocha', 'catppuccin-mocha'], ['solarizedLight', 'solarized-light'], ['everforestDarkMedium', 'everforest-dark'],
  ]) {
    await page.evaluate(theme => window.$store.dispatch('updateBaseTheme', theme), theme)
    await expect(page.locator('body')).toHaveClass(new RegExp(`\\b${theme}\\b`))
    await camera.take(`${prefix}-${name}`, { scale })
  }
}

test('desktop window', async ({ page, camera }) => {
  await camera.resize(1440, 900)
  await goTo(page, 'subscriptions')
  for (const theme of ['light', 'dark']) {
    await camera.theme(theme)
    await camera.take(`feed-${theme}`)
  }
  await camera.measure('feed', visible(page, '.ft-list-video img.thumbnailImage'))

  await openSpring(page)
  await pauseAt(page, 392)
  for (const theme of ['light', 'dark']) {
    await camera.theme(theme)
    await camera.take(`watch-${theme}`)
  }
  await camera.measure('watch', player(page))

  await takeThemes(page, camera, 'theme', 1.25)
  await camera.measure('theme', player(page))
})

// The website draws the mini player itself, so this one is only for comparing.
test('mini player', async ({ page, camera }) => {
  await camera.resize(1440, 900)
  await camera.theme('dark')
  await openSpring(page)
  // The watch page hides the navigation.
  await page.locator('.sideNav a[href="#/subscriptions"]').first().evaluate(link => link.click())
  await expect(visible(page, '.scrollMiniPlayer')).toBeVisible()
  await pauseAt(page, 392)
  await camera.take('reference-mini')
})

/** An entry for the Downloads window. It only exists on the page, so its file doesn't have to. */
const download = (id, videoId, values) => {
  const { title, author } = VIDEOS.find(video => video.videoId === videoId)
  const file = `Videos/${title.split(' - ')[0]}.webm`
  return {
    id,
    videoId,
    title,
    mode: 'video',
    status: 'completed',
    percent: 100,
    thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    destination: file,
    destinations: [file],
    files: [{ videoId, author, path: file, extension: 'webm' }],
    ...values,
  }
}
const running = { status: 'downloading', destination: '', destinations: [], files: [] }
const DOWNLOADS = [
  download(1, SPRITE_FRIGHT, { sizeBytes: 187_000_000 }), download(2, 'mN0zPOpADL4', { sizeBytes: 74_000_000 }),
  download(3, 'Y-rmzh0PI3c', { ...running, percent: 72.4, speed: '11.8MiB/s', eta: '00:09' }),
]

test.describe('Downloads', () => {
  test.use({ seed: seed({ enableDownloads: true }) })
  test('downloads', async ({ page, camera }) => {
    await camera.resize(900, 830)
    await goTo(page, 'subscriptions')
    await page.keyboard.press('Control+j')
    const dialog = page.getByRole('dialog', { name: 'Downloads' })
    await expect(dialog).toBeVisible()
    await page.evaluate(downloads => downloads.forEach(item => window.$store.commit('upsertYtDlpDownload', item)), DOWNLOADS)
    await expect(dialog.locator('.downloadRow')).toHaveCount(DOWNLOADS.length)
    for (const theme of ['light', 'dark']) {
      await camera.theme(theme)
      await camera.take(`downloads-${theme}`, { element: dialog })
    }
  })
})

test.describe('SponsorBlock and player menu', () => {
  // The longest time the app allows for the notice
  test.use({ exampleSegments: true, seed: seed({ sponsorBlockSkippedToastDuration: 15 }) })
  test('player', async ({ page, camera }) => {
    await camera.resize(1440, 900)
    await camera.theme('dark')
    await openSpring(page)
    await play(page, 94.5, 96)
    const notice = page.locator('.skippedSegment')
    await expect(notice).toBeVisible()
    await pauseAt(page, 141.5)
    await camera.take('sponsorblock', { scale: 1.25 })
    // It closes by itself, so this fails if the picture came too late.
    await notice.locator('.closeSkippedSegmentButton').click({ timeout: 1000 })
    await expect(notice).toHaveCount(0)

    await pauseAt(page, 392)
    await player(page).hover()
    await player(page).locator('.shaka-overflow-menu-button').click()
    await expect(player(page).locator('.shaka-overflow-menu')).toBeVisible()
    await camera.take('player-menu', { scale: 1.25 })
  })

  test('phone player', async ({ page, camera }) => {
    await camera.theme('dark')
    await openPhone(page, camera)
    // Paused for the picture, the player would show its play button on top of the notice.
    await page.addStyleTag({ content: '.shaka-big-buttons-container { visibility: hidden !important; }' })
    await openVideo(page, SPRING)
    await play(page, 94.5, 96)
    const notice = page.locator('.skippedSegment')
    await expect(notice).toBeVisible()
    await pauseAt(page, 141.5)
    await camera.take('phone-sponsorblock')
    await notice.locator('.closeSkippedSegmentButton').click({ timeout: 1000 })
    await expect(notice).toHaveCount(0)

    await pauseAt(page, 392)
    await player(page).hover()
    await player(page).locator('.shaka-overflow-menu-button').click()
    await expect(player(page).locator('.shaka-overflow-menu')).toBeVisible()
    await camera.take('phone-player-menu')
  })
})

/** Opens five more tabs. */
const openTabs = page => page.evaluate(async tabs => {
  for (const [route, title] of tabs) await window.ftElectron.tabs.create({ route, title, makeActive: false, lazyLoad: true })
}, [
  ['/watch/UXqq0ZvbOnk', 'CHARGE - Blender Open Movie'], ['/watch/SkVqJ1SGeL0', 'Caminandes 3: Llamigos'],
  [`/channel/${BLENDER_STUDIO.id}`, BLENDER_STUDIO.name], ['/subscriptions', 'Subscriptions'], ['/history', 'History'],
])

test('tabs', async ({ page, camera }) => {
  await camera.resize(1440, 900)
  await openSpring(page)
  await pauseAt(page, 392)
  await openTabs(page)
  await expect(page.locator('.tabBar .tab')).toHaveCount(6)
  for (const theme of ['light', 'dark']) {
    await camera.theme(theme)
    await camera.take(`tabs-${theme}`)
  }
  await camera.measure('tabs', player(page))

  await page.keyboard.press('Control+k')
  await camera.take('reference-palette', { element: visible(page, '.commandPalette') })
})

/**
 * The website draws the glow itself, behind a picture of only the interface. The command
 * calculates that picture's transparency from captures on black and on white.
 */
async function takeInterface(page, camera, picture) {
  const style = await page.addStyleTag({ content: ':root {}' })
  for (const [name, color] of [['black', '#000'], ['white', '#fff']]) {
    await style.evaluate((element, color) => {
      element.textContent = `.ambientBackdropCanvas, .ambientCanvas, .ambientLayoutCanvas, .ftVideoPlayer, .ftVideoPlayer * { visibility: hidden !important; }
        .ambientBackdrop { background: ${color} !important; }`
    }, color)
    await camera.take(`${picture}.${name}`)
  }
}

test.describe('Ambient Mode', () => {
  test.use({ seed: seed({ ambientMode: true, expandedAmbientMode: true, ambientModeStrength: 100 }) })
  test('ambient', async ({ page, camera }) => {
    await camera.resize(1440, 900)
    await camera.theme('dark')
    await openSpring(page)
    // The glow follows the film slowly, so it needs a moment of playback.
    await play(page, 230, 232)
    await pauseAt(page, 232.3)
    await camera.take('ambient', { scale: 1.5 })
    await camera.measure('ambient', player(page))

    await takeInterface(page, camera, 'ambient-ui')
  })

  test('phone with Ambient Mode', async ({ page, camera }) => {
    await camera.theme('dark')
    await openPhone(page, camera)
    await openVideo(page, SPRING)
    await play(page, 230, 232)
    await pauseAt(page, 232.3)
    await camera.take('phone-ambient')
    await camera.measure('phone-ambient', player(page))
    await takeInterface(page, camera, 'phone-ambient-ui')
  })
})

test.describe('TV layout', () => {
  test.use({
    seed: {
      ...seed({ tvLayout: true }),
      history: VIDEOS.filter((_, index) => [0, 3, 4, 5, 6].includes(index)).map((watched, index) => ({
        ...watched,
        _id: watched.videoId,
        description: '',
        watchProgress: watched.lengthSeconds * (watched.videoId === SPRING ? 0.83 : 0.25 + index * 0.05),
        timeWatched: Date.now() - index * DAY,
        isLive: false,
      })),
    },
  })
  test('tv', async ({ page, camera }) => {
    await camera.resize(960, 540)
    await camera.theme('dark')
    await goTo(page, 'subscriptions')
    // At the edge, the pointer would open the navigation.
    await camera.take('tv-feed', { pointer: [480, 2] })
    await camera.measure('tv-feed', page.locator('.ft-list-video', { has: page.locator(`a[href*="${SPRING}"]`) }).locator('img.thumbnailImage').first())
  })
})

/** Shows the subscriptions in the Android app. */
async function openPhone(page, camera) {
  await camera.resize(412, 892)
  await page.addStyleTag({
    // The Android app has no tab bar at the top. The film is wider than most videos: 16:9 shows the player as people know it.
    content: `.tabBar { display: none !important; } .topNav { inset-block-start: 0 !important; }
      .ftVideoPlayer video.player { aspect-ratio: 16 / 9 !important; object-fit: cover !important; }`,
  })
  await mockCapacitorPhoneLayout(page)
  await page.evaluate(() => {
    for (const element of [document.documentElement, document.querySelector('.app')]) {
      for (const property of ['--tab-bar-height', '--tabs-height']) element.style.setProperty(property, '0px')
    }
    // The desktop app leaves out the button for the tabs.
    const enable = vnode => {
      if (!vnode || typeof vnode !== 'object') return
      const { component } = vnode
      if (component?.type.__name === 'CapacitorPhoneTabSwitcher') component.props.enabled = true
      if (component) enable(component.subTree)
      if (Array.isArray(vnode.children)) vnode.children.forEach(enable)
    }
    enable(document.querySelector('#app')._vnode)
  })
  await goTo(page, 'subscriptions')
}

test.describe('phone', () => {
  test.use({ seed: seed({ enableDownloads: true }) })

  test('phone', async ({ page, camera }) => {
    await openPhone(page, camera)
    const card = visible(page, `.ft-list-video:has(a[href*="${SPRING}"])`)
    await card.evaluate(element => { element.scrollIntoView({ block: 'start' }); scrollBy(0, -76) })
    for (const theme of ['light', 'dark']) {
      await camera.theme(theme)
      await camera.take(`phone-feed-${theme}`)
    }
    await camera.measure('phone-feed', card.locator('img.thumbnailImage').first())

    await openVideo(page, SPRING)
    await pauseAt(page, 392)
    for (const theme of ['light', 'dark']) {
      await camera.theme(theme)
      await camera.take(`phone-watch-${theme}`)
    }
    await camera.measure('phone-watch', player(page))

    await page.getByRole('button', { name: /^Download/ }).filter({ visible: true }).first().click()
    const sheet = visible(page, '.bottomSheet')
    await expect(sheet).toBeVisible()
    // Without the second entry for each size, the sheet ends below the player.
    await sheet.getByRole('menuitemradio', { name: '(MP4)' }).evaluateAll(entries => entries.forEach(entry => { entry.style.display = 'none' }))
    await expect.poll(async () => (await sheet.boundingBox()).y).toBeGreaterThan(292)
    for (const theme of ['light', 'dark']) {
      await camera.theme(theme)
      await camera.take(`phone-download-${theme}`)
    }
    await camera.measure('phone-download', player(page))
  })

  test('phone themes', async ({ page, camera }) => {
    await openPhone(page, camera)
    await openVideo(page, SPRING)
    await pauseAt(page, 392)
    await takeThemes(page, camera, 'phone-theme', 2)
    await camera.measure('phone-theme', player(page))
  })

  test('phone tabs', async ({ page, camera }) => {
    await openPhone(page, camera)
    await openVideo(page, SPRING)
    await pauseAt(page, 392)
    await openTabs(page)
    await tabButton(page).click()
    await expect(page.locator('.capacitorPhoneTabTarget')).toHaveCount(6)
    for (const theme of ['light', 'dark']) {
      await camera.theme(theme)
      await camera.take(`phone-tabs-${theme}`)
    }
    await camera.measure('phone-tabs', page.locator('.capacitorPhoneTabTarget', { hasText: 'Spring' }).locator('.capacitorTabPreview'))
  })
})

/** Hides the children of an element whose text doesn't match, so the rest makes a small card. */
async function trim(element, keep) {
  await element.evaluate((element, keep) => {
    const kept = [...element.children].filter(child => {
      const matches = new RegExp(keep).test(child.textContent.trim())
      child.style.display = matches ? '' : 'none'
      return matches
    })
    if (kept.length === 0) throw new Error(`Nothing in the card matches ${keep}`)
    kept[0].style.borderBlockStart = 'none'
  }, keep.source)
}

/** Keeps the bedtime reminder from showing during the captures. */
const hoursFromNow = hours => `${String((new Date().getHours() + hours) % 24).padStart(2, '0')}:00`

test.describe('feature cards', () => {
  test.use({ seed: seed({ dailyWatchTimeLimit: 90, breakReminderInterval: 30, bedtimeReminder: true, bedtimeStart: hoursFromNow(11), bedtimeEnd: hoursFromNow(12), autoUpdateChannelPlaybackSpeeds: true, autoUpdateChannelSubtitlesStates: true, autoUpdateChannelVolumes: true }) })

  test('settings', async ({ page, camera }) => {
    const take = async (name, element, width, padding = '10px 16px') => {
      await element.evaluate((card, padding) => { card.style.padding = padding; card.scrollIntoView({ block: 'center' }) }, padding)
      for (const theme of ['light', 'dark']) {
        await camera.theme(theme)
        await camera.take(`wall-${name}-${theme}`, { element, width })
      }
    }
    const rows = text => page.locator('.settingsContent .settingsRows', { hasText: text }).filter({ visible: true }).last()
    // Phones get the narrow layout of these three cards.
    for (const [windowWidth, suffix] of [[760, ''], [400, '-phone']]) {
      const phone = suffix !== ''
      const open = async section => {
        await camera.resize(1440, 900)
        await goToSettingsSection(page, section)
        await camera.resize(windowWidth, 1500)
      }
      await open('distraction')
      await trim(rows('Engagement'), phone ? /^(Comments and chat|Recommendations)/ : /^(Engagement|Comments and chat|Recommendations|Player extras)/)
      await take(`hide${suffix}`, rows('Engagement'), phone ? 1116 : 1300)

      await open('wellbeing')
      await trim(rows('Daily watch time'), phone ? /^(Daily watch|Take a break|Bedtime reminder)/ : /^(Grayscale|Daily watch|Daily Shorts|Take a break|Bedtime reminder)/)
      await take(`wellbeing${suffix}`, rows('Daily watch time'), phone ? 1116 : 1400)

      await open('channel')
      const channel = page.locator('.settingsContent .sectionBody', { hasText: 'Enable channel playback settings' }).filter({ visible: true })
      await trim(channel, /^(Remember the settings|Enable channel playback|Automatically save changes|Playback speed)/)
      await take(`channel${suffix}`, phone ? rows('Playback speed') : channel, phone ? 1116 : 1500)
    }

    await camera.resize(1440, 900)
    await openInterfaceCustomizer(page, 'navigation')
    await take('navigation', visible(page, '.interfaceCustomizer .selectedItems'), 760, '8px')

    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Show Keyboard Shortcuts' }).click()
    await camera.resize(760, 1500)
    const shortcuts = visible(page, '.shortcutSection:has([data-shortcut-path])')
    await trim(shortcuts.locator('.labelsAndShortcuts'), /^(Toggle play|Set A-B|Clear A-B|Seek to the (beginning|end)|Undo|Redo)/)
    await take('keys', shortcuts, 1200, '18px 22px')
  })

  test('transcript', async ({ page, camera }) => {
    await camera.resize(1440, 900)
    await goTo(page, 'subscriptions')
    await openVideo(page, SPRITE_FRIGHT)
    await play(page, 231, 232)
    await page.getByRole('button', { name: /transcript/i }).filter({ visible: true }).first().click()
    const transcript = visible(page, '.sidebarArea .transcriptCard')
    await expect(transcript).toContainText('A friend of the forest')
    // The transcript only follows a playing video.
    await play(page, 232, 233)
    await pauseAt(page, 234)
    for (const theme of ['light', 'dark']) {
      await camera.theme(theme)
      await camera.take(`wall-transcript-${theme}`, { element: transcript, width: 1000 })
    }
  })
})
