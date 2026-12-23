import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { choosePickerPaths, expect, goTo, repoRoot, sel, test } from '../../helpers/app.mjs'
import { activeTab, seekAsViewer } from '../../helpers/player.mjs'
import { DEMO_MEDIA_PATH } from '../../helpers/media.mjs'

const VOD_URL = 'https://www.twitch.tv/videos/2000000001'
const avatar = (await readFile(path.join(repoRoot, 'e2e/fixtures/media/avatar.png'))).toString('base64')

/** A chat file of TwitchDownloader, whose messages start at the given second of the VOD */
function chatFile(start, length) {
  const comment = (index, offset, fragments) => ({
    _id: `message-${index}`,
    channel_id: '42',
    content_id: '2000000001',
    content_offset_seconds: start + offset,
    commenter: { display_name: `Viewer${index}`, name: `viewer${index}`, _id: String(index) },
    message: {
      body: fragments.map(fragment => fragment.text).join(''),
      fragments,
      user_badges: [{ _id: 'moderator', version: '1' }],
      user_color: '#1E90FF'
    }
  })
  return {
    FileInfo: { Version: { Major: 1, Minor: 4, Patch: 0 } },
    streamer: { name: 'ExampleStreamer', login: 'examplestreamer', id: 42 },
    video: { title: 'An example stream', id: '2000000001', created_at: '2026-01-02T12:00:00Z', start, end: start + 30, length, game: 'Example Game' },
    comments: [
      comment(1, 0, [{ text: 'hello ', emoticon: null }, { text: 'ExampleEmote', emoticon: { emoticon_id: '25' } }]),
      comment(2, 1, [{ text: 'second message', emoticon: null }]),
      comment(3, 20, [{ text: 'much later', emoticon: null }])
    ],
    embeddedData: {
      firstParty: [{ id: '25', imageScale: 2, data: avatar }],
      thirdParty: [],
      twitchBadges: [{ name: 'moderator', versions: { 1: { title: 'Moderator', description: '', bytes: avatar } } }],
      twitchBits: []
    }
  }
}

/** Counts what the page asks Twitch for, which it shouldn't need to */
async function blockTwitch(app, page) {
  await page.context().route(/^https?:/, route => route.abort('internetdisconnected'))
  await app.electronApp.evaluate(({ ipcMain }) => {
    globalThis.twitchReplayRequests = 0
    ipcMain.removeHandler('twitch-chat-replay-page')
    ipcMain.handle('twitch-chat-replay-page', () => {
      globalThis.twitchReplayRequests++
      throw new Error('Twitch deleted the video')
    })
  })
}

const settings = { landingPage: 'history', enableDownloads: true, showTwitchChatEmotes: true, showTwitchChatBadges: true, showLiveChatTimestamps: true }
test.use({ seed: { settings } })

test('adds a saved Twitch clip with the chat next to it and replays both offline', async ({ app, page }) => {
  const folder = path.join(app.userDataDir, 'saved-vods')
  await mkdir(folder)
  const video = path.join(folder, 'example clip.webm')
  await copyFile(DEMO_MEDIA_PATH, video)
  await writeFile(path.join(folder, 'example clip.json'), JSON.stringify(chatFile(600, 30)))
  await blockTwitch(app, page)

  await goTo(page, 'downloads')
  await page.getByRole('button', { name: 'Add download' }).click()
  await page.getByRole('button', { name: 'Add a saved Twitch VOD' }).click()
  const prompt = page.getByRole('dialog', { name: 'Add a saved Twitch VOD' })
  const add = prompt.getByRole('button', { name: 'Add a saved Twitch VOD' })
  await expect(add).toBeDisabled()
  await app.electronApp.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, video)
  await prompt.getByRole('button', { name: 'Video file' }).click()
  await expect(prompt).toContainText('example clip.webm')
  await expect(prompt).toContainText('example clip.json')
  await expect(prompt).toContainText('An example stream • ExampleStreamer')
  await add.click()

  const row = page.locator('.downloadRow')
  await expect(row).toContainText('An example stream')
  await expect(row).toContainText('ExampleStreamer')
  // The files are the user's own
  await expect(row.getByRole('button', { name: 'Remove File' })).toHaveCount(0)
  await row.getByRole('button', { name: 'Play download' }).click()

  const media = page.locator(`${activeTab} .externalMedia`)
  const chat = media.locator('.twitchChat')
  await expect(chat.locator('.comment').first()).toContainText('Viewer1')
  // The clip starts at 10:00 of the VOD, but its own timeline at 0:00
  await expect(chat.locator('.liveChatTimestamp').first()).toHaveText('0:00')
  await expect(chat).not.toContainText('much later')
  for (const image of ['.chatEmoteImage', '.chatBadge']) {
    await expect(chat.locator(image).first()).toHaveAttribute('src', /^blob:/)
    await expect.poll(() => chat.locator(image).first().evaluate(element => element.complete && element.naturalWidth > 0)).toBe(true)
  }
  await expect(media.locator('.externalMediaDetails')).toContainText('An example stream')
  await expect(media.locator('.externalMediaDetails')).toContainText('ExampleStreamer')
  await media.locator('video').first().evaluate(seekAsViewer, 21)
  await expect(chat).toContainText('much later')
  expect(await app.electronApp.evaluate(() => globalThis.twitchReplayRequests)).toBe(0)
})

test.describe('a downloaded VOD', () => {
  test.use({
    seed: {
      settings,
      downloads: [{
        id: 1,
        videoId: '',
        title: 'An example stream',
        status: 'completed',
        mode: 'video',
        destination: DEMO_MEDIA_PATH,
        destinations: [DEMO_MEDIA_PATH],
        files: [{ videoId: 'v2000000001', path: DEMO_MEDIA_PATH, author: 'ExampleStreamer' }],
        retryPayload: { externalUrl: VOD_URL, title: 'An example stream', mode: 'video' }
      }]
    }
  })

  test('plays from its file once Twitch deleted it', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    await blockTwitch(app, page)
    const executable = path.join(app.userDataDir, 'deleted-yt-dlp.sh')
    await writeFile(executable, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2026.09.01; exit; fi\necho "ERROR: [twitch:vod] 2000000001: Video 2000000001 does not exist" >&2\nexit 1\n')
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })
    await page.evaluate(() => window.$store.dispatch('updateYtDlpSource', 'system'))

    await page.locator(sel.searchInput).fill(VOD_URL)
    await page.locator(sel.searchInput).press('Enter')
    const media = page.locator(`${activeTab} .externalMedia`)
    await expect.poll(() => media.locator('video').first().evaluate(video => video.readyState)).toBeGreaterThanOrEqual(2)
    await expect(media.locator('video').first()).toHaveJSProperty('currentSrc', `downloadmedia://file/1/media?path=${encodeURIComponent(DEMO_MEDIA_PATH)}`)
    await expect(media.locator('.externalMediaDetails')).toContainText('An example stream')
  })
})
